import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ActiveHookWeightsSchema,
  COO_ACTION_STATUSES,
  COO_CADENCES,
  COO_HOOK_KEYS,
  COO_SUB_VERTICALS,
  CTA_79_MICROCOPY_IDS,
  CooBoundedMutationSchema,
  DEFAULT_GTM_OPS_CONFIG,
  GTM_OPS_CONFIG_KV_KEY,
  SEASONAL_PHASE_MODES,
  VerticalQuotaWeightsSchema,
  WarmNudgeDelayMinsSchema,
  applyFounderManualHookLock,
  clearFounderManualLock,
  commitBoundedOpsMutation,
  getGtmOpsConfigSnapshot,
  selectWeightedHookDeterministic,
  undoCooConfigMutation,
  validateAutonomousMutationProposal,
} from "@/lib/gtm/ops-mutation-bounds";
import { evaluateCooRegressionWatchdog } from "@/lib/gtm/regression-watchdog";
import {
  enforceSeasonalHookWeightCaps,
  resolveExportSeasonality,
} from "@/lib/gtm/seasonality-clock";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

afterEach(() => {
  clearDppTestEnv();
  vi.restoreAllMocks();
});

describe("Autonomous COO Bounded Mutation Space & Immutable Governance Guard", () => {
  it("accepts valid bounded numeric/enum mutations and rejects out-of-range or exploration-starving proposals", () => {
    expect(COO_HOOK_KEYS).toEqual(["cny_print", "bfsg_risk", "ecoback_de"]);
    expect(COO_SUB_VERTICALS).toEqual(["EBIKE", "BALCONY_STORAGE", "PORTABLE_POWER"]);
    expect(CTA_79_MICROCOPY_IDS).toEqual([
      "V1_CNY_LOCK_NO_GTIN",
      "V2_IMPORTER_GDPR_ZERO_COOKIE",
      "V3_ECOBACK_DE_CHANNEL_PERK",
    ]);
    expect(SEASONAL_PHASE_MODES).toEqual([
      "AUTO_CALENDAR",
      "PRE_CNY_PRINT_URGENCY",
      "POST_JAN18_TRANSIT_AND_BFSG",
      "POST_FEB18_ENFORCEMENT_LIVE",
    ]);
    expect(COO_CADENCES).toEqual(["DAILY_AUTO", "SUNDAY_AUTO"]);
    expect(COO_ACTION_STATUSES).toEqual([
      "AUTO_COMMITTED",
      "HOLD_SAMPLE_OR_COOLDOWN",
      "HOLD_FOUNDER_LOCKED",
      "AUTO_REVERTED_REGRESSION",
    ]);

    const validProposal = validateAutonomousMutationProposal(
      {
        active_hook_weights: { cny_print: 45, bfsg_risk: 35, ecoback_de: 20 },
        vertical_quota_weights: { EBIKE: 130, BALCONY_STORAGE: 15, PORTABLE_POWER: 85 },
        cta_79_microcopy_id: "V2_IMPORTER_GDPR_ZERO_COOKIE",
        warm_nudge_delay_mins: 95,
        seasonal_phase_mode: "AUTO_CALENDAR",
      },
      { nowIso: "2026-12-20T10:00:00.000Z" }
    );

    expect(validProposal.ok).toBe(true);
    if (validProposal.ok) {
      expect(validProposal.status).toBe("VALIDATED");
      expect(validProposal.appliedDiff.active_hook_weights).toEqual({
        from: { cny_print: 60, bfsg_risk: 25, ecoback_de: 15 },
        to: { cny_print: 45, bfsg_risk: 35, ecoback_de: 20 },
      });
      expect(validProposal.appliedDiff.cta_79_microcopy_id).toEqual({
        from: "V1_CNY_LOCK_NO_GTIN",
        to: "V2_IMPORTER_GDPR_ZERO_COOKIE",
      });
      // seasonal_phase_mode unchanged vs DEFAULT_GTM_OPS_CONFIG, so excluded from diff
      expect(validProposal.appliedDiff.seasonal_phase_mode).toBeUndefined();
    }

    // Hook weights not summing to 100
    expect(
      ActiveHookWeightsSchema.safeParse({ cny_print: 50, bfsg_risk: 30, ecoback_de: 30 })
        .success
    ).toBe(false);

    // Hook weight < 10 floor rejected
    expect(
      ActiveHookWeightsSchema.safeParse({ cny_print: 85, bfsg_risk: 10, ecoback_de: 5 })
        .success
    ).toBe(false);

    // Vertical exploration floor < 15 rejected (prevents starving high-ACV storage leads)
    expect(
      VerticalQuotaWeightsSchema.safeParse({
        EBIKE: 120,
        BALCONY_STORAGE: 14,
        PORTABLE_POWER: 80,
      }).success
    ).toBe(false);
    expect(
      VerticalQuotaWeightsSchema.safeParse({
        EBIKE: 151,
        BALCONY_STORAGE: 50,
        PORTABLE_POWER: 80,
      }).success
    ).toBe(false);

    // Nudge delay outside [90..150] rejected
    expect(WarmNudgeDelayMinsSchema.safeParse(89).success).toBe(false);
    expect(WarmNudgeDelayMinsSchema.safeParse(151).success).toBe(false);
    expect(WarmNudgeDelayMinsSchema.safeParse(90).success).toBe(true);
    expect(WarmNudgeDelayMinsSchema.safeParse(150).success).toBe(true);

    // Unknown strict field rejected
    const unknownKeyRes = validateAutonomousMutationProposal({
      warm_nudge_delay_mins: 110,
      unapproved_knob: 1,
    });
    expect(unknownKeyRes.ok).toBe(false);
    if (!unknownKeyRes.ok) {
      expect(unknownKeyRes.status).toBe("REJECTED_SCHEMA_VALIDATION");
    }

    expect(
      CooBoundedMutationSchema.safeParse({
        cta_79_microcopy_id: "INVALID_FREE_TEXT_CTA",
      }).success
    ).toBe(false);
  });

  it("hard-rejects immutable governance targets (Creem prices, sender/agiscorecard.com, DE_EU UWG, Negative ICP enterprises, EU-Reps, raw HTML)", () => {
    const forbiddenPayloads: Array<{ label: string; payload: unknown }> = [
      { label: "Creem SKU price", payload: { lock_79_price: 49 } },
      { label: "Creem product ID", payload: { creem_sku_lock_79: "prod_override" } },
      { label: "Generic price key", payload: { price: 299 } },
      {
        label: "OUTREACH_FROM_EMAIL",
        payload: { OUTREACH_FROM_EMAIL: "sales@mail.siteready-eu.com" },
      },
      {
        label: "agiscorecard.com sender leak",
        payload: { cta_79_microcopy_id: "audit@agiscorecard.com" },
      },
      { label: "German UWG DE_EU cold outreach", payload: { allow_de_cold: true } },
      { label: "DE_EU suppression override", payload: { DE_EU_suppression: false } },
      { label: "EcoFlow enterprise target", payload: { target_domain: "de.ecoflow.com" } },
      { label: "Anker SOLIX enterprise target", payload: { allow_brand: "ankersolix.com" } },
      { label: "Sigenergy enterprise target", payload: { whitelist: ["sigenergy.com"] } },
      { label: "Sigenergy CN brand token", payload: { note: "思格新能源" } },
      { label: "EU-Rep Apex CE", payload: { contact: "info@apex-ce.com" } },
      { label: "EU-Rep Prolinx", payload: { eu_rep_override: "prolinx.eu" } },
      { label: "Email subject injection", payload: { subject: "Urgent EU Battery Notice" } },
      { label: "Email text_body injection", payload: { text_body: "Click https://x.test" } },
      { label: "Raw HTML key", payload: { html: "<b>Lock $79</b>" } },
      {
        label: "Script tag in enum string",
        payload: { cta_79_microcopy_id: "<script>alert(1)</script>" },
      },
      {
        label: "Anchor tag injection",
        payload: { seasonal_phase_mode: '<a href="https://evil.example">open</a>' },
      },
    ];

    for (const { label, payload } of forbiddenPayloads) {
      const res = validateAutonomousMutationProposal(payload);
      expect(res.ok, `Expected immutable rejection for: ${label}`).toBe(false);
      if (!res.ok) {
        expect(res.status, `Expected REJECTED_IMMUTABLE_BOUNDARY for: ${label}`).toBe(
          "REJECTED_IMMUTABLE_BOUNDARY"
        );
        expect(res.code).toBe("IMMUTABLE_BOUNDARY_VIOLATION");
      }
    }
  });
});

