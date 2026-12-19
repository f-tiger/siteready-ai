import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

const WORKSPACE_ROOT = path.resolve(__dirname, "..");

describe("Autonomous Community Signal-to-Pipeline Resolver & Zero-Homework Telegram Policy", () => {
  it("1. extracts clean external product domains from Show HN / forum threads while stripping platforms, SSRF IPs, and 22 Negative ICP giants", async () => {
    const mod = (await import(
      pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/push-community-radar-telegram.mjs")).href
    )) as {
      extractCandidateExternalDomains: (
        threads: Array<Record<string, unknown>>,
        opts?: { maxDomains?: number }
      ) => string[];
    };

    const domains = mod.extractCandidateExternalDomains(
      [
        {
          thread_id: "serp_hn_50957742",
          title: "Show HN: Metarank – metacritic for electronic goods",
          url: "https://metarank.co/",
        },
        {
          thread_id: "serp_hn_50949988",
          title: "Show HN: Zipsite, free 100mb static site hosting in the EU",
          url: "https://www.zipsite.eu/pricing",
        },
        {
          thread_id: "serp_hn_platform_only",
          title: "Show HN: I audited 100 top domains' robots.txt",
          url: "https://news.ycombinator.com/item?id=50859029",
          body: "Repo at https://github.com/example/audit and live demo https://rheinvolt-ebike.de/shop",
        },
        {
          thread_id: "trap_enterprise_1",
          title: "EcoFlow and Anker Solix launch",
          url: "https://de.ecoflow.com/products/stream",
          body: "Also https://sigenergy.com/en and https://ankersolix.com",
        },
        {
          thread_id: "trap_ssrf_1",
          title: "Internal endpoints",
          url: "http://127.0.0.1:8080/admin",
          body: "http://169.254.169.254/latest/meta-data https://localhost/test https://app.internal/foo",
        },
      ],
      { maxDomains: 5 }
    );

    expect(domains).toEqual(["metarank.co", "zipsite.eu", "rheinvolt-ebike.de"]);
  });

  it("2. runs 100% silently (telegramSent === false) while auto-prewarming /check/<domain>, pinging IndexNow, enforcing UWG s.7 on DE_EU, and auto-enqueueing CN_HK leads", async () => {
    const mod = (await import(
      pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/push-community-radar-telegram.mjs")).href
    )) as {
      runCommunityRadarTelegramPush: (opts: Record<string, unknown>) => Promise<{
        ok: boolean;
        mode: string;
        telegramSent: boolean;
        telegramSkippedReason: string | null;
        markedSurfaced: number;
        autoPipeline: {
          candidateDomains: string[];
          prewarmedScorecards: string[];
          indexNowSubmittedCount: number;
          harvestedLeadCount: number;
          syncedLeadCount: number;
          enqueuedCnHkCount: number;
          enqueuedDeEuCount: number;
        };
      }>;
    };

    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = String(init?.method || "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });

      if (url.endsWith("/api/internal/gtm-telemetry") && method === "GET") {
        return new Response(
          JSON.stringify({
            community_radar_top3: [
              {
                thread_id: "serp_hn_50957742",
                intent_score: 60,
                intent_category: "AI_SHOPPING_GEO",
                title: "Show HN: Metarank",
                url: "https://metarank.co/",
              },
              {
                thread_id: "serp_hn_50949988",
                intent_score: 60,
                intent_category: "AI_SHOPPING_GEO",
                title: "Show HN: Zipsite EU",
                url: "https://zipsite.eu/",
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/check/")) {
        return new Response("<html>scorecard ok</html>", { status: 200 });
      }
      if (url === "https://api.indexnow.org/indexnow") {
        return new Response("", { status: 202 });
      }
      if (url.endsWith("/api/internal/gtm-telemetry") && method === "POST") {
        const payload = body as Record<string, unknown>;
        if (payload?.action === "enqueue_ready_cn_hk") {
          return new Response(JSON.stringify({ ok: true, enqueued: 1 }), { status: 200 });
        }
        if (payload?.action === "mark_community_surfaced") {
          return new Response(JSON.stringify({ ok: true, updated: 2 }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const res = await mod.runCommunityRadarTelegramPush({
      dryRun: false,
      baseUrl: "https://siteready.agiscorecard.com",
      gtmAdminToken: "test_admin_token",
      botToken: "123456:SHOULD_NEVER_BE_CALLED",
      chatId: "-10012345",
      fetchFn: mockFetch,
      scanFetchFn: async () => new Response("<feed></feed>", { status: 200 }),
      harvestFn: async () => ({
        leads: [
          {
            domain: "metarank.co",
            entity_region: "CN_HK",
            sub_vertical: "PORTABLE_POWER",
            contact_email: "founder@metarank.co",
            outreach_channel: "EMAIL_AND_LINKEDIN",
          },
          {
            domain: "zipsite.eu",
            entity_region: "DE_EU",
            sub_vertical: "EBIKE",
            contact_email: "hello@zipsite.eu",
            outreach_channel: "EMAIL_AND_LINKEDIN",
          },
        ],
      }),
    });

    expect(res.ok).toBe(true);
    expect(res.mode).toBe("AUTONOMOUS_PIPELINE_SILENT");
    expect(res.telegramSent).toBe(false);
    expect(res.telegramSkippedReason).toBe("AUTONOMOUS_PIPELINE_NO_MANUAL_HOMEWORK");
    expect(calls.some((c) => c.url.includes("api.telegram.org"))).toBe(false);

    expect(res.autoPipeline.prewarmedScorecards).toEqual([
      "https://siteready.agiscorecard.com/check/metarank.co",
      "https://siteready.agiscorecard.com/check/zipsite.eu",
    ]);
    expect(res.autoPipeline.indexNowSubmittedCount).toBe(2);
    expect(res.autoPipeline.syncedLeadCount).toBe(2);
    expect(res.autoPipeline.enqueuedCnHkCount).toBe(1);
    expect(res.autoPipeline.enqueuedDeEuCount).toBe(0);
    expect(res.markedSurfaced).toBe(2);

    // Verify UWG § 7: DE_EU contact_email wiped to null before telemetry sync
    const leadSyncCall = calls.find(
      (c) =>
        c.url.endsWith("/api/internal/gtm-telemetry") &&
        c.method === "POST" &&
        Boolean((c.body as Record<string, unknown>)?.leads)
    );
    const syncedLeads = ((leadSyncCall?.body as Record<string, unknown>)?.leads || []) as Array<
      Record<string, unknown>
    >;
    const deLead = syncedLeads.find((l) => l.domain === "zipsite.eu");
    expect(deLead?.contact_email).toBeNull();
    expect(deLead?.outreach_channel).toBe("LINKEDIN_ONLY");
  });

  it("3. suppresses routine $0 non-paused daily-funnel-digest Telegram pings under --silent-unless-actionable while alerting on paid orders or P0 pause", async () => {
    const digest = (await import(
      pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/daily-funnel-digest.mjs")).href
    )) as {
      runDailyFunnelDigest: (opts: Record<string, unknown>) => Promise<{
        isActionableAlert: boolean;
        telegram: { sent: boolean; skipped?: boolean; reason?: string };
      }>;
    };

    const tgSpy = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );

    const quietReport = await digest.runDailyFunnelDigest({
      slot: "morning-cro",
      dryRun: true,
      silentUnlessActionable: true,
      sendTelegram: true,
      telegramBotToken: "123:TEST",
      telegramChatId: "-1001",
      telegramFetchFn: tgSpy,
      telemetryData: {
        cumulative: [{ sub_vertical: "EBIKE", sent_leads: 10, paid_79: 0, paid_annual: 0 }],
        dispatch_readiness: { system_paused: false, effective_mode: "LIVE_RESEND_ACTIVE" },
      },
    });
    expect(quietReport.isActionableAlert).toBe(false);
    expect(quietReport.telegram.sent).toBe(false);
    expect(quietReport.telegram.skipped).toBe(true);
    expect(tgSpy).not.toHaveBeenCalled();

    const paidReport = await digest.runDailyFunnelDigest({
      slot: "morning-cro",
      dryRun: true,
      silentUnlessActionable: true,
      sendTelegram: true,
      telegramBotToken: "123:TEST",
      telegramChatId: "-1001",
      telegramFetchFn: tgSpy,
      telemetryData: {
        cumulative: [{ sub_vertical: "EBIKE", sent_leads: 10, paid_79: 1, paid_annual: 0 }],
        dispatch_readiness: { system_paused: false, effective_mode: "LIVE_RESEND_ACTIVE" },
      },
    });
    expect(paidReport.isActionableAlert).toBe(true);
    expect(paidReport.telegram.sent).toBe(true);
    expect(tgSpy).toHaveBeenCalledTimes(1);
  });
});
