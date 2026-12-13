import {
  type D1DatabaseLike,
  type DppCloudflareEnv,
  sha256Hex,
} from "@/lib/dpp/runtime";
import {
  checkGtmNegativeIcp,
  detectScannerOrBotHeaders,
} from "@/lib/gtm/human-intent-guard";
import { isKnownBotOrCrawlerUserAgent } from "@/lib/seo/ai-referrer-tracker";
import { normalizeDomainSlug } from "@/lib/site-config";
import {
  FALLBACK_FLEET_GA4_ID,
  SITEREADY_APP_SURFACE,
  type SiteReadyChannelOrigin,
  type SiteReadyCohortBucket,
  type SiteReadyFunnelEventName,
  type SiteReadyIcpGate,
  classifyChannelOrigin,
  classifyCohortBucket,
  classifyIcpGate,
  extractAuditedDomainFromRoute,
  isSiteReadyFunnelEventName,
  isTestOrFixtureDomain,
} from "./siteready-analytics";

/**
 * First-Party Cookieless Edge Denoised Traffic Classifier, D1 Funnel Store & GA4 MP Bridge
 *
 * - Zero `Set-Cookie`, zero `localStorage`, zero raw IP persistence (EU TDDDG § 25).
 * - Classifies every incoming funnel hit into 4 strict `traffic_class` buckets:
 *   1. `email_scanner_prefetch`: `HEAD` preflight, SafeLinks / Proofpoint / Mimecast / Barracuda,
 *      headless browsers, and public cloud datacenter ASNs hitting within the post-send window.
 *   2. `ci_or_internal_probe`: `X-SiteReady-Internal-Probe`, `?internal=1`, CI probes, or `example.com` test domains.
 *   3. `giant_negative_icp`: Hard Negative ICP denylist (`ecoflow.com`, `anker.com`, `ankersolix.com`, `sigenergy.com`, etc.).
 *   4. `human_icp_buyer`: Verified real human SMB/importer prospects.
 */

export const EDGE_TRAFFIC_CLASSES = [
  "email_scanner_prefetch",
  "ci_or_internal_probe",
  "giant_negative_icp",
  "human_icp_buyer",
] as const;

export type EdgeTrafficClass = (typeof EDGE_TRAFFIC_CLASSES)[number];

export const CLOUD_ASN_POST_SEND_WINDOW_SECONDS = 300; // 5 minutes post-send prefetch window

const PUBLIC_CLOUD_DATACENTER_ASNS = new Set<number>([
  16509, // Amazon AWS
  14618, // Amazon AWS
  38895, // Amazon AWS AP
  8075, // Microsoft Azure / Office 365 SafeLinks
  8068, // Microsoft Corp
  8069, // Microsoft Corp
  15169, // Google Cloud / GCP
  396982, // Google Cloud
  14061, // DigitalOcean
  24940, // Hetzner
  16276, // OVHcloud
  31898, // Oracle Cloud
  63949, // Akamai / Linode
  20473, // Vultr / Choopa
  45102, // Alibaba Cloud
  132203, // Tencent Cloud
  12876, // Scaleway
  60068, // Datacamp Limited
  51167, // Contabo
  9009, // M247
  13335, // Cloudflare Workers / Warp egress
]);

const PUBLIC_CLOUD_ORG_RE =
  /\b(?:amazon|aws|microsoft|azure|google\s+cloud|digitalocean|hetzner|ovh|oracle\s+cloud|linode|vultr|choopa|alibaba\s+cloud|tencent\s+cloud|scaleway|datacamp|contabo|m247)\b/i;

const INTERNAL_PROBE_UA_RE =
  /SiteReadyInternalProbe|FleetAnalyticsProbe|agi-site-fleet-heartbeat|GitHub-Actions|SiteReadyAI-OutreachCompiler|SiteReadyAI-AutoDispatcher/i;

const EMAIL_GATEWAY_UA_RE =
  /SafeLinks|Microsoft\s+Office|ms-office|Proofpoint|Mimecast|Barracuda|TrendMicro| Symantec|Sophos|FireEye|Forcepoint|IronPort|Cisco\s+ESA|hornetsecurity|retarus|SpamTitan/i;

