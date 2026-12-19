import {
  type D1DatabaseLike,
  type DppCloudflareEnv,
  hmacSha256Hex,
  timingSafeHexEqual,
} from "@/lib/dpp/runtime";
import {
  type GtmOutreachStatus,
  type GtmPaidTier,
  checkGtmNegativeIcp,
} from "@/lib/gtm/human-intent-guard";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

/**
 * Autonomous GTM Engine — Circuit Breaker, Warm-Up Ramp, Canonical Unsubscribe HMAC & Queue Governance
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge Runtime (`.open-next/worker.js`):
 * - Zero Node-only (`node:*`) or native C++ imports
 * - Web Crypto (`crypto.subtle`) HMAC-SHA256 & constant-time comparisons
 * - Enforces Negative ICP denylist, canonical `agiscorecard.com` sender isolation,
 *   German UWG § 7 `DE_EU` cold-email block, and rolling-50 bounce/complaint circuit breaker
 */

export const GTM_DRIP_STEP_TYPES = [
  "INITIAL_CNY_AUDIT",
  "WARM_NUDGE_DELAYED",
  "FOLLOWUP_GEO_AND_DPP_UPGRADE",
  "TRANSIT_UPGRADE_D3",
  "TRANSIT_UPGRADE_D14",
  "TRANSIT_UPGRADE_D25",
] as const;

export type GtmDripStepType = (typeof GTM_DRIP_STEP_TYPES)[number];

export const GTM_QUEUE_STATUSES = [
  "QUEUED",
  "SENT",
  "SKIPPED_ALREADY_PAID",
  "SKIPPED_UNSUB",
  "SKIPPED_PAUSED",
  "FAILED_BOUNCE",
] as const;

export type GtmQueueStatus = (typeof GTM_QUEUE_STATUSES)[number];

export const GTM_SUPPRESSION_REASONS = [
  "UNSUBSCRIBE",
  "HARD_BOUNCE",
  "COMPLAINT",
  "MANUAL",
] as const;

export type GtmSuppressionReason = (typeof GTM_SUPPRESSION_REASONS)[number];

export const DEFAULT_OUTREACH_FROM_EMAIL = "audit@mail.siteready-eu.com";
export const DEFAULT_GTM_MAX_DAILY_CAP = 40;
export const DEFAULT_GTM_BOUNCE_BREAKER_PCT = 6;
export const DEFAULT_UNSUBSCRIBE_FALLBACK_SECRET =
  "siteready-gtm-unsub-local-hmac-secret";
export const ROLLING_WINDOW_SIZE = 50;
export const MIN_SENDS_FOR_BOUNCE_BREAKER = 20;
export const COMPLAINT_WINDOW_DAYS = 14;
export const COMPLAINT_COOLDOWN_HOURS = 72;
export const COMPLAINT_BREAKER_RATE_14D = 0.003;
export const MIN_SENDS_FOR_COMPLAINT_RATE_14D = 50;
export const MIN_FOLLOWUP_AGE_HOURS = 168;

const CIRCUIT_BREAKER_PAUSE_PREFIX = "Circuit breaker auto-paused:";

const PRE_SALE_STEP_TYPES: ReadonlyArray<GtmDripStepType> = [
  "INITIAL_CNY_AUDIT",
  "WARM_NUDGE_DELAYED",
  "FOLLOWUP_GEO_AND_DPP_UPGRADE",
];

export interface GtmAutonomyStateRow {
  singleton_id: 1;
  system_paused: number;
  pause_reason: string | null;
  warmup_started_at: string | null;
  sent_rolling_50: number;
  bounced_rolling_50: number;
  complaints_total: number;
  weight_ebike: number;
  weight_balcony_storage: number;
  weight_portable_power: number;
  updated_at: string | null;
}

export interface GtmSendQueueRow {
  queue_id: string;
  domain: string;
  recipient_email: string;
  step_type: GtmDripStepType;
  subject: string;
  text_body: string;
  scheduled_for: string;
  sent_at: string | null;
  provider_msg_id: string | null;
  status: GtmQueueStatus;
  created_at: string;
}

export interface GtmSuppressionRow {
  email_or_domain: string;
  reason: GtmSuppressionReason;
  created_at: string;
}

export function isGtmDripStepType(value: unknown): value is GtmDripStepType {
  return (
    typeof value === "string" &&
    (GTM_DRIP_STEP_TYPES as readonly string[]).includes(value)
  );
}

export function isGtmQueueStatus(value: unknown): value is GtmQueueStatus {
  return (
    typeof value === "string" &&
    (GTM_QUEUE_STATUSES as readonly string[]).includes(value)
  );
}

export function isGtmSuppressionReason(
  value: unknown
): value is GtmSuppressionReason {
  return (
    typeof value === "string" &&
    (GTM_SUPPRESSION_REASONS as readonly string[]).includes(value)
  );
}

export type OutreachFromEmailValidationResult =
  | {
      valid: true;
      email: string;
      domain: string;
      formatted: string;
    }
  | {
      valid: false;
      code:
        | "EMPTY_FROM_EMAIL"
        | "MALFORMED_FROM_EMAIL"
        | "FORBIDDEN_SENDER_DOMAIN";
      reason: string;
      email?: string;
      domain?: string;
    };

/**
 * Validates `OUTREACH_FROM_EMAIL` (`"Display Name <audit@mail.siteready-eu.com>"` or `"audit@mail.siteready-eu.com"`).
 * Unconditionally blocks `agiscorecard.com` and any `*.agiscorecard.com` subdomain so cold outreach
 * can never jeopardize canonical primary-domain reputation.
 */
export function validateOutreachFromEmail(
  rawFromEmail: unknown
): OutreachFromEmailValidationResult {
  if (typeof rawFromEmail !== "string" || rawFromEmail.trim().length === 0) {
    return {
      valid: false,
      code: "EMPTY_FROM_EMAIL",
      reason: "OUTREACH_FROM_EMAIL must be a non-empty email address.",
    };
  }

  const trimmed = rawFromEmail.trim();
  if (/[\r\n\0]/.test(trimmed)) {
    return {
      valid: false,
      code: "MALFORMED_FROM_EMAIL",
      reason: "OUTREACH_FROM_EMAIL must not contain control characters.",
    };
  }

  let candidateAddr: string;
  if (trimmed.includes("<") || trimmed.includes(">")) {
    const angleMatch = /^([^<>]*)<\s*([^<>\s]+)\s*>$/.exec(trimmed);
    if (!angleMatch || !angleMatch[2]) {
      return {
        valid: false,
        code: "MALFORMED_FROM_EMAIL",
        reason: `Malformed display-name email header: "${trimmed}".`,
      };
    }
    candidateAddr = angleMatch[2].trim();
  } else {
    if (/\s/.test(trimmed)) {
      return {
        valid: false,
        code: "MALFORMED_FROM_EMAIL",
        reason: `Malformed email address containing whitespace: "${trimmed}".`,
      };
    }
    candidateAddr = trimmed;
  }

  const atParts = candidateAddr.split("@");
  if (atParts.length !== 2) {
    return {
      valid: false,
      code: "MALFORMED_FROM_EMAIL",
      reason: `Email address must contain exactly one "@": "${candidateAddr}".`,
    };
  }

  const [localPart, rawDomainPart] = atParts;
  if (
    !localPart ||
    localPart.length > 64 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(localPart) ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..")
  ) {
    return {
      valid: false,
      code: "MALFORMED_FROM_EMAIL",
      reason: `Invalid email local-part in "${candidateAddr}".`,
    };
  }

  const normalizedDomain = normalizeDomainSlug(rawDomainPart ?? "");
  if (!normalizedDomain) {
    return {
      valid: false,
      code: "MALFORMED_FROM_EMAIL",
      reason: `Invalid sender domain in "${candidateAddr}".`,
    };
  }

  const normalizedEmail = `${localPart.toLowerCase()}@${normalizedDomain}`;

  if (
    normalizedDomain === "agiscorecard.com" ||
    normalizedDomain.endsWith(".agiscorecard.com")
  ) {
    return {
      valid: false,
      code: "FORBIDDEN_SENDER_DOMAIN",
      reason: `Sender domain "${normalizedDomain}" is strictly forbidden for outreach; use an isolated outreach domain (e.g. mail.siteready-eu.com).`,
      email: normalizedEmail,
      domain: normalizedDomain,
    };
  }

  return {
    valid: true,
    email: normalizedEmail,
    domain: normalizedDomain,
    formatted: trimmed,
  };
}

