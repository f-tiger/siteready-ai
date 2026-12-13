import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleUnsubscribeGet,
  handleUnsubscribePost,
} from "@/app/api/public/unsubscribe/handler";
import {
  GET as routeUnsubscribeGet,
  POST as routeUnsubscribePost,
} from "@/app/api/public/unsubscribe/route";
import {
  computeResendSvixSignature,
  handleResendWebhookPost,
} from "@/app/api/webhooks/resend/handler";
import {
  handleTelegramOpsPost,
} from "@/app/api/webhooks/telegram-ops/handler";
import {
  type DppCloudflareEnv,
  hmacSha256Hex,
} from "@/lib/dpp/runtime";
import {
  GTM_DRIP_STEP_TYPES,
  GTM_QUEUE_STATUSES,
  GTM_SUPPRESSION_REASONS,
  buildSignedUnsubscribeUrl,
  cancelPendingStepsForPaidTier,
  computeDailyWarmupQuota,
  enqueueStepIfEligible,
  getOrInitAutonomyState,
  isSuppressed,
  recordOutboundSendInAutonomyState,
  resolveUnsubscribeSecret,
  signUnsubscribeToken,
  validateOutreachFromEmail,
  verifyUnsubscribeToken,
} from "@/lib/gtm/autonomy-controller";
import {
  clearDppTestEnv,
  installSqlBackedDppTestEnv,
} from "./helpers/dpp-sql-env";

const TEST_SVIX_SECRET =
  "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const TEST_TELEGRAM_WEBHOOK_SECRET =
  "tg_ops_webhook_secret_token_2026_siteready";
const TEST_CRO_CHAT_ID = "-1002233445566";
const TEST_BOT_TOKEN = "99887766:TEST_MOCK_TELEGRAM_BOT_TOKEN";

