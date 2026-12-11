import type {
  CooActionStatus,
  CooAppliedDiffMap,
  CooCadence,
} from "./coo-autonomous-brain";

/**
 * Round-5 Track Z2 — Zero-Friction Chinese Telegram FYI Receipt Formatter & Dispatcher
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge & Node 20/22:
 * - Zero `node:*` imports, zero native C++ addons
 * - Strict `< 750` character invariant (`text.length < 750` AND `Array.from(text).length < 750`)
 * - Zero approval prompts ("please approve" / "请审批" / "请确认" / "waiting for approval" strictly banned)
 * - Single non-blocking inline Undo button (`coo_undo:<decision_id>`, `<= 64` UTF-8 bytes) ONLY on `AUTO_COMMITTED`
 */

export const COO_STATUS_BADGES: Readonly<Record<CooActionStatus, string>> = {
  AUTO_COMMITTED: "[自动调优已生效]",
  HOLD_SAMPLE_OR_COOLDOWN: "[样本积累中/维持原判]",
  HOLD_FOUNDER_LOCKED: "[创始人锁定中/维持原判]",
  AUTO_REVERTED_REGRESSION: "[劣化已自动回滚]",
} as const;

export type CooStatusBadge =
  | "[自动调优已生效]"
  | "[样本积累中/维持原判]"
  | "[创始人锁定中/维持原判]"
  | "[劣化已自动回滚]";

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export interface CooTelegramReceiptInput {
  decisionId?: string | null;
  decision_id?: string | null;
  cadence: CooCadence | "daily" | "sunday";
  actionStatus?: CooActionStatus;
  action_status?: CooActionStatus;
  netRevenue7dUsd?: number;
  net_revenue_7d_usd?: number;
  warmLeadsCount?: number;
  warm_leads_count?: number;
  unpaidWarmLeadsCount?: number;
  appliedDiff?: CooAppliedDiffMap | null;
  applied_diff?: CooAppliedDiffMap | null;
  cooRationale?: string;
  coo_rationale?: string;
  bottleneckStage?: string | null;
  bottleneck_stage?: string | null;
  nextOptionalPlanCmd?: string | null;
  next_optional_plan_cmd?: string | null;
}

export interface BuiltCooTelegramReceipt {
  text: string;
  charLength: number;
  codePointLength: number;
  statusBadge: CooStatusBadge;
  cadenceLabel: "Daily 22:05" | "Sunday 21:00";
  replyMarkup?: TelegramInlineKeyboardMarkup;
  reply_markup?: TelegramInlineKeyboardMarkup;
  undoCallbackData: string | null;
}

export interface SendCooTelegramFyiResult {
  sent: boolean;
  skipped: boolean;
  reason?: string;
  statusCode?: number;
  messageId?: number | null;
}

const FORBIDDEN_APPROVAL_PROMPT_REGEX =
  /please\s+approve|waiting\s+for\s+approval|awaiting\s+approval|reply\s+to\s+approve|请审批|请确认|待审批|等待审批|等待确认|请回复确认/gi;

const MAX_RECEIPT_CHARS = 740; // Strictly < 750 in both UTF-16 code units and Unicode code points
const MAX_TELEGRAM_CALLBACK_BYTES = 64;
const UNDO_PREFIX = "coo_undo:";
const DEFAULT_TELEGRAM_TIMEOUT_MS = 6_500;

function stripApprovalPrompts(raw: string): string {
  return raw.replace(FORBIDDEN_APPROVAL_PROMPT_REGEX, "").replace(/\s{2,}/g, " ").trim();
}

function sanitizeSingleLineRationale(raw: string, maxLen: number): string {
  const cleaned = stripApprovalPrompts(raw.replace(/[\r\n\t]+/g, " "));
  if (!cleaned) {
    return "已完成自治评估并执行边界校验。";
  }
  if (cleaned.length <= maxLen) {
    return cleaned;
  }
  return `${cleaned.slice(0, Math.max(12, maxLen - 1)).trimEnd()}…`;
}