export function normalizeEmailAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;

  let candidate = trimmed;
  if (trimmed.includes("<") || trimmed.includes(">")) {
    const match = /^[^<>]*<\s*([^<>\s]+)\s*>$/.exec(trimmed);
    if (!match || !match[1]) return null;
    candidate = match[1];
  }

  const parts = candidate.split("@");
  if (parts.length !== 2) return null;
  const [localPart, domainPart] = parts;
  if (
    !localPart ||
    localPart.length > 64 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(localPart)
  ) {
    return null;
  }
  const normalizedDomain = normalizeDomainSlug(domainPart ?? "");
  if (!normalizedDomain) return null;
  return `${localPart.toLowerCase()}@${normalizedDomain}`;
}

export function parseMaxDailyCap(
  rawMaxDailyCap?: number | string | null
): number {
  if (
    typeof rawMaxDailyCap === "number" &&
    Number.isFinite(rawMaxDailyCap)
  ) {
    return Math.max(1, Math.floor(rawMaxDailyCap));
  }
  if (typeof rawMaxDailyCap === "string" && rawMaxDailyCap.trim().length > 0) {
    const parsed = Number(rawMaxDailyCap.trim());
    if (Number.isFinite(parsed)) {
      return Math.max(1, Math.floor(parsed));
    }
  }
  return DEFAULT_GTM_MAX_DAILY_CAP;
}

export function parseBounceBreakerPct(
  rawBounceBreakerPct?: number | string | null
): number {
  if (
    typeof rawBounceBreakerPct === "number" &&
    Number.isFinite(rawBounceBreakerPct) &&
    rawBounceBreakerPct > 0
  ) {
    return Math.min(100, rawBounceBreakerPct);
  }
  if (
    typeof rawBounceBreakerPct === "string" &&
    rawBounceBreakerPct.trim().length > 0
  ) {
    const parsed = Number(rawBounceBreakerPct.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(100, parsed);
    }
  }
  return DEFAULT_GTM_BOUNCE_BREAKER_PCT;
}

export interface DailyWarmupQuotaInput {
  warmupStartedAt?: string | null;
  nowIso?: string;
  maxDailyCap?: number | string | null;
}

export interface DailyWarmupQuotaResult {
  dayNumber: number;
  dailyQuota: number;
  maxDailyCap: number;
}

/**
 * Computes the 1-indexed warm-up day and daily send cap:
 * - Days 1..4   => min(10, maxDailyCap)
 * - Days 5..8   => min(16, maxDailyCap)
 * - Days 9..12  => min(24, maxDailyCap)
 * - Days 13..16 => min(32, maxDailyCap)
 * - Day >= 17   => maxDailyCap (default 40/day)
 */
export function computeDailyWarmupQuota(
  input: DailyWarmupQuotaInput = {}
): DailyWarmupQuotaResult {
  const maxDailyCap = parseMaxDailyCap(input.maxDailyCap);
  const parsedNow = input.nowIso ? Date.parse(input.nowIso) : Date.now();
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();

  const startRaw =
    typeof input.warmupStartedAt === "string"
      ? input.warmupStartedAt.trim()
      : "";
  const startMs = startRaw ? Date.parse(startRaw) : Number.NaN;

  const dayNumber = Number.isFinite(startMs)
    ? Math.max(1, Math.floor((nowMs - startMs) / 86_400_000) + 1)
    : 1;

  let dailyQuota: number;
  if (dayNumber <= 4) {
    dailyQuota = Math.min(10, maxDailyCap);
  } else if (dayNumber <= 8) {
    dailyQuota = Math.min(16, maxDailyCap);
  } else if (dayNumber <= 12) {
    dailyQuota = Math.min(24, maxDailyCap);
  } else if (dayNumber <= 16) {
    dailyQuota = Math.min(32, maxDailyCap);
  } else {
    dailyQuota = maxDailyCap;
  }

  return {
    dayNumber,
    dailyQuota,
    maxDailyCap,
  };
}

function coerceAutonomyStateRow(
  raw: Record<string, unknown>,
  fallbackNowIso: string
): GtmAutonomyStateRow {
  return {
    singleton_id: 1,
    system_paused: Number(raw.system_paused ?? 0) === 1 ? 1 : 0,
    pause_reason:
      typeof raw.pause_reason === "string" && raw.pause_reason.length > 0
        ? raw.pause_reason
        : null,
    warmup_started_at:
      typeof raw.warmup_started_at === "string" &&
      raw.warmup_started_at.trim().length > 0
        ? raw.warmup_started_at.trim()
        : null,
    sent_rolling_50: Math.max(0, Number(raw.sent_rolling_50 ?? 0)),
    bounced_rolling_50: Math.max(0, Number(raw.bounced_rolling_50 ?? 0)),
    complaints_total: Math.max(0, Number(raw.complaints_total ?? 0)),
    weight_ebike: Number(raw.weight_ebike ?? 100),
    weight_balcony_storage: Number(raw.weight_balcony_storage ?? 100),
    weight_portable_power: Number(raw.weight_portable_power ?? 100),
    updated_at:
      typeof raw.updated_at === "string" && raw.updated_at.length > 0
        ? raw.updated_at
        : fallbackNowIso,
  };
}

/**
 * Ensures `gtm_autonomy_state` singleton row (`singleton_id = 1`) exists and optionally seeds
 * `warmup_started_at` from `env.GTM_WARMUP_START_ISO` if not yet set.
 */
export async function getOrInitAutonomyState(
  db: D1DatabaseLike,
  env?: Partial<DppCloudflareEnv>,
  nowIso?: string
): Promise<GtmAutonomyStateRow> {
  const ts = nowIso ?? new Date().toISOString();
  const configuredWarmupStart = env?.GTM_WARMUP_START_ISO?.trim();
  const validConfiguredStart =
    configuredWarmupStart && Number.isFinite(Date.parse(configuredWarmupStart))
      ? configuredWarmupStart
      : null;

  await db
    .prepare(
      `INSERT OR IGNORE INTO gtm_autonomy_state (
        singleton_id,
        system_paused,
        pause_reason,
        warmup_started_at,
        sent_rolling_50,
        bounced_rolling_50,
        complaints_total,
        weight_ebike,
        weight_balcony_storage,
        weight_portable_power,
        updated_at
      ) VALUES (1, 0, NULL, ?, 0, 0, 0, 100, 100, 100, ?)`
    )
    .bind(validConfiguredStart, ts)
    .run();

  if (validConfiguredStart) {
    await db
      .prepare(
        "UPDATE gtm_autonomy_state SET warmup_started_at = ?, updated_at = ? WHERE singleton_id = 1 AND (warmup_started_at IS NULL OR warmup_started_at = '')"
      )
      .bind(validConfiguredStart, ts)
      .run();
  }

  const row = await db
    .prepare("SELECT * FROM gtm_autonomy_state WHERE singleton_id = 1")
    .first<Record<string, unknown>>();

  return coerceAutonomyStateRow(row ?? {}, ts);
}

