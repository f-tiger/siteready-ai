import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleGtmTelemetryGet,
  handleGtmTelemetryPost,
} from "@/app/api/internal/gtm-telemetry/handler";
import { handleIntentPingPost } from "@/app/api/scorecard/intent-ping/handler";
import { handleTelegramOpsPost } from "@/app/api/webhooks/telegram-ops/handler";
import type { D1DatabaseLike, DppCloudflareEnv } from "@/lib/dpp/runtime";
import { buildDripEmailTemplate } from "@/lib/gtm/drip-templates";
import { GTM_OPS_CONFIG_KV_KEY } from "@/lib/gtm/ops-mutation-bounds";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const WORKSPACE_ROOT = path.resolve(__dirname, "..");
const COO_SCRIPT_PATH = path.join(WORKSPACE_ROOT, "tools/gtm/run-autonomous-coo.mjs");
const COO_WORKFLOW_PATH = path.join(
  WORKSPACE_ROOT,
  ".github/workflows/autonomous-coo-cron.yml"
);

interface BuiltCooReceipt {
  text: string;
  charCount: number;
  replyMarkup?: {
    inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
  };
}

interface AutonomousCooReport {
  ok: boolean;
  mode: "daily" | "sunday";
  cadence: "DAILY_AUTO" | "SUNDAY_AUTO";
  dryRun: boolean;
  nowIso: string;
  decisionId: string;
  revertedDecisionId: string | null;
  actionStatus:
    | "AUTO_COMMITTED"
    | "HOLD_SAMPLE_OR_COOLDOWN"
    | "HOLD_FOUNDER_LOCKED"
    | "AUTO_REVERTED_REGRESSION";
  engineUsed: string;
  telemetrySource: string;
  bottleneckStage: string;
  redTeamFinding: string;
  cooRationale: string;
  mutation: {
    active_hook_weights?: { cny_print: number; bfsg_risk: number; ecoback_de: number };
    vertical_quota_weights?: {
      EBIKE: number;
      BALCONY_STORAGE: number;
      PORTABLE_POWER: number;
    };
    cta_79_microcopy_id?: string;
    warm_nudge_delay_mins?: number;
    seasonal_phase_mode?: string;
  };
  appliedDiff: Record<string, { from: unknown; to: unknown }>;
  nextOptionalPlanCmd: string | null;
  metrics: {
    sent7d: number;
    humanViews7d: number;
    microConversions7d: number;
    netRevenue24hUsd: number;
    netRevenue7dUsd: number;
    unpaidWarmLeadsCount: number;
  };
  config: {
    active_hook_weights: { cny_print: number; bfsg_risk: number; ecoback_de: number };
    vertical_quota_weights: {
      EBIKE: number;
      BALCONY_STORAGE: number;
      PORTABLE_POWER: number;
    };
    cta_79_microcopy_id: string;
    warm_nudge_delay_mins: number;
    seasonal_phase_mode: string;
    manual_lock_until: string | null;
  };
  receipt: BuiltCooReceipt;
  telegram: { sent: boolean; status?: number; reason?: string };
}

interface AutonomousCooModule {
  COO_PROBE_USER_AGENT: string;
  CTA_79_MICROCOPY_IDS: readonly string[];
  DEFAULT_GTM_OPS_CONFIG: {
    active_hook_weights: { cny_print: number; bfsg_risk: number; ecoback_de: number };
    vertical_quota_weights: {
      EBIKE: number;
      BALCONY_STORAGE: number;
      PORTABLE_POWER: number;
    };
    cta_79_microcopy_id: string;
    warm_nudge_delay_mins: number;
    seasonal_phase_mode: string;
  };
  runAutonomousCoo: (options?: Record<string, unknown>) => Promise<AutonomousCooReport>;
  readOpsConfigFromDb: (
    db: D1DatabaseLike,
    nowIso?: string
  ) => Promise<AutonomousCooReport["config"] & { rows: Record<string, Record<string, unknown>> }>;
  undoCooDecisionInDb: (
    db: D1DatabaseLike,
    decisionId: string,
    options?: { nowIso?: string; actor?: string }
  ) => Promise<{
    ok: boolean;
    decisionId: string | null;
    restoredKeys: string[];
    config: AutonomousCooReport["config"];
  }>;
}

async function loadCooRunner(): Promise<AutonomousCooModule> {
  return (await import(pathToFileURL(COO_SCRIPT_PATH).href)) as AutonomousCooModule;
}

