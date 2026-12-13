import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleGtmTelemetryGet,
  handleGtmTelemetryPost,
} from "@/app/api/internal/gtm-telemetry/handler";
import { handleIntentPingPost } from "@/app/api/scorecard/intent-ping/handler";
import { handleDppCreemWebhook } from "@/lib/billing/dpp-creem-handler";
import { hmacSha256Hex } from "@/lib/dpp/runtime";
import {
  GTM_DRIP_STEP_TYPES,
  assertSafeOutreachFromEmail,
  buildDripEmailTemplate,
  computeTransitUpgradeScheduleIsos,
  computeWarmNudgeScheduledIso,
} from "@/lib/gtm/drip-templates";
import { attributeGtmLeadPayment } from "@/lib/gtm/human-intent-guard";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const WORKSPACE_ROOT = path.resolve(__dirname, "..");
const DISPATCHER_SCRIPT_PATH = path.join(
  WORKSPACE_ROOT,
  "tools",
  "gtm",
  "auto-dispatcher.mjs"
);

interface AutoDispatcherModule {
  runAutoDispatcher: (options?: Record<string, unknown>) => Promise<{
    ok: boolean;
    dryRun: boolean;
    simulatedSend: boolean;
    backendMode: string;
    fromEmail: string;
    nowIso: string;
    paused: boolean;
    pauseReason: string | null;
    dailyQuota: number;
    sentTodayCount: number;
    remainingQuota: number;
    sentCount: number;
    skippedAlreadyPaidCount: number;
    skippedUnsubCount: number;
    blockedNegativeIcpCount: number;
    blockedDeEuCount: number;
    blockedLive200Count: number;
    failedCount: number;
    dispatched: Array<{
      queue_id: string;
      domain: string;
      recipient_email: string;
      step_type: string;
      sub_vertical: string | null;
      priority_weight: number;
      provider_msg_id: string;
      sent_at: string;
      unsubscribe_url: string;
      headers: Record<string, string>;
    }>;
    skipped: Array<{
      queue_id: string;
      domain: string;
      step_type: string;
      outcome: string;
      reason: string | null;
    }>;
  }>;
  computeDailyWarmupQuota: (params?: {
    warmupStartedAt?: string | null;
    nowIso?: string;
    maxDailyCap?: number;
  }) => number;
}

async function loadDispatcherModule(): Promise<AutoDispatcherModule> {
  return (await import(
    pathToFileURL(DISPATCHER_SCRIPT_PATH).href
  )) as unknown as AutoDispatcherModule;
}

afterEach(() => {
  clearDppTestEnv();
  vi.restoreAllMocks();
});