export interface AutonomyTelegramAlertResult {
  sent: boolean;
  chatId: string | null;
  text: string;
  reason?: string;
}

export async function sendAutonomyTelegramMessage(params: {
  env?: Partial<DppCloudflareEnv>;
  text: string;
  chatIdOverride?: string | null;
  fetchFn?: typeof fetch;
}): Promise<AutonomyTelegramAlertResult> {
  const botToken = params.env?.TELEGRAM_BOT_TOKEN?.trim() || "";
  const chatId =
    params.chatIdOverride?.trim() ||
    params.env?.TELEGRAM_CRO_CHAT_ID?.trim() ||
    params.env?.TELEGRAM_CHAT_ID?.trim() ||
    "";

  if (!botToken || !chatId) {
    return {
      sent: false,
      chatId: chatId || null,
      text: params.text,
      reason: "missing_telegram_secrets",
    };
  }

  const fetchFn = params.fetchFn ?? globalThis.fetch;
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
          text: params.text,
          disable_web_page_preview: true,
        }),
      }
    );
    return {
      sent: res.ok,
      chatId,
      text: params.text,
      reason: res.ok ? undefined : `telegram_http_${res.status}`,
    };
  } catch {
    return {
      sent: false,
      chatId,
      text: params.text,
      reason: "telegram_network_error",
    };
  }
}

export interface CircuitBreakerEvaluationOptions {
  env?: Partial<DppCloudflareEnv>;
  nowIso?: string;
  recentComplaint24h?: boolean;
  fetchFn?: typeof fetch;
}

export interface RollingComplaintWindowSnapshot {
  complaints_14d: number;
  complaints_72h: number;
  sent_14d: number;
  complaintRate14d: number;
  latestComplaintAt: string | null;
  usedStateFallback: boolean;
}

export interface CircuitBreakerEvaluationResult {
  tripped: boolean;
  newlyPaused: boolean;
  selfHealed?: boolean;
  trigger: "COMPLAINT" | "BOUNCE_RATE" | null;
  bounceRatePct: number;
  bounceBreakerPct: number;
  complaints14d: number;
  complaints72h: number;
  sent14d: number;
  complaintRate14d: number;
  pauseReason: string | null;
  telegramAlert: AutonomyTelegramAlertResult | null;
  state: GtmAutonomyStateRow;
}

/**
 * Queries `gtm_suppressions` (`reason = 'COMPLAINT'`) over a 14-day rolling window
 * and 72-hour cooldown window, deduplicating `(domain, email)` pairs written together
 * by `addSuppressionAndCancelQueued`. Safely falls back to `state` fields when unit-test
 * D1 mocks do not expose `gtm_suppressions`.
 */
export async function inspectRollingComplaintWindow14d(
  db: D1DatabaseLike,
  state: GtmAutonomyStateRow,
  options: { nowIso?: string; recentComplaint24h?: boolean } = {}
): Promise<RollingComplaintWindowSnapshot> {
  const effectiveNowIso = options.nowIso ?? new Date().toISOString();
  const parsedNowMs = Date.parse(effectiveNowIso);
  const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const cutoff14dMs = nowMs - COMPLAINT_WINDOW_DAYS * 86_400_000;
  const cutoff72hMs = nowMs - COMPLAINT_COOLDOWN_HOURS * 3_600_000;

  let sent14d = Math.max(0, state.sent_rolling_50);
  try {
    const sentRow = options.nowIso
      ? await db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM gtm_send_queue
             WHERE status IN ('SENT', 'FAILED_BOUNCE')
               AND datetime(COALESCE(sent_at, created_at)) >= datetime(?, '-14 days')`
          )
          .bind(effectiveNowIso)
          .first<{ cnt: number }>()
      : await db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM gtm_send_queue
             WHERE status IN ('SENT', 'FAILED_BOUNCE')
               AND COALESCE(sent_at, created_at) >= datetime('now', '-14 days')`
          )
          .first<{ cnt: number }>();
    const dbSent14d = Number(sentRow?.cnt ?? 0);
    if (Number.isFinite(dbSent14d) && dbSent14d > sent14d) {
      sent14d = dbSent14d;
    }
  } catch {
    // Keep state.sent_rolling_50 fallback on partial D1 mocks lacking gtm_send_queue
  }

  try {
    const supRes = options.nowIso
      ? await db
          .prepare(
            `SELECT email_or_domain, created_at
             FROM gtm_suppressions
             WHERE reason = 'COMPLAINT'
               AND datetime(created_at) >= datetime(?, '-14 days')
             ORDER BY created_at DESC`
          )
          .bind(effectiveNowIso)
          .all<{ email_or_domain: string; created_at: string }>()
      : await db
          .prepare(
            `SELECT email_or_domain, created_at
             FROM gtm_suppressions
             WHERE reason = 'COMPLAINT' AND created_at >= datetime('now', '-14 days')
             ORDER BY created_at DESC`
          )
          .all<{ email_or_domain: string; created_at: string }>();

    const rawRows = supRes?.results ?? [];
    const bareDomains = new Set<string>();
    for (const r of rawRows) {
      const key = String(r.email_or_domain ?? "").trim().toLowerCase();
      if (key && !key.includes("@")) {
        bareDomains.add(key);
      }
    }

    const latestByEventKey = new Map<string, { createdAt: string; ms: number }>();
    for (const r of rawRows) {
      const key = String(r.email_or_domain ?? "").trim().toLowerCase();
      if (!key) continue;
      const rawCreated = String(r.created_at ?? "").trim();
      const createdMs = rawCreated ? Date.parse(rawCreated) : nowMs;
      const effectiveCreatedMs = Number.isFinite(createdMs) ? createdMs : nowMs;
      if (effectiveCreatedMs < cutoff14dMs) continue;

      let canonicalKey: string;
      if (!key.includes("@")) {
        canonicalKey = `domain:${key}`;
      } else {
        const emailDomain = key.slice(key.lastIndexOf("@") + 1);
        canonicalKey = bareDomains.has(emailDomain)
          ? `domain:${emailDomain}`
          : `email:${key}`;
      }

      const prev = latestByEventKey.get(canonicalKey);
      if (!prev || effectiveCreatedMs > prev.ms) {
        latestByEventKey.set(canonicalKey, {
          createdAt: rawCreated || effectiveNowIso,
          ms: effectiveCreatedMs,
        });
      }
    }

    let complaints_14d = latestByEventKey.size;
    let complaints_72h = 0;
    let latestMs = Number.NEGATIVE_INFINITY;
    let latestComplaintAt: string | null = null;

    for (const entry of latestByEventKey.values()) {
      if (entry.ms >= cutoff72hMs) {
        complaints_72h += 1;
      }
      if (entry.ms > latestMs) {
        latestMs = entry.ms;
        latestComplaintAt = entry.createdAt;
      }
    }

    if (options.recentComplaint24h === true && complaints_72h === 0) {
      complaints_72h = 1;
      complaints_14d = Math.max(1, complaints_14d);
      latestComplaintAt = latestComplaintAt ?? effectiveNowIso;
    }

    const complaintRate14d =
      sent14d >= MIN_SENDS_FOR_COMPLAINT_RATE_14D
        ? complaints_14d / sent14d
        : complaints_14d >= 2
          ? complaints_14d / Math.max(1, sent14d)
          : 0;

    return {
      complaints_14d,
      complaints_72h,
      sent_14d: sent14d,
      complaintRate14d,
      latestComplaintAt,
      usedStateFallback: false,
    };
  } catch {
    // Partial unit-test D1 mock without gtm_suppressions table: fall back safely to state fields
    const updatedMs = state.updated_at ? Date.parse(state.updated_at) : Number.NaN;
    const within72h =
      options.recentComplaint24h === true ||
      (state.complaints_total >= 1 &&
        (!Number.isFinite(updatedMs) || updatedMs >= cutoff72hMs));
    const within14d =
      within72h ||
      (state.complaints_total >= 1 &&
        Number.isFinite(updatedMs) &&
        updatedMs >= cutoff14dMs);

    const complaints_14d = within14d ? state.complaints_total : 0;
    const complaints_72h = within72h ? Math.max(1, state.complaints_total) : 0;
    const complaintRate14d =
      sent14d >= MIN_SENDS_FOR_COMPLAINT_RATE_14D
        ? complaints_14d / sent14d
        : complaints_14d >= 2
          ? complaints_14d / Math.max(1, sent14d)
          : 0;

    return {
      complaints_14d,
      complaints_72h,
      sent_14d: sent14d,
      complaintRate14d,
      latestComplaintAt: within14d ? state.updated_at : null,
      usedStateFallback: true,
    };
  }
}

