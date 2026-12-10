import { NextResponse } from "next/server";
import {
  type CmykQrPrintPackInput,
  Gs1PrintPackValidationError,
  type QrEccLevel,
  generateCmykPrintPackZip,
} from "@/lib/dpp/cmyk-vector";
import {
  type Gs1IdentifierType,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  extractLicenseKeyFromRequest,
  verifyActiveDppLicense,
} from "@/app/(marketing)/workspace/dpp-auth";

async function handlePrintPackRequest(
  req: Request,
  rawParams: Record<string, unknown>
): Promise<Response> {
  const gtin = typeof rawParams.gtin === "string" ? rawParams.gtin.trim() : "";
  const rawType =
    typeof rawParams.identifierType === "string"
      ? rawParams.identifierType.trim().toUpperCase()
      : typeof rawParams.serial === "string"
        ? "SERIAL"
        : typeof rawParams.batch === "string"
          ? "BATCH"
          : "SERIAL";
  const identifierValue =
    typeof rawParams.identifierValue === "string"
      ? rawParams.identifierValue
      : typeof rawParams.serial === "string"
        ? rawParams.serial
        : typeof rawParams.batch === "string"
          ? rawParams.batch
          : "";

  // 1. Validate GS1 Modulo-10 check digit & AI(21)/AI(10) identifier BEFORE QR generation
  const gtinCheck = validateAndNormalizeGtin(gtin);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    return NextResponse.json(
      {
        ok: false,
        code: "INVALID_GTIN_CHECK_DIGIT",
        error: gtinCheck.error ?? "Invalid GS1 GTIN check digit.",
        expectedCheckDigit: gtinCheck.expectedCheckDigit,
        actualCheckDigit: gtinCheck.actualCheckDigit,
      },
      { status: 400 }
    );
  }

  if (rawType !== "SERIAL" && rawType !== "BATCH") {
    return NextResponse.json(
      {
        ok: false,
        code: "INVALID_IDENTIFIER_TYPE",
        error: 'identifierType must be "SERIAL" (AI 21) or "BATCH" (AI 10).',
      },
      { status: 400 }
    );
  }

  const idCheck = validateGs1Identifier(identifierValue, { alreadyDecoded: true });
  if (!idCheck.valid || !idCheck.decoded) {
    return NextResponse.json(
      {
        ok: false,
        code: "INVALID_GS1_IDENTIFIER",
        error: idCheck.error ?? "Invalid GS1 AI(21)/AI(10) identifier.",
      },
      { status: 400 }
    );
  }

  // 2. Resolve optional tenant custom_hostname via active License Key when provided
  const env = await resolveDppEnv();
  let defaultOrigin = env.APP_URL ?? new URL(req.url).origin;
  if (extractLicenseKeyFromRequest(req)) {
    const auth = await verifyActiveDppLicense(req, env);
    if (!auth.ok) {
      return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
    }
    if (auth.tenant.custom_hostname) {
      defaultOrigin = `https://${auth.tenant.custom_hostname}`;
    }
  }

  const eccRaw =
    typeof rawParams.ecc === "string" ? rawParams.ecc.trim().toUpperCase() : "M";
  const ecc: QrEccLevel = eccRaw === "Q" ? "Q" : "M";

  const sizeMm =
    rawParams.sizeMm !== undefined && rawParams.sizeMm !== null && rawParams.sizeMm !== ""
      ? Number(rawParams.sizeMm)
      : undefined;

  const packInput: CmykQrPrintPackInput = {
    gtin: gtinCheck.gtin14,
    identifierType: rawType as Gs1IdentifierType,
    identifierValue: idCheck.decoded,
    origin:
      typeof rawParams.origin === "string" && rawParams.origin.trim()
        ? rawParams.origin.trim()
        : defaultOrigin,
    ecc,
    sizeMm,
    brandName: typeof rawParams.brandName === "string" ? rawParams.brandName : undefined,
    modelName: typeof rawParams.modelName === "string" ? rawParams.modelName : undefined,
  };

  try {
    const pack = await generateCmykPrintPackZip(packInput);
    const safeFileSlug = `${pack.matrix.gtin14}-${idCheck.decoded.replace(/[^A-Za-z0-9._-]/g, "_")}`;
    const bodyBuffer = pack.zipBytes.buffer.slice(
      pack.zipBytes.byteOffset,
      pack.zipBytes.byteOffset + pack.zipBytes.byteLength
    ) as ArrayBuffer;

    return new Response(bodyBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="dpp-cmyk-print-pack-${safeFileSlug}.zip"`,
        "Cache-Control": "no-store",
        "X-GS1-Digital-Link": pack.matrix.gs1Url,
        "X-QR-Quiet-Zone-Modules": String(pack.matrix.quietZoneModules),
      },
    });
  } catch (err) {
    if (err instanceof Gs1PrintPackValidationError) {
      return NextResponse.json(
        { ok: false, code: err.code, error: err.message },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to generate CMYK QR print pack.",
      },
      { status: 500 }
    );
  }
}

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  return handlePrintPackRequest(req, {
    gtin: searchParams.get("gtin"),
    identifierType: searchParams.get("identifierType"),
    identifierValue: searchParams.get("identifierValue"),
    serial: searchParams.get("serial") ?? undefined,
    batch: searchParams.get("batch") ?? undefined,
    origin: searchParams.get("origin") ?? undefined,
    ecc: searchParams.get("ecc") ?? undefined,
    sizeMm: searchParams.get("sizeMm") ?? undefined,
    brandName: searchParams.get("brandName") ?? undefined,
    modelName: searchParams.get("modelName") ?? undefined,
  });
}

export async function POST(req: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }
  return handlePrintPackRequest(req, body);
}
