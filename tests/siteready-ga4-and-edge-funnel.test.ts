import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleInternalFunnelGet } from "@/app/api/internal/telemetry/funnel/handler";
import { handleTelemetryBeaconPost } from "@/app/api/telemetry/beacon/handler";
import { handleCreemWebhookPost } from "@/app/api/webhooks/creem/handler";
import { signCreemWebhookPayload } from "@/lib/creem";
import type { DppCloudflareEnv } from "@/lib/dpp/runtime";
import { evaluateFourChannelRevenueAttribution } from "@/lib/gtm/coo-autonomous-brain";
import { buildDripEmailTemplate } from "@/lib/gtm/drip-templates";
import {
  classifyEdgeFunnelTraffic,
  recordEdgeFunnelEvent,
} from "@/lib/telemetry/edge-funnel-classifier";
import {
  COOKIELESS_CONSENT_DEFAULTS,
  __resetSiteReadyFunnelDedupeForTests,
  buildCookielessGa4ConfigParams,
  buildSiteReadyGa4Dimensions,
  installCookielessGtagQueue,
  resolveActiveGa4StreamForHost,
  resolveSiteReadyGaId,
  shouldEnableSiteReadyAnalytics,
} from "@/lib/telemetry/siteready-analytics";
import { middleware } from "@/middleware";
import {
  type SqliteD1Adapter,
  clearDppTestEnv,
  installSqlBackedDppTestEnv,
} from "./helpers/dpp-sql-env";

const WORKSPACE_ROOT = path.resolve(__dirname, "..");