/**
 * Evaluates rolling-50 bounce rate & 14-day rolling spam complaint window (`complaints_14d`)
 * with 72-hour cooldown self-healing:
 * 1. Pauses if `complaints_72h >= 1` (or `recentComplaint24h === true`) OR 14-day rolling complaint
 *    rate `>= 0.003` (`0.3%` across 14d sent volume, minimum denominator 50 or `>= 2` complaints in 14d).
 * 2. Pauses if `sent_rolling_50 >= 20` AND `(bounced_rolling_50 / sent_rolling_50) * 100 >= bounceBreakerPct` (default 6%).
 * 3. Once `> 72h` have elapsed with `0` new complaints, 14d complaint rate `< 0.3%`, and rolling-50
 *    bounce rate `< bounceBreakerPct`, autonomously self-heals circuit-breaker auto-pauses
 *    instead of permanently bricking on historical `complaints_total === 1` (preserving manual `/pause`).
 */
export async function evaluateAndTripCircuitBreaker(
  db: D1DatabaseLike,
  options: CircuitBreakerEvaluationOptions = {}
): Promise<CircuitBreakerEvaluationResult> {
  const ts = options.nowIso ?? new Date().toISOString();
  const state = await getOrInitAutonomyState(db, options.env, ts);
  const bounceBreakerPct = parseBounceBreakerPct(
    options.env?.GTM_BOUNCE_BREAKER_PCT
  );

  const bounceRatePct =
    state.sent_rolling_50 > 0
      ? (state.bounced_rolling_50 / state.sent_rolling_50) * 100
      : 0;

  const rollingComplaints = await inspectRollingComplaintWindow14d(db, state, {
    nowIso: options.nowIso,
    recentComplaint24h: options.recentComplaint24h,
  });

  const hasRecentComplaint72h =
    rollingComplaints.complaints_72h >= 1 || options.recentComplaint24h === true;
  const hasExcessiveComplaintRate14d =
    (rollingComplaints.sent_14d >= MIN_SENDS_FOR_COMPLAINT_RATE_14D &&
      rollingComplaints.complaintRate14d >= COMPLAINT_BREAKER_RATE_14D) ||
    (rollingComplaints.sent_14d < MIN_SENDS_FOR_COMPLAINT_RATE_14D &&
      rollingComplaints.complaints_14d >= 2);
  const hasComplaint = hasRecentComplaint72h || hasExcessiveComplaintRate14d;

  const hasExcessiveBounceRate =
    state.sent_rolling_50 >= MIN_SENDS_FOR_BOUNCE_BREAKER &&
    bounceRatePct >= bounceBreakerPct;

  if (!hasComplaint && !hasExcessiveBounceRate) {
    const canSelfHealCircuitBreakerPause =
      state.system_paused === 1 &&
      typeof state.pause_reason === "string" &&
      state.pause_reason.startsWith(CIRCUIT_BREAKER_PAUSE_PREFIX);

    if (canSelfHealCircuitBreakerPause) {
      await db
        .prepare(
          "UPDATE gtm_autonomy_state SET system_paused = 0, pause_reason = NULL, updated_at = ? WHERE singleton_id = 1"
        )
        .bind(ts)
        .run();
      const healedState = await getOrInitAutonomyState(db, options.env, ts);
      return {
        tripped: false,
        newlyPaused: false,
        selfHealed: true,
        trigger: null,
        bounceRatePct,
        bounceBreakerPct,
        complaints14d: rollingComplaints.complaints_14d,
        complaints72h: rollingComplaints.complaints_72h,
        sent14d: rollingComplaints.sent_14d,
        complaintRate14d: rollingComplaints.complaintRate14d,
        pauseReason: null,
        telegramAlert: null,
        state: healedState,
      };
    }

    return {
      tripped: false,
      newlyPaused: false,
      selfHealed: false,
      trigger: null,
      bounceRatePct,
      bounceBreakerPct,
      complaints14d: rollingComplaints.complaints_14d,
      complaints72h: rollingComplaints.complaints_72h,
      sent14d: rollingComplaints.sent_14d,
      complaintRate14d: rollingComplaints.complaintRate14d,
      pauseReason: state.pause_reason,
      telegramAlert: null,
      state,
    };
  }

  const trigger: "COMPLAINT" | "BOUNCE_RATE" = hasComplaint
    ? "COMPLAINT"
    : "BOUNCE_RATE";

  const pauseReason =
    trigger === "COMPLAINT"
      ? hasRecentComplaint72h
        ? `${CIRCUIT_BREAKER_PAUSE_PREFIX} spam complaint detected within 72h cooldown (complaints_72h=${rollingComplaints.complaints_72h}, complaints_14d=${rollingComplaints.complaints_14d}, complaints_total=${state.complaints_total}).`
        : `${CIRCUIT_BREAKER_PAUSE_PREFIX} 14d rolling spam complaint rate ${(rollingComplaints.complaintRate14d * 100).toFixed(2)}% (complaints_14d=${rollingComplaints.complaints_14d}/${rollingComplaints.sent_14d}) >= 0.30% threshold.`
      : `${CIRCUIT_BREAKER_PAUSE_PREFIX} rolling-50 bounce rate ${bounceRatePct.toFixed(1)}% (${state.bounced_rolling_50}/${state.sent_rolling_50}) >= ${bounceBreakerPct}% threshold.`;

  const newlyPaused = state.system_paused !== 1;

  await db
    .prepare(
      "UPDATE gtm_autonomy_state SET system_paused = 1, pause_reason = ?, updated_at = ? WHERE singleton_id = 1"
    )
    .bind(pauseReason, ts)
    .run();

  const updatedState = await getOrInitAutonomyState(db, options.env, ts);

  let telegramAlert: AutonomyTelegramAlertResult | null = null;
  if (newlyPaused || options.recentComplaint24h === true) {
    const alertText = [
      `[URGENT][SiteReady GTM Circuit Breaker] SYSTEM PAUSED`,
      `Trigger: ${trigger}`,
      `Reason: ${pauseReason}`,
      `Rolling-50: ${updatedState.bounced_rolling_50}/${updatedState.sent_rolling_50} bounced (${bounceRatePct.toFixed(1)}%) | Complaints (72h/14d/total): ${rollingComplaints.complaints_72h}/${rollingComplaints.complaints_14d}/${updatedState.complaints_total}`,
      `Auto-heals after 72h cooldown when 14d complaint rate < 0.3%, or send /status / /resume.`,
    ].join("\n");

    telegramAlert = await sendAutonomyTelegramMessage({
      env: options.env,
      text: alertText,
      fetchFn: options.fetchFn,
    });
  }

  return {
    tripped: true,
    newlyPaused,
    selfHealed: false,
    trigger,
    bounceRatePct,
    bounceBreakerPct,
    complaints14d: rollingComplaints.complaints_14d,
    complaints72h: rollingComplaints.complaints_72h,
    sent14d: rollingComplaints.sent_14d,
    complaintRate14d: rollingComplaints.complaintRate14d,
    pauseReason,
    telegramAlert,
    state: updatedState,
  };
}