describe("Founder Manual Override (/lock & /unlock) & Undo Persistence", () => {
  it("forces 100% hook weight for 7 days on /lock, blocks AI mutations with HOLD_FOUNDER_LOCKED, and restores autonomy on /unlock", async () => {
    const env = installSqlBackedDppTestEnv();
    const lockNow = "2026-12-20T09:00:00.000Z";

    const initial = await getGtmOpsConfigSnapshot(env.DB_EU, lockNow);
    expect(initial.active_hook_weights).toEqual(DEFAULT_GTM_OPS_CONFIG.active_hook_weights);
    expect(initial.is_founder_locked).toBe(false);

    // Founder issues /lock bfsg_risk
    const locked = await applyFounderManualHookLock(env.DB_EU, {
      hook: "bfsg_risk",
      nowIso: lockNow,
      kv: env.KV_LICENSES,
    });

    expect(locked.locked).toBe(true);
    expect(locked.manualLockUntil).toBe("2026-12-27T09:00:00.000Z");
    expect(locked.config.active_hook_weights).toEqual({
      cny_print: 0,
      bfsg_risk: 100,
      ecoback_de: 0,
    });
    expect(locked.config.is_founder_locked).toBe(true);

    // KV cache synced
    const kvCachedRaw = await env.KV_LICENSES.get(GTM_OPS_CONFIG_KV_KEY);
    expect(kvCachedRaw).not.toBeNull();
    expect(JSON.parse(kvCachedRaw!).active_hook_weights).toEqual({
      cny_print: 0,
      bfsg_risk: 100,
      ecoback_de: 0,
    });

    // Deterministic weighted selector sends 100% traffic to bfsg_risk
    for (const seed of ["rheinvolt-ebike.de", "alpenstrom-balkon.de", 0, 42, 0.91]) {
      expect(selectWeightedHookDeterministic(locked.config.active_hook_weights, seed)).toBe(
        "bfsg_risk"
      );
    }

    // AI attempts an autonomous mutation 2 days into the 7-day lock -> HOLD_FOUNDER_LOCKED
    const blockedAttempt = await commitBoundedOpsMutation(env.DB_EU, {
      cadence: "DAILY_AUTO",
      mutation: {
        active_hook_weights: { cny_print: 55, bfsg_risk: 25, ecoback_de: 20 },
        cta_79_microcopy_id: "V3_ECOBACK_DE_CHANNEL_PERK",
      },
      bottleneckStage: "DWELL_TO_CHECKOUT",
      redTeamFinding: "Checkout click rate below target",
      cooRationale: "Attempted hook adjustment during founder lock",
      nowIso: "2026-12-22T22:05:00.000Z",
      kv: env.KV_LICENSES,
    });

    expect(blockedAttempt.committed).toBe(false);
    expect(blockedAttempt.status).toBe("HOLD_FOUNDER_LOCKED");

    const stillLocked = await getGtmOpsConfigSnapshot(
      env.DB_EU,
      "2026-12-22T22:06:00.000Z"
    );
    expect(stillLocked.active_hook_weights).toEqual({
      cny_print: 0,
      bfsg_risk: 100,
      ecoback_de: 0,
    });
    expect(stillLocked.cta_79_microcopy_id).toBe("V1_CNY_LOCK_NO_GTIN");

    // Founder runs /unlock -> clears lock and restores previous balanced weights (60/25/15)
    const unlocked = await clearFounderManualLock(env.DB_EU, {
      nowIso: "2026-12-23T08:00:00.000Z",
      kv: env.KV_LICENSES,
    });
    expect(unlocked.unlocked).toBe(true);
    expect(unlocked.manualLockUntil).toBeNull();
    expect(unlocked.config.is_founder_locked).toBe(false);
    expect(unlocked.config.active_hook_weights).toEqual({
      cny_print: 60,
      bfsg_risk: 25,
      ecoback_de: 15,
    });

    // AI autonomous mutation now commits cleanly
    const committedAfterUnlock = await commitBoundedOpsMutation(env.DB_EU, {
      cadence: "DAILY_AUTO",
      mutation: {
        active_hook_weights: { cny_print: 50, bfsg_risk: 30, ecoback_de: 20 },
        warm_nudge_delay_mins: 96,
      },
      bottleneckStage: "DWELL_TO_SAMPLE_OR_CHECKOUT",
      redTeamFinding: "Warm visitors delaying sample download",
      cooRationale: "Tightened warm nudge delay to 96m and boosted BFSG angle",
      viewsAtCommit: 35,
      microConvRateAtCommit: 0.2,
      nowIso: "2026-12-23T14:05:00.000Z",
      kv: env.KV_LICENSES,
    });

    expect(committedAfterUnlock.committed).toBe(true);
    expect(committedAfterUnlock.status).toBe("AUTO_COMMITTED");
    expect(committedAfterUnlock.config.active_hook_weights).toEqual({
      cny_print: 50,
      bfsg_risk: 30,
      ecoback_de: 20,
    });
    expect(committedAfterUnlock.config.warm_nudge_delay_mins).toBe(96);

    // Explicit /undo by decisionId restores previous values
    const undone = await undoCooConfigMutation(env.DB_EU, {
      decisionId: committedAfterUnlock.decisionId,
      nowIso: "2026-12-23T14:15:00.000Z",
      kv: env.KV_LICENSES,
    });
    expect(undone.restored).toBe(true);
    expect(undone.restoredKeys).toEqual(["active_hook_weights", "warm_nudge_delay_mins"]);
    expect(undone.config.active_hook_weights).toEqual({
      cny_print: 60,
      bfsg_risk: 25,
      ecoback_de: 15,
    });
    expect(undone.config.warm_nudge_delay_mins).toBe(105);
  });
});