export function isPublicCloudDatacenterAsn(
  asn: number | null | undefined,
  asOrganization?: string | null
): boolean {
  if (typeof asn === "number" && Number.isInteger(asn) && asn > 0) {
    if (PUBLIC_CLOUD_DATACENTER_ASNS.has(asn)) {
      return true;
    }
  }
  if (typeof asOrganization === "string" && asOrganization.trim()) {
    if (PUBLIC_CLOUD_ORG_RE.test(asOrganization)) {
      return true;
    }
  }
  return false;
}

export function extractCloudflareAsnAndCountry(req: Request): {
  asn: number | null;
  asOrganization: string | null;
  countryCode: string | null;
} {
  const cfObj = (
    req as Request & {
      cf?: { asn?: unknown; asOrganization?: unknown; country?: unknown };
    }
  ).cf;

  let asn: number | null = null;
  if (typeof cfObj?.asn === "number" && Number.isFinite(cfObj.asn)) {
    asn = Math.trunc(cfObj.asn);
  } else {
    const headerAsn =
      req.headers.get("x-cf-asn") ?? req.headers.get("cf-Connecting-asn");
    if (headerAsn && /^\d+$/.test(headerAsn.trim())) {
      asn = Number.parseInt(headerAsn.trim(), 10);
    }
  }

  const asOrganization =
    typeof cfObj?.asOrganization === "string" && cfObj.asOrganization.trim()
      ? cfObj.asOrganization.trim().slice(0, 120)
      : req.headers.get("x-cf-as-org")?.trim().slice(0, 120) ?? null;

  const rawCountry =
    (typeof cfObj?.country === "string" ? cfObj.country : null) ??
    req.headers.get("cf-ipcountry");
  const countryCode =
    rawCountry && /^[a-z]{2}$/i.test(rawCountry.trim())
      ? rawCountry.trim().toUpperCase()
      : null;

  return { asn, asOrganization, countryCode };
}

export interface ClassifyEdgeTrafficInput {
  method?: string | null;
  headers?: Headers | null;
  pathname?: string | null;
  search?: string | null;
  auditedDomain?: string | null;
  webdriver?: boolean | null;
  asn?: number | null;
  asOrganization?: string | null;
  postSendElapsedSec?: number | null;
  pointerMoves?: number | null;
  scrollPct?: number | null;
  explicitClick?: boolean | null;
}

export interface ClassifyEdgeTrafficResult {
  trafficClass: EdgeTrafficClass;
  scannerReason: string | null;
  icpGate: SiteReadyIcpGate;
}