async function seedSmbFunnelCohort(
  db: D1DatabaseLike,
  params: {
    prefix: string;
    subVertical: "EBIKE" | "BALCONY_STORAGE" | "PORTABLE_POWER";
    hook: "cny_print" | "bfsg_risk" | "ecoback_de";
    count: number;
    views: number;
    micro: number;
    paid79: number;
    paidAnnual?: number;
    annualRevenueUsd?: number;
    timestampIso: string;
  }
) {
  const paidAnnual = params.paidAnnual ?? 0;
  for (let i = 1; i <= params.count; i += 1) {
    const domain = `${params.prefix}-${i}.de`;
    let status = "SENT";
    if (i <= paidAnnual) {
      status = "PAID_ANNUAL";
    } else if (i <= paidAnnual + params.paid79) {
      status = "PAID_79";
    } else if (i <= params.micro) {
      status = "SAMPLE_DOWNLOADED";
    } else if (i <= params.views) {
      status = "WARM_VISITED";
    }

    const snapshot = JSON.stringify({
      hook_key: params.hook,
      ...(status === "PAID_ANNUAL" && params.annualRevenueUsd !== undefined
        ? { revenue_usd: params.annualRevenueUsd }
        : {}),
    });

    await db
      .prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, legal_entity, entity_region, sub_vertical,
          contact_email, email_role, flagship_sku, wcag_critical_count,
          mx_valid, audit_snapshot_json, audit_live_verified,
          outreach_channel, outreach_status, created_at, updated_at
        ) VALUES (?, ?, ?, 'CN_HK', ?, ?, 'compliance', 'BATT-2027', 3, 1, ?, 1, 'EMAIL_AND_LINKEDIN', ?, ?, ?)`
      )
      .bind(
        domain,
        `SMB ${params.prefix} ${i}`,
        `Shenzhen ${params.prefix} Co., Ltd.`,
        params.subVertical,
        `compliance@${domain}`,
        snapshot,
        status,
        params.timestampIso,
        params.timestampIso
      )
      .run();

    await db
      .prepare(
        `INSERT INTO gtm_send_queue (
          queue_id, domain, recipient_email, step_type, subject, text_body,
          scheduled_for, sent_at, provider_msg_id, status, created_at
        ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', ?, ?, ?, ?, ?, 'SENT', ?)`
      )
      .bind(
        `q_${params.prefix}_${i}`,
        domain,
        `compliance@${domain}`,
        `[${params.hook}] EU Battery Readiness ${domain}`,
        `https://siteready.agiscorecard.com/scorecard/eu-audit/${domain}?hook=${params.hook}`,
        params.timestampIso,
        params.timestampIso,
        `msg_${params.prefix}_${i}`,
        params.timestampIso
      )
      .run();

    if (i <= params.views) {
      await db
        .prepare(
          `INSERT INTO gtm_intent_events (
            event_id, domain, event_type, country_code, session_hash, created_at
          ) VALUES (?, ?, 'HUMAN_DWELL_20S', 'DE', ?, ?)`
        )
        .bind(`ev_dwell_${params.prefix}_${i}`, domain, `s_${params.prefix}_${i}`, params.timestampIso)
        .run();
    }
    if (i <= params.micro) {
      await db
        .prepare(
          `INSERT INTO gtm_intent_events (
            event_id, domain, event_type, country_code, session_hash, created_at
          ) VALUES (?, ?, 'SAMPLE_CMYK_DOWNLOAD', 'DE', ?, ?)`
        )
        .bind(`ev_sample_${params.prefix}_${i}`, domain, `s_${params.prefix}_${i}`, params.timestampIso)
        .run();
      await db
        .prepare(
          `INSERT INTO gtm_intent_events (
            event_id, domain, event_type, country_code, session_hash, created_at
          ) VALUES (?, ?, 'CHECKOUT_79_CLICK', 'DE', ?, ?)`
        )
        .bind(`ev_chk_${params.prefix}_${i}`, domain, `s_${params.prefix}_${i}`, params.timestampIso)
        .run();
    }
  }
}

