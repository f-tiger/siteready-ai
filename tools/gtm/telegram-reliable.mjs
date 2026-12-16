/**
 * SiteReady AI — Hardened Telegram Delivery Client for Node CLI & GitHub Actions
 * (`tools/gtm/telegram-reliable.mjs`)
 *
 * Guarantees reliable delivery without silent drops or duplicate spam:
 * 1. Safely clamps text <= 4000 chars so Telegram never returns HTTP 400 (`message is too long`).
 * 2. Retries transient failures (HTTP 429 respecting `retry_after`, 5xx, network/timeout) up to 3x.
 * 3. Strictly verifies `res.ok && body.ok !== false` and captures `message_id` + error `description`.
 * 4. Optional idempotent ledger coordination with `/api/internal/telegram-digest`:
 *    - Claims `(bjt_date, slot)` before direct send (skips if Edge or backup cron already delivered today).
 *    - Records `SENT` / `FAILED` completion back to `DB_EU` + `KV_LICENSES`.
 *    - Automatically relays through Cloudflare Edge `/api/internal/telegram-digest` if direct
 *      GitHub Runner -> `api.telegram.org` calls fail!
 */

const BJT_OFFSET_MS = 8 * 60 * 60 * 1_000;
const TELEGRAM_MAX_SAFE_CHARS = 4_000;
const PROBE_UA = "FleetAnalyticsProbe/1.0 SiteReadyAI-TelegramReliable/1.0";

