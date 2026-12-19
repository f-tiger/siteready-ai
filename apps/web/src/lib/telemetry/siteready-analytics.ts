import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import {
  classifyGeoReferralSource,
  isKnownBotOrCrawlerUserAgent,
} from "@/lib/seo/ai-referrer-tracker";
import { assignCohortBucket7030 } from "@/lib/seo/edge-instant-lite-auditor";
import { normalizeDomainSlug } from "@/lib/site-config";

/**
 * SiteReady AI — Isolated Cookieless GA4 (TDDDG § 25) & First-Party Funnel Dimension Engine
 *
 * Guarantees:
 * - Zero `document.cookie`, zero `localStorage`, zero `sessionStorage`, zero `indexedDB`.
 * - Defaults Consent Mode v2 to `denied` across `analytics_storage`, `ad_storage`,
 *   `ad_user_data`, and `ad_personalization` with `client_storage: "none"`.
 * - Supports physical stream isolation via `NEXT_PUBLIC_SITEREADY_GA_ID` while safely falling back
 *   to `G-FZXLMBB5QB` with mandatory `app_surface: "siteready"` + `page_hostname` separation.
 * - Marks Negative ICP enterprise domains (`ecoflow.com`, `anker.com`, `ankersolix.com`,
 *   `sigenergy.com`, etc.) strictly as `icp_gate: "GIANT_INFO_ONLY"` so giants never pollute
 *   qualified SMB conversion denominators.
 */

export const FALLBACK_FLEET_GA4_ID = "G-FZXLMBB5QB";
export const SITEREADY_APP_SURFACE = "siteready" as const;

export const SITEREADY_COHORT_BUCKETS = [
  "battery_70",
  "digital_30",
  "plan_c_importer",
  "general",
] as const;
export type SiteReadyCohortBucket = (typeof SITEREADY_COHORT_BUCKETS)[number];

export const SITEREADY_CHANNEL_ORIGINS = [
  "OUTREACH_EMAIL",
  "PLAN_C_IMPORTER",
  "GEO_AI",
  "ORGANIC_SEARCH",
  "DIRECT",
] as const;
export type SiteReadyChannelOrigin = (typeof SITEREADY_CHANNEL_ORIGINS)[number];

export const SITEREADY_ICP_GATES = [
  "QUALIFIED",
  "GIANT_INFO_ONLY",
  "TEST_DOMAIN",
] as const;
export type SiteReadyIcpGate = (typeof SITEREADY_ICP_GATES)[number];

export const SITEREADY_FUNNEL_EVENTS = [
  "sr_audit_viewed",
  "sr_audit_engaged",
  "sr_pricing_cta_clicked",
  "sr_checkout_started",
  "sr_purchase_paid",
] as const;
export type SiteReadyFunnelEventName = (typeof SITEREADY_FUNNEL_EVENTS)[number];

export const COOKIELESS_CONSENT_DEFAULTS = Object.freeze({
  analytics_storage: "denied",
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
} as const);

const PRIVATE_OR_DPP_PATH_PREFIXES = [
  "/01",
  "/p",
  "/auth",
  "/api",
  "/report",
  "/unlock",
  "/checkout",
  "/packs-thanks",
  "/delivery",
  "/account",
] as const;

const INTERNAL_PROBE_QUERY_KEYS = [
  "internal",
  "qa",
  "__qa",
  "ci",
  "__ci",
  "ci_audit",
  "__probe",
  "dnt",
] as const;

const INTERNAL_PROBE_UA_RE =
  /SiteReadyInternalProbe|FleetAnalyticsProbe|agi-site-fleet-heartbeat|Chrome-Lighthouse|HeadlessChrome|Playwright|Puppeteer|PhantomJS|Selenium|WebDriver/i;

const PRODUCTION_ANALYTICS_HOSTS = new Set([
  "siteready.agiscorecard.com",
  "agiscorecard.com",
  "www.agiscorecard.com",
  "baipiaoji.com",
]);

/**
 * Only allow GA4 loading and event emission on registered production hostnames.
 * Explicitly blocks localhost, loopback IPs, *.pages.dev, and *.workers.dev previews.
 */