export function classifyEdgeFunnelTraffic(
  input: ClassifyEdgeTrafficInput
): ClassifyEdgeTrafficResult {
  const method = (input.method ?? "GET").trim().toUpperCase();
  const h = input.headers ?? null;
  const ua = h?.get("user-agent") ?? "";
  const rawSearch = input.search ?? "";
  const domain =
    input.auditedDomain !== undefined
      ? input.auditedDomain
      : extractAuditedDomainFromRoute(input.pathname, rawSearch);

  // 1. Check CI or Internal Probe headers / query params / test domains FIRST
  if (
    h &&
    (h.get("x-siteready-internal-probe") ||
      h.get("x-siteready-preflight") ||
      h.get("x-fleet-qa") === "1" ||
      h.get("x-fleet-probe") ||
      h.get("x-qa-skip-telemetry") === "1")
  ) {
    return {
      trafficClass: "ci_or_internal_probe",
      scannerReason: "internal_probe_header",
      icpGate: domain && isTestOrFixtureDomain(domain) ? "TEST_DOMAIN" : classifyIcpGate(domain),
    };
  }

  if (ua && INTERNAL_PROBE_UA_RE.test(ua)) {
    return {
      trafficClass: "ci_or_internal_probe",
      scannerReason: "internal_probe_ua",
      icpGate: classifyIcpGate(domain),
    };
  }

  if (rawSearch) {
    try {
      const q = new URLSearchParams(
        rawSearch.startsWith("?") ? rawSearch : `?${rawSearch}`
      );
      if (
        (q.has("internal") &&
          q.get("internal") !== "0" &&
          q.get("internal") !== "false") ||
        q.has("qa") ||
        q.has("__qa") ||
        q.has("ci") ||
        q.has("__ci") ||
        q.has("__probe") ||
        q.get("utm_source") === "verify"
      ) {
        return {
          trafficClass: "ci_or_internal_probe",
          scannerReason: "internal_query_flag",
          icpGate: classifyIcpGate(domain),
        };
      }
    } catch {
      // ignore malformed query
    }
  }

  if (domain && isTestOrFixtureDomain(domain)) {
    return {
      trafficClass: "ci_or_internal_probe",
      scannerReason: `test_domain:${domain.toLowerCase()}`,
      icpGate: "TEST_DOMAIN",
    };
  }

  // 2. Check Negative ICP Giant Denylist (ecoflow.com / anker.com / ankersolix.com / sigenergy.com / etc.)
  if (domain && checkGtmNegativeIcp(domain).outOfScope) {
    return {
      trafficClass: "giant_negative_icp",
      scannerReason: `negative_icp:${domain.toLowerCase()}`,
      icpGate: "GIANT_INFO_ONLY",
    };
  }

  // 3. Check Email Security Scanners, HEAD Preflight, Headless Browsers & Post-Send Cloud ASN Prefetch
  if (method === "HEAD") {
    return {
      trafficClass: "email_scanner_prefetch",
      scannerReason: "http_head_preflight",
      icpGate: "QUALIFIED",
    };
  }

  if (ua && EMAIL_GATEWAY_UA_RE.test(ua)) {
    return {
      trafficClass: "email_scanner_prefetch",
      scannerReason: "email_gateway_ua",
      icpGate: "QUALIFIED",
    };
  }

  const headerBot = detectScannerOrBotHeaders(h);
  if (headerBot.isBot) {
    return {
      trafficClass: "email_scanner_prefetch",
      scannerReason: headerBot.signature ?? "scanner_header_or_ua",
      icpGate: "QUALIFIED",
    };
  }

  if (input.webdriver === true) {
    return {
      trafficClass: "email_scanner_prefetch",
      scannerReason: "navigator_webdriver",
      icpGate: "QUALIFIED",
    };
  }

  if (ua && isKnownBotOrCrawlerUserAgent(ua)) {
    return {
      trafficClass: "email_scanner_prefetch",
      scannerReason: "known_crawler_or_unfurler_ua",
      icpGate: "QUALIFIED",
    };
  }

  const isCloudAsn = isPublicCloudDatacenterAsn(input.asn, input.asOrganization);
  if (isCloudAsn) {
    if (
      typeof input.postSendElapsedSec === "number" &&
      Number.isFinite(input.postSendElapsedSec) &&
      input.postSendElapsedSec >= 0 &&
      input.postSendElapsedSec <= CLOUD_ASN_POST_SEND_WINDOW_SECONDS
    ) {
      return {
        trafficClass: "email_scanner_prefetch",
        scannerReason: `cloud_asn_post_send_${Math.round(input.postSendElapsedSec)}s:AS${input.asn ?? "CLOUD"}`,
        icpGate: "QUALIFIED",
      };
    }

    // Outreach email hit from a datacenter ASN with zero physical interaction is also a scanner prefetch
    const isOutreachHit =
      rawSearch.toLowerCase().includes("utm_source=siteready_outreach") ||
      rawSearch.toLowerCase().includes("utm_medium=email") ||
      rawSearch.toLowerCase().includes("lock_mode=pre_cny");
    const hasInteraction =
      (input.pointerMoves ?? 0) >= 2 ||
      (input.scrollPct ?? 0) >= 10 ||
      input.explicitClick === true;
    if (isOutreachHit && !hasInteraction) {
      return {
        trafficClass: "email_scanner_prefetch",
        scannerReason: `cloud_asn_zero_interaction_outreach:AS${input.asn ?? "CLOUD"}`,
        icpGate: "QUALIFIED",
      };
    }
  }

  // 4. Verified Human Prospect
  return {
    trafficClass: "human_icp_buyer",
    scannerReason: null,
    icpGate: "QUALIFIED",
  };
}

