import {
  type DppCloudflareEnv,
  resolveDppEnv,
  timingSafeStringEqual,
} from "@/lib/dpp/runtime";
import {
  type GtmAutonomyStatusSummary,
  getAutonomyStatusSummary,
  getOrInitAutonomyState,
  sendAutonomyTelegramMessage,
  setAutonomyPauseState,
} from "@/lib/gtm/autonomy-controller";
import {
  COO_HOOK_KEYS,
  type CooHookKey,
  applyFounderManualHookLock,
  clearFounderManualLock,
  getGtmOpsConfigSnapshot,
  undoCooConfigMutation,
} from "@/lib/gtm/ops-mutation-bounds";

import {
  type ScheduledTelegramSlot,
  deliverEdgeScheduledSlot,
  getBeijingClock,
} from "@/lib/gtm/telegram-delivery-ledger";

function jsonNoCookie(body: unknown, status: number): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return new Response(JSON.stringify(body), { status, headers });
}

interface TelegramUpdatePayload {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    chat?: {
      id?: number | string;
      type?: string;
    };
  };
  edited_message?: {
    message_id?: number;
    text?: string;
    chat?: {
      id?: number | string;
      type?: string;
    };
  };
  callback_query?: {
    id?: string;
    from?: {
      id?: number | string;
    };
    message?: {
      message_id?: number;
      chat?: {
        id?: number | string;
        type?: string;
      };
    };
    data?: string;
  };
}

function formatTelegramStatusCard(
  heading: string,
  summary: GtmAutonomyStatusSummary,
  cooLine?: string | null
): string {
  const pausedLine =
    summary.state.system_paused === 1
      ? `State: PAUSED (${summary.state.pause_reason ?? "manual pause"})`
      : "State: ACTIVE (dispatching)";

  const lines = [
    heading,
    pausedLine,
    `Warm-up Quota: ${summary.warmup.dailyQuota}/day (Day ${summary.warmup.dayNumber}, cap ${summary.warmup.maxDailyCap})`,
    `Weights: EBIKE=${summary.state.weight_ebike} | BALCONY_STORAGE=${summary.state.weight_balcony_storage} | PORTABLE_POWER=${summary.state.weight_portable_power}`,
    `Rolling-50: ${summary.state.bounced_rolling_50}/${summary.state.sent_rolling_50} bounced (${summary.bounceRatePct.toFixed(1)}%, breaker ${summary.bounceBreakerPct}%) | Complaints: ${summary.state.complaints_total}`,
    `Queue: QUEUED=${summary.queueCounts.QUEUED} | SENT=${summary.queueCounts.SENT} | FAILED_BOUNCE=${summary.queueCounts.FAILED_BOUNCE} | SKIPPED_PAID=${summary.queueCounts.SKIPPED_ALREADY_PAID} | SKIPPED_UNSUB=${summary.queueCounts.SKIPPED_UNSUB}`,
    `Suppressions: ${summary.suppressionsCount}`,
  ];
  if (cooLine) {
    lines.push(cooLine);
  }
  return lines.join("\n");
}

export type TelegramOpsCommandName =
  | "pause"
  | "resume"
  | "status"
  | "digest"
  | "undo"
  | "lock"
  | "unlock";