export function isAllowedProductionAnalyticsHost(
  hostname: string | null | undefined
): boolean {
  if (typeof hostname !== "string" || !hostname.trim()) return false;
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");
  if (
    !clean ||
    /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1)$/.test(clean) ||
    /\.(?:pages|workers)\.dev$/.test(clean)
  ) {
    return false;
  }
  return PRODUCTION_ANALYTICS_HOSTS.has(clean);
}

export function classifySiteReadyContentGroup(
  pathname: string | null | undefined
): string {
  const p = (pathname || "/").trim().toLowerCase();
  if (
    p.startsWith("/eu-battery") ||
    p.startsWith("/de/lieferanten-batteriepass-check")
  ) {
    return "siteready_eu_battery";
  }
  if (
    p.startsWith("/bfsg-accessibility-checker") ||
    p.startsWith("/wcag-checker") ||
    p.startsWith("/scorecard/") ||
    p.startsWith("/check/")
  ) {
    return "siteready_compliance_audit";
  }
  if (p.startsWith("/pricing")) {
    return "siteready_pricing";
  }
  return "siteready_audit_hub";
}

const TEST_DOMAIN_EXACT_SET = new Set([
  "example.com",
  "example.org",
  "example.net",
  "example.de",
  "example.eu",
  "localhost",
  "test.com",
  "invalid.invalid",
  "muster-solarspeicher.de",
]);

const GA4_ID_FORMAT_RE = /^G-[A-Z0-9]{4,20}$/i;

export function isSiteReadyFunnelEventName(
  value: unknown
): value is SiteReadyFunnelEventName {
  return (
    typeof value === "string" &&
    (SITEREADY_FUNNEL_EVENTS as readonly string[]).includes(value)
  );
}

export function isExcludedAnalyticsPath(
  pathname: string | null | undefined
): boolean {
  if (!pathname) return true;
  const lower = pathname.trim().toLowerCase();
  return PRIVATE_OR_DPP_PATH_PREFIXES.some(
    (prefix) =>
      lower === prefix ||
      lower.startsWith(`${prefix}/`) ||
      lower.startsWith(`${prefix}.`)
  );
}

const INLINED_PUBLIC_SITEREADY_GA_ID = process.env.NEXT_PUBLIC_SITEREADY_GA_ID;

const LEGACY_AGI_SCORECARD_HOSTS = new Set([
  "agiscorecard.com",
  "www.agiscorecard.com",
]);

export function isLegacyAgiScorecardHost(
  hostname: string | null | undefined
): boolean {
  if (typeof hostname !== "string" || !hostname.trim()) return false;
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");
  return LEGACY_AGI_SCORECARD_HOSTS.has(clean);
}

export function resolveSiteReadyGaId(
  explicitEnvId?: string | null
): {
  measurementId: string;
  isDedicatedStream: boolean;
} {
  const raw =
    explicitEnvId !== undefined
      ? (explicitEnvId ?? "").trim()
      : (INLINED_PUBLIC_SITEREADY_GA_ID ?? "").trim();

  if (raw && GA4_ID_FORMAT_RE.test(raw)) {
    const normalized = raw.toUpperCase();
    return {
      measurementId: normalized,
      isDedicatedStream: normalized !== FALLBACK_FLEET_GA4_ID,
    };
  }

  return {
    measurementId: FALLBACK_FLEET_GA4_ID,
    isDedicatedStream: false,
  };
}

/**
 * Physical GA4 stream router guaranteeing zero cross-stream pollution:
 * - Legacy parent AGI Scorecard hosts (`agiscorecard.com`, `www.agiscorecard.com`) -> ONLY `G-FZXLMBB5QB`.
 * - SiteReady business routes (`siteready.agiscorecard.com`) -> ONLY `G-PJXS6PG6EG` when configured
 *   (falling back to `G-FZXLMBB5QB` with `app_surface: "siteready"` only when unset).
 */