/**
 * Records a clean outbound send in `gtm_autonomy_state`:
 * - Auto-initializes `warmup_started_at` on the first send if still null
 * - Advances the rolling-50 window (`sent_rolling_50` capped at 50 with exact queue sync or proportional decay)
 */
export async function recordOutboundSendInAutonomyState(
  db: D1DatabaseLike,
  options: {
    env?: Partial<DppCloudflareEnv>;
    nowIso?: string;
  } = {}
): Promise<GtmAutonomyStateRow> {
  const ts = options.nowIso ?? new Date().toISOString();
  const state = await getOrInitAutonomyState(db, options.env, ts);

  const warmupStartedAt =
    state.warmup_started_at ||
    options.env?.GTM_WARMUP_START_ISO?.trim() ||
    ts;

  let nextSent: number;
  let nextBounced: number;

  if (state.sent_rolling_50 < ROLLING_WINDOW_SIZE) {
    nextSent = state.sent_rolling_50 + 1;
    nextBounced = Math.min(nextSent, state.bounced_rolling_50);
  } else {
    nextSent = ROLLING_WINDOW_SIZE;
    const recentRows = await db
      .prepare(
        "SELECT status FROM gtm_send_queue WHERE status IN ('SENT', 'FAILED_BOUNCE') ORDER BY COALESCE(sent_at, created_at) DESC LIMIT 50"
      )
      .all<{ status: GtmQueueStatus }>();
    const results = recentRows.results ?? [];
    if (results.length >= ROLLING_WINDOW_SIZE) {
      nextBounced = results.filter((r) => r.status === "FAILED_BOUNCE").length;
    } else {
      nextBounced = Math.floor(
        (state.bounced_rolling_50 * (ROLLING_WINDOW_SIZE - 1)) /
          Math.max(ROLLING_WINDOW_SIZE, state.sent_rolling_50)
      );
    }
  }

  await db
    .prepare(
      `UPDATE gtm_autonomy_state
       SET warmup_started_at = ?,
           sent_rolling_50 = ?,
           bounced_rolling_50 = ?,
           updated_at = ?
       WHERE singleton_id = 1`
    )
    .bind(warmupStartedAt, nextSent, nextBounced, ts)
    .run();

  return getOrInitAutonomyState(db, options.env, ts);
}

/**
 * Records an `email.bounced` or `email.complained` webhook event in `gtm_autonomy_state`
 * and immediately runs `evaluateAndTripCircuitBreaker`.
 */
export async function recordBounceOrComplaintInAutonomyState(
  db: D1DatabaseLike,
  params: {
    kind: "HARD_BOUNCE" | "COMPLAINT";
    alreadyCountedAsSent?: boolean;
    env?: Partial<DppCloudflareEnv>;
    nowIso?: string;
    fetchFn?: typeof fetch;
  }
): Promise<CircuitBreakerEvaluationResult> {
  const ts = params.nowIso ?? new Date().toISOString();
  const state = await getOrInitAutonomyState(db, params.env, ts);

  if (params.kind === "COMPLAINT") {
    const nextComplaints = state.complaints_total + 1;
    const nextSent =
      params.alreadyCountedAsSent || state.sent_rolling_50 > 0
        ? state.sent_rolling_50
        : 1;

    await db
      .prepare(
        `UPDATE gtm_autonomy_state
         SET complaints_total = ?,
             sent_rolling_50 = ?,
             updated_at = ?
         WHERE singleton_id = 1`
      )
      .bind(nextComplaints, nextSent, ts)
      .run();

    return evaluateAndTripCircuitBreaker(db, {
      env: params.env,
      nowIso: ts,
      recentComplaint24h: true,
      fetchFn: params.fetchFn,
    });
  }

  // HARD_BOUNCE
  const shouldIncrementSent =
    params.alreadyCountedAsSent === false ||
    state.sent_rolling_50 <= state.bounced_rolling_50;

  const nextSent = shouldIncrementSent
    ? Math.min(ROLLING_WINDOW_SIZE, state.sent_rolling_50 + 1)
    : Math.min(ROLLING_WINDOW_SIZE, state.sent_rolling_50);
  const nextBounced = Math.min(nextSent, state.bounced_rolling_50 + 1);

  await db
    .prepare(
      `UPDATE gtm_autonomy_state
       SET sent_rolling_50 = ?,
           bounced_rolling_50 = ?,
           updated_at = ?
       WHERE singleton_id = 1`
    )
    .bind(nextSent, nextBounced, ts)
    .run();

  return evaluateAndTripCircuitBreaker(db, {
    env: params.env,
    nowIso: ts,
    fetchFn: params.fetchFn,
  });
}

export async function setAutonomyPauseState(
  db: D1DatabaseLike,
  params: {
    paused: boolean;
    reason?: string | null;
    env?: Partial<DppCloudflareEnv>;
    nowIso?: string;
  }
): Promise<GtmAutonomyStateRow> {
  const ts = params.nowIso ?? new Date().toISOString();
  await getOrInitAutonomyState(db, params.env, ts);

  const pausedInt = params.paused ? 1 : 0;
  const pauseReason = params.paused
    ? params.reason?.trim() || "Paused via GTM autonomy controller"
    : null;

  await db
    .prepare(
      "UPDATE gtm_autonomy_state SET system_paused = ?, pause_reason = ?, updated_at = ? WHERE singleton_id = 1"
    )
    .bind(pausedInt, pauseReason, ts)
    .run();

  return getOrInitAutonomyState(db, params.env, ts);
}

