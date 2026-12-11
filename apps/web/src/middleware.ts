import { type NextRequest, NextResponse } from "next/server";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  buildCookieFreeDppHeaders,
  extractEffectiveRequestHost,
  isPlatformDefaultHost,
  normalizeRequestHost,
  verifyTenantHostForGtin,
} from "@/lib/dpp/tenant-host";

const GS1_ROUTE_RE = /^\/01\/([^/]+)(?:\/(21|10)\/([^/]+))?\/?$/;

function prefersJsonLd(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  const lower = acceptHeader.toLowerCase();
  if (!lower.includes("application/ld+json")) return false;
  // If browser explicitly sends text/html first (standard navigation), keep HTML unless ld+json is sole/preferred
  const ldIdx = lower.indexOf("application/ld+json");
  const htmlIdx = lower.indexOf("text/html");
  if (htmlIdx === -1) return true;
  return ldIdx < htmlIdx;
}

function applyDppHeadersToNextResponse(
  res: NextResponse,
  hasSensitiveToken: boolean
): NextResponse {
  const cacheControl = hasSensitiveToken
    ? "private, no-store"
    : "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";
  const dppHeaders = buildCookieFreeDppHeaders({
    "Cache-Control": cacheControl,
  });
  dppHeaders.forEach((value, key) => {
    res.headers.set(key, value);
  });
  res.headers.delete("set-cookie");
  return res;
}

export async function middleware(req: NextRequest): Promise<Response> {
  const { pathname, searchParams } = req.nextUrl;

  // Never intercept Next.js static chunks
  if (pathname.startsWith("/_next/")) {
    return NextResponse.next();
  }

  const effectiveHost = extractEffectiveRequestHost(req);
  const normalizedHost = normalizeRequestHost(effectiveHost);
  const isDefaultHost = isPlatformDefaultHost(normalizedHost);
  const isGs1Path = pathname === "/01" || pathname.startsWith("/01/");

  // Custom BYOC CNAME (`Host: id.customer.de`) may only serve GS1 `/01/*` and `/api/dpp/*`
  if (!isDefaultHost && !isGs1Path && !pathname.startsWith("/api/dpp/")) {
    return new Response("Not Found", {
      status: 404,
      headers: buildCookieFreeDppHeaders({
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      }),
    });
  }

  // Attach `X-Robots-Tag: noindex` HTTP header on `/scorecard/eu-audit/[domain]` when opted out
  if (pathname.startsWith("/scorecard/eu-audit/")) {
    const rawSeg = pathname.slice("/scorecard/eu-audit/".length).split("/")[0] ?? "";
    let candidateDomain = "";
    try {
      candidateDomain = decodeURIComponent(rawSeg).trim().toLowerCase().replace(/\.+$/, "");
    } catch {
      candidateDomain = "";
    }
    const nextRes = NextResponse.next();
    if (candidateDomain) {
      try {
        const env = await resolveDppEnv();
        const optRow = await env.DB_EU.prepare(
          "SELECT domain FROM gtm_public_optouts WHERE domain = ? LIMIT 1"
        )
          .bind(candidateDomain)
          .first<{ domain: string }>()
          .catch(() => null);
        if (optRow?.domain) {
          nextRes.headers.set("X-Robots-Tag", "noindex");
        }
      } catch {
        // Non-blocking if DB_EU binding is absent
      }
    }
    return nextRes;
  }

  // Leave all existing SiteReady marketing, core API, and fleet-account routes untouched
  if (!isGs1Path) {
    return NextResponse.next();
  }

  const match = GS1_ROUTE_RE.exec(pathname);
  const gtinSegment = match?.[1];
  const aiSegment = match?.[2];
  const idSegment = match?.[3];

  // Enforce BYOC custom CNAME tenant isolation at the Edge middleware boundary
  if (!isDefaultHost && gtinSegment) {
    const env = await resolveDppEnv();
    const hostCheck = await verifyTenantHostForGtin(env.DB_EU, gtinSegment, normalizedHost);
    if (!hostCheck.allowed) {
      return new Response("Digital Product Passport Not Found", {
        status: 404,
        headers: buildCookieFreeDppHeaders({
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        }),
      });
    }
  }

  const hasSensitiveToken =
    searchParams.has("grant_token") || searchParams.has("authority_token");

  // Content negotiation: `Accept: application/ld+json` -> rewrite cleanly to `/01/[gtin]/jsonld`
  if (
    gtinSegment &&
    aiSegment &&
    idSegment &&
    !pathname.endsWith("/jsonld") &&
    prefersJsonLd(req.headers.get("accept"))
  ) {
    const rewriteUrl = req.nextUrl.clone();
    rewriteUrl.pathname = `/01/${gtinSegment}/jsonld`;
    rewriteUrl.searchParams.set("ai", aiSegment);
    rewriteUrl.searchParams.set("id", idSegment);

    const requestHeaders = new Headers(req.headers);
    requestHeaders.set("x-gs1-original-path", pathname);
    const rewritten = NextResponse.rewrite(rewriteUrl, {
      request: { headers: requestHeaders },
    });
    return applyDppHeadersToNextResponse(rewritten, hasSensitiveToken);
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-dpp-host", normalizedHost);
  const res = NextResponse.next({
    request: { headers: requestHeaders },
  });
  return applyDppHeadersToNextResponse(res, hasSensitiveToken);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
