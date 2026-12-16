import {
  type DppCloudflareEnv,
  resolveDppEnv,
  timingSafeStringEqual,
} from "@/lib/dpp/runtime";
import {
  type ScheduledTelegramSlot,
  claimTelegramDeliverySlot,
  completeTelegramDeliverySlot,
  deliverEdgeScheduledSlot,
  getBeijingClock,
  getDueScheduledTelegramSlots,
  listTelegramDeliveriesForDate,
  runDueEdgeTelegramCatchup,
  sendReliableTelegramMessage,
} from "@/lib/gtm/telegram-delivery-ledger";
import type { TelegramInlineKeyboardMarkup } from "@/lib/gtm/telegram-fyi-receipt";

export const dynamic = "force-dynamic";

const VALID_SCHEDULED_SLOTS = new Set<string>([
  "morning-cro",
  "evening-ic",
  "coo-daily",
  "coo-sunday",
]);

function jsonNoCookie(body: unknown, status: number): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return new Response(JSON.stringify(body), { status, headers });
}

function authorizeBearer(req: Request, env: DppCloudflareEnv): Response | null {
  const configuredToken = env.GTM_ADMIN_TOKEN?.trim() || "";
  if (!configuredToken) {
    return jsonNoCookie(
      { ok: false, error: "GTM_ADMIN_TOKEN is not configured." },
      503
    );
  }
  const authHeader = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const provided = match?.[1]?.trim() || "";
  if (!provided || !timingSafeStringEqual(provided, configuredToken)) {
    return jsonNoCookie({ ok: false, error: "Unauthorized." }, 401);
  }
  return null;
}

export async function handleTelegramDigestGet(
  req: Request,
  options: { env?: DppCloudflareEnv; nowMs?: number } = {}
): Promise<Response> {
  const env = options.env ?? (await resolveDppEnv());
  const authErr = authorizeBearer(req, env);
  if (authErr) return authErr;

  const clock = getBeijingClock(options.nowMs);
  const url = new URL(req.url);
  const queryDate = (url.searchParams.get("bjt_date") || clock.bjtDate).trim();
  const deliveries = await listTelegramDeliveriesForDate(env.DB_EU, queryDate);
  const dueSlots = getDueScheduledTelegramSlots(clock);
  const sentSlots = new Set(
    deliveries.filter((d) => d.status === "SENT").map((d) => d.slot)
  );
  const missingDueSlots =
    queryDate === clock.bjtDate
      ? dueSlots.filter((s) => !sentSlots.has(s))
      : [];

  return jsonNoCookie(
    {
      ok: true,
      clock,
      bjt_date: queryDate,
      due_slots: dueSlots,
      missing_due_slots: missingDueSlots,
      telegram_configured: Boolean(
        env.TELEGRAM_BOT_TOKEN?.trim() &&
          (env.TELEGRAM_CRO_CHAT_ID?.trim() || env.TELEGRAM_CHAT_ID?.trim())
      ),
      deliveries,
    },
    200
  );
}