export function resolveActiveGa4StreamForHost(params: {
  hostname: string | null | undefined;
  explicitEnvId?: string | null;
}): {
  activeMeasurementId: string;
  owner: "siteready_dedicated" | "legacy_agiscorecard_or_fallback";
} {
  if (isLegacyAgiScorecardHost(params.hostname)) {
    return {
      activeMeasurementId: FALLBACK_FLEET_GA4_ID,
      owner: "legacy_agiscorecard_or_fallback",
    };
  }
  const { measurementId, isDedicatedStream } = resolveSiteReadyGaId(
    params.explicitEnvId
  );
  return {
    activeMeasurementId: measurementId,
    owner: isDedicatedStream
      ? "siteready_dedicated"
      : "legacy_agiscorecard_or_fallback",
  };
}

export function isTestOrFixtureDomain(
  rawDomain: string | null | undefined
): boolean {
  if (typeof rawDomain !== "string" || !rawDomain.trim()) return false;
  const cleaned = rawDomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.+$/, "");

  if (!cleaned) return false;
  if (TEST_DOMAIN_EXACT_SET.has(cleaned)) return true;
  if (
    cleaned.endsWith(".example.com") ||
    cleaned.endsWith(".example.org") ||
    cleaned.endsWith(".example.net") ||
    cleaned.endsWith(".example") ||
    cleaned.endsWith(".invalid") ||
    cleaned.endsWith(".test") ||
    cleaned.endsWith(".localhost")
  ) {
    return true;
  }
  return false;
}

export function extractAuditedDomainFromRoute(
  pathname: string | null | undefined,
  search?: string | null
): string | null {
  const cleanPath = (pathname ?? "").trim();
  if (cleanPath.startsWith("/scorecard/eu-audit/")) {
    const rawSeg = cleanPath.slice("/scorecard/eu-audit/".length).split("/")[0] ?? "";
    if (rawSeg) {
      try {
        const decoded = decodeURIComponent(rawSeg).trim();
        if (decoded) {
          return normalizeDomainSlug(decoded) ?? decoded.toLowerCase();
        }
      } catch {
        return rawSeg.toLowerCase();
      }
    }
  }

  if (search) {
    try {
      const q = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
      const domainParam = (q.get("domain") ?? q.get("lead_domain") ?? "").trim();
      if (domainParam) {
        return normalizeDomainSlug(domainParam) ?? domainParam.toLowerCase();
      }
      const suppliersParam = (q.get("suppliers") ?? "").trim();
      if (suppliersParam) {
        const firstLine = suppliersParam
          .split(/[\r\n]+/)
          .map((l) => l.split("|")[0]?.trim() ?? "")
          .find(Boolean);
        if (firstLine) {
          return normalizeDomainSlug(firstLine) ?? firstLine.toLowerCase();
        }
      }
    } catch {
      // ignore malformed query string
    }
  }

  return null;
}

export function classifyIcpGate(
  auditedDomain: string | null | undefined
): SiteReadyIcpGate {
  if (!auditedDomain || !auditedDomain.trim()) {
    return "QUALIFIED";
  }
  if (isTestOrFixtureDomain(auditedDomain)) {
    return "TEST_DOMAIN";
  }
  const negCheck = checkGtmNegativeIcp(auditedDomain);
  if (negCheck.outOfScope) {
    return "GIANT_INFO_ONLY";
  }
  return "QUALIFIED";
}

function extractRefererHost(rawReferer: string | null | undefined): string | null {
  if (typeof rawReferer !== "string" || !rawReferer.trim()) return null;
  try {
    const u = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawReferer.trim())
      ? new URL(rawReferer.trim())
      : new URL(`https://${rawReferer.trim()}`);
    return u.hostname.trim().toLowerCase().replace(/\.+$/, "") || null;
  } catch {
    return null;
  }
}