const initializedDbs = new WeakSet<object>();

export async function ensureEdgeFunnelSchema(db: D1DatabaseLike): Promise<void> {
  if (initializedDbs.has(db as unknown as object)) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS sr_edge_funnel_events (
          event_id TEXT PRIMARY KEY,
          event_day TEXT NOT NULL,
          created_at TEXT NOT NULL,
          event_name TEXT NOT NULL,
          traffic_class TEXT NOT NULL,
          scanner_reason TEXT,
          cohort_bucket TEXT NOT NULL,
          channel_origin TEXT NOT NULL,
          icp_gate TEXT NOT NULL,
          audited_domain TEXT,
          tier_usd REAL,
          sku_code TEXT,
          utm_source TEXT,
          utm_medium TEXT,
          utm_campaign TEXT,
          utm_content TEXT,
          country_code TEXT,
          asn INTEGER,
          dedupe_key TEXT
        )`
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_sr_edge_funnel_day_class_event
         ON sr_edge_funnel_events (event_day, traffic_class, event_name)`
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_sr_edge_funnel_day_cohort_channel
         ON sr_edge_funnel_events (event_day, cohort_bucket, channel_origin)`
      )
      .run();
    await db
      .prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_sr_edge_funnel_dedupe_key
         ON sr_edge_funnel_events (dedupe_key) WHERE dedupe_key IS NOT NULL`
      )
      .run();
    initializedDbs.add(db as unknown as object);
  } catch {
    // Non-fatal on mocked D1 stubs that do not implement DDL
  }
}

async function lookupPostSendElapsedSeconds(
  db: D1DatabaseLike,
  auditedDomain: string | null,
  nowMs: number
): Promise<number | null> {
  if (!auditedDomain) return null;
  const cleanDomain = normalizeDomainSlug(auditedDomain);
  if (!cleanDomain) return null;
  try {
    const row = await db
      .prepare(
        `SELECT sent_at
         FROM gtm_send_queue
         WHERE domain = ? AND status = 'SENT' AND sent_at IS NOT NULL
         ORDER BY sent_at DESC
         LIMIT 1`
      )
      .bind(cleanDomain)
      .first<{ sent_at: string }>();
    if (!row?.sent_at) return null;
    const sentMs = Date.parse(row.sent_at);
    if (!Number.isFinite(sentMs)) return null;
    return Math.max(0, (nowMs - sentMs) / 1000);
  } catch {
    return null;
  }
}

export interface RecordEdgeFunnelEventInput {
  eventName: SiteReadyFunnelEventName;
  method?: string | null;
  headers?: Headers | null;
  pathname?: string | null;
  search?: string | null;
  referer?: string | null;
  auditedDomain?: string | null;
  cohortBucket?: SiteReadyCohortBucket | null;
  channelOrigin?: SiteReadyChannelOrigin | null;
  tierUsd?: number | null;
  skuCode?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  countryCode?: string | null;
  asn?: number | null;
  asOrganization?: string | null;
  postSendElapsedSec?: number | null;
  webdriver?: boolean | null;
  pointerMoves?: number | null;
  scrollPct?: number | null;
  explicitClick?: boolean | null;
  forceTrafficClass?: EdgeTrafficClass | null;
  dedupeKey?: string | null;
  nowIso?: string;
}

export interface RecordEdgeFunnelEventResult {
  recorded: boolean;
  eventId: string;
  eventDay: string;
  eventName: SiteReadyFunnelEventName;
  trafficClass: EdgeTrafficClass;
  scannerReason: string | null;
  cohortBucket: SiteReadyCohortBucket;
  channelOrigin: SiteReadyChannelOrigin;
  icpGate: SiteReadyIcpGate;
}