describe("Track A2: Edge-Safe Drip Templates, Sender Guard & RFC 8058 Unsubscribe Contract", () => {
  it("enforces < 180 chars on INITIAL_CNY_AUDIT, < 140 chars on WARM_NUDGE_DELAYED, single https:// link, plain text, and canonical RFC 8058 headers", async () => {
    const sharedSecret = "test-shared-unsub-hmac-secret-v1";
    const baseOrigin = "https://siteready.agiscorecard.com";

    const initial = await buildDripEmailTemplate({
      stepType: "INITIAL_CNY_AUDIT",
      domain: "rheinvolt-ebike.de",
      recipientEmail: "B2B@rheinvolt-ebike.de",
      fromEmail: "SiteReady EU Audit <audit@mail.siteready-eu.com>",
      entityRegion: "CN_HK",
      flagshipSku: "RV-540WH",
      wcagCriticalCount: 4,
      baseOrigin,
      unsubscribeSecret: sharedSecret,
    });

    const stripUtm = (s: string) =>
      s.replace(/&utm_(?:source|medium|campaign|content)=[^&\s]+/g, "");

    expect(stripUtm(initial.textBody).length).toBeLessThan(180);
    expect(Array.from(stripUtm(initial.textBody)).length).toBeLessThan(180);
    expect(initial.charCount).toBe(Array.from(initial.textBody).length);
    expect(initial.textBody).toContain("4处BFSG缺陷");
    expect(initial.textBody).toContain("RV-540WH");
    expect(initial.textBody).toContain("2/6春节印厂前");
    expect(initial.textBody).toContain("2/18");
    expect(initial.textBody).toContain("$79");
    expect(initial.textBody).toContain("CMYK");
    expect(initial.singleLinkUrl).toBe(
      "https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-ebike.de?domain=rheinvolt-ebike.de&sku=RV-540WH&lock_mode=pre_cny&utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_battery_70&utm_content=cny_print"
    );

    const initialUrls = initial.textBody.match(/https?:\/\/[^\s<>"')]+/gi) ?? [];
    expect(initialUrls).toEqual([initial.singleLinkUrl]);
    expect(/<\/?[a-z]/i.test(initial.textBody)).toBe(false);
    expect(/\[[^\]]+\]\(/i.test(initial.textBody)).toBe(false);

    // Canonical HMAC-SHA256 verification matching Track A1
    const expectedSig = await hmacSha256Hex(
      sharedSecret,
      "gtm-unsub:v1:rheinvolt-ebike.de:b2b@rheinvolt-ebike.de"
    );
    expect(initial.unsubscribeUrl).toBe(
      `${baseOrigin}/api/public/unsubscribe?domain=rheinvolt-ebike.de&email=b2b%40rheinvolt-ebike.de&sig=${expectedSig}`
    );
    expect(initial.headers).toEqual({
      "List-Unsubscribe": `<${initial.unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });

    // Also verify longer domain + 10-char SKU stays < 180 net chars on INITIAL_CNY_AUDIT and < 140 net chars on WARM_NUDGE_DELAYED
    const initialLong = await buildDripEmailTemplate({
      stepType: "INITIAL_CNY_AUDIT",
      domain: "solarbalkon-direkt.de",
      recipientEmail: "product@solarbalkon-direkt.de",
      entityRegion: "CN_HK",
      flagshipSku: "SB-2560LFP",
      wcagCriticalCount: 3,
      baseOrigin,
      unsubscribeSecret: sharedSecret,
    });
    expect(stripUtm(initialLong.textBody).length).toBeLessThan(180);
    expect(Array.from(stripUtm(initialLong.textBody)).length).toBeLessThan(180);
    expect(initialLong.textBody).toContain("3处BFSG缺陷");

    const warmNudge = await buildDripEmailTemplate({
      stepType: "WARM_NUDGE_DELAYED",
      domain: "solarbalkon-direkt.de",
      recipientEmail: "product@solarbalkon-direkt.de",
      entityRegion: "CN_HK",
      flagshipSku: "SB-2560LFP",
      baseOrigin,
      unsubscribeSecret: sharedSecret,
    });

    expect(stripUtm(warmNudge.textBody).length).toBeLessThan(140);
    expect(Array.from(stripUtm(warmNudge.textBody)).length).toBeLessThan(140);
    expect(warmNudge.charCount).toBe(Array.from(warmNudge.textBody).length);
    expect(warmNudge.textBody).toContain("GTIN");
    expect(warmNudge.textBody).toContain("锁版");
    expect(warmNudge.textBody).toContain("HK/EU");
    expect(warmNudge.textBody).toContain(".zip");
    expect(warmNudge.singleLinkUrl).toBe(
      "https://siteready.agiscorecard.com/eu-battery?domain=solarbalkon-direkt.de&sku=SB-2560LFP&lock_mode=pre_cny&utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_battery_70&utm_content=warm_nudge"
    );
    const warmUrls = warmNudge.textBody.match(/https?:\/\/[^\s<>"')]+/gi) ?? [];
    expect(warmUrls).toEqual([warmNudge.singleLinkUrl]);

    // Verify all 3 ocean-transit upgrade steps maintain single-link plain-text invariant
    for (const stepType of [
      "TRANSIT_UPGRADE_D3",
      "TRANSIT_UPGRADE_D14",
      "TRANSIT_UPGRADE_D25",
    ] as const) {
      expect(GTM_DRIP_STEP_TYPES).toContain(stepType);
      const transitTpl = await buildDripEmailTemplate({
        stepType,
        domain: "solarbalkon-direkt.de",
        recipientEmail: "product@solarbalkon-direkt.de",
        entityRegion: "CN_HK",
        baseOrigin,
        unsubscribeSecret: sharedSecret,
      });
      const urls = transitTpl.textBody.match(/https?:\/\/[^\s<>"')]+/gi) ?? [];
      expect(urls).toEqual([transitTpl.singleLinkUrl]);
      expect(transitTpl.textBody).toContain("$79");
      expect(transitTpl.textBody).toContain("$420");
      expect(transitTpl.textBody).toContain("$1,420");
      expect(transitTpl.textBody).toContain("getecoback.com");
      expect(/<\/?[a-z]/i.test(transitTpl.textBody)).toBe(false);
    }
  });

  it("rejects agiscorecard.com / *.agiscorecard.com senders, Negative ICP enterprise domains, and DE_EU pre-sale cold emails", async () => {
    expect(() => assertSafeOutreachFromEmail("")).toThrow(/INVALID_OUTREACH_FROM_EMAIL/);
    expect(() => assertSafeOutreachFromEmail("not-an-email")).toThrow(
      /INVALID_OUTREACH_FROM_EMAIL/
    );
    expect(() => assertSafeOutreachFromEmail("audit@agiscorecard.com")).toThrow(
      /FORBIDDEN_SENDER_DOMAIN/
    );
    expect(() =>
      assertSafeOutreachFromEmail("SiteReady Audit <noreply@mail.agiscorecard.com>")
    ).toThrow(/FORBIDDEN_SENDER_DOMAIN/);
    expect(assertSafeOutreachFromEmail("audit@mail.siteready-eu.com").domain).toBe(
      "mail.siteready-eu.com"
    );

    for (const enterpriseDomain of [
      "ecoflow.com",
      "de.ecoflow.com",
      "anker.com",
      "ankersolix.com",
      "sigenergy.com",
      "jackery.com",
      "bluettipower.eu",
      "zendure.com",
      "tesla.com",
    ]) {
      await expect(
        buildDripEmailTemplate({
          stepType: "INITIAL_CNY_AUDIT",
          domain: enterpriseDomain,
          recipientEmail: "ops@smb-partner.de",
          fromEmail: "audit@mail.siteready-eu.com",
          entityRegion: "CN_HK",
        })
      ).rejects.toThrow(/NEGATIVE_ICP_BLOCKED/);
    }

    await expect(
      buildDripEmailTemplate({
        stepType: "INITIAL_CNY_AUDIT",
        domain: "bavaria-pedelec.de",
        recipientEmail: "info@bavaria-pedelec.de",
        fromEmail: "audit@mail.siteready-eu.com",
        entityRegion: "DE_EU",
      })
    ).rejects.toThrow(/UWG_DE_EU_COLD_EMAIL_BLOCKED/);

    await expect(
      buildDripEmailTemplate({
        stepType: "WARM_NUDGE_DELAYED",
        domain: "bavaria-pedelec.de",
        recipientEmail: "info@bavaria-pedelec.de",
        fromEmail: "audit@mail.siteready-eu.com",
        entityRegion: "DE_EU",
      })
    ).rejects.toThrow(/UWG_DE_EU_COLD_EMAIL_BLOCKED/);
  });

  it("computes 95–120 minute randomized warm nudge delays and exact D3 / D14 / D25 ocean-transit timestamps", () => {
    const baseMs = Date.parse("2026-12-10T10:00:00.000Z");

    const minNudge = computeWarmNudgeScheduledIso(baseMs, () => 0);
    expect(minNudge.delayMinutes).toBe(95);
    expect(minNudge.scheduledForIso).toBe("2026-12-10T11:35:00.000Z");

    const midNudge = computeWarmNudgeScheduledIso(baseMs, () => 0.5);
    expect(midNudge.delayMinutes).toBe(108);
    expect(midNudge.scheduledForIso).toBe("2026-12-10T11:48:00.000Z");

    const maxNudge = computeWarmNudgeScheduledIso(baseMs, () => 0.999999);
    expect(maxNudge.delayMinutes).toBe(120);
    expect(maxNudge.scheduledForIso).toBe("2026-12-10T12:00:00.000Z");

    const transit = computeTransitUpgradeScheduleIsos(baseMs);
    expect(transit).toEqual({
      TRANSIT_UPGRADE_D3: "2026-12-13T10:00:00.000Z",
      TRANSIT_UPGRADE_D14: "2026-12-24T10:00:00.000Z",
      TRANSIT_UPGRADE_D25: "2027-01-04T10:00:00.000Z",
    });
  });
});

describe("Track A2: Self-Throttling Auto-Dispatcher (Real SQLite + Mocked Fetch, Zero External Calls)", () => {
  it("auto-cancels WARM_NUDGE_DELAYED to SKIPPED_ALREADY_PAID when buyer pays $79 (PAID_79) before nudge fires", async () => {
    const env = installSqlBackedDppTestEnv({
      OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
      RESEND_WEBHOOK_SECRET: "shared-unsub-secret-79",
    });
    const { runAutoDispatcher } = await loadDispatcherModule();

    const visitMs = Date.parse("2026-12-10T08:00:00.000Z");
    const { scheduledForIso } = computeWarmNudgeScheduledIso(visitMs, () => 0.4);

    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
        domain, brand_name, entity_region, sub_vertical, contact_email,
        flagship_sku, wcag_critical_count, mx_valid, audit_live_verified,
        outreach_channel, outreach_status
      ) VALUES (?, ?, 'CN_HK', 'BALCONY_STORAGE', ?, 'SB-2560LFP', 3, 1, 1, 'EMAIL_AND_LINKEDIN', 'WARM_VISITED')`
    )
      .bind("solarbalkon-direkt.de", "SolarBalkon Direkt", "product@solarbalkon-direkt.de")
      .run();

    const warmTpl = await buildDripEmailTemplate({
      stepType: "WARM_NUDGE_DELAYED",
      domain: "solarbalkon-direkt.de",
      recipientEmail: "product@solarbalkon-direkt.de",
      flagshipSku: "SB-2560LFP",
      env,
    });

    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (
        queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'QUEUED')`
    )
      .bind(
        "q_warm_solarbalkon",
        warmTpl.domain,
        warmTpl.recipientEmail,
        warmTpl.stepType,
        warmTpl.subject,
        warmTpl.textBody,
        scheduledForIso
      )
      .run();

    // Buyer completes $79 CMYK lock checkout BEFORE the 95–120m warm nudge window elapses
    const paymentRes = await attributeGtmLeadPayment(env.DB_EU, {
      leadDomain: "solarbalkon-direkt.de",
      paidTier: "PAID_79",
      nowIso: "2026-12-10T08:30:00.000Z",
    });
    expect(paymentRes.currentStatus).toBe("PAID_79");

    const resendFetchMock = vi.fn();
    const dispatchRes = await runAutoDispatcher({
      db: env.DB_EU,
      env,
      dryRun: false,
      resendApiKey: "re_mock_unit_test_key",
      fetchFn: resendFetchMock,
      jitterMs: 0,
      nowIso: "2026-12-10T10:15:00.000Z",
    });

    expect(resendFetchMock).not.toHaveBeenCalled();
    expect(dispatchRes.sentCount).toBe(0);
    expect(dispatchRes.skippedAlreadyPaidCount).toBe(1);

    const queueRow = await env.DB_EU.prepare(
      "SELECT status, provider_msg_id FROM gtm_send_queue WHERE queue_id = ?"
    )
      .bind("q_warm_solarbalkon")
      .first<{ status: string; provider_msg_id: string | null }>();

    expect(queueRow?.status).toBe("SKIPPED_ALREADY_PAID");
    expect(queueRow?.provider_msg_id).toBeNull();
  });

  it("dispatches D3 ocean-transit upgrade when PAID_79, then auto-cancels D14 & D25 to SKIPPED_ALREADY_PAID upon PAID_ANNUAL upgrade", async () => {
    const env = installSqlBackedDppTestEnv({
      OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
      RESEND_WEBHOOK_SECRET: "transit-hmac-secret",
    });
    const { runAutoDispatcher } = await loadDispatcherModule();

    const paid79Ms = Date.parse("2026-12-10T09:00:00.000Z");
    const schedules = computeTransitUpgradeScheduleIsos(paid79Ms);

    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
        domain, brand_name, entity_region, sub_vertical, contact_email,
        flagship_sku, wcag_critical_count, mx_valid, audit_live_verified,
        outreach_channel, outreach_status
      ) VALUES (?, ?, 'CN_HK', 'EBIKE', ?, 'RV-540WH', 4, 1, 1, 'EMAIL_AND_LINKEDIN', 'PAID_79')`
    )
      .bind("rheinvolt-ebike.de", "RheinVolt Mobility", "b2b@rheinvolt-ebike.de")
      .run();

    for (const stepType of [
      "TRANSIT_UPGRADE_D3",
      "TRANSIT_UPGRADE_D14",
      "TRANSIT_UPGRADE_D25",
    ] as const) {
      const tpl = await buildDripEmailTemplate({
        stepType,
        domain: "rheinvolt-ebike.de",
        recipientEmail: "b2b@rheinvolt-ebike.de",
        env,
      });
      await env.DB_EU.prepare(
        `INSERT INTO gtm_send_queue (
          queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'QUEUED')`
      )
        .bind(
          `q_${stepType.toLowerCase()}`,
          tpl.domain,
          tpl.recipientEmail,
          tpl.stepType,
          tpl.subject,
          tpl.textBody,
          schedules[stepType]
        )
        .run();
    }

    // At D+3 (+1 hour): D3 should fire via mocked Resend fetchFn with RFC 8058 headers
    const resendCalls: Array<{ url: string; init: RequestInit }> = [];
    const resendFetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      resendCalls.push({ url, init: init ?? {} });
      return new Response(JSON.stringify({ id: "re_msg_d3_001" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const d3Result = await runAutoDispatcher({
      db: env.DB_EU,
      env,
      dryRun: false,
      resendApiKey: "re_mock_transit_key",
      fetchFn: resendFetchMock,
      jitterMs: 0,
      nowIso: "2026-12-13T10:00:00.000Z",
    });

    expect(d3Result.sentCount).toBe(1);
    expect(resendCalls).toHaveLength(1);
    expect(resendCalls[0]?.url).toBe("https://api.resend.com/emails");

    const postedPayload = JSON.parse(String(resendCalls[0]?.init.body ?? "{}")) as {
      from: string;
      to: string[];
      headers: Record<string, string>;
    };
    expect(postedPayload.from).toBe("audit@mail.siteready-eu.com");
    expect(postedPayload.to).toEqual(["b2b@rheinvolt-ebike.de"]);
    expect(postedPayload.headers["List-Unsubscribe"]).toMatch(
      /^<https:\/\/siteready\.agiscorecard\.com\/api\/public\/unsubscribe\?domain=rheinvolt-ebike\.de&email=b2b%40rheinvolt-ebike\.de&sig=[0-9a-f]{64}>$/
    );
    expect(postedPayload.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");

    // At D+10: Buyer redeems $79 credit and upgrades to PAID_ANNUAL ($420 / $1,420 net upgrade)
    const upgradeRes = await attributeGtmLeadPayment(env.DB_EU, {
      leadDomain: "rheinvolt-ebike.de",
      paidTier: "PAID_ANNUAL",
      nowIso: "2026-12-20T12:00:00.000Z",
    });
    expect(upgradeRes.currentStatus).toBe("PAID_ANNUAL");

    // At D+26: Both D14 and D25 are past due, and BOTH must auto-cancel to SKIPPED_ALREADY_PAID
    const postAnnualResult = await runAutoDispatcher({
      db: env.DB_EU,
      env,
      dryRun: false,
      resendApiKey: "re_mock_transit_key",
      fetchFn: resendFetchMock,
      jitterMs: 0,
      nowIso: "2027-01-05T12:00:00.000Z",
    });

    expect(postAnnualResult.sentCount).toBe(0);
    expect(postAnnualResult.skippedAlreadyPaidCount).toBe(2);
    expect(resendCalls).toHaveLength(1); // Zero new Resend calls

    const allQueueRows = await env.DB_EU.prepare(
      "SELECT step_type, status, provider_msg_id FROM gtm_send_queue WHERE domain = ? ORDER BY scheduled_for ASC"
    )
      .bind("rheinvolt-ebike.de")
      .all<{ step_type: string; status: string; provider_msg_id: string | null }>();

    expect(allQueueRows.results).toEqual([
      {
        step_type: "TRANSIT_UPGRADE_D3",
        status: "SENT",
        provider_msg_id: "re_msg_d3_001",
      },
      {
        step_type: "TRANSIT_UPGRADE_D14",
        status: "SKIPPED_ALREADY_PAID",
        provider_msg_id: null,
      },
      {
        step_type: "TRANSIT_UPGRADE_D25",
        status: "SKIPPED_ALREADY_PAID",
        provider_msg_id: null,
      },
    ]);
  });

  it("prioritizes higher-weight sub-verticals under a tight daily warm-up quota cap and freezes completely when system_paused = 1", async () => {
    const env = installSqlBackedDppTestEnv({
      OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
    });
    const { runAutoDispatcher } = await loadDispatcherModule();

    const nowIso = "2026-12-10T11:00:00.000Z";

    // Configure Day-1 warm-up (daily quota = 10), down-weight EBIKE = 20, keep BALCONY_STORAGE = 100
    await env.DB_EU.prepare(
      `UPDATE gtm_autonomy_state
       SET system_paused = 0,
           warmup_started_at = '2026-12-10T01:00:00.000Z',
           weight_ebike = 20,
           weight_balcony_storage = 100,
           weight_portable_power = 60
       WHERE singleton_id = 1`
    ).run();

    // Seed 8 already-SENT rows today so remaining daily quota is strictly 2 (10 - 8 = 2)
    for (let i = 1; i <= 8; i += 1) {
      await env.DB_EU.prepare(
        `INSERT INTO gtm_send_queue (
          queue_id, domain, recipient_email, step_type, subject, text_body,
          scheduled_for, sent_at, provider_msg_id, status
        ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Sent earlier', '3处BFSG缺陷 https://siteready.agiscorecard.com/scorecard/eu-audit/prior.de', ?, ?, ?, 'SENT')`
      )
        .bind(
          `q_already_sent_${i}`,
          `prior-lead-${i}.de`,
          `ops@prior-lead-${i}.de`,
          "2026-12-10T02:00:00.000Z",
          "2026-12-10T03:00:00.000Z",
          `re_prior_${i}`
        )
        .run();
    }

    const candidates = [
      {
        queueId: "q_ebike_early",
        domain: "alpenrad-cargo.de",
        subVertical: "EBIKE",
        email: "sales@alpenrad-cargo.de",
        scheduledFor: "2026-12-10T09:00:00.000Z", // Scheduled EARLIEST, but weight = 20
      },
      {
        queueId: "q_portable_mid",
        domain: "wattcamp-power.de",
        subVertical: "PORTABLE_POWER",
        email: "sales@wattcamp-power.de",
        scheduledFor: "2026-12-10T09:05:00.000Z", // Weight = 60
      },
      {
        queueId: "q_balcony_win",
        domain: "balkonstrom-pro.de",
        subVertical: "BALCONY_STORAGE",
        email: "sales@balkonstrom-pro.de",
        scheduledFor: "2026-12-10T09:30:00.000Z", // Scheduled LATEST, but weight = 100
      },
    ] as const;

    for (const c of candidates) {
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, entity_region, sub_vertical, contact_email,
          flagship_sku, wcag_critical_count, mx_valid, audit_live_verified,
          outreach_channel, outreach_status
        ) VALUES (?, ?, 'CN_HK', ?, ?, 'SKU-1', 3, 1, 1, 'EMAIL_AND_LINKEDIN', 'READY')`
      )
        .bind(c.domain, c.domain, c.subVertical, c.email)
        .run();

      const tpl = await buildDripEmailTemplate({
        stepType: "INITIAL_CNY_AUDIT",
        domain: c.domain,
        recipientEmail: c.email,
        flagshipSku: "SKU-1",
        wcagCriticalCount: 3,
        env,
      });

      await env.DB_EU.prepare(
        `INSERT INTO gtm_send_queue (
          queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status
        ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', ?, ?, ?, 'QUEUED')`
      )
        .bind(c.queueId, c.domain, c.email, tpl.subject, tpl.textBody, c.scheduledFor)
        .run();
    }

    const scorecardFetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("user-agent")).toContain("FleetAnalyticsProbe/1.0");
      expect(url).toContain("/scorecard/eu-audit/");
      return new Response(
        "<!DOCTYPE html><html><body><h1>BFSG & 2023/1542 Diagnose</h1><p>3 Fehler</p></body></html>",
        { status: 200, headers: { "content-type": "text/html" } }
      );
    });

    const resendFetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ id: "re_priority_ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const result = await runAutoDispatcher({
      db: env.DB_EU,
      env,
      dryRun: false,
      resendApiKey: "re_mock_quota_key",
      scorecardFetchFn: scorecardFetchMock,
      fetchFn: resendFetchMock,
      jitterMs: 0,
      nowIso,
    });

    expect(result.dailyQuota).toBe(10);
    expect(result.sentCount).toBe(2);
    expect(result.remainingQuota).toBe(0);
    // Highest weights (100 BALCONY_STORAGE, then 60 PORTABLE_POWER) win the 2 remaining slots;
    // down-weighted EBIKE (20) remains QUEUED despite earlier scheduled_for timestamp!
    expect(result.dispatched.map((d) => d.domain)).toEqual([
      "balkonstrom-pro.de",
      "wattcamp-power.de",
    ]);

    const ebikeStillQueued = await env.DB_EU.prepare(
      "SELECT status FROM gtm_send_queue WHERE queue_id = 'q_ebike_early'"
    ).first<{ status: string }>();
    expect(ebikeStillQueued?.status).toBe("QUEUED");

    // Flip system_paused = 1 (e.g. circuit breaker or Telegram /pause) and raise cap: ZERO sends must occur
    await env.DB_EU.prepare(
      "UPDATE gtm_autonomy_state SET system_paused = 1, pause_reason = 'Telegram /pause by founder' WHERE singleton_id = 1"
    ).run();

    resendFetchMock.mockClear();
    const pausedRes = await runAutoDispatcher({
      db: env.DB_EU,
      env,
      dryRun: false,
      maxDailyCap: 40,
      warmupStartedAt: "2026-11-01T00:00:00.000Z",
      resendApiKey: "re_mock_quota_key",
      scorecardFetchFn: scorecardFetchMock,
      fetchFn: resendFetchMock,
      jitterMs: 0,
      nowIso,
    });

    expect(pausedRes.paused).toBe(true);
    expect(pausedRes.pauseReason).toBe("Telegram /pause by founder");
    expect(pausedRes.sentCount).toBe(0);
    expect(resendFetchMock).not.toHaveBeenCalled();
  });

  it("enforces suppressions (SKIPPED_UNSUB), DE_EU cold-email block, Negative ICP guard, HTTP telemetry mode, and safe CLI --dry-run", async () => {
    const env = installSqlBackedDppTestEnv({
      OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
    });
    const { runAutoDispatcher } = await loadDispatcherModule();
    const nowIso = "2026-12-10T14:00:00.000Z";

    // 1. Suppressed CN_HK domain
    await env.DB_EU.prepare(
      `INSERT INTO gtm_suppressions (email_or_domain, reason) VALUES ('unsubbed-solar.de', 'UNSUBSCRIBE')`
    ).run();

    const tplUnsub = await buildDripEmailTemplate({
      stepType: "INITIAL_CNY_AUDIT",
      domain: "unsubbed-solar.de",
      recipientEmail: "hello@unsubbed-solar.de",
      env,
    });

    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (
        queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status
      ) VALUES ('q_suppressed', 'unsubbed-solar.de', 'hello@unsubbed-solar.de', 'INITIAL_CNY_AUDIT', ?, ?, ?, 'QUEUED')`
    )
      .bind(tplUnsub.subject, tplUnsub.textBody, nowIso)
      .run();

    // 2. DE_EU lead that must never receive cold email
    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
        domain, brand_name, entity_region, sub_vertical, contact_email,
        mx_valid, audit_live_verified, outreach_channel, outreach_status
      ) VALUES ('bavaria-pedelec.de', 'Bavaria Pedelec GmbH', 'DE_EU', 'EBIKE', 'info@bavaria-pedelec.de', 1, 1, 'LINKEDIN_ONLY', 'READY')`
    ).run();
    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (
        queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status
      ) VALUES ('q_de_eu_trap', 'bavaria-pedelec.de', 'info@bavaria-pedelec.de', 'INITIAL_CNY_AUDIT', 'Trap', '3处BFSG缺陷 https://siteready.agiscorecard.com/scorecard/eu-audit/bavaria-pedelec.de', ?, 'QUEUED')`
    )
      .bind(nowIso)
      .run();

    // 3. Enterprise denylist trap row in queue
    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (
        queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status
      ) VALUES ('q_ecoflow_trap', 'de.ecoflow.com', 'sales@ecoflow.com', 'INITIAL_CNY_AUDIT', 'Trap', '3处BFSG缺陷 https://siteready.agiscorecard.com/scorecard/eu-audit/de.ecoflow.com', ?, 'QUEUED')`
    )
      .bind(nowIso)
      .run();

    const resendFetchMock = vi.fn();
    const guardRes = await runAutoDispatcher({
      db: env.DB_EU,
      env,
      dryRun: false,
      resendApiKey: "re_mock_guard_key",
      fetchFn: resendFetchMock,
      jitterMs: 0,
      nowIso,
    });

    expect(resendFetchMock).not.toHaveBeenCalled();
    expect(guardRes.sentCount).toBe(0);
    expect(guardRes.blockedNegativeIcpCount).toBe(1);
    expect(guardRes.blockedDeEuCount).toBe(1);
    expect(guardRes.skippedUnsubCount).toBe(3);

    // 4. Remote HTTP telemetry backend mode with mocked telemetryFetchFn + dryRun simulation
    const telemetryCalls: Array<{ url: string; method: string; body: unknown }> = [];
    const validTpl = await buildDripEmailTemplate({
      stepType: "WARM_NUDGE_DELAYED",
      domain: "rheinvolt-ebike.de",
      recipientEmail: "b2b@rheinvolt-ebike.de",
      env,
    });

    const telemetryFetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
      telemetryCalls.push({ url, method, body: parsedBody });

      if (method === "GET") {
        return new Response(
          JSON.stringify({
            autonomy_state: {
              singleton_id: 1,
              system_paused: 0,
              warmup_started_at: nowIso,
              weight_ebike: 100,
              weight_balcony_storage: 100,
              weight_portable_power: 100,
            },
            sent_today_count: 1,
            due_queue: [
              {
                queue_id: "q_http_1",
                domain: "rheinvolt-ebike.de",
                recipient_email: "b2b@rheinvolt-ebike.de",
                step_type: "WARM_NUDGE_DELAYED",
                subject: validTpl.subject,
                text_body: validTpl.textBody,
                scheduled_for: nowIso,
                status: "QUEUED",
                entity_region: "CN_HK",
                sub_vertical: "EBIKE",
                outreach_status: "WARM_VISITED",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const httpModeRes = await runAutoDispatcher({
      mode: "http",
      dryRun: true,
      fromEmail: "audit@mail.siteready-eu.com",
      gtmAdminToken: "mock-admin-token",
      telemetryFetchFn: telemetryFetchMock,
      nowIso,
    });

    expect(httpModeRes.backendMode).toBe("http");
    expect(httpModeRes.sentCount).toBe(1);
    expect(httpModeRes.dispatched[0]?.provider_msg_id).toBe("dryrun_msg_q_http_1");
    expect(telemetryCalls).toHaveLength(2);
    expect(telemetryCalls[1]?.body).toEqual({
      action: "ack_dispatch",
      queue_id: "q_http_1",
      outcome: "SENT",
      provider_msg_id: "dryrun_msg_q_http_1",
      sent_at: nowIso,
    });

    // 5. Standalone CLI --dry-run exits 0 with safe sender and aborts non-zero on agiscorecard.com
    const okCli = spawnSync(process.execPath, [DISPATCHER_SCRIPT_PATH, "--dry-run"], {
      cwd: WORKSPACE_ROOT,
      env: {
        ...process.env,
        OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
      },
      encoding: "utf8",
    });
    expect(okCli.status).toBe(0);
    const cliJson = JSON.parse(okCli.stdout);
    expect(cliJson.dryRun).toBe(true);
    expect(cliJson.simulatedSend).toBe(true);
    expect(cliJson.sentCount).toBeGreaterThan(0);

    const forbiddenCli = spawnSync(process.execPath, [DISPATCHER_SCRIPT_PATH, "--dry-run"], {
      cwd: WORKSPACE_ROOT,
      env: {
        ...process.env,
        OUTREACH_FROM_EMAIL: "audit@agiscorecard.com",
      },
      encoding: "utf8",
    });
    expect(forbiddenCli.status).not.toBe(0);
    expect(forbiddenCli.stderr).toContain("FORBIDDEN_SENDER_DOMAIN");
  });

  it("wires Stage-2 seams end-to-end: intent-ping WARM_NUDGE_DELAYED -> Creem LOCK_79 cancels nudge & enqueues D3/D14/D25 -> gtm-telemetry HTTP dispatch -> annual upgrade cancels D14/D25", async () => {
    const { runAutoDispatcher } = await loadDispatcherModule();
    const adminToken = "gtm_round3_seam_secret_token";
    const baseT0 = "2026-12-10T10:00:00.000Z";
    const env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      PROD_BASE_URL: "https://siteready.agiscorecard.com",
      GTM_ADMIN_TOKEN: adminToken,
      OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
      RESEND_WEBHOOK_SECRET: "whsec_seam_test_secret",
    });

    const noopFetch: typeof fetch = async () => new Response('{"ok":true}', { status: 200 });

    // Seed 1 CN_HK lead and 1 DE_EU lead via POST /api/internal/gtm-telemetry
    const seedRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          leads: [
            {
              domain: "rheinvolt-ebike.de",
              brand_name: "RheinVolt Mobility",
              entity_region: "CN_HK",
              sub_vertical: "EBIKE",
              contact_email: "b2b@rheinvolt-ebike.de",
              flagship_sku: "RV-540WH",
              wcag_critical_count: 4,
              mx_valid: 1,
              audit_live_verified: 1,
              outreach_channel: "EMAIL_AND_LINKEDIN",
              outreach_status: "SENT",
            },
            {
              domain: "bavaria-pedelec.de",
              brand_name: "Bavaria Pedelec GmbH",
              entity_region: "DE_EU",
              sub_vertical: "EBIKE",
              contact_email: "info@bavaria-pedelec.de",
              flagship_sku: "BPM-630",
              wcag_critical_count: 3,
              mx_valid: 1,
              audit_live_verified: 1,
              outreach_channel: "LINKEDIN_ONLY",
              outreach_status: "READY",
            },
          ],
        }),
      }),
      env
    );
    expect(seedRes.status).toBe(200);

    // 1. Fire HUMAN_DWELL_20S + PREVIEW_DPP_CLICK on CN_HK lead -> schedules WARM_NUDGE_DELAYED (+105m with randomFn=0.4)
    await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "rheinvolt-ebike.de",
          event_type: "HUMAN_DWELL_20S",
          webdriver: false,
          viewport_width: 1440,
          pointer_moves: 8,
          scroll_pct: 40,
        }),
      }),
      { env, fetchFn: noopFetch, nowIso: baseT0, randomFn: () => 0.4 }
    );

    const previewRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "rheinvolt-ebike.de",
          event_type: "PREVIEW_DPP_CLICK",
          webdriver: false,
          viewport_width: 1440,
          pointer_moves: 10,
          scroll_pct: 45,
          explicit_click: true,
        }),
      }),
      { env, fetchFn: noopFetch, nowIso: baseT0, randomFn: () => 0.4 }
    );
    const previewBody = (await previewRes.json()) as {
      warmNudgeEnqueued: boolean;
      warmNudgeScheduledFor: string | null;
    };
    expect(previewBody.warmNudgeEnqueued).toBe(true);
    expect(previewBody.warmNudgeScheduledFor).toBe("2026-12-10T11:45:00.000Z"); // +105 mins (within 95..120m)

    // Subsequent SAMPLE_CMYK_DOWNLOAD on same domain is strictly idempotent (max 1 nudge per domain)
    const dupPingRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "rheinvolt-ebike.de",
          event_type: "SAMPLE_CMYK_DOWNLOAD",
          webdriver: false,
          viewport_width: 1440,
          pointer_moves: 12,
          scroll_pct: 50,
          explicit_click: true,
        }),
      }),
      { env, fetchFn: noopFetch, nowIso: baseT0, randomFn: () => 0.5 }
    );
    expect(((await dupPingRes.json()) as { warmNudgeEnqueued: boolean }).warmNudgeEnqueued).toBe(
      false
    );

    // DE_EU lead SAMPLE_CMYK_DOWNLOAD must NEVER enqueue a cold/warm email nudge (UWG § 7)
    const dePingRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "bavaria-pedelec.de",
          event_type: "SAMPLE_CMYK_DOWNLOAD",
          webdriver: false,
          viewport_width: 1440,
          pointer_moves: 9,
          scroll_pct: 35,
          explicit_click: true,
        }),
      }),
      { env, fetchFn: noopFetch, nowIso: baseT0 }
    );
    expect(((await dePingRes.json()) as { warmNudgeEnqueued: boolean }).warmNudgeEnqueued).toBe(
      false
    );

    // 2. Buyer pays $79 (CREEM_SKU_LOCK_79) BEFORE the +105m nudge fires:
    //    - Cancels pending WARM_NUDGE_DELAYED to SKIPPED_ALREADY_PAID
    //    - Enqueues TRANSIT_UPGRADE_D3, TRANSIT_UPGRADE_D14, TRANSIT_UPGRADE_D25
    const lockKey = "SR_DPP_LOCK79_SEAM_KEY_001";
    const lockWebhookRes = await handleDppCreemWebhook(
      {
        id: "evt_seam_lock79",
        eventType: "checkout.completed",
        object: {
          id: "ch_seam_lock79",
          product: "prod_dpp_lock_79",
          customer: { email: "b2b@rheinvolt-ebike.de" },
          license_keys: [{ key: lockKey }],
          metadata: {
            dpp_sku: "LOCK_79",
            lead_domain: "rheinvolt-ebike.de",
            model_sku: "RV-540WH",
            custom_hostname: "id.rheinvolt-ebike.de",
          },
        },
      },
      env,
      { fetchFn: noopFetch }
    );
    expect(lockWebhookRes.ok).toBe(true);

    const queueAfter79 = await env.DB_EU.prepare(
      "SELECT step_type, status, scheduled_for FROM gtm_send_queue WHERE domain = ? ORDER BY created_at ASC, step_type ASC"
    )
      .bind("rheinvolt-ebike.de")
      .all<{ step_type: string; status: string; scheduled_for: string }>();

    const statusByStep79 = Object.fromEntries(
      (queueAfter79.results ?? []).map((r) => [r.step_type, r.status])
    );
    expect(statusByStep79).toEqual({
      WARM_NUDGE_DELAYED: "SKIPPED_ALREADY_PAID",
      TRANSIT_UPGRADE_D3: "QUEUED",
      TRANSIT_UPGRADE_D14: "QUEUED",
      TRANSIT_UPGRADE_D25: "QUEUED",
    });

    // 3. Advance clock +4 days and run auto-dispatcher against real /api/internal/gtm-telemetry HTTP handlers
    const d4Iso = new Date(Date.now() + 4 * 86_400_000).toISOString();
    const inProcessTelemetryFetch: typeof fetch = async (input, init) => {
      const req = new Request(String(input), init);
      if ((init?.method ?? "GET").toUpperCase() === "POST") {
        return handleGtmTelemetryPost(req, env);
      }
      return handleGtmTelemetryGet(req, env);
    };

    const d4Dispatch = await runAutoDispatcher({
      mode: "http",
      dryRun: false,
      resendApiKey: "re_mock_seam_test_key",
      fromEmail: "audit@mail.siteready-eu.com",
      gtmAdminToken: adminToken,
      telemetryFetchFn: inProcessTelemetryFetch,
      fetchFn: async () =>
        new Response(JSON.stringify({ id: "re_d3_sent_msg" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      jitterMs: 0,
      nowIso: d4Iso,
    });
    expect(d4Dispatch.sentCount).toBe(1);
    expect(d4Dispatch.dispatched[0]?.step_type).toBe("TRANSIT_UPGRADE_D3");

    // 4. Buyer redeems $79 credit for $1,420/yr PRO_UPGRADE_1420 before D14:
    //    Remaining QUEUED items (D14, D25) flip immediately to SKIPPED_ALREADY_PAID
    const lockKeyHashRow = await env.DB_EU.prepare(
      "SELECT license_key_hash FROM dpp_tenants WHERE custom_hostname = 'id.rheinvolt-ebike.de'"
    ).first<{ license_key_hash: string }>();
    expect(lockKeyHashRow?.license_key_hash).toBeTruthy();

    const upgradeRes = await handleDppCreemWebhook(
      {
        id: "evt_seam_pro_upgrade_1420",
        eventType: "checkout.completed",
        object: {
          id: "ch_seam_pro_upgrade_1420",
          product: "prod_dpp_pro_upgrade_1420",
          metadata: {
            dpp_sku: "PRO_UPGRADE_1420",
            parent_license_hash: lockKeyHashRow!.license_key_hash,
            lead_domain: "rheinvolt-ebike.de",
          },
        },
      },
      env,
      { fetchFn: noopFetch }
    );
    expect(upgradeRes.ok).toBe(true);

    const queueAfterAnnual = await env.DB_EU.prepare(
      "SELECT step_type, status FROM gtm_send_queue WHERE domain = ?"
    )
      .bind("rheinvolt-ebike.de")
      .all<{ step_type: string; status: string }>();
    const statusByStepAnnual = Object.fromEntries(
      (queueAfterAnnual.results ?? []).map((r) => [r.step_type, r.status])
    );
    expect(statusByStepAnnual).toEqual({
      WARM_NUDGE_DELAYED: "SKIPPED_ALREADY_PAID",
      TRANSIT_UPGRADE_D3: "SENT",
      TRANSIT_UPGRADE_D14: "SKIPPED_ALREADY_PAID",
      TRANSIT_UPGRADE_D25: "SKIPPED_ALREADY_PAID",
    });
  });
});