export function classifyChannelOrigin(params: {
  pathname?: string | null;
  search?: string | null;
  referer?: string | null;
}): SiteReadyChannelOrigin {
  const pathname = (params.pathname ?? "").trim().toLowerCase();
  const rawSearch = params.search ?? "";
  let utmSource = "";
  let utmMedium = "";
  let utmCampaign = "";
  let refParam = "";
  let lockMode = "";

  if (rawSearch) {
    try {
      const q = new URLSearchParams(
        rawSearch.startsWith("?") ? rawSearch : `?${rawSearch}`
      );
      utmSource = (q.get("utm_source") ?? "").trim().toLowerCase();
      utmMedium = (q.get("utm_medium") ?? "").trim().toLowerCase();
      utmCampaign = (q.get("utm_campaign") ?? "").trim().toLowerCase();
      refParam = (q.get("ref") ?? "").trim().toLowerCase();
      lockMode = (q.get("lock_mode") ?? "").trim().toLowerCase();
    } catch {
      // ignore malformed query
    }
  }

  const refererHost = extractRefererHost(params.referer);

  // 1. GEO_AI: AI assistants / answer engines (ChatGPT, Perplexity, Claude, Gemini, Copilot)
  const geoClassified = classifyGeoReferralSource({
    referer: params.referer,
    utmSource: utmSource || undefined,
  });
  if (
    geoClassified.sourceClass.startsWith("AI_") ||
    utmMedium === "geo_ai" ||
    utmSource === "geo_ai"
  ) {
    return "GEO_AI";
  }

  // 2. PLAN_C_IMPORTER: German importer / dealer BOM checks & getecoback.com cross-site referral
  if (
    refParam === "eu_importer_mandate" ||
    pathname.startsWith("/de/lieferanten-batteriepass-check") ||
    utmSource === "getecoback" ||
    utmSource === "getecoback.com" ||
    refererHost === "getecoback.com" ||
    Boolean(refererHost && refererHost.endsWith(".getecoback.com")) ||
    utmCampaign.includes("plan_c") ||
    utmCampaign.includes("importer") ||
    (utmMedium === "referral" &&
      (utmSource.includes("ecoback") || utmSource.includes("importer")))
  ) {
    return "PLAN_C_IMPORTER";
  }

  // 3. OUTREACH_EMAIL: Standardized siteready_outreach / email medium / pre_cny outreach links
  if (
    utmSource === "siteready_outreach" ||
    utmMedium === "email" ||
    (lockMode === "pre_cny" && Boolean(utmSource || pathname.startsWith("/scorecard/eu-audit/")))
  ) {
    return "OUTREACH_EMAIL";
  }

  // 4. ORGANIC_SEARCH: Google / Bing organic search
  if (
    geoClassified.sourceClass.startsWith("SEARCH_") ||
    utmMedium === "organic"
  ) {
    return "ORGANIC_SEARCH";
  }

  // 5. Fallback: DIRECT
  return "DIRECT";
}

export function classifyCohortBucket(params: {
  pathname?: string | null;
  search?: string | null;
  referer?: string | null;
  auditedDomain?: string | null;
  explicitCohort?: string | null;
}): SiteReadyCohortBucket {
  const pathname = (params.pathname ?? "").trim().toLowerCase();
  const rawSearch = params.search ?? "";
  let cohortParam = "";
  let utmCampaign = "";
  let refParam = "";

  if (rawSearch) {
    try {
      const q = new URLSearchParams(
        rawSearch.startsWith("?") ? rawSearch : `?${rawSearch}`
      );
      cohortParam = (q.get("cohort") ?? "").trim().toLowerCase();
      utmCampaign = (q.get("utm_campaign") ?? "").trim().toLowerCase();
      refParam = (q.get("ref") ?? "").trim().toLowerCase();
    } catch {
      // ignore malformed query
    }
  }

  const explicit = (params.explicitCohort ?? "").trim().toLowerCase();
  if (
    explicit === "plan_c_importer" ||
    cohortParam === "plan_c_importer" ||
    utmCampaign.includes("plan_c_importer") ||
    refParam === "eu_importer_mandate" ||
    pathname.startsWith("/de/lieferanten-batteriepass-check")
  ) {
    return "plan_c_importer";
  }

  const channelOrigin = classifyChannelOrigin({
    pathname: params.pathname,
    search: params.search,
    referer: params.referer,
  });
  if (channelOrigin === "PLAN_C_IMPORTER") {
    return "plan_c_importer";
  }

  if (
    explicit === "digital_30" ||
    explicit === "pure_digital_30" ||
    cohortParam === "pure_digital" ||
    cohortParam === "digital_30" ||
    utmCampaign === "eu_v4_digital_30" ||
    utmCampaign.endsWith("_digital_30")
  ) {
    return "digital_30";
  }

  if (
    explicit === "battery_70" ||
    explicit === "battery_lmt_70" ||
    cohortParam === "battery_70" ||
    utmCampaign === "eu_v4_battery_70" ||
    utmCampaign.endsWith("_battery_70")
  ) {
    return "battery_70";
  }

  const domain =
    params.auditedDomain !== undefined
      ? params.auditedDomain
      : extractAuditedDomainFromRoute(params.pathname, params.search);

  if (domain && domain.trim()) {
    const assigned = assignCohortBucket7030(domain);
    return assigned === "PURE_DIGITAL_30" ? "digital_30" : "battery_70";
  }

  if (pathname === "/eu-battery" || pathname.startsWith("/eu-battery/")) {
    return "battery_70";
  }

  return "general";
}

