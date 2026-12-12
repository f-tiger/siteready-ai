import {
  type DppCloudflareEnv,
  resolveDppEnv,
  sha256Hex,
} from "@/lib/dpp/runtime";
import { enqueueStepIfEligible } from "@/lib/gtm/autonomy-controller";
import {
  buildDripEmailTemplate,
  computeWarmNudgeScheduledIso,
  resolveLiveGtmOpsConfigForDrip,
} from "@/lib/gtm/drip-templates";
import {
  type GtmIntentEventType,
  type GtmOutreachStatus,
  checkGtmNegativeIcp,
  evaluateHumanIntentGuard,
  isGtmIntentEventType,
  targetLeadStatusForIntentEvent,
} from "@/lib/gtm/human-intent-guard";
import {
  attributeGeoReferralConversion,
  isKnownBotOrCrawlerUserAgent,
} from "@/lib/seo/ai-referrer-tracker";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

export const dynamic = "force-dynamic";

export const SNIPER_DEDUP_TTL_SECONDS = 21600; // 6 hours

interface GtmLeadLookupRow {
  domain: string;
  brand_name: string;
  sub_vertical: string;
  entity_region: string;
  contact_email: string | null;
  flagship_sku: string | null;
  wcag_critical_count: number | null;
  outreach_status: GtmOutreachStatus;
}

function jsonNoCookie(body: unknown, status: number): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return new Response(JSON.stringify(body), { status, headers });
}

function sanitizeGeoHeader(raw: string | null, maxLen: number): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\r\n\t]+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

export interface GtmSniperAlertInput {
  env: DppCloudflareEnv;
  domain: string;
  subVertical: string;
  entityRegion: string;
  countryCode: string | null;
  city: string | null;
  eventType: GtmIntentEventType;
  fetchFn?: typeof fetch;
}

export interface GtmSniperAlertResult {
  sent: boolean;
  auditUrl: string;
  text: string;
  reason?: string;
}

/**
 * Fires an instant Telegram sniper alert for verified human intent on an SMB EU audit page.
 * Completely safe / non-blocking when `TELEGRAM_BOT_TOKEN` or `TELEGRAM_CHAT_ID` is absent.
 */
