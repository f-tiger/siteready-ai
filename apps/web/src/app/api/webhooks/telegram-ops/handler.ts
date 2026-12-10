import {
  type DppCloudflareEnv,
  resolveDppEnv,
  timingSafeStringEqual,
} from "@/lib/dpp/runtime";
import {
  type GtmAutonomyStatusSummary,
  getAutonomyStatusSummary,
  sendAutonomyTelegramMessage,
  setAutonomyPauseState,
} from "@/lib/gtm/autonomy-controller";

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
}

function formatTelegramStatusCard(
  heading: string,
  summary: GtmAutonomyStatusSummary
): string {
  const pausedLine =
    summary.state.system_paused === 1
      ? `State: PAUSED (${summary.state.pause_reason ?? "manual pause"})`
      : "State: ACTIVE (dispatching)";

  return [
    heading,
    pausedLine,
    `Warm-up Quota: ${summary.warmup.dailyQuota}/day (Day ${summary.warmup.dayNumber}, cap ${summary.warmup.maxDailyCap})`,
    `Weights: EBIKE=${summary.state.weight_ebike} | BALCONY_STORAGE=${summary.state.weight_balcony_storage} | PORTABLE_POWER=${summary.state.weight_portable_power}`,
    `Rolling-50: ${summary.state.bounced_rolling_50}/${summary.state.sent_rolling_50} bounced (${summary.bounceRatePct.toFixed(1)}%, breaker ${summary.bounceBreakerPct}%) | Complaints: ${summary.state.complaints_total}`,
    `Queue: QUEUED=${summary.queueCounts.QUEUED} | SENT=${summary.queueCounts.SENT} | FAILED_BOUNCE=${summary.queueCounts.FAILED_BOUNCE} | SKIPPED_PAID=${summary.queueCounts.SKIPPED_ALREADY_PAID} | SKIPPED_UNSUB=${summary.queueCounts.SKIPPED_UNSUB}`,
    `Suppressions: ${summary.suppressionsCount}`,
  ].join("\n");
}

export function parseTelegramOpsCommand(rawText: string): {
  command: "pause" | "resume" | "status" | null;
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
  if (cmd === "pause" || cmd === "resume" || cmd === "status") {
    return { command: cmd, args };
  }
  return { command: null, args };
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

  const nowIso = options.nowIso ?? new Date().toISOString();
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
    const replyText = formatTelegramStatusCard(
      "[SiteReady GTM Ops] AUTONOMY STATUS",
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

  return jsonNoCookie(
    {
      ok: true,
      command: "unknown",
      supportedCommands: ["/pause [reason]", "/resume", "/status"],
    },
    200
  );
}
