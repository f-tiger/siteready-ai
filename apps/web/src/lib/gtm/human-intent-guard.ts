import type { D1DatabaseLike } from "@/lib/dpp/runtime";
import { normalizeDomainSlug } from "@/lib/site-config";

export const EDGE_BLOCKED_ENTERPRISE_DOMAINS = [
  "ecoflow.com",
  "ecoflow.de",
  "ecoflow.eu",
  "anker.com",
  "anker.de",
  "anker.eu",
  "ankersolix.com",
  "ankersolix.de",
  "ankersolix.eu",
  "sigenergy.com",
  "sigenergy.de",
  "sigenergy.eu",
  "jackery.com",
  "jackery.de",
  "jackery.eu",
  "bluettipower.com",
  "bluettipower.eu",
  "bluettipower.de",
  "bluetti.com",
  "bluetti.de",
  "bluetti.eu",
  "zendure.com",
  "zendure.de",
  "zendure.eu",
  "byd.com",
  "byd.de",
  "byd.eu",
  "huawei.com",
  "huawei.de",
  "huawei.eu",
  "sungrowpower.com",
  "sungrowpower.de",
  "sungrow.com",
  "growatt.com",
  "growatt.de",
  "goodwe.com",
  "goodwe.de",
  "deyeinverter.com",
  "deye.com",
  "deye.de",
  "catl.com",
  "catl.de",
  "sonnen.de",
  "sonnenbatterie.de",
  "senec.com",
  "senec.de",
  "tesla.com",
  "tesla.de",
  "bosch-ebike.com",
  "bosch-ebike.de",
  "shimano.com",
  "shimano.de",
  "giant-bicycles.com",
  "giant-bicycles.de",
  "specialized.com",
  "specialized.de",
] as const;

export const EDGE_BLOCKED_BRAND_TOKENS = [
  "ecoflow",
  "anker",
  "ankersolix",
  "sigenergy",
  "思格",
  "jackery",
  "bluetti",
  "bluettipower",
  "zendure",
  "byd",
  "huawei",
  "sungrow",
  "sungrowpower",
  "growatt",
  "goodwe",
  "deye",
  "deyeinverter",
  "catl",
  "sonnen",
  "sonnenbatterie",
  "senec",
  "tesla",
  "bosch-ebike",
  "shimano",
  "giant-bicycles",
  "specialized",
] as const;

const BLOCKED_DOMAIN_SET = new Set<string>(EDGE_BLOCKED_ENTERPRISE_DOMAINS);
const UNAMBIGUOUS_SUBSTRINGS = EDGE_BLOCKED_BRAND_TOKENS.filter(
  (t) => t.length >= 6 || /[^\x00-\x7f]/.test(t)
);

export interface EnterpriseScopeCheck {
  outOfScope: boolean;
  matchedRule: string | null;
  reason: string | null;
}

/**
 * Synchronous (<1ms, zero network calls) check rejecting Tier-1 / listed / unicorn enterprises.
 */
