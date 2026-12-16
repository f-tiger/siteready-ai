import { type NextFetchEvent, type NextRequest, NextResponse } from "next/server";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import { maybeScheduleEdgeTelegramWatchdog } from "@/lib/gtm/telegram-delivery-ledger";
import {
  buildCookieFreeDppHeaders,
  extractEffectiveRequestHost,
  isPlatformDefaultHost,
  normalizeRequestHost,
  verifyTenantHostForGtin,
} from "@/lib/dpp/tenant-host";
import {
  recordHumanGeoReferralHit,
  shouldBlockGa4AndHumanDwellForRequest,
} from "@/lib/seo/ai-referrer-tracker";
import { resolveRobotsTagForPath } from "@/lib/seo/crawler-policy";
import { buildGuideMarkdownResponse } from "@/lib/seo/seed-clusters";
import {
  classifyEdgeFunnelTraffic,
  extractCloudflareAsnAndCountry,
  isPublicCloudDatacenterAsn,
  recordEdgeFunnelEvent,
} from "@/lib/telemetry/edge-funnel-classifier";

const GS1_ROUTE_RE = /^\/01\/([^/]+)(?:\/(21|10)\/([^/]+))?\/?$/;
const PRE_GTIN_SUBPATH_RE = /^\/p\/([^/]+)\/([^/]+)\/(10|21)\/([^/]+)\/?$/;
const GUIDE_ROUTE_RE = /^\/eu-battery\/guides\/([^/]+)\/([^/]+)\/?$/;
const INDEXNOW_KEY_TXT_RE = /^\/([a-zA-Z0-9-]{8,128})\.txt$/;
const STATIC_ROOT_TXT_NAMES = new Set(["robots", "llms", "llms-full"]);
const EDGE_FUNNEL_SURFACE_RE =
  /^\/(?:scorecard\/eu-audit(?:\/|$)|eu-battery(?:\/|$)|de\/lieferanten-batteriepass-check(?:\/|$))/i;

async function maybeCaptureMiddlewarePreScanFunnelHit(req: NextRequest): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") return;
  const pathname = req.nextUrl.pathname;
  if (!EDGE_FUNNEL_SURFACE_RE.test(pathname)) return;

  const search = req.nextUrl.search;
  const { asn, asOrganization, countryCode } = extractCloudflareAsnAndCountry(req);
  const preCheck = classifyEdgeFunnelTraffic({
    method: req.method,
    headers: req.headers,
    pathname,
    search,
    asn,
    asOrganization,
  });
  const needsPostSendAsnLookup =
    preCheck.trafficClass === "human_icp_buyer" &&
    isPublicCloudDatacenterAsn(asn, asOrganization);

  if (preCheck.trafficClass === "human_icp_buyer" && !needsPostSendAsnLookup) {
    // Real human pageviews are emitted via client-side sendBeacon (`SiteReadyAnalytics`)
    // so SSR HTML renders and client beacons never double-count human_icp_buyer views.
    return;
  }

  try {
    const env = await resolveDppEnv();
    if (needsPostSendAsnLookup) {
      // Only persist from middleware if post-send window check actually downgrades it to email_scanner_prefetch
      const probe = await recordEdgeFunnelEvent(env.DB_EU, {
        eventName: "sr_audit_viewed",
        method: req.method,
        headers: req.headers,
        pathname,
        search,
        referer: req.headers.get("referer"),
        countryCode,
        asn,
        asOrganization,
      });
      if (probe.trafficClass === "human_icp_buyer") {
        await env.DB_EU.prepare("DELETE FROM sr_edge_funnel_events WHERE event_id = ?")
          .bind(probe.eventId)
          .run()
          .catch(() => null);
      }
      return;
    }

    await recordEdgeFunnelEvent(env.DB_EU, {
      eventName: "sr_audit_viewed",
      method: req.method,
      headers: req.headers,
      pathname,
      search,
      referer: req.headers.get("referer"),
      countryCode,
      asn,
      asOrganization,
    });
  } catch {
    // Strictly non-blocking when DB_EU binding is absent
  }
}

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

function prefersMarkdown(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  const lower = acceptHeader.toLowerCase();
  const mdIdx = lower.indexOf("text/markdown");
  const xMdIdx = lower.indexOf("text/x-markdown");
  const effectiveMdIdx =
    mdIdx === -1 ? xMdIdx : xMdIdx === -1 ? mdIdx : Math.min(mdIdx, xMdIdx);
  if (effectiveMdIdx === -1) return false;
  const htmlIdx = lower.indexOf("text/html");
  if (htmlIdx === -1) return true;
  return effectiveMdIdx < htmlIdx;
}

function applyDppHeadersToNextResponse(
  res: NextResponse,
  hasSensitiveToken: boolean,
  robotsDirective: string | null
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
  if (robotsDirective) {
    res.headers.set("X-Robots-Tag", robotsDirective);
  }
  res.headers.delete("set-cookie");
  return res;
}

