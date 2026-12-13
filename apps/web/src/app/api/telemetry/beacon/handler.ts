import { z } from "zod";
import { type DppCloudflareEnv, resolveDppEnv } from "@/lib/dpp/runtime";
import {
  classifyEdgeFunnelTraffic,
  extractCloudflareAsnAndCountry,
  recordEdgeFunnelEvent,
  sendSiteReadyGa4MpClientRelayEvent,
} from "@/lib/telemetry/edge-funnel-classifier";
import {
  SITEREADY_CHANNEL_ORIGINS,
  SITEREADY_COHORT_BUCKETS,
  SITEREADY_ICP_GATES,
  buildSiteReadyGa4Dimensions,
} from "@/lib/telemetry/siteready-analytics";

const ClientBeaconEvents = [
  "page_view",
  "sr_audit_viewed",
  "sr_audit_engaged",
  "sr_pricing_cta_clicked",
  "sr_checkout_started",
] as const;

const BeaconPayloadSchema = z.object({
  event_name: z.enum(ClientBeaconEvents),
  pathname: z.string().trim().max(512).optional(),
  search: z.string().trim().max(1024).optional(),
  page_title: z.string().trim().max(240).nullable().optional(),
  referer: z.string().trim().max(512).nullable().optional(),
  audited_domain: z.string().trim().max(253).nullable().optional(),
  cohort_bucket: z.enum(SITEREADY_COHORT_BUCKETS).optional(),
  channel_origin: z.enum(SITEREADY_CHANNEL_ORIGINS).optional(),
  icp_gate: z.enum(SITEREADY_ICP_GATES).optional(),
  tier_usd: z.number().min(0).max(50_000).nullable().optional(),
  sku_code: z.string().trim().max(64).nullable().optional(),
  engagement_trigger: z.string().trim().max(64).nullable().optional(),
  utm_source: z.string().trim().max(64).nullable().optional(),
  utm_medium: z.string().trim().max(64).nullable().optional(),
  utm_campaign: z.string().trim().max(120).nullable().optional(),
  utm_content: z.string().trim().max(64).nullable().optional(),
  webdriver: z.boolean().optional(),
  viewport_width: z.number().min(0).max(20_000).optional(),
  pointer_moves: z.number().min(0).max(10_000).optional(),
  scroll_pct: z.number().min(0).max(100).optional(),
  explicit_click: z.boolean().optional(),
  dedupe_key: z.string().trim().max(160).nullable().optional(),
});

function jsonNoCookie(body: unknown, status: number): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return new Response(JSON.stringify(body), { status, headers });
}