/**
 * Canonical Unsubscribe HMAC secret fallback chain (shared across Track A1 & Track A2):
 * `RESEND_WEBHOOK_SECRET || GTM_ADMIN_TOKEN || DPP_MAGIC_LINK_SECRET || "siteready-gtm-unsub-local-hmac-secret"`
 */
export function resolveUnsubscribeSecret(
  env?: Partial<DppCloudflareEnv>
): string {
  return (
    env?.RESEND_WEBHOOK_SECRET?.trim() ||
    env?.GTM_ADMIN_TOKEN?.trim() ||
    env?.DPP_MAGIC_LINK_SECRET?.trim() ||
    DEFAULT_UNSUBSCRIBE_FALLBACK_SECRET
  );
}

export function buildCanonicalUnsubscribePayload(params: {
  domain: string;
  email?: string | null;
}): {
  normalizedDomain: string;
  normalizedEmail: string;
  payload: string;
} | null {
  const normalizedDomain = normalizeDomainSlug(params.domain ?? "");
  if (!normalizedDomain) return null;
  const normalizedEmail = (params.email ?? "").trim().toLowerCase();
  return {
    normalizedDomain,
    normalizedEmail,
    payload: `gtm-unsub:v1:${normalizedDomain}:${normalizedEmail}`,
  };
}

export async function signUnsubscribeToken(params: {
  domain: string;
  email?: string | null;
  secret?: string;
  env?: Partial<DppCloudflareEnv>;
}): Promise<string> {
  const canonical = buildCanonicalUnsubscribePayload({
    domain: params.domain,
    email: params.email,
  });
  if (!canonical) {
    throw new Error(`Invalid domain for unsubscribe HMAC token: "${params.domain}"`);
  }
  const secret =
    params.secret?.trim() || resolveUnsubscribeSecret(params.env);
  return hmacSha256Hex(secret, canonical.payload);
}

export async function verifyUnsubscribeToken(params: {
  domain: string | null | undefined;
  email?: string | null;
  sig: string | null | undefined;
  secret?: string;
  env?: Partial<DppCloudflareEnv>;
}): Promise<boolean> {
  if (typeof params.domain !== "string" || typeof params.sig !== "string") {
    return false;
  }
  const cleanedSig = params.sig.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanedSig)) {
    return false;
  }
  const canonical = buildCanonicalUnsubscribePayload({
    domain: params.domain,
    email: params.email,
  });
  if (!canonical) {
    return false;
  }
  const secret =
    params.secret?.trim() || resolveUnsubscribeSecret(params.env);
  const expectedSig = await hmacSha256Hex(secret, canonical.payload);
  return timingSafeHexEqual(cleanedSig, expectedSig);
}

export async function buildSignedUnsubscribeUrl(params: {
  baseOrigin?: string;
  domain: string;
  email?: string | null;
  secret?: string;
  env?: Partial<DppCloudflareEnv>;
}): Promise<string> {
  const canonical = buildCanonicalUnsubscribePayload({
    domain: params.domain,
    email: params.email,
  });
  if (!canonical) {
    throw new Error(`Invalid domain for unsubscribe URL: "${params.domain}"`);
  }
  const baseOrigin = (
    params.baseOrigin?.trim() ||
    params.env?.PROD_BASE_URL?.trim() ||
    params.env?.APP_URL?.trim() ||
    DEFAULT_SITE_ORIGIN
  ).replace(/\/+$/, "");

  const sigHex = await signUnsubscribeToken({
    domain: canonical.normalizedDomain,
    email: canonical.normalizedEmail,
    secret: params.secret,
    env: params.env,
  });

  return `${baseOrigin}/api/public/unsubscribe?domain=${encodeURIComponent(
    canonical.normalizedDomain
  )}&email=${encodeURIComponent(canonical.normalizedEmail)}&sig=${sigHex}`;
}

export async function isSuppressed(
  db: D1DatabaseLike,
  domain?: string | null,
  recipientEmail?: string | null
): Promise<boolean> {
  const keys = new Set<string>();
  if (typeof domain === "string" && domain.trim()) {
    const normDomain = normalizeDomainSlug(domain);
    if (normDomain) keys.add(normDomain);
  }
  if (typeof recipientEmail === "string" && recipientEmail.trim()) {
    const normEmail = normalizeEmailAddress(recipientEmail);
    if (normEmail) {
      keys.add(normEmail);
      const emailDomain = normalizeDomainSlug(normEmail.split("@")[1] ?? "");
      if (emailDomain) keys.add(emailDomain);
    } else {
      keys.add(recipientEmail.trim().toLowerCase());
    }
  }

  const lookupList = Array.from(keys);
  if (lookupList.length === 0) return false;

  const placeholders = lookupList.map(() => "?").join(", ");
  const found = await db
    .prepare(
      `SELECT email_or_domain FROM gtm_suppressions WHERE email_or_domain IN (${placeholders}) LIMIT 1`
    )
    .bind(...lookupList)
    .first<{ email_or_domain: string }>();

  return Boolean(found?.email_or_domain);
}

export interface AddSuppressionResult {
  suppressedKeys: string[];
  cancelledCount: number;
  cancelledStatus: "SKIPPED_UNSUB" | "FAILED_BOUNCE";
}

/**
 * Inserts normalized email and/or domain into `gtm_suppressions` (`INSERT OR REPLACE`)
 * and cancels pending `QUEUED` jobs in `gtm_send_queue` (`SKIPPED_UNSUB` for unsubscribes/manual,
 * `FAILED_BOUNCE` for hard bounces/complaints).
 */
export async function addSuppressionAndCancelQueued(
  db: D1DatabaseLike,
  params: {
    domain?: string | null;
    email?: string | null;
    reason: GtmSuppressionReason;
    nowIso?: string;
  }
): Promise<AddSuppressionResult> {
  if (!isGtmSuppressionReason(params.reason)) {
    throw new Error(`Invalid GTM suppression reason: ${String(params.reason)}`);
  }

  const ts = params.nowIso ?? new Date().toISOString();
  const normDomain =
    typeof params.domain === "string" && params.domain.trim()
      ? normalizeDomainSlug(params.domain)
      : null;
  const normEmail =
    typeof params.email === "string" && params.email.trim()
      ? normalizeEmailAddress(params.email) ?? params.email.trim().toLowerCase()
      : null;

  const suppressedKeys: string[] = [];
  if (normDomain) {
    await db
      .prepare(
        "INSERT OR REPLACE INTO gtm_suppressions (email_or_domain, reason, created_at) VALUES (?, ?, ?)"
      )
      .bind(normDomain, params.reason, ts)
      .run();
    suppressedKeys.push(normDomain);
  }
  if (normEmail && !suppressedKeys.includes(normEmail)) {
    await db
      .prepare(
        "INSERT OR REPLACE INTO gtm_suppressions (email_or_domain, reason, created_at) VALUES (?, ?, ?)"
      )
      .bind(normEmail, params.reason, ts)
      .run();
    suppressedKeys.push(normEmail);
  }

  const cancelledStatus: "SKIPPED_UNSUB" | "FAILED_BOUNCE" =
    params.reason === "HARD_BOUNCE" || params.reason === "COMPLAINT"
      ? "FAILED_BOUNCE"
      : "SKIPPED_UNSUB";

  let cancelledCount = 0;
  if (normDomain && normEmail) {
    const res = await db
      .prepare(
        "UPDATE gtm_send_queue SET status = ? WHERE status = 'QUEUED' AND (domain = ? OR LOWER(recipient_email) = ?)"
      )
      .bind(cancelledStatus, normDomain, normEmail)
      .run();
    cancelledCount += Number(res.meta?.changes ?? 0);
  } else if (normDomain) {
    const res = await db
      .prepare(
        "UPDATE gtm_send_queue SET status = ? WHERE status = 'QUEUED' AND domain = ?"
      )
      .bind(cancelledStatus, normDomain)
      .run();
    cancelledCount += Number(res.meta?.changes ?? 0);
  } else if (normEmail) {
    const res = await db
      .prepare(
        "UPDATE gtm_send_queue SET status = ? WHERE status = 'QUEUED' AND LOWER(recipient_email) = ?"
      )
      .bind(cancelledStatus, normEmail)
      .run();
    cancelledCount += Number(res.meta?.changes ?? 0);
  }

  return {
    suppressedKeys,
    cancelledCount,
    cancelledStatus,
  };
}

