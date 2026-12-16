import {
  type D1DatabaseLike,
  type DppCloudflareEnv,
  resolveDppEnv,
} from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import {
  type TelegramInlineKeyboardMarkup,
  formatCooTelegramFyiReceipt,
} from "@/lib/gtm/telegram-fyi-receipt";
import { queryEdgeFunnelSummary } from "@/app/api/internal/telemetry/funnel/handler";

/**
 * SiteReady AI — Edge-Native Idempotent Telegram Delivery Ledger & Watchdog
 *
 * Solves chronic GitHub Actions schedule delays (10–21h) and silent cron drops by:
 * 1. Maintaining an atomic `(bjt_date, slot)` delivery ledger in `DB_EU.gtm_telegram_deliveries`
 *    with a zero-D1-read fast path in `KV_LICENSES` (`tg:delivered:v1:{bjtDate}:{slot}`).
 * 2. Hardening Telegram `sendMessage` calls with <= 4000-char safe clamping, 3-attempt retry
 *    (respecting HTTP 429 `retry_after`, 5xx, and timeouts), and strict `json.ok === true` verification.
 * 3. Allowing Cloudflare Edge itself (via non-DPP `middleware` `event.waitUntil`, internal endpoint,
 *    or Worker `scheduled`) to catch up overdue `07:00 UTC+8` Morning CRO, `22:00 UTC+8` Evening IC,
 *    and `22:35 UTC+8` (Sunday `21:35 UTC+8`) COO digests independently of GitHub Actions.
 */

export const TELEGRAM_MAX_SAFE_CHARS = 4_000;
export const TELEGRAM_KV_TTL_SECONDS = 172_800; // 48 hours
export const TELEGRAM_CLAIM_STALE_MS = 10 * 60 * 1_000; // 10 minutes
export const EDGE_WATCHDOG_MIN_INTERVAL_MS = 180_000; // 3 minutes per isolate

const BJT_OFFSET_MS = 8 * 60 * 60 * 1_000;

export type ScheduledTelegramSlot =
  | "morning-cro"
  | "evening-ic"
  | "coo-daily"
  | "coo-sunday";

export interface BeijingClock {
  nowMs: number;
  nowIso: string;
  bjtDate: string;
  bjtHour: number;
  bjtMinute: number;
  bjtDayOfWeek: number; // 0 = Sunday .. 6 = Saturday
}

export interface TelegramDeliveryRow {
  delivery_key: string;
  bjt_date: string;
  slot: string;
  status: "CLAIMING" | "SENT" | "FAILED";
  source: string;
  message_id: string | null;
  http_status: number | null;
  error_detail: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
}

export interface ClaimSlotResult {
  claimed: boolean;
  deliveryKey: string;
  bjtDate: string;
  slot: string;
  alreadySent: boolean;
  inFlight: boolean;
  messageId?: string | null;
  reason?: string;
}

export interface ReliableTelegramSendResult {
  sent: boolean;
  status?: number;
  messageId?: string | null;
  reason?: string;
  attempts: number;
  chatId?: string | null;
}

const schemaEnsuredDbs = new WeakSet<D1DatabaseLike>();
const isolateDeliveredKeys = new Set<string>();
let isolateLastWatchdogCheckMs = 0;

export function resetEdgeTelegramWatchdogIsolateStateForTests(): void {
  isolateDeliveredKeys.clear();
  isolateLastWatchdogCheckMs = 0;
}

