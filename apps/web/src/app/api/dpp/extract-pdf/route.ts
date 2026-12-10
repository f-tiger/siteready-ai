import { NextResponse } from "next/server";
import { auditWcagHtml } from "@siteready/core-audit";
import { validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import { resolveDppEnv, sha256Hex } from "@/lib/dpp/runtime";
import {
  BatteryCategorySchema,
  RegulatoryModeSchema,
} from "@/lib/dpp/schema";
import {
  MAX_PDF_UPLOAD_BYTES,
  verifyActiveDppLicense,
} from "@/app/(marketing)/workspace/dpp-auth";
import { extractBatteryPassportFromPdf } from "@/app/(marketing)/workspace/pdf-compiler";

export async function POST(req: Request): Promise<NextResponse> {
  const env = await resolveDppEnv();
  const auth = await verifyActiveDppLicense(req, env);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const objectKey = typeof body.objectKey === "string" ? body.objectKey.trim() : "";
  if (!objectKey || objectKey.includes("..") || objectKey.includes("\\")) {
    return NextResponse.json(
      { ok: false, error: "Valid R2 objectKey is required." },
      { status: 400 }
    );
  }

  if (
    objectKey.startsWith("eu-dpp/") &&
    !objectKey.startsWith(`eu-dpp/${auth.tenant.tenant_id}/`)
  ) {
    return NextResponse.json(
      { ok: false, error: "Cross-tenant R2 objectKey access denied." },
      { status: 403 }
    );
  }

  let validatedGtin: string | undefined;
  if (typeof body.gtin === "string" && body.gtin.trim().length > 0) {
    const gtinCheck = validateAndNormalizeGtin(body.gtin);
    if (!gtinCheck.valid || !gtinCheck.gtin14) {
      return NextResponse.json(
        { ok: false, error: gtinCheck.error ?? "Invalid GS1 GTIN check digit." },
        { status: 400 }
      );
    }
    validatedGtin = gtinCheck.gtin14;
  }

  const regulatoryModeParsed =
    body.regulatoryMode !== undefined
      ? RegulatoryModeSchema.safeParse(body.regulatoryMode)
      : undefined;
  if (regulatoryModeParsed && !regulatoryModeParsed.success) {
    return NextResponse.json(
      { ok: false, error: 'regulatoryMode must be "ITEM_DPP" or "BATCH_QR".' },
      { status: 400 }
    );
  }

  const batteryCategoryParsed =
    body.batteryCategory !== undefined
      ? BatteryCategorySchema.safeParse(body.batteryCategory)
      : undefined;
  if (batteryCategoryParsed && !batteryCategoryParsed.success) {
    return NextResponse.json(
      { ok: false, error: "Unsupported batteryCategory enum value." },
      { status: 400 }
    );
  }

  const r2Object = await env.BUCKET_EU.get(objectKey);
  if (!r2Object) {
    return NextResponse.json(
      { ok: false, error: `Uploaded PDF not found in BUCKET_EU for key "${objectKey}".` },
      { status: 404 }
    );
  }

  if (r2Object.size > MAX_PDF_UPLOAD_BYTES) {
    return NextResponse.json(
      { ok: false, error: "Stored PDF exceeds 25MB processing limit." },
      { status: 413 }
    );
  }

  const pdfBytes = new Uint8Array(await r2Object.arrayBuffer());
  if (pdfBytes.byteLength === 0) {
    return NextResponse.json(
      { ok: false, error: "Uploaded PDF object is empty." },
      { status: 400 }
    );
  }

  const compiled = await extractBatteryPassportFromPdf({
    pdfBytes,
    tenantId: auth.tenant.tenant_id,
    modelId: typeof body.modelId === "string" ? body.modelId : undefined,
    gtin: validatedGtin,
    brandName: typeof body.brandName === "string" ? body.brandName : undefined,
    modelName: typeof body.modelName === "string" ? body.modelName : undefined,
    regulatoryMode: regulatoryModeParsed?.data,
    batteryCategory: batteryCategoryParsed?.data,
    euOperatorName:
      typeof body.euOperatorName === "string"
        ? body.euOperatorName
        : auth.tenant.eu_operator_name,
    euOperatorAddress:
      typeof body.euOperatorAddress === "string" ? body.euOperatorAddress : undefined,
    euOperatorImpressumUrl:
      typeof body.euOperatorImpressumUrl === "string"
        ? body.euOperatorImpressumUrl
        : auth.tenant.eu_operator_impressum_url,
    deStoreUtmUrl: typeof body.deStoreUtmUrl === "string" ? body.deStoreUtmUrl : null,
    env,
    offlineMode: body.offlineMode === true,
  });

  const draft = compiled.passportDraft;
  const nowIso = new Date().toISOString();

  // Persist strictly PUBLIC fields + public metadata in public_json (never leaking restricted/authority slots)
  const publicJsonPayload = JSON.stringify({
    ...draft.public_fields,
    public_fields: draft.public_fields,
    brand_name: draft.brand_name,
    model_name: draft.model_name,
    battery_category: draft.battery_category,
    eu_operator_name: draft.eu_operator_name,
    eu_operator_address: draft.eu_operator_address,
    eu_operator_impressum_url: draft.eu_operator_impressum_url,
    de_store_utm_url: draft.de_store_utm_url ?? null,
    economic_operator_tos_accepted: false,
  });

  await env.DB_EU.prepare(
    `INSERT OR REPLACE INTO dpp_models (
      model_id,
      tenant_id,
      gtin14,
      regulatory_mode,
      public_json,
      restricted_json,
      authority_json,
      manual_wcag_html,
      operator_confirmed,
      status,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      draft.model_id,
      auth.tenant.tenant_id,
      draft.gtin14,
      draft.regulatory_mode,
      publicJsonPayload,
      JSON.stringify(draft.legitimate_interest_fields),
      JSON.stringify(draft.authority_fields),
      compiled.manualWcagHtml,
      0,
      "LOCKED_PRE_SHIPMENT",
      nowIso
    )
    .run();

  const payloadHash = await sha256Hex(JSON.stringify(draft));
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
      draft.model_id,
      auth.tenant.tenant_id,
      `EXTRACT_PDF_DRAFT:${compiled.extractionMode}`,
      payloadHash,
      null,
      nowIso
    )
    .run();

  const wcagAudit = auditWcagHtml(compiled.manualWcagHtml);

  return NextResponse.json(
    {
      ok: true,
      modelId: draft.model_id,
      gtin14: draft.gtin14,
      status: "LOCKED_PRE_SHIPMENT",
      operatorConfirmed: false,
      extractionMode: compiled.extractionMode,
      passportDraft: draft,
      manualWcagHtml: compiled.manualWcagHtml,
      wcagAudit,
      blockingFields: compiled.blockingFields,
    },
    { status: 200 }
  );
}