export interface GtmEnqueueJobInput {
  queueId?: string;
  domain: string;
  recipientEmail: string;
  stepType: GtmDripStepType;
  subject: string;
  textBody: string;
  scheduledFor: string;
  fromEmail?: string;
  allowWithoutLeadRow?: boolean;
  nowIso?: string;
}

export interface GtmEnqueueJobResult {
  enqueued: boolean;
  queueId?: string;
  domain?: string;
  stepType?: GtmDripStepType;
  reason?:
    | "enterprise_out_of_scope"
    | "forbidden_sender_domain"
    | "invalid_sender_email"
    | "invalid_domain"
    | "invalid_recipient_email"
    | "invalid_step_type"
    | "lead_not_found"
    | "uwg_de_eu_blocked"
    | "outreach_channel_blocked"
    | "already_paid_annual"
    | "already_paid_79"
    | "suppressed"
    | "duplicate_step"
    | "cold_1touch_law_blocked";
}

/**
 * Idempotently enqueues an outreach drip step into `gtm_send_queue` if and only if:
 * 1. Sender (`fromEmail ?? env.OUTREACH_FROM_EMAIL`) passes `validateOutreachFromEmail` (never `agiscorecard.com`)
 * 2. Target domain & recipient email pass Negative ICP (`checkGtmNegativeIcp`)
 * 3. `gtm_leads.entity_region !== 'DE_EU'` (strict German UWG § 7 cold-email block)
 * 4. Lead has not already converted (`PAID_ANNUAL` skips all; `PAID_79` skips pre-sale steps)
 * 5. Neither domain nor recipient email is in `gtm_suppressions`
 * 6. `(domain, step_type)` is not already present (`INSERT OR IGNORE` on `UNIQUE(domain, step_type)`)
 */