export function parseTelegramOpsCommand(rawText: string): {
  command: TelegramOpsCommandName | null;
  args: string;
} {
  const trimmed = rawText.trim();
  const match = /^\/([a-z_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i.exec(
    trimmed
  );
  if (!match || !match[1]) {
    return { command: null, args: "" };
  }
  const cmd = match[1].toLowerCase();
  const args = (match[2] ?? "").trim();
  if (
    cmd === "pause" ||
    cmd === "resume" ||
    cmd === "status" ||
    cmd === "digest" ||
    cmd === "undo" ||
    cmd === "lock" ||
    cmd === "unlock"
  ) {
    return { command: cmd, args };
  }
  return { command: null, args };
}

async function answerTelegramCallbackQuerySafe(params: {
  env: DppCloudflareEnv;
  callbackQueryId?: string;
  text: string;
  fetchFn?: typeof fetch;
}): Promise<void> {
  const botToken = params.env.TELEGRAM_BOT_TOKEN?.trim();
  const cbId = params.callbackQueryId?.trim();
  if (!botToken || !cbId) return;

  const httpFetch = params.fetchFn ?? globalThis.fetch;
  try {
    await httpFetch(
      `https://api.telegram.org/bot${encodeURIComponent(botToken)}/answerCallbackQuery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callback_query_id: cbId,
          text: params.text.slice(0, 190),
          show_alert: false,
        }),
        signal: AbortSignal.timeout(4_000),
      }
    );
  } catch {
    // Non-fatal UI toast acknowledgement
  }
}

async function syncAutonomyVerticalWeightsIfRestored(
  env: DppCloudflareEnv,
  restoredKeys: readonly string[],
  weights: { EBIKE: number; BALCONY_STORAGE: number; PORTABLE_POWER: number },
  nowIso: string
): Promise<void> {
  if (!restoredKeys.includes("vertical_quota_weights")) return;
  try {
    await getOrInitAutonomyState(env.DB_EU, env, nowIso);
    await env.DB_EU.prepare(
      `UPDATE gtm_autonomy_state
       SET weight_ebike = ?, weight_balcony_storage = ?, weight_portable_power = ?, updated_at = ?
       WHERE singleton_id = 1`
    )
      .bind(weights.EBIKE, weights.BALCONY_STORAGE, weights.PORTABLE_POWER, nowIso)
      .run();
  } catch {
    // Non-fatal if gtm_autonomy_state is absent
  }
}

export interface HandleTelegramOpsOptions {
  env?: Partial<DppCloudflareEnv>;
  fetchFn?: typeof fetch;
  nowIso?: string;
}

export async function handleTelegramOpsPost(
  req: Request,
  options: HandleTelegramOpsOptions = {}
): Promise<Response> {
  const env = await resolveDppEnv(options.env);
  const configuredSecret = env.TELEGRAM_WEBHOOK_SECRET?.trim() || "";
  if (!configuredSecret) {
    return jsonNoCookie(
      { ok: false, error: "TELEGRAM_WEBHOOK_SECRET is not configured." },
      503
    );
  }

  const providedSecret =
    req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!timingSafeStringEqual(providedSecret, configuredSecret)) {
    return jsonNoCookie(
      { ok: false, error: "Invalid X-Telegram-Bot-Api-Secret-Token." },
      401
    );
  }

  const authorizedChatId =
    env.TELEGRAM_CRO_CHAT_ID?.trim() || env.TELEGRAM_CHAT_ID?.trim() || "";
  if (!authorizedChatId) {
    return jsonNoCookie(
      {
        ok: false,
        error: "TELEGRAM_CRO_CHAT_ID or TELEGRAM_CHAT_ID is not configured.",
      },
      503
    );
  }

  let payload: TelegramUpdatePayload;
  try {
    payload = (await req.json()) as TelegramUpdatePayload;
  } catch {
    return jsonNoCookie({ ok: false, error: "Malformed JSON body." }, 400);
  }

  const nowIso = options.nowIso ?? new Date().toISOString();

  // 1. Handle Inline Button Callback (`coo_undo:<decision_id>`)
  if (payload.callback_query) {
    const cb = payload.callback_query;
    const rawCbChatId = cb.message?.chat?.id ?? cb.from?.id;
    const cbChatId =
      rawCbChatId !== undefined && rawCbChatId !== null
        ? String(rawCbChatId).trim()
        : "";

    if (!cbChatId || !timingSafeStringEqual(cbChatId, authorizedChatId)) {
      return jsonNoCookie(
        { ok: false, error: "Unauthorized Telegram chat ID." },
        403
      );
    }

    const cbData = (cb.data ?? "").trim();
    if (cbData.startsWith("coo_undo:")) {
      const targetDecisionId = cbData.slice("coo_undo:".length).trim() || null;
      let undoRes = await undoCooConfigMutation(env.DB_EU, {
        decisionId: targetDecisionId,
        nowIso,
        actor: "founder_telegram_callback_undo",
        kv: env.KV_LICENSES,
      });
      if (!undoRes.restored && targetDecisionId) {
        undoRes = await undoCooConfigMutation(env.DB_EU, {
          nowIso,
          actor: "founder_telegram_callback_undo",
          kv: env.KV_LICENSES,
        });
      }

      await syncAutonomyVerticalWeightsIfRestored(
        env,
        undoRes.restoredKeys,
        undoRes.config.vertical_quota_weights,
        nowIso
      );

      const toastText = undoRes.restored
        ? `已撤销变更 (${undoRes.restoredKeys.join(", ")})`
        : "当前无可回滚的历史参数";
      await answerTelegramCallbackQuerySafe({
        env,
        callbackQueryId: cb.id,
        text: toastText,
        fetchFn: options.fetchFn,
      });

      const replyText = undoRes.restored
        ? [
            `[SiteReady COO] ↩️ 已撤销变更 ${targetDecisionId ?? "(latest)"}`,
            `恢复字段: ${undoRes.restoredKeys.join(", ")}`,
            `当前Hooks: CNY=${undoRes.config.active_hook_weights.cny_print} | BFSG=${undoRes.config.active_hook_weights.bfsg_risk} | ECO=${undoRes.config.active_hook_weights.ecoback_de}`,
            `当前CTA: ${undoRes.config.cta_79_microcopy_id} | Nudge: ${undoRes.config.warm_nudge_delay_mins}m`,
          ].join("\n")
        : `[SiteReady COO] 当前没有待回滚的 previous_value_json (${targetDecisionId ?? "none"})。`;

      const reply = await sendAutonomyTelegramMessage({
        env,
        chatIdOverride: authorizedChatId,
        text: replyText,
        fetchFn: options.fetchFn,
      });

      return jsonNoCookie(
        {
          ok: true,
          command: "undo",
          source: "callback_query",
          decisionId: targetDecisionId,
          restored: undoRes.restored,
          restoredKeys: undoRes.restoredKeys,
          restoredDiff: undoRes.restoredDiff,
          config: undoRes.config,
          replySent: reply.sent,
          replyText,
        },
        200
      );
    }

    return jsonNoCookie(
      { ok: true, ignored: true, reason: "unsupported_callback_query" },
      200
    );
  }

  // 2. Handle Text Slash Commands (`/pause`, `/resume`, `/status`, `/undo`, `/lock`, `/unlock`)
  const message = payload.message ?? payload.edited_message;
  if (!message) {
    return jsonNoCookie(
      { ok: true, ignored: true, reason: "no_message_in_update" },
      200
    );
  }

  const incomingChatId =
    message.chat?.id !== undefined && message.chat?.id !== null
      ? String(message.chat.id).trim()
      : "";

  if (
    !incomingChatId ||
    !timingSafeStringEqual(incomingChatId, authorizedChatId)
  ) {
    return jsonNoCookie(
      { ok: false, error: "Unauthorized Telegram chat ID." },
      403
    );
  }

  const parsed = parseTelegramOpsCommand(message.text ?? "");

  if (parsed.command === "pause") {
    const pauseReason =
      parsed.args || "Paused by founder via Telegram /pause";
    await setAutonomyPauseState(env.DB_EU, {
      paused: true,
      reason: pauseReason,
      env,
      nowIso,
    });
    const summary = await getAutonomyStatusSummary(env.DB_EU, env, nowIso);
    const replyText = formatTelegramStatusCard(
      "[SiteReady GTM Ops] OUTREACH PAUSED",
      summary
    );
    const reply = await sendAutonomyTelegramMessage({
      env,
      chatIdOverride: authorizedChatId,
      text: replyText,
      fetchFn: options.fetchFn,
    });

    return jsonNoCookie(
      {
        ok: true,
        command: "pause",
        systemPaused: summary.state.system_paused === 1,
        pauseReason: summary.state.pause_reason,
        replySent: reply.sent,
        replyText,
        summary,
      },
      200
    );
  }

  if (parsed.command === "resume") {
    await setAutonomyPauseState(env.DB_EU, {
      paused: false,
      reason: null,
      env,
      nowIso,
    });
    const summary = await getAutonomyStatusSummary(env.DB_EU, env, nowIso);
    const replyText = formatTelegramStatusCard(
      "[SiteReady GTM Ops] OUTREACH RESUMED",
      summary
    );
    const reply = await sendAutonomyTelegramMessage({
      env,
      chatIdOverride: authorizedChatId,
      text: replyText,
      fetchFn: options.fetchFn,
    });

    return jsonNoCookie(
      {
        ok: true,
        command: "resume",
        systemPaused: summary.state.system_paused === 1,
        dailyQuota: summary.warmup.dailyQuota,
        weights: {
          EBIKE: summary.state.weight_ebike,
          BALCONY_STORAGE: summary.state.weight_balcony_storage,
          PORTABLE_POWER: summary.state.weight_portable_power,
        },
        replySent: reply.sent,
        replyText,
        summary,
      },
      200
    );
  }

  if (parsed.command === "status") {
    const summary = await getAutonomyStatusSummary(env.DB_EU, env, nowIso);
    let cooLine: string | null = null;
    try {
      const cfg = await getGtmOpsConfigSnapshot(env.DB_EU, nowIso);
      const lockBadge = cfg.is_founder_locked
        ? `LOCKED until ${cfg.manual_lock_until?.slice(0, 10)}`
        : "AUTO";
      cooLine = `COO Config (${lockBadge}): Hooks CNY=${cfg.active_hook_weights.cny_print}/BFSG=${cfg.active_hook_weights.bfsg_risk}/ECO=${cfg.active_hook_weights.ecoback_de} | CTA=${cfg.cta_79_microcopy_id} | Nudge=${cfg.warm_nudge_delay_mins}m`;
    } catch {
      // Optional if gtm_ops_config is not migrated in an isolated test DB
    }

    const replyText = formatTelegramStatusCard(
      "[SiteReady GTM Ops] AUTONOMY STATUS",
      summary,
      cooLine
    );
    const reply = await sendAutonomyTelegramMessage({
      env,
      chatIdOverride: authorizedChatId,
      text: replyText,
      fetchFn: options.fetchFn,
    });

    return jsonNoCookie(
      {
        ok: true,
        command: "status",
        systemPaused: summary.state.system_paused === 1,
        pauseReason: summary.state.pause_reason,
        dailyQuota: summary.warmup.dailyQuota,
        queueCounts: summary.queueCounts,
        suppressionsCount: summary.suppressionsCount,
        replySent: reply.sent,
        replyText,
        summary,
      },
      200
    );
  }

  if (parsed.command === "undo") {
    const targetDecisionId = parsed.args.split(/\s+/)[0]?.trim() || null;
    let undoRes = await undoCooConfigMutation(env.DB_EU, {
      decisionId: targetDecisionId,
      nowIso,
      actor: "founder_telegram_undo",
      kv: env.KV_LICENSES,
    });
    if (!undoRes.restored && targetDecisionId) {
      undoRes = await undoCooConfigMutation(env.DB_EU, {
        nowIso,
        actor: "founder_telegram_undo",
        kv: env.KV_LICENSES,
      });
    }

    await syncAutonomyVerticalWeightsIfRestored(
      env,
      undoRes.restoredKeys,
      undoRes.config.vertical_quota_weights,
      nowIso
    );

    const replyText = undoRes.restored
      ? [
          `[SiteReady COO] ↩️ 已恢复上一版参数`,
          `恢复字段: ${undoRes.restoredKeys.join(", ")}`,
          `当前Hooks: CNY=${undoRes.config.active_hook_weights.cny_print} | BFSG=${undoRes.config.active_hook_weights.bfsg_risk} | ECO=${undoRes.config.active_hook_weights.ecoback_de}`,
          `当前CTA: ${undoRes.config.cta_79_microcopy_id} | Nudge: ${undoRes.config.warm_nudge_delay_mins}m`,
        ].join("\n")
      : "[SiteReady COO] 当前无可回滚的历史参数 (previous_value_json 为空)。";

    const reply = await sendAutonomyTelegramMessage({
      env,
      chatIdOverride: authorizedChatId,
      text: replyText,
      fetchFn: options.fetchFn,
    });

    return jsonNoCookie(
      {
        ok: true,
        command: "undo",
        source: "slash_command",
        decisionId: targetDecisionId,
        restored: undoRes.restored,
        restoredKeys: undoRes.restoredKeys,
        restoredDiff: undoRes.restoredDiff,
        config: undoRes.config,
        replySent: reply.sent,
        replyText,
      },
      200
    );
  }

  if (parsed.command === "lock") {
    const rawHook = parsed.args.split(/\s+/)[0]?.trim().toLowerCase() ?? "";
    if (!(COO_HOOK_KEYS as readonly string[]).includes(rawHook)) {
      const replyText =
        "[SiteReady COO] 用法错误: 请输入 /lock <cny_print|bfsg_risk|ecoback_de>";
      const reply = await sendAutonomyTelegramMessage({
        env,
        chatIdOverride: authorizedChatId,
        text: replyText,
        fetchFn: options.fetchFn,
      });
      return jsonNoCookie(
        {
          ok: false,
          command: "lock",
          error: "Invalid hook. Expected one of: cny_print, bfsg_risk, ecoback_de.",
          supportedHooks: COO_HOOK_KEYS,
          replySent: reply.sent,
          replyText,
        },
        400
      );
    }

    const lockRes = await applyFounderManualHookLock(env.DB_EU, {
      hook: rawHook as CooHookKey,
      lockDays: 7,
      nowIso,
      actor: "founder_telegram_lock",
      kv: env.KV_LICENSES,
    });

    const replyText = [
      `[SiteReady COO] 🔒 已锁定 Hook = ${lockRes.hook} (100%权重，7天内禁止AI自动覆盖)`,
      `锁定截止: ${lockRes.manualLockUntil}`,
      `解除锁定指令: /unlock`,
    ].join("\n");

    const reply = await sendAutonomyTelegramMessage({
      env,
      chatIdOverride: authorizedChatId,
      text: replyText,
      fetchFn: options.fetchFn,
    });

    return jsonNoCookie(
      {
        ok: true,
        command: "lock",
        locked: true,
        hook: lockRes.hook,
        manualLockUntil: lockRes.manualLockUntil,
        config: lockRes.config,
        replySent: reply.sent,
        replyText,
      },
      200
    );
  }

  if (parsed.command === "unlock") {
    const unlockRes = await clearFounderManualLock(env.DB_EU, {
      nowIso,
      actor: "founder_telegram_unlock",
      kv: env.KV_LICENSES,
    });

    const replyText = [
      "[SiteReady COO] 🔓 已解除手动锁定，恢复 AI 全自治调优",
      `当前Hooks: CNY=${unlockRes.config.active_hook_weights.cny_print} | BFSG=${unlockRes.config.active_hook_weights.bfsg_risk} | ECO=${unlockRes.config.active_hook_weights.ecoback_de}`,
    ].join("\n");

    const reply = await sendAutonomyTelegramMessage({
      env,
      chatIdOverride: authorizedChatId,
      text: replyText,
      fetchFn: options.fetchFn,
    });

    return jsonNoCookie(
      {
        ok: true,
        command: "unlock",
        unlocked: true,
        manualLockUntil: null,
        config: unlockRes.config,
        replySent: reply.sent,
        replyText,
      },
      200
    );
  }

  if (parsed.command === "digest") {
    const arg = parsed.args.trim().toLowerCase();
    const clock = getBeijingClock();
    const slot: ScheduledTelegramSlot =
      arg === "evening" || arg === "evening-ic" || arg === "ic"
        ? "evening-ic"
        : arg === "coo"
          ? clock.bjtDayOfWeek === 0
            ? "coo-sunday"
            : "coo-daily"
          : arg === "morning" || arg === "morning-cro" || arg === "cro"
            ? "morning-cro"
            : clock.bjtHour >= 21
              ? "evening-ic"
              : "morning-cro";

    const result = await deliverEdgeScheduledSlot(env, {
      slot,
      source: "founder_telegram_digest_cmd",
      force: true,
      fetchFn: options.fetchFn,
    });
    return jsonNoCookie(
      {
        ok: result.action === "sent",
        command: "digest",
        slot,
        result,
      },
      result.action === "sent" ? 200 : 502
    );
  }

  return jsonNoCookie(
    {
      ok: true,
      command: "unknown",
      supportedCommands: [
        "/pause [reason]",
        "/resume",
        "/status",
        "/digest [morning|evening|coo]",
        "/undo [decision_id]",
        "/lock <cny_print|bfsg_risk|ecoback_de>",
        "/unlock",
      ],
    },
    200
  );
}