describe("Track A1 — Bounce Circuit Breaker, One-Click Unsubscribe & Telegram Phone Kill-Switch", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    // Guard against any accidental live external HTTP call in tests (AGENTS.md)
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      throw new Error(
        `Unexpected unmocked global fetch call in test: ${String(input)}`
      );
    });

    env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      PROD_BASE_URL: "https://siteready.agiscorecard.com",
      OUTREACH_FROM_EMAIL: "SiteReady EU Audit <audit@mail.siteready-eu.com>",
      RESEND_WEBHOOK_SECRET: TEST_SVIX_SECRET,
      GTM_ADMIN_TOKEN: "gtm_admin_fallback_token_123",
      TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
      TELEGRAM_CHAT_ID: "-1001111111111",
      TELEGRAM_CRO_CHAT_ID: TEST_CRO_CHAT_ID,
      TELEGRAM_WEBHOOK_SECRET: TEST_TELEGRAM_WEBHOOK_SECRET,
      GTM_WARMUP_START_ISO: "2026-01-20T00:00:00.000Z",
      GTM_MAX_DAILY_CAP: "40",
      GTM_BOUNCE_BREAKER_PCT: "6",
    });
  });

  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("exports schema-aligned constants and computes exact daily warm-up ramp across Days 1..30 & custom GTM_MAX_DAILY_CAP", () => {
    expect(GTM_DRIP_STEP_TYPES).toEqual([
      "INITIAL_CNY_AUDIT",
      "WARM_NUDGE_DELAYED",
      "FOLLOWUP_GEO_AND_DPP_UPGRADE",
      "TRANSIT_UPGRADE_D3",
      "TRANSIT_UPGRADE_D14",
      "TRANSIT_UPGRADE_D25",
    ]);
    expect(GTM_QUEUE_STATUSES).toEqual([
      "QUEUED",
      "SENT",
      "SKIPPED_ALREADY_PAID",
      "SKIPPED_UNSUB",
      "SKIPPED_PAUSED",
      "FAILED_BOUNCE",
    ]);
    expect(GTM_SUPPRESSION_REASONS).toEqual([
      "UNSUBSCRIBE",
      "HARD_BOUNCE",
      "COMPLAINT",
      "MANUAL",
    ]);

    const startIso = "2026-01-01T00:00:00.000Z";
    const startMs = Date.parse(startIso);
    const isoForDay = (day1Indexed: number) =>
      new Date(startMs + (day1Indexed - 1) * 86_400_000 + 3_600_000).toISOString();

    const expectedRamp: ReadonlyArray<[number, number]> = [
      [1, 10],
      [4, 10],
      [5, 16],
      [8, 16],
      [9, 24],
      [12, 24],
      [13, 32],
      [16, 32],
      [17, 40],
      [30, 40],
    ];

    for (const [day, expectedQuota] of expectedRamp) {
      const res = computeDailyWarmupQuota({
        warmupStartedAt: startIso,
        nowIso: isoForDay(day),
      });
      expect(res.dayNumber).toBe(day);
      expect(res.dailyQuota).toBe(expectedQuota);
      expect(res.maxDailyCap).toBe(40);
    }

    // Null or invalid warmupStartedAt defaults cleanly to Day 1 (10/day)
    expect(
      computeDailyWarmupQuota({
        warmupStartedAt: null,
        nowIso: isoForDay(10),
      })
    ).toEqual({
      dayNumber: 1,
      dailyQuota: 10,
      maxDailyCap: 40,
    });

    // Custom GTM_MAX_DAILY_CAP clamps intermediate ramp tiers and final plateau
    expect(
      computeDailyWarmupQuota({
        warmupStartedAt: startIso,
        nowIso: isoForDay(10),
        maxDailyCap: "18",
      })
    ).toEqual({
      dayNumber: 10,
      dailyQuota: 18,
      maxDailyCap: 18,
    });

    expect(
      computeDailyWarmupQuota({
        warmupStartedAt: startIso,
        nowIso: isoForDay(20),
        maxDailyCap: 55,
      })
    ).toEqual({
      dayNumber: 20,
      dailyQuota: 55,
      maxDailyCap: 55,
    });
  });

  it("enforces validateOutreachFromEmail (blocking agiscorecard.com & *.agiscorecard.com), Negative ICP, DE_EU UWG § 7 block, paid-tier skips, and (domain, step_type) deduplication", async () => {
    // Valid isolated sender formats
    const validPlain = validateOutreachFromEmail("audit@mail.siteready-eu.com");
    expect(validPlain.valid).toBe(true);
    if (validPlain.valid) {
      expect(validPlain.domain).toBe("mail.siteready-eu.com");
      expect(validPlain.email).toBe("audit@mail.siteready-eu.com");
    }

    const validDisplay = validateOutreachFromEmail(
      "SiteReady EU Compliance <Audit@Mail.SiteReady-EU.com>"
    );
    expect(validDisplay.valid).toBe(true);
    if (validDisplay.valid) {
      expect(validDisplay.email).toBe("audit@mail.siteready-eu.com");
    }

    // Forbidden canonical primary domain & subdomains
    for (const forbidden of [
      "founder@agiscorecard.com",
      "SiteReady <audit@mail.agiscorecard.com>",
      "noreply@siteready.agiscorecard.com",
    ]) {
      const check = validateOutreachFromEmail(forbidden);
      expect(check.valid).toBe(false);
      if (!check.valid) {
        expect(check.code).toBe("FORBIDDEN_SENDER_DOMAIN");
      }
    }

    // Malformed / empty sender addresses
    expect(validateOutreachFromEmail("")).toMatchObject({
      valid: false,
      code: "EMPTY_FROM_EMAIL",
    });
    expect(validateOutreachFromEmail("not-an-email")).toMatchObject({
      valid: false,
      code: "MALFORMED_FROM_EMAIL",
    });

    // enqueueStepIfEligible blocks agiscorecard.com via job.fromEmail or env.OUTREACH_FROM_EMAIL
    const forbiddenJobRes = await enqueueStepIfEligible(
      env.DB_EU,
      {
        domain: "shenzhen-ebike-oem.com",
        recipientEmail: "export@shenzhen-ebike-oem.com",
        stepType: "INITIAL_CNY_AUDIT",
        subject: "EU Battery QR",
        textBody: "Audit link",
        scheduledFor: "2026-01-22T02:00:00.000Z",
        fromEmail: "audit@mail.agiscorecard.com",
      },
      env
    );
    expect(forbiddenJobRes).toEqual({
      enqueued: false,
      reason: "forbidden_sender_domain",
    });

    const forbiddenEnvRes = await enqueueStepIfEligible(
      env.DB_EU,
      {
        domain: "shenzhen-ebike-oem.com",
        recipientEmail: "export@shenzhen-ebike-oem.com",
        stepType: "INITIAL_CNY_AUDIT",
        subject: "EU Battery QR",
        textBody: "Audit link",
        scheduledFor: "2026-01-22T02:00:00.000Z",
      },
      { ...env, OUTREACH_FROM_EMAIL: "support@agiscorecard.com" }
    );
    expect(forbiddenEnvRes).toEqual({
      enqueued: false,
      reason: "forbidden_sender_domain",
    });

    // Negative ICP hard denylist
    for (const enterpriseDomain of [
      "ecoflow.com",
      "de.ecoflow.com",
      "anker.com",
      "ankersolix.com",
      "sigenergy.com",
    ]) {
      const icpRes = await enqueueStepIfEligible(
        env.DB_EU,
        {
          domain: enterpriseDomain,
          recipientEmail: `compliance@${enterpriseDomain}`,
          stepType: "INITIAL_CNY_AUDIT",
          subject: "Audit",
          textBody: "Body",
          scheduledFor: "2026-01-22T02:00:00.000Z",
        },
        env
      );
      expect(icpRes).toEqual({
        enqueued: false,
        reason: "enterprise_out_of_scope",
      });
    }

    // German UWG § 7 DE_EU lead cold-email block
    await env.DB_EU
      .prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, legal_entity, entity_region, sub_vertical,
          contact_email, outreach_channel, outreach_status
        ) VALUES (?, ?, ?, 'DE_EU', 'EBIKE', ?, 'LINKEDIN_ONLY', 'READY')`
      )
      .bind(
        "rhein-rad-manufaktur.de",
        "Rhein Rad Manufaktur",
        "Rhein Rad Manufaktur GmbH",
        "info@rhein-rad-manufaktur.de"
      )
      .run();

    const uwgRes = await enqueueStepIfEligible(
      env.DB_EU,
      {
        domain: "rhein-rad-manufaktur.de",
        recipientEmail: "info@rhein-rad-manufaktur.de",
        stepType: "INITIAL_CNY_AUDIT",
        subject: "BFSG & EU Battery QR",
        textBody: "Audit",
        scheduledFor: "2026-01-22T03:00:00.000Z",
      },
      env
    );
    expect(uwgRes).toMatchObject({
      enqueued: false,
      reason: "uwg_de_eu_blocked",
    });

    // Eligible CN_HK lead enqueues once and deduplicates repeat (domain, step_type)
    await env.DB_EU
      .prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, legal_entity, entity_region, sub_vertical,
          contact_email, outreach_channel, outreach_status
        ) VALUES (?, ?, ?, 'CN_HK', 'BALCONY_STORAGE', ?, 'EMAIL_AND_LINKEDIN', 'READY')`
      )
      .bind(
        "voltpack-sz.com",
        "VoltPack",
        "Shenzhen VoltPack Energy Co., Ltd.",
        "founder@voltpack-sz.com"
      )
      .run();

    const firstEnqueue = await enqueueStepIfEligible(
      env.DB_EU,
      {
        queueId: "q_voltpack_init",
        domain: "voltpack-sz.com",
        recipientEmail: "founder@voltpack-sz.com",
        stepType: "INITIAL_CNY_AUDIT",
        subject: "VoltPack 2/18欧盟电池码印前检测",
        textBody: "Plain text body",
        scheduledFor: "2026-01-22T04:00:00.000Z",
      },
      env
    );
    expect(firstEnqueue).toEqual({
      enqueued: true,
      queueId: "q_voltpack_init",
      domain: "voltpack-sz.com",
      stepType: "INITIAL_CNY_AUDIT",
    });

    const duplicateEnqueue = await enqueueStepIfEligible(
      env.DB_EU,
      {
        queueId: "q_voltpack_init_dup",
        domain: "voltpack-sz.com",
        recipientEmail: "founder@voltpack-sz.com",
        stepType: "INITIAL_CNY_AUDIT",
        subject: "Duplicate",
        textBody: "Duplicate",
        scheduledFor: "2026-01-22T05:00:00.000Z",
      },
      env
    );
    expect(duplicateEnqueue).toEqual({
      enqueued: false,
      domain: "voltpack-sz.com",
      stepType: "INITIAL_CNY_AUDIT",
      reason: "duplicate_step",
    });

    // Enqueue WARM_NUDGE_DELAYED + TRANSIT_UPGRADE_D3, then verify cancelPendingStepsForPaidTier
    await enqueueStepIfEligible(
      env.DB_EU,
      {
        queueId: "q_voltpack_warm",
        domain: "voltpack-sz.com",
        recipientEmail: "founder@voltpack-sz.com",
        stepType: "WARM_NUDGE_DELAYED",
        subject: "Warm nudge",
        textBody: "Body",
        scheduledFor: "2026-01-22T06:00:00.000Z",
      },
      env
    );
    await enqueueStepIfEligible(
      env.DB_EU,
      {
        queueId: "q_voltpack_d3",
        domain: "voltpack-sz.com",
        recipientEmail: "founder@voltpack-sz.com",
        stepType: "TRANSIT_UPGRADE_D3",
        subject: "D3 transit",
        textBody: "Body",
        scheduledFor: "2026-01-25T06:00:00.000Z",
      },
      env
    );

    const cancel79 = await cancelPendingStepsForPaidTier(env.DB_EU, {
      domain: "voltpack-sz.com",
      paidTier: "PAID_79",
    });
    expect(cancel79.cancelledCount).toBe(2); // INITIAL_CNY_AUDIT + WARM_NUDGE_DELAYED

    const d3StillQueued = await env.DB_EU
      .prepare("SELECT status FROM gtm_send_queue WHERE queue_id = 'q_voltpack_d3'")
      .first<{ status: string }>();
    expect(d3StillQueued?.status).toBe("QUEUED");

    const cancelAnnual = await cancelPendingStepsForPaidTier(env.DB_EU, {
      domain: "voltpack-sz.com",
      paidTier: "PAID_ANNUAL",
    });
    expect(cancelAnnual.cancelledCount).toBe(1); // TRANSIT_UPGRADE_D3

    const d3Skipped = await env.DB_EU
      .prepare("SELECT status FROM gtm_send_queue WHERE queue_id = 'q_voltpack_d3'")
      .first<{ status: string }>();
    expect(d3Skipped?.status).toBe("SKIPPED_ALREADY_PAID");
  });

  it("verifies Resend Svix & hex signatures, trips circuit breaker at >= 6% bounce rate (when sent_rolling_50 >= 20), and fires Telegram CRO alert", async () => {
    const telegramCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      telegramCalls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    // 503 when RESEND_WEBHOOK_SECRET is missing
    const unconfiguredRes = await handleResendWebhookPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/resend", {
        method: "POST",
        body: JSON.stringify({ type: "email.sent", data: {} }),
      }),
      { env: { ...env, RESEND_WEBHOOK_SECRET: "" }, fetchFn: mockFetch }
    );
    expect(unconfiguredRes.status).toBe(503);

    // 401 when signature is tampered
    const sampleBody = JSON.stringify({
      type: "email.bounced",
      data: {
        email_id: "re_msg_tampered",
        to: ["ceo@bounced-brand.com"],
      },
    });
    const badSigRes = await handleResendWebhookPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/resend", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "svix-id": "msg_001",
          "svix-timestamp": "1737500000",
          "svix-signature": "v1,aW52YWxpZHNpZ25hdHVyZXRlc3Q=",
        },
        body: sampleBody,
      }),
      { env, fetchFn: mockFetch }
    );
    expect(badSigRes.status).toBe(401);

    // Seed 20 outbound sends (2 B2B rows tracked in gtm_send_queue + 18 earlier sends)
    for (let i = 1; i <= 20; i++) {
      await recordOutboundSendInAutonomyState(env.DB_EU, {
        env,
        nowIso: "2026-01-22T09:00:00.000Z",
      });
    }

    await env.DB_EU
      .prepare(
        `INSERT INTO gtm_send_queue (
          queue_id, domain, recipient_email, step_type, subject, text_body,
          scheduled_for, sent_at, provider_msg_id, status
        ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Subj', 'Body', ?, ?, ?, 'SENT')`
      )
      .bind(
        "q_bounce_1",
        "dead-domain-one.com",
        "sales@dead-domain-one.com",
        "2026-01-22T09:00:00.000Z",
        "2026-01-22T09:01:00.000Z",
        "re_msg_bounce_1"
      )
      .run();

    await env.DB_EU
      .prepare(
        `INSERT INTO gtm_send_queue (
          queue_id, domain, recipient_email, step_type, subject, text_body,
          scheduled_for, sent_at, provider_msg_id, status
        ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Subj', 'Body', ?, ?, ?, 'SENT')`
      )
      .bind(
        "q_bounce_2",
        "dead-domain-two.com",
        "founder@dead-domain-two.com",
        "2026-01-22T09:02:00.000Z",
        "2026-01-22T09:03:00.000Z",
        "re_msg_bounce_2"
      )
      .run();

    // Bounce #1 via Svix signature -> 1/20 = 5.0% (< 6% threshold, should NOT trip)
    const bounce1Body = JSON.stringify({
      type: "email.bounced",
      data: {
        email_id: "re_msg_bounce_1",
        to: ["sales@dead-domain-one.com"],
        bounce: { type: "Permanent" },
      },
    });
    const svixSig1 = await computeResendSvixSignature({
      secret: TEST_SVIX_SECRET,
      svixId: "msg_bounce_1",
      svixTimestamp: "1737540000",
      rawBody: bounce1Body,
    });

    const bounce1Res = await handleResendWebhookPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/resend", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "svix-id": "msg_bounce_1",
          "svix-timestamp": "1737540000",
          "svix-signature": svixSig1,
        },
        body: bounce1Body,
      }),
      { env, fetchFn: mockFetch }
    );
    expect(bounce1Res.status).toBe(200);
    expect(bounce1Res.headers.get("set-cookie")).toBeNull();
    const bounce1Json = (await bounce1Res.json()) as Record<string, unknown>;
    expect(bounce1Json.circuitBreakerTripped).toBe(false);
    expect(bounce1Json.bounceRatePct).toBe(5);
    expect(telegramCalls.length).toBe(0);

    expect(
      await isSuppressed(
        env.DB_EU,
        "dead-domain-one.com",
        "sales@dead-domain-one.com"
      )
    ).toBe(true);
    const q1After = await env.DB_EU
      .prepare("SELECT status FROM gtm_send_queue WHERE queue_id = 'q_bounce_1'")
      .first<{ status: string }>();
    expect(q1After?.status).toBe("FAILED_BOUNCE");

    // Bounce #2 via x-resend-signature hex -> 2/20 = 10.0% (>= 6% threshold, MUST trip!)
    const bounce2Body = JSON.stringify({
      type: "email.bounced",
      data: {
        email_id: "re_msg_bounce_2",
        to: ["founder@dead-domain-two.com"],
        bounce: { type: "Permanent" },
      },
    });
    const hexSig2 = await hmacSha256Hex(TEST_SVIX_SECRET, bounce2Body);

    const bounce2Res = await handleResendWebhookPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/resend", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-resend-signature": hexSig2,
        },
        body: bounce2Body,
      }),
      { env, fetchFn: mockFetch }
    );
    expect(bounce2Res.status).toBe(200);
    const bounce2Json = (await bounce2Res.json()) as Record<string, unknown>;
    expect(bounce2Json.circuitBreakerTripped).toBe(true);
    expect(bounce2Json.systemPaused).toBe(true);
    expect(bounce2Json.bounceRatePct).toBe(10);

    const stateAfter = await getOrInitAutonomyState(env.DB_EU, env);
    expect(stateAfter.system_paused).toBe(1);
    expect(stateAfter.pause_reason).toContain("10.0%");

    // Urgent Telegram alert routed to TELEGRAM_CRO_CHAT_ID
    expect(telegramCalls.length).toBe(1);
    expect(telegramCalls[0]?.body.chat_id).toBe(TEST_CRO_CHAT_ID);
    expect(String(telegramCalls[0]?.body.text)).toContain("SYSTEM PAUSED");
  });

  it("immediately auto-pauses and suppresses domain + email on a single email.complained event", async () => {
    const telegramCalls: Array<{ body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      telegramCalls.push({
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    // Only 3 sends total (< 20), plus 1 pending follow-up in QUEUED
    for (let i = 0; i < 3; i++) {
      await recordOutboundSendInAutonomyState(env.DB_EU, { env });
    }
    await env.DB_EU
      .prepare(
        `INSERT INTO gtm_send_queue (
          queue_id, domain, recipient_email, step_type, subject, text_body,
          scheduled_for, status
        ) VALUES ('q_comp_nudge', 'angry-ebike.com', 'owner@angry-ebike.com', 'WARM_NUDGE_DELAYED', 'Subj', 'Body', '2026-01-23T00:00:00.000Z', 'QUEUED')`
      )
      .run();

    const complaintBody = JSON.stringify({
      type: "email.complained",
      data: {
        email_id: "re_msg_complaint_1",
        to: ["owner@angry-ebike.com"],
      },
    });
    const svixSig = await computeResendSvixSignature({
      secret: TEST_SVIX_SECRET,
      svixId: "msg_complaint_1",
      svixTimestamp: "1737550000",
      rawBody: complaintBody,
    });

    const res = await handleResendWebhookPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/resend", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "svix-id": "msg_complaint_1",
          "svix-timestamp": "1737550000",
          "svix-signature": svixSig,
        },
        body: complaintBody,
      }),
      { env, fetchFn: mockFetch }
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.circuitBreakerTripped).toBe(true);
    expect(body.complaintsTotal).toBe(1);
    expect(body.systemPaused).toBe(true);

    const state = await getOrInitAutonomyState(env.DB_EU, env);
    expect(state.system_paused).toBe(1);
    expect(state.complaints_total).toBe(1);
    expect(state.pause_reason).toContain("complaint");

    const supRows = await env.DB_EU
      .prepare(
        "SELECT email_or_domain, reason FROM gtm_suppressions ORDER BY email_or_domain ASC"
      )
      .all<{ email_or_domain: string; reason: string }>();
    expect(supRows.results).toEqual([
      { email_or_domain: "angry-ebike.com", reason: "COMPLAINT" },
      { email_or_domain: "owner@angry-ebike.com", reason: "COMPLAINT" },
    ]);

    const cancelledRow = await env.DB_EU
      .prepare("SELECT status FROM gtm_send_queue WHERE queue_id = 'q_comp_nudge'")
      .first<{ status: string }>();
    expect(cancelledRow?.status).toBe("FAILED_BOUNCE");

    expect(telegramCalls.length).toBe(1);
    expect(String(telegramCalls[0]?.body.text)).toContain("COMPLAINT");
  });

  it("handles RFC 8058 one-click POST and browser GET /api/public/unsubscribe cookie-free and cancels pending QUEUED jobs to SKIPPED_UNSUB", async () => {
    expect(resolveUnsubscribeSecret(env)).toBe(TEST_SVIX_SECRET);

    const domain = "shenzhen-powerbank-eu.com";
    const email = "ops@shenzhen-powerbank-eu.com";
    const sig = await signUnsubscribeToken({ domain, email, env });

    expect(await verifyUnsubscribeToken({ domain, email, sig, env })).toBe(true);
    expect(
      await verifyUnsubscribeToken({
        domain: "other-domain.com",
        email,
        sig,
        env,
      })
    ).toBe(false);

    const signedUrl = await buildSignedUnsubscribeUrl({
      baseOrigin: "https://siteready.agiscorecard.com",
      domain,
      email,
      env,
    });
    expect(signedUrl).toBe(
      `https://siteready.agiscorecard.com/api/public/unsubscribe?domain=${encodeURIComponent(
        domain
      )}&email=${encodeURIComponent(email)}&sig=${sig}`
    );

    // Seed 1 SENT job and 2 pending QUEUED jobs for this domain
    await env.DB_EU
      .prepare(
        `INSERT INTO gtm_send_queue (queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status)
         VALUES
           ('q_unsub_sent', ?, ?, 'INITIAL_CNY_AUDIT', 'S1', 'B1', '2026-01-20T01:00:00.000Z', 'SENT'),
           ('q_unsub_q1', ?, ?, 'WARM_NUDGE_DELAYED', 'S2', 'B2', '2026-01-22T01:00:00.000Z', 'QUEUED'),
           ('q_unsub_q2', ?, ?, 'TRANSIT_UPGRADE_D3', 'S3', 'B3', '2026-01-25T01:00:00.000Z', 'QUEUED')`
      )
      .bind(domain, email, domain, email, domain, email)
      .run();

    // Tampered token -> 403 without Set-Cookie
    const badRes = await handleUnsubscribePost(
      new Request(
        `https://siteready.agiscorecard.com/api/public/unsubscribe?domain=${domain}&email=${email}&sig=${"0".repeat(
          64
        )}`,
        {
          method: "POST",
          headers: {
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: "List-Unsubscribe=One-Click",
        }
      ),
      env
    );
    expect(badRes.status).toBe(403);
    expect(badRes.headers.get("set-cookie")).toBeNull();

    // Valid RFC 8058 One-Click POST via route.ts export
    const postRes = await routeUnsubscribePost(
      new Request(signedUrl, {
        method: "POST",
        headers: {
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "List-Unsubscribe=One-Click",
      })
    );
    expect(postRes.status).toBe(200);
    expect(postRes.headers.get("set-cookie")).toBeNull();
    const postJson = (await postRes.json()) as Record<string, unknown>;
    expect(postJson).toMatchObject({
      ok: true,
      unsubscribed: true,
      rfc8058OneClick: true,
      domain,
      email,
      cancelledQueuedCount: 2,
    });

    // Verify gtm_suppressions and gtm_send_queue states
    const suppressions = await env.DB_EU
      .prepare(
        "SELECT email_or_domain, reason FROM gtm_suppressions ORDER BY email_or_domain ASC"
      )
      .all<{ email_or_domain: string; reason: string }>();
    expect(suppressions.results).toEqual([
      { email_or_domain: email, reason: "UNSUBSCRIBE" },
      { email_or_domain: domain, reason: "UNSUBSCRIBE" },
    ]);

    const queueStatuses = await env.DB_EU
      .prepare(
        "SELECT queue_id, status FROM gtm_send_queue WHERE domain = ? ORDER BY queue_id ASC"
      )
      .bind(domain)
      .all<{ queue_id: string; status: string }>();
    expect(queueStatuses.results).toEqual([
      { queue_id: "q_unsub_q1", status: "SKIPPED_UNSUB" },
      { queue_id: "q_unsub_q2", status: "SKIPPED_UNSUB" },
      { queue_id: "q_unsub_sent", status: "SENT" },
    ]);

    // Subsequent enqueue attempt for suppressed domain is blocked
    const postUnsubEnqueue = await enqueueStepIfEligible(
      env.DB_EU,
      {
        domain,
        recipientEmail: email,
        stepType: "TRANSIT_UPGRADE_D14",
        subject: "D14",
        textBody: "Body",
        scheduledFor: "2026-02-05T00:00:00.000Z",
      },
      env
    );
    expect(postUnsubEnqueue).toMatchObject({
      enqueued: false,
      reason: "suppressed",
    });

    // Browser GET returns clean accessible HTML confirmation with zero Set-Cookie
    const getRes = await routeUnsubscribeGet(
      new Request(signedUrl, {
        method: "GET",
        headers: { Accept: "text/html" },
      })
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("set-cookie")).toBeNull();
    expect(getRes.headers.get("content-type")).toContain("text/html");
    const html = await getRes.text();
    expect(html).toContain("You Have Been Unsubscribed");
    expect(html).toContain(domain);
    expect(html).not.toContain("googletagmanager");
  });

  it("verifies Telegram Ops secret token & TELEGRAM_CRO_CHAT_ID and executes /pause, /status, and /resume", async () => {
    const telegramReplies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      telegramReplies.push(
        JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      );
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    // 401 on wrong X-Telegram-Bot-Api-Secret-Token
    const badSecretRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wrong_token",
        },
        body: JSON.stringify({
          message: { chat: { id: Number(TEST_CRO_CHAT_ID) }, text: "/pause" },
        }),
      }),
      { env, fetchFn: mockFetch }
    );
    expect(badSecretRes.status).toBe(401);

    // 403 on unauthorized chat.id
    const wrongChatRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": TEST_TELEGRAM_WEBHOOK_SECRET,
        },
        body: JSON.stringify({
          message: { chat: { id: 99999999 }, text: "/pause" },
        }),
      }),
      { env, fetchFn: mockFetch }
    );
    expect(wrongChatRes.status).toBe(403);

    // /pause@siteready_bot with custom reason
    const pauseRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": TEST_TELEGRAM_WEBHOOK_SECRET,
        },
        body: JSON.stringify({
          message: {
            chat: { id: Number(TEST_CRO_CHAT_ID) },
            text: "/pause@siteready_ops_bot Investigating DNS DKIM rotation",
          },
        }),
      }),
      {
        env,
        fetchFn: mockFetch,
        nowIso: "2026-01-25T10:00:00.000Z", // Day 6 from 2026-01-20 => dailyQuota 16
      }
    );
    expect(pauseRes.status).toBe(200);
    const pauseJson = (await pauseRes.json()) as Record<string, unknown>;
    expect(pauseJson.systemPaused).toBe(true);
    expect(pauseJson.pauseReason).toBe("Investigating DNS DKIM rotation");

    // /status reports paused state, Day 6 warm-up quota (16/day), and queue counts
    await enqueueStepIfEligible(
      env.DB_EU,
      {
        domain: "sz-portable-solar.com",
        recipientEmail: "sales@sz-portable-solar.com",
        stepType: "INITIAL_CNY_AUDIT",
        subject: "Audit",
        textBody: "Body",
        scheduledFor: "2026-01-25T11:00:00.000Z",
      },
      env
    );

    const statusRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": TEST_TELEGRAM_WEBHOOK_SECRET,
        },
        body: JSON.stringify({
          message: {
            chat: { id: TEST_CRO_CHAT_ID },
            text: "/status",
          },
        }),
      }),
      {
        env,
        fetchFn: mockFetch,
        nowIso: "2026-01-25T10:05:00.000Z",
      }
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      systemPaused: boolean;
      dailyQuota: number;
      queueCounts: Record<string, number>;
    };
    expect(statusJson.systemPaused).toBe(true);
    expect(statusJson.dailyQuota).toBe(16);
    expect(statusJson.queueCounts.QUEUED).toBe(1);

    // /resume clears system_paused & pause_reason and returns active quota + weights
    const resumeRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": TEST_TELEGRAM_WEBHOOK_SECRET,
        },
        body: JSON.stringify({
          message: {
            chat: { id: TEST_CRO_CHAT_ID },
            text: "/resume",
          },
        }),
      }),
      {
        env,
        fetchFn: mockFetch,
        nowIso: "2026-01-25T10:10:00.000Z",
      }
    );
    expect(resumeRes.status).toBe(200);
    const resumeJson = (await resumeRes.json()) as {
      systemPaused: boolean;
      dailyQuota: number;
      weights: Record<string, number>;
    };
    expect(resumeJson.systemPaused).toBe(false);
    expect(resumeJson.dailyQuota).toBe(16);
    expect(resumeJson.weights).toEqual({
      EBIKE: 100,
      BALCONY_STORAGE: 100,
      PORTABLE_POWER: 100,
    });

    const finalState = await getOrInitAutonomyState(env.DB_EU, env);
    expect(finalState.system_paused).toBe(0);
    expect(finalState.pause_reason).toBeNull();
    expect(telegramReplies.length).toBe(3);
  });
});