export function getBeijingClock(nowMs: number = Date.now()): BeijingClock {
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const bjt = new Date(safeMs + BJT_OFFSET_MS);
  const year = bjt.getUTCFullYear();
  const month = String(bjt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(bjt.getUTCDate()).padStart(2, "0");
  return {
    nowMs: safeMs,
    nowIso: new Date(safeMs).toISOString(),
    bjtDate: `${year}-${month}-${day}`,
    bjtHour: bjt.getUTCHours(),
    bjtMinute: bjt.getUTCMinutes(),
    bjtDayOfWeek: bjt.getUTCDay(),
  };
}

export function buildDeliveryKey(bjtDate: string, slot: string): string {
  return `${bjtDate.trim()}:${slot.trim().toLowerCase()}`;
}

export function buildTelegramKvKey(bjtDate: string, slot: string): string {
  return `tg:delivered:v1:${bjtDate.trim()}:${slot.trim().toLowerCase()}`;
}

/**
 * Returns the scheduled slots that should already have been delivered by `clock` in Beijing Time (UTC+8).
 * - `morning-cro`: due from 07:00 UTC+8 onward
 * - `evening-ic`: due from 22:00 UTC+8 onward
 * - `coo-daily` / `coo-sunday`: fallback due 35 minutes after the GitHub COO slot
 *   (Mon-Sat >= 22:35 UTC+8; Sunday >= 21:35 UTC+8) so GitHub's Gemini COO runs first when healthy,
 *   while Edge guarantees delivery whenever GitHub Actions delays or drops the cron.
 */
export function getDueScheduledTelegramSlots(
  clock: BeijingClock
): ScheduledTelegramSlot[] {
  const due: ScheduledTelegramSlot[] = [];
  if (clock.bjtHour >= 7) {
    due.push("morning-cro");
  }
  if (clock.bjtHour >= 22) {
    due.push("evening-ic");
  }
  if (clock.bjtDayOfWeek === 0) {
    if (clock.bjtHour > 21 || (clock.bjtHour === 21 && clock.bjtMinute >= 35)) {
      due.push("coo-sunday");
    }
  } else if (
    clock.bjtHour > 22 ||
    (clock.bjtHour === 22 && clock.bjtMinute >= 35)
  ) {
    due.push("coo-daily");
  }
  return due;
}

export function clampTelegramMessageText(
  rawText: string,
  maxChars: number = TELEGRAM_MAX_SAFE_CHARS
): string {
  const normalized = String(rawText ?? "").trim();
  if (normalized.length <= maxChars) return normalized;
  const suffix = "\n…[truncated for Telegram 4096-char limit]";
  const budget = Math.max(64, maxChars - suffix.length);
  return `${normalized.slice(0, budget).trimEnd()}${suffix}`;
}

export async function ensureTelegramDeliverySchema(
  db: D1DatabaseLike
): Promise<void> {
  if (schemaEnsuredDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS gtm_telegram_deliveries (
        delivery_key TEXT PRIMARY KEY NOT NULL,
        bjt_date TEXT NOT NULL,
        slot TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'CLAIMING' CHECK (status IN ('CLAIMING', 'SENT', 'FAILED')),
        source TEXT NOT NULL,
        message_id TEXT,
        http_status INTEGER,
        error_detail TEXT,
        attempts INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        sent_at TEXT
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_gtm_tg_deliveries_date_slot
       ON gtm_telegram_deliveries(bjt_date, slot, status)`
    )
    .run();
  schemaEnsuredDbs.add(db);
}

export async function listTelegramDeliveriesForDate(
  db: D1DatabaseLike,
  bjtDate: string
): Promise<TelegramDeliveryRow[]> {
  await ensureTelegramDeliverySchema(db);
  const res = await db
    .prepare(
      `SELECT delivery_key, bjt_date, slot, status, source, message_id, http_status,
              error_detail, attempts, created_at, updated_at, sent_at
       FROM gtm_telegram_deliveries
       WHERE bjt_date = ?
       ORDER BY created_at ASC`
    )
    .bind(bjtDate)
    .all<TelegramDeliveryRow>();
  return res.results ?? [];
}

export async function claimTelegramDeliverySlot(
  env: Partial<DppCloudflareEnv>,
  params: {
    bjtDate: string;
    slot: string;
    source: string;
    force?: boolean;
    nowIso?: string;
  }
): Promise<ClaimSlotResult> {
  const bjtDate = params.bjtDate.trim();
  const slot = params.slot.trim().toLowerCase();
  const deliveryKey = buildDeliveryKey(bjtDate, slot);
  const kvKey = buildTelegramKvKey(bjtDate, slot);
  const force = Boolean(params.force);
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  const staleCutoffIso = new Date(nowMs - TELEGRAM_CLAIM_STALE_MS).toISOString();

  if (!force && env.KV_LICENSES) {
    const cached = await env.KV_LICENSES.get(kvKey).catch(() => null);
    if (cached === "1") {
      isolateDeliveredKeys.add(deliveryKey);
      return {
        claimed: false,
        deliveryKey,
        bjtDate,
        slot,
        alreadySent: true,
        inFlight: false,
        reason: "already_sent_kv",
      };
    }
  }

  if (!env.DB_EU) {
    return {
      claimed: true,
      deliveryKey,
      bjtDate,
      slot,
      alreadySent: false,
      inFlight: false,
      reason: "no_db_binding_claim_passthrough",
    };
  }

  await ensureTelegramDeliverySchema(env.DB_EU);

  const existing = await env.DB_EU.prepare(
    `SELECT delivery_key, status, message_id, updated_at
     FROM gtm_telegram_deliveries
     WHERE delivery_key = ?
     LIMIT 1`
  )
    .bind(deliveryKey)
    .first<{
      delivery_key: string;
      status: string;
      message_id: string | null;
      updated_at: string;
    }>();

  if (existing && !force) {
    if (existing.status === "SENT") {
      isolateDeliveredKeys.add(deliveryKey);
      if (env.KV_LICENSES) {
        await env.KV_LICENSES.put(kvKey, "1", {
          expirationTtl: TELEGRAM_KV_TTL_SECONDS,
        }).catch(() => undefined);
      }
      return {
        claimed: false,
        deliveryKey,
        bjtDate,
        slot,
        alreadySent: true,
        inFlight: false,
        messageId: existing.message_id,
        reason: "already_sent_db",
      };
    }
    if (
      existing.status === "CLAIMING" &&
      existing.updated_at &&
      existing.updated_at > staleCutoffIso
    ) {
      return {
        claimed: false,
        deliveryKey,
        bjtDate,
        slot,
        alreadySent: false,
        inFlight: true,
        reason: "claim_in_flight",
      };
    }
  }

  if (!existing) {
    const inserted = await env.DB_EU.prepare(
      `INSERT OR IGNORE INTO gtm_telegram_deliveries (
        delivery_key, bjt_date, slot, status, source, attempts, created_at, updated_at
      ) VALUES (?, ?, ?, 'CLAIMING', ?, 1, ?, ?)`
    )
      .bind(deliveryKey, bjtDate, slot, params.source, nowIso, nowIso)
      .run();
    const changes = Number(inserted.meta?.changes ?? 0);
    if (changes > 0) {
      return {
        claimed: true,
        deliveryKey,
        bjtDate,
        slot,
        alreadySent: false,
        inFlight: false,
      };
    }
    return {
      claimed: false,
      deliveryKey,
      bjtDate,
      slot,
      alreadySent: false,
      inFlight: true,
      reason: "concurrent_claim_lost",
    };
  }

  const forceFlag = force ? 1 : 0;
  const updated = await env.DB_EU.prepare(
    `UPDATE gtm_telegram_deliveries
     SET status = 'CLAIMING',
         source = ?,
         attempts = attempts + 1,
         updated_at = ?
     WHERE delivery_key = ?
       AND (status != 'SENT' OR ? = 1)
       AND (status != 'CLAIMING' OR updated_at <= ? OR ? = 1)`
  )
    .bind(params.source, nowIso, deliveryKey, forceFlag, staleCutoffIso, forceFlag)
    .run();

  const changes = Number(updated.meta?.changes ?? 0);
  if (changes > 0) {
    return {
      claimed: true,
      deliveryKey,
      bjtDate,
      slot,
      alreadySent: false,
      inFlight: false,
    };
  }

  return {
    claimed: false,
    deliveryKey,
    bjtDate,
    slot,
    alreadySent: existing.status === "SENT",
    inFlight: existing.status === "CLAIMING",
    reason: "update_claim_lost",
  };
}

export async function completeTelegramDeliverySlot(
  env: Partial<DppCloudflareEnv>,
  params: {
    bjtDate: string;
    slot: string;
    source?: string;
    sent: boolean;
    messageId?: string | null;
    httpStatus?: number | null;
    errorDetail?: string | null;
    nowIso?: string;
  }
): Promise<void> {
  const bjtDate = params.bjtDate.trim();
  const slot = params.slot.trim().toLowerCase();
  const deliveryKey = buildDeliveryKey(bjtDate, slot);
  const kvKey = buildTelegramKvKey(bjtDate, slot);
  const nowIso = params.nowIso ?? new Date().toISOString();
  const status = params.sent ? "SENT" : "FAILED";
  const sentAt = params.sent ? nowIso : null;
  const errorDetail = params.sent
    ? null
    : String(params.errorDetail ?? "delivery_failed").slice(0, 500);

  if (env.DB_EU) {
    await ensureTelegramDeliverySchema(env.DB_EU);
    await env.DB_EU.prepare(
      `INSERT INTO gtm_telegram_deliveries (
        delivery_key, bjt_date, slot, status, source, message_id, http_status,
        error_detail, attempts, created_at, updated_at, sent_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(delivery_key) DO UPDATE SET
        status = excluded.status,
        source = COALESCE(excluded.source, gtm_telegram_deliveries.source),
        message_id = COALESCE(excluded.message_id, gtm_telegram_deliveries.message_id),
        http_status = excluded.http_status,
        error_detail = excluded.error_detail,
        updated_at = excluded.updated_at,
        sent_at = COALESCE(excluded.sent_at, gtm_telegram_deliveries.sent_at)`
    )
      .bind(
        deliveryKey,
        bjtDate,
        slot,
        status,
        params.source ?? "edge_watchdog",
        params.messageId ?? null,
        params.httpStatus ?? null,
        errorDetail,
        nowIso,
        nowIso,
        sentAt
      )
      .run();
  }

  if (params.sent) {
    isolateDeliveredKeys.add(deliveryKey);
    if (env.KV_LICENSES) {
      await env.KV_LICENSES.put(kvKey, "1", {
        expirationTtl: TELEGRAM_KV_TTL_SECONDS,
      }).catch(() => undefined);
    }
  }
}

function delayMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sendReliableTelegramMessage(params: {
  env?: Partial<DppCloudflareEnv>;
  botToken?: string | null;
  chatId?: string | null;
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup | null;
  fetchFn?: typeof fetch;
  maxAttempts?: number;
  baseDelayMs?: number;
}): Promise<ReliableTelegramSendResult> {
  const botToken = String(
    params.botToken ?? params.env?.TELEGRAM_BOT_TOKEN ?? ""
  ).trim();
  const chatId = String(
    params.chatId ??
      params.env?.TELEGRAM_CRO_CHAT_ID ??
      params.env?.TELEGRAM_CHAT_ID ??
      ""
  ).trim();

  if (!botToken || !chatId) {
    return {
      sent: false,
      reason: "missing_telegram_credentials",
      attempts: 0,
      chatId: chatId || null,
    };
  }

  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return {
      sent: false,
      reason: "fetch_unavailable",
      attempts: 0,
      chatId,
    };
  }

  const maxAttempts = Math.max(1, Math.min(5, Math.round(params.maxAttempts ?? 3)));
  const baseDelayMs = Math.max(0, params.baseDelayMs ?? 1_200);
  const clampedText = clampTelegramMessageText(params.text);
  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;

  let lastStatus: number | undefined;
  let lastReason = "unknown_telegram_error";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9_000);
    try {
      const payload: Record<string, unknown> = {
        chat_id: chatId,
        text: clampedText,
        disable_web_page_preview: true,
      };
      if (params.replyMarkup) {
        payload.reply_markup = params.replyMarkup;
      }

      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      lastStatus = res.status;
      const body = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            description?: string;
            parameters?: { retry_after?: number };
            result?: { message_id?: number | string };
          }
        | null;

      if (res.ok && body?.ok !== false) {
        return {
          sent: true,
          status: res.status,
          messageId:
            body?.result?.message_id != null
              ? String(body.result.message_id)
              : null,
          attempts: attempt,
          chatId,
        };
      }

      const desc = body?.description ? `: ${body.description}` : "";
      lastReason = `telegram_http_${res.status}${desc}`;

      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= maxAttempts) {
        return {
          sent: false,
          status: res.status,
          reason: lastReason,
          attempts: attempt,
          chatId,
        };
      }

      const retryAfterSec = Number(body?.parameters?.retry_after ?? 0);
      const waitMs =
        retryAfterSec > 0
          ? Math.min(5_000, retryAfterSec * 1_000)
          : baseDelayMs * attempt;
      await delayMs(waitMs);
    } catch (err) {
      lastReason = err instanceof Error ? err.message : String(err);
      if (attempt >= maxAttempts) {
        return {
          sent: false,
          status: lastStatus,
          reason: lastReason,
          attempts: attempt,
          chatId,
        };
      }
      await delayMs(baseDelayMs * attempt);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    sent: false,
    status: lastStatus,
    reason: lastReason,
    attempts: maxAttempts,
    chatId,
  };
}

interface CohortEvalRow {
  sub_vertical: string;
  sent: number;
  dwell: number;
  sample: number;
  checkout79: number;
  paid: number;
  flag: string;
}

async function buildEdgeDigestPayload(
  env: DppCloudflareEnv,
  slot: ScheduledTelegramSlot,
  clock: BeijingClock
): Promise<{
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
}> {
  const prodBaseUrl = String(
    env.PROD_BASE_URL ?? env.APP_URL ?? "https://siteready.agiscorecard.com"
  ).replace(/\/+$/, "");

  const stopLossSends = Math.max(1, Number(env.GTM_STOPLOSS_SENDS ?? 40) || 40);
  const stopLossViews = Math.max(1, Number(env.GTM_STOPLOSS_VIEWS ?? 25) || 25);

  const [
    netFunnel,
    leadTotals,
    queueTotals,
    autonomyRow,
    warmRes,
    cohortRes,
    communityRes,
    latestCoo,
  ] = await Promise.all([
    queryEdgeFunnelSummary(env.DB_EU, { days: 7, nowIso: clock.nowIso }).catch(
      () => null
    ),
    env.DB_EU.prepare(
      `SELECT
        COUNT(*) AS total_leads,
        COALESCE(SUM(CASE WHEN entity_region = 'CN_HK' THEN 1 ELSE 0 END), 0) AS cn_hk_leads,
        COALESCE(SUM(CASE WHEN entity_region = 'DE_EU' THEN 1 ELSE 0 END), 0) AS de_eu_leads,
        COALESCE(SUM(CASE WHEN audit_live_verified = 1 THEN 1 ELSE 0 END), 0) AS live_verified_leads
      FROM gtm_leads`
    )
      .first<Record<string, unknown>>()
      .catch(() => null),
    env.DB_EU.prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'QUEUED' THEN 1 ELSE 0 END), 0) AS queued_count,
        COALESCE(SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END), 0) AS sent_count,
        COALESCE(SUM(CASE WHEN status = 'SENT' AND sent_at >= ? THEN 1 ELSE 0 END), 0) AS sent_today_bjt
      FROM gtm_send_queue`
    )
      .bind(new Date(Date.parse(`${clock.bjtDate}T00:00:00.000Z`) - BJT_OFFSET_MS).toISOString())
      .first<Record<string, unknown>>()
      .catch(() => null),
    env.DB_EU.prepare(
      `SELECT system_paused, pause_reason, weight_ebike, weight_balcony_storage, weight_portable_power
       FROM gtm_autonomy_state WHERE singleton_id = 1`
    )
      .first<Record<string, unknown>>()
      .catch(() => null),
    env.DB_EU.prepare(
      `SELECT l.domain, l.sub_vertical, l.entity_region, l.outreach_status,
              COUNT(e.event_id) AS intent_event_count
       FROM gtm_leads l
       LEFT JOIN gtm_intent_events e ON e.domain = l.domain
       WHERE l.outreach_status IN ('WARM_VISITED', 'SAMPLE_DOWNLOADED')
       GROUP BY l.domain
       ORDER BY intent_event_count DESC, l.updated_at DESC
       LIMIT 8`
    )
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    env.DB_EU.prepare(
      `SELECT
        l.sub_vertical,
        COALESCE(SUM(CASE WHEN l.outreach_status IN ('SENT','WARM_VISITED','SAMPLE_DOWNLOADED','PAID_79','PAID_ANNUAL') THEN 1 ELSE 0 END), 0) AS sent_leads,
        COALESCE(SUM(CASE WHEN l.outreach_status IN ('PAID_79','PAID_ANNUAL') THEN 1 ELSE 0 END), 0) AS paid_leads,
        COALESCE((SELECT COUNT(*) FROM gtm_intent_events e JOIN gtm_leads l2 ON l2.domain = e.domain WHERE l2.sub_vertical = l.sub_vertical AND e.event_type = 'HUMAN_DWELL_20S'), 0) AS dwell,
        COALESCE((SELECT COUNT(*) FROM gtm_intent_events e JOIN gtm_leads l2 ON l2.domain = e.domain WHERE l2.sub_vertical = l.sub_vertical AND e.event_type = 'SAMPLE_CMYK_DOWNLOAD'), 0) AS sample,
        COALESCE((SELECT COUNT(*) FROM gtm_intent_events e JOIN gtm_leads l2 ON l2.domain = e.domain WHERE l2.sub_vertical = l.sub_vertical AND e.event_type = 'CHECKOUT_79_CLICK'), 0) AS checkout79
      FROM gtm_leads l
      GROUP BY l.sub_vertical`
    )
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    env.DB_EU.prepare(
      `SELECT subreddit_or_site, intent_category, intent_score, title, url
       FROM gtm_community_radar
       WHERE surfaced_in_digest = 0
       ORDER BY intent_score DESC, discovered_at DESC
       LIMIT 3`
    )
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    env.DB_EU.prepare(
      `SELECT decision_id, cadence, action_status, coo_rationale, created_at
       FROM gtm_coo_decisions
       ORDER BY created_at DESC
       LIMIT 1`
    )
      .first<Record<string, unknown>>()
      .catch(() => null),
  ]);

  const warmLeads = (warmRes.results ?? []).filter(
    (r) => !checkGtmNegativeIcp(String(r.domain ?? "")).outOfScope
  );
  const sixLineText = netFunnel?.six_line_report?.text ?? "";

  if (slot === "coo-daily" || slot === "coo-sunday") {
    const sent7d = Number(netFunnel?.totals?.outreach_sent ?? 0);
    const humanViews7d = Number(netFunnel?.totals?.sr_audit_viewed ?? 0);
    const netRev7d = Number(netFunnel?.totals?.creem_paid_usd ?? 0);
    const cooDecisionCreated = String(latestCoo?.created_at ?? "");
    const hasTodayDecision = cooDecisionCreated
      ? getBeijingClock(Date.parse(cooDecisionCreated)).bjtDate === clock.bjtDate
      : false;

    const receipt = formatCooTelegramFyiReceipt({
      decisionId: hasTodayDecision
        ? String(latestCoo?.decision_id ?? `edge_coo_${clock.bjtDate}`)
        : `edge_coo_${clock.bjtDate}`,
      cadence: slot === "coo-sunday" ? "SUNDAY_AUTO" : "DAILY_AUTO",
      actionStatus:
        hasTodayDecision && typeof latestCoo?.action_status === "string"
          ? (latestCoo.action_status as
              | "AUTO_COMMITTED"
              | "HOLD_SAMPLE_OR_COOLDOWN"
              | "HOLD_FOUNDER_LOCKED"
              | "AUTO_REVERTED_REGRESSION")
          : "HOLD_SAMPLE_OR_COOLDOWN",
      netRevenue7dUsd: netRev7d,
      warmLeadsCount: warmLeads.length,
      cooRationale: hasTodayDecision
        ? String(latestCoo?.coo_rationale ?? "已完成今日 COO 巡检，维持稳态参数。")
        : `Edge 准点兜底巡检(7日外发${sent7d}封/真人审阅${humanViews7d}次)，GitHub COO 延迟时自动补发，保持现行参数。`,
    });

    return {
      text: sixLineText ? `${receipt.text}\n\n${sixLineText}` : receipt.text,
      replyMarkup: receipt.replyMarkup,
    };
  }

  if (slot === "morning-cro") {
    const paused = Number(autonomyRow?.system_paused ?? 0) === 1;
    const resendReady = Boolean(env.RESEND_API_KEY?.trim());
    const lines: string[] = [
      `[SiteReady GTM · 07:00 Morning CRO Digest · ${clock.bjtDate} UTC+8]`,
    ];
    if (sixLineText) {
      lines.push("", sixLineText, "");
    }
    lines.push(
      `Dispatch Readiness: ${paused ? "PAUSED_CIRCUIT_BREAKER" : resendReady ? "LIVE_RESEND_ACTIVE" : "DELEGATED_TO_CI"} (paused=${paused ? "YES" : "NO"} | today_sent=${Number(queueTotals?.sent_today_bjt ?? 0)})`,
      `DB_EU Leads: ${Number(leadTotals?.total_leads ?? 0)} (CN_HK=${Number(leadTotals?.cn_hk_leads ?? 0)} | DE_EU=${Number(leadTotals?.de_eu_leads ?? 0)} | live200=${Number(leadTotals?.live_verified_leads ?? 0)}) | Queue: QUEUED=${Number(queueTotals?.queued_count ?? 0)} | SENT=${Number(queueTotals?.sent_count ?? 0)}`,
      `Unpaid Warm / Sample-Downloaded Leads (${warmLeads.length}):`
    );
    if (warmLeads.length === 0) {
      lines.push("- None in current window.");
    } else {
      for (const lead of warmLeads.slice(0, 6)) {
        const domain = String(lead.domain ?? "");
        lines.push(
          `- ${domain} [${String(lead.sub_vertical ?? "EBIKE")}/${String(lead.entity_region ?? "CN_HK")}] status=${String(lead.outreach_status ?? "WARM_VISITED")} events=${Number(lead.intent_event_count ?? 0)} -> ${prodBaseUrl}/scorecard/eu-audit/${encodeURIComponent(domain)}`
        );
      }
    }
    const communityThreads = (communityRes.results ?? []).filter(
      (t) =>
        !checkGtmNegativeIcp(String(t.title ?? "")).outOfScope &&
        !checkGtmNegativeIcp(String(t.url ?? "")).outOfScope
    );
    if (communityThreads.length > 0) {
      lines.push("", `Top Community Intent Threads (${communityThreads.length}/3):`);
      for (const t of communityThreads.slice(0, 3)) {
        lines.push(
          `- [${String(t.intent_category ?? "GEO")} · ${Number(t.intent_score ?? 0)}] ${String(t.subreddit_or_site ?? "")}: ${String(t.title ?? "").slice(0, 80)} -> ${String(t.url ?? "")}`
        );
      }
    }
    lines.push("", "Source: Cloudflare Edge Guard (回复 /status 或 /digest 可随时即时拉取)");
    return { text: lines.join("\n") };
  }

  // evening-ic
  const byVertical = new Map<string, CohortEvalRow>();
  for (const vertical of ["EBIKE", "BALCONY_STORAGE", "PORTABLE_POWER"]) {
    byVertical.set(vertical, {
      sub_vertical: vertical,
      sent: 0,
      dwell: 0,
      sample: 0,
      checkout79: 0,
      paid: 0,
      flag: "[GREEN/LEARNING]",
    });
  }
  for (const row of cohortRes.results ?? []) {
    const v = String(row.sub_vertical ?? "");
    if (!byVertical.has(v)) continue;
    const sent = Number(row.sent_leads ?? 0);
    const dwell = Number(row.dwell ?? 0);
    const sample = Number(row.sample ?? 0);
    const checkout79 = Number(row.checkout79 ?? 0);
    const paid = Number(row.paid_leads ?? 0);
    let flag = "[GREEN/LEARNING]";
    if (sent >= stopLossSends && dwell === 0) {
      flag = "[RED-LIGHT: HOOK/DELIVERABILITY FAIL]";
    } else if (dwell >= stopLossViews && sample + checkout79 === 0 && paid === 0) {
      flag = "[RED-LIGHT: OFFER/TRUST FRICTION]";
    }
    byVertical.set(v, { sub_vertical: v, sent, dwell, sample, checkout79, paid, flag });
  }

  const lines: string[] = [
    `[SiteReady GTM · 22:00 Evening IC Stop-Loss Governance · ${clock.bjtDate} UTC+8]`,
    `Thresholds: sends>=${stopLossSends} (0 dwell) | views>=${stopLossViews} (0 sample/checkout)`,
    "",
  ];
  if (sixLineText) {
    lines.push(sixLineText, "");
  }
  for (const c of byVertical.values()) {
    const dwellPct = c.sent > 0 ? ((c.dwell / c.sent) * 100).toFixed(1) : "0.0";
    lines.push(
      `${c.sub_vertical}: ${c.flag}`,
      `  sent=${c.sent} | dwell=${c.dwell} (${dwellPct}%) | sample=${c.sample} | checkout79=${c.checkout79} | paid=${c.paid}`
    );
  }
  lines.push(
    "",
    `Today Sent (UTC+8): ${Number(queueTotals?.sent_today_bjt ?? 0)} | Queue: QUEUED=${Number(queueTotals?.queued_count ?? 0)} | SENT=${Number(queueTotals?.sent_count ?? 0)}`,
    `Weights: EBIKE=${Number(autonomyRow?.weight_ebike ?? 100)} | BALCONY_STORAGE=${Number(autonomyRow?.weight_balcony_storage ?? 100)} | PORTABLE_POWER=${Number(autonomyRow?.weight_portable_power ?? 100)}`,
    `Unpaid Warm Domains (${warmLeads.length}):`
  );
  if (warmLeads.length === 0) {
    lines.push("- None");
  } else {
    for (const lead of warmLeads.slice(0, 5)) {
      lines.push(
        `- ${String(lead.domain ?? "")} (${String(lead.outreach_status ?? "WARM_VISITED")}, ${String(lead.sub_vertical ?? "EBIKE")})`
      );
    }
  }
  return { text: lines.join("\n") };
}

export interface EdgeSlotExecutionResult {
  slot: ScheduledTelegramSlot;
  bjtDate: string;
  deliveryKey: string;
  action: "sent" | "skipped_already_sent" | "skipped_in_flight" | "failed";
  telegram?: ReliableTelegramSendResult;
  reason?: string;
}

export async function deliverEdgeScheduledSlot(
  env: DppCloudflareEnv,
  params: {
    slot: ScheduledTelegramSlot;
    source: string;
    force?: boolean;
    nowMs?: number;
    fetchFn?: typeof fetch;
  }
): Promise<EdgeSlotExecutionResult> {
  const clock = getBeijingClock(params.nowMs);
  const claim = await claimTelegramDeliverySlot(env, {
    bjtDate: clock.bjtDate,
    slot: params.slot,
    source: params.source,
    force: params.force,
    nowIso: clock.nowIso,
  });

  if (!claim.claimed) {
    return {
      slot: params.slot,
      bjtDate: clock.bjtDate,
      deliveryKey: claim.deliveryKey,
      action: claim.alreadySent ? "skipped_already_sent" : "skipped_in_flight",
      reason: claim.reason,
    };
  }

  try {
    const built = await buildEdgeDigestPayload(env, params.slot, clock);
    const tgRes = await sendReliableTelegramMessage({
      env,
      text: built.text,
      replyMarkup: built.replyMarkup,
      fetchFn: params.fetchFn,
    });

    await completeTelegramDeliverySlot(env, {
      bjtDate: clock.bjtDate,
      slot: params.slot,
      source: params.source,
      sent: tgRes.sent,
      messageId: tgRes.messageId,
      httpStatus: tgRes.status,
      errorDetail: tgRes.reason,
      nowIso: clock.nowIso,
    });

    return {
      slot: params.slot,
      bjtDate: clock.bjtDate,
      deliveryKey: claim.deliveryKey,
      action: tgRes.sent ? "sent" : "failed",
      telegram: tgRes,
      reason: tgRes.reason,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await completeTelegramDeliverySlot(env, {
      bjtDate: clock.bjtDate,
      slot: params.slot,
      source: params.source,
      sent: false,
      errorDetail: msg,
      nowIso: clock.nowIso,
    }).catch(() => undefined);

    return {
      slot: params.slot,
      bjtDate: clock.bjtDate,
      deliveryKey: claim.deliveryKey,
      action: "failed",
      reason: msg,
    };
  }
}

export async function runDueEdgeTelegramCatchup(
  env: DppCloudflareEnv,
  options: {
    source?: string;
    nowMs?: number;
    fetchFn?: typeof fetch;
  } = {}
): Promise<{
  clock: BeijingClock;
  dueSlots: ScheduledTelegramSlot[];
  results: EdgeSlotExecutionResult[];
}> {
  const clock = getBeijingClock(options.nowMs);
  const dueSlots = getDueScheduledTelegramSlots(clock);
  const results: EdgeSlotExecutionResult[] = [];

  for (const slot of dueSlots) {
    const key = buildDeliveryKey(clock.bjtDate, slot);
    if (isolateDeliveredKeys.has(key)) {
      results.push({
        slot,
        bjtDate: clock.bjtDate,
        deliveryKey: key,
        action: "skipped_already_sent",
        reason: "already_sent_isolate_cache",
      });
      continue;
    }
    const res = await deliverEdgeScheduledSlot(env, {
      slot,
      source: options.source ?? "edge_watchdog",
      force: false,
      nowMs: clock.nowMs,
      fetchFn: options.fetchFn,
    });
    results.push(res);
  }

  return { clock, dueSlots, results };
}

/**
 * Ultra-low-overhead Edge Watchdog invoked from non-DPP `middleware.ts` via `event.waitUntil`.
 * - Strictly skips `/01/*`, `/p/*`, `/_next/*`, `/api/internal/*`, `/api/webhooks/*`, and Vitest runs.
 * - Throttled in-isolate to at most once every 3 minutes -> 0 KV / 0 D1 reads for >99% of traffic.
 * - When all due Beijing-day slots are already in KV -> 0 D1 reads.
 */
export function maybeScheduleEdgeTelegramWatchdog(params: {
  pathname: string;
  waitUntil?: ((promise: Promise<unknown>) => void) | null;
  nowMs?: number;
}): boolean {
  if (typeof params.waitUntil !== "function") return false;
  if (typeof process !== "undefined" && process.env?.VITEST) return false;

  const p = params.pathname;
  if (
    p === "/01" ||
    p.startsWith("/01/") ||
    p === "/p" ||
    p.startsWith("/p/") ||
    p.startsWith("/_next/") ||
    p.startsWith("/api/internal/") ||
    p.startsWith("/api/webhooks/")
  ) {
    return false;
  }

  const nowMs = params.nowMs ?? Date.now();
  if (nowMs - isolateLastWatchdogCheckMs < EDGE_WATCHDOG_MIN_INTERVAL_MS) {
    return false;
  }

  const clock = getBeijingClock(nowMs);
  const dueSlots = getDueScheduledTelegramSlots(clock);
  if (dueSlots.length === 0) {
    isolateLastWatchdogCheckMs = nowMs;
    return false;
  }

  const hasUnsentInIsolate = dueSlots.some(
    (slot) => !isolateDeliveredKeys.has(buildDeliveryKey(clock.bjtDate, slot))
  );
  if (!hasUnsentInIsolate) {
    isolateLastWatchdogCheckMs = nowMs;
    return false;
  }

  isolateLastWatchdogCheckMs = nowMs;
  params.waitUntil(
    (async () => {
      try {
        const env = await resolveDppEnv();
        if (!env.TELEGRAM_BOT_TOKEN?.trim()) return;
        if (!env.TELEGRAM_CRO_CHAT_ID?.trim() && !env.TELEGRAM_CHAT_ID?.trim()) return;
        await runDueEdgeTelegramCatchup(env, {
          source: "edge_middleware_watchdog",
          nowMs,
        });
      } catch {
        // Strictly non-blocking in request lifecycle
      }
    })()
  );
  return true;
}
