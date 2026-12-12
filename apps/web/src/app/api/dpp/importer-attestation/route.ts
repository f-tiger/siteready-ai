import { NextResponse } from "next/server";
import {
  authenticatePaidTenantForImporterAttestation,
  generateImporterComplianceAttestationPdf,
} from "@/lib/dpp/importer-attestation-pdf";
import { type DppCloudflareEnv, resolveDppEnv } from "@/lib/dpp/runtime";
import { sanitizeWinAnsiPdfText } from "@/lib/gtm/importer-demand-generator";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";

export const dynamic = "force-dynamic";

const PRIVATE_NO_STORE_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function pickOptionalString(
  searchParams: URLSearchParams,
  body: Record<string, unknown> | undefined,
  keys: readonly string[]
): string | null {
  for (const key of keys) {
    const qVal = searchParams.get(key)?.trim();
    if (qVal) return qVal;
    const bVal = body?.[key];
    if (typeof bVal === "string" && bVal.trim()) {
      return bVal.trim();
    }
  }
  return null;
}

async function handleImporterAttestationRequest(
  req: Request,
  body?: Record<string, unknown>,
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<Response> {
  const env = await resolveDppEnv(overrideEnv);
  const auth = await authenticatePaidTenantForImporterAttestation(req, env, body);

  if (!auth.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: auth.errorCode,
        message: auth.message,
      },
      {
        status: auth.status,
        headers: PRIVATE_NO_STORE_HEADERS,
      }
    );
  }

  const url = new URL(req.url);
  const legalEntityName = pickOptionalString(url.searchParams, body, [
    "legalEntityName",
    "legal_entity_name",
  ]);
  const taxId = pickOptionalString(url.searchParams, body, ["taxId", "tax_id"]);
  const vatId = pickOptionalString(url.searchParams, body, ["vatId", "vat_id"]);
  const issuedAtIso = pickOptionalString(url.searchParams, body, [
    "issuedAtIso",
    "issued_at",
  ]);

  const baseOrigin = (env.APP_URL ?? url.origin ?? DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

  const generated = await generateImporterComplianceAttestationPdf({
    tenantId: auth.tenant.tenant_id,
    tier: auth.tenant.tier,
    euOperatorName: auth.tenant.eu_operator_name,
    euOperatorImpressumUrl: auth.tenant.eu_operator_impressum_url,
    customHostname: auth.tenant.custom_hostname,
    legalEntityName,
    taxId,
    vatId,
    models: auth.models,
    shortlinkPaths: auth.shortlinkPaths,
    issuedAtIso: issuedAtIso ?? undefined,
    baseOrigin,
  });

  const pdfBuffer = generated.pdfBytes.buffer.slice(
    generated.pdfBytes.byteOffset,
    generated.pdfBytes.byteOffset + generated.pdfBytes.byteLength
  ) as ArrayBuffer;

  return new Response(pdfBuffer, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${generated.filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Attestation-Sha256": generated.attestationSha256,
      "X-Pdf-Body-Sha256": generated.pdfBodySha256,
      "X-Attestation-Tier": auth.tenant.tier,
      "X-Attestation-Tier-Stamp": sanitizeWinAnsiPdfText(generated.tierStamp),
    },
  });
}

/**
 * `GET /api/dpp/importer-attestation`
 * Streams `EU-Importer-Compliance-Attestation.pdf` for authenticated paid tenants.
 */
export async function GET(req: Request): Promise<Response> {
  return handleImporterAttestationRequest(req);
}

/**
 * `POST /api/dpp/importer-attestation`
 * Streams `EU-Importer-Compliance-Attestation.pdf` with optional JSON body (`taxId`, `vatId`, `legalEntityName`).
 */
export async function POST(req: Request): Promise<Response> {
  let body: Record<string, unknown> = {};
  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/json")) {
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      } else {
        return NextResponse.json(
          {
            ok: false,
            error: "INVALID_JSON_BODY",
            message: "Expected a JSON object body.",
          },
          { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
        );
      }
    } catch {
      return NextResponse.json(
        {
          ok: false,
          error: "INVALID_JSON_BODY",
          message: "Malformed JSON request body.",
        },
        { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
      );
    }
  }
  return handleImporterAttestationRequest(req, body);
}
