import { NextResponse } from "next/server";
import { validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import {
  type DppModelRow,
  type DppUnitRow,
  resolveDppEnv,
  sha256Hex,
} from "@/lib/dpp/runtime";
import { BatteryPassportSchema } from "@/lib/dpp/schema";
import {
  reconstructPassportFromModelRow,
  verifyActiveDppLicense,
} from "@/app/(marketing)/workspace/dpp-auth";
import {
  type EscapeHatchModelBundleInput,
  type EscapeHatchUnitRecord,
  buildSelfCustodyEscapeHatchZip,
} from "@/app/(marketing)/workspace/escape-hatch-bundle";

async function loadUnitsForModel(
  allUnits: DppUnitRow[],
  modelId: string
): Promise<EscapeHatchUnitRecord[]> {
  return allUnits
    .filter((u) => u.model_id === modelId)
    .map((u) => ({
      identifierType: u.identifier_type,
      identifierValue: u.identifier_value,
      lifecycleStatus: u.lifecycle_status,
    }));
}

async function handleEscapeHatchExport(
  req: Request,
  params: {
    modelId?: string;
    gtin?: string;
    baseOrigin?: string;
    passportPayload?: unknown;
    manualWcagHtml?: string;
    units?: EscapeHatchUnitRecord[];
  }
): Promise<Response> {
  const env = await resolveDppEnv();
  const auth = await verifyActiveDppLicense(req, env);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const baseOrigin =
    params.baseOrigin?.trim() ||
    (auth.tenant.custom_hostname
      ? `https://${auth.tenant.custom_hostname}`
      : env.APP_URL ?? new URL(req.url).origin);

  try {
    // Validate baseOrigin syntax upfront
    const parsedOrigin = new URL(baseOrigin);
    if (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") {
      return NextResponse.json(
        { ok: false, error: "baseOrigin must use https:// or http://." },
        { status: 400 }
      );
    }
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid baseOrigin URL." },
      { status: 400 }
    );
  }

  const modelInputs: EscapeHatchModelBundleInput[] = [];
  const exportedPersistedModelIds: string[] = [];

  if (params.passportPayload !== undefined && params.passportPayload !== null) {
    const parsed = BatteryPassportSchema.safeParse(params.passportPayload);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        },
        { status: 400 }
      );
    }
    if (parsed.data.tenant_id !== auth.tenant.tenant_id) {
      return NextResponse.json(
        { ok: false, error: "Cross-tenant passport export is forbidden." },
        { status: 403 }
      );
    }
    modelInputs.push({
      passport: parsed.data,
      manualWcagHtml: params.manualWcagHtml ?? null,
      units: params.units,
    });
  } else {
    let candidateRows: DppModelRow[] = [];

    if (params.gtin && params.gtin.trim().length > 0) {
      const gtinCheck = validateAndNormalizeGtin(params.gtin);
      if (!gtinCheck.valid || !gtinCheck.gtin14) {
        return NextResponse.json(
          { ok: false, error: gtinCheck.error ?? "Invalid GS1 GTIN check digit." },
          { status: 400 }
        );
      }
      const found = await env.DB_EU.prepare("SELECT * FROM dpp_models WHERE gtin14 = ?")
        .bind(gtinCheck.gtin14)
        .first<DppModelRow>();
      if (found && found.tenant_id === auth.tenant.tenant_id) {
        candidateRows = [found];
      }
    } else if (params.modelId && params.modelId.trim().length > 0) {
      const found = await env.DB_EU.prepare("SELECT * FROM dpp_models WHERE model_id = ?")
        .bind(params.modelId.trim())
        .first<DppModelRow>();
      if (found && found.tenant_id === auth.tenant.tenant_id) {
        candidateRows = [found];
      }
    } else {
      const allModelsRes = await env.DB_EU.prepare(
        "SELECT * FROM dpp_models WHERE tenant_id = ?"
      )
        .bind(auth.tenant.tenant_id)
        .all<DppModelRow>();
      candidateRows = (allModelsRes.results ?? []).filter(
        (r) => r.tenant_id === auth.tenant.tenant_id
      );
    }

    if (candidateRows.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "No EU Battery Passport models found for this tenant in DB_EU.",
        },
        { status: 404 }
      );
    }

    const unitsQuery = await env.DB_EU.prepare("SELECT * FROM dpp_units").all<DppUnitRow>();
    const allUnits = unitsQuery.results ?? [];

    for (const row of candidateRows) {
      const passport = reconstructPassportFromModelRow(row, auth.tenant);
      const modelUnits =
        params.units && params.units.length > 0
          ? params.units
          : await loadUnitsForModel(allUnits, row.model_id);
      modelInputs.push({
        passport,
        manualWcagHtml: row.manual_wcag_html,
        units: modelUnits,
      });
      exportedPersistedModelIds.push(row.model_id);
    }
  }

  const bundle = buildSelfCustodyEscapeHatchZip({
    tenantId: auth.tenant.tenant_id,
    euOperatorName: auth.tenant.eu_operator_name,
    baseOrigin,
    customHostname: auth.tenant.custom_hostname,
    models: modelInputs,
  });

  if (exportedPersistedModelIds.length > 0) {
    const zipHash = await sha256Hex(
      `${auth.tenant.tenant_id}:${exportedPersistedModelIds.join(",")}:${bundle.zipBytes.byteLength}`
    );
    const nowIso = new Date().toISOString();
    for (const modelId of exportedPersistedModelIds) {
      await env.DB_EU.prepare(
        `INSERT INTO dpp_audit_logs (
          log_id,
          model_id,
          actor,
          action,
          payload_sha256,
          prev_hash,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          `log_${crypto.randomUUID()}`,
          modelId,
          auth.tenant.tenant_id,
          "EXPORT_SELF_CUSTODY_ESCAPE_HATCH",
          zipHash,
          null,
          nowIso
        )
        .run();
    }
  }

  const bodyBuffer = bundle.zipBytes.buffer.slice(
    bundle.zipBytes.byteOffset,
    bundle.zipBytes.byteOffset + bundle.zipBytes.byteLength
  ) as ArrayBuffer;

  return new Response(bodyBuffer, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="dpp-self-custody-escape-hatch-${auth.tenant.tenant_id}.zip"`,
      "Cache-Control": "no-store",
      "X-Escape-Hatch-File-Count": String(bundle.filePaths.length),
    },
  });
}

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  return handleEscapeHatchExport(req, {
    modelId: searchParams.get("modelId") ?? undefined,
    gtin: searchParams.get("gtin") ?? undefined,
    baseOrigin: searchParams.get("baseOrigin") ?? undefined,
  });
}

export async function POST(req: Request): Promise<Response> {
  let body: Record<string, unknown> = {};
  const text = await req.text();
  if (text.trim().length > 0) {
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { ok: false, error: "Invalid JSON request body." },
        { status: 400 }
      );
    }
  }

  return handleEscapeHatchExport(req, {
    modelId: typeof body.modelId === "string" ? body.modelId : undefined,
    gtin: typeof body.gtin === "string" ? body.gtin : undefined,
    baseOrigin: typeof body.baseOrigin === "string" ? body.baseOrigin : undefined,
    passportPayload: body.passportPayload ?? body.passport,
    manualWcagHtml: typeof body.manualWcagHtml === "string" ? body.manualWcagHtml : undefined,
    units: Array.isArray(body.units) ? (body.units as EscapeHatchUnitRecord[]) : undefined,
  });
}