describe("48-Hour Cooldown Gate & Micro-Conversion Regression Auto-Rollback Watchdog", () => {
  it("prevents daily thrashing within 48h when < 20 new human views accrue, and unlocks early once >= 20 healthy human views arrive", async () => {
    const env = installSqlBackedDppTestEnv();

    await commitBoundedOpsMutation(env.DB_EU, {
      cadence: "DAILY_AUTO",
      mutation: {
        cta_79_microcopy_id: "V2_IMPORTER_GDPR_ZERO_COOKIE",
      },
      bottleneckStage: "CHECKOUT_TO_PAID_79",
      redTeamFinding: "Importer privacy hesitation on scorecard",
      cooRationale: "Switched CTA microcopy to V2 zero-cookie importer positioning",
      viewsAtCommit: 30,
      microConvRateAtCommit: 0.2,
      baselineMetrics: { baselineConversions: 6, baselineMicroConversions: 6 },
      nowIso: "2026-12-20T14:05:00.000Z",
    });

    // +24h later (< 48h) and only +9 new human views (39 - 30 = 9 < 20) -> HOLD_SAMPLE_OR_COOLDOWN
    const heldAt24h = await evaluateCooRegressionWatchdog({
      db: env.DB_EU,
      currentHumanViews: 39,
      currentMicroConvRate: 0.22,
      nowIso: "2026-12-21T14:05:00.000Z",
    });
    expect(heldAt24h.gateStatus).toBe("HOLD_SAMPLE_OR_COOLDOWN");
    expect(heldAt24h.canMutate).toBe(false);
    expect(heldAt24h.newViewsSinceCommit).toBe(9);

    // +30h later (< 48h) WITH +22 new human views (52 - 30 = 22 >= 20) and healthy conversion -> unlocks early!
    const unlockedEarlyBySample = await evaluateCooRegressionWatchdog({
      db: env.DB_EU,
      currentHumanViews: 52,
      currentMicroConvRate: 0.18, // only 10% below 0.20 (< 45% drop threshold)
      nowIso: "2026-12-21T20:05:00.000Z",
    });
    expect(unlockedEarlyBySample.gateStatus).toBe("READY_FOR_MUTATION");
    expect(unlockedEarlyBySample.canMutate).toBe(true);
    expect(unlockedEarlyBySample.newViewsSinceCommit).toBe(22);

    // +50h later (>= 48h) even with only +10 new human views -> cooldown expired, READY_FOR_MUTATION
    const unlockedByClock = await evaluateCooRegressionWatchdog({
      db: env.DB_EU,
      currentHumanViews: 40,
      currentMicroConvRate: 0.2,
      nowIso: "2026-12-22T16:05:00.000Z",
    });
    expect(unlockedByClock.gateStatus).toBe("READY_FOR_MUTATION");
    expect(unlockedByClock.canMutate).toBe(true);
  });

  it("auto-reverts previous_value_json across gtm_ops_config, records AUTO_REVERTED_REGRESSION, and fires Telegram callback on >= 45% drop across >= 20 new human views", async () => {
    const env = installSqlBackedDppTestEnv();
    const telegramAlerts: string[] = [];

    const committed = await commitBoundedOpsMutation(env.DB_EU, {
      cadence: "SUNDAY_AUTO",
      mutation: {
        active_hook_weights: { cny_print: 40, bfsg_risk: 40, ecoback_de: 20 },
        vertical_quota_weights: { EBIKE: 135, BALCONY_STORAGE: 45, PORTABLE_POWER: 60 },
        cta_79_microcopy_id: "V3_ECOBACK_DE_CHANNEL_PERK",
        warm_nudge_delay_mins: 135,
      },
      bottleneckStage: "DWELL_TO_SAMPLE_OR_CHECKOUT",
      redTeamFinding: "Testing aggressive Sunday multi-lever rebalance",
      cooRationale: "Shifted toward EcoBack perk CTA and 135m nudge delay",
      viewsAtCommit: 40,
      microConvRateAtCommit: 0.25, // 10 baseline conversions (>= 2)
      baselineMetrics: {
        baselineConversions: 10,
        baselineMicroConversions: 10,
      },
      nowIso: "2026-12-20T13:00:00.000Z",
      kv: env.KV_LICENSES,
    });

    expect(committed.committed).toBe(true);

    // +25 new human views (65 - 40 = 25 >= 20), only 2 post-commit conversions (2 / 25 = 0.08 -> 68% drop >= 45%)
    const watchdogRes = await evaluateCooRegressionWatchdog({
      db: env.DB_EU,
      currentHumanViews: 65,
      currentMicroConversions: 12, // 12 - 10 = 2 conversions across 25 new views => 0.08 observed rate
      cadence: "DAILY_AUTO",
      nowIso: "2026-12-21T14:05:00.000Z",
      kv: env.KV_LICENSES,
      notifyTelegramFn: async (msg) => {
        telegramAlerts.push(msg);
      },
    });

    expect(watchdogRes.gateStatus).toBe("AUTO_REVERTED_REGRESSION");
    expect(watchdogRes.canMutate).toBe(false);
    expect(watchdogRes.revertedDecisionId).toBe(committed.decisionId);
    expect(watchdogRes.newViewsSinceCommit).toBe(25);
    expect(watchdogRes.baselineRate).toBeCloseTo(0.25, 4);
    expect(watchdogRes.observedRate).toBeCloseTo(0.08, 4);
    expect(watchdogRes.dropRatio).toBeCloseTo(0.68, 4);
    expect(watchdogRes.restoredKeys).toEqual([
      "active_hook_weights",
      "vertical_quota_weights",
      "cta_79_microcopy_id",
      "warm_nudge_delay_mins",
    ]);

    // Verify all 4 mutated keys in gtm_ops_config were restored to pre-commit seeded values
    const restoredConfig = await getGtmOpsConfigSnapshot(
      env.DB_EU,
      "2026-12-21T14:06:00.000Z"
    );
    expect(restoredConfig.active_hook_weights).toEqual({
      cny_print: 60,
      bfsg_risk: 25,
      ecoback_de: 15,
    });
    expect(restoredConfig.vertical_quota_weights).toEqual({
      EBIKE: 100,
      BALCONY_STORAGE: 100,
      PORTABLE_POWER: 100,
    });
    expect(restoredConfig.cta_79_microcopy_id).toBe("V1_CNY_LOCK_NO_GTIN");
    expect(restoredConfig.warm_nudge_delay_mins).toBe(105);

    // Verify AUTO_REVERTED_REGRESSION row persisted in gtm_coo_decisions
    const revertRow = await env.DB_EU
      .prepare(
        "SELECT decision_id, action_status, applied_diff_json FROM gtm_coo_decisions WHERE decision_id = ?"
      )
      .bind(watchdogRes.decisionId)
      .first<{ decision_id: string; action_status: string; applied_diff_json: string }>();
    expect(revertRow).not.toBeNull();
    expect(revertRow?.action_status).toBe("AUTO_REVERTED_REGRESSION");
    expect(JSON.parse(revertRow!.applied_diff_json).reverted_decision_id).toBe(
      committed.decisionId
    );

    // Verify Telegram alert callback fired with compact [劣化已自动回滚] receipt (< 750 chars)
    expect(telegramAlerts).toHaveLength(1);
    expect(telegramAlerts[0]).toContain("[劣化已自动回滚]");
    expect(telegramAlerts[0].length).toBeLessThan(750);

    // Subsequent run treats the already-reverted commit as clean (no duplicate rollback)
    const nextRun = await evaluateCooRegressionWatchdog({
      db: env.DB_EU,
      currentHumanViews: 70,
      currentMicroConvRate: 0.08,
      nowIso: "2026-12-22T14:05:00.000Z",
    });
    expect(nextRun.gateStatus).toBe("READY_FOR_MUTATION");
    expect(nextRun.canMutate).toBe(true);
  });

  it("does not false-positive auto-revert when baseline had < 2 conversions, and supports direct Telegram Bot API fetchFn fallback", async () => {
    const env = installSqlBackedDppTestEnv();

    await commitBoundedOpsMutation(env.DB_EU, {
      cadence: "DAILY_AUTO",
      mutation: { warm_nudge_delay_mins: 112 },
      bottleneckStage: "SEND_TO_DWELL",
      redTeamFinding: "Low baseline conversion count",
      cooRationale: "Minor nudge adjustment on 1-conversion baseline",
      viewsAtCommit: 20,
      microConvRateAtCommit: 0.05, // 1 conversion (< 2 minimum baseline conversions)
      baselineMetrics: { baselineConversions: 1 },
      nowIso: "2026-12-20T10:00:00.000Z",
    });

    const lowBaselineRes = await evaluateCooRegressionWatchdog({
      db: env.DB_EU,
      currentHumanViews: 45, // +25 new views
      currentMicroConvRate: 0.01, // 80% drop, but baseline had only 1 conversion
      nowIso: "2026-12-21T10:00:00.000Z",
    });
    expect(lowBaselineRes.gateStatus).toBe("READY_FOR_MUTATION");
    expect(lowBaselineRes.canMutate).toBe(true);

    // Commit a mutation with >= 2 baseline conversions and verify fetchFn Telegram fallback
    const fetchSpy = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await commitBoundedOpsMutation(env.DB_EU, {
      cadence: "DAILY_AUTO",
      mutation: { warm_nudge_delay_mins: 145 },
      bottleneckStage: "DWELL_TO_CHECKOUT",
      redTeamFinding: "Testing 145m delay",
      cooRationale: "Testing fetchFn Telegram alert path",
      viewsAtCommit: 45,
      microConvRateAtCommit: 0.2,
      baselineMetrics: { baselineConversions: 9 },
      nowIso: "2026-12-21T10:05:00.000Z",
    });

    const revertViaFetch = await evaluateCooRegressionWatchdog({
      db: env.DB_EU,
      currentHumanViews: 70,
      currentMicroConvRate: 0.05,
      nowIso: "2026-12-22T10:05:00.000Z",
      env: {
        TELEGRAM_BOT_TOKEN: "test_bot_token",
        TELEGRAM_CRO_CHAT_ID: "-100999888",
      },
      fetchFn: fetchSpy as unknown as typeof fetch,
    });

    expect(revertViaFetch.gateStatus).toBe("AUTO_REVERTED_REGRESSION");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const snap = await getGtmOpsConfigSnapshot(env.DB_EU);
    expect(snap.warm_nudge_delay_mins).toBe(112);
  });
});

