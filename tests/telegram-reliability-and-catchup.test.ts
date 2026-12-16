import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleTelegramDigestGet,
  handleTelegramDigestPost,
} from "../apps/web/src/app/api/internal/telegram-digest/handler";
import { handleTelegramOpsPost } from "../apps/web/src/app/api/webhooks/telegram-ops/handler";
import {
  clampTelegramMessageText,
  deliverEdgeScheduledSlot,
  getBeijingClock,
  getDueScheduledTelegramSlots,
  maybeScheduleEdgeTelegramWatchdog,
  resetEdgeTelegramWatchdogIsolateStateForTests,
  runDueEdgeTelegramCatchup,
  sendReliableTelegramMessage,
} from "../apps/web/src/lib/gtm/telegram-delivery-ledger";
import { installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const WORKSPACE_ROOT = path.resolve(__dirname, "..");

afterEach(() => {
  globalThis.__DPP_TEST_ENV__ = undefined;
  resetEdgeTelegramWatchdogIsolateStateForTests();
  vi.restoreAllMocks();
});

describe("SiteReady Telegram Reliability, Idempotent Ledger & Edge Catch-Up", () => {
  it("computes Beijing Time (UTC+8) scheduled slots accurately across morning, evening, and Sunday windows", () => {
    // 2026-12-16 06:59 UTC+8 = 2026-12-15T22:59:00Z (Wednesday) -> nothing due yet
    const beforeMorning = getBeijingClock(Date.parse("2026-12-15T22:59:00.000Z"));
    expect(beforeMorning.bjtDate).toBe("2026-12-16");
    expect(beforeMorning.bjtHour).toBe(6);
    expect(getDueScheduledTelegramSlots(beforeMorning)).toEqual([]);

    // 2026-12-16 07:01 UTC+8 = 2026-12-15T23:01:00Z -> morning-cro due
    const morning = getBeijingClock(Date.parse("2026-12-15T23:01:00.000Z"));
    expect(morning.bjtDate).toBe("2026-12-16");
    expect(morning.bjtHour).toBe(7);
    expect(getDueScheduledTelegramSlots(morning)).toEqual(["morning-cro"]);

    // 2026-12-16 22:02 UTC+8 = 2026-12-16T14:02:00Z -> morning-cro + evening-ic due
    const evening = getBeijingClock(Date.parse("2026-12-16T14:02:00.000Z"));
    expect(getDueScheduledTelegramSlots(evening)).toEqual([
      "morning-cro",
      "evening-ic",
    ]);

    // 2026-12-16 22:36 UTC+8 = 2026-12-16T14:36:00Z (Wednesday) -> includes coo-daily fallback
    const lateEvening = getBeijingClock(Date.parse("2026-12-16T14:36:00.000Z"));
    expect(getDueScheduledTelegramSlots(lateEvening)).toEqual([
      "morning-cro",
      "evening-ic",
      "coo-daily",
    ]);

    // 2026-12-20 21:36 UTC+8 = 2026-12-20T13:36:00Z (Sunday) -> morning-cro + coo-sunday
    const sunday = getBeijingClock(Date.parse("2026-12-20T13:36:00.000Z"));
    expect(sunday.bjtDayOfWeek).toBe(0);
    expect(getDueScheduledTelegramSlots(sunday)).toEqual([
      "morning-cro",
      "coo-sunday",
    ]);
  });

  it("clamps oversized messages <= 4000 chars and retries HTTP 429 & 502 cleanly before succeeding", async () => {
    const oversized = "A".repeat(4_800);
    const clamped = clampTelegramMessageText(oversized);
    expect(clamped.length).toBeLessThanOrEqual(4_000);
    expect(clamped).toContain("truncated for Telegram");

    let calls = 0;
    const mockFetch = vi.fn<typeof fetch>(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(
          JSON.stringify({ ok: false, description: "Too Many Requests", parameters: { retry_after: 0 } }),
          { status: 429 }
        );
      }
      if (calls === 2) {
        return new Response(
          JSON.stringify({ ok: false, description: "Bad Gateway" }),
          { status: 502 }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 998877 } }),
        { status: 200 }
      );
    });

    const res = await sendReliableTelegramMessage({
      botToken: "123456:TEST_TOKEN",
      chatId: "888888",
      text: oversized,
      fetchFn: mockFetch,
      maxAttempts: 3,
      baseDelayMs: 1,
    });

    expect(res.sent).toBe(true);
    expect(res.attempts).toBe(3);
    expect(res.messageId).toBe("998877");
    expect(mockFetch).toHaveBeenCalledTimes(3);
    const sentPayload = JSON.parse(String(mockFetch.mock.calls[2]?.[1]?.body));
    expect(sentPayload.text.length).toBeLessThanOrEqual(4_000);
  });

  it("enforces atomic exactly-once Edge delivery per (bjt_date, slot) across D1 + KV and retries after failure", async () => {
    const env = installSqlBackedDppTestEnv({
      GTM_ADMIN_TOKEN: "secret_admin_token",
      TELEGRAM_BOT_TOKEN: "123456:EDGE_TEST_BOT",
      TELEGRAM_CRO_CHAT_ID: "777666",
    });

    const morningMs = Date.parse("2026-12-16T00:05:00.000Z"); // 08:05 UTC+8
    let shouldFail = true;
    const tgFetch = vi.fn<typeof fetch>(async () => {
      if (shouldFail) {
        return new Response(JSON.stringify({ ok: false, description: "Upstream error" }), {
          status: 500,
        });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 424242 } }), {
        status: 200,
      });
    });

    // Attempt 1 fails -> ledger records FAILED so catch-up can retry automatically
    const first = await deliverEdgeScheduledSlot(env, {
      slot: "morning-cro",
      source: "edge_watchdog",
      nowMs: morningMs,
      fetchFn: tgFetch,
    });
    expect(first.action).toBe("failed");

    // Attempt 2 succeeds -> marks SENT in D1 + KV
    shouldFail = false;
    tgFetch.mockClear();
    const second = await runDueEdgeTelegramCatchup(env, {
      source: "edge_watchdog",
      nowMs: morningMs,
      fetchFn: tgFetch,
    });
    expect(second.results).toHaveLength(1);
    expect(second.results[0]?.action).toBe("sent");
    expect(second.results[0]?.telegram?.messageId).toBe("424242");
    expect(tgFetch).toHaveBeenCalledTimes(1);

    // Attempt 3 (even after isolate cache clear) sees KV/DB SENT -> 0 Telegram sends
    resetEdgeTelegramWatchdogIsolateStateForTests();
    tgFetch.mockClear();
    const third = await runDueEdgeTelegramCatchup(env, {
      source: "gh_backup_cron",
      nowMs: morningMs,
      fetchFn: tgFetch,
    });
    expect(third.results[0]?.action).toBe("skipped_already_sent");
    expect(tgFetch).toHaveBeenCalledTimes(0);

    // Force resend works explicitly when founder triggers manually
    const forced = await deliverEdgeScheduledSlot(env, {
      slot: "morning-cro",
      source: "manual_force",
      force: true,
      nowMs: morningMs,
      fetchFn: tgFetch,
    });
    expect(forced.action).toBe("sent");
    expect(tgFetch).toHaveBeenCalledTimes(1);
  });

  it("handles /api/internal/telegram-digest auth, catch-up, relay fallback, and /digest Telegram command", async () => {
    const env = installSqlBackedDppTestEnv({
      GTM_ADMIN_TOKEN: "adm_tg_tok_123",
      TELEGRAM_BOT_TOKEN: "123456:BOT_TOK",
      TELEGRAM_CRO_CHAT_ID: "555444",
      TELEGRAM_WEBHOOK_SECRET: "wh_sec_123",
    });

    // Unauthorized request rejected
    const unauth = await handleTelegramDigestGet(
      new Request("https://siteready.agiscorecard.com/api/internal/telegram-digest"),
      { env }
    );
    expect(unauth.status).toBe(401);

    const tgFetch = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true, result: { message_id: 551122 } }), {
        status: 200,
      })
    );

    const morningMs = Date.parse("2026-12-16T01:15:00.000Z"); // 09:15 UTC+8
    const catchupRes = await handleTelegramDigestPost(
      new Request("https://siteready.agiscorecard.com/api/internal/telegram-digest", {
        method: "POST",
        headers: {
          Authorization: "Bearer adm_tg_tok_123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "catchup_due_slots", source: "test_catchup" }),
      }),
      { env, nowMs: morningMs, fetchFn: tgFetch }
    );
    expect(catchupRes.status).toBe(200);
    const catchupJson = (await catchupRes.json()) as {
      ok: boolean;
      results: Array<{ slot: string; action: string }>;
    };
    expect(catchupJson.ok).toBe(true);
    expect(catchupJson.results[0]).toMatchObject({ slot: "morning-cro", action: "sent" });

    // Status GET confirms 0 missing_due_slots after catch-up
    const statusRes = await handleTelegramDigestGet(
      new Request("https://siteready.agiscorecard.com/api/internal/telegram-digest", {
        headers: { Authorization: "Bearer adm_tg_tok_123" },
      }),
      { env, nowMs: morningMs }
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      missing_due_slots: string[];
      deliveries: Array<{ slot: string; status: string; message_id: string }>;
    };
    expect(statusJson.missing_due_slots).toEqual([]);
    expect(statusJson.deliveries[0]).toMatchObject({
      slot: "morning-cro",
      status: "SENT",
      message_id: "551122",
    });

    // CLI helper falls back to Edge relay when direct api.telegram.org fails
    const { sendReliableTelegram } = (await import(
      pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/telegram-reliable.mjs")).href
    )) as {
      sendReliableTelegram: (opts: Record<string, unknown>) => Promise<{
        sent: boolean;
        via?: string;
        messageId?: string | null;
      }>;
    };

    const relayResult = await sendReliableTelegram({
      text: "Relay fallback test message",
      botToken: "123456:BOT_TOK",
      chatId: "555444",
      slot: "dispatch-20",
      bjtDate: "2026-12-16",
      prodBaseUrl: "https://siteready.agiscorecard.com",
      gtmAdminToken: "adm_tg_tok_123",
      enableLedger: true,
      maxAttempts: 1,
      baseDelayMs: 0,
      fetchFn: async () => {
        throw new Error("Simulated GitHub runner network timeout");
      },
      ledgerFetchFn: async (input: RequestInfo | URL, init?: RequestInit) =>
        handleTelegramDigestPost(new Request(String(input), init), {
          env,
          nowMs: morningMs,
          fetchFn: tgFetch,
        }),
    });
    expect(relayResult.sent).toBe(true);
    expect(relayResult.via).toBe("edge_relay");
    expect(relayResult.messageId).toBe("551122");

    // Founder /digest Telegram command returns 200 and sends digest immediately
    const cmdRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": "wh_sec_123",
        },
        body: JSON.stringify({
          message: { text: "/digest morning", chat: { id: 555444 } },
        }),
      }),
      { env, fetchFn: tgFetch }
    );
    expect(cmdRes.status).toBe(200);
    const cmdJson = (await cmdRes.json()) as { ok: boolean; command: string; slot: string };
    expect(cmdJson).toMatchObject({ ok: true, command: "digest", slot: "morning-cro" });
  });

  it("never triggers Edge Telegram watchdog on statutory /01/* or /p/* DPP routes and keeps workflows aligned to UTC+8", () => {
    const waitSpy = vi.fn();
    expect(
      maybeScheduleEdgeTelegramWatchdog({
        pathname: "/01/04260999990001/21/SN001",
        waitUntil: waitSpy,
        nowMs: Date.parse("2026-12-16T01:00:00.000Z"),
      })
    ).toBe(false);
    expect(
      maybeScheduleEdgeTelegramWatchdog({
        pathname: "/p/brand/sku",
        waitUntil: waitSpy,
        nowMs: Date.parse("2026-12-16T01:00:00.000Z"),
      })
    ).toBe(false);
    expect(waitSpy).not.toHaveBeenCalled();

    const govYaml = fs.readFileSync(
      path.join(WORKSPACE_ROOT, ".github/workflows/gtm-governance-cron.yml"),
      "utf8"
    );
    expect(govYaml).toContain('cron: "3 23 * * *"');
    expect(govYaml).toContain('cron: "19 0 * * *"');
    expect(govYaml).toContain('cron: "3 14 * * *"');
    expect(govYaml).toContain('cron: "31 14 * * *"');
    expect(govYaml).not.toContain('cron: "0 7 * * *"');
    expect(govYaml).not.toContain('cron: "0 22 * * *"');

    const cooYaml = fs.readFileSync(
      path.join(WORKSPACE_ROOT, ".github/workflows/autonomous-coo-cron.yml"),
      "utf8"
    );
    expect(cooYaml).toContain('cron: "5 14 * * 1-6"');
    expect(cooYaml).toContain('cron: "37 14 * * 1-6"');
    expect(cooYaml).toContain('cron: "0 13 * * 0"');
    expect(cooYaml).toContain('cron: "37 13 * * 0"');

    const loopYaml = fs.readFileSync(
      path.join(WORKSPACE_ROOT, ".github/workflows/autonomous-gtm-loop.yml"),
      "utf8"
    );
    expect(loopYaml).toContain('"callback_query"');
    expect(loopYaml).toContain("/api/internal/telegram-digest");
  });
});