export async function sendGtmTelegramSniperAlert(
  input: GtmSniperAlertInput
): Promise<GtmSniperAlertResult> {
  const baseOrigin = (
    input.env.PROD_BASE_URL?.trim() ||
    input.env.APP_URL?.trim() ||
    DEFAULT_SITE_ORIGIN
  ).replace(/\/+$/, "");

  const auditUrl = `${baseOrigin}/scorecard/eu-audit/${input.domain}`;
  const geoDisplay = `${input.countryCode ?? "XX"}/${input.city ?? "Unknown"}`;

  const text = [
    `[SiteReady GTM Sniper] ${input.eventType}`,
    `Domain: ${input.domain}`,
    `Cohort: ${input.subVertical} | ${input.entityRegion}`,
    `Geo: ${geoDisplay}`,
    `Audit: ${auditUrl}`,
  ].join("\n");

  const botToken = input.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId =
    input.env.TELEGRAM_CRO_CHAT_ID?.trim() ||
    input.env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId) {
    return {
      sent: false,
      auditUrl,
      text,
      reason: "missing_telegram_secrets",
    };
  }

  const fetchFn = input.fetchFn ?? globalThis.fetch;
  try {
    const res = await fetchFn(
      `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
      }
    );
    return {
      sent: res.ok,
      auditUrl,
      text,
      reason: res.ok ? undefined : `telegram_http_${res.status}`,
    };
  } catch {
    return {
      sent: false,
      auditUrl,
      text,
      reason: "telegram_network_error",
    };
  }
}

export async function handleIntentPingPost(
  req: Request,
  deps?: {
    env?: Partial<DppCloudflareEnv>;
    fetchFn?: typeof fetch;
    nowIso?: string;
    randomFn?: () => number;
  }
): Promise<Response> {
  let rawPayload: unknown;
  try {
    rawPayload = await req.json();
  } catch {
    return jsonNoCookie(
      {
        accepted: false,
        error: "Malformed JSON request body.",
        code: "MALFORMED_JSON",
      },
      400
    );
  }

  if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
    return jsonNoCookie(
      {
        accepted: false,
        error: "Expected JSON object body.",
        code: "INVALID_PAYLOAD",
      },
      400
    );
  }

  const payload = rawPayload as Record<string, unknown>;
  const rawDomain = typeof payload.domain === "string" ? payload.domain.trim() : "";
  if (!rawDomain) {
    return jsonNoCookie(
      {
        accepted: false,
        error: "domain is required.",
        code: "MISSING_DOMAIN",
      },
      400
    );
  }

  // 1. Immediate <1ms Negative ICP Enterprise Denylist check -> HTTP 403
  const icpCheck = checkGtmNegativeIcp(rawDomain);
  if (icpCheck.outOfScope) {
    return jsonNoCookie(
      {
        accepted: false,
        error:
          icpCheck.reason ??
          "Excluded Tier-1 enterprise domain under SiteReady AI Negative ICP Mandate.",
        code: "ENTERPRISE_OUT_OF_SCOPE",
        matchedRule: icpCheck.matchedRule,
      },
      403
    );
  }

  const domain = normalizeDomainSlug(rawDomain);
  if (!domain) {
    return jsonNoCookie(
      {
        accepted: false,
        error: "Invalid public domain identifier.",
        code: "INVALID_DOMAIN",
      },
      400
    );
  }

  if (!isGtmIntentEventType(payload.event_type)) {
    return jsonNoCookie(
      {
        accepted: false,
        error:
          "Invalid event_type. Expected HUMAN_DWELL_20S, PREVIEW_DPP_CLICK, SAMPLE_CMYK_DOWNLOAD, ESCAPE_HATCH_EXPAND, or CHECKOUT_79_CLICK.",
        code: "INVALID_EVENT_TYPE",
      },
      400
    );
  }

  const eventType = payload.event_type;

  // 2. Hard Crawler & Anti-Sandbox Bot Guard -> HTTP 202 { accepted: false, droppedReason }
  const uaHeader = req.headers.get("user-agent");
  const guardResult = evaluateHumanIntentGuard({
    headers: req.headers,
    event_type: eventType,
    webdriver: payload.webdriver,
    viewport_width: payload.viewport_width,
    pointer_moves: payload.pointer_moves,
    scroll_pct: payload.scroll_pct,
    explicit_click: payload.explicit_click,
  });

  if (!guardResult.accepted) {
    return jsonNoCookie(
      {
        accepted: false,
        droppedReason: guardResult.droppedReason,
      },
      202
    );
  }

  if (
    isKnownBotOrCrawlerUserAgent(uaHeader) ||
    req.headers.get("x-siteready-crawler-shield") === "1"
  ) {
    return jsonNoCookie(
      {
        accepted: false,
        droppedReason: "bot_scanner_blocked:crawler_shield",
      },
      202
    );
  }

  const env = await resolveDppEnv(deps?.env);
  const nowIso = deps?.nowIso ?? new Date().toISOString();
  const eventId = `evt_${crypto.randomUUID()}`;

  const rawCountry = sanitizeGeoHeader(req.headers.get("cf-ipcountry"), 8);
  const countryCode = rawCountry ? rawCountry.toUpperCase() : null;
  const city = sanitizeGeoHeader(req.headers.get("cf-ipcity"), 120);

  // Zero cookies, zero raw IP stored: hash optional client ephemeral session token only
  const rawSessionId =
    typeof payload.session_id === "string" ? payload.session_id.trim().slice(0, 128) : "";
  const sessionHash = rawSessionId
    ? await sha256Hex(`gtm_intent_session:${domain}:${rawSessionId}`)
    : null;

  // 3. Persist verified human intent event into DB_EU (`gtm_intent_events`)
  await env.DB_EU.prepare(
    `INSERT INTO gtm_intent_events (
      event_id,
      domain,
      event_type,
      country_code,
      city,
      session_hash,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(eventId, domain, eventType, countryCode, city, sessionHash, nowIso)
    .run();

  // Roll up verified human intent back to Round-7 SEO/GEO referral session (non-fatal if table absent)
  await attributeGeoReferralConversion(env.DB_EU, {
    refId:
      typeof payload.geo_ref_id === "string"
        ? payload.geo_ref_id
        : typeof payload.ref_id === "string"
          ? payload.ref_id
          : null,
    landingPath:
      typeof payload.landing_path === "string" && payload.landing_path.trim()
        ? payload.landing_path.trim()
        : `/scorecard/eu-audit/${domain}`,
    stage: "INTENT",
    nowIso,
  }).catch(() => null);

  // 4. Advance gtm_leads.outreach_status strictly monotonically (never downgrading higher states)
  const leadRow = await env.DB_EU.prepare(
    "SELECT domain, brand_name, sub_vertical, entity_region, contact_email, flagship_sku, wcag_critical_count, outreach_status FROM gtm_leads WHERE domain = ?"
  )
    .bind(domain)
    .first<GtmLeadLookupRow>();

  let currentLeadStatus: GtmOutreachStatus | null = leadRow?.outreach_status ?? null;
  const targetStatus = targetLeadStatusForIntentEvent(eventType);

  if (leadRow) {
    if (targetStatus === "SAMPLE_DOWNLOADED") {
      // Advance NEW / READY / SENT / WARM_VISITED -> SAMPLE_DOWNLOADED (never downgrade PAID_79 or PAID_ANNUAL)
      const updateRes = await env.DB_EU.prepare(
        `UPDATE gtm_leads
         SET outreach_status = 'SAMPLE_DOWNLOADED', updated_at = ?
         WHERE domain = ?
           AND outreach_status IN ('NEW', 'READY', 'SENT', 'WARM_VISITED')`
      )
        .bind(nowIso, domain)
        .run();
      if (Number(updateRes.meta?.changes ?? 0) > 0) {
        currentLeadStatus = "SAMPLE_DOWNLOADED";
      }
    } else {
      // Advance NEW / READY / SENT -> WARM_VISITED (never downgrade SAMPLE_DOWNLOADED, PAID_79, or PAID_ANNUAL)
      const updateRes = await env.DB_EU.prepare(
        `UPDATE gtm_leads
         SET outreach_status = 'WARM_VISITED', updated_at = ?
         WHERE domain = ?
           AND outreach_status IN ('NEW', 'READY', 'SENT')`
      )
        .bind(nowIso, domain)
        .run();
      if (Number(updateRes.meta?.changes ?? 0) > 0) {
        currentLeadStatus = "WARM_VISITED";
      }
    }
  }

  // 5. Round-3 Autonomous Warm Nudge Hook:
  // When an unpaid CN_HK lead triggers SAMPLE_CMYK_DOWNLOAD OR (HUMAN_DWELL_20S + PREVIEW_DPP_CLICK),
  // schedule idempotent WARM_NUDGE_DELAYED at `now + random(95, 120) minutes` (max 1 nudge per domain).
  let warmNudgeEnqueued = false;
  let warmNudgeScheduledFor: string | null = null;

  if (
    leadRow &&
    leadRow.entity_region === "CN_HK" &&
    leadRow.contact_email &&
    currentLeadStatus !== "PAID_79" &&
    currentLeadStatus !== "PAID_ANNUAL"
  ) {
    let qualifiesForWarmNudge = eventType === "SAMPLE_CMYK_DOWNLOAD";
    if (
      !qualifiesForWarmNudge &&
      (eventType === "HUMAN_DWELL_20S" || eventType === "PREVIEW_DPP_CLICK")
    ) {
      const complementaryType =
        eventType === "HUMAN_DWELL_20S" ? "PREVIEW_DPP_CLICK" : "HUMAN_DWELL_20S";
      const pairHit = await env.DB_EU.prepare(
        "SELECT 1 AS hit FROM gtm_intent_events WHERE domain = ? AND event_type = ? LIMIT 1"
      )
        .bind(domain, complementaryType)
        .first<{ hit: number }>();
      qualifiesForWarmNudge = Boolean(pairHit);
    }

    if (qualifiesForWarmNudge) {
      try {
        const parsedNowMs = Date.parse(nowIso);
        const liveOpsConfig = await resolveLiveGtmOpsConfigForDrip(env, nowIso);
        const schedule = computeWarmNudgeScheduledIso(
          Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now(),
          deps?.randomFn,
          liveOpsConfig.warm_nudge_delay_mins
        );
        const tpl = await buildDripEmailTemplate({
          stepType: "WARM_NUDGE_DELAYED",
          domain,
          recipientEmail: leadRow.contact_email,
          entityRegion: leadRow.entity_region,
          brandName: leadRow.brand_name,
          flagshipSku: leadRow.flagship_sku,
          wcagCriticalCount: leadRow.wcag_critical_count,
          env,
        });
        const enqueueRes = await enqueueStepIfEligible(
          env.DB_EU,
          {
            domain,
            recipientEmail: leadRow.contact_email,
            stepType: "WARM_NUDGE_DELAYED",
            subject: tpl.subject,
            textBody: tpl.textBody,
            scheduledFor: schedule.scheduledForIso,
            nowIso,
          },
          env
        );
        if (enqueueRes.enqueued) {
          warmNudgeEnqueued = true;
          warmNudgeScheduledFor = schedule.scheduledForIso;
        }
      } catch {
        // Non-fatal if `gtm_send_queue` is absent in an isolated migration-0002-only test DB
      }
    }
  }

  // 6. 6-hour KV sniper alert deduplication (`gtm_sniper:${domain}:${event_type}`, TTL = 21600s)
  const dedupKey = `gtm_sniper:${domain}:${eventType}`;
  const existingDedup = await env.KV_LICENSES.get(dedupKey);
  let sniperDeduplicated = false;
  let sniperAlertSent = false;

  if (existingDedup) {
    sniperDeduplicated = true;
  } else {
    await env.KV_LICENSES.put(dedupKey, nowIso, {
      expirationTtl: SNIPER_DEDUP_TTL_SECONDS,
    });

    const alertOutcome = await sendGtmTelegramSniperAlert({
      env,
      domain,
      subVertical: leadRow?.sub_vertical ?? "UNCLASSIFIED",
      entityRegion: leadRow?.entity_region ?? "OTHER",
      countryCode,
      city,
      eventType,
      fetchFn: deps?.fetchFn,
    });
    sniperAlertSent = alertOutcome.sent;
  }

  return jsonNoCookie(
    {
      accepted: true,
      eventId,
      domain,
      eventType,
      leadStatus: currentLeadStatus,
      sniperDeduplicated,
      sniperAlertSent,
      warmNudgeEnqueued,
      warmNudgeScheduledFor,
    },
    200
  );
}

export async function POST(req: Request): Promise<Response> {
  return handleIntentPingPost(req);
}