export async function recordEdgeFunnelEvent(
  db: D1DatabaseLike,
  input: RecordEdgeFunnelEventInput
): Promise<RecordEdgeFunnelEventResult> {
  if (!isSiteReadyFunnelEventName(input.eventName)) {
    throw new Error(`Unsupported SiteReady funnel eventName: ${String(input.eventName)}`);
  }

  const nowIso = input.nowIso ?? new Date().toISOString();
  const parsedNowMs = Date.parse(nowIso);
  const safeNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const eventDay = new Date(safeNowMs).toISOString().slice(0, 10);

  const rawDomain =
    input.auditedDomain !== undefined
      ? input.auditedDomain
      : extractAuditedDomainFromRoute(input.pathname, input.search);
  const cleanDomain = rawDomain
    ? normalizeDomainSlug(rawDomain) ?? rawDomain.trim().toLowerCase().slice(0, 180)
    : null;

  let postSendElapsedSec = input.postSendElapsedSec ?? null;
  if (
    postSendElapsedSec === null &&
    cleanDomain &&
    isPublicCloudDatacenterAsn(input.asn, input.asOrganization)
  ) {
    postSendElapsedSec = await lookupPostSendElapsedSeconds(db, cleanDomain, safeNowMs);
  }

  const classified = classifyEdgeFunnelTraffic({
    method: input.method,
    headers: input.headers,
    pathname: input.pathname,
    search: input.search,
    auditedDomain: cleanDomain,
    webdriver: input.webdriver,
    asn: input.asn,
    asOrganization: input.asOrganization,
    postSendElapsedSec,
    pointerMoves: input.pointerMoves,
    scrollPct: input.scrollPct,
    explicitClick: input.explicitClick,
  });

  const effectiveTrafficClass = input.forceTrafficClass ?? classified.trafficClass;
  const cohortBucket =
    input.cohortBucket ??
    classifyCohortBucket({
      pathname: input.pathname,
      search: input.search,
      referer: input.referer,
      auditedDomain: cleanDomain,
    });
  const channelOrigin =
    input.channelOrigin ??
    classifyChannelOrigin({
      pathname: input.pathname,
      search: input.search,
      referer: input.referer,
    });

  let utmSource = input.utmSource ?? null;
  let utmMedium = input.utmMedium ?? null;
  let utmCampaign = input.utmCampaign ?? null;
  let utmContent = input.utmContent ?? null;
  if (input.search && (!utmSource || !utmMedium || !utmCampaign)) {
    try {
      const q = new URLSearchParams(
        input.search.startsWith("?") ? input.search : `?${input.search}`
      );
      utmSource = utmSource ?? q.get("utm_source");
      utmMedium = utmMedium ?? q.get("utm_medium");
      utmCampaign = utmCampaign ?? q.get("utm_campaign");
      utmContent = utmContent ?? q.get("utm_content");
    } catch {
      // ignore
    }
  }

  const eventId = `srf_${crypto.randomUUID()}`;
  const tierUsd =
    typeof input.tierUsd === "number" && Number.isFinite(input.tierUsd)
      ? Math.round(input.tierUsd * 100) / 100
      : null;

  await ensureEdgeFunnelSchema(db);

  let recorded = false;
  try {
    const res = await db
      .prepare(
        `INSERT OR IGNORE INTO sr_edge_funnel_events (
          event_id,
          event_day,
          created_at,
          event_name,
          traffic_class,
          scanner_reason,
          cohort_bucket,
          channel_origin,
          icp_gate,
          audited_domain,
          tier_usd,
          sku_code,
          utm_source,
          utm_medium,
          utm_campaign,
          utm_content,
          country_code,
          asn,
          dedupe_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        eventId,
        eventDay,
        nowIso,
        input.eventName,
        effectiveTrafficClass,
        classified.scannerReason,
        cohortBucket,
        channelOrigin,
        classified.icpGate,
        cleanDomain,
        tierUsd,
        input.skuCode ? input.skuCode.trim().slice(0, 48) : null,
        utmSource ? utmSource.trim().toLowerCase().slice(0, 64) : null,
        utmMedium ? utmMedium.trim().toLowerCase().slice(0, 64) : null,
        utmCampaign ? utmCampaign.trim().toLowerCase().slice(0, 96) : null,
        utmContent ? utmContent.trim().toLowerCase().slice(0, 64) : null,
        input.countryCode ? input.countryCode.trim().toUpperCase().slice(0, 4) : null,
        typeof input.asn === "number" && Number.isFinite(input.asn)
          ? Math.trunc(input.asn)
          : null,
        input.dedupeKey ? input.dedupeKey.trim().slice(0, 160) : null
      )
      .run();
    recorded = Number(res.meta?.changes ?? 1) > 0;
  } catch {
    recorded = false;
  }

  return {
    recorded,
    eventId,
    eventDay,
    eventName: input.eventName,
    trafficClass: effectiveTrafficClass,
    scannerReason: classified.scannerReason,
    cohortBucket,
    channelOrigin,
    icpGate: classified.icpGate,
  };
}

export interface SendSiteReadyGa4MpPurchaseInput {
  env?: Partial<DppCloudflareEnv> | Record<string, string | undefined>;
  transactionId: string;
  valueUsd: number;
  skuCode: string;
  itemName: string;
  itemId?: string;
  cohortBucket?: SiteReadyCohortBucket | null;
  channelOrigin?: SiteReadyChannelOrigin | null;
  icpGate?: SiteReadyIcpGate | null;
  userAgent?: string | null;
  fetchFn?: typeof fetch;
}

export interface SendSiteReadyGa4MpPurchaseResult {
  sent: boolean;
  measurementId: string | null;
  reason?: string;
}

/**
 * Server-side GA4 Measurement Protocol `purchase` reporter (`https://www.google-analytics.com/mp/collect`).
 *
 * - Prioritizes `NEXT_PUBLIC_SITEREADY_GA_ID` + `GA4_MP_API_SECRET` (falling back to
 *   `GA4_MEASUREMENT_ID` + `GA4_API_SECRET` when legacy secrets are configured).
 * - Reports standard GA4 e-commerce `purchase` event with `app_surface: "siteready"` and
 *   orthogonal funnel dimensions (`cohort_bucket`, `channel_origin`, `icp_gate`), bypassing
 *   browser AdBlockers and post-payment tab closure.
 */
export async function sendSiteReadyGa4MpPurchase(
  input: SendSiteReadyGa4MpPurchaseInput
): Promise<SendSiteReadyGa4MpPurchaseResult> {
  const envRec = (input.env ?? {}) as Record<string, string | undefined>;
  const mpSecret =
    envRec.GA4_MP_API_SECRET?.trim() ||
    process.env.GA4_MP_API_SECRET?.trim() ||
    envRec.GA4_API_SECRET?.trim() ||
    process.env.GA4_API_SECRET?.trim() ||
    "";

  const measurementId =
    envRec.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
    process.env.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
    envRec.GA4_MEASUREMENT_ID?.trim() ||
    process.env.GA4_MEASUREMENT_ID?.trim() ||
    FALLBACK_FLEET_GA4_ID;

  if (!mpSecret || !measurementId) {
    return {
      sent: false,
      measurementId: measurementId || null,
      reason: "missing_ga4_mp_secret",
    };
  }

  if (input.userAgent && isKnownBotOrCrawlerUserAgent(input.userAgent)) {
    return {
      sent: false,
      measurementId,
      reason: "bot_user_agent_suppressed",
    };
  }

  if (input.icpGate === "GIANT_INFO_ONLY" || input.icpGate === "TEST_DOMAIN") {
    return {
      sent: false,
      measurementId,
      reason: `suppressed_icp_gate:${input.icpGate}`,
    };
  }

  const clientHash = (await sha256Hex(`sr_ga4_mp_client:${input.transactionId}`)).slice(
    0,
    32
  );
  const endpoint = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(
    measurementId
  )}&api_secret=${encodeURIComponent(mpSecret)}`;

  const payload = {
    client_id: `sr_server.${clientHash}`,
    non_personalized_ads: true,
    events: [
      {
        name: "purchase",
        params: {
          transaction_id: input.transactionId,
          value: Math.round(input.valueUsd * 100) / 100,
          currency: "USD",
          app_surface: SITEREADY_APP_SURFACE,
          page_hostname: "siteready.agiscorecard.com",
          cohort_bucket: input.cohortBucket ?? "battery_70",
          channel_origin: input.channelOrigin ?? "DIRECT",
          icp_gate: input.icpGate ?? "QUALIFIED",
          sku_code: input.skuCode,
          items: [
            {
              item_id: input.itemId ?? input.skuCode,
              item_name: input.itemName,
              price: Math.round(input.valueUsd * 100) / 100,
              quantity: 1,
            },
          ],
        },
      },
    ],
  };

  const fetchImpl = input.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return { sent: false, measurementId, reason: "fetch_unavailable" };
  }

  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return {
      sent: res.ok,
      measurementId,
      reason: res.ok ? undefined : `mp_http_${res.status}`,
    };
  } catch {
    return {
      sent: false,
      measurementId,
      reason: "mp_network_error",
    };
  }
}

export interface SendSiteReadyGa4MpClientRelayInput {
  eventName: "page_view" | Exclude<SiteReadyFunnelEventName, "sr_purchase_paid">;
  trafficClass: EdgeTrafficClass;
  pathname: string;
  search?: string | null;
  pageTitle?: string | null;
  referer?: string | null;
  cohortBucket: SiteReadyCohortBucket;
  channelOrigin: SiteReadyChannelOrigin;
  icpGate: SiteReadyIcpGate;
  tierUsd?: number | null;
  skuCode?: string | null;
  engagementTrigger?: string | null;
  countryCode?: string | null;
  asn?: number | null;
  userAgent?: string | null;
  nowIso?: string;
  env?: {
    NEXT_PUBLIC_SITEREADY_GA_ID?: string;
    GA4_MEASUREMENT_ID?: string;
    GA4_MP_API_SECRET?: string;
    GA4_API_SECRET?: string;
  };
  strictEnvOnly?: boolean;
  fetchFn?: typeof fetch;
}

/**
 * Cookieless, zero-IP Edge GA4 Measurement Protocol relay (`https://www.google-analytics.com/mp/collect`)
 * for verified human visitors (`human_icp_buyer`, plus `page_view` tagged `GIANT_INFO_ONLY`).
 *
 * Why this exists:
 * - Under EU TDDDG § 25 bannerless mode (`analytics_storage: "denied"` -> `gcs=G100`), browser
 *   `gtag.js` sets zero `_ga` cookies, which causes GA4 to withhold client `gcs=G100` pings from
 *   Realtime and Standard Reports below 1,000 consented daily users (and ~40% of B2B browsers block
 *   `googletagmanager.com` outright).
 * - By filtering out 100% of bots, email scanners, and CI probes at the Cloudflare Edge first and
 *   relaying verified human events server-side with a daily-rotating zero-IP anonymous `client_id`
 *   (`<uint32>.<dayEpoch>`) + 30-minute `session_id` + `engagement_time_msec`, GA4 Realtime and
 *   Standard Reports populate immediately while keeping client storage 100% empty (`0` cookies).
 */
export async function sendSiteReadyGa4MpClientRelayEvent(
  input: SendSiteReadyGa4MpClientRelayInput
): Promise<SendSiteReadyGa4MpPurchaseResult> {
  if (
    input.trafficClass !== "human_icp_buyer" &&
    !(input.trafficClass === "giant_negative_icp" && input.eventName === "page_view")
  ) {
    return {
      sent: false,
      measurementId: null,
      reason: `suppressed_traffic_class:${input.trafficClass}`,
    };
  }

  const envRec = (input.env ?? {}) as Record<string, string | undefined>;
  const allowProcessFallback = !input.strictEnvOnly;
  const mpSecret =
    envRec.GA4_MP_API_SECRET?.trim() ||
    (allowProcessFallback ? process.env.GA4_MP_API_SECRET?.trim() : "") ||
    envRec.GA4_API_SECRET?.trim() ||
    (allowProcessFallback ? process.env.GA4_API_SECRET?.trim() : "") ||
    "";

  const measurementId =
    envRec.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
    (allowProcessFallback ? process.env.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() : "") ||
    envRec.GA4_MEASUREMENT_ID?.trim() ||
    (allowProcessFallback ? process.env.GA4_MEASUREMENT_ID?.trim() : "") ||
    FALLBACK_FLEET_GA4_ID;

  if (!mpSecret || !measurementId || measurementId === FALLBACK_FLEET_GA4_ID) {
    return {
      sent: false,
      measurementId: measurementId || null,
      reason: "missing_dedicated_ga4_mp_secret",
    };
  }

  if (input.userAgent && isKnownBotOrCrawlerUserAgent(input.userAgent)) {
    return {
      sent: false,
      measurementId,
      reason: "bot_user_agent_suppressed",
    };
  }

  const parsedNowMs = input.nowIso ? Date.parse(input.nowIso) : Date.now();
  const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const utcDay = new Date(nowMs).toISOString().slice(0, 10);
  const dayEpochSec = Math.floor(Date.parse(`${utcDay}T00:00:00Z`) / 1000);
  const sessionBucketSec = Math.floor(nowMs / 1_800_000) * 1800;

  // Daily-rotating zero-IP anonymous client_id (`<uint32>.<dayEpochSec>`):
  // Uses only UTC day + coarse country/ASN + UA prefix (never raw IP, never client cookies).
  const anonDigest = await sha256Hex(
    `sr_cookieless_mp_v1|${utcDay}|${input.countryCode ?? "XX"}|${input.asn ?? 0}|${(
      input.userAgent ?? ""
    ).slice(0, 120)}`
  );
  const numericPrefix = (Number.parseInt(anonDigest.slice(0, 8), 16) >>> 0) || 100000001;
  const clientId = `${numericPrefix}.${dayEpochSec}`;

  const safePath = input.pathname.startsWith("/") ? input.pathname : `/${input.pathname}`;
  const rawSearch = (input.search ?? "").trim();
  const safeSearch = rawSearch
    ? rawSearch.startsWith("?")
      ? rawSearch.slice(0, 512)
      : `?${rawSearch.slice(0, 511)}`
    : "";

  const eventParams: Record<string, unknown> = {
    session_id: sessionBucketSec,
    engagement_time_msec: 100,
    page_location: `https://siteready.agiscorecard.com${safePath}${safeSearch}`,
    page_path: safePath,
    app_surface: SITEREADY_APP_SURFACE,
    page_hostname: "siteready.agiscorecard.com",
    cohort_bucket: input.cohortBucket,
    channel_origin: input.channelOrigin,
    icp_gate: input.icpGate,
  };

  if (input.pageTitle && input.pageTitle.trim()) {
    eventParams.page_title = input.pageTitle.trim().slice(0, 180);
  }
  if (input.referer && input.referer.trim()) {
    eventParams.page_referrer = input.referer.trim().slice(0, 256);
  }
  if (typeof input.tierUsd === "number" && Number.isFinite(input.tierUsd)) {
    const rounded = Math.round(input.tierUsd * 100) / 100;
    eventParams.tier_usd = rounded;
    eventParams.value = rounded;
    eventParams.currency = "USD";
  }
  if (input.skuCode) {
    eventParams.sku_code = input.skuCode.slice(0, 48);
  }
  if (input.engagementTrigger) {
    eventParams.engagement_trigger = input.engagementTrigger.slice(0, 48);
  }

  const endpoint = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(
    measurementId
  )}&api_secret=${encodeURIComponent(mpSecret)}`;

  const fetchImpl = input.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return { sent: false, measurementId, reason: "fetch_unavailable" };
  }

  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        non_personalized_ads: true,
        events: [
          {
            name: input.eventName,
            params: eventParams,
          },
        ],
      }),
    });
    return {
      sent: res.ok,
      measurementId,
      reason: res.ok ? undefined : `mp_http_${res.status}`,
    };
  } catch {
    return {
      sent: false,
      measurementId,
      reason: "mp_network_error",
    };
  }
}