export function checkEnterpriseScopeSync(rawInput: string): EnterpriseScopeCheck {
  let decoded = rawInput;
  try {
    decoded = decodeURIComponent(rawInput);
  } catch {
    // keep rawInput
  }
  const lower = decoded.trim().toLowerCase();
  if (lower.includes("思格")) {
    return {
      outOfScope: true,
      matchedRule: "brand_token:思格",
      reason: "Tier-1 / unicorn enterprise token detected (Sigenergy / 思格).",
    };
  }

  const host = lower
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");

  if (!host) {
    return { outOfScope: false, matchedRule: null, reason: null };
  }

  if (BLOCKED_DOMAIN_SET.has(host)) {
    return {
      outOfScope: true,
      matchedRule: `domain:${host}`,
      reason: `Tier-1 enterprise domain "${host}" is excluded by SiteReady AI's SMB Negative ICP Mandate.`,
    };
  }

  for (const blocked of BLOCKED_DOMAIN_SET) {
    if (host.endsWith(`.${blocked}`)) {
      return {
        outOfScope: true,
        matchedRule: `subdomain:${blocked}`,
        reason: `Regional enterprise subdomain "${host}" belongs to excluded root "${blocked}".`,
      };
    }
  }

  const labels = host.split(".").filter(Boolean);
  const bodyLabels = labels.length > 1 ? labels.slice(0, -1) : labels;

  for (const label of bodyLabels) {
    if ((EDGE_BLOCKED_BRAND_TOKENS as readonly string[]).includes(label)) {
      return {
        outOfScope: true,
        matchedRule: `brand_label:${label}`,
        reason: `Brand hostname "${host}" matches excluded Tier-1 enterprise "${label}".`,
      };
    }
    for (const part of label.split("-").filter(Boolean)) {
      if ((EDGE_BLOCKED_BRAND_TOKENS as readonly string[]).includes(part)) {
        return {
          outOfScope: true,
          matchedRule: `brand_subtoken:${part}`,
          reason: `Hostname "${host}" contains excluded Tier-1 enterprise token "${part}".`,
        };
      }
    }
    for (const sub of UNAMBIGUOUS_SUBSTRINGS) {
      if (label.includes(sub)) {
        return {
          outOfScope: true,
          matchedRule: `brand_substring:${sub}`,
          reason: `Hostname "${host}" matches excluded Tier-1 enterprise "${sub}".`,
        };
      }
    }
  }

  return { outOfScope: false, matchedRule: null, reason: null };
}

/**
 * Edge-Safe Anti-Sandbox Human Intent Guard & Monotonic GTM Lead Attribution
 *
 * Pure TypeScript for Cloudflare Workers (`.open-next/worker.js`):
 * - Enforces Synchronous Negative ICP Enterprise Exclusion (<1ms)
 * - Drops email security sandboxes (SafeLinks, ATP, Mimecast, Proofpoint, Barracuda),
 *   IM link unfurlers (LarkUrlPreview, Feishu, WeChat, TelegramBot, Slackbot, etc.),
 *   headless browsers, and CLI probes before recording human intent or firing alerts
 * - Guarantees monotonic GTM funnel state transitions (`PAID_ANNUAL` > `PAID_79` > `SAMPLE_DOWNLOADED` > `WARM_VISITED`)
 */

export const GTM_INTENT_EVENT_TYPES = [
  "HUMAN_DWELL_20S",
  "PREVIEW_DPP_CLICK",
  "SAMPLE_CMYK_DOWNLOAD",
  "ESCAPE_HATCH_EXPAND",
  "CHECKOUT_79_CLICK",
] as const;

export type GtmIntentEventType = (typeof GTM_INTENT_EVENT_TYPES)[number];

export const GTM_CLICK_INTENT_EVENT_TYPES = [
  "PREVIEW_DPP_CLICK",
  "SAMPLE_CMYK_DOWNLOAD",
  "ESCAPE_HATCH_EXPAND",
  "CHECKOUT_79_CLICK",
] as const;

export type GtmClickIntentEventType = (typeof GTM_CLICK_INTENT_EVENT_TYPES)[number];

export const GTM_OUTREACH_STATUSES = [
  "NEW",
  "READY",
  "SENT",
  "WARM_VISITED",
  "SAMPLE_DOWNLOADED",
  "PAID_79",
  "PAID_ANNUAL",
] as const;

export type GtmOutreachStatus = (typeof GTM_OUTREACH_STATUSES)[number];

export type GtmPaidTier = "PAID_79" | "PAID_ANNUAL";

export const GTM_OUTREACH_STATUS_RANK: Readonly<Record<GtmOutreachStatus, number>> = {
  NEW: 0,
  READY: 1,
  SENT: 2,
  WARM_VISITED: 3,
  SAMPLE_DOWNLOADED: 4,
  PAID_79: 5,
  PAID_ANNUAL: 6,
};

const HARD_DENYLIST_ROOTS = [
  "ecoflow.com",
  "anker.com",
  "ankersolix.com",
  "sigenergy.com",
  "jackery.com",
  "bluettipower.com",
  "bluettipower.eu",
  "zendure.com",
  "byd.com",
  "huawei.com",
  "sungrowpower.com",
  "sunsharetek.com",
  "growatt.com",
  "goodwe.com",
  "deyeinverter.com",
  "catl.com",
  "sonnen.de",
  "senec.com",
  "tesla.com",
  "bosch-ebike.com",
  "shimano.com",
  "giant-bicycles.com",
  "specialized.com",
] as const;