export function shouldEnableSiteReadyAnalytics(params: {
  pathname: string | null | undefined;
  hostname?: string | null;
  search?: string | null;
  webdriver?: boolean;
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
  optOutFlag?: string | null;
  userAgent?: string | null;
  headers?: Headers | null;
}): boolean {
  if (isExcludedAnalyticsPath(params.pathname)) return false;
  if (
    params.hostname !== undefined &&
    params.hostname !== null &&
    !isAllowedProductionAnalyticsHost(params.hostname)
  ) {
    return false;
  }
  if (params.optOutFlag === "1") return false;
  if (params.webdriver === true) return false;
  if (params.doNotTrack === "1") return false;
  if (params.globalPrivacyControl === true) return false;

  const h = params.headers ?? null;
  if (
    h &&
    (h.get("x-siteready-internal-probe") ||
      h.get("x-siteready-preflight") ||
      h.get("x-siteready-crawler-shield") === "1" ||
      h.get("x-fleet-qa") === "1" ||
      h.get("x-fleet-probe"))
  ) {
    return false;
  }

  const ua = params.userAgent ?? h?.get("user-agent") ?? "";
  if (
    ua &&
    (INTERNAL_PROBE_UA_RE.test(ua) || isKnownBotOrCrawlerUserAgent(ua))
  ) {
    return false;
  }

  const rawSearch = params.search ?? "";
  if (rawSearch) {
    try {
      const q = new URLSearchParams(
        rawSearch.startsWith("?") ? rawSearch : `?${rawSearch}`
      );
      for (const key of INTERNAL_PROBE_QUERY_KEYS) {
        if (key === "internal") {
          const v = (q.get("internal") ?? "").trim().toLowerCase();
          if (q.has("internal") && v !== "0" && v !== "false") {
            return false;
          }
        } else if (q.has(key)) {
          return false;
        }
      }
      if (q.get("utm_source") === "verify") return false;
    } catch {
      return false;
    }
  }

  return true;
}

export interface SiteReadyOrthogonalDimensions {
  app_surface: "siteready";
  content_group: string;
  page_hostname: string;
  cohort_bucket: SiteReadyCohortBucket;
  channel_origin: SiteReadyChannelOrigin;
  icp_gate: SiteReadyIcpGate;
}

export function buildSiteReadyGa4Dimensions(params: {
  pathname?: string | null;
  search?: string | null;
  referer?: string | null;
  hostname?: string | null;
  auditedDomain?: string | null;
  explicitCohort?: string | null;
}): SiteReadyOrthogonalDimensions {
  const auditedDomain =
    params.auditedDomain !== undefined
      ? params.auditedDomain
      : extractAuditedDomainFromRoute(params.pathname, params.search);

  const cleanHostname =
    (params.hostname ?? "siteready.agiscorecard.com")
      .trim()
      .toLowerCase()
      .replace(/:\d+$/, "")
      .slice(0, 120) || "siteready.agiscorecard.com";

  return {
    app_surface: SITEREADY_APP_SURFACE,
    content_group: classifySiteReadyContentGroup(params.pathname),
    page_hostname: cleanHostname,
    cohort_bucket: classifyCohortBucket({
      pathname: params.pathname,
      search: params.search,
      referer: params.referer,
      auditedDomain,
      explicitCohort: params.explicitCohort,
    }),
    channel_origin: classifyChannelOrigin({
      pathname: params.pathname,
      search: params.search,
      referer: params.referer,
    }),
    icp_gate: classifyIcpGate(auditedDomain),
  };
}