describe("Round-5 Track Z3: Unattended Daily/Sunday Autonomous COO E2E Cycle", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    env = installSqlBackedDppTestEnv();
  });

  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("1. Daily COO (--mode daily) auto-commits winning hook weights, CTA microcopy & nudge delay, snapshots previous_value_json, and emits <750 char FYI receipt with coo_undo:<decision_id>", async () => {
    const coo = await loadCooRunner();
    const nowIso = "2026-12-20T14:05:00.000Z";
    const recentIso = "2026-12-19T12:00:00.000Z";

    // Below sample threshold (<30 sends / <15 views) -> HOLD_SAMPLE_OR_COOLDOWN
    await seedSmbFunnelCohort(env.DB_EU, {
      prefix: "small-batch",
      subVertical: "EBIKE",
      hook: "cny_print",
      count: 12,
      views: 5,
      micro: 2,
      paid79: 0,
      timestampIso: recentIso,
    });

    const holdReport = await coo.runAutonomousCoo({
      mode: "daily",
      db: env.DB_EU,
      nowIso,
      dryRun: true,
    });
    expect(holdReport.actionStatus).toBe("HOLD_SAMPLE_OR_COOLDOWN");
    expect(holdReport.receipt.text).toContain("[样本积累中/维持原判]");
    expect(holdReport.receipt.charCount).toBeLessThan(750);
    expect(holdReport.receipt.replyMarkup).toBeUndefined();

    // Cross sample threshold (>=30 sends, >=15 human views) with bfsg_risk outperforming
    await seedSmbFunnelCohort(env.DB_EU, {
      prefix: "nordkraft-power",
      subVertical: "PORTABLE_POWER",
      hook: "bfsg_risk",
      count: 16,
      views: 10,
      micro: 7,
      paid79: 3,
      paidAnnual: 1,
      annualRevenueUsd: 499,
      timestampIso: recentIso,
    });
    await seedSmbFunnelCohort(env.DB_EU, {
      prefix: "rhein-speicher",
      subVertical: "BALCONY_STORAGE",
      hook: "ecoback_de",
      count: 8,
      views: 3,
      micro: 1,
      paid79: 0,
      timestampIso: recentIso,
    });

    // Inject enterprise Negative ICP trap rows into DB to prove they are unconditionally ignored
    for (const trapDomain of ["ecoflow.com", "ankersolix.com", "sigenergy.com"]) {
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, legal_entity, entity_region, sub_vertical,
          outreach_channel, outreach_status, created_at, updated_at
        ) VALUES (?, 'Enterprise Trap 思格', 'Trap Corp', 'CN_HK', 'BALCONY_STORAGE', 'BLOCKED', 'PAID_ANNUAL', ?, ?)`
      )
        .bind(trapDomain, recentIso, recentIso)
        .run();
    }

    const telegramCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockTelegramFetch: typeof fetch = async (input, init) => {
      telegramCalls.push({
        url: String(input),
        body: JSON.parse(String(init?.body || "{}")),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const dailyReport = await coo.runAutonomousCoo({
      mode: "daily",
      db: env.DB_EU,
      nowIso,
      dryRun: false,
      telegramBotToken: "123456:TEST_BOT_TOKEN",
      telegramChatId: "-100987654321",
      telegramFetchFn: mockTelegramFetch,
    });

    expect(dailyReport.ok).toBe(true);
    expect(dailyReport.cadence).toBe("DAILY_AUTO");
    expect(dailyReport.actionStatus).toBe("AUTO_COMMITTED");
    expect(dailyReport.nextOptionalPlanCmd).toBeNull();

    // Enterprise traps were excluded ($79 * 3 + $499 = $736, NOT + 3 * $1499!)
    expect(dailyReport.metrics.netRevenue7dUsd).toBe(736);

    // Winning hook weights sum strictly to 100, each >= 10, with bfsg_risk leading
    const hw = dailyReport.config.active_hook_weights;
    expect(hw.cny_print + hw.bfsg_risk + hw.ecoback_de).toBe(100);
    expect(hw.cny_print).toBeGreaterThanOrEqual(10);
    expect(hw.bfsg_risk).toBeGreaterThanOrEqual(10);
    expect(hw.ecoback_de).toBeGreaterThanOrEqual(10);
    expect(hw.bfsg_risk).toBeGreaterThan(hw.cny_print);

    // Bounded CTA microcopy enum & warm nudge delay [90..150], vertical weights untouched in daily mode
    expect(coo.CTA_79_MICROCOPY_IDS).toContain(dailyReport.config.cta_79_microcopy_id);
    expect(dailyReport.config.warm_nudge_delay_mins).toBeGreaterThanOrEqual(90);
    expect(dailyReport.config.warm_nudge_delay_mins).toBeLessThanOrEqual(150);
    expect(dailyReport.config.vertical_quota_weights).toEqual({
      EBIKE: 100,
      BALCONY_STORAGE: 100,
      PORTABLE_POWER: 100,
    });

    // Verify previous_value_json was snapshotted in gtm_ops_config
    const storedConfig = await coo.readOpsConfigFromDb(env.DB_EU, nowIso);
    expect(storedConfig.rows.active_hook_weights.previous_value_json).toBe(
      JSON.stringify(coo.DEFAULT_GTM_OPS_CONFIG.active_hook_weights)
    );

    // Verify < 750 char FYI Telegram receipt with zero approval prompts & coo_undo:<decision_id> button
    expect(dailyReport.receipt.text).toContain("[自动调优已生效]");
    expect(dailyReport.receipt.text.length).toBeLessThan(750);
    expect(dailyReport.receipt.charCount).toBeLessThan(750);
    expect(dailyReport.receipt.text).not.toMatch(/请审批|请确认|please approve|waiting for approval/i);

    const button = dailyReport.receipt.replyMarkup?.inline_keyboard?.[0]?.[0];
    expect(button?.text).toBe("↩️ 撤销本次变更");
    expect(button?.callback_data).toBe(`coo_undo:${dailyReport.decisionId}`);
    expect(Buffer.byteLength(button?.callback_data ?? "", "utf8")).toBeLessThanOrEqual(64);

    expect(telegramCalls).toHaveLength(1);
    expect(telegramCalls[0].body.chat_id).toBe("-100987654321");
    expect(telegramCalls[0].body.reply_markup).toEqual(dailyReport.receipt.replyMarkup);
  });

  it("2. Sunday Deep Strategic COO (--mode sunday) rebalances vertical_quota_weights (>=15 floor), caps post-2027-01-18 cny_print <= 15, and attaches <12-line /plan snippet when 7d revenue < $1,500", async () => {
    const coo = await loadCooRunner();
    const postJan18Now = "2027-01-24T13:00:00.000Z";
    const recentIso = "2027-01-22T10:00:00.000Z";

    // High-ACV BALCONY_STORAGE outperforms while PORTABLE_POWER has 0 conversions (must keep >= 15 floor!)
    await seedSmbFunnelCohort(env.DB_EU, {
      prefix: "balkonvolt-de",
      subVertical: "BALCONY_STORAGE",
      hook: "ecoback_de",
      count: 14,
      views: 9,
      micro: 6,
      paid79: 3,
      paidAnnual: 1,
      annualRevenueUsd: 420,
      timestampIso: recentIso,
    });
    await seedSmbFunnelCohort(env.DB_EU, {
      prefix: "velorhein-bike",
      subVertical: "EBIKE",
      hook: "cny_print",
      count: 14,
      views: 6,
      micro: 2,
      paid79: 1,
      timestampIso: recentIso,
    });
    await seedSmbFunnelCohort(env.DB_EU, {
      prefix: "campstrom-box",
      subVertical: "PORTABLE_POWER",
      hook: "bfsg_risk",
      count: 8,
      views: 1,
      micro: 0,
      paid79: 0,
      timestampIso: recentIso,
    });

    const sundayReport = await coo.runAutonomousCoo({
      mode: "sunday",
      db: env.DB_EU,
      nowIso: postJan18Now,
      dryRun: true,
    });

    expect(sundayReport.ok).toBe(true);
    expect(sundayReport.cadence).toBe("SUNDAY_AUTO");
    expect(sundayReport.actionStatus).toBe("AUTO_COMMITTED");

    // 1) Post-2027-01-18 seasonality pivot strictly caps cny_print <= 15 and sums to 100
    const hw = sundayReport.config.active_hook_weights;
    expect(hw.cny_print).toBeGreaterThanOrEqual(10);
    expect(hw.cny_print).toBeLessThanOrEqual(15);
    expect(hw.cny_print + hw.bfsg_risk + hw.ecoback_de).toBe(100);
    expect(sundayReport.config.seasonal_phase_mode).toBe("POST_JAN18_TRANSIT_AND_BFSG");

    // 2) Vertical quota weights rebalanced toward BALCONY_STORAGE while preserving >= 15 floor on all verticals
    const vw = sundayReport.config.vertical_quota_weights;
    expect(vw.BALCONY_STORAGE).toBeGreaterThan(vw.EBIKE);
    expect(vw.BALCONY_STORAGE).toBeLessThanOrEqual(150);
    expect(vw.EBIKE).toBeGreaterThanOrEqual(15);
    expect(vw.PORTABLE_POWER).toBeGreaterThanOrEqual(15);

    // 3) 7d revenue ($736) < $1,500 -> attaches < 12-line copy-pasteable /plan snippet with zero enterprise names
    expect(sundayReport.metrics.netRevenue7dUsd).toBe(736);
    expect(sundayReport.nextOptionalPlanCmd).not.toBeNull();
    const planText = String(sundayReport.nextOptionalPlanCmd);
    expect(planText.startsWith("/plan ")).toBe(true);
    expect(planText.split("\n").length).toBeLessThan(12);
    expect(planText).not.toMatch(/ecoflow|anker|sigenergy|思格|jackery|bluetti|zendure/i);

    // Receipt remains strictly < 750 chars even with Sunday diff + /plan block
    expect(sundayReport.receipt.text.length).toBeLessThan(750);
    expect(sundayReport.receipt.charCount).toBeLessThan(750);
    expect(sundayReport.receipt.text).toContain("[自动调优已生效]");
  });

  it("3. End-to-end /undo (coo_undo:<decision_id>), Founder Manual Lock, 48h Cooldown, and Regression Watchdog Auto-Rollback cleanly restore previous_value_json", async () => {
    const coo = await loadCooRunner();
    const commitTime = "2026-12-15T13:00:00.000Z";
    const recentIso = "2026-12-14T10:00:00.000Z";

    await seedSmbFunnelCohort(env.DB_EU, {
      prefix: "bayern-speicher",
      subVertical: "BALCONY_STORAGE",
      hook: "ecoback_de",
      count: 20,
      views: 12,
      micro: 8,
      paid79: 2,
      paidAnnual: 2,
      annualRevenueUsd: 1499,
      timestampIso: recentIso,
    });
    await seedSmbFunnelCohort(env.DB_EU, {
      prefix: "elbe-rad",
      subVertical: "EBIKE",
      hook: "cny_print",
      count: 14,
      views: 6,
      micro: 2,
      paid79: 0,
      timestampIso: recentIso,
    });

    // Weekly revenue = $3,156 >= $1,500 -> Sunday commits all 5 bounded config keys & omits /plan
    const firstCommit = await coo.runAutonomousCoo({
      mode: "sunday",
      db: env.DB_EU,
      nowIso: commitTime,
      dryRun: true,
    });
    expect(firstCommit.actionStatus).toBe("AUTO_COMMITTED");
    expect(firstCommit.nextOptionalPlanCmd).toBeNull();
    expect(firstCommit.config.active_hook_weights).not.toEqual(
      coo.DEFAULT_GTM_OPS_CONFIG.active_hook_weights
    );
    expect(firstCommit.config.vertical_quota_weights).not.toEqual(
      coo.DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights
    );

    // 3a) Cooldown check: 12h later (<48h) and 0 new human views (<20) -> HOLD_SAMPLE_OR_COOLDOWN
    const cooldownCheck = await coo.runAutonomousCoo({
      mode: "daily",
      db: env.DB_EU,
      nowIso: "2026-12-16T01:00:00.000Z",
      dryRun: true,
    });
    expect(cooldownCheck.actionStatus).toBe("HOLD_SAMPLE_OR_COOLDOWN");
    expect(cooldownCheck.receipt.text).toContain("[样本积累中/维持原判]");

    // 3b) Regression Watchdog check: +24 new human views with 0 new micro-conversions (>=45% drop) -> AUTO_REVERTED_REGRESSION
    for (let i = 1; i <= 24; i += 1) {
      await env.DB_EU.prepare(
        `INSERT INTO gtm_intent_events (
          event_id, domain, event_type, country_code, session_hash, created_at
        ) VALUES (?, ?, 'HUMAN_DWELL_20S', 'DE', ?, '2026-12-16T08:00:00.000Z')`
      )
        .bind(`ev_reg_dwell_${i}`, `post-commit-visitor-${i}.de`, `reg_s_${i}`)
        .run();
    }

    const rollbackReport = await coo.runAutonomousCoo({
      mode: "daily",
      db: env.DB_EU,
      nowIso: "2026-12-16T14:05:00.000Z",
      dryRun: true,
    });
    expect(rollbackReport.actionStatus).toBe("AUTO_REVERTED_REGRESSION");
    expect(rollbackReport.revertedDecisionId).toBe(firstCommit.decisionId);
    expect(rollbackReport.receipt.text).toContain("[劣化已自动回滚]");
    expect(rollbackReport.receipt.replyMarkup).toBeUndefined();
    expect(rollbackReport.config.active_hook_weights).toEqual(
      coo.DEFAULT_GTM_OPS_CONFIG.active_hook_weights
    );
    expect(rollbackReport.config.vertical_quota_weights).toEqual(
      coo.DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights
    );

    // 3c) Re-commit after rollback, then test 1-tap Telegram callback `coo_undo:<decision_id>` restoration
    const secondCommit = await coo.runAutonomousCoo({
      mode: "sunday",
      db: env.DB_EU,
      nowIso: "2026-12-19T13:00:00.000Z",
      dryRun: true,
    });
    expect(secondCommit.actionStatus).toBe("AUTO_COMMITTED");
    expect(secondCommit.config.active_hook_weights).not.toEqual(
      coo.DEFAULT_GTM_OPS_CONFIG.active_hook_weights
    );

    const callbackPayload =
      secondCommit.receipt.replyMarkup?.inline_keyboard?.[0]?.[0]?.callback_data ?? "";
    expect(callbackPayload).toBe(`coo_undo:${secondCommit.decisionId}`);

    const undoRes = await coo.undoCooDecisionInDb(env.DB_EU, callbackPayload, {
      nowIso: "2026-12-19T13:15:00.000Z",
      actor: "telegram_founder_undo",
    });
    expect(undoRes.ok).toBe(true);
    expect(undoRes.restoredKeys.length).toBeGreaterThanOrEqual(2);
    expect(undoRes.config.active_hook_weights).toEqual(
      coo.DEFAULT_GTM_OPS_CONFIG.active_hook_weights
    );
    expect(undoRes.config.vertical_quota_weights).toEqual(
      coo.DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights
    );
    expect(undoRes.config.cta_79_microcopy_id).toBe(
      coo.DEFAULT_GTM_OPS_CONFIG.cta_79_microcopy_id
    );
    expect(undoRes.config.warm_nudge_delay_mins).toBe(
      coo.DEFAULT_GTM_OPS_CONFIG.warm_nudge_delay_mins
    );

    // 3d) Founder manual_lock_until guard -> HOLD_FOUNDER_LOCKED without overwriting config
    await env.DB_EU.prepare(
      "UPDATE gtm_ops_config SET manual_lock_until = '2026-12-27T00:00:00.000Z' WHERE config_key = 'active_hook_weights'"
    ).run();

    const lockedReport = await coo.runAutonomousCoo({
      mode: "daily",
      db: env.DB_EU,
      nowIso: "2026-12-22T14:05:00.000Z",
      dryRun: true,
    });
    expect(lockedReport.actionStatus).toBe("HOLD_FOUNDER_LOCKED");
    expect(lockedReport.receipt.text).toContain("[创始人锁定中/维持原判]");
  });

  it("4. Remote HTTP telemetry mode (GET ?window=7d -> POST commit_coo_decision) and CLI subprocess (--mode daily|sunday --dry-run) execute with zero live network calls", async () => {
    const coo = await loadCooRunner();
    const httpCalls: Array<{
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: Record<string, unknown>;
    }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = String(init?.method || "GET").toUpperCase();
      const rawHeaders = new Headers(init?.headers);
      const headersObj: Record<string, string> = {};
      rawHeaders.forEach((v, k) => {
        headersObj[k.toLowerCase()] = v;
      });
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      httpCalls.push({ url, method, headers: headersObj, body: parsedBody });

      if (url.includes("/api/internal/gtm-telemetry?window=7d") && method === "GET") {
        return new Response(
          JSON.stringify({
            ops_config: coo.DEFAULT_GTM_OPS_CONFIG,
            coo_decisions: [],
            window_7d: [
              {
                sub_vertical: "EBIKE",
                entity_region: "CN_HK",
                total_leads: 20,
                sent_leads: 16,
                human_dwell_20s: 7,
                preview_dpp_click: 4,
                sample_cmyk_download: 3,
                escape_hatch_expand: 2,
                checkout_79_click: 2,
                paid_79: 1,
                paid_annual: 0,
              },
              {
                sub_vertical: "BALCONY_STORAGE",
                entity_region: "CN_HK",
                total_leads: 22,
                sent_leads: 18,
                human_dwell_20s: 11,
                preview_dpp_click: 7,
                sample_cmyk_download: 6,
                escape_hatch_expand: 4,
                checkout_79_click: 5,
                paid_79: 2,
                paid_annual: 1,
              },
            ],
            top_unpaid_warm_domains: [
              { domain: "rheinvolt-ebike.de" },
              { domain: "ecoflow.com" }, // must be filtered out by Negative ICP
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.endsWith("/api/internal/gtm-telemetry") && method === "POST") {
        return new Response(
          JSON.stringify({ ok: true, action: "commit_coo_decision" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("api.telegram.org/bot")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      throw new Error(`Unexpected external fetch: ${method} ${url}`);
    };

    const remoteReport = await coo.runAutonomousCoo({
      mode: "daily",
      dryRun: false,
      nowIso: "2026-12-18T14:05:00.000Z",
      prodBaseUrl: "https://siteready.agiscorecard.com",
      gtmAdminToken: "secret_gtm_admin_token_test",
      telegramBotToken: "999888:TG_TOKEN",
      telegramChatId: "-10011223344",
      fetchFn: mockFetch,
    });

    expect(remoteReport.ok).toBe(true);
    expect(remoteReport.telemetrySource).toBe("remote_http");
    expect(remoteReport.actionStatus).toBe("AUTO_COMMITTED");
    // ecoflow.com stripped from top_unpaid_warm_domains -> only 1 warm SMB domain counted
    expect(remoteReport.metrics.unpaidWarmLeadsCount).toBe(1);

    expect(httpCalls).toHaveLength(3);
    expect(httpCalls[0].method).toBe("GET");
    expect(httpCalls[0].url).toBe(
      "https://siteready.agiscorecard.com/api/internal/gtm-telemetry?window=7d"
    );
    expect(httpCalls[0].headers.authorization).toBe("Bearer secret_gtm_admin_token_test");
    expect(httpCalls[0].headers["user-agent"]).toBe(coo.COO_PROBE_USER_AGENT);

    expect(httpCalls[1].method).toBe("POST");
    expect(httpCalls[1].url).toBe(
      "https://siteready.agiscorecard.com/api/internal/gtm-telemetry"
    );
    expect(httpCalls[1].headers["user-agent"]).toBe(coo.COO_PROBE_USER_AGENT);
    expect(httpCalls[1].body?.action).toBe("commit_coo_decision");
    expect(httpCalls[1].body?.decision_id).toBe(remoteReport.decisionId);
    expect(httpCalls[1].body?.action_status).toBe("AUTO_COMMITTED");

    expect(httpCalls[2].method).toBe("POST");
    expect(httpCalls[2].url).toContain("https://api.telegram.org/bot");

    // CLI subprocess verification for both --mode daily --dry-run and --mode sunday --dry-run
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coo-e2e-cli-"));
    try {
      for (const cliMode of ["daily", "sunday"] as const) {
        const outJson = path.join(tmpDir, `${cliMode}-report.json`);
        const proc = spawnSync(
          process.execPath,
          [COO_SCRIPT_PATH, "--mode", cliMode, "--dry-run", "--out", outJson],
          {
            cwd: WORKSPACE_ROOT,
            encoding: "utf8",
            env: {
              ...process.env,
              GTM_ADMIN_TOKEN: "",
              GEMINI_API_KEY: "",
              TELEGRAM_BOT_TOKEN: "",
            },
          }
        );

        expect(proc.status).toBe(0);
        expect(fs.existsSync(outJson)).toBe(true);
        const parsed = JSON.parse(fs.readFileSync(outJson, "utf8")) as AutonomousCooReport;
        expect(parsed.ok).toBe(true);
        expect(parsed.mode).toBe(cliMode);
        expect(parsed.dryRun).toBe(true);
        expect(parsed.actionStatus).toBe("AUTO_COMMITTED");
        expect(parsed.receipt.charCount).toBeLessThan(750);
        expect(parsed.telegram.sent).toBe(false);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Verify GitHub Actions workflow YAML contract
    const workflowYaml = fs.readFileSync(COO_WORKFLOW_PATH, "utf8");
    expect(workflowYaml).toContain("contents: read");
    expect(workflowYaml).toContain('cron: "5 14 * * 1-6"');
    expect(workflowYaml).toContain('cron: "0 13 * * 0"');
    expect(workflowYaml).toContain("workflow_dispatch:");
    expect(workflowYaml).toContain("GTM_ADMIN_TOKEN");
    expect(workflowYaml).toContain("GEMINI_API_KEY");
    expect(workflowYaml).toContain("TELEGRAM_CRO_CHAT_ID");
    expect(workflowYaml).toContain("--dry-run");
  });

  it("5. Wires Stage-2 Edge & CLI seams end-to-end: GET ?window=7d -> POST commit_coo_decision + KV cache -> live drip & intent-ping delay -> Telegram coo_undo:<decision_id> callback & /lock /unlock overrides", async () => {
    const coo = await loadCooRunner();
    const adminToken = "gtm_round5_stage2_token";
    const tgSecret = "tg_round5_stage2_secret";
    const croChatId = "88776655";
    const nowIso = "2026-12-22T14:05:00.000Z";
    const recentIso = "2026-12-21T10:00:00.000Z";

    const seamEnv = installSqlBackedDppTestEnv({
      GTM_ADMIN_TOKEN: adminToken,
      TELEGRAM_WEBHOOK_SECRET: tgSecret,
      TELEGRAM_CRO_CHAT_ID: croChatId,
      TELEGRAM_BOT_TOKEN: "123456:TEST_STAGE2_BOT",
      OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
    });

    await seedSmbFunnelCohort(seamEnv.DB_EU, {
      prefix: "balkon-seam",
      subVertical: "BALCONY_STORAGE",
      hook: "ecoback_de",
      count: 20,
      views: 12,
      micro: 7,
      paid79: 3,
      paidAnnual: 1,
      annualRevenueUsd: 1420,
      timestampIso: recentIso,
    });
    await seedSmbFunnelCohort(seamEnv.DB_EU, {
      prefix: "ebike-seam",
      subVertical: "EBIKE",
      hook: "cny_print",
      count: 16,
      views: 6,
      micro: 2,
      paid79: 0,
      timestampIso: recentIso,
    });

    const inProcessFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/api/internal/gtm-telemetry")) {
        const req = new Request(url, init);
        if ((init?.method ?? "GET").toUpperCase() === "POST") {
          return handleGtmTelemetryPost(req, seamEnv);
        }
        return handleGtmTelemetryGet(req, seamEnv);
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    // 1. Run Sunday Autonomous COO in real remote_http mode against in-process Edge handlers
    const sundayRes = await coo.runAutonomousCoo({
      mode: "sunday",
      dryRun: false,
      nowIso,
      gtmAdminToken: adminToken,
      telegramBotToken: "123456:TEST_STAGE2_BOT",
      telegramChatId: croChatId,
      fetchFn: inProcessFetch,
    });

    expect(sundayRes.telemetrySource).toBe("remote_http");
    expect(sundayRes.actionStatus).toBe("AUTO_COMMITTED");
    expect(Object.keys(sundayRes.appliedDiff).length).toBeGreaterThan(0);

    // Confirm KV_LICENSES cache was populated by commit_coo_decision
    const kvCachedRaw = await seamEnv.KV_LICENSES.get(GTM_OPS_CONFIG_KV_KEY);
    expect(kvCachedRaw).toBeTruthy();
    const kvCached = JSON.parse(kvCachedRaw!);
    expect(kvCached.vertical_quota_weights.BALCONY_STORAGE).toBeGreaterThan(
      kvCached.vertical_quota_weights.EBIKE
    );

    // 2. Mutate warm_nudge_delay_mins to 132 via commit_coo_decision (after 72h so cooldown clears)
    const laterIso = "2026-12-26T14:05:00.000Z";
    const manualCommitRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "commit_coo_decision",
          decision_id: "coo_delay_132_test",
          cadence: "DAILY_AUTO",
          action_status: "AUTO_COMMITTED",
          bottleneck_stage: "DWELL_TO_SAMPLE_OR_CHECKOUT",
          red_team_finding: "Testing 132m warm nudge delay propagation.",
          coo_rationale: "Shifting warm nudge delay to 132m.",
          mutation: {
            warm_nudge_delay_mins: 132,
            cta_79_microcopy_id: "V3_ECOBACK_DE_CHANNEL_PERK",
          },
          views_at_commit: 45,
          micro_conv_rate_at_commit: 0.4,
          now_iso: laterIso,
        }),
      }),
      seamEnv
    );
    expect(manualCommitRes.status).toBe(200);

    // Verify immutable boundary rejection via HTTP 422 on forbidden Creem price mutation
    const forbiddenRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "commit_coo_decision",
          cadence: "DAILY_AUTO",
          mutation: { creem_sku_price: 19 },
        }),
      }),
      seamEnv
    );
    expect(forbiddenRes.status).toBe(422);

    // Verify intent-ping picks up live warm_nudge_delay_mins = 132m (at randomFn = 0.4 -> exact +132m)
    const pingRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "ebike-seam-16.de",
          event_type: "SAMPLE_CMYK_DOWNLOAD",
          webdriver: false,
          viewport_width: 1440,
          pointer_moves: 10,
          scroll_pct: 40,
          explicit_click: true,
        }),
      }),
      {
        env: seamEnv,
        fetchFn: inProcessFetch,
        nowIso: "2026-12-26T15:00:00.000Z",
        randomFn: () => 0.4,
      }
    );
    const pingJson = (await pingRes.json()) as {
      warmNudgeEnqueued: boolean;
      warmNudgeScheduledFor: string;
    };
    expect(pingJson.warmNudgeEnqueued).toBe(true);
    expect(pingJson.warmNudgeScheduledFor).toBe("2026-12-26T17:12:00.000Z"); // 15:00 + 132 mins!

    // 3. Founder taps inline `[↩️ 撤销本次变更]` (`coo_undo:coo_delay_132_test`) on Telegram phone
    const undoCallbackRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": tgSecret,
        },
        body: JSON.stringify({
          update_id: 9001,
          callback_query: {
            id: "cb_undo_9001",
            from: { id: Number(croChatId) },
            message: { message_id: 77, chat: { id: Number(croChatId) } },
            data: "coo_undo:coo_delay_132_test",
          },
        }),
      }),
      { env: seamEnv, fetchFn: inProcessFetch, nowIso: "2026-12-26T15:10:00.000Z" }
    );
    expect(undoCallbackRes.status).toBe(200);
    const undoBody = (await undoCallbackRes.json()) as {
      ok: boolean;
      restored: boolean;
      restoredKeys: string[];
      config: { warm_nudge_delay_mins: number };
    };
    expect(undoBody.ok).toBe(true);
    expect(undoBody.restored).toBe(true);
    expect(undoBody.restoredKeys).toContain("warm_nudge_delay_mins");
    expect(undoBody.config.warm_nudge_delay_mins).not.toBe(132);

    // 4. Founder sends `/lock ecoback_de` -> forces 100% ecoback_de + 7-day lock blocking AI overwrites
    const lockRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": tgSecret,
        },
        body: JSON.stringify({
          update_id: 9002,
          message: {
            message_id: 78,
            chat: { id: Number(croChatId) },
            text: "/lock ecoback_de",
          },
        }),
      }),
      { env: seamEnv, fetchFn: inProcessFetch, nowIso: "2026-12-26T15:15:00.000Z" }
    );
    expect(lockRes.status).toBe(200);
    const lockJson = (await lockRes.json()) as {
      locked: boolean;
      hook: string;
      manualLockUntil: string;
      config: { active_hook_weights: { cny_print: number; bfsg_risk: number; ecoback_de: number } };
    };
    expect(lockJson.locked).toBe(true);
    expect(lockJson.hook).toBe("ecoback_de");
    expect(lockJson.config.active_hook_weights).toEqual({
      cny_print: 0,
      bfsg_risk: 0,
      ecoback_de: 100,
    });

    // Live drip template reads locked KV/D1 config and stamps `&h=ecoback_de`
    const lockedDrip = await buildDripEmailTemplate({
      stepType: "INITIAL_CNY_AUDIT",
      domain: "rheinvolt-ebike.de",
      recipientEmail: "b2b@rheinvolt-ebike.de",
      entityRegion: "CN_HK",
      flagshipSku: "RV-720",
      wcagCriticalCount: 4,
      useLiveOpsConfig: true,
      env: seamEnv,
    });
    expect(lockedDrip.hookAngle).toBe("ecoback_de");
    expect(lockedDrip.singleLinkUrl).toContain("&h=ecoback_de");
    expect(lockedDrip.singleLinkUrl).toContain(
      "utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_battery_70&utm_content=ecoback_de"
    );
    const lockedNetLen = lockedDrip.textBody.replace(
      /&utm_(?:source|medium|campaign|content)=[^&\s]+/g,
      ""
    ).length;
    expect(lockedNetLen).toBeLessThan(180);

    // AI COO run while locked returns HOLD_FOUNDER_LOCKED without overwriting 100% ecoback_de
    const lockedCooRun = await coo.runAutonomousCoo({
      mode: "daily",
      dryRun: false,
      nowIso: "2026-12-29T14:05:00.000Z",
      gtmAdminToken: adminToken,
      fetchFn: inProcessFetch,
    });
    expect(lockedCooRun.actionStatus).toBe("HOLD_FOUNDER_LOCKED");
    expect(lockedCooRun.config.active_hook_weights.ecoback_de).toBe(100);

    // 5. Founder sends `/unlock` -> clears manual_lock_until and restores balanced >=10 hook weights
    const unlockRes = await handleTelegramOpsPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/telegram-ops", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": tgSecret,
        },
        body: JSON.stringify({
          update_id: 9003,
          message: {
            message_id: 79,
            chat: { id: Number(croChatId) },
            text: "/unlock",
          },
        }),
      }),
      { env: seamEnv, fetchFn: inProcessFetch, nowIso: "2026-12-29T16:00:00.000Z" }
    );
    expect(unlockRes.status).toBe(200);
    const unlockJson = (await unlockRes.json()) as {
      unlocked: boolean;
      manualLockUntil: null;
      config: { active_hook_weights: { cny_print: number; bfsg_risk: number; ecoback_de: number } };
    };
    expect(unlockJson.unlocked).toBe(true);
    expect(unlockJson.manualLockUntil).toBeNull();
    expect(unlockJson.config.active_hook_weights.cny_print).toBeGreaterThanOrEqual(10);
    expect(unlockJson.config.active_hook_weights.bfsg_risk).toBeGreaterThanOrEqual(10);
    expect(unlockJson.config.active_hook_weights.ecoback_de).toBeGreaterThanOrEqual(10);
  });
});