export async function enqueueStepIfEligible(
  db: D1DatabaseLike,
  job: GtmEnqueueJobInput,
  env?: Partial<DppCloudflareEnv>
): Promise<GtmEnqueueJobResult> {
  const effectiveFromEmail =
    job.fromEmail !== undefined
      ? job.fromEmail
      : env?.OUTREACH_FROM_EMAIL !== undefined
        ? env.OUTREACH_FROM_EMAIL
        : DEFAULT_OUTREACH_FROM_EMAIL;

  const senderValidation = validateOutreachFromEmail(effectiveFromEmail);
  if (!senderValidation.valid) {
    return {
      enqueued: false,
      reason:
        senderValidation.code === "FORBIDDEN_SENDER_DOMAIN"
          ? "forbidden_sender_domain"
          : "invalid_sender_email",
    };
  }

  const icpCheck = checkGtmNegativeIcp(job.domain ?? "");
  if (icpCheck.outOfScope) {
    return {
      enqueued: false,
      reason: "enterprise_out_of_scope",
    };
  }

  const normalizedDomain = normalizeDomainSlug(job.domain ?? "");
  if (!normalizedDomain) {
    return {
      enqueued: false,
      reason: "invalid_domain",
    };
  }

  const normalizedEmail = normalizeEmailAddress(job.recipientEmail);
  if (!normalizedEmail) {
    return {
      enqueued: false,
      reason: "invalid_recipient_email",
    };
  }

  const recipientLocalPart = (normalizedEmail.split("@")[0] ?? "").toLowerCase();
  if (
    /^(?:no-?reply|do-?not-?reply|postmaster|mailer-daemon|bounces?|abuse)$/.test(
      recipientLocalPart
    )
  ) {
    return {
      enqueued: false,
      reason: "invalid_recipient_email",
    };
  }

  const recipientEmailDomain = normalizedEmail.split("@")[1] ?? "";
  if (checkGtmNegativeIcp(recipientEmailDomain).outOfScope) {
    return {
      enqueued: false,
      reason: "enterprise_out_of_scope",
    };
  }

  if (!isGtmDripStepType(job.stepType)) {
    return {
      enqueued: false,
      reason: "invalid_step_type",
    };
  }

  const leadRow = await db
    .prepare(
      "SELECT domain, entity_region, outreach_channel, outreach_status FROM gtm_leads WHERE domain = ?"
    )
    .bind(normalizedDomain)
    .first<{
      domain: string;
      entity_region: string;
      outreach_channel: string;
      outreach_status: GtmOutreachStatus;
    }>();

  if (!leadRow && job.allowWithoutLeadRow === false) {
    return {
      enqueued: false,
      domain: normalizedDomain,
      stepType: job.stepType,
      reason: "lead_not_found",
    };
  }

  if (leadRow) {
    if (leadRow.entity_region === "DE_EU") {
      return {
        enqueued: false,
        domain: normalizedDomain,
        stepType: job.stepType,
        reason: "uwg_de_eu_blocked",
      };
    }

    if (leadRow.outreach_channel === "BLOCKED") {
      return {
        enqueued: false,
        domain: normalizedDomain,
        stepType: job.stepType,
        reason: "outreach_channel_blocked",
      };
    }

    if (leadRow.outreach_status === "PAID_ANNUAL") {
      return {
        enqueued: false,
        domain: normalizedDomain,
        stepType: job.stepType,
        reason: "already_paid_annual",
      };
    }

    if (
      leadRow.outreach_status === "PAID_79" &&
      PRE_SALE_STEP_TYPES.includes(job.stepType)
    ) {
      return {
        enqueued: false,
        domain: normalizedDomain,
        stepType: job.stepType,
        reason: "already_paid_79",
      };
    }
  }

  if (await isSuppressed(db, normalizedDomain, normalizedEmail)) {
    return {
      enqueued: false,
      domain: normalizedDomain,
      stepType: job.stepType,
      reason: "suppressed",
    };
  }

  const priorBounce = await db
    .prepare(
      "SELECT queue_id FROM gtm_send_queue WHERE status = 'FAILED_BOUNCE' AND (domain = ? OR LOWER(recipient_email) = ?) LIMIT 1"
    )
    .bind(normalizedDomain, normalizedEmail)
    .first<{ queue_id: string }>()
    .catch(() => null);
  if (priorBounce?.queue_id) {
    return {
      enqueued: false,
      domain: normalizedDomain,
      stepType: job.stepType,
      reason: "suppressed",
    };
  }

  const queueId = job.queueId?.trim() || `q_${crypto.randomUUID()}`;
  const createdAt = job.nowIso ?? new Date().toISOString();

  // 1-Touch Cold Outbound Law: FOLLOWUP_* steps require >= 1 verified human_icp_buyer visit
  // in sr_edge_funnel_events without purchase AND >= 168h elapsed since initial SENT email.
  if (job.stepType.startsWith("FOLLOWUP_")) {
    const nowMs = Number.isFinite(Date.parse(createdAt))
      ? Date.parse(createdAt)
      : Date.now();
    const initialSentRow = await db
      .prepare(
        "SELECT sent_at FROM gtm_send_queue WHERE domain = ? AND step_type = 'INITIAL_CNY_AUDIT' AND status = 'SENT' LIMIT 1"
      )
      .bind(normalizedDomain)
      .first<{ sent_at: string | null }>()
      .catch(() => null);

    const sentAtMs = initialSentRow?.sent_at
      ? Date.parse(initialSentRow.sent_at)
      : Number.NaN;
    if (
      !Number.isFinite(sentAtMs) ||
      nowMs - sentAtMs < MIN_FOLLOWUP_AGE_HOURS * 3_600_000
    ) {
      return {
        enqueued: false,
        domain: normalizedDomain,
        stepType: job.stepType,
        reason: "cold_1touch_law_blocked",
      };
    }

    const edgeEngagement = await db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN traffic_class = 'human_icp_buyer' AND event_name != 'sr_purchase_paid' THEN 1 ELSE 0 END), 0) AS human_visits,
           COALESCE(SUM(CASE WHEN event_name = 'sr_purchase_paid' THEN 1 ELSE 0 END), 0) AS paid_events
         FROM sr_edge_funnel_events
         WHERE LOWER(TRIM(audited_domain)) = ?`
      )
      .bind(normalizedDomain)
      .first<{ human_visits: number; paid_events: number }>()
      .catch(() => null);

    const humanVisits = Number(edgeEngagement?.human_visits ?? 0);
    const paidEvents = Number(edgeEngagement?.paid_events ?? 0);
    if (humanVisits < 1 || paidEvents > 0) {
      return {
        enqueued: false,
        domain: normalizedDomain,
        stepType: job.stepType,
        reason: "cold_1touch_law_blocked",
      };
    }
  }

  const insertRes = await db
    .prepare(
      `INSERT OR IGNORE INTO gtm_send_queue (
        queue_id,
        domain,
        recipient_email,
        step_type,
        subject,
        text_body,
        scheduled_for,
        status,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?)`
    )
    .bind(
      queueId,
      normalizedDomain,
      normalizedEmail,
      job.stepType,
      job.subject,
      job.textBody,
      job.scheduledFor,
      createdAt
    )
    .run();

  const inserted = Number(insertRes.meta?.changes ?? 0) > 0;
  if (!inserted) {
    return {
      enqueued: false,
      domain: normalizedDomain,
      stepType: job.stepType,
      reason: "duplicate_step",
    };
  }

  return {
    enqueued: true,
    queueId,
    domain: normalizedDomain,
    stepType: job.stepType,
  };
}

/**
 * Cancels pending `QUEUED` drip steps when a buyer converts on Creem:
 * - `PAID_79`: cancels pre-sale steps (`INITIAL_CNY_AUDIT`, `WARM_NUDGE_DELAYED`, `FOLLOWUP_GEO_AND_DPP_UPGRADE`) while preserving post-$79 transit steps
 * - `PAID_ANNUAL`: cancels ALL remaining `QUEUED` steps for the domain
 */
export async function cancelPendingStepsForPaidTier(
  db: D1DatabaseLike,
  params: {
    domain: string;
    paidTier: GtmPaidTier;
  }
): Promise<{
  cancelledCount: number;
  domain: string | null;
  paidTier: GtmPaidTier;
}> {
  const normalizedDomain = normalizeDomainSlug(params.domain ?? "");
  if (!normalizedDomain) {
    return {
      cancelledCount: 0,
      domain: null,
      paidTier: params.paidTier,
    };
  }

  if (params.paidTier === "PAID_79") {
    const res = await db
      .prepare(
        "UPDATE gtm_send_queue SET status = 'SKIPPED_ALREADY_PAID' WHERE domain = ? AND status = 'QUEUED' AND step_type IN ('INITIAL_CNY_AUDIT', 'WARM_NUDGE_DELAYED', 'FOLLOWUP_GEO_AND_DPP_UPGRADE')"
      )
      .bind(normalizedDomain)
      .run();
    return {
      cancelledCount: Number(res.meta?.changes ?? 0),
      domain: normalizedDomain,
      paidTier: "PAID_79",
    };
  }

  if (params.paidTier === "PAID_ANNUAL") {
    const res = await db
      .prepare(
        "UPDATE gtm_send_queue SET status = 'SKIPPED_ALREADY_PAID' WHERE domain = ? AND status = 'QUEUED'"
      )
      .bind(normalizedDomain)
      .run();
    return {
      cancelledCount: Number(res.meta?.changes ?? 0),
      domain: normalizedDomain,
      paidTier: "PAID_ANNUAL",
    };
  }

  throw new Error(`Unsupported paidTier: ${String(params.paidTier)}`);
}

export interface GtmAutonomyStatusSummary {
  state: GtmAutonomyStateRow;
  warmup: DailyWarmupQuotaResult;
  bounceRatePct: number;
  bounceBreakerPct: number;
  queueCounts: Record<GtmQueueStatus, number>;
  suppressionsCount: number;
}

export async function getAutonomyStatusSummary(
  db: D1DatabaseLike,
  env?: Partial<DppCloudflareEnv>,
  nowIso?: string
): Promise<GtmAutonomyStatusSummary> {
  const ts = nowIso ?? new Date().toISOString();
  let state = await getOrInitAutonomyState(db, env, ts);
  if (
    state.system_paused === 1 &&
    typeof state.pause_reason === "string" &&
    state.pause_reason.startsWith(CIRCUIT_BREAKER_PAUSE_PREFIX)
  ) {
    const evalRes = await evaluateAndTripCircuitBreaker(db, { env, nowIso: ts });
    state = evalRes.state;
  }
  const warmup = computeDailyWarmupQuota({
    warmupStartedAt: state.warmup_started_at,
    nowIso: ts,
    maxDailyCap: env?.GTM_MAX_DAILY_CAP,
  });
  const bounceBreakerPct = parseBounceBreakerPct(env?.GTM_BOUNCE_BREAKER_PCT);
  const bounceRatePct =
    state.sent_rolling_50 > 0
      ? (state.bounced_rolling_50 / state.sent_rolling_50) * 100
      : 0;

  const queueCounts: Record<GtmQueueStatus, number> = {
    QUEUED: 0,
    SENT: 0,
    SKIPPED_ALREADY_PAID: 0,
    SKIPPED_UNSUB: 0,
    SKIPPED_PAUSED: 0,
    FAILED_BOUNCE: 0,
  };

  const grouped = await db
    .prepare(
      "SELECT status, COUNT(*) AS cnt FROM gtm_send_queue GROUP BY status"
    )
    .all<{ status: string; cnt: number }>();

  for (const row of grouped.results ?? []) {
    if (isGtmQueueStatus(row.status)) {
      queueCounts[row.status] = Number(row.cnt ?? 0);
    }
  }

  const supRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM gtm_suppressions")
    .first<{ cnt: number }>();

  return {
    state,
    warmup,
    bounceRatePct,
    bounceBreakerPct,
    queueCounts,
    suppressionsCount: Number(supRow?.cnt ?? 0),
  };
}