const BOT_USER_AGENT_RULES: ReadonlyArray<{ id: string; pattern: RegExp }> = [
  { id: "SafeLinks", pattern: /safelinks/i },
  { id: "ATP", pattern: /(?:^|\s|[-_/])atp(?:\b|$)/i },
  { id: "Mimecast", pattern: /mimecast/i },
  { id: "Proofpoint", pattern: /proofpoint/i },
  { id: "Barracuda", pattern: /barracuda/i },
  { id: "HeadlessChrome", pattern: /headlesschrome/i },
  { id: "Playwright", pattern: /playwright/i },
  { id: "Puppeteer", pattern: /puppeteer/i },
  { id: "PhantomJS", pattern: /phantomjs/i },
  { id: "LarkUrlPreview", pattern: /larkurlpreview/i },
  { id: "Feishu", pattern: /feishu/i },
  { id: "WeChat", pattern: /wechat/i },
  { id: "MicroMessenger", pattern: /micromessenger/i },
  { id: "TelegramBot", pattern: /telegrambot/i },
  { id: "Slackbot", pattern: /slackbot/i },
  { id: "Discordbot", pattern: /discordbot/i },
  { id: "WhatsApp", pattern: /whatsapp/i },
  { id: "LinkedInBot", pattern: /linkedinbot/i },
  { id: "Twitterbot", pattern: /twitterbot/i },
  { id: "facebookexternalhit", pattern: /facebookexternalhit/i },
  { id: "curl", pattern: /(?:^|\b)curl(?:\/|\b)/i },
  { id: "wget", pattern: /(?:^|\b)wget(?:\/|\b)/i },
  { id: "python-requests", pattern: /python-requests/i },
  { id: "go-http-client", pattern: /go-http-client/i },
  { id: "FleetAnalyticsProbe", pattern: /fleetanalyticsprobe/i },
];

const SCANNER_HEADER_KEYS = [
  "x-ms-safelinks",
  "x-ms-atp",
  "x-mimecast-scanner",
  "x-proofpoint-virus-version",
  "x-barracuda-url-scan",
  "x-fleet-probe",
] as const;

export function isGtmIntentEventType(value: unknown): value is GtmIntentEventType {
  return (
    typeof value === "string" &&
    (GTM_INTENT_EVENT_TYPES as readonly string[]).includes(value)
  );
}