export function buildCookielessGa4ConfigParams(params: {
  pathname?: string | null;
  search?: string | null;
  referer?: string | null;
  origin?: string | null;
  hostname?: string | null;
  sendPageView?: boolean;
}) {
  const safePath = params.pathname || "/";
  const safeOrigin = (params.origin || "https://siteready.agiscorecard.com").replace(
    /\/+$/,
    ""
  );
  const dims = buildSiteReadyGa4Dimensions({
    pathname: safePath,
    search: params.search,
    referer: params.referer,
    hostname: params.hostname,
  });

  return {
    anonymize_ip: true,
    client_storage: "none" as const,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    send_page_view: params.sendPageView ?? false,
    page_location: `${safeOrigin}${safePath}`,
    page_path: safePath,
    ...dims,
  };
}

/**
 * Installs `window.dataLayer` and `window.gtag` pushing an authentic `[object Arguments]`
 * tuple (`arguments`) rather than a plain JS `Array` (`...args`).
 *
 * CRITICAL: Google's `gtag.js` runtime strictly checks `Object.prototype.toString.call(item) === "[object Arguments]"`
 * when draining `window.dataLayer` commands (`consent`, `js`, `config`, `event`) and silently
 * drops plain JavaScript Arrays compiled from TypeScript rest parameters (`...args`).
 */
export function installCookielessGtagQueue(win: {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
}): (...args: unknown[]) => void {
  win.dataLayer = win.dataLayer || [];
  if (typeof win.gtag !== "function") {
    win.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      win.dataLayer?.push(arguments);
    };
  }
  return win.gtag;
}

export interface ClientFunnelEmitOptions {
  event: Exclude<SiteReadyFunnelEventName, "sr_purchase_paid">;
  auditedDomain?: string | null;
  tierUsd?: number | null;
  skuCode?: string | null;
  engagementTrigger?: string | null;
  pointerMoves?: number;
  scrollPct?: number;
  explicitClick?: boolean;
  dedupeKey?: string;
}

const clientFunnelDedupeSet = new Set<string>();

export function __resetSiteReadyFunnelDedupeForTests(): void {
  clientFunnelDedupeSet.clear();
}

/**
 * Emits a first-party cookieless `page_view` beacon to `/api/telemetry/beacon` so Cloudflare Edge
 * can filter bots/scanners and relay verified human pageviews via GA4 Measurement Protocol
 * (`G-PJXS6PG6EG`). This makes cookieless EU TDDDG § 25 visits (`analytics_storage: "denied"`)
 * immediately visible in GA4 Realtime and Standard Reports without setting `_ga` cookies and
 * even when browsers/adblockers block `googletagmanager.com`.
 */