export function getBeijingDateString(nowMs = Date.now()) {
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const bjt = new Date(safeMs + BJT_OFFSET_MS);
  const y = bjt.getUTCFullYear();
  const m = String(bjt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(bjt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function clampTelegramText(rawText, maxChars = TELEGRAM_MAX_SAFE_CHARS) {
  const normalized = String(rawText ?? "").trim();
  if (normalized.length <= maxChars) return normalized;
  const suffix = "\n…[truncated for Telegram 4096-char limit]";
  const budget = Math.max(64, maxChars - suffix.length);
  return `${normalized.slice(0, budget).trimEnd()}${suffix}`;
}

function waitMs(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callDigestApi({
  prodBaseUrl,
  gtmAdminToken,
  payload,
  fetchImpl,
}) {
  const base = String(prodBaseUrl ?? "").trim().replace(/\/+$/, "");
  const token = String(gtmAdminToken ?? "").trim();
  if (!base || !token || typeof fetchImpl !== "function") {
    return null;
  }
  try {
    const res = await fetchImpl(`${base}/api/internal/telegram-digest`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": PROBE_UA,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, json };
  } catch {
    return null;
  }
}

export async function sendReliableTelegram({
  text,
  botToken,
  chatId,
  replyMarkup = null,
  fetchFn,
  ledgerFetchFn,
  prodBaseUrl = "",
  gtmAdminToken = "",
  slot = "",
  bjtDate,
  source = "github_actions",
  force = false,
  enableLedger = false,
  maxAttempts = 3,
  baseDelayMs = 1_200,
  timeoutMs = 10_000,
}) {
  const token = String(botToken ?? "").trim();
  const chat = String(chatId ?? "").trim();
  const clampedText = clampTelegramText(text);
  const effectiveFetch = fetchFn ?? globalThis.fetch;
  const effectiveLedgerFetch = ledgerFetchFn ?? fetchFn ?? globalThis.fetch;
  const effectiveBjtDate = String(bjtDate ?? getBeijingDateString()).trim();
  const useLedger = Boolean(
    enableLedger &&
      slot &&
      String(prodBaseUrl ?? "").trim() &&
      String(gtmAdminToken ?? "").trim()
  );

  // Step 1: Optional idempotency claim against Cloudflare Edge ledger
  let claimedInLedger = false;
  if (useLedger) {
    const claimResp = await callDigestApi({
      prodBaseUrl,
      gtmAdminToken,
      fetchImpl: effectiveLedgerFetch,
      payload: {
        action: "claim_slot",
        bjt_date: effectiveBjtDate,
        slot,
        source,
        force: Boolean(force),
      },
    });
    const claim = claimResp?.ok ? claimResp.json?.claim : null;
    if (claim && !claim.claimed) {
      return {
        sent: false,
        skipped: true,
        alreadySent: Boolean(claim.alreadySent),
        inFlight: Boolean(claim.inFlight),
        messageId: claim.messageId ?? null,
        reason: claim.alreadySent
          ? "already_sent_today"
          : claim.reason || "claim_in_flight",
        attempts: 0,
      };
    }
    if (claim?.claimed) {
      claimedInLedger = true;
    }
  }

  // Step 2: Direct send to api.telegram.org with retries (if local secrets are set)
  let directResult = {
    sent: false,
    status: undefined,
    messageId: null,
    reason: !token || !chat ? "missing_telegram_credentials" : "fetch_unavailable",
    attempts: 0,
  };

  if (token && chat && typeof effectiveFetch === "function") {
    const endpoint = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
    const attemptsCap = Math.max(1, Math.min(5, Math.round(maxAttempts)));
    let lastStatus;
    let lastReason = "unknown_telegram_error";

    for (let attempt = 1; attempt <= attemptsCap; attempt += 1) {
      try {
        const bodyObj = {
          chat_id: chat,
          text: clampedText,
          disable_web_page_preview: true,
        };
        if (replyMarkup) {
          bodyObj.reply_markup = replyMarkup;
        }
        const res = await effectiveFetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyObj),
          signal: AbortSignal.timeout(timeoutMs),
        });
        lastStatus = res.status;
        const body = await res.json().catch(() => null);
        if (res.ok && body?.ok !== false) {
          directResult = {
            sent: true,
            status: res.status,
            messageId:
              body?.result?.message_id != null
                ? String(body.result.message_id)
                : null,
            attempts: attempt,
          };
          break;
        }
        const desc = body?.description ? `: ${body.description}` : "";
        lastReason = `telegram_http_${res.status}${desc}`;
        directResult = {
          sent: false,
          status: res.status,
          messageId: null,
          reason: lastReason,
          attempts: attempt,
        };
        const retryable = res.status === 429 || res.status >= 500;
        if (!retryable || attempt >= attemptsCap) break;
        const retryAfterSec = Number(body?.parameters?.retry_after ?? 0);
        const sleepMs =
          retryAfterSec > 0
            ? Math.min(5_000, retryAfterSec * 1_000)
            : Math.max(0, baseDelayMs) * attempt;
        await waitMs(sleepMs);
      } catch (err) {
        lastReason = err instanceof Error ? err.message : String(err);
        directResult = {
          sent: false,
          status: lastStatus,
          messageId: null,
          reason: lastReason,
          attempts: attempt,
        };
        if (attempt >= attemptsCap) break;
        await waitMs(Math.max(0, baseDelayMs) * attempt);
      }
    }
  }

  // Step 3: If direct send failed, fall back to Cloudflare Edge relay_message
  if (!directResult.sent && useLedger) {
    const relayResp = await callDigestApi({
      prodBaseUrl,
      gtmAdminToken,
      fetchImpl: effectiveLedgerFetch,
      payload: {
        action: "relay_message",
        bjt_date: effectiveBjtDate,
        slot,
        source: `${source}_edge_relay`,
        text: clampedText,
        reply_markup: replyMarkup ?? undefined,
        force: Boolean(force),
        skip_claim: claimedInLedger,
      },
    });
    if (relayResp?.json?.sent) {
      return {
        sent: true,
        via: "edge_relay",
        status: relayResp.json.status ?? 200,
        messageId: relayResp.json.messageId ?? null,
        attempts: directResult.attempts + Number(relayResp.json.attempts ?? 1),
      };
    }
    if (relayResp?.json?.alreadySent) {
      return {
        sent: false,
        skipped: true,
        alreadySent: true,
        reason: "already_sent_today",
        attempts: directResult.attempts,
      };
    }
  }

  // Step 4: Record final status in Cloudflare Edge ledger
  if (claimedInLedger) {
    await callDigestApi({
      prodBaseUrl,
      gtmAdminToken,
      fetchImpl: effectiveLedgerFetch,
      payload: {
        action: "complete_slot",
        bjt_date: effectiveBjtDate,
        slot,
        source,
        sent: directResult.sent,
        message_id: directResult.messageId,
        http_status: directResult.status ?? null,
        error_detail: directResult.sent ? null : directResult.reason ?? "delivery_failed",
      },
    });
  }

  return directResult;
}