export async function handleTelegramDigestPost(
  req: Request,
  options: { env?: DppCloudflareEnv; nowMs?: number; fetchFn?: typeof fetch } = {}
): Promise<Response> {
  const env = options.env ?? (await resolveDppEnv());
  const authErr = authorizeBearer(req, env);
  if (authErr) return authErr;

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonNoCookie({ ok: false, error: "JSON object body required." }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonNoCookie({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const clock = getBeijingClock(options.nowMs);
  const action = String(body.action ?? "catchup_due_slots").trim();

  if (action === "catchup_due_slots") {
    const source = String(body.source ?? "internal_catchup").trim().slice(0, 64);
    const out = await runDueEdgeTelegramCatchup(env, {
      source,
      nowMs: clock.nowMs,
      fetchFn: options.fetchFn,
    });
    return jsonNoCookie({ ok: true, action, ...out }, 200);
  }

  if (action === "send_slot") {
    const rawSlot = String(body.slot ?? "").trim().toLowerCase();
    if (!VALID_SCHEDULED_SLOTS.has(rawSlot)) {
      return jsonNoCookie(
        {
          ok: false,
          error: `Invalid slot "${rawSlot}". Expected morning-cro | evening-ic | coo-daily | coo-sunday.`,
        },
        400
      );
    }
    const result = await deliverEdgeScheduledSlot(env, {
      slot: rawSlot as ScheduledTelegramSlot,
      source: String(body.source ?? "internal_send_slot").trim().slice(0, 64),
      force: Boolean(body.force),
      nowMs: clock.nowMs,
      fetchFn: options.fetchFn,
    });
    const statusCode = result.action === "failed" ? 502 : 200;
    return jsonNoCookie({ ok: result.action !== "failed", action, result }, statusCode);
  }

  if (action === "claim_slot") {
    const slot = String(body.slot ?? "").trim().toLowerCase();
    if (!slot || slot.length > 64) {
      return jsonNoCookie({ ok: false, error: "Valid slot is required." }, 400);
    }
    const bjtDate = String(body.bjt_date ?? clock.bjtDate).trim();
    const source = String(body.source ?? "github_actions").trim().slice(0, 64);
    const claim = await claimTelegramDeliverySlot(env, {
      bjtDate,
      slot,
      source,
      force: Boolean(body.force),
      nowIso: clock.nowIso,
    });
    return jsonNoCookie({ ok: true, action, claim }, 200);
  }

  if (action === "complete_slot") {
    const slot = String(body.slot ?? "").trim().toLowerCase();
    if (!slot || slot.length > 64) {
      return jsonNoCookie({ ok: false, error: "Valid slot is required." }, 400);
    }
    const bjtDate = String(body.bjt_date ?? clock.bjtDate).trim();
    await completeTelegramDeliverySlot(env, {
      bjtDate,
      slot,
      source: String(body.source ?? "github_actions").trim().slice(0, 64),
      sent: Boolean(body.sent),
      messageId:
        body.message_id != null ? String(body.message_id).slice(0, 64) : null,
      httpStatus:
        typeof body.http_status === "number" ? body.http_status : null,
      errorDetail:
        body.error_detail != null ? String(body.error_detail).slice(0, 500) : null,
      nowIso: clock.nowIso,
    });
    return jsonNoCookie({ ok: true, action, bjt_date: bjtDate, slot }, 200);
  }

  if (action === "relay_message") {
    const slot = String(body.slot ?? "").trim().toLowerCase();
    const text = String(body.text ?? "").trim();
    if (!slot || !text) {
      return jsonNoCookie(
        { ok: false, error: "Both slot and text are required for relay_message." },
        400
      );
    }
    const bjtDate = String(body.bjt_date ?? clock.bjtDate).trim();
    const source = String(body.source ?? "edge_relay").trim().slice(0, 64);
    const skipClaim = Boolean(body.skip_claim);

    if (!skipClaim) {
      const claim = await claimTelegramDeliverySlot(env, {
        bjtDate,
        slot,
        source,
        force: Boolean(body.force),
        nowIso: clock.nowIso,
      });
      if (!claim.claimed) {
        return jsonNoCookie(
          {
            ok: true,
            action,
            sent: false,
            skipped: true,
            alreadySent: claim.alreadySent,
            inFlight: claim.inFlight,
            reason: claim.reason,
          },
          200
        );
      }
    }

    const replyMarkup =
      body.reply_markup && typeof body.reply_markup === "object"
        ? (body.reply_markup as TelegramInlineKeyboardMarkup)
        : null;

    const tgRes = await sendReliableTelegramMessage({
      env,
      text,
      replyMarkup,
      fetchFn: options.fetchFn,
    });

    await completeTelegramDeliverySlot(env, {
      bjtDate,
      slot,
      source,
      sent: tgRes.sent,
      messageId: tgRes.messageId,
      httpStatus: tgRes.status,
      errorDetail: tgRes.reason,
      nowIso: clock.nowIso,
    });

    return jsonNoCookie(
      {
        ok: tgRes.sent,
        action,
        sent: tgRes.sent,
        status: tgRes.status,
        messageId: tgRes.messageId ?? null,
        attempts: tgRes.attempts,
        reason: tgRes.reason,
      },
      tgRes.sent ? 200 : 502
    );
  }

  return jsonNoCookie(
    { ok: false, error: `Unsupported telegram-digest action "${action}".` },
    400
  );
}
