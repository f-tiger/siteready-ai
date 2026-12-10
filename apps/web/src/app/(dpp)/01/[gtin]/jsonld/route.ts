import { handleGs1PassportRequest } from "@/app/(dpp)/_lib/dpp-view";
import type { Gs1IdentifierType } from "@/lib/dpp/gs1";

export const dynamic = "force-dynamic";

const ORIGINAL_PATH_RE = /\/01\/([^/]+)\/(21|10)\/([^/?#]+)/;

function extractRewriteTarget(
  req: Request,
  fallbackGtin: string
): {
  gtin: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
} {
  const url = new URL(req.url);
  const sp = url.searchParams;

  // 1. Check original path headers passed by Next.js middleware rewrites
  const pathCandidates = [
    req.headers.get("x-gs1-original-path"),
    req.headers.get("x-matched-path"),
    req.headers.get("x-invoke-path"),
    req.headers.get("x-forwarded-uri"),
  ];
  for (const candidate of pathCandidates) {
    if (!candidate) continue;
    const match = ORIGINAL_PATH_RE.exec(candidate);
    if (match?.[1] && match[2] && match[3]) {
      return {
        gtin: match[1],
        identifierType: match[2] === "21" ? "SERIAL" : "BATCH",
        identifierValue: match[3],
      };
    }
  }

  // 2. Check explicit query parameters (`?ai=21&id=...`, `?serial=...`, `?batch=...`, `?type=SERIAL&value=...`)
  const serialParam = sp.get("serial");
  if (serialParam !== null) {
    return { gtin: fallbackGtin, identifierType: "SERIAL", identifierValue: serialParam };
  }
  const batchParam = sp.get("batch");
  if (batchParam !== null) {
    return { gtin: fallbackGtin, identifierType: "BATCH", identifierValue: batchParam };
  }

  const ai = sp.get("ai");
  const rawType = (sp.get("identifierType") ?? sp.get("type") ?? "").toUpperCase();
  const identifierType: Gs1IdentifierType =
    ai === "10" || rawType === "BATCH" ? "BATCH" : "SERIAL";
  const identifierValue =
    sp.get("identifierValue") ?? sp.get("value") ?? sp.get("id") ?? "MODEL-SPEC";

  return {
    gtin: fallbackGtin,
    identifierType,
    identifierValue,
  };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ gtin: string }> }
): Promise<Response> {
  const { gtin } = await context.params;
  const target = extractRewriteTarget(req, gtin);

  // Force JSON-LD content negotiation on the dedicated `/01/[gtin]/jsonld` endpoint
  const headers = new Headers(req.headers);
  headers.set("accept", "application/ld+json");
  const jsonLdReq = new Request(req.url, {
    method: req.method,
    headers,
  });

  return handleGs1PassportRequest(jsonLdReq, target);
}
