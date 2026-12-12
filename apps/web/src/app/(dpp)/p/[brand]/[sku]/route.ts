import { resolvePreGtinShortlink } from "@/lib/dpp/pre-gtin-resolver";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  buildCookieFreeDppHeaders,
  extractEffectiveRequestHost,
} from "@/lib/dpp/tenant-host";

export const dynamic = "force-dynamic";

interface PreGtinRouteContext {
  params: Promise<{ brand: string; sku: string }>;
}

function buildErrorHtml(status: 403 | 404, title: string, detail: string): string {
  const safeTitle = title
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const safeDetail = detail
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    '  <meta name="robots" content="noindex, nofollow">',
    `  <title>${status} — ${safeTitle}</title>`,
    "  <style>body{font-family:system-ui,-apple-system,sans-serif;margin:40px auto;max-width:640px;padding:0 16px;color:#0f172a;line-height:1.5}</style>",
    "</head>",
    "<body>",
    `  <main><h1>${status} — ${safeTitle}</h1><p>${safeDetail}</p></main>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/**
 * Zero-Cookie GDPR-Clean Pre-GTIN Shortlink Endpoint (`GET /p/[brand]/[sku]`)
 *
 * Documented AGENTS.md customer-document privacy exception:
 * - Zero `Set-Cookie`, zero GA4 / tracking scripts, zero external Google Fonts
 * - `X-Robots-Tag: noindex, nofollow`
 * - HTTP 200 trilingual (DE / EN / FR) Pre-Shipment Readiness card while `gtin14_bound IS NULL`
 * - Instant edge-cached HTTP 307 redirect to `/01/{gtin14}` once `gtin14_bound` is populated
 */
export async function GET(
  req: Request,
  context: PreGtinRouteContext
): Promise<Response> {
  const { brand, sku } = await Promise.resolve(context.params);
  const env = await resolveDppEnv();
  const url = new URL(req.url);
  const requestHost = extractEffectiveRequestHost(req);

  const resolution = await resolvePreGtinShortlink(env.DB_EU, {
    brandSlug: brand,
    skuSlug: sku,
    queryParams: url.searchParams,
    requestOrigin: url.origin,
    requestHost,
  });

  if (resolution.kind === "FORBIDDEN_NEGATIVE_ICP") {
    const headers = buildCookieFreeDppHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    });
    return new Response(
      buildErrorHtml(
        403,
        "Enterprise Out of SMB Compliance Scope",
        resolution.reason
      ),
      { status: 403, headers }
    );
  }

  if (resolution.kind === "NOT_FOUND") {
    const headers = buildCookieFreeDppHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    });
    return new Response(
      buildErrorHtml(
        404,
        "Pre-Shipment Battery Shortlink Not Found",
        "No registered EU Regulation (EU) 2023/1542 Pre-GTIN shortlink alias matches this brand and SKU."
      ),
      { status: 404, headers }
    );
  }

  if (resolution.kind === "REDIRECT_GS1_DIGITAL_LINK") {
    const headers = buildCookieFreeDppHeaders({
      Location: resolution.redirectPath,
      "Cache-Control": "public, max-age=300, s-maxage=3600",
      "X-Robots-Tag": "noindex, nofollow",
    });
    return new Response(null, { status: 307, headers });
  }

  const accept = (req.headers.get("accept") ?? "").toLowerCase();
  if (
    accept.includes("application/ld+json") &&
    !accept.includes("text/html")
  ) {
    const jsonHeaders = buildCookieFreeDppHeaders({
      "Content-Type": "application/ld+json; charset=utf-8",
      "Cache-Control": "public, max-age=60, s-maxage=300",
      "X-Robots-Tag": "noindex, nofollow",
    });
    return new Response(JSON.stringify(resolution.jsonLd), {
      status: 200,
      headers: jsonHeaders,
    });
  }

  const htmlHeaders = buildCookieFreeDppHeaders({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "public, max-age=60, s-maxage=300",
    "X-Robots-Tag": "noindex, nofollow",
  });

  return new Response(resolution.html, {
    status: 200,
    headers: htmlHeaders,
  });
}