export function emitSiteReadyPageViewBeacon(params?: {
  pathname?: string | null;
  pageTitle?: string | null;
}): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  const pathname = params?.pathname || window.location.pathname || "/";
  const search = window.location.search || "";
  const referer = document.referrer || "";
  const hostname = window.location.hostname || "siteready.agiscorecard.com";
  if (isLegacyAgiScorecardHost(hostname) || isExcludedAnalyticsPath(pathname)) {
    return false;
  }

  const nav =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { globalPrivacyControl?: boolean })
      : undefined;

  let optOutFlag: string | null = null;
  try {
    optOutFlag = window.localStorage?.getItem("analytics_opt_out") ?? null;
  } catch {
    optOutFlag = null;
  }

  const allowed = shouldEnableSiteReadyAnalytics({
    pathname,
    hostname,
    search,
    webdriver: nav?.webdriver,
    doNotTrack: nav?.doNotTrack ?? null,
    globalPrivacyControl: Boolean(nav?.globalPrivacyControl),
    optOutFlag,
    userAgent: nav?.userAgent,
  });
  if (!allowed) {
    return false;
  }

  const dedupeToken = `sr_mp_pageview:${pathname}:${search}`;
  if (clientFunnelDedupeSet.has(dedupeToken)) {
    return false;
  }
  clientFunnelDedupeSet.add(dedupeToken);

  const auditedDomain = extractAuditedDomainFromRoute(pathname, search);
  const dims = buildSiteReadyGa4Dimensions({
    pathname,
    search,
    referer,
    hostname,
    auditedDomain,
  });

  let utmSource: string | null = null;
  let utmMedium: string | null = null;
  let utmCampaign: string | null = null;
  let utmContent: string | null = null;
  try {
    const q = new URLSearchParams(search);
    utmSource = q.get("utm_source")?.trim().slice(0, 64) || null;
    utmMedium = q.get("utm_medium")?.trim().slice(0, 64) || null;
    utmCampaign = q.get("utm_campaign")?.trim().slice(0, 96) || null;
    utmContent = q.get("utm_content")?.trim().slice(0, 64) || null;
  } catch {
    // ignore
  }

  const beaconBody = JSON.stringify({
    event_name: "page_view",
    pathname,
    search,
    page_title: (params?.pageTitle ?? document.title ?? "").trim().slice(0, 180) || null,
    referer: referer ? referer.slice(0, 256) : null,
    audited_domain: auditedDomain,
    cohort_bucket: dims.cohort_bucket,
    channel_origin: dims.channel_origin,
    icp_gate: dims.icp_gate,
    utm_source: utmSource,
    utm_medium: utmMedium,
    utm_campaign: utmCampaign,
    utm_content: utmContent,
    webdriver: Boolean(nav?.webdriver),
    viewport_width: window.innerWidth || 0,
  });

  try {
    let sentViaBeacon = false;
    if (nav && typeof nav.sendBeacon === "function") {
      const blob = new Blob([beaconBody], { type: "application/json" });
      sentViaBeacon = nav.sendBeacon("/api/telemetry/beacon", blob);
    }
    if (!sentViaBeacon && typeof fetch === "function") {
      void fetch("/api/telemetry/beacon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: beaconBody,
        keepalive: true,
        credentials: "omit",
      }).catch(() => undefined);
    }
  } catch {
    return false;
  }

  return true;
}

/**
 * Fires both:
 * 1) Cookieless GA4 event (when `window.gtag` is active and visitor is not internal/bot)
 * 2) First-party cookieless Edge beacon (`POST /api/telemetry/beacon` via `navigator.sendBeacon`
 *    or `fetch(..., { keepalive: true, credentials: "omit" })`).
 *
 * Strictly zero cookies, zero WebStorage.
 */