export async function middleware(
  req: NextRequest,
  event?: NextFetchEvent
): Promise<Response> {
  const { pathname, searchParams } = req.nextUrl;

  // Never intercept Next.js static chunks
  if (pathname.startsWith("/_next/")) {
    return NextResponse.next();
  }

  const effectiveHost = extractEffectiveRequestHost(req);
  const normalizedHost = normalizeRequestHost(effectiveHost);
  const isDefaultHost = isPlatformDefaultHost(normalizedHost);
  const isGs1Path = pathname === "/01" || pathname.startsWith("/01/");
  const isPreGtinShortlinkPath = pathname === "/p" || pathname.startsWith("/p/");

  const isFleetIndexNowKeyHost =
    (normalizedHost === "agiscorecard.com" || normalizedHost === "getecoback.com") &&
    INDEXNOW_KEY_TXT_RE.test(pathname) &&
    !STATIC_ROOT_TXT_NAMES.has(pathname.slice(1, -4).toLowerCase());

  // Custom BYOC CNAME (`Host: id.customer.de`) may only serve GS1 `/01/*`, Pre-GTIN `/p/*`, and `/api/dpp/*`
  if (
    !isDefaultHost &&
    !isFleetIndexNowKeyHost &&
    !isGs1Path &&
    !isPreGtinShortlinkPath &&
    !pathname.startsWith("/api/dpp/")
  ) {
    return new Response("Not Found", {
      status: 404,
      headers: buildCookieFreeDppHeaders({
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      }),
    });
  }

  // Zero-cookie GDPR-clean Pre-GTIN shortlinks (`/p/[brand]/[sku]` and `/p/[brand]/[sku]/(10|21)/[id]`)
  if (isPreGtinShortlinkPath) {
    const requestHeaders = new Headers(req.headers);
    requestHeaders.set("x-dpp-host", normalizedHost);
    const subMatch = PRE_GTIN_SUBPATH_RE.exec(pathname);
    if (subMatch) {
      const rewriteUrl = req.nextUrl.clone();
      rewriteUrl.pathname = `/p/${subMatch[1]}/${subMatch[2]}`;
      if (subMatch[3] === "10") {
        rewriteUrl.searchParams.set("ai10", decodeURIComponent(subMatch[4]));
      } else {
        rewriteUrl.searchParams.set("ai21", decodeURIComponent(subMatch[4]));
      }
      const rewritten = NextResponse.rewrite(rewriteUrl, {
        request: { headers: requestHeaders },
      });
      return applyDppHeadersToNextResponse(rewritten, false, "noindex, nofollow");
    }
    const res = NextResponse.next({
      request: { headers: requestHeaders },
    });
    return applyDppHeadersToNextResponse(res, false, "noindex, nofollow");
  }

  // Rewrite root IndexNow key file `/<32-hex>.txt` -> `/[indexnow_key].txt?key=<32-hex>`
  const indexNowMatch = INDEXNOW_KEY_TXT_RE.exec(pathname);
  if (
    indexNowMatch &&
    !STATIC_ROOT_TXT_NAMES.has(indexNowMatch[1].toLowerCase())
  ) {
    const rewriteUrl = req.nextUrl.clone();
    rewriteUrl.pathname = "/[indexnow_key].txt";
    rewriteUrl.searchParams.set("key", indexNowMatch[1]);
    return NextResponse.rewrite(rewriteUrl);
  }

  // Bot/Crawler shield evaluation (short-circuits human dwell / GA4 / D1 referral writes on bots)
  const userAgent = req.headers.get("user-agent");
  const isCrawlerOrBlockedAnalytics = shouldBlockGa4AndHumanDwellForRequest({
    userAgent,
    secPurpose: req.headers.get("sec-purpose"),
    purpose: req.headers.get("purpose"),
    dnt: req.headers.get("dnt"),
    secGpc: req.headers.get("sec-gpc"),
  });

  // Content negotiation on `/eu-battery/guides/[locale]/[slug]`: `Accept: text/markdown` or `?format=md`
  const guideMatch = GUIDE_ROUTE_RE.exec(pathname);
  if (
    guideMatch &&
    (searchParams.get("format")?.toLowerCase() === "md" ||
      prefersMarkdown(req.headers.get("accept")))
  ) {
    return buildGuideMarkdownResponse(
      decodeURIComponent(guideMatch[1]),
      decodeURIComponent(guideMatch[2]),
      req.nextUrl.origin
    );
  }

  // Enforce `X-Robots-Tag: noindex, nofollow` on non-showcase `/scorecard/eu-audit/[domain]` and opted-out domains
  if (pathname === "/scorecard/eu-audit" || pathname.startsWith("/scorecard/eu-audit/")) {
    await maybeCaptureMiddlewarePreScanFunnelHit(req);
    const rawSeg = pathname.startsWith("/scorecard/eu-audit/")
      ? (pathname.slice("/scorecard/eu-audit/".length).split("/")[0] ?? "")
      : "";
    let candidateDomain = "";
    try {
      candidateDomain = decodeURIComponent(rawSeg).trim().toLowerCase().replace(/\.+$/, "");
    } catch {
      candidateDomain = "";
    }
    let isOptedOut = false;
    let isVerifiedSitemapShowcase = false;
    if (candidateDomain) {
      try {
        const env = await resolveDppEnv();
        const [optRow, leadRow] = await Promise.all([
          env.DB_EU.prepare(
            "SELECT domain FROM gtm_public_optouts WHERE domain = ? LIMIT 1"
          )
            .bind(candidateDomain)
            .first<{ domain: string }>()
            .catch(() => null),
          env.DB_EU.prepare(
            "SELECT audit_live_verified FROM gtm_leads WHERE domain = ? AND audit_live_verified = 1 LIMIT 1"
          )
            .bind(candidateDomain)
            .first<{ audit_live_verified: number }>()
            .catch(() => null),
        ]);
        isOptedOut = Boolean(optRow?.domain);
        isVerifiedSitemapShowcase = Number(leadRow?.audit_live_verified ?? 0) === 1;
      } catch {
        // Non-blocking if DB_EU binding is absent
      }
    }
    const isShowcaseScorecard =
      (searchParams.get("showcase") === "1" || isVerifiedSitemapShowcase) && !isOptedOut;
    const robotsTag = isOptedOut
      ? "noindex"
      : resolveRobotsTagForPath(pathname, {
          isShowcaseScorecard,
          isOptedOut: false,
        });
    const reqHeaders = new Headers(req.headers);
    if (isCrawlerOrBlockedAnalytics) {
      reqHeaders.set("x-siteready-crawler-shield", "1");
    }
    const nextRes = NextResponse.next({ request: { headers: reqHeaders } });
    if (robotsTag) {
      nextRes.headers.set("X-Robots-Tag", robotsTag);
    }
    return nextRes;
  }

  // Non-GS1 public marketing, guide, micro-tool, core API, and fleet-account routes
  if (!isGs1Path) {
    maybeScheduleEdgeTelegramWatchdog({
      pathname,
      waitUntil: event ? (promise) => event.waitUntil(promise) : null,
    });
    await maybeCaptureMiddlewarePreScanFunnelHit(req);
    const referer = req.headers.get("referer");
    const utmSource = searchParams.get("utm_source");
    const isTrackablePublicGet =
      req.method === "GET" &&
      !pathname.startsWith("/api/") &&
      !pathname.startsWith("/auth/") &&
      (Boolean(referer) || Boolean(utmSource));

    if (isTrackablePublicGet && !isCrawlerOrBlockedAnalytics) {
      try {
        const env = await resolveDppEnv();
        await recordHumanGeoReferralHit(env.DB_EU, {
          landingPath: `${pathname}${req.nextUrl.search}`,
          referer,
          utmSource,
          userAgent,
          secPurpose: req.headers.get("sec-purpose"),
          purpose: req.headers.get("purpose"),
        }).catch(() => null);
      } catch {
        // Non-blocking if DB_EU binding is absent in unit tests
      }
    }

    const reqHeaders = new Headers(req.headers);
    if (isCrawlerOrBlockedAnalytics) {
      reqHeaders.set("x-siteready-crawler-shield", "1");
    }
    const nextRes = NextResponse.next({ request: { headers: reqHeaders } });
    const robotsTag = resolveRobotsTagForPath(pathname);
    if (robotsTag) {
      nextRes.headers.set("X-Robots-Tag", robotsTag);
    }
    if (
      pathname.startsWith("/api/webhooks/") ||
      pathname.startsWith("/api/internal/") ||
      pathname === "/api/mcp" ||
      pathname.startsWith("/api/mcp/") ||
      pathname.startsWith("/llms") ||
      ((req.method === "GET" || req.method === "HEAD") &&
        pathname.startsWith("/scorecard/eu-audit/"))
    ) {
      nextRes.headers.set("X-SiteReady-Edge-Preflight", "ok");
    }
    return nextRes;
  }

  const match = GS1_ROUTE_RE.exec(pathname);
  const gtinSegment = match?.[1];
  const aiSegment = match?.[2];
  const idSegment = match?.[3];
  const gs1RobotsTag = resolveRobotsTagForPath(pathname);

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
    return applyDppHeadersToNextResponse(rewritten, hasSensitiveToken, gs1RobotsTag);
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-dpp-host", normalizedHost);
  const res = NextResponse.next({
    request: { headers: requestHeaders },
  });
  return applyDppHeadersToNextResponse(res, hasSensitiveToken, gs1RobotsTag);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
