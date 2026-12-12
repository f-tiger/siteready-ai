import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_COO_CONFIG_SNAPSHOT,
  applySeasonalPivot,
  evaluateFourChannelRevenueAttribution,
  isNegativeIcpEnterpriseInput,
  runCooAutonomousBrain,
} from "@/lib/gtm/coo-autonomous-brain";
import {
  formatCooTelegramFyiReceipt,
  sendCooTelegramFyiReceipt,
} from "@/lib/gtm/telegram-fyi-receipt";

describe("Round-5 Track Z2: Zero-Click 40-Year COO Brain & FYI Receipt Formatter", () => {
  it("1. auto-commits in daily (no vertical mutation) and sunday modes when sample gates (>=30 sends, >=15 views) pass, and holds when below sample gate or founder-locked", async () => {
    // Below sample threshold (< 30 sends or < 15 human views) -> HOLD_SAMPLE_OR_COOLDOWN
    const lowSample = await runCooAutonomousBrain({
      mode: "daily",
      nowIso: "2026-12-20T14:05:00.000Z",
      currentConfig: DEFAULT_COO_CONFIG_SNAPSHOT,
      window7d: {
        sentEmails: 24,
        deliveredEmails: 24,
        humanViews: 11,
        sampleCmykDownloads: 3,
        checkout79Clicks: 1,
        paid79Count: 0,
      },
    });

    expect(lowSample.action_status).toBe("HOLD_SAMPLE_OR_COOLDOWN");
    expect(lowSample.cadence).toBe("DAILY_AUTO");
    expect(lowSample.bottleneck_stage).toBe("INSUFFICIENT_SAMPLE");
    expect(Object.keys(lowSample.mutation)).toHaveLength(0);
    expect(Object.keys(lowSample.applied_diff)).toHaveLength(0);
    expect(lowSample.next_optional_plan_cmd).toBeNull();

    // Founder manual lock active -> HOLD_FOUNDER_LOCKED with zero mutations
    const founderLocked = await runCooAutonomousBrain({
      mode: "daily",
      nowIso: "2026-12-20T14:05:00.000Z",
      currentConfig: {
        ...DEFAULT_COO_CONFIG_SNAPSHOT,
        active_hook_weights: { cny_print: 100, bfsg_risk: 0, ecoback_de: 0 },
        manual_lock_until: "2026-12-27T14:05:00.000Z",
      },
      window7d: {
        sentEmails: 60,
        deliveredEmails: 59,
        humanViews: 28,
        sampleCmykDownloads: 6,
        checkout79Clicks: 3,
        paid79Count: 2,
      },
    });

    expect(founderLocked.action_status).toBe("HOLD_FOUNDER_LOCKED");
    expect(Object.keys(founderLocked.mutation)).toHaveLength(0);
    expect(founderLocked.nextConfig.active_hook_weights).toEqual({
      cny_print: 100,
      bfsg_risk: 0,
      ecoback_de: 0,
    });

    // Daily mode above sample gates (>= 30 sends, >= 15 views) -> zero-click AUTO_COMMITTED, NO vertical_quota_weights mutation
    const dailyCommitted = await runCooAutonomousBrain({
      mode: "daily",
      nowIso: "2026-12-20T14:05:00.000Z",
      decisionId: "dec-daily-001",
      currentConfig: DEFAULT_COO_CONFIG_SNAPSHOT,
      window7d: {
        sentEmails: 48,
        deliveredEmails: 47,
        bouncedEmails: 1,
        humanViews: 22,
        sampleCmykDownloads: 6,
        checkout79Clicks: 4,
        paid79Count: 0,
      },
      hookPerformance7d: [
        { hook: "cny_print", sent: 20, human_views: 8, micro_conversions: 2, revenue_usd: 0 },
        { hook: "bfsg_risk", sent: 18, human_views: 10, micro_conversions: 6, checkout_clicks: 3, revenue_usd: 0 },
        { hook: "ecoback_de", sent: 10, human_views: 4, micro_conversions: 2, checkout_clicks: 1, revenue_usd: 0 },
      ],
    });

    expect(dailyCommitted.action_status).toBe("AUTO_COMMITTED");
    expect(dailyCommitted.cadence).toBe("DAILY_AUTO");
    expect(dailyCommitted.mutation.vertical_quota_weights).toBeUndefined();
    expect(dailyCommitted.next_optional_plan_cmd).toBeNull();
    expect(dailyCommitted.nextConfig.cta_79_microcopy_id).toBe(
      "V2_IMPORTER_GDPR_ZERO_COOKIE"
    );
    expect(dailyCommitted.nextConfig.warm_nudge_delay_mins).toBeGreaterThanOrEqual(90);
    expect(dailyCommitted.nextConfig.warm_nudge_delay_mins).toBeLessThanOrEqual(150);

    const hooks = dailyCommitted.nextConfig.active_hook_weights;
    expect(hooks.cny_print + hooks.bfsg_risk + hooks.ecoback_de).toBe(100);
    expect(hooks.cny_print).toBeGreaterThanOrEqual(10);
    expect(hooks.bfsg_risk).toBeGreaterThanOrEqual(10);
    expect(hooks.ecoback_de).toBeGreaterThanOrEqual(10);

    // Sunday mode above sample gates -> zero-click AUTO_COMMITTED including vertical rebalancing
    const sundayCommitted = await runCooAutonomousBrain({
      mode: "sunday",
      nowIso: "2026-12-20T13:00:00.000Z",
      decisionId: "dec-sunday-001",
      currentConfig: DEFAULT_COO_CONFIG_SNAPSHOT,
      cohorts7d: [
        {
          domain: "volt-balkon-smb.de",
          sub_vertical: "BALCONY_STORAGE",
          entity_region: "DE_EU",
          sent_leads: 14,
          human_dwell_20s: 9,
          sample_cmyk_download: 4,
          checkout_79_click: 3,
          paid_79: 2,
          paid_pro_1420: 1,
        },
        {
          domain: "rhein-velo-manufactur.de",
          sub_vertical: "EBIKE",
          entity_region: "CN_HK",
          sent_leads: 16,
          human_dwell_20s: 7,
          sample_cmyk_download: 2,
          checkout_79_click: 1,
          paid_79: 1,
        },
        {
          domain: "campkraft-portable.eu",
          sub_vertical: "PORTABLE_POWER",
          entity_region: "CN_HK",
          sent_leads: 12,
          human_dwell_20s: 3,
          sample_cmyk_download: 0,
          checkout_79_click: 0,
          paid_79: 0,
        },
      ],
    });

    expect(sundayCommitted.action_status).toBe("AUTO_COMMITTED");
    expect(sundayCommitted.cadence).toBe("SUNDAY_AUTO");
    expect(sundayCommitted.mutation.vertical_quota_weights).toBeDefined();
  });

  it("2. enforces post-2027-01-18 calendar pivot capping cny_print <= 15 and shifting weight to bfsg_risk & ecoback_de summing strictly to 100", async () => {
    const directPivot = applySeasonalPivot(
      { cny_print: 65, bfsg_risk: 20, ecoback_de: 15 },
      "2027-01-19T00:05:00.000Z"
    );

    expect(directPivot.wasCapped).toBe(true);
    expect(directPivot.phase).toBe("POST_JAN18_TRANSIT_AND_BFSG");
    expect(directPivot.weights.cny_print).toBeLessThanOrEqual(15);
    expect(directPivot.weights.cny_print).toBeGreaterThanOrEqual(10);
    expect(directPivot.weights.bfsg_risk).toBeGreaterThanOrEqual(10);
    expect(directPivot.weights.ecoback_de).toBeGreaterThanOrEqual(10);
    expect(
      directPivot.weights.cny_print +
        directPivot.weights.bfsg_risk +
        directPivot.weights.ecoback_de
    ).toBe(100);

    // Even when cny_print had massive historical telemetry prior to Jan 18, post-Jan-18 brain caps cny_print <= 15
    const postCutoffDecision = await runCooAutonomousBrain({
      mode: "daily",
      nowIso: "2027-01-22T14:05:00.000Z",
      currentConfig: DEFAULT_COO_CONFIG_SNAPSHOT, // cny_print: 60
      window7d: {
        sentEmails: 55,
        deliveredEmails: 54,
        humanViews: 26,
        sampleCmykDownloads: 7,
        checkout79Clicks: 4,
        paid79Count: 2,
      },
      hookPerformance7d: [
        { hook: "cny_print", sent: 35, human_views: 16, paid_79: 2, revenue_usd: 158 },
        { hook: "bfsg_risk", sent: 12, human_views: 6, micro_conversions: 3, revenue_usd: 0 },
        { hook: "ecoback_de", sent: 8, human_views: 4, micro_conversions: 2, revenue_usd: 0 },
      ],
    });

    expect(postCutoffDecision.action_status).toBe("AUTO_COMMITTED");
    expect(postCutoffDecision.seasonality.isAfterJan18PrintCutoff).toBe(true);
    expect(postCutoffDecision.nextConfig.active_hook_weights.cny_print).toBeLessThanOrEqual(15);
    expect(postCutoffDecision.nextConfig.active_hook_weights.cny_print).toBeGreaterThanOrEqual(10);
    expect(postCutoffDecision.nextConfig.active_hook_weights.bfsg_risk).toBeGreaterThan(25);
    expect(postCutoffDecision.nextConfig.active_hook_weights.ecoback_de).toBeGreaterThan(15);
    expect(
      postCutoffDecision.nextConfig.active_hook_weights.cny_print +
        postCutoffDecision.nextConfig.active_hook_weights.bfsg_risk +
        postCutoffDecision.nextConfig.active_hook_weights.ecoback_de
    ).toBe(100);
  });

  it("3. executes 2-pass Gemini REST when valid and seamlessly falls back to deterministic rule-based COO on timeout, HTTP 500, malformed JSON, or out-of-bounds/forbidden mutations", async () => {
    const baseInput = {
      mode: "daily" as const,
      nowIso: "2027-01-25T14:05:00.000Z",
      currentConfig: DEFAULT_COO_CONFIG_SNAPSHOT,
      env: {
        GEMINI_API_KEY: "test-gemini-key-offline",
        COO_GEMINI_MODEL: "gemini-2.5-pro",
      },
      window7d: {
        sentEmails: 44,
        deliveredEmails: 43,
        humanViews: 20,
        sampleCmykDownloads: 5,
        checkout79Clicks: 3,
        paid79Count: 1,
      },
    };

    // (a) Valid 2-pass Gemini REST JSON -> engineUsed === "gemini_2pass"
    const validTwoPassFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        bottleneck_stage: "CHECKOUT_TO_PAID_79",
                        red_team_finding:
                          "Post-Jan-18 print cutoff active; EU importer GDPR trust blocks checkout completion.",
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        coo_rationale:
                          "Cap cny_print at 12, shift weight to bfsg_risk 56 / ecoback_de 32, tighten nudge to 95m.",
                        mutation: {
                          active_hook_weights: {
                            cny_print: 12,
                            bfsg_risk: 56,
                            ecoback_de: 32,
                          },
                          cta_79_microcopy_id: "V2_IMPORTER_GDPR_ZERO_COOKIE",
                          warm_nudge_delay_mins: 95,
                        },
                        next_optional_plan_cmd: null,
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        )
      );

    const geminiSuccess = await runCooAutonomousBrain({
      ...baseInput,
      fetchFn: validTwoPassFetch,
    });
    expect(geminiSuccess.engineUsed).toBe("gemini_2pass");
    expect(geminiSuccess.action_status).toBe("AUTO_COMMITTED");
    expect(geminiSuccess.nextConfig.active_hook_weights).toEqual({
      cny_print: 12,
      bfsg_risk: 56,
      ecoback_de: 32,
    });
    expect(validTwoPassFetch).toHaveBeenCalledTimes(2);

    // (b) HTTP 500 -> deterministic_fallback
    const http500Fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("Internal Server Error", { status: 500 }));
    const fallback500 = await runCooAutonomousBrain({
      ...baseInput,
      fetchFn: http500Fetch,
    });
    expect(fallback500.engineUsed).toBe("deterministic_fallback");
    expect(fallback500.action_status).toBe("AUTO_COMMITTED");
    expect(fallback500.nextConfig.active_hook_weights.cny_print).toBeLessThanOrEqual(15);

    // (c) Timeout / AbortError -> deterministic_fallback
    const timeoutFetch = vi.fn<typeof fetch>().mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        })
    );
    const fallbackTimeout = await runCooAutonomousBrain({
      ...baseInput,
      llmTimeoutMs: 25,
      fetchFn: timeoutFetch,
    });
    expect(fallbackTimeout.engineUsed).toBe("deterministic_fallback");
    expect(fallbackTimeout.action_status).toBe("AUTO_COMMITTED");

    // (d) Out-of-bounds / immutable target JSON (e.g. hook sum != 100 or cny_print > 15 post-Jan-18 or forbidden key) -> deterministic_fallback
    const outOfBoundsFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      bottleneck_stage: "CHECKOUT_TO_PAID_79",
                      red_team_finding: "Try raising price or keeping CNY print at 75.",
                      coo_rationale: "Invalid hook weights and forbidden price key.",
                      mutation: {
                        active_hook_weights: {
                          cny_print: 75,
                          bfsg_risk: 20,
                          ecoback_de: 15, // sum 110 & >15 post-Jan-18
                        },
                        lock_79_price: 99,
                      },
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );
    const fallbackOutOfBounds = await runCooAutonomousBrain({
      ...baseInput,
      fetchFn: outOfBoundsFetch,
    });
    expect(fallbackOutOfBounds.engineUsed).toBe("deterministic_fallback");
    expect(fallbackOutOfBounds.action_status).toBe("AUTO_COMMITTED");
    expect(fallbackOutOfBounds.nextConfig.active_hook_weights).toEqual(
      fallback500.nextConfig.active_hook_weights
    );
    expect(
      (fallbackOutOfBounds.mutation as Record<string, unknown>).lock_79_price
    ).toBeUndefined();
  });

  it("4. rebalances vertical_quota_weights in Sunday Deep Mode toward highest revenue-per-lead while keeping >=15 floor, and emits <12-line /plan ONLY when 7d revenue < $1,500", async () => {
    // Case A: 7d revenue < $1,500 ($578 from BALCONY_STORAGE: 1x $79 + 1x $499, 0 from PORTABLE_POWER)
    const sundayUnderTarget = await runCooAutonomousBrain({
      mode: "sunday",
      nowIso: "2027-01-24T13:00:00.000Z",
      currentConfig: DEFAULT_COO_CONFIG_SNAPSHOT,
      cohorts7d: [
        {
          domain: "alpen-speicher-smb.de",
          sub_vertical: "BALCONY_STORAGE",
          entity_region: "DE_EU",
          sent_leads: 12,
          human_dwell_20s: 8,
          sample_cmyk_download: 4,
          checkout_79_click: 3,
          paid_79: 1,
          paid_single_499: 1, // $578 across 12 leads -> $48.17/lead
        },
        {
          domain: "nord-ebike-oem.cn",
          sub_vertical: "EBIKE",
          entity_region: "CN_HK",
          sent_leads: 15,
          human_dwell_20s: 6,
          sample_cmyk_download: 2,
          checkout_79_click: 1,
          paid_79: 1, // $79 across 15 leads -> $5.27/lead
        },
        {
          domain: "mini-powerpack-export.cn",
          sub_vertical: "PORTABLE_POWER",
          entity_region: "CN_HK",
          sent_leads: 20,
          human_dwell_20s: 2,
          sample_cmyk_download: 0,
          checkout_79_click: 0,
          paid_79: 0, // $0 across 20 leads
        },
      ],
    });

    expect(sundayUnderTarget.action_status).toBe("AUTO_COMMITTED");
    expect(sundayUnderTarget.metrics.netRevenue7dUsd).toBe(657);
    const vWeights = sundayUnderTarget.nextConfig.vertical_quota_weights;
    expect(vWeights.BALCONY_STORAGE).toBeGreaterThan(vWeights.EBIKE);
    expect(vWeights.EBIKE).toBeGreaterThan(vWeights.PORTABLE_POWER);
    expect(vWeights.PORTABLE_POWER).toBeGreaterThanOrEqual(15);
    expect(vWeights.BALCONY_STORAGE).toBeLessThanOrEqual(150);

    expect(sundayUnderTarget.next_optional_plan_cmd).not.toBeNull();
    expect(sundayUnderTarget.next_optional_plan_cmd!.startsWith("/plan ")).toBe(true);
    expect(
      sundayUnderTarget.next_optional_plan_cmd!.split(/\r?\n/).length
    ).toBeLessThan(12);

    // Case B: 7d revenue >= $1,500 ($1,499 + $420 + $79 = $1,998) -> next_optional_plan_cmd MUST be null
    const sundayAboveTarget = await runCooAutonomousBrain({
      mode: "sunday",
      nowIso: "2027-01-24T13:00:00.000Z",
      currentConfig: DEFAULT_COO_CONFIG_SNAPSHOT,
      cohorts7d: [
        {
          domain: "bavaria-solarstorage-gmbh.de",
          sub_vertical: "BALCONY_STORAGE",
          entity_region: "DE_EU",
          sent_leads: 18,
          human_dwell_20s: 11,
          sample_cmyk_download: 5,
          checkout_79_click: 4,
          paid_79: 1,
          paid_single_420: 1,
          paid_pro_1499: 1, // $1,998 >= $1,500
        },
        {
          domain: "urban-cargo-rad.de",
          sub_vertical: "EBIKE",
          entity_region: "DE_EU",
          sent_leads: 18,
          human_dwell_20s: 7,
          sample_cmyk_download: 2,
          checkout_79_click: 1,
          paid_79: 0,
        },
      ],
    });

    expect(sundayAboveTarget.metrics.netRevenue7dUsd).toBeGreaterThanOrEqual(1500);
    expect(sundayAboveTarget.next_optional_plan_cmd).toBeNull();
  });

  it("5. permanently strips EcoFlow (ecoflow.com, de.ecoflow.com), Anker / Anker SOLIX, and Sigenergy (sigenergy.com / 思格) from cohort scoring and /plan output", async () => {
    expect(isNegativeIcpEnterpriseInput("ecoflow.com").excluded).toBe(true);
    expect(isNegativeIcpEnterpriseInput("de.ecoflow.com").excluded).toBe(true);
    expect(isNegativeIcpEnterpriseInput("anker.com").excluded).toBe(true);
    expect(isNegativeIcpEnterpriseInput("ankersolix.com").excluded).toBe(true);
    expect(isNegativeIcpEnterpriseInput("sigenergy.com").excluded).toBe(true);
    expect(isNegativeIcpEnterpriseInput("上海思格新能源").excluded).toBe(true);
    expect(isNegativeIcpEnterpriseInput("rhein-balkonkraft-smb.de").excluded).toBe(
      false
    );

    // Inject fake massive revenue on PORTABLE_POWER via EcoFlow/Anker/Sigenergy enterprise traps,
    // while genuine SMB revenue is on EBIKE. Enterprise rows must be 100% stripped!
    const decision = await runCooAutonomousBrain({
      mode: "sunday",
      nowIso: "2027-01-10T13:00:00.000Z",
      currentConfig: DEFAULT_COO_CONFIG_SNAPSHOT,
      cohorts7d: [
        {
          domain: "ecoflow.com",
          brand_name: "EcoFlow",
          sub_vertical: "PORTABLE_POWER",
          sent_leads: 100,
          human_dwell_20s: 80,
          paid_pro_1499: 10, // $14,990 enterprise trap — must be ignored!
        },
        {
          domain: "de.ecoflow.com",
          brand_name: "EcoFlow DE",
          sub_vertical: "PORTABLE_POWER",
          sent_leads: 50,
          human_dwell_20s: 30,
          paid_pro_1499: 5,
        },
        {
          domain: "ankersolix.com",
          brand_name: "Anker SOLIX",
          sub_vertical: "BALCONY_STORAGE",
          sent_leads: 80,
          human_dwell_20s: 45,
          paid_pro_1499: 6,
        },
        {
          domain: "anker.com",
          brand_name: "Anker",
          sub_vertical: "PORTABLE_POWER",
          sent_leads: 40,
          human_dwell_20s: 20,
          paid_pro_1499: 3,
        },
        {
          domain: "sigenergy.com",
          brand_name: "Sigenergy 思格",
          sub_vertical: "BALCONY_STORAGE",
          sent_leads: 60,
          human_dwell_20s: 35,
          paid_pro_1499: 4,
        },
        // Genuine SMB cohorts: EBIKE wins on real SMB revenue ($578 vs $0)
        {
          domain: "velokraft-manufaktur.de",
          brand_name: "VeloKraft",
          sub_vertical: "EBIKE",
          entity_region: "DE_EU",
          sent_leads: 22,
          human_dwell_20s: 12,
          sample_cmyk_download: 4,
          checkout_79_click: 3,
          paid_79: 1,
          paid_single_499: 1,
        },
        {
          domain: "nomadbox-power-smb.eu",
          brand_name: "NomadBox SMB",
          sub_vertical: "PORTABLE_POWER",
          entity_region: "CN_HK",
          sent_leads: 14,
          human_dwell_20s: 5,
          sample_cmyk_download: 0,
          checkout_79_click: 0,
          paid_79: 0,
        },
      ],
    });

    expect(decision.excludedEnterpriseCount).toBe(5);
    expect(decision.metrics.sent7d).toBe(36); // Only 22 + 14 SMB sends!
    expect(decision.metrics.netRevenue7dUsd).toBe(578); // Only SMB revenue ($79 + $499)!
    expect(decision.nextConfig.vertical_quota_weights.EBIKE).toBeGreaterThan(
      decision.nextConfig.vertical_quota_weights.PORTABLE_POWER
    );

    const combinedText = `${decision.red_team_finding}\n${decision.coo_rationale}\n${
      decision.next_optional_plan_cmd ?? ""
    }`;
    expect(combinedText).not.toMatch(/ecoflow|anker|sigenergy|思格/i);
  });

  it("6. formats < 750 char Telegram FYI receipts with zero approval prompts, exact canonical badges, <= 64-byte coo_undo button, and dryRun-safe sender", async () => {
    const encoder = new TextEncoder();

    // (a) AUTO_COMMITTED with Sunday /plan and extra-long rationale -> strictly < 750 chars & coo_undo:<id> <= 64 bytes
    const committedReceipt = formatCooTelegramFyiReceipt({
      decisionId: "550e8400-e29b-41d4-a716-446655440000",
      cadence: "SUNDAY_AUTO",
      actionStatus: "AUTO_COMMITTED",
      netRevenue7dUsd: 657,
      warmLeadsCount: 24,
      appliedDiff: {
        active_hook_weights: {
          from: { cny_print: 60, bfsg_risk: 25, ecoback_de: 15 },
          to: { cny_print: 14, bfsg_risk: 54, ecoback_de: 32 },
        },
        vertical_quota_weights: {
          from: { EBIKE: 100, BALCONY_STORAGE: 100, PORTABLE_POWER: 100 },
          to: { EBIKE: 92, BALCONY_STORAGE: 145, PORTABLE_POWER: 28 },
        },
        cta_79_microcopy_id: {
          from: "V1_CNY_LOCK_NO_GTIN",
          to: "V2_IMPORTER_GDPR_ZERO_COOKIE",
        },
        warm_nudge_delay_mins: {
          from: 105,
          to: 95,
        },
      },
      cooRationale:
        "Please approve? 请审批 请确认 — 周度自治深调已将1月18日后印刷钩子压至14%，重配阳台储能配额至145以最大化单线索净现金流。" +
        "补充长文本边界测试".repeat(25),
      nextOptionalPlanCmd: [
        "/plan Close $843 weekly SMB DPP revenue gap:",
        "1. Add inline BYOC zero-custody liability proof next to $79 Creem lock button.",
        "2. Show 1-click $79 credit deduction math ($499->$420, $1,499->$1,420) on scorecard.",
        "3. Verify WCAG 2.2 AA & zero-cookie /(dpp)/01/* isolation via Vitest.",
      ].join("\n"),
    });

    expect(committedReceipt.text.startsWith("[自动调优已生效]")).toBe(true);
    expect(committedReceipt.text).toContain("Sunday 21:00");
    expect(committedReceipt.text).toContain("$657");
    expect(committedReceipt.text).toContain("24");
    expect(committedReceipt.text.length).toBeLessThan(750);
    expect(Array.from(committedReceipt.text).length).toBeLessThan(750);
    expect(committedReceipt.text).not.toMatch(
      /please\s+approve|waiting\s+for\s+approval|请审批|请确认/i
    );

    const btn = committedReceipt.replyMarkup?.inline_keyboard[0]?.[0];
    expect(btn).toBeDefined();
    expect(btn?.text).toBe("↩️ 撤销本次变更");
    expect(btn?.callback_data).toBe(
      "coo_undo:550e8400-e29b-41d4-a716-446655440000"
    );
    expect(encoder.encode(btn!.callback_data).byteLength).toBeLessThanOrEqual(64);

    // Even with an oversized 90-char decisionId, callback_data is truncated safely to <= 64 UTF-8 bytes
    const oversizedIdReceipt = formatCooTelegramFyiReceipt({
      decisionId: "decision-" + "x".repeat(90),
      cadence: "DAILY_AUTO",
      actionStatus: "AUTO_COMMITTED",
      netRevenue7dUsd: 158,
      warmLeadsCount: 16,
      appliedDiff: { warm_nudge_delay_mins: { from: 105, to: 95 } },
      cooRationale: "收紧高意向访问追单延迟至95分钟。",
    });
    expect(
      encoder.encode(oversizedIdReceipt.undoCallbackData!).byteLength
    ).toBeLessThanOrEqual(64);

    // (b) HOLD_SAMPLE_OR_COOLDOWN & AUTO_REVERTED_REGRESSION & HOLD_FOUNDER_LOCKED badges + no undo button
    const holdReceipt = formatCooTelegramFyiReceipt({
      decisionId: "dec-hold-1",
      cadence: "DAILY_AUTO",
      actionStatus: "HOLD_SAMPLE_OR_COOLDOWN",
      netRevenue7dUsd: 79,
      warmLeadsCount: 9,
      appliedDiff: {},
      cooRationale: "样本未满30封发送与15次真实访问，维持当前配置。",
    });
    expect(holdReceipt.text.startsWith("[样本积累中/维持原判]")).toBe(true);
    expect(holdReceipt.text).toContain("Daily 22:05");
    expect(holdReceipt.text).toContain("无参数变更");
    expect(holdReceipt.replyMarkup).toBeUndefined();

    const lockedReceipt = formatCooTelegramFyiReceipt({
      decisionId: "dec-lock-1",
      cadence: "DAILY_AUTO",
      actionStatus: "HOLD_FOUNDER_LOCKED",
      netRevenue7dUsd: 237,
      warmLeadsCount: 19,
      appliedDiff: {},
      cooRationale: "创始人锁定生效中。",
    });
    expect(lockedReceipt.text.startsWith("[创始人锁定中/维持原判]")).toBe(true);
    expect(lockedReceipt.replyMarkup).toBeUndefined();

    const revertedReceipt = formatCooTelegramFyiReceipt({
      decisionId: "dec-rev-1",
      cadence: "DAILY_AUTO",
      actionStatus: "AUTO_REVERTED_REGRESSION",
      netRevenue7dUsd: 158,
      warmLeadsCount: 31,
      appliedDiff: {
        cta_79_microcopy_id: {
          from: "V3_ECOBACK_DE_CHANNEL_PERK",
          to: "V1_CNY_LOCK_NO_GTIN",
        },
      },
      cooRationale: "新增22次真实访问微转化率下跌48%，自动回滚至上一版本。",
    });
    expect(revertedReceipt.text.startsWith("[劣化已自动回滚]")).toBe(true);
    expect(revertedReceipt.replyMarkup).toBeUndefined();

    // (c) sendCooTelegramFyiReceipt skips external HTTP in dryRun and posts reply_markup via mocked fetchFn
    const mockTgFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 9012 } }), {
        status: 200,
      })
    );

    const skippedDryRun = await sendCooTelegramFyiReceipt({
      receipt: committedReceipt,
      env: {
        TELEGRAM_BOT_TOKEN: "12345:fake_token",
        TELEGRAM_CRO_CHAT_ID: "-100998877",
      },
      fetchFn: mockTgFetch,
      dryRun: true,
    });
    expect(skippedDryRun.skipped).toBe(true);
    expect(mockTgFetch).not.toHaveBeenCalled();

    const sentLiveMock = await sendCooTelegramFyiReceipt({
      receipt: committedReceipt,
      env: {
        TELEGRAM_BOT_TOKEN: "12345:fake_token",
        TELEGRAM_CRO_CHAT_ID: "-100998877",
      },
      fetchFn: mockTgFetch,
      dryRun: false,
    });
    expect(sentLiveMock.sent).toBe(true);
    expect(sentLiveMock.messageId).toBe(9012);
    expect(mockTgFetch).toHaveBeenCalledTimes(1);

    const [, reqInit] = mockTgFetch.mock.calls[0]!;
    const parsedBody = JSON.parse(String(reqInit?.body)) as Record<string, unknown>;
    expect(parsedBody.chat_id).toBe("-100998877");
    expect(parsedBody.disable_web_page_preview).toBe(true);
    expect(parsedBody.reply_markup).toEqual(committedReceipt.replyMarkup);
  });

  it("7. [Round-10 Gate 5] reconciles First-Touch, Last-Touch, and Blended 50/50 4-Channel (PLAN_A..PLAN_D) revenue in Sunday simulation with zero double-counting and bounded b2b_shorts_cadence [2..5]", async () => {
    // 4 real SMB buyers + 1 duplicate event on buyer #1 + 2 Negative ICP enterprise giants that must be stripped:
    // - SMB 1 (alpenvolt-speicher.de): First=PLAN_A_OUTBOUND, Last=PLAN_C_IMPORTER, $79 + $1,420 net upgrade = $1,499 total cash (10.0d velocity)
    // - SMB 2 (rhein-pedelec.de): First=PLAN_B_MICROTOOL, Last=PLAN_B_MICROTOOL, direct $499 = $499 cash
    // - SMB 3 (nordsee-balkonsolar.de): First=PLAN_C_IMPORTER, Last=PLAN_D_ECOSYSTEM, $79 + $420 net upgrade = $499 total cash (6.0d velocity)
    // - SMB 4 (harz-powerstation.de): First=PLAN_D_ECOSYSTEM, Last=PLAN_D_ECOSYSTEM, $79 lock only = $79 cash
    // Exact verified net revenue = 1499 + 499 + 499 + 79 = $2,576.00
    const records = [
      {
        domain: "alpenvolt-speicher.de",
        first_touch_channel: "PLAN_A_OUTBOUND" as const,
        last_touch_channel: "PLAN_A_OUTBOUND" as const,
        paid_79: true,
        paid_79_at: "2027-01-01T10:00:00.000Z",
      },
      // Duplicate domain row after ocean-transit Plan C dealer check & $1,420 Pro net upgrade — must NOT double-count $79!
      {
        domain: "https://www.alpenvolt-speicher.de/",
        first_touch_channel: "PLAN_C_IMPORTER" as const,
        last_touch_channel: "PLAN_C_IMPORTER" as const,
        paid_79: true,
        paid_annual_sku: "PRO_UPGRADE_1420" as const,
        paid_79_at: "2027-01-01T10:00:00.000Z",
        upgraded_annual_at: "2027-01-11T10:00:00.000Z",
        importer_check_count: 2,
      },
      {
        domain: "rhein-pedelec.de",
        first_touch_channel: "PLAN_B_MICROTOOL" as const,
        last_touch_channel: "PLAN_B_MICROTOOL" as const,
        paid_annual_sku: "SINGLE_499" as const,
        tool_self_check_count: 1,
      },
      {
        domain: "nordsee-balkonsolar.de",
        first_touch_channel: "PLAN_C_IMPORTER" as const,
        last_touch_channel: "PLAN_D_ECOSYSTEM" as const,
        paid_79: true,
        paid_annual_sku: "SINGLE_UPGRADE_420" as const,
        paid_79_at: "2027-01-02T00:00:00.000Z",
        upgraded_annual_at: "2027-01-08T00:00:00.000Z",
        importer_check_count: 3,
      },
      {
        domain: "harz-powerstation.de",
        first_touch_channel: "PLAN_D_ECOSYSTEM" as const,
        last_touch_channel: "PLAN_D_ECOSYSTEM" as const,
        paid_79: true,
      },
      // Negative ICP enterprise traps — must be stripped with $0 counted
      {
        domain: "de.ecoflow.com",
        first_touch_channel: "PLAN_C_IMPORTER" as const,
        last_touch_channel: "PLAN_C_IMPORTER" as const,
        paid_annual_sku: "PRO_1499" as const,
      },
      {
        domain: "sigenergy.com",
        first_touch_channel: "PLAN_A_OUTBOUND" as const,
        last_touch_channel: "PLAN_A_OUTBOUND" as const,
        paid_annual_sku: "PRO_1499" as const,
      },
    ];

    const attr = evaluateFourChannelRevenueAttribution(records, 3);
    expect(attr.total_verified_net_revenue_usd).toBe(2576);
    expect(attr.sum_first_touch_revenue_usd).toBe(2576);
    expect(attr.sum_last_touch_revenue_usd).toBe(2576);
    expect(attr.sum_blended_50_50_revenue_usd).toBe(2576);
    expect(attr.double_count_delta_usd).toBe(0);
    expect(attr.reconciled_zero_double_count).toBe(true);
    expect(attr.excluded_enterprise_domains).toEqual(["de.ecoflow.com", "sigenergy.com"]);

    // Verify exact per-channel First-Touch vs Last-Touch vs 50/50 Blended split
    expect(attr.channels.PLAN_A_OUTBOUND.first_touch_revenue_usd).toBe(1499);
    expect(attr.channels.PLAN_A_OUTBOUND.last_touch_revenue_usd).toBe(0);
    expect(attr.channels.PLAN_A_OUTBOUND.blended_50_50_revenue_usd).toBe(749.5);
    expect(attr.channels.PLAN_A_OUTBOUND.avg_upgrade_velocity_days).toBe(10);

    expect(attr.channels.PLAN_B_MICROTOOL.first_touch_revenue_usd).toBe(499);
    expect(attr.channels.PLAN_B_MICROTOOL.last_touch_revenue_usd).toBe(499);
    expect(attr.channels.PLAN_B_MICROTOOL.blended_50_50_revenue_usd).toBe(499);

    expect(attr.channels.PLAN_C_IMPORTER.first_touch_revenue_usd).toBe(499);
    expect(attr.channels.PLAN_C_IMPORTER.last_touch_revenue_usd).toBe(1499);
    expect(attr.channels.PLAN_C_IMPORTER.blended_50_50_revenue_usd).toBe(999);
    expect(attr.channels.PLAN_C_IMPORTER.avg_upgrade_velocity_days).toBe(6);

    expect(attr.channels.PLAN_D_ECOSYSTEM.first_touch_revenue_usd).toBe(79);
    expect(attr.channels.PLAN_D_ECOSYSTEM.last_touch_revenue_usd).toBe(578); // 499 + 79
    expect(attr.channels.PLAN_D_ECOSYSTEM.blended_50_50_revenue_usd).toBe(328.5); // 249.5 + 79

    // Plan C Importer generated verified revenue ($999 blended) -> Sunday COO accelerates b2b_shorts_cadence from 3 -> 2
    expect(attr.recommended_b2b_shorts_cadence).toBe(2);

    const sundayDecision = await runCooAutonomousBrain({
      mode: "sunday",
      nowIso: "2027-01-10T21:00:00.000Z",
      currentConfig: { ...DEFAULT_COO_CONFIG_SNAPSHOT, b2b_shorts_cadence: 3 },
      window7d: {
        sentEmails: 48,
        deliveredEmails: 47,
        humanViews: 26,
        sampleCmykDownloads: 8,
        checkout79Clicks: 5,
        paid79Count: 3,
        paidSingle499Count: 1,
        paidSingle420Count: 1,
        paidPro1420Count: 1,
        netRevenueUsd: 2576,
      },
      channelAttribution7d: records,
    });

    expect(sundayDecision.action_status).toBe("AUTO_COMMITTED");
    expect(sundayDecision.channelAttribution?.reconciled_zero_double_count).toBe(true);
    expect(sundayDecision.channelAttribution?.total_verified_net_revenue_usd).toBe(2576);
    expect(sundayDecision.mutation.b2b_shorts_cadence).toBe(2);
    expect(sundayDecision.nextConfig.b2b_shorts_cadence).toBe(2);
  });
});