export async function handleTelemetryBeaconPost(
  req: Request,
  deps?: {
    env?: Partial<DppCloudflareEnv>;
    nowIso?: string;
    fetchFn?: typeof fetch;
  }
): Promise<Response> {
  // Respect explicit DNT / Sec-GPC privacy signals
  const dnt = req.headers.get("dnt")?.trim();
  const gpc = req.headers.get("sec-gpc")?.trim().toLowerCase();
  if (dnt === "1" || gpc === "1" || gpc === "true") {
    return jsonNoCookie({ accepted: false, reason: "privacy_signal_respected" }, 202);
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonNoCookie({ accepted: false, error: "Malformed JSON body." }, 400);
  }

  const parsed = BeaconPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoCookie({ accepted: false, error: "Invalid beacon payload." }, 400);
  }

  const data = parsed.data;
  const { asn, asOrganization, countryCode } = extractCloudflareAsnAndCountry(req);
  const safePathname = data.pathname ?? "/";
  const safeSearch = data.search ?? "";
  const safeReferer = data.referer ?? req.headers.get("referer");

  try {
    const env = await resolveDppEnv(deps?.env);
    const strictEnvOnly = Boolean(deps?.env);

    // `page_view` runs through the 5-class Edge bot/scanner filter and relays verified human
    // pageviews to GA4 Measurement Protocol without writing general navigation rows into D1.
    if (data.event_name === "page_view") {
      const classified = classifyEdgeFunnelTraffic({
        method: req.method,
        headers: req.headers,
        pathname: safePathname,
        search: safeSearch,
        auditedDomain: data.audited_domain ?? undefined,
        asn,
        asOrganization,
        webdriver: data.webdriver,
        pointerMoves: data.pointer_moves,
        scrollPct: data.scroll_pct,
        explicitClick: data.explicit_click,
      });
      const dims = buildSiteReadyGa4Dimensions({
        pathname: safePathname,
        search: safeSearch,
        referer: safeReferer,
        auditedDomain: data.audited_domain ?? undefined,
        explicitCohort: data.cohort_bucket,
      });

      const mpRelay = await sendSiteReadyGa4MpClientRelayEvent({
        eventName: "page_view",
        trafficClass: classified.trafficClass,
        pathname: safePathname,
        search: safeSearch,
        pageTitle: data.page_title,
        referer: safeReferer,
        cohortBucket: data.cohort_bucket ?? dims.cohort_bucket,
        channelOrigin: data.channel_origin ?? dims.channel_origin,
        icpGate: classified.icpGate,
        countryCode,
        asn,
        userAgent: req.headers.get("user-agent"),
        nowIso: deps?.nowIso,
        env,
        strictEnvOnly,
        fetchFn: deps?.fetchFn,
      });

      return jsonNoCookie(
        {
          accepted: mpRelay.sent,
          ga4_mp_relayed: mpRelay.sent,
          traffic_class: classified.trafficClass,
          scanner_reason: classified.scannerReason,
          cohort_bucket: data.cohort_bucket ?? dims.cohort_bucket,
          channel_origin: data.channel_origin ?? dims.channel_origin,
          icp_gate: classified.icpGate,
        },
        202
      );
    }

    const outcome = await recordEdgeFunnelEvent(env.DB_EU, {
      eventName: data.event_name,
      method: req.method,
      headers: req.headers,
      pathname: safePathname,
      search: safeSearch,
      referer: safeReferer,
      auditedDomain: data.audited_domain ?? undefined,
      cohortBucket: data.cohort_bucket,
      channelOrigin: data.channel_origin,
      tierUsd: data.tier_usd,
      skuCode: data.sku_code,
      utmSource: data.utm_source,
      utmMedium: data.utm_medium,
      utmCampaign: data.utm_campaign,
      utmContent: data.utm_content,
      countryCode,
      asn,
      asOrganization,
      webdriver: data.webdriver,
      pointerMoves: data.pointer_moves,
      scrollPct: data.scroll_pct,
      explicitClick: data.explicit_click,
      dedupeKey: data.dedupe_key,
      nowIso: deps?.nowIso,
    });

    const mpRelay = await sendSiteReadyGa4MpClientRelayEvent({
      eventName: data.event_name,
      trafficClass: outcome.trafficClass,
      pathname: safePathname,
      search: safeSearch,
      pageTitle: data.page_title,
      referer: safeReferer,
      cohortBucket: outcome.cohortBucket,
      channelOrigin: outcome.channelOrigin,
      icpGate: outcome.icpGate,
      tierUsd: data.tier_usd,
      skuCode: data.sku_code,
      engagementTrigger: data.engagement_trigger,
      countryCode,
      asn,
      userAgent: req.headers.get("user-agent"),
      nowIso: deps?.nowIso,
      env,
      strictEnvOnly,
      fetchFn: deps?.fetchFn,
    });

    return jsonNoCookie(
      {
        accepted: outcome.recorded,
        ga4_mp_relayed: mpRelay.sent,
        traffic_class: outcome.trafficClass,
        scanner_reason: outcome.scannerReason,
        cohort_bucket: outcome.cohortBucket,
        channel_origin: outcome.channelOrigin,
        icp_gate: outcome.icpGate,
      },
      202
    );
  } catch {
    return jsonNoCookie({ accepted: false, reason: "telemetry_store_unavailable" }, 202);
  }
}