describe("SiteReady Isolated Cookieless GA4 + First-Party Edge Denoised Funnel + Telegram Net Report", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    __resetSiteReadyFunnelDedupeForTests();
    env = installSqlBackedDppTestEnv({
      GTM_ADMIN_TOKEN: "sr_internal_funnel_token_test_123",
      CREEM_WEBHOOK_SECRET: "whsec_siteready_mp_test_secret",
      CREEM_SKU_LOCK_79: "prod_test_lock_79",
      CREEM_SKU_SINGLE_499: "prod_test_single_499",
      CREEM_SKU_PRO_1499: "prod_test_pro_1499",
    });
  });

  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("1. enforces NEXT_PUBLIC_SITEREADY_GA_ID physical isolation, TDDDG § 25 cookieless Consent Mode v2, probe skipping, and orthogonal dimensions", () => {
    // Fallback when unset -> G-FZXLMBB5QB, still tagged with app_surface: 'siteready'
    const fallback = resolveSiteReadyGaId("");
    expect(fallback).toEqual({
      measurementId: "G-FZXLMBB5QB",
      isDedicatedStream: false,
    });

    // Dedicated stream when configured (production G-PJXS6PG6EG)
    const dedicated = resolveSiteReadyGaId("G-PJXS6PG6EG");
    expect(dedicated).toEqual({
      measurementId: "G-PJXS6PG6EG",
      isDedicatedStream: true,
    });

    // Physical stream split: SiteReady loads G-PJXS6PG6EG while legacy agiscorecard.com keeps G-FZXLMBB5QB
    expect(
      resolveActiveGa4StreamForHost({
        hostname: "siteready.agiscorecard.com",
        explicitEnvId: "G-PJXS6PG6EG",
      })
    ).toEqual({
      activeMeasurementId: "G-PJXS6PG6EG",
      owner: "siteready_dedicated",
    });
    expect(
      resolveActiveGa4StreamForHost({
        hostname: "agiscorecard.com",
        explicitEnvId: "G-PJXS6PG6EG",
      })
    ).toEqual({
      activeMeasurementId: "G-FZXLMBB5QB",
      owner: "legacy_agiscorecard_or_fallback",
    });

    // Consent Mode v2 strict cookieless defaults
    expect(COOKIELESS_CONSENT_DEFAULTS).toEqual({
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });

    const cfg = buildCookielessGa4ConfigParams({
      pathname: "/scorecard/eu-audit/rheinvolt-ebike.de",
      search:
        "?domain=rheinvolt-ebike.de&utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_battery_70&utm_content=cny_print",
      hostname: "siteready.agiscorecard.com",
      origin: "https://siteready.agiscorecard.com",
    });
    expect(cfg.client_storage).toBe("none");
    expect(cfg.allow_google_signals).toBe(false);
    expect(cfg.allow_ad_personalization_signals).toBe(false);
    expect(cfg.app_surface).toBe("siteready");
    expect(cfg.page_hostname).toBe("siteready.agiscorecard.com");
    expect(cfg.cohort_bucket).toBe("battery_70");
    expect(cfg.channel_origin).toBe("OUTREACH_EMAIL");
    expect(cfg.icp_gate).toBe("QUALIFIED");

    // AI assistant referrers (ChatGPT, Perplexity, Claude, Gemini) -> GEO_AI
    for (const aiReferer of [
      "https://chatgpt.com/c/123",
      "https://www.perplexity.ai/search/eu-battery",
      "https://claude.ai/chat/abc",
      "https://gemini.google.com/app",
    ]) {
      const geoDims = buildSiteReadyGa4Dimensions({
        pathname: "/eu-battery",
        referer: aiReferer,
        hostname: "siteready.agiscorecard.com",
      });
      expect(geoDims.channel_origin).toBe("GEO_AI");
      expect(geoDims.app_surface).toBe("siteready");
    }

    // Giant denylisted domains -> hard marked GIANT_INFO_ONLY
    for (const giant of [
      "ecoflow.com",
      "anker.com",
      "ankersolix.com",
      "sigenergy.com",
    ]) {
      const giantDims = buildSiteReadyGa4Dimensions({
        pathname: `/scorecard/eu-audit/${giant}`,
        hostname: "siteready.agiscorecard.com",
      });
      expect(giantDims.icp_gate).toBe("GIANT_INFO_ONLY");
    }

    // Probe / webdriver / statutory DPP /01/* exclusion gates
    expect(
      shouldEnableSiteReadyAnalytics({
        pathname: "/eu-battery",
        search: "?internal=1",
        webdriver: false,
      })
    ).toBe(false);
    expect(
      shouldEnableSiteReadyAnalytics({
        pathname: "/eu-battery",
        search: "",
        webdriver: true,
      })
    ).toBe(false);
    expect(
      shouldEnableSiteReadyAnalytics({
        pathname: "/01/06291041500213/21/SN001",
        search: "",
        webdriver: false,
      })
    ).toBe(false);
    expect(
      shouldEnableSiteReadyAnalytics({
        pathname: "/eu-battery",
        search: "",
        webdriver: false,
      })
    ).toBe(true);
  });

  it("2. standardizes lowercase GA4 UTMs across drip templates, outreach compiler & dispatcher while keeping 4-channel attribution double_count_delta_usd === 0", async () => {
    const batteryDrip = await buildDripEmailTemplate({
      stepType: "INITIAL_CNY_AUDIT",
      domain: "rheinvolt-ebike.de",
      recipientEmail: "b2b@rheinvolt-ebike.de",
      entityRegion: "CN_HK",
      hookAngle: "bfsg_risk",
    });
    const batteryUrl = new URL(batteryDrip.singleLinkUrl);
    expect(batteryUrl.searchParams.get("utm_source")).toBe("siteready_outreach");
    expect(batteryUrl.searchParams.get("utm_medium")).toBe("email");
    expect(batteryUrl.searchParams.get("utm_campaign")).toBe("eu_v4_battery_70");
    expect(batteryUrl.searchParams.get("utm_content")).toBe("bfsg_risk");

    const compilerMod = (await import(
      pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/compile-outreach-pack.mjs")).href
    )) as {
      buildPreCnyAuditUrl: (
        base: string,
        domain: string,
        sku: string,
        maxLen?: number,
        opts?: Record<string, string>
      ) => string;
    };
    const dispatcherMod = (await import(
      pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/auto-dispatcher.mjs")).href
    )) as {
      ensureStandardOutreachUtmInText: (
        text: string,
        opts?: Record<string, string>
      ) => string;
    };

    const compiledUrl = new URL(
      compilerMod.buildPreCnyAuditUrl(
        "https://siteready.agiscorecard.com",
        "solarbalkon-direkt.de",
        "SB-2560",
        10,
        { cohortBucket: "battery_70", hookId: "ecoback_de", medium: "email" }
      )
    );
    expect(compiledUrl.searchParams.get("utm_source")).toBe("siteready_outreach");
    expect(compiledUrl.searchParams.get("utm_medium")).toBe("email");
    expect(compiledUrl.searchParams.get("utm_campaign")).toBe("eu_v4_battery_70");
    expect(compiledUrl.searchParams.get("utm_content")).toBe("ecoback_de");

    const normalizedDispatcherBody = dispatcherMod.ensureStandardOutreachUtmInText(
      "预检通知 https://siteready.agiscorecard.com/scorecard/eu-audit/nordmode-shop.de?cohort=pure_digital&h=bfsg_risk",
      { stepType: "INITIAL_CNY_AUDIT" }
    );
    expect(normalizedDispatcherBody).toContain(
      "utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_digital_30&utm_content=bfsg_risk"
    );

    // Cross-site getecoback.com referral maps to PLAN_C_IMPORTER and preserves double_count_delta_usd === 0
    const ecobackDims = buildSiteReadyGa4Dimensions({
      pathname: "/eu-battery",
      search: "?utm_source=getecoback.com&utm_medium=referral",
      referer: "https://getecoback.com/balkonkraftwerk-speicher-rechner",
    });
    expect(ecobackDims.channel_origin).toBe("PLAN_C_IMPORTER");
    expect(ecobackDims.cohort_bucket).toBe("plan_c_importer");

    const attrSummary = evaluateFourChannelRevenueAttribution([
      {
        domain: "rheinvolt-ebike.de",
        first_touch_channel: "PLAN_A_OUTBOUND",
        last_touch_channel: "PLAN_C_IMPORTER",
        paid_79: true,
        paid_annual_sku: "PRO_UPGRADE_1420",
        paid_79_at: "2026-12-05T10:00:00.000Z",
        upgraded_annual_at: "2026-12-12T10:00:00.000Z",
      },
      {
        domain: "ecoflow.com",
        first_touch_channel: "PLAN_A_OUTBOUND",
        last_touch_channel: "PLAN_A_OUTBOUND",
        paid_annual_sku: "PRO_1499",
      },
    ]);
    expect(attrSummary.double_count_delta_usd).toBe(0);
    expect(attrSummary.excluded_enterprise_domains).toContain("ecoflow.com");
  });

  it("3. denoises SafeLinks/HEAD/post-send Cloud ASNs/probes/giants, avoids full-table scans via date indexes, and reports Creem Webhook GA4 MP purchase", async () => {
    const nowIso = "2026-12-13T08:00:00.000Z";
    const sent45sAgo = "2026-12-13T07:59:15.000Z";

    // Seed a recently dispatched outreach email 45s ago for post-send Cloud ASN prefetch detection
    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status, sent_at)
       VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Test', 'Test https://siteready.agiscorecard.com', ?, 'SENT', ?)`
    )
      .bind("q_asn_1", "rheinvolt-ebike.de", "b2b@rheinvolt-ebike.de", sent45sAgo, sent45sAgo)
      .run();

    // (a) SafeLinks UA -> email_scanner_prefetch
    expect(
      classifyEdgeFunnelTraffic({
        method: "GET",
        headers: new Headers({
          "user-agent": "Mozilla/5.0 (Windows NT 10.0) Microsoft Office/16.0 SafeLinks",
        }),
        pathname: "/scorecard/eu-audit/rheinvolt-ebike.de",
      }).trafficClass
    ).toBe("email_scanner_prefetch");

    // (b) Middleware HEAD preflight -> recorded as email_scanner_prefetch
    await middleware(
      new NextRequest(
        "https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-ebike.de?utm_source=siteready_outreach&utm_medium=email",
        { method: "HEAD" }
      )
    );

    // (c) Post-send AWS ASN (16509) within 45s of dispatch -> email_scanner_prefetch (never human_icp_buyer!)
    const cloudAsnRes = await recordEdgeFunnelEvent(env.DB_EU, {
      eventName: "sr_audit_viewed",
      method: "GET",
      headers: new Headers({ "user-agent": "Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36" }),
      pathname: "/scorecard/eu-audit/rheinvolt-ebike.de",
      search: "?utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_battery_70",
      asn: 16509,
      asOrganization: "Amazon.com, Inc.",
      nowIso,
    });
    expect(cloudAsnRes.trafficClass).toBe("email_scanner_prefetch");
    expect(cloudAsnRes.scannerReason).toContain("cloud_asn_post_send");

    // (d) Internal probe header & example.com -> ci_or_internal_probe
    const probeRes = await handleTelemetryBeaconPost(
      new Request("https://siteready.agiscorecard.com/api/telemetry/beacon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-SiteReady-Internal-Probe": "1",
        },
        body: JSON.stringify({
          event_name: "sr_audit_viewed",
          pathname: "/scorecard/eu-audit/example.com",
        }),
      }),
      { env, nowIso }
    );
    expect(probeRes.status).toBe(202);
    expect(((await probeRes.json()) as { traffic_class: string }).traffic_class).toBe(
      "ci_or_internal_probe"
    );

    // (e) Giant Negative ICP domain -> giant_negative_icp
    const giantRes = await handleTelemetryBeaconPost(
      new Request("https://siteready.agiscorecard.com/api/telemetry/beacon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event_name: "sr_audit_viewed",
          pathname: "/scorecard/eu-audit/ecoflow.com",
        }),
      }),
      { env, nowIso }
    );
    expect(((await giantRes.json()) as { traffic_class: string }).traffic_class).toBe(
      "giant_negative_icp"
    );

    // (f) Real human SMB buyer funnel events across battery_70, digital_30, plan_c_importer, and GEO_AI
    for (const ev of [
      {
        event_name: "sr_audit_viewed",
        pathname: "/scorecard/eu-audit/rheinvolt-ebike.de",
        cohort_bucket: "battery_70",
        channel_origin: "OUTREACH_EMAIL",
      },
      {
        event_name: "sr_audit_engaged",
        pathname: "/scorecard/eu-audit/rheinvolt-ebike.de",
        cohort_bucket: "battery_70",
        channel_origin: "OUTREACH_EMAIL",
        pointer_moves: 12,
      },
      {
        event_name: "sr_pricing_cta_clicked",
        pathname: "/scorecard/eu-audit/rheinvolt-ebike.de",
        cohort_bucket: "battery_70",
        channel_origin: "OUTREACH_EMAIL",
        tier_usd: 79,
        sku_code: "LOCK_79",
        explicit_click: true,
      },
      {
        event_name: "sr_pricing_cta_clicked",
        pathname: "/eu-battery",
        cohort_bucket: "plan_c_importer",
        channel_origin: "PLAN_C_IMPORTER",
        tier_usd: 1499,
        sku_code: "PRO_1499",
        explicit_click: true,
      },
      {
        event_name: "sr_checkout_started",
        pathname: "/eu-battery",
        cohort_bucket: "battery_70",
        channel_origin: "OUTREACH_EMAIL",
        tier_usd: 79,
        sku_code: "LOCK_79",
        explicit_click: true,
      },
      {
        event_name: "sr_audit_viewed",
        pathname: "/scorecard/eu-audit/nordmode-shop.de",
        cohort_bucket: "digital_30",
        channel_origin: "OUTREACH_EMAIL",
      },
      {
        event_name: "sr_audit_viewed",
        pathname: "/eu-battery",
        referer: "https://chatgpt.com/c/eu-dpp",
        cohort_bucket: "battery_70",
        channel_origin: "GEO_AI",
      },
    ]) {
      const bRes = await handleTelemetryBeaconPost(
        new Request("https://siteready.agiscorecard.com/api/telemetry/beacon", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
          },
          body: JSON.stringify(ev),
        }),
        { env, nowIso }
      );
      expect(bRes.headers.get("set-cookie")).toBeNull();
      const bJson = (await bRes.json()) as { traffic_class: string };
      expect(bJson.traffic_class).toBe("human_icp_buyer");
    }

    // (g) Creem Webhook verified HMAC-SHA256 -> writes sr_purchase_paid + fires GA4 MP `purchase`
    const mpCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("google-analytics.com/mp/collect")) {
        mpCalls.push({
          url,
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
      }
      return new Response(null, { status: 204 });
    };

    const webhookPayload = JSON.stringify({
      id: "evt_creem_lock79_mp_001",
      eventType: "checkout.completed",
      object: {
        id: "ch_lock79_001",
        product: "prod_test_lock_79",
        order: { id: "ord_lock79_001", amount_paid: 7900, currency: "USD" },
        metadata: {
          dpp_sku: "LOCK_79",
          lead_domain: "rheinvolt-ebike.de",
          cohort_bucket: "battery_70",
          channel_origin: "OUTREACH_EMAIL",
          utm_source: "siteready_outreach",
          utm_medium: "email",
          utm_campaign: "eu_v4_battery_70",
          utm_content: "cny_print",
        },
      },
    });
    const sig = signCreemWebhookPayload(webhookPayload, "whsec_siteready_mp_test_secret");

    const whRes = await handleCreemWebhookPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/creem", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "creem-signature": sig,
        },
        body: webhookPayload,
      }),
      {
        env: {
          ...env,
          NEXT_PUBLIC_SITEREADY_GA_ID: "G-SR99887766",
          GA4_MP_API_SECRET: "mp_sec_siteready_isolated",
        },
        fetchFn: mockFetch,
      }
    );
    expect(whRes.status).toBe(200);
    expect(mpCalls).toHaveLength(1);
    expect(mpCalls[0]!.url).toContain(
      "https://www.google-analytics.com/mp/collect?measurement_id=G-SR99887766&api_secret=mp_sec_siteready_isolated"
    );
    const mpEvents = mpCalls[0]!.body.events as Array<{
      name: string;
      params: Record<string, unknown>;
    }>;
    expect(mpEvents[0]?.name).toBe("purchase");
    expect(mpEvents[0]?.params.transaction_id).toBe("ord_lock79_001");
    expect(mpEvents[0]?.params.value).toBe(79);
    expect(mpEvents[0]?.params.currency).toBe("USD");
    expect(mpEvents[0]?.params.app_surface).toBe("siteready");
    expect(mpEvents[0]?.params.cohort_bucket).toBe("battery_70");
    expect(mpEvents[0]?.params.channel_origin).toBe("OUTREACH_EMAIL");

    // (h) Verify SQLite EXPLAIN QUERY PLAN uses date-prefixed composite index (zero full-table scan)
    const sqliteAdapter = env.DB_EU as unknown as SqliteD1Adapter;
    const planRows = sqliteAdapter.sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT cohort_bucket, channel_origin, event_name, tier_usd, COUNT(*)
         FROM sr_edge_funnel_events
         WHERE event_day >= '2026-12-07' AND traffic_class = 'human_icp_buyer' AND icp_gate = 'QUALIFIED'
         GROUP BY cohort_bucket, channel_origin, event_name, tier_usd`
      )
      .all() as Array<{ detail?: string }>;
    const planText = planRows.map((r) => String(r.detail ?? "")).join(" | ");
    expect(planText).toContain("USING INDEX idx_sr_edge_funnel_day_");
    expect(planText).not.toMatch(/\bSCAN sr_edge_funnel_events\b/);

    // (i) Verify GET /api/internal/telemetry/funnel?days=7 Bearer auth + 4-slice breakdown + 6-line Telegram report
    const unauthRes = await handleInternalFunnelGet(
      new Request("https://siteready.agiscorecard.com/api/internal/telemetry/funnel?days=7"),
      { env, nowIso }
    );
    expect(unauthRes.status).toBe(401);

    const authedRes = await handleInternalFunnelGet(
      new Request("https://siteready.agiscorecard.com/api/internal/telemetry/funnel?days=7", {
        headers: { Authorization: "Bearer sr_internal_funnel_token_test_123" },
      }),
      { env, nowIso }
    );
    expect(authedRes.status).toBe(200);
    expect(authedRes.headers.get("set-cookie")).toBeNull();

    const summary = (await authedRes.json()) as {
      filtered_noise: {
        email_scanner_prefetch: number;
        giant_negative_icp: number;
        ci_or_internal_probe: number;
      };
      totals: {
        outreach_sent: number;
        email_gateway_prescan: number;
        sr_audit_viewed: number;
        sr_audit_engaged: number;
        sr_pricing_cta_clicked: {
          total: number;
          tier_79: number;
          tier_499: number;
          tier_1499: number;
        };
        sr_checkout_started: number;
        sr_purchase_paid: number;
        creem_paid_usd: number;
      };
      cohorts: {
        battery_70: { sr_audit_viewed: number; creem_paid_usd: number };
        digital_30: { sr_audit_viewed: number };
        plan_c_importer: { sr_pricing_cta_clicked: number };
        geo_ai: { sr_audit_viewed: number };
      };
      six_line_report: { lines: string[]; text: string; markdown: string };
    };

    expect(summary.filtered_noise.email_scanner_prefetch).toBe(2); // HEAD + AWS post-send ASN
    expect(summary.filtered_noise.giant_negative_icp).toBe(1); // ecoflow.com
    expect(summary.filtered_noise.ci_or_internal_probe).toBe(1); // internal probe
    expect(summary.totals.outreach_sent).toBe(1);
    expect(summary.totals.sr_audit_viewed).toBe(3); // battery_70 + digital_30 + geo_ai
    expect(summary.totals.sr_audit_engaged).toBe(1);
    expect(summary.totals.sr_pricing_cta_clicked.total).toBe(2);
    expect(summary.totals.sr_pricing_cta_clicked.tier_79).toBe(1);
    expect(summary.totals.sr_pricing_cta_clicked.tier_1499).toBe(1);
    expect(summary.totals.sr_checkout_started).toBe(1);
    expect(summary.totals.sr_purchase_paid).toBe(1);
    expect(summary.totals.creem_paid_usd).toBe(79);
    expect(summary.cohorts.battery_70.sr_audit_viewed).toBe(1);
    expect(summary.cohorts.battery_70.creem_paid_usd).toBe(79);
    expect(summary.cohorts.digital_30.sr_audit_viewed).toBe(1);
    expect(summary.cohorts.plan_c_importer.sr_pricing_cta_clicked).toBe(1);
    expect(summary.cohorts.geo_ai.sr_audit_viewed).toBe(1);
    expect(summary.six_line_report.lines).toHaveLength(6);
    expect(summary.six_line_report.text).toContain("SiteReady 7日净漏斗（已剔除沙箱/机房/巨头）");
    expect(summary.six_line_report.text).toContain("Creem 实收 USD: $79");

    // (j) Verify daily-funnel-digest.mjs writes the 6-line net funnel to $GITHUB_STEP_SUMMARY and Telegram digestText
    const tmpSummaryFile = path.join(
      os.tmpdir(),
      `sr-step-summary-${Date.now()}-${Math.random().toString(16).slice(2)}.md`
    );
    const prevSummary = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = tmpSummaryFile;
    try {
      const digestMod = (await import(
        pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/daily-funnel-digest.mjs")).href
      )) as {
        runDailyFunnelDigest: (opts: Record<string, unknown>) => Promise<{
          digestText: string;
        }>;
      };
      const digestOut = await digestMod.runDailyFunnelDigest({
        slot: "evening-ic",
        dryRun: true,
        telemetryData: {
          cumulative: [],
          edge_net_funnel_7d: summary,
        },
      });
      expect(digestOut.digestText).toContain("SiteReady 7日净漏斗（已剔除沙箱/机房/巨头）");
      expect(digestOut.digestText).toContain("网关预扫(到信信号): 1 -> 2");
      const writtenSummary = fs.readFileSync(tmpSummaryFile, "utf8");
      expect(writtenSummary).toContain("SiteReady 7日净漏斗（已剔除沙箱/机房/巨头）");
      expect(writtenSummary).toContain("Creem 实收 USD: $79");
    } finally {
      if (prevSummary === undefined) delete process.env.GITHUB_STEP_SUMMARY;
      else process.env.GITHUB_STEP_SUMMARY = prevSummary;
      fs.rmSync(tmpSummaryFile, { force: true });
    }
  });

  it("5. pushes [object Arguments] to window.dataLayer and relays human page_view via Edge GA4 MP without cookies or D1 bloat", async () => {
    // (a) gtag.js ignores plain JS Arrays in dataLayer; assert authentic `[object Arguments]`
    const fakeWin: { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void } = {};
    const gtag = installCookielessGtagQueue(fakeWin);
    gtag("consent", "default", { ...COOKIELESS_CONSENT_DEFAULTS });
    gtag("config", "G-PJXS6PG6EG", { client_storage: "none" });
    expect(fakeWin.dataLayer).toHaveLength(2);
    expect(Object.prototype.toString.call(fakeWin.dataLayer?.[0])).toBe("[object Arguments]");
    expect(Array.isArray(fakeWin.dataLayer?.[0])).toBe(false);

    // (b) Edge beacon relays verified human `page_view` to GA4 MP with session_id + engagement_time_msec
    const mpEnv = {
      ...env,
      NEXT_PUBLIC_SITEREADY_GA_ID: "G-PJXS6PG6EG",
      GA4_MP_API_SECRET: "test_mp_secret_fixture_only",
    };
    const mpCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      mpCalls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(null, { status: 204 });
    };

    const humanPvRes = await handleTelemetryBeaconPost(
      new Request("https://siteready.agiscorecard.com/api/telemetry/beacon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1",
          "CF-IPCountry": "DE",
        },
        body: JSON.stringify({
          event_name: "page_view",
          pathname: "/",
          page_title: "SiteReady AI — Website AI Agent Readiness & EU Compliance Checker",
          referer: "https://chatgpt.com/c/siteready",
        }),
      }),
      { env: mpEnv, nowIso: "2026-12-13T10:00:00.000Z", fetchFn: mockFetch }
    );
    expect(humanPvRes.status).toBe(202);
    expect(humanPvRes.headers.get("set-cookie")).toBeNull();
    const pvJson = (await humanPvRes.json()) as {
      accepted: boolean;
      ga4_mp_relayed: boolean;
      traffic_class: string;
      channel_origin: string;
    };
    expect(pvJson.accepted).toBe(true);
    expect(pvJson.ga4_mp_relayed).toBe(true);
    expect(pvJson.traffic_class).toBe("human_icp_buyer");
    expect(pvJson.channel_origin).toBe("GEO_AI");
    expect(mpCalls).toHaveLength(1);
    expect(mpCalls[0].url).toContain(
      "https://www.google-analytics.com/mp/collect?measurement_id=G-PJXS6PG6EG&api_secret=test_mp_secret_fixture_only"
    );
    const ev0 = (mpCalls[0].body.events as Array<{ name: string; params: Record<string, unknown> }>)[0];
    expect(ev0.name).toBe("page_view");
    expect(ev0.params.app_surface).toBe("siteready");
    expect(ev0.params.channel_origin).toBe("GEO_AI");
    expect(ev0.params.icp_gate).toBe("QUALIFIED");
    expect(typeof ev0.params.session_id).toBe("number");
    expect(ev0.params.engagement_time_msec).toBe(100);

    // (c) Email scanner / crawler `page_view` MUST NOT be relayed to GA4 MP
    const botPvRes = await handleTelemetryBeaconPost(
      new Request("https://siteready.agiscorecard.com/api/telemetry/beacon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)",
        },
        body: JSON.stringify({
          event_name: "page_view",
          pathname: "/",
        }),
      }),
      { env: mpEnv, nowIso: "2026-12-13T10:00:05.000Z", fetchFn: mockFetch }
    );
    const botJson = (await botPvRes.json()) as { ga4_mp_relayed: boolean; traffic_class: string };
    expect(botJson.ga4_mp_relayed).toBe(false);
    expect(botJson.traffic_class).toBe("email_scanner_prefetch");
    expect(mpCalls).toHaveLength(1);
  });
});