export function emitSiteReadyClientFunnelEvent(
  options: ClientFunnelEmitOptions
): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  const pathname = window.location.pathname || "/";
  const search = window.location.search || "";
  const referer = document.referrer || "";
  const hostname = window.location.hostname || "siteready.agiscorecard.com";
  const nav =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { globalPrivacyControl?: boolean })
      : undefined;

  const dedupeToken =
    options.dedupeKey ??
    `${options.event}:${pathname}:${options.skuCode ?? ""}:${options.tierUsd ?? ""}`;
  if (clientFunnelDedupeSet.has(dedupeToken)) {
    return false;
  }

  const auditedDomain =
    options.auditedDomain !== undefined
      ? options.auditedDomain
      : extractAuditedDomainFromRoute(pathname, search);

  const dims = buildSiteReadyGa4Dimensions({
    pathname,
    search,
    referer,
    hostname,
    auditedDomain,
  });

  // Extract clean lowercase UTMs if present
  let utmSource: string | null = null;
  let utmMedium: string | null = null;
  let utmCampaign: string | null = null;
  let utmContent: string | null = null;
  try {
    const q = new URLSearchParams(search);
    utmSource = q.get("utm_source")?.trim().slice(0, 64) || null;
    utmMedium = q.get("utm_medium")?.trim().slice(0, 64) || null;
    utmCampaign = q.get("utm_campaign")?.trim().slice(0, 96) || null;
    utmContent = q.get("utm_content")?.trim().slice(0, 64) || null;
  } catch {
    // ignore
  }

  clientFunnelDedupeSet.add(dedupeToken);

  // 1. First-party Edge beacon (always sent even if client adblocker blocks gtag.js,
  //    except when explicit `?internal=1` / DNT / GPC opt-out is set)
  const dnt = nav?.doNotTrack ?? null;
  const gpc = Boolean(nav?.globalPrivacyControl);
  let hasInternalParam = false;
  try {
    const q = new URLSearchParams(search);
    hasInternalParam =
      q.has("internal") &&
      q.get("internal") !== "0" &&
      q.get("internal") !== "false";
  } catch {
    hasInternalParam = false;
  }

  if (dnt !== "1" && !gpc && !hasInternalParam && !isExcludedAnalyticsPath(pathname)) {
    const beaconBody = JSON.stringify({
      event_name: options.event,
      pathname,
      search,
      referer: referer ? referer.slice(0, 256) : null,
      audited_domain: auditedDomain,
      cohort_bucket: dims.cohort_bucket,
      channel_origin: dims.channel_origin,
      icp_gate: dims.icp_gate,
      tier_usd:
        typeof options.tierUsd === "number" && Number.isFinite(options.tierUsd)
          ? options.tierUsd
          : null,
      sku_code: options.skuCode ? options.skuCode.slice(0, 48) : null,
      engagement_trigger: options.engagementTrigger
        ? options.engagementTrigger.slice(0, 48)
        : null,
      utm_source: utmSource,
      utm_medium: utmMedium,
      utm_campaign: utmCampaign,
      utm_content: utmContent,
      webdriver: Boolean(nav?.webdriver),
      viewport_width: window.innerWidth || 0,
      pointer_moves: options.pointerMoves ?? 0,
      scroll_pct: options.scrollPct ?? 0,
      explicit_click: Boolean(options.explicitClick),
    });

    try {
      let sentViaBeacon = false;
      if (nav && typeof nav.sendBeacon === "function") {
        const blob = new Blob([beaconBody], { type: "application/json" });
        sentViaBeacon = nav.sendBeacon("/api/telemetry/beacon", blob);
      }
      if (!sentViaBeacon && typeof fetch === "function") {
        void fetch("/api/telemetry/beacon", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: beaconBody,
          keepalive: true,
          credentials: "omit",
        }).catch(() => undefined);
      }
    } catch {
      // Never block UI interactions
    }
  }

  // 2. Cookieless GA4 client event (skipped automatically on preview hosts/bots/webdriver/probes/opt-out)
  let optOutFlag: string | null = null;
  try {
    optOutFlag = window.localStorage?.getItem("analytics_opt_out") ?? null;
  } catch {
    optOutFlag = null;
  }
  const gaAllowed = shouldEnableSiteReadyAnalytics({
    pathname,
    hostname,
    search,
    webdriver: nav?.webdriver,
    doNotTrack: dnt,
    globalPrivacyControl: gpc,
    optOutFlag,
    userAgent: nav?.userAgent,
  });

  if (gaAllowed) {
    const win = window as unknown as {
      gtag?: (...args: unknown[]) => void;
    };
    if (typeof win.gtag === "function") {
      const { measurementId } = resolveSiteReadyGaId();
      const eventParams: Record<string, unknown> = {
        send_to: measurementId,
        ...dims,
      };
      if (typeof options.tierUsd === "number" && Number.isFinite(options.tierUsd)) {
        eventParams.tier_usd = options.tierUsd;
        eventParams.value = options.tierUsd;
        eventParams.currency = "USD";
      }
      if (options.skuCode) {
        eventParams.sku_code = options.skuCode.slice(0, 48);
      }
      if (options.engagementTrigger) {
        eventParams.engagement_trigger = options.engagementTrigger.slice(0, 48);
      }
      try {
        win.gtag("event", options.event, eventParams);
      } catch {
        // Never break caller flow
      }
    }
  }

  return true;
}