function formatUsdCompact(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "0";
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

function formatSingleDiffEntry(
  key: string,
  entry: { from: unknown; to: unknown }
): string {
  if (
    key === "active_hook_weights" &&
    entry.from &&
    entry.to &&
    typeof entry.from === "object" &&
    typeof entry.to === "object"
  ) {
    const f = entry.from as Record<string, unknown>;
    const t = entry.to as Record<string, unknown>;
    return `hooks cny:${f.cny_print}->${t.cny_print},bfsg:${f.bfsg_risk}->${t.bfsg_risk},eco:${f.ecoback_de}->${t.ecoback_de}`;
  }

  if (
    key === "vertical_quota_weights" &&
    entry.from &&
    entry.to &&
    typeof entry.from === "object" &&
    typeof entry.to === "object"
  ) {
    const f = entry.from as Record<string, unknown>;
    const t = entry.to as Record<string, unknown>;
    return `verticals EB:${f.EBIKE}->${t.EBIKE},BS:${f.BALCONY_STORAGE}->${t.BALCONY_STORAGE},PP:${f.PORTABLE_POWER}->${t.PORTABLE_POWER}`;
  }

  if (key === "cta_79_microcopy_id") {
    return `cta ${String(entry.from)}->${String(entry.to)}`;
  }

  if (key === "warm_nudge_delay_mins") {
    return `nudge ${String(entry.from)}m->${String(entry.to)}m`;
  }

  if (key === "seasonal_phase_mode") {
    return `phase ${String(entry.from)}->${String(entry.to)}`;
  }

  return `${key} ${JSON.stringify(entry.from)}->${JSON.stringify(entry.to)}`;
}

function formatAppliedDiffCompact(
  actionStatus: CooActionStatus,
  appliedDiff?: CooAppliedDiffMap | null
): string {
  if (
    actionStatus === "HOLD_SAMPLE_OR_COOLDOWN" ||
    actionStatus === "HOLD_FOUNDER_LOCKED" ||
    !appliedDiff
  ) {
    return "无参数变更";
  }

  const keys = Object.keys(appliedDiff);
  if (keys.length === 0) {
    return actionStatus === "AUTO_REVERTED_REGRESSION"
      ? "已回滚至上一版本参数"
      : "无参数变更";
  }

  return keys
    .map((k) => {
      const pair = appliedDiff[k];
      return pair ? formatSingleDiffEntry(k, pair) : "";
    })
    .filter(Boolean)
    .join(" | ");
}

/**
 * Truncates a string cleanly on Unicode code-point boundaries so UTF-8 byte length <= maxBytes.
 */
function buildSafeUndoCallbackData(decisionId: string): string | null {
  const cleanedId = decisionId.replace(/[\r\n\t\s]+/g, "").trim();
  if (!cleanedId) return null;

  const encoder = new TextEncoder();
  const prefixBytes = encoder.encode(UNDO_PREFIX).byteLength;
  const maxIdBytes = MAX_TELEGRAM_CALLBACK_BYTES - prefixBytes;

  let acc = "";
  let usedBytes = 0;
  for (const ch of Array.from(cleanedId)) {
    const chBytes = encoder.encode(ch).byteLength;
    if (usedBytes + chBytes > maxIdBytes) {
      break;
    }
    acc += ch;
    usedBytes += chBytes;
  }

  return acc ? `${UNDO_PREFIX}${acc}` : null;
}

function sanitizeOptionalPlanSnippet(rawPlan?: string | null): string | null {
  if (!rawPlan || typeof rawPlan !== "string") return null;
  const cleaned = stripApprovalPrompts(rawPlan.trim());
  if (!cleaned.startsWith("/plan")) return null;

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return null;

  // Enforce strictly < 12 lines
  const boundedLines = lines.slice(0, 11);
  return boundedLines.join("\n");
}

/**
 * Formats a zero-click Chinese FYI Telegram receipt (`< 750` characters, zero approval prompts).
 */
export function formatCooTelegramFyiReceipt(
  input: CooTelegramReceiptInput
): BuiltCooTelegramReceipt {
  const actionStatus: CooActionStatus =
    input.actionStatus ?? input.action_status ?? "HOLD_SAMPLE_OR_COOLDOWN";
  const statusBadge = COO_STATUS_BADGES[actionStatus] as CooStatusBadge;

  const isSunday =
    input.cadence === "SUNDAY_AUTO" || input.cadence === "sunday";
  const cadenceLabel: "Daily 22:05" | "Sunday 21:00" = isSunday
    ? "Sunday 21:00"
    : "Daily 22:05";

  const netRev = formatUsdCompact(
    input.netRevenue7dUsd ?? input.net_revenue_7d_usd ?? 0
  );
  const warmLeads = Math.max(
    0,
    Math.round(
      input.warmLeadsCount ??
        input.warm_leads_count ??
        input.unpaidWarmLeadsCount ??
        0
    )
  );

  const diffSummary = formatAppliedDiffCompact(
    actionStatus,
    input.appliedDiff ?? input.applied_diff
  );

  const rawRationale = input.cooRationale ?? input.coo_rationale ?? "";
  const rawPlan = sanitizeOptionalPlanSnippet(
    input.nextOptionalPlanCmd ?? input.next_optional_plan_cmd
  );

  const headerLine = `${statusBadge} SiteReady AI COO (${cadenceLabel})`;
  const kpiLine = `📊 7d净收: $${netRev} | 高意向线索: ${warmLeads}`;
  let diffLine = `⚙️ 变更: ${diffSummary}`;
  if (diffLine.length > 230) {
    diffLine = `${diffLine.slice(0, 229)}…`;
  }

  let rationaleLine = `💡 依据: ${sanitizeSingleLineRationale(
    rawRationale,
    rawPlan ? 130 : 220
  )}`;

  const baseText = [headerLine, kpiLine, diffLine, rationaleLine].join("\n");

  let finalText = baseText;
  if (rawPlan) {
    const candidateWithPlan = `${baseText}\n📋 可选迭代:\n${rawPlan}`;
    if (
      candidateWithPlan.length <= MAX_RECEIPT_CHARS &&
      Array.from(candidateWithPlan).length <= MAX_RECEIPT_CHARS
    ) {
      finalText = candidateWithPlan;
    } else {
      // Try compacting rationale first so /plan snippet still fits cleanly inside < 750 chars
      const tighterRationale = `💡 依据: ${sanitizeSingleLineRationale(rawRationale, 80)}`;
      const tighterBase = [headerLine, kpiLine, diffLine, tighterRationale].join("\n");
      const remainingBudget = MAX_RECEIPT_CHARS - tighterBase.length - 12;
      if (remainingBudget >= 45) {
        const fittedPlanLines: string[] = [];
        let used = 0;
        for (const line of rawPlan.split("\n")) {
          if (
            fittedPlanLines.length >= 11 ||
            used + line.length + 1 > remainingBudget
          ) {
            break;
          }
          fittedPlanLines.push(line);
          used += line.length + 1;
        }
        if (fittedPlanLines.length > 0 && fittedPlanLines[0]?.startsWith("/plan")) {
          finalText = `${tighterBase}\n📋 可选迭代:\n${fittedPlanLines.join("\n")}`;
        }
      }
    }
  }

  // Final hard ceiling guard (< 750 chars in both UTF-16 & code points)
  if (finalText.length > MAX_RECEIPT_CHARS) {
    finalText = `${finalText.slice(0, MAX_RECEIPT_CHARS - 1).trimEnd()}…`;
  }

  const rawDecisionId = (input.decisionId ?? input.decision_id ?? "").trim();
  const undoCallbackData =
    actionStatus === "AUTO_COMMITTED" && rawDecisionId
      ? buildSafeUndoCallbackData(rawDecisionId)
      : null;

  const replyMarkup: TelegramInlineKeyboardMarkup | undefined = undoCallbackData
    ? {
        inline_keyboard: [
          [
            {
              text: "↩️ 撤销本次变更",
              callback_data: undoCallbackData,
            },
          ],
        ],
      }
    : undefined;

  return {
    text: finalText,
    charLength: finalText.length,
    codePointLength: Array.from(finalText).length,
    statusBadge,
    cadenceLabel,
    ...(replyMarkup ? { replyMarkup, reply_markup: replyMarkup } : {}),
    undoCallbackData,
  };
}

/**
 * Dispatches the FYI Telegram receipt via Telegram Bot API `sendMessage`.
 * Skips external HTTP calls when `dryRun === true` or credentials are absent.
 */
export async function sendCooTelegramFyiReceipt(params: {
  receipt: BuiltCooTelegramReceipt;
  botToken?: string;
  chatId?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  dryRun?: boolean;
}): Promise<SendCooTelegramFyiResult> {
  if (params.dryRun === true) {
    return {
      sent: false,
      skipped: true,
      reason: "dry_run",
    };
  }

  const botToken = (
    params.botToken ??
    params.env?.TELEGRAM_BOT_TOKEN ??
    ""
  ).trim();
  const chatId = (
    params.chatId ??
    params.env?.TELEGRAM_CRO_CHAT_ID ??
    params.env?.TELEGRAM_CHAT_ID ??
    ""
  ).trim();

  if (!botToken || !chatId) {
    return {
      sent: false,
      skipped: true,
      reason: "missing_telegram_credentials",
    };
  }

  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return {
      sent: false,
      skipped: true,
      reason: "fetch_unavailable",
    };
  }

  const markup = params.receipt.replyMarkup ?? params.receipt.reply_markup;
  const bodyPayload: Record<string, unknown> = {
    chat_id: chatId,
    text: params.receipt.text,
    disable_web_page_preview: true,
  };
  if (markup && markup.inline_keyboard.length > 0) {
    bodyPayload.reply_markup = markup;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TELEGRAM_TIMEOUT_MS);

  try {
    const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });

    let messageId: number | null = null;
    try {
      const json = (await response.json()) as {
        ok?: boolean;
        result?: { message_id?: number };
      };
      if (typeof json?.result?.message_id === "number") {
        messageId = json.result.message_id;
      }
    } catch {
      // Ignore non-JSON error bodies
    }

    return {
      sent: response.ok,
      skipped: false,
      statusCode: response.status,
      messageId,
      ...(response.ok ? {} : { reason: `telegram_http_${response.status}` }),
    };
  } catch (err) {
    return {
      sent: false,
      skipped: false,
      reason: err instanceof Error ? err.message : "telegram_network_error",
    };
  } finally {
    clearTimeout(timer);
  }
}