export function isGtmOutreachStatus(value: unknown): value is GtmOutreachStatus {
  return (
    typeof value === "string" &&
    (GTM_OUTREACH_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * Synchronous (<1ms) Negative ICP Enterprise check enforcing GEMINI.md §4.
 */
export function checkGtmNegativeIcp(rawDomain: string): EnterpriseScopeCheck {
  const syncResult = checkEnterpriseScopeSync(rawDomain);
  if (syncResult.outOfScope) {
    return syncResult;
  }

  const cleaned = rawDomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");

  for (const root of HARD_DENYLIST_ROOTS) {
    if (cleaned === root || cleaned.endsWith(`.${root}`)) {
      return {
        outOfScope: true,
        matchedRule: `denylist:${root}`,
        reason: `Enterprise domain "${cleaned}" is excluded under SiteReady AI's Negative ICP Mandate.`,
      };
    }
  }

  return { outOfScope: false, matchedRule: null, reason: null };
}

/**
 * Inspects HTTP request headers (`User-Agent`, email security scanner headers, and link-prefetch headers)
 * to drop automated email sandboxes, link unfurlers, and synthetic bots before telemetry persistence.
 */
export function detectScannerOrBotHeaders(
  headers: Headers | null | undefined
): { isBot: boolean; signature: string | null } {
  if (!headers) {
    return { isBot: false, signature: null };
  }

  const ua = headers.get("user-agent") ?? "";
  if (ua) {
    for (const rule of BOT_USER_AGENT_RULES) {
      if (rule.pattern.test(ua)) {
        return { isBot: true, signature: `ua:${rule.id}` };
      }
    }
  }

  for (const headerName of SCANNER_HEADER_KEYS) {
    const val = headers.get(headerName);
    if (val && val.trim().length > 0) {
      return { isBot: true, signature: `header:${headerName}` };
    }
  }

  if (headers.get("x-fleet-qa") === "1") {
    return { isBot: true, signature: "header:x-fleet-qa" };
  }

  const purposeValues = [
    headers.get("purpose"),
    headers.get("sec-purpose"),
    headers.get("x-purpose"),
    headers.get("x-moz"),
  ]
    .filter((v): v is string => Boolean(v))
    .join(" ")
    .toLowerCase();

  if (purposeValues.includes("prefetch") || purposeValues.includes("preview")) {
    return { isBot: true, signature: "header:prefetch_or_preview" };
  }

  return { isBot: false, signature: null };
}

export interface HumanIntentEvaluationInput {
  headers?: Headers | null;
  event_type: GtmIntentEventType;
  webdriver: unknown;
  viewport_width: unknown;
  pointer_moves?: unknown;
  scroll_pct?: unknown;
  explicit_click?: unknown;
}

export type HumanIntentEvaluationResult =
  | {
      accepted: true;
      droppedReason: null;
    }
  | {
      accepted: false;
      droppedReason: string;
    };

/**
 * Evaluates both HTTP scanner/bot signatures and strict browser interaction telemetry:
 * - `webdriver === false`
 * - `viewport_width > 300`
 * - AND (`pointer_moves >= 3` OR `scroll_pct >= 15` OR `explicit_click === true` for click/download/expand events)
 */
export function evaluateHumanIntentGuard(
  input: HumanIntentEvaluationInput
): HumanIntentEvaluationResult {
  const botCheck = detectScannerOrBotHeaders(input.headers);
  if (botCheck.isBot) {
    return {
      accepted: false,
      droppedReason: `bot_scanner_blocked:${botCheck.signature}`,
    };
  }

  if (input.webdriver !== false) {
    return {
      accepted: false,
      droppedReason: "webdriver_detected",
    };
  }

  const viewportWidth =
    typeof input.viewport_width === "number" && Number.isFinite(input.viewport_width)
      ? input.viewport_width
      : Number.NaN;

  if (!(viewportWidth > 300)) {
    return {
      accepted: false,
      droppedReason: "viewport_width_below_minimum",
    };
  }

  const pointerMoves =
    typeof input.pointer_moves === "number" && Number.isFinite(input.pointer_moves)
      ? input.pointer_moves
      : 0;
  const scrollPct =
    typeof input.scroll_pct === "number" && Number.isFinite(input.scroll_pct)
      ? input.scroll_pct
      : 0;
  const explicitClick = input.explicit_click === true;
  const isClickOrDownloadEvent = (
    GTM_CLICK_INTENT_EVENT_TYPES as readonly string[]
  ).includes(input.event_type);

  const hasHumanInteraction =
    pointerMoves >= 3 ||
    scrollPct >= 15 ||
    (explicitClick && isClickOrDownloadEvent);

  if (!hasHumanInteraction) {
    return {
      accepted: false,
      droppedReason: "insufficient_human_interaction",
    };
  }

  return {
    accepted: true,
    droppedReason: null,
  };
}

export function computeMonotonicOutreachStatus(
  current: GtmOutreachStatus,
  candidate: GtmOutreachStatus
): GtmOutreachStatus {
  return GTM_OUTREACH_STATUS_RANK[candidate] > GTM_OUTREACH_STATUS_RANK[current]
    ? candidate
    : current;
}

export function targetLeadStatusForIntentEvent(
  eventType: GtmIntentEventType
): "WARM_VISITED" | "SAMPLE_DOWNLOADED" {
  return eventType === "SAMPLE_CMYK_DOWNLOAD" ? "SAMPLE_DOWNLOADED" : "WARM_VISITED";
}

export interface GtmPaymentAttributionResult {
  updated: boolean;
  domain: string | null;
  previousStatus: GtmOutreachStatus | null;
  currentStatus: GtmOutreachStatus | null;
  reason?: string;
}

/**
 * Monotonically attributes a verified Creem payment (`PAID_79` or `PAID_ANNUAL`) to `gtm_leads`:
 * - `PAID_ANNUAL` is NEVER downgraded to `PAID_79`.
 * - `PAID_79` upgrades any non-`PAID_ANNUAL` status (`NEW`, `READY`, `SENT`, `WARM_VISITED`, `SAMPLE_DOWNLOADED`).
 * - Enterprise-denylisted or un-normalizable domains return cleanly with `updated: false`.
 */
export async function attributeGtmLeadPayment(
  db: D1DatabaseLike,
  params: {
    leadDomain: string | null | undefined;
    paidTier: GtmPaidTier;
    nowIso?: string;
  }
): Promise<GtmPaymentAttributionResult> {
  const rawDomain = typeof params.leadDomain === "string" ? params.leadDomain.trim() : "";
  if (!rawDomain) {
    return {
      updated: false,
      domain: null,
      previousStatus: null,
      currentStatus: null,
      reason: "missing_domain",
    };
  }

  const icpCheck = checkGtmNegativeIcp(rawDomain);
  if (icpCheck.outOfScope) {
    return {
      updated: false,
      domain: null,
      previousStatus: null,
      currentStatus: null,
      reason: "enterprise_out_of_scope",
    };
  }

  const normalizedDomain = normalizeDomainSlug(rawDomain);
  if (!normalizedDomain) {
    return {
      updated: false,
      domain: null,
      previousStatus: null,
      currentStatus: null,
      reason: "invalid_domain",
    };
  }

  if (params.paidTier !== "PAID_79" && params.paidTier !== "PAID_ANNUAL") {
    throw new Error(`Unsupported GTM paidTier: ${String(params.paidTier)}`);
  }

  const existing = await db
    .prepare("SELECT domain, outreach_status FROM gtm_leads WHERE domain = ?")
    .bind(normalizedDomain)
    .first<{ domain: string; outreach_status: GtmOutreachStatus }>();

  if (!existing) {
    return {
      updated: false,
      domain: normalizedDomain,
      previousStatus: null,
      currentStatus: null,
      reason: "lead_not_found",
    };
  }

  const nowIso = params.nowIso ?? new Date().toISOString();

  if (params.paidTier === "PAID_ANNUAL") {
    if (existing.outreach_status === "PAID_ANNUAL") {
      return {
        updated: false,
        domain: normalizedDomain,
        previousStatus: "PAID_ANNUAL",
        currentStatus: "PAID_ANNUAL",
        reason: "already_paid_annual",
      };
    }

    const res = await db
      .prepare(
        "UPDATE gtm_leads SET outreach_status = 'PAID_ANNUAL', updated_at = ? WHERE domain = ? AND outreach_status != 'PAID_ANNUAL'"
      )
      .bind(nowIso, normalizedDomain)
      .run();

    const changed = Number(res.meta?.changes ?? 0) > 0;
    return {
      updated: changed,
      domain: normalizedDomain,
      previousStatus: existing.outreach_status,
      currentStatus: "PAID_ANNUAL",
    };
  }

  // params.paidTier === "PAID_79"
  if (
    existing.outreach_status === "PAID_79" ||
    existing.outreach_status === "PAID_ANNUAL"
  ) {
    return {
      updated: false,
      domain: normalizedDomain,
      previousStatus: existing.outreach_status,
      currentStatus: existing.outreach_status,
      reason:
        existing.outreach_status === "PAID_ANNUAL"
          ? "never_downgrade_paid_annual"
          : "already_paid_79",
    };
  }

  const res = await db
    .prepare(
      "UPDATE gtm_leads SET outreach_status = 'PAID_79', updated_at = ? WHERE domain = ? AND outreach_status NOT IN ('PAID_79', 'PAID_ANNUAL')"
    )
    .bind(nowIso, normalizedDomain)
    .run();

  const changed = Number(res.meta?.changes ?? 0) > 0;
  return {
    updated: changed,
    domain: normalizedDomain,
    previousStatus: existing.outreach_status,
    currentStatus: changed ? "PAID_79" : existing.outreach_status,
  };
}