describe("Export Calendar Seasonality Clock (2027-01-18 Print Cutoff & 2027-02-18 Enforcement)", () => {
  it("preserves CNY print urgency through 2027-01-18, caps cny_print <= 15 post-2027-01-18 shifting weight to bfsg_risk + ecoback_de, and enters POST_FEB18_ENFORCEMENT_LIVE on 2027-02-18", async () => {
    // 1. Pre-Jan-18 print-house urgency window
    const preJan18 = resolveExportSeasonality("2027-01-15T12:00:00.000Z");
    expect(preJan18.phase).toBe("PRE_CNY_PRINT_URGENCY");
    expect(preJan18.isAfterJan18PrintCutoff).toBe(false);
    expect(preJan18.isAfterFeb6Cny).toBe(false);
    expect(preJan18.isAfterFeb18Enforcement).toBe(false);
    expect(preJan18.maxCnyPrintHookWeight).toBe(80);
    expect(preJan18.daysToJan18Cutoff).toBeGreaterThan(0);

    const preJan18Capped = enforceSeasonalHookWeightCaps(
      { cny_print: 65, bfsg_risk: 20, ecoback_de: 15 },
      "2027-01-18T23:59:59.999Z"
    );
    expect(preJan18Capped.phase).toBe("PRE_CNY_PRINT_URGENCY");
    expect(preJan18Capped.wasCapped).toBe(false);
    expect(preJan18Capped.weights).toEqual({
      cny_print: 65,
      bfsg_risk: 20,
      ecoback_de: 15,
    });

    // 2. Post-Jan-18 ocean-transit & BFSG storefront pivot
    const postJan18 = resolveExportSeasonality("2027-01-19T00:00:01.000Z");
    expect(postJan18.phase).toBe("POST_JAN18_TRANSIT_AND_BFSG");
    expect(postJan18.isAfterJan18PrintCutoff).toBe(true);
    expect(postJan18.isAfterFeb18Enforcement).toBe(false);
    expect(postJan18.maxCnyPrintHookWeight).toBe(15);
    expect(postJan18.emphasizeTransitDppBackfill).toBe(true);
    expect(postJan18.emphasizeBfsgStorefrontRisk).toBe(true);

    const postJan18Capped = enforceSeasonalHookWeightCaps(
      { cny_print: 60, bfsg_risk: 25, ecoback_de: 15 },
      "2027-01-22T10:00:00.000Z"
    );
    expect(postJan18Capped.phase).toBe("POST_JAN18_TRANSIT_AND_BFSG");
    expect(postJan18Capped.wasCapped).toBe(true);
    expect(postJan18Capped.weights.cny_print).toBeLessThanOrEqual(15);
    expect(postJan18Capped.weights.cny_print).toBeGreaterThanOrEqual(10);
    expect(postJan18Capped.weights.bfsg_risk).toBeGreaterThan(25);
    expect(postJan18Capped.weights.ecoback_de).toBeGreaterThan(15);
    expect(
      postJan18Capped.weights.cny_print +
        postJan18Capped.weights.bfsg_risk +
        postJan18Capped.weights.ecoback_de
    ).toBe(100);

    // Verify commitBoundedOpsMutation enforces post-Jan-18 cap automatically in AUTO_CALENDAR mode
    const env = installSqlBackedDppTestEnv();
    const postJanCommit = await commitBoundedOpsMutation(env.DB_EU, {
      cadence: "DAILY_AUTO",
      mutation: {
        active_hook_weights: { cny_print: 60, bfsg_risk: 25, ecoback_de: 15 },
      },
      bottleneckStage: "SEND_TO_DWELL",
      redTeamFinding: "Post-Jan-18 print deadline expired",
      cooRationale: "Auto-capped cny_print for ocean transit phase",
      nowIso: "2027-01-25T14:05:00.000Z",
    });
    expect(postJanCommit.config.active_hook_weights.cny_print).toBe(15);
    expect(
      postJanCommit.config.active_hook_weights.cny_print +
        postJanCommit.config.active_hook_weights.bfsg_risk +
        postJanCommit.config.active_hook_weights.ecoback_de
    ).toBe(100);

    // 3. Post-Feb-18 live EU Battery DPP enforcement
    const postFeb18 = resolveExportSeasonality("2027-02-18T00:00:00.000Z");
    expect(postFeb18.phase).toBe("POST_FEB18_ENFORCEMENT_LIVE");
    expect(postFeb18.isAfterJan18PrintCutoff).toBe(true);
    expect(postFeb18.isAfterFeb6Cny).toBe(true);
    expect(postFeb18.isAfterFeb18Enforcement).toBe(true);
    expect(postFeb18.maxCnyPrintHookWeight).toBe(15);

    const postFeb18Capped = enforceSeasonalHookWeightCaps(
      { cny_print: 50, bfsg_risk: 30, ecoback_de: 20 },
      "2027-02-20T09:00:00.000Z"
    );
    expect(postFeb18Capped.phase).toBe("POST_FEB18_ENFORCEMENT_LIVE");
    expect(postFeb18Capped.wasCapped).toBe(true);
    expect(postFeb18Capped.weights.cny_print).toBe(15);
    expect(
      postFeb18Capped.weights.cny_print +
        postFeb18Capped.weights.bfsg_risk +
        postFeb18Capped.weights.ecoback_de
    ).toBe(100);
  });
});
