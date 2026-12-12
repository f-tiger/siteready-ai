import { z } from "zod";

/**
 * Round-5 Track Z2 — Zero-Click 40-Year Adversarial B2B COO Brain
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge & Node 20/22:
 * - Zero `node:*` imports, zero native C++ addons
 * - Enforces Negative ICP Mandate (GEMINI.md §4: permanently strips/blocks EcoFlow, Anker,
 *   Anker SOLIX, Sigenergy / 思格, Jackery, Bluetti, Zendure, BYD, Huawei, Sungrow, etc.)
 * - Enforces Immutable Governance Exclusions (never mutates Creem SKU prices, OUTREACH_FROM_EMAIL,
 *   agiscorecard.com isolation, German UWG § 7 DE_EU cold-email block, or EU-Rep denylists)
 * - 2-Pass Adversarial Gemini REST JSON synthesis (`gemini-2.5-pro`, 6,500ms timeout) with
 *   100% deterministic rule-based 40-year Cross-Border Manufacturing & B2B COO fallback
 */

export const COO_HOOK_KEYS = ["cny_print", "bfsg_risk", "ecoback_de"] as const;
export type CooHookKey = (typeof COO_HOOK_KEYS)[number];

export const COO_SUB_VERTICALS = [
  "EBIKE",
  "BALCONY_STORAGE",
  "PORTABLE_POWER",
] as const;
export type CooSubVertical = (typeof COO_SUB_VERTICALS)[number];

export const CTA_79_MICROCOPY_IDS = [
  "V1_CNY_LOCK_NO_GTIN",
  "V2_IMPORTER_GDPR_ZERO_COOKIE",
  "V3_ECOBACK_DE_CHANNEL_PERK",
] as const;
export type Cta79MicrocopyId = (typeof CTA_79_MICROCOPY_IDS)[number];

export const SEASONAL_PHASE_MODES = [
  "AUTO_CALENDAR",
  "PRE_CNY_PRINT_URGENCY",
  "POST_JAN18_TRANSIT_AND_BFSG",
  "POST_FEB18_ENFORCEMENT_LIVE",
] as const;
export type SeasonalPhaseMode = (typeof SEASONAL_PHASE_MODES)[number];

export type ResolvedSeasonalPhase = Exclude<SeasonalPhaseMode, "AUTO_CALENDAR">;

export const COO_CADENCES = ["DAILY_AUTO", "SUNDAY_AUTO"] as const;
export type CooCadence = (typeof COO_CADENCES)[number];

export const COO_ACTION_STATUSES = [
  "AUTO_COMMITTED",
  "HOLD_SAMPLE_OR_COOLDOWN",
  "HOLD_FOUNDER_LOCKED",
  "AUTO_REVERTED_REGRESSION",
] as const;
export type CooActionStatus = (typeof COO_ACTION_STATUSES)[number];

export const COO_BOTTLENECK_STAGES = [
  "INSUFFICIENT_SAMPLE",
  "FOUNDER_MANUAL_LOCK",
  "REGRESSION_WATCHDOG_HOLD",
  "BOUNCE_DELIVERABILITY",
  "SEND_TO_DWELL",
  "DWELL_TO_SAMPLE_OR_CHECKOUT",
  "CHECKOUT_TO_PAID_79",
  "LOCK79_TO_ANNUAL_UPGRADE",
  "HEALTHY_SCALE",
] as const;
export type CooBottleneckStage = (typeof COO_BOTTLENECK_STAGES)[number];

export interface ActiveHookWeights {
  cny_print: number;
  bfsg_risk: number;
  ecoback_de: number;
}

export interface VerticalQuotaWeights {
  EBIKE: number;
  BALCONY_STORAGE: number;
  PORTABLE_POWER: number;
}

export const COO_ATTRIBUTION_CHANNELS = [
  "PLAN_A_OUTBOUND",
  "PLAN_B_MICROTOOL",
  "PLAN_C_IMPORTER",
  "PLAN_D_ECOSYSTEM",
] as const;
export type CooAttributionChannel = (typeof COO_ATTRIBUTION_CHANNELS)[number];

export interface CooBoundedMutation {
  active_hook_weights?: ActiveHookWeights;
  vertical_quota_weights?: VerticalQuotaWeights;
  cta_79_microcopy_id?: Cta79MicrocopyId;
  warm_nudge_delay_mins?: number;
  seasonal_phase_mode?: SeasonalPhaseMode;
  b2b_shorts_cadence?: number;
}

export interface CooConfigSnapshot {
  active_hook_weights: ActiveHookWeights;
  vertical_quota_weights: VerticalQuotaWeights;
  cta_79_microcopy_id: Cta79MicrocopyId;
  warm_nudge_delay_mins: number;
  seasonal_phase_mode: SeasonalPhaseMode;
  b2b_shorts_cadence?: number;
  manual_lock_until: string | null;
  updated_by?: string | null;
  updated_at?: string | null;
}

export type CooConfigSnapshotInput = Partial<CooConfigSnapshot>;

export const DEFAULT_COO_CONFIG_SNAPSHOT: CooConfigSnapshot = {
  active_hook_weights: {
    cny_print: 60,
    bfsg_risk: 25,
    ecoback_de: 15,
  },
  vertical_quota_weights: {
    EBIKE: 100,
    BALCONY_STORAGE: 100,
    PORTABLE_POWER: 100,
  },
  cta_79_microcopy_id: "V1_CNY_LOCK_NO_GTIN",
  warm_nudge_delay_mins: 105,
  seasonal_phase_mode: "AUTO_CALENDAR",
  b2b_shorts_cadence: 3,
  manual_lock_until: null,
};

export const JAN18_PRINT_CUTOFF_ISO = "2027-01-18T23:59:59.999Z";
export const FEB06_CNY_ISO = "2027-02-06T00:00:00.000Z";
export const FEB18_EU_DPP_ENFORCEMENT_ISO = "2027-02-18T00:00:00.000Z";

export const DEFAULT_COO_GEMINI_MODEL = "gemini-2.5-pro";
export const DEFAULT_COO_LLM_TIMEOUT_MS = 6_500;
export const DEFAULT_COO_MIN_SENDS_GATE = 30;
export const DEFAULT_COO_MIN_VIEWS_GATE = 15;
export const DEFAULT_COO_WEEKLY_REV_TARGET_USD = 1_500;

/**
 * Negative ICP Enterprise Denylist (GEMINI.md §4) — permanently excluded from
 * cohort scoring, telemetry aggregation, LLM prompts, and `/plan` output.
 */
const NEGATIVE_ICP_ROOT_DOMAINS = [
  "ecoflow.com",
  "ecoflow.de",
  "ecoflow.eu",
  "anker.com",
  "anker.de",
  "anker.eu",
  "ankersolix.com",
  "ankersolix.de",
  "ankersolix.eu",
  "sigenergy.com",
  "sigenergy.de",
  "sigenergy.eu",
  "jackery.com",
  "jackery.de",
  "jackery.eu",
  "bluettipower.com",
  "bluettipower.eu",
  "bluettipower.de",
  "bluetti.com",
  "bluetti.de",
  "bluetti.eu",
  "zendure.com",
  "zendure.de",
  "zendure.eu",
  "byd.com",
  "byd.de",
  "byd.eu",
  "huawei.com",
  "huawei.de",
  "huawei.eu",
  "sungrowpower.com",
  "sungrowpower.de",
  "sungrow.com",
  "growatt.com",
  "growatt.de",
  "goodwe.com",
  "goodwe.de",
  "deyeinverter.com",
  "deye.com",
  "deye.de",
  "catl.com",
  "catl.de",
  "sonnen.de",
  "sonnenbatterie.de",
  "senec.com",
  "senec.de",
  "tesla.com",
  "tesla.de",
  "bosch-ebike.com",
  "bosch-ebike.de",
  "shimano.com",
  "shimano.de",
  "giant-bicycles.com",
  "giant-bicycles.de",
  "specialized.com",
  "specialized.de",
] as const;

const NEGATIVE_ICP_BRAND_PATTERNS: ReadonlyArray<{ id: string; regex: RegExp }> = [
  { id: "ecoflow", regex: /\becoflow\b/i },
  { id: "anker", regex: /\banker(?:solix)?\b/i },
  { id: "ankersolix", regex: /ankersolix/i },
  { id: "sigenergy", regex: /\bsigenergy\b/i },
  { id: "思格", regex: /思格/ },
  { id: "jackery", regex: /\bjackery\b/i },
  { id: "bluetti", regex: /\bbluetti(?:power)?\b/i },
  { id: "zendure", regex: /\bzendure\b/i },
  { id: "byd", regex: /\bbyd\b/i },
  { id: "huawei", regex: /\bhuawei\b/i },
  { id: "sungrow", regex: /\bsungrow(?:power)?\b/i },
  { id: "growatt", regex: /\bgrowatt\b/i },
  { id: "goodwe", regex: /\bgoodwe\b/i },
  { id: "deye", regex: /\bdeye(?:inverter)?\b/i },
  { id: "catl", regex: /\bcatl\b/i },
  { id: "sonnen", regex: /\bsonnen(?:batterie)?\b/i },
  { id: "senec", regex: /\bsenec\b/i },
  { id: "tesla", regex: /\btesla\b/i },
  { id: "bosch-ebike", regex: /bosch[-_\s]?ebike/i },
  { id: "shimano", regex: /\bshimano\b/i },
  { id: "giant-bicycles", regex: /giant[-_\s]?bicycles/i },
  { id: "specialized", regex: /\bspecialized\b/i },
  { id: "public_ticker", regex: /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i },
];

const IMMUTABLE_EXCLUSION_PATTERNS: ReadonlyArray<{ id: string; regex: RegExp }> = [
  { id: "creem_pricing", regex: /\b(?:creem_sku|sku_price|lock_79_price|price_usd|creem_api)\b/i },
  { id: "sender_domain", regex: /\b(?:outreach_from_email|outreach_sender|agiscorecard\.com)\b/i },
  { id: "uwg_de_suppression", regex: /\b(?:disable_uwg|allow_de_eu_cold|override_uwg)\b/i },
  { id: "eu_rep_denylist", regex: /\b(?:apex[-_]?ce|prolinx|eurep[-_]?denylist)\b/i },
  { id: "html_injection", regex: /<\s*(?:script|iframe|html|body|a\s+href)/i },
];

/**
 * Strict Bounded Zod Schemas for Autonomous Mutations
 */
export const ActiveHookWeightsSchema = z
  .object({
    cny_print: z.number().int().min(10).max(80),
    bfsg_risk: z.number().int().min(10).max(80),
    ecoback_de: z.number().int().min(10).max(80),
  })
  .strict()
  .refine((w) => w.cny_print + w.bfsg_risk + w.ecoback_de === 100, {
    message: "active_hook_weights must sum strictly to 100.",
  });

const StoredHookWeightsSchema = z
  .object({
    cny_print: z.number().int().min(0).max(100),
    bfsg_risk: z.number().int().min(0).max(100),
    ecoback_de: z.number().int().min(0).max(100),
  })
  .strict()
  .refine((w) => w.cny_print + w.bfsg_risk + w.ecoback_de === 100, {
    message: "stored active_hook_weights must sum to 100.",
  });

export const VerticalQuotaWeightsSchema = z
  .object({
    EBIKE: z.number().int().min(15).max(150),
    BALCONY_STORAGE: z.number().int().min(15).max(150),
    PORTABLE_POWER: z.number().int().min(15).max(150),
  })
  .strict();

export const Cta79MicrocopyIdSchema = z.enum(CTA_79_MICROCOPY_IDS);
export const WarmNudgeDelayMinsSchema = z.number().int().min(90).max(150);
export const SeasonalPhaseModeSchema = z.enum(SEASONAL_PHASE_MODES);
export const B2bShortsCadenceSchema = z.number().int().min(2).max(5);

export const CooBoundedMutationSchema = z
  .object({
    active_hook_weights: ActiveHookWeightsSchema.optional(),
    vertical_quota_weights: VerticalQuotaWeightsSchema.optional(),
    cta_79_microcopy_id: Cta79MicrocopyIdSchema.optional(),
    warm_nudge_delay_mins: WarmNudgeDelayMinsSchema.optional(),
    seasonal_phase_mode: SeasonalPhaseModeSchema.optional(),
    b2b_shorts_cadence: B2bShortsCadenceSchema.optional(),
  })
  .strict();

const LlmPass1ProsecutorSchema = z.object({
  bottleneck_stage: z.enum(COO_BOTTLENECK_STAGES),
  red_team_finding: z.string().trim().min(5).max(420),
});

const LlmPass2DecisionSchema = z
  .object({
    bottleneck_stage: z.enum(COO_BOTTLENECK_STAGES).optional(),
    red_team_finding: z.string().trim().min(5).max(420).optional(),
    coo_rationale: z.string().trim().min(5).max(360),
    mutation: CooBoundedMutationSchema,
    next_optional_plan_cmd: z.string().trim().max(600).nullable().optional(),
  })
  .strict();

export interface CooHookTelemetryRow {
  hook: CooHookKey;
  domain?: string;
  brand_name?: string;
  sent?: number;
  delivered?: number;
  human_views?: number;
  micro_conversions?: number;
  checkout_clicks?: number;
  paid_79?: number;
  paid_single_420_or_499?: number;
  paid_pro_1420_or_1499?: number;
  revenue_usd?: number;
}

export interface CooCohortTelemetryRow {
  domain?: string;
  brand_name?: string;
  legal_entity?: string | null;
  sub_vertical: CooSubVertical | string;
  entity_region?: "CN_HK" | "DE_EU" | "OTHER" | string;
  hook?: CooHookKey;
  total_leads?: number;
  sent_leads?: number;
  delivered_emails?: number;
  bounced_emails?: number;
  human_dwell_20s?: number;
  preview_dpp_click?: number;
  sample_cmyk_download?: number;
  escape_hatch_expand?: number;
  checkout_79_click?: number;
  paid_79?: number;
  paid_annual?: number;
  paid_single_420?: number;
  paid_single_499?: number;
  paid_pro_1420?: number;
  paid_pro_1499?: number;
  revenue_usd?: number;
}

export interface CooWarmDomainTelemetryRow {
  domain: string;
  brand_name?: string;
  legal_entity?: string | null;
  sub_vertical?: string;
  entity_region?: string;
  engagement_score?: number;
  sample_cmyk_downloads?: number;
  checkout_79_clicks?: number;
  human_dwell_20s?: number;
}

export interface CooTelemetryWindowSummary {
  sentEmails?: number;
  deliveredEmails?: number;
  bouncedEmails?: number;
  complaintsCount?: number;
  humanViews?: number;
  previewDppClicks?: number;
  sampleCmykDownloads?: number;
  escapeHatchExpands?: number;
  checkout79Clicks?: number;
  microConversions?: number;
  warmLeadsCount?: number;
  paid79Count?: number;
  paidAnnualCount?: number;
  paidSingle420Count?: number;
  paidSingle499Count?: number;
  paidPro1420Count?: number;
  paidPro1499Count?: number;
  netRevenueUsd?: number;
}

export interface CooChannelAttributionRecord {
  domain: string;
  first_touch_channel: CooAttributionChannel;
  last_touch_channel: CooAttributionChannel;
  paid_79?: boolean | number;
  paid_annual_sku?:
    | "SINGLE_499"
    | "SINGLE_UPGRADE_420"
    | "PRO_1499"
    | "PRO_UPGRADE_1420"
    | null;
  net_cash_usd?: number;
  paid_79_at?: string | null;
  upgraded_annual_at?: string | null;
  importer_check_count?: number;
  tool_self_check_count?: number;
}

export interface CooSingleChannelAttributionMetrics {
  channel: CooAttributionChannel;
  first_touch_leads: number;
  last_touch_leads: number;
  first_touch_revenue_usd: number;
  last_touch_revenue_usd: number;
  blended_50_50_revenue_usd: number;
  paid_79_first_touch_count: number;
  upgraded_annual_first_touch_count: number;
  lock79_to_annual_upgrade_rate: number;
  avg_upgrade_velocity_days: number | null;
}

export interface CooFourChannelAttributionSummary {
  total_verified_net_revenue_usd: number;
  sum_first_touch_revenue_usd: number;
  sum_last_touch_revenue_usd: number;
  sum_blended_50_50_revenue_usd: number;
  double_count_delta_usd: number;
  reconciled_zero_double_count: boolean;
  excluded_enterprise_domains: string[];
  channels: Record<CooAttributionChannel, CooSingleChannelAttributionMetrics>;
  recommended_b2b_shorts_cadence: number;
}

export interface CooBrainEvaluationInput {
  mode: "daily" | "sunday";
  nowIso?: string;
  decisionId?: string;
  dryRun?: boolean;
  currentConfig?: CooConfigSnapshotInput;
  watchdogStatus?:
    | "READY_FOR_MUTATION"
    | "HOLD_SAMPLE_OR_COOLDOWN"
    | "AUTO_REVERTED_REGRESSION"
    | "HOLD_FOUNDER_LOCKED"
    | null;
  watchdogReason?: string | null;
  window24h?: CooTelemetryWindowSummary;
  window7d?: CooTelemetryWindowSummary;
  cohorts7d?: ReadonlyArray<CooCohortTelemetryRow>;
  cohorts24h?: ReadonlyArray<CooCohortTelemetryRow>;
  hookPerformance7d?: ReadonlyArray<CooHookTelemetryRow>;
  warmDomains?: ReadonlyArray<CooWarmDomainTelemetryRow>;
  seoGeo7d?: {
    ai_total_referrals?: number;
    search_total_referrals?: number;
    ai_intent_conversions?: number;
    search_intent_conversions?: number;
    ai_paid_conversions?: number;
    search_paid_conversions?: number;
    gsc_indexed_urls_pass_count?: number;
    mcp_referral_conversions_7d?: number;
    top_clusters?: ReadonlyArray<{
      cluster: string;
      organic_views_7d?: number;
      ai_referred_views_7d?: number;
      conversions_7d?: number;
    }>;
  } | null;
  litigationTriggers7d?: {
    total_audited_domains?: number;
    bfsg_sec14_missing_count?: number;
    bfsg_sec14_conv_rate?: number;
    untagged_pdf_count?: number;
    untagged_pdf_conv_rate?: number;
    vde_4105_risk_count?: number;
    vde_4105_conv_rate?: number;
  } | null;
  channelAttribution7d?: ReadonlyArray<CooChannelAttributionRecord> | null;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  llmTimeoutMs?: number;
}

export interface CooEvaluatedMetricsSummary {
  sent24h: number;
  sent7d: number;
  delivered7d: number;
  bounced7d: number;
  bounceRatePct7d: number;
  humanViews24h: number;
  humanViews7d: number;
  microConversions7d: number;
  microConvRate7d: number;
  sampleDownloads7d: number;
  checkoutClicks79_7d: number;
  warmLeadsCount7d: number;
  paid79Count7d: number;
  paidAnnualUpgrades7d: number;
  netRevenue24hUsd: number;
  netRevenue7dUsd: number;
  revenuePerDeliveredEmail7dUsd: number;
  stageRates: {
    sendToDwellRate: number;
    dwellToMicroOrCheckoutRate: number;
    checkoutToPaid79Rate: number;
    lock79ToAnnualUpgradeRate: number;
  };
}

export interface CooSeasonalityContext {
  phase: ResolvedSeasonalPhase;
  nowIso: string;
  isAfterJan18PrintCutoff: boolean;
  isAfterFeb6Cny: boolean;
  isAfterFeb18Enforcement: boolean;
  maxCnyPrintHookWeight: number;
}

export type CooAppliedDiffMap = Record<string, { from: unknown; to: unknown }>;

export interface CooBrainDecisionOutput {
  decision_id: string;
  decisionId: string;
  cadence: CooCadence;
  action_status: CooActionStatus;
  actionStatus: CooActionStatus;
  bottleneck_stage: CooBottleneckStage;
  bottleneckStage: CooBottleneckStage;
  red_team_finding: string;
  redTeamFinding: string;
  coo_rationale: string;
  cooRationale: string;
  mutation: CooBoundedMutation;
  applied_diff: CooAppliedDiffMap;
  appliedDiff: CooAppliedDiffMap;
  applied_diff_json: string;
  next_optional_plan_cmd: string | null;
  nextOptionalPlanCmd: string | null;
  views_at_commit: number;
  viewsAtCommit: number;
  micro_conv_rate_at_commit: number;
  microConvRateAtCommit: number;
  engineUsed: "gemini_2pass" | "deterministic_fallback";
  nextConfig: CooConfigSnapshot;
  seasonality: CooSeasonalityContext;
  metrics: CooEvaluatedMetricsSummary;
  channelAttribution?: CooFourChannelAttributionSummary | null;
  excludedEnterpriseCount: number;
  excludedEnterpriseDomains: string[];
}

function buildDecisionOutput(core: {
  decision_id: string;
  cadence: CooCadence;
  action_status: CooActionStatus;
  bottleneck_stage: CooBottleneckStage;
  red_team_finding: string;
  coo_rationale: string;
  mutation: CooBoundedMutation;
  applied_diff: CooAppliedDiffMap;
  applied_diff_json: string;
  next_optional_plan_cmd: string | null;
  views_at_commit: number;
  micro_conv_rate_at_commit: number;
  engineUsed: "gemini_2pass" | "deterministic_fallback";
  nextConfig: CooConfigSnapshot;
  seasonality: CooSeasonalityContext;
  metrics: CooEvaluatedMetricsSummary;
  channelAttribution?: CooFourChannelAttributionSummary | null;
  excludedEnterpriseCount: number;
  excludedEnterpriseDomains: string[];
}): CooBrainDecisionOutput {
  return {
    ...core,
    decisionId: core.decision_id,
    actionStatus: core.action_status,
    bottleneckStage: core.bottleneck_stage,
    redTeamFinding: core.red_team_finding,
    cooRationale: core.coo_rationale,
    appliedDiff: core.applied_diff,
    nextOptionalPlanCmd: core.next_optional_plan_cmd,
    viewsAtCommit: core.views_at_commit,
    microConvRateAtCommit: core.micro_conv_rate_at_commit,
  };
}

function cleanHostname(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
}

/**
 * Synchronous Negative ICP check enforcing GEMINI.md §4 on domains, brand names, and free text.
 */
export function isNegativeIcpEnterpriseInput(rawValue: string | null | undefined): {
  excluded: boolean;
  matchedRule: string | null;
} {
  if (!rawValue || typeof rawValue !== "string") {
    return { excluded: false, matchedRule: null };
  }
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { excluded: false, matchedRule: null };
  }

  const host = cleanHostname(trimmed);
  for (const root of NEGATIVE_ICP_ROOT_DOMAINS) {
    if (host === root || host.endsWith(`.${root}`)) {
      return { excluded: true, matchedRule: `domain:${root}` };
    }
    const brandStem = root.split(".")[0];
    if (brandStem && brandStem.length >= 5) {
      const hostLabels = host.split(".");
      if (hostLabels.includes(brandStem)) {
        return { excluded: true, matchedRule: `subdomain_brand:${brandStem}` };
      }
    }
  }

  for (const rule of NEGATIVE_ICP_BRAND_PATTERNS) {
    if (rule.regex.test(trimmed)) {
      return { excluded: true, matchedRule: `brand:${rule.id}` };
    }
  }

  return { excluded: false, matchedRule: null };
}

export function resolveCooSeasonalityContext(nowIso?: string): CooSeasonalityContext {
  const effectiveIso =
    nowIso && Number.isFinite(Date.parse(nowIso))
      ? new Date(Date.parse(nowIso)).toISOString()
      : new Date().toISOString();
  const nowMs = Date.parse(effectiveIso);

  const isAfterJan18PrintCutoff = nowMs > Date.parse(JAN18_PRINT_CUTOFF_ISO);
  const isAfterFeb6Cny = nowMs >= Date.parse(FEB06_CNY_ISO);
  const isAfterFeb18Enforcement = nowMs >= Date.parse(FEB18_EU_DPP_ENFORCEMENT_ISO);

  let phase: ResolvedSeasonalPhase = "PRE_CNY_PRINT_URGENCY";
  if (isAfterFeb18Enforcement) {
    phase = "POST_FEB18_ENFORCEMENT_LIVE";
  } else if (isAfterJan18PrintCutoff) {
    phase = "POST_JAN18_TRANSIT_AND_BFSG";
  }

  return {
    phase,
    nowIso: effectiveIso,
    isAfterJan18PrintCutoff,
    isAfterFeb6Cny,
    isAfterFeb18Enforcement,
    maxCnyPrintHookWeight: isAfterJan18PrintCutoff ? 15 : 80,
  };
}

/**
 * Deterministically normalizes and enforces seasonal caps on `active_hook_weights`:
 * - Integers each `>= 10`
 * - Exact sum `=== 100`
 * - After `2027-01-18T23:59:59.999Z`: `cny_print <= 15` (`[10..15]`), shifting excess weight
 *   deterministically to `bfsg_risk` and `ecoback_de`.
 */
export function applySeasonalPivot(
  rawWeights: ActiveHookWeights,
  nowIso?: string,
  preferEcobackShare = 0.35
): {
  weights: ActiveHookWeights;
  wasCapped: boolean;
  phase: ResolvedSeasonalPhase;
} {
  const seasonality = resolveCooSeasonalityContext(nowIso);
  const maxCny = seasonality.maxCnyPrintHookWeight; // 15 post-Jan-18, 80 pre-Jan-18

  const safeCnyRaw = Number.isFinite(rawWeights.cny_print) ? rawWeights.cny_print : 60;
  const safeBfsgRaw = Number.isFinite(rawWeights.bfsg_risk) ? rawWeights.bfsg_risk : 25;
  const safeEcoRaw = Number.isFinite(rawWeights.ecoback_de) ? rawWeights.ecoback_de : 15;

  const wasCapped = seasonality.isAfterJan18PrintCutoff && safeCnyRaw > maxCny;

  // First normalize positive proportions if raw weights don't sum to 100
  const posCny = Math.max(1, safeCnyRaw);
  const posBfsg = Math.max(1, safeBfsgRaw);
  const posEco = Math.max(1, safeEcoRaw);
  const rawTotal = posCny + posBfsg + posEco;

  let cny = Math.round((posCny / rawTotal) * 100);
  let bfsg = Math.round((posBfsg / rawTotal) * 100);
  let eco = 100 - cny - bfsg;

  // Enforce floor >= 10 on cny and seasonal ceiling <= maxCny
  if (cny > maxCny) {
    const excess = cny - maxCny;
    cny = maxCny;
    const clampedEcoShare = Math.min(0.75, Math.max(0.2, preferEcobackShare));
    const ecoAdd = Math.round(excess * clampedEcoShare);
    const bfsgAdd = excess - ecoAdd;
    bfsg += bfsgAdd;
    eco += ecoAdd;
  } else if (cny < 10) {
    const deficit = 10 - cny;
    cny = 10;
    if (bfsg >= eco) {
      bfsg -= deficit;
    } else {
      eco -= deficit;
    }
  }

  // Enforce floor >= 10 on bfsg and eco while preserving cny in [10..maxCny] and sum === 100
  if (bfsg < 10) {
    const need = 10 - bfsg;
    bfsg = 10;
    const takeFromEco = Math.min(need, Math.max(0, eco - 10));
    eco -= takeFromEco;
    const rem = need - takeFromEco;
    if (rem > 0) {
      cny = Math.max(10, cny - rem);
    }
  }

  if (eco < 10) {
    const need = 10 - eco;
    eco = 10;
    const takeFromBfsg = Math.min(need, Math.max(0, bfsg - 10));
    bfsg -= takeFromBfsg;
    const rem = need - takeFromBfsg;
    if (rem > 0) {
      cny = Math.max(10, cny - rem);
    }
  }

  // Final exact sum = 100 reconciliation without violating cny <= maxCny or >= 10 floors
  const sum = cny + bfsg + eco;
  if (sum !== 100) {
    const delta = 100 - sum;
    if (delta > 0) {
      bfsg += delta;
    } else {
      const reduce = -delta;
      const takeBfsg = Math.min(reduce, Math.max(0, bfsg - 10));
      bfsg -= takeBfsg;
      const takeEco = Math.min(reduce - takeBfsg, Math.max(0, eco - 10));
      eco -= takeEco;
      const takeCny = reduce - takeBfsg - takeEco;
      if (takeCny > 0) {
        cny = Math.max(10, cny - takeCny);
      }
    }
  }

  return {
    weights: {
      cny_print: cny,
      bfsg_risk: bfsg,
      ecoback_de: eco,
    },
    wasCapped,
    phase: seasonality.phase,
  };
}

function normalizeCurrentConfig(raw?: CooConfigSnapshotInput): CooConfigSnapshot {
  const parsedHooks = StoredHookWeightsSchema.safeParse(raw?.active_hook_weights);
  const parsedVerticals = VerticalQuotaWeightsSchema.safeParse(
    raw?.vertical_quota_weights
  );
  const parsedCta = Cta79MicrocopyIdSchema.safeParse(raw?.cta_79_microcopy_id);
  const parsedDelay = WarmNudgeDelayMinsSchema.safeParse(raw?.warm_nudge_delay_mins);
  const parsedPhase = SeasonalPhaseModeSchema.safeParse(raw?.seasonal_phase_mode);
  const parsedShortsCadence = B2bShortsCadenceSchema.safeParse(raw?.b2b_shorts_cadence);

  return {
    active_hook_weights: parsedHooks.success
      ? parsedHooks.data
      : { ...DEFAULT_COO_CONFIG_SNAPSHOT.active_hook_weights },
    vertical_quota_weights: parsedVerticals.success
      ? parsedVerticals.data
      : { ...DEFAULT_COO_CONFIG_SNAPSHOT.vertical_quota_weights },
    cta_79_microcopy_id: parsedCta.success
      ? parsedCta.data
      : DEFAULT_COO_CONFIG_SNAPSHOT.cta_79_microcopy_id,
    warm_nudge_delay_mins: parsedDelay.success
      ? parsedDelay.data
      : DEFAULT_COO_CONFIG_SNAPSHOT.warm_nudge_delay_mins,
    seasonal_phase_mode: parsedPhase.success
      ? parsedPhase.data
      : DEFAULT_COO_CONFIG_SNAPSHOT.seasonal_phase_mode,
    b2b_shorts_cadence: parsedShortsCadence.success
      ? parsedShortsCadence.data
      : (DEFAULT_COO_CONFIG_SNAPSHOT.b2b_shorts_cadence ?? 3),
    manual_lock_until:
      typeof raw?.manual_lock_until === "string" && raw.manual_lock_until.trim()
        ? raw.manual_lock_until.trim()
        : null,
    updated_by: raw?.updated_by ?? null,
    updated_at: raw?.updated_at ?? null,
  };
}

function parseEnvNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function nonNeg(val: number | undefined | null): number {
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0;
}

function calculateCohortRowRevenueUsd(row: CooCohortTelemetryRow): number {
  if (typeof row.revenue_usd === "number" && Number.isFinite(row.revenue_usd)) {
    return Math.max(0, row.revenue_usd);
  }
  const p79 = nonNeg(row.paid_79);
  const p420 = nonNeg(row.paid_single_420);
  const p499 = nonNeg(row.paid_single_499);
  const p1420 = nonNeg(row.paid_pro_1420);
  const p1499 = nonNeg(row.paid_pro_1499);
  const explicitAnnualCount = p420 + p499 + p1420 + p1499;
  const genericAnnual = Math.max(0, nonNeg(row.paid_annual) - explicitAnnualCount);

  return (
    p79 * 79 +
    p420 * 420 +
    p499 * 499 +
    p1420 * 1420 +
    p1499 * 1499 +
    genericAnnual * 499
  );
}

function calculateWindowRevenueUsd(win?: CooTelemetryWindowSummary): number {
  if (!win) return 0;
  if (typeof win.netRevenueUsd === "number" && Number.isFinite(win.netRevenueUsd)) {
    return Math.max(0, win.netRevenueUsd);
  }
  const p79 = nonNeg(win.paid79Count);
  const p420 = nonNeg(win.paidSingle420Count);
  const p499 = nonNeg(win.paidSingle499Count);
  const p1420 = nonNeg(win.paidPro1420Count);
  const p1499 = nonNeg(win.paidPro1499Count);
  const explicitAnnual = p420 + p499 + p1420 + p1499;
  const genericAnnual = Math.max(0, nonNeg(win.paidAnnualCount) - explicitAnnual);

  return (
    p79 * 79 +
    p420 * 420 +
    p499 * 499 +
    p1420 * 1420 +
    p1499 * 1499 +
    genericAnnual * 499
  );
}

interface SanitizedTelemetryBundle {
  smbCohorts7d: CooCohortTelemetryRow[];
  smbCohorts24h: CooCohortTelemetryRow[];
  smbHooks7d: CooHookTelemetryRow[];
  smbWarmDomains: CooWarmDomainTelemetryRow[];
  excludedEnterpriseCount: number;
  excludedEnterpriseDomains: string[];
  metrics: CooEvaluatedMetricsSummary;
}

function sanitizeAndAggregateTelemetry(
  input: CooBrainEvaluationInput
): SanitizedTelemetryBundle {
  const excludedSet = new Set<string>();
  let excludedCount = 0;

  const recordExcluded = (label: string | undefined | null) => {
    excludedCount += 1;
    if (label && label.trim()) {
      excludedSet.add(cleanHostname(label) || label.trim());
    }
  };

  let stripped7dSent = 0;
  let stripped7dDelivered = 0;
  let stripped7dBounced = 0;
  let stripped7dViews = 0;
  let stripped7dSamples = 0;
  let stripped7dPreviews = 0;
  let stripped7dEscapes = 0;
  let stripped7dCheckouts = 0;
  let stripped7dPaid79 = 0;
  let stripped7dPaidAnnual = 0;
  let stripped7dRev = 0;

  const smbCohorts7d: CooCohortTelemetryRow[] = [];
  for (const row of input.cohorts7d ?? []) {
    const domCheck = isNegativeIcpEnterpriseInput(row.domain);
    const brandCheck = isNegativeIcpEnterpriseInput(row.brand_name);
    const entityCheck = isNegativeIcpEnterpriseInput(row.legal_entity);
    if (domCheck.excluded || brandCheck.excluded || entityCheck.excluded) {
      recordExcluded(row.domain || row.brand_name || row.legal_entity);
      stripped7dSent += nonNeg(row.sent_leads);
      stripped7dDelivered += nonNeg(row.delivered_emails ?? row.sent_leads);
      stripped7dBounced += nonNeg(row.bounced_emails);
      stripped7dViews += nonNeg(row.human_dwell_20s);
      stripped7dSamples += nonNeg(row.sample_cmyk_download);
      stripped7dPreviews += nonNeg(row.preview_dpp_click);
      stripped7dEscapes += nonNeg(row.escape_hatch_expand);
      stripped7dCheckouts += nonNeg(row.checkout_79_click);
      stripped7dPaid79 += nonNeg(row.paid_79);
      stripped7dPaidAnnual +=
        nonNeg(row.paid_annual) ||
        nonNeg(row.paid_single_420) +
          nonNeg(row.paid_single_499) +
          nonNeg(row.paid_pro_1420) +
          nonNeg(row.paid_pro_1499);
      stripped7dRev += calculateCohortRowRevenueUsd(row);
      continue;
    }
    smbCohorts7d.push(row);
  }

  const smbCohorts24h: CooCohortTelemetryRow[] = [];
  for (const row of input.cohorts24h ?? []) {
    if (
      isNegativeIcpEnterpriseInput(row.domain).excluded ||
      isNegativeIcpEnterpriseInput(row.brand_name).excluded ||
      isNegativeIcpEnterpriseInput(row.legal_entity).excluded
    ) {
      recordExcluded(row.domain || row.brand_name || row.legal_entity);
      continue;
    }
    smbCohorts24h.push(row);
  }

  const smbHooks7d: CooHookTelemetryRow[] = [];
  for (const row of input.hookPerformance7d ?? []) {
    if (
      isNegativeIcpEnterpriseInput(row.domain).excluded ||
      isNegativeIcpEnterpriseInput(row.brand_name).excluded
    ) {
      recordExcluded(row.domain || row.brand_name);
      continue;
    }
    smbHooks7d.push(row);
  }

  const smbWarmDomains: CooWarmDomainTelemetryRow[] = [];
  for (const row of input.warmDomains ?? []) {
    if (
      isNegativeIcpEnterpriseInput(row.domain).excluded ||
      isNegativeIcpEnterpriseInput(row.brand_name).excluded ||
      isNegativeIcpEnterpriseInput(row.legal_entity).excluded
    ) {
      recordExcluded(row.domain || row.brand_name || row.legal_entity);
      continue;
    }
    smbWarmDomains.push(row);
  }

  // Sum SMB cohorts
  const cohortAgg7d = smbCohorts7d.reduce(
    (acc, r) => {
      const sent = nonNeg(r.sent_leads);
      const bounced = nonNeg(r.bounced_emails);
      const delivered =
        r.delivered_emails !== undefined
          ? nonNeg(r.delivered_emails)
          : Math.max(0, sent - bounced);
      const annual =
        nonNeg(r.paid_annual) ||
        nonNeg(r.paid_single_420) +
          nonNeg(r.paid_single_499) +
          nonNeg(r.paid_pro_1420) +
          nonNeg(r.paid_pro_1499);
      acc.sent += sent;
      acc.delivered += delivered;
      acc.bounced += bounced;
      acc.views += nonNeg(r.human_dwell_20s);
      acc.previews += nonNeg(r.preview_dpp_click);
      acc.samples += nonNeg(r.sample_cmyk_download);
      acc.escapes += nonNeg(r.escape_hatch_expand);
      acc.checkouts += nonNeg(r.checkout_79_click);
      acc.paid79 += nonNeg(r.paid_79);
      acc.paidAnnual += annual;
      acc.revenue += calculateCohortRowRevenueUsd(r);
      return acc;
    },
    {
      sent: 0,
      delivered: 0,
      bounced: 0,
      views: 0,
      previews: 0,
      samples: 0,
      escapes: 0,
      checkouts: 0,
      paid79: 0,
      paidAnnual: 0,
      revenue: 0,
    }
  );

  const cohortAgg24h = smbCohorts24h.reduce(
    (acc, r) => {
      acc.sent += nonNeg(r.sent_leads);
      acc.views += nonNeg(r.human_dwell_20s);
      acc.revenue += calculateCohortRowRevenueUsd(r);
      return acc;
    },
    { sent: 0, views: 0, revenue: 0 }
  );

  const win7d = input.window7d;
  const hasExplicitWin7d = Boolean(win7d);
  // If window7d appears to include the raw unfiltered cohort totals, subtract stripped enterprise amounts
  const rawCohortTotalSent = cohortAgg7d.sent + stripped7dSent;
  const shouldDeductStripped =
    hasExplicitWin7d &&
    stripped7dSent > 0 &&
    nonNeg(win7d?.sentEmails) >= rawCohortTotalSent;

  const sent7d = hasExplicitWin7d
    ? win7d?.sentEmails !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.sentEmails) - (shouldDeductStripped ? stripped7dSent : 0)
        )
      : cohortAgg7d.sent
    : cohortAgg7d.sent;

  const bounced7d = hasExplicitWin7d
    ? win7d?.bouncedEmails !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.bouncedEmails) - (shouldDeductStripped ? stripped7dBounced : 0)
        )
      : cohortAgg7d.bounced
    : cohortAgg7d.bounced;

  const delivered7d = hasExplicitWin7d
    ? win7d?.deliveredEmails !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.deliveredEmails) -
            (shouldDeductStripped ? stripped7dDelivered : 0)
        )
      : Math.max(0, sent7d - bounced7d)
    : cohortAgg7d.delivered > 0
      ? cohortAgg7d.delivered
      : Math.max(0, sent7d - bounced7d);

  const humanViews7d = hasExplicitWin7d
    ? win7d?.humanViews !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.humanViews) - (shouldDeductStripped ? stripped7dViews : 0)
        )
      : cohortAgg7d.views
    : cohortAgg7d.views;

  const sampleDownloads7d = hasExplicitWin7d
    ? win7d?.sampleCmykDownloads !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.sampleCmykDownloads) -
            (shouldDeductStripped ? stripped7dSamples : 0)
        )
      : cohortAgg7d.samples
    : cohortAgg7d.samples;

  const previewClicks7d = hasExplicitWin7d
    ? win7d?.previewDppClicks !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.previewDppClicks) -
            (shouldDeductStripped ? stripped7dPreviews : 0)
        )
      : cohortAgg7d.previews
    : cohortAgg7d.previews;

  const escapeExpands7d = hasExplicitWin7d
    ? win7d?.escapeHatchExpands !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.escapeHatchExpands) -
            (shouldDeductStripped ? stripped7dEscapes : 0)
        )
      : cohortAgg7d.escapes
    : cohortAgg7d.escapes;

  const checkoutClicks79_7d = hasExplicitWin7d
    ? win7d?.checkout79Clicks !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.checkout79Clicks) -
            (shouldDeductStripped ? stripped7dCheckouts : 0)
        )
      : cohortAgg7d.checkouts
    : cohortAgg7d.checkouts;

  const paid79Count7d = hasExplicitWin7d
    ? win7d?.paid79Count !== undefined
      ? Math.max(
          0,
          nonNeg(win7d.paid79Count) - (shouldDeductStripped ? stripped7dPaid79 : 0)
        )
      : cohortAgg7d.paid79
    : cohortAgg7d.paid79;

  const explicitAnnualWin =
    nonNeg(win7d?.paidSingle420Count) +
    nonNeg(win7d?.paidSingle499Count) +
    nonNeg(win7d?.paidPro1420Count) +
    nonNeg(win7d?.paidPro1499Count);
  const rawWinAnnual = Math.max(nonNeg(win7d?.paidAnnualCount), explicitAnnualWin);

  const paidAnnualUpgrades7d = hasExplicitWin7d
    ? win7d?.paidAnnualCount !== undefined || explicitAnnualWin > 0
      ? Math.max(
          0,
          rawWinAnnual - (shouldDeductStripped ? stripped7dPaidAnnual : 0)
        )
      : cohortAgg7d.paidAnnual
    : cohortAgg7d.paidAnnual;

  const computedMicro7d =
    sampleDownloads7d +
    previewClicks7d +
    escapeExpands7d +
    checkoutClicks79_7d +
    paid79Count7d +
    paidAnnualUpgrades7d;

  const microConversions7d =
    win7d?.microConversions !== undefined
      ? Math.max(0, nonNeg(win7d.microConversions))
      : computedMicro7d;

  const netRevenue7dUsd = hasExplicitWin7d
    ? win7d?.netRevenueUsd !== undefined ||
      win7d?.paid79Count !== undefined ||
      win7d?.paidAnnualCount !== undefined ||
      explicitAnnualWin > 0
      ? Math.max(
          0,
          calculateWindowRevenueUsd(win7d) -
            (shouldDeductStripped ? stripped7dRev : 0)
        )
      : cohortAgg7d.revenue
    : cohortAgg7d.revenue;

  const sent24h =
    input.window24h?.sentEmails !== undefined
      ? nonNeg(input.window24h.sentEmails)
      : cohortAgg24h.sent;
  const humanViews24h =
    input.window24h?.humanViews !== undefined
      ? nonNeg(input.window24h.humanViews)
      : cohortAgg24h.views;
  const netRevenue24hUsd =
    input.window24h !== undefined
      ? calculateWindowRevenueUsd(input.window24h)
      : cohortAgg24h.revenue;

  const warmLeadsCount7d =
    win7d?.warmLeadsCount !== undefined
      ? nonNeg(win7d.warmLeadsCount)
      : smbWarmDomains.length > 0
        ? smbWarmDomains.length
        : humanViews7d;

  const bounceRatePct7d =
    sent7d > 0 ? Number(((bounced7d / sent7d) * 100).toFixed(2)) : 0;
  const microConvRate7d =
    humanViews7d > 0
      ? Number((microConversions7d / humanViews7d).toFixed(4))
      : 0;
  const revenuePerDeliveredEmail7dUsd = Number(
    (netRevenue7dUsd / Math.max(1, delivered7d)).toFixed(2)
  );

  const sendToDwellRate = Number(
    (humanViews7d / Math.max(1, delivered7d)).toFixed(4)
  );
  const dwellToMicroOrCheckoutRate = Number(
    (
      (sampleDownloads7d +
        previewClicks7d +
        escapeExpands7d +
        checkoutClicks79_7d) /
      Math.max(1, humanViews7d)
    ).toFixed(4)
  );
  const checkoutDenominator = Math.max(
    1,
    checkoutClicks79_7d > 0
      ? checkoutClicks79_7d
      : sampleDownloads7d > 0
        ? sampleDownloads7d
        : humanViews7d
  );
  const checkoutToPaid79Rate = Number(
    ((paid79Count7d + paidAnnualUpgrades7d) / checkoutDenominator).toFixed(4)
  );
  const lock79ToAnnualUpgradeRate = Number(
    (paidAnnualUpgrades7d / Math.max(1, paid79Count7d)).toFixed(4)
  );

  return {
    smbCohorts7d,
    smbCohorts24h,
    smbHooks7d,
    smbWarmDomains,
    excludedEnterpriseCount: excludedCount,
    excludedEnterpriseDomains: Array.from(excludedSet).sort(),
    metrics: {
      sent24h,
      sent7d,
      delivered7d,
      bounced7d,
      bounceRatePct7d,
      humanViews24h,
      humanViews7d,
      microConversions7d,
      microConvRate7d,
      sampleDownloads7d,
      checkoutClicks79_7d,
      warmLeadsCount7d,
      paid79Count7d,
      paidAnnualUpgrades7d,
      netRevenue24hUsd,
      netRevenue7dUsd,
      revenuePerDeliveredEmail7dUsd,
      stageRates: {
        sendToDwellRate,
        dwellToMicroOrCheckoutRate,
        checkoutToPaid79Rate,
        lock79ToAnnualUpgradeRate,
      },
    },
  };
}

function diagnoseBottleneckAndRedTeam(
  metrics: CooEvaluatedMetricsSummary,
  seasonality: CooSeasonalityContext
): {
  bottleneckStage: CooBottleneckStage;
  redTeamFinding: string;
} {
  if (metrics.bounceRatePct7d >= 4.5) {
    return {
      bottleneckStage: "BOUNCE_DELIVERABILITY",
      redTeamFinding: `7d bounce rate is ${metrics.bounceRatePct7d}% (${metrics.bounced7d}/${metrics.sent7d}); sender reputation risk outweighs aggressive cadence.`,
    };
  }

  if (metrics.stageRates.sendToDwellRate < 0.18) {
    return {
      bottleneckStage: "SEND_TO_DWELL",
      redTeamFinding: `Send-to-dwell conversion is ${(metrics.stageRates.sendToDwellRate * 100).toFixed(1)}% (${metrics.humanViews7d}/${metrics.delivered7d}); subject/hook angle under-resonates (${seasonality.phase}).`,
    };
  }

  if (metrics.stageRates.dwellToMicroOrCheckoutRate < 0.25) {
    return {
      bottleneckStage: "DWELL_TO_SAMPLE_OR_CHECKOUT",
      redTeamFinding: `Dwell-to-action rate is ${(metrics.stageRates.dwellToMicroOrCheckoutRate * 100).toFixed(1)}% across ${metrics.humanViews7d} warm views; EU importer trust/cookie friction blocks $79 lock clicks.`,
    };
  }

  if (
    (metrics.checkoutClicks79_7d >= 2 || metrics.sampleDownloads7d >= 3) &&
    metrics.paid79Count7d + metrics.paidAnnualUpgrades7d === 0
  ) {
    return {
      bottleneckStage: "CHECKOUT_TO_PAID_79",
      redTeamFinding: `High artifact intent (${metrics.sampleDownloads7d} CMYK samples, ${metrics.checkoutClicks79_7d} checkout clicks) yielded $0 paid locks; $79 CTA microcopy & nudge timing need tightening.`,
    };
  }

  if (metrics.paid79Count7d >= 2 && metrics.paidAnnualUpgrades7d === 0) {
    return {
      bottleneckStage: "LOCK79_TO_ANNUAL_UPGRADE",
      redTeamFinding: `${metrics.paid79Count7d} paid $79 pre-locks collected ($${metrics.netRevenue7dUsd} 7d) but 0 converted to $420/$1,420 transit annual upgrades.`,
    };
  }

  if (metrics.stageRates.checkoutToPaid79Rate < 0.25) {
    return {
      bottleneckStage: "CHECKOUT_TO_PAID_79",
      redTeamFinding: `Checkout-to-paid $79 conversion is ${(metrics.stageRates.checkoutToPaid79Rate * 100).toFixed(1)}% ($${metrics.revenuePerDeliveredEmail7dUsd}/email); checkout reassurance gap persists.`,
    };
  }

  return {
    bottleneckStage: "HEALTHY_SCALE",
    redTeamFinding: `7d net cash $${metrics.netRevenue7dUsd} ($${metrics.revenuePerDeliveredEmail7dUsd}/delivered email) with ${(metrics.microConvRate7d * 100).toFixed(1)}% micro-conv; shift budget to top unit-economics angles.`,
  };
}

function scoreHooksDeterministically(
  bundle: SanitizedTelemetryBundle,
  currentConfig: CooConfigSnapshot,
  seasonality: CooSeasonalityContext,
  bottleneckStage: CooBottleneckStage,
  seoGeo7d?: CooBrainEvaluationInput["seoGeo7d"],
  mode?: "daily" | "sunday",
  litigationTriggers7d?: CooBrainEvaluationInput["litigationTriggers7d"]
): ActiveHookWeights {
  const hookScores: Record<CooHookKey, number> = {
    cny_print: seasonality.isAfterJan18PrintCutoff ? 12 : 45,
    bfsg_risk: seasonality.isAfterJan18PrintCutoff ? 52 : 32,
    ecoback_de: seasonality.isAfterJan18PrintCutoff ? 36 : 23,
  };

  if (mode === "sunday" && litigationTriggers7d) {
    const bfsgConv = nonNeg(litigationTriggers7d.bfsg_sec14_conv_rate);
    const pdfConv = nonNeg(litigationTriggers7d.untagged_pdf_conv_rate);
    const vdeConv = nonNeg(litigationTriggers7d.vde_4105_conv_rate);
    if (bfsgConv > 0 || pdfConv > 0) {
      hookScores.bfsg_risk += Math.min(18, (bfsgConv + pdfConv) * 20);
    }
    if (vdeConv > 0) {
      hookScores.ecoback_de += Math.min(16, vdeConv * 24);
      hookScores.bfsg_risk += Math.min(10, vdeConv * 12);
    }
  }

  if (mode === "sunday" && seoGeo7d) {
    const aiPaid = nonNeg(seoGeo7d.ai_paid_conversions);
    const searchPaid = nonNeg(seoGeo7d.search_paid_conversions);
    const gscIndexed = nonNeg(seoGeo7d.gsc_indexed_urls_pass_count);
    const mcpConv = nonNeg(seoGeo7d.mcp_referral_conversions_7d);
    if (aiPaid + searchPaid > 0) {
      hookScores.bfsg_risk += searchPaid * 6 + aiPaid * 4;
      hookScores.ecoback_de += aiPaid * 6 + searchPaid * 4;
    }
    if (gscIndexed > 0 || mcpConv > 0) {
      hookScores.bfsg_risk += Math.min(12, gscIndexed * 0.5) + mcpConv * 6;
      hookScores.ecoback_de += Math.min(10, gscIndexed * 0.4) + mcpConv * 6;
    }
    for (const c of seoGeo7d.top_clusters ?? []) {
      const clusterScore =
        nonNeg(c.conversions_7d) * 14 +
        nonNeg(c.ai_referred_views_7d) * 0.6 +
        nonNeg(c.organic_views_7d) * 0.3;
      if (clusterScore <= 0) continue;
      if (c.cluster === "BFSG_STOREFRONT_GUIDE") {
        hookScores.bfsg_risk += clusterScore;
      } else if (
        c.cluster === "VENDOR_COMPARISON_MATRIX" ||
        c.cluster === "BATTERY_CATEGORY_PLAYBOOK"
      ) {
        hookScores.ecoback_de += clusterScore * 0.6;
        if (!seasonality.isAfterJan18PrintCutoff) {
          hookScores.cny_print += clusterScore * 0.4;
        } else {
          hookScores.bfsg_risk += clusterScore * 0.4;
        }
      } else if (c.cluster === "FREE_COMPLIANCE_MICROTOOL") {
        if (!seasonality.isAfterJan18PrintCutoff) {
          hookScores.cny_print += clusterScore * 0.55;
        }
        hookScores.bfsg_risk += clusterScore * 0.45;
      }
    }
  }

  if (bundle.smbHooks7d.length > 0) {
    for (const row of bundle.smbHooks7d) {
      if (!COO_HOOK_KEYS.includes(row.hook)) continue;
      const denom = Math.max(4, nonNeg(row.delivered ?? row.sent ?? row.human_views) || 8);
      const rev =
        row.revenue_usd !== undefined
          ? nonNeg(row.revenue_usd)
          : nonNeg(row.paid_79) * 79 +
            nonNeg(row.paid_single_420_or_499) * 450 +
            nonNeg(row.paid_pro_1420_or_1499) * 1450;
      const weightedCashAndIntent =
        rev * 1.35 +
        nonNeg(row.paid_79) * 95 +
        nonNeg(row.paid_single_420_or_499) * 210 +
        nonNeg(row.paid_pro_1420_or_1499) * 480 +
        nonNeg(row.checkout_clicks) * 22 +
        nonNeg(row.micro_conversions) * 9 +
        nonNeg(row.human_views) * 2;
      hookScores[row.hook] += (weightedCashAndIntent / denom) * 4;
    }
  } else if (bundle.smbCohorts7d.length > 0) {
    for (const row of bundle.smbCohorts7d) {
      const rev = calculateCohortRowRevenueUsd(row);
      const micro =
        nonNeg(row.sample_cmyk_download) +
        nonNeg(row.checkout_79_click) * 2 +
        nonNeg(row.preview_dpp_click);
      const signal = rev * 0.4 + micro * 8 + nonNeg(row.human_dwell_20s) * 1.5;

      if (row.hook && COO_HOOK_KEYS.includes(row.hook)) {
        hookScores[row.hook] += signal;
      } else if (row.sub_vertical === "BALCONY_STORAGE") {
        hookScores.ecoback_de += signal * 0.65;
        hookScores.bfsg_risk += signal * 0.35;
      } else if (row.entity_region === "DE_EU") {
        hookScores.bfsg_risk += signal * 0.65;
        hookScores.ecoback_de += signal * 0.35;
      } else {
        if (seasonality.isAfterJan18PrintCutoff) {
          hookScores.bfsg_risk += signal * 0.6;
          hookScores.ecoback_de += signal * 0.4;
        } else {
          hookScores.cny_print += signal * 0.65;
          hookScores.bfsg_risk += signal * 0.35;
        }
      }
    }
  } else {
    // Derived strictly from aggregate window funnel + bottleneck stage
    if (bottleneckStage === "DWELL_TO_SAMPLE_OR_CHECKOUT") {
      hookScores.bfsg_risk += 22;
      hookScores.ecoback_de += 12;
    } else if (bottleneckStage === "LOCK79_TO_ANNUAL_UPGRADE") {
      hookScores.ecoback_de += 24;
      hookScores.bfsg_risk += 16;
    } else if (!seasonality.isAfterJan18PrintCutoff) {
      hookScores.cny_print += 14;
      hookScores.bfsg_risk += 10;
    }
  }

  const preferEcoShare =
    hookScores.ecoback_de / Math.max(1, hookScores.bfsg_risk + hookScores.ecoback_de);

  const pivoted = applySeasonalPivot(
    {
      cny_print: hookScores.cny_print,
      bfsg_risk: hookScores.bfsg_risk,
      ecoback_de: hookScores.ecoback_de,
    },
    seasonality.nowIso,
    preferEcoShare
  );

  // Ensure if current config matches identically on pre-Jan-18 default 60/25/15 despite clear bottleneck, shift 5 pts toward winning secondary hook
  const w = pivoted.weights;
  if (
    w.cny_print === currentConfig.active_hook_weights.cny_print &&
    w.bfsg_risk === currentConfig.active_hook_weights.bfsg_risk &&
    w.ecoback_de === currentConfig.active_hook_weights.ecoback_de &&
    bottleneckStage !== "HEALTHY_SCALE"
  ) {
    if (!seasonality.isAfterJan18PrintCutoff && w.cny_print >= 20) {
      return applySeasonalPivot(
        {
          cny_print: w.cny_print - 5,
          bfsg_risk: w.bfsg_risk + 5,
          ecoback_de: w.ecoback_de,
        },
        seasonality.nowIso,
        preferEcoShare
      ).weights;
    }
  }

  return w;
}

function rebalanceVerticalQuotasDeterministically(
  bundle: SanitizedTelemetryBundle,
  currentVerticals: VerticalQuotaWeights
): VerticalQuotaWeights {
  const stats: Record<
    CooSubVertical,
    { leads: number; rev: number; micro: number; views: number }
  > = {
    EBIKE: { leads: 0, rev: 0, micro: 0, views: 0 },
    BALCONY_STORAGE: { leads: 0, rev: 0, micro: 0, views: 0 },
    PORTABLE_POWER: { leads: 0, rev: 0, micro: 0, views: 0 },
  };

  for (const row of bundle.smbCohorts7d) {
    const sv = row.sub_vertical as CooSubVertical;
    if (!COO_SUB_VERTICALS.includes(sv)) continue;
    const leads = Math.max(nonNeg(row.sent_leads), nonNeg(row.total_leads));
    const rev = calculateCohortRowRevenueUsd(row);
    const micro =
      nonNeg(row.sample_cmyk_download) +
      nonNeg(row.preview_dpp_click) +
      nonNeg(row.escape_hatch_expand) +
      nonNeg(row.checkout_79_click) * 2 +
      nonNeg(row.paid_79) * 4 +
      nonNeg(row.paid_annual) * 6;
    stats[sv].leads += leads;
    stats[sv].rev += rev;
    stats[sv].micro += micro;
    stats[sv].views += nonNeg(row.human_dwell_20s);
  }

  const totalObservedLeads =
    stats.EBIKE.leads + stats.BALCONY_STORAGE.leads + stats.PORTABLE_POWER.leads;

  if (totalObservedLeads === 0) {
    // Slight high-ACV storage + ebike tilt when no vertical breakdown was supplied
    return {
      EBIKE: Math.min(150, Math.max(15, currentVerticals.EBIKE)),
      BALCONY_STORAGE: Math.min(
        150,
        Math.max(15, currentVerticals.BALCONY_STORAGE === 100 ? 115 : currentVerticals.BALCONY_STORAGE)
      ),
      PORTABLE_POWER: Math.min(150, Math.max(15, currentVerticals.PORTABLE_POWER)),
    };
  }

  const rawScores: Record<CooSubVertical, number> = {
    EBIKE: 1,
    BALCONY_STORAGE: 1,
    PORTABLE_POWER: 1,
  };

  for (const sv of COO_SUB_VERTICALS) {
    const s = stats[sv];
    if (s.leads === 0) {
      // Unexplored vertical keeps modest exploration score so floor >= 15 is preserved
      rawScores[sv] = 4;
      continue;
    }
    const revPerLead = s.rev / s.leads;
    const microPerLead = s.micro / s.leads;
    const viewPerLead = s.views / s.leads;
    rawScores[sv] = revPerLead * 3.5 + microPerLead * 24 + viewPerLead * 8 + 1;
  }

  const meanScore =
    (rawScores.EBIKE + rawScores.BALCONY_STORAGE + rawScores.PORTABLE_POWER) / 3;

  const clampQuota = (score: number): number => {
    const scaled = Math.round((score / Math.max(0.01, meanScore)) * 95);
    return Math.min(150, Math.max(15, scaled));
  };

  return {
    EBIKE: clampQuota(rawScores.EBIKE),
    BALCONY_STORAGE: clampQuota(rawScores.BALCONY_STORAGE),
    PORTABLE_POWER: clampQuota(rawScores.PORTABLE_POWER),
  };
}

function selectOptimalCtaMicrocopy(
  hookWeights: ActiveHookWeights,
  seasonality: CooSeasonalityContext,
  bottleneckStage: CooBottleneckStage,
  bundle: SanitizedTelemetryBundle
): Cta79MicrocopyId {
  const storageRevenue = bundle.smbCohorts7d
    .filter((r) => r.sub_vertical === "BALCONY_STORAGE")
    .reduce((sum, r) => sum + calculateCohortRowRevenueUsd(r), 0);

  if (
    hookWeights.ecoback_de >= hookWeights.bfsg_risk &&
    hookWeights.ecoback_de >= hookWeights.cny_print
  ) {
    return "V3_ECOBACK_DE_CHANNEL_PERK";
  }

  if (storageRevenue > 0 && storageRevenue >= bundle.metrics.netRevenue7dUsd * 0.5) {
    return "V3_ECOBACK_DE_CHANNEL_PERK";
  }

  if (
    seasonality.isAfterJan18PrintCutoff ||
    bottleneckStage === "DWELL_TO_SAMPLE_OR_CHECKOUT" ||
    bottleneckStage === "CHECKOUT_TO_PAID_79"
  ) {
    return "V2_IMPORTER_GDPR_ZERO_COOKIE";
  }

  return "V1_CNY_LOCK_NO_GTIN";
}

function selectOptimalWarmNudgeDelayMins(
  metrics: CooEvaluatedMetricsSummary,
  bottleneckStage: CooBottleneckStage
): number {
  if (bottleneckStage === "BOUNCE_DELIVERABILITY") {
    return 145;
  }
  if (bottleneckStage === "CHECKOUT_TO_PAID_79" || metrics.checkoutClicks79_7d >= 2) {
    return 95;
  }
  if (bottleneckStage === "DWELL_TO_SAMPLE_OR_CHECKOUT") {
    return 100;
  }
  if (bottleneckStage === "LOCK79_TO_ANNUAL_UPGRADE") {
    return 115;
  }
  if (bottleneckStage === "SEND_TO_DWELL") {
    return 125;
  }
  return 95;
}

function buildOptionalSundayPlanSnippet(
  bottleneckStage: CooBottleneckStage,
  metrics: CooEvaluatedMetricsSummary,
  weeklyRevTargetUsd: number,
  seasonality: CooSeasonalityContext
): string {
  const gapUsd = Math.max(0, Math.round(weeklyRevTargetUsd - metrics.netRevenue7dUsd));

  if (bottleneckStage === "CHECKOUT_TO_PAID_79") {
    return [
      `/plan Close $${gapUsd} weekly revenue gap on EU SMB $79 checkout friction:`,
      `1. Add inline BYOC zero-custody liability proof next to $79 Creem lock button.`,
      `2. Show 1-click $79 credit deduction math ($499->$420, $1,499->$1,420) on scorecard.`,
      `3. Verify WCAG 2.2 AA & zero-cookie /(dpp)/01/* isolation via Vitest.`,
    ].join("\n");
  }

  if (bottleneckStage === "LOCK79_TO_ANNUAL_UPGRADE") {
    return [
      `/plan Capture $420/$1,420 ocean-transit upgrades (${metrics.paid79Count7d} $79 locks, $${gapUsd} target gap):`,
      `1. Add GTIN batch backfill readiness banner inside $79 workspace dashboard.`,
      `2. Highlight D14 ocean-transit $1,420 Pro upgrade credit before EU customs entry.`,
      `3. Add Vitest coverage for Creem net-upgrade SKU webhook idempotency.`,
    ].join("\n");
  }

  if (bottleneckStage === "DWELL_TO_SAMPLE_OR_CHECKOUT") {
    return [
      `/plan Lift SMB scorecard dwell-to-checkout conversion ($${gapUsd} 7d gap, ${seasonality.phase}):`,
      `1. Surface live CMYK K100 EPS vector preview above the fold on /scorecard/eu-audit/[domain].`,
      `2. Emphasize zero-cookie GDPR statutory DPP hosting for EU importer sign-off.`,
      `3. Verify <1.5s render & Negative ICP SMB-only guardrails in Vitest.`,
    ].join("\n");
  }

  return [
    `/plan Close $${gapUsd} weekly SMB DPP revenue gap (${seasonality.phase}):`,
    `1. Tighten scorecard hero diagnostic around EU Reg 2023/1542 Art. 77 QR & BFSG gaps.`,
    `2. Add instant sample GS1 Digital Link QR verification modal above $79 lock CTA.`,
    `3. Run targeted Vitest suite verifying SMB-only scope and Creem checkout links.`,
  ].join("\n");
}

function isDeepEqualValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function computeBoundedDiffAndNextConfig(
  currentConfig: CooConfigSnapshot,
  proposal: CooBoundedMutation,
  nowIso: string
): {
  mutation: CooBoundedMutation;
  appliedDiff: CooAppliedDiffMap;
  nextConfig: CooConfigSnapshot;
} {
  const cleanMutation: CooBoundedMutation = {};
  const appliedDiff: CooAppliedDiffMap = {};
  const nextConfig: CooConfigSnapshot = {
    ...currentConfig,
    active_hook_weights: { ...currentConfig.active_hook_weights },
    vertical_quota_weights: { ...currentConfig.vertical_quota_weights },
    updated_at: nowIso,
  };

  if (
    proposal.active_hook_weights &&
    !isDeepEqualValue(currentConfig.active_hook_weights, proposal.active_hook_weights)
  ) {
    cleanMutation.active_hook_weights = proposal.active_hook_weights;
    appliedDiff.active_hook_weights = {
      from: currentConfig.active_hook_weights,
      to: proposal.active_hook_weights,
    };
    nextConfig.active_hook_weights = { ...proposal.active_hook_weights };
  }

  if (
    proposal.vertical_quota_weights &&
    !isDeepEqualValue(
      currentConfig.vertical_quota_weights,
      proposal.vertical_quota_weights
    )
  ) {
    cleanMutation.vertical_quota_weights = proposal.vertical_quota_weights;
    appliedDiff.vertical_quota_weights = {
      from: currentConfig.vertical_quota_weights,
      to: proposal.vertical_quota_weights,
    };
    nextConfig.vertical_quota_weights = { ...proposal.vertical_quota_weights };
  }

  if (
    proposal.cta_79_microcopy_id &&
    currentConfig.cta_79_microcopy_id !== proposal.cta_79_microcopy_id
  ) {
    cleanMutation.cta_79_microcopy_id = proposal.cta_79_microcopy_id;
    appliedDiff.cta_79_microcopy_id = {
      from: currentConfig.cta_79_microcopy_id,
      to: proposal.cta_79_microcopy_id,
    };
    nextConfig.cta_79_microcopy_id = proposal.cta_79_microcopy_id;
  }

  if (
    proposal.warm_nudge_delay_mins !== undefined &&
    currentConfig.warm_nudge_delay_mins !== proposal.warm_nudge_delay_mins
  ) {
    cleanMutation.warm_nudge_delay_mins = proposal.warm_nudge_delay_mins;
    appliedDiff.warm_nudge_delay_mins = {
      from: currentConfig.warm_nudge_delay_mins,
      to: proposal.warm_nudge_delay_mins,
    };
    nextConfig.warm_nudge_delay_mins = proposal.warm_nudge_delay_mins;
  }

  if (
    proposal.seasonal_phase_mode &&
    currentConfig.seasonal_phase_mode !== proposal.seasonal_phase_mode
  ) {
    cleanMutation.seasonal_phase_mode = proposal.seasonal_phase_mode;
    appliedDiff.seasonal_phase_mode = {
      from: currentConfig.seasonal_phase_mode,
      to: proposal.seasonal_phase_mode,
    };
    nextConfig.seasonal_phase_mode = proposal.seasonal_phase_mode;
  }

  const prevShortsCadence = currentConfig.b2b_shorts_cadence ?? 3;
  if (
    proposal.b2b_shorts_cadence !== undefined &&
    prevShortsCadence !== proposal.b2b_shorts_cadence
  ) {
    cleanMutation.b2b_shorts_cadence = proposal.b2b_shorts_cadence;
    appliedDiff.b2b_shorts_cadence = {
      from: prevShortsCadence,
      to: proposal.b2b_shorts_cadence,
    };
    nextConfig.b2b_shorts_cadence = proposal.b2b_shorts_cadence;
  }

  return { mutation: cleanMutation, appliedDiff, nextConfig };
}

function normalizeAttributionChannel(raw: unknown): CooAttributionChannel {
  const upper = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (
    upper === "PLAN_A_OUTBOUND" ||
    upper === "PLAN_B_MICROTOOL" ||
    upper === "PLAN_C_IMPORTER" ||
    upper === "PLAN_D_ECOSYSTEM"
  ) {
    return upper;
  }
  return "PLAN_A_OUTBOUND";
}

function computeVerifiedNetCashForRecord(rec: CooChannelAttributionRecord): number {
  if (typeof rec.net_cash_usd === "number" && Number.isFinite(rec.net_cash_usd)) {
    return Math.max(0, Math.round(rec.net_cash_usd * 100) / 100);
  }
  const hasPaid79 = Boolean(rec.paid_79);
  switch (rec.paid_annual_sku) {
    case "PRO_1499":
      return 1499;
    case "PRO_UPGRADE_1420":
      return (hasPaid79 ? 79 : 0) + 1420;
    case "SINGLE_499":
      return 499;
    case "SINGLE_UPGRADE_420":
      return (hasPaid79 ? 79 : 0) + 420;
    default:
      return hasPaid79 ? 79 : 0;
  }
}

/**
 * Evaluates First-Touch, Last-Touch, and Blended (50/50) 4-Channel (`PLAN_A_OUTBOUND`..`PLAN_D_ECOSYSTEM`)
 * revenue attribution & `$79 -> Annual` upgrade velocity with an explicit zero-double-counting proof:
 * - Strips Negative ICP enterprise giants (`GEMINI.md` §4)
 * - Deduplicates records by canonical domain so no merchant payment is counted twice
 * - Proves `sum_first_touch_revenue_usd === sum_last_touch_revenue_usd === sum_blended_50_50_revenue_usd === total_verified_net_revenue_usd`
 */
export function evaluateFourChannelRevenueAttribution(
  records: ReadonlyArray<CooChannelAttributionRecord> | null | undefined,
  currentB2bShortsCadence = 3
): CooFourChannelAttributionSummary {
  const channels: Record<CooAttributionChannel, CooSingleChannelAttributionMetrics> = {
    PLAN_A_OUTBOUND: {
      channel: "PLAN_A_OUTBOUND",
      first_touch_leads: 0,
      last_touch_leads: 0,
      first_touch_revenue_usd: 0,
      last_touch_revenue_usd: 0,
      blended_50_50_revenue_usd: 0,
      paid_79_first_touch_count: 0,
      upgraded_annual_first_touch_count: 0,
      lock79_to_annual_upgrade_rate: 0,
      avg_upgrade_velocity_days: null,
    },
    PLAN_B_MICROTOOL: {
      channel: "PLAN_B_MICROTOOL",
      first_touch_leads: 0,
      last_touch_leads: 0,
      first_touch_revenue_usd: 0,
      last_touch_revenue_usd: 0,
      blended_50_50_revenue_usd: 0,
      paid_79_first_touch_count: 0,
      upgraded_annual_first_touch_count: 0,
      lock79_to_annual_upgrade_rate: 0,
      avg_upgrade_velocity_days: null,
    },
    PLAN_C_IMPORTER: {
      channel: "PLAN_C_IMPORTER",
      first_touch_leads: 0,
      last_touch_leads: 0,
      first_touch_revenue_usd: 0,
      last_touch_revenue_usd: 0,
      blended_50_50_revenue_usd: 0,
      paid_79_first_touch_count: 0,
      upgraded_annual_first_touch_count: 0,
      lock79_to_annual_upgrade_rate: 0,
      avg_upgrade_velocity_days: null,
    },
    PLAN_D_ECOSYSTEM: {
      channel: "PLAN_D_ECOSYSTEM",
      first_touch_leads: 0,
      last_touch_leads: 0,
      first_touch_revenue_usd: 0,
      last_touch_revenue_usd: 0,
      blended_50_50_revenue_usd: 0,
      paid_79_first_touch_count: 0,
      upgraded_annual_first_touch_count: 0,
      lock79_to_annual_upgrade_rate: 0,
      avg_upgrade_velocity_days: null,
    },
  };

  const velocitySamples: Record<CooAttributionChannel, number[]> = {
    PLAN_A_OUTBOUND: [],
    PLAN_B_MICROTOOL: [],
    PLAN_C_IMPORTER: [],
    PLAN_D_ECOSYSTEM: [],
  };

  const excludedEnterpriseDomains: string[] = [];
  const dedupedByDomain = new Map<string, CooChannelAttributionRecord>();

  for (const rec of records ?? []) {
    if (!rec || typeof rec.domain !== "string") continue;
    const domain = cleanHostname(rec.domain);
    if (!domain) continue;
    if (isNegativeIcpEnterpriseInput(domain).excluded) {
      if (!excludedEnterpriseDomains.includes(domain)) {
        excludedEnterpriseDomains.push(domain);
      }
      continue;
    }
    const prev = dedupedByDomain.get(domain);
    if (!prev) {
      dedupedByDomain.set(domain, { ...rec, domain });
    } else {
      // Merge deterministically without double-counting revenue: keep earliest first_touch, latest last_touch, max verified cash
      const prevCash = computeVerifiedNetCashForRecord(prev);
      const nextCash = computeVerifiedNetCashForRecord(rec);
      dedupedByDomain.set(domain, {
        ...prev,
        ...rec,
        domain,
        first_touch_channel: prev.first_touch_channel,
        last_touch_channel: rec.last_touch_channel,
        net_cash_usd: Math.max(prevCash, nextCash),
      });
    }
  }

  let totalVerifiedNetRevenueUsd = 0;
  let totalImporterChecks = 0;

  for (const rec of dedupedByDomain.values()) {
    const firstCh = normalizeAttributionChannel(rec.first_touch_channel);
    const lastCh = normalizeAttributionChannel(rec.last_touch_channel);
    const cashUsd = computeVerifiedNetCashForRecord(rec);

    totalVerifiedNetRevenueUsd =
      Math.round((totalVerifiedNetRevenueUsd + cashUsd) * 100) / 100;
    totalImporterChecks += nonNeg(rec.importer_check_count);

    channels[firstCh].first_touch_leads += 1;
    channels[lastCh].last_touch_leads += 1;

    channels[firstCh].first_touch_revenue_usd =
      Math.round((channels[firstCh].first_touch_revenue_usd + cashUsd) * 100) / 100;
    channels[lastCh].last_touch_revenue_usd =
      Math.round((channels[lastCh].last_touch_revenue_usd + cashUsd) * 100) / 100;

    channels[firstCh].blended_50_50_revenue_usd =
      Math.round((channels[firstCh].blended_50_50_revenue_usd + cashUsd * 0.5) * 100) / 100;
    channels[lastCh].blended_50_50_revenue_usd =
      Math.round((channels[lastCh].blended_50_50_revenue_usd + cashUsd * 0.5) * 100) / 100;

    const hadLock79 =
      Boolean(rec.paid_79) ||
      rec.paid_annual_sku === "SINGLE_UPGRADE_420" ||
      rec.paid_annual_sku === "PRO_UPGRADE_1420";
    const upgradedFromLock79 =
      rec.paid_annual_sku === "SINGLE_UPGRADE_420" ||
      rec.paid_annual_sku === "PRO_UPGRADE_1420";

    if (hadLock79) {
      channels[firstCh].paid_79_first_touch_count += 1;
    }
    if (upgradedFromLock79) {
      channels[firstCh].upgraded_annual_first_touch_count += 1;
      if (rec.paid_79_at && rec.upgraded_annual_at) {
        const t0 = Date.parse(rec.paid_79_at);
        const t1 = Date.parse(rec.upgraded_annual_at);
        if (Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0) {
          velocitySamples[firstCh].push((t1 - t0) / 86_400_000);
        }
      }
    }
  }

  let sumFirstTouch = 0;
  let sumLastTouch = 0;
  let sumBlended = 0;

  for (const ch of COO_ATTRIBUTION_CHANNELS) {
    const bucket = channels[ch];
    sumFirstTouch = Math.round((sumFirstTouch + bucket.first_touch_revenue_usd) * 100) / 100;
    sumLastTouch = Math.round((sumLastTouch + bucket.last_touch_revenue_usd) * 100) / 100;
    sumBlended = Math.round((sumBlended + bucket.blended_50_50_revenue_usd) * 100) / 100;

    bucket.lock79_to_annual_upgrade_rate =
      bucket.paid_79_first_touch_count > 0
        ? Math.round(
            (bucket.upgraded_annual_first_touch_count / bucket.paid_79_first_touch_count) *
              10000
          ) / 10000
        : 0;

    const samples = velocitySamples[ch];
    if (samples.length > 0) {
      const avg = samples.reduce((acc, v) => acc + v, 0) / samples.length;
      bucket.avg_upgrade_velocity_days = Math.round(avg * 100) / 100;
    }
  }

  const delta = Math.max(
    Math.abs(sumFirstTouch - totalVerifiedNetRevenueUsd),
    Math.abs(sumLastTouch - totalVerifiedNetRevenueUsd),
    Math.abs(sumBlended - totalVerifiedNetRevenueUsd)
  );
  const doubleCountDeltaUsd = Math.round(delta * 100) / 100;

  // Bounded B2B Shorts cadence recommendation in [2..5]:
  // Accelerate to every 2nd Short when Plan C Importer generates verified cash or >=3 BOM checks;
  // relax to every 4th Short when 0 importer touches while outbound/ecosystem carry revenue.
  const clampedCurrent = Math.min(5, Math.max(2, Math.round(currentB2bShortsCadence || 3)));
  let recommendedCadence = clampedCurrent;
  const planCCash = channels.PLAN_C_IMPORTER.blended_50_50_revenue_usd;
  if (planCCash > 0 || channels.PLAN_C_IMPORTER.first_touch_leads >= 3 || totalImporterChecks >= 3) {
    recommendedCadence = 2;
  } else if (
    channels.PLAN_C_IMPORTER.first_touch_leads === 0 &&
    channels.PLAN_C_IMPORTER.last_touch_leads === 0 &&
    totalVerifiedNetRevenueUsd > 0
  ) {
    recommendedCadence = 4;
  }

  return {
    total_verified_net_revenue_usd: totalVerifiedNetRevenueUsd,
    sum_first_touch_revenue_usd: sumFirstTouch,
    sum_last_touch_revenue_usd: sumLastTouch,
    sum_blended_50_50_revenue_usd: sumBlended,
    double_count_delta_usd: doubleCountDeltaUsd,
    reconciled_zero_double_count: doubleCountDeltaUsd === 0,
    excluded_enterprise_domains: excludedEnterpriseDomains,
    channels,
    recommended_b2b_shorts_cadence: Math.min(5, Math.max(2, recommendedCadence)),
  };
}

function containsForbiddenEnterpriseOrImmutableTokens(rawText: string): boolean {
  if (isNegativeIcpEnterpriseInput(rawText).excluded) {
    return true;
  }
  for (const rule of IMMUTABLE_EXCLUSION_PATTERNS) {
    if (rule.regex.test(rawText)) {
      return true;
    }
  }
  return false;
}

function validateOptionalPlanCmd(
  rawPlan: string | null | undefined,
  allowPlan: boolean
): { valid: boolean; plan: string | null } {
  if (!allowPlan) {
    if (rawPlan !== null && rawPlan !== undefined && rawPlan.trim() !== "") {
      return { valid: false, plan: null };
    }
    return { valid: true, plan: null };
  }

  if (rawPlan === null || rawPlan === undefined || rawPlan.trim() === "") {
    return { valid: true, plan: null };
  }

  const trimmed = rawPlan.trim();
  if (!trimmed.startsWith("/plan ")) {
    return { valid: false, plan: null };
  }

  const lines = trimmed.split(/\r?\n/);
  if (lines.length >= 12) {
    return { valid: false, plan: null };
  }

  if (containsForbiddenEnterpriseOrImmutableTokens(trimmed)) {
    return { valid: false, plan: null };
  }

  return { valid: true, plan: trimmed };
}

async function callGeminiJsonPass(params: {
  apiKey: string;
  model: string;
  prompt: string;
  timeoutMs: number;
  fetchFn: typeof fetch;
}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      params.model
    )}:generateContent`;

    const response = await params.fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": params.apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: params.prompt }],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.1,
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Gemini HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== "string" || !rawText.trim()) {
      throw new Error("Empty Gemini candidate JSON text");
    }

    if (containsForbiddenEnterpriseOrImmutableTokens(rawText)) {
      throw new Error("Gemini output violated Negative ICP or Immutable Governance guard");
    }

    return JSON.parse(rawText);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes the Zero-Click 2-Pass Adversarial COO Brain (`daily` | `sunday`):
 * - Enforces Founder Manual Lock (`HOLD_FOUNDER_LOCKED`) & Watchdog Status (`HOLD_SAMPLE_OR_COOLDOWN` / `AUTO_REVERTED_REGRESSION`)
 * - Permanently excludes Negative ICP Tier-1 enterprises (EcoFlow, Anker, Sigenergy, etc.)
 * - Enforces Minimum Sample Gates (`COO_MIN_SENDS_GATE=30`, `COO_MIN_VIEWS_GATE=15`)
 * - Enforces Post-`2027-01-18` Seasonal Print-Cutoff (`cny_print <= 15`)
 * - Validates Gemini 2-pass output strictly through bounded Zod schemas, falling back seamlessly
 *   to the 100% deterministic 40-year B2B COO revenue optimizer on any error or out-of-bounds value.
 */
export async function runCooAutonomousBrain(
  input: CooBrainEvaluationInput
): Promise<CooBrainDecisionOutput> {
  const cadence: CooCadence = input.mode === "sunday" ? "SUNDAY_AUTO" : "DAILY_AUTO";
  const seasonality = resolveCooSeasonalityContext(input.nowIso);
  const nowIso = seasonality.nowIso;
  const decisionId =
    input.decisionId && input.decisionId.trim()
      ? input.decisionId.trim()
      : crypto.randomUUID();

  const currentConfig = normalizeCurrentConfig(input.currentConfig);
  const bundle = sanitizeAndAggregateTelemetry(input);
  const { metrics } = bundle;
  const channelAttribution =
    input.channelAttribution7d !== undefined && input.channelAttribution7d !== null
      ? evaluateFourChannelRevenueAttribution(
          input.channelAttribution7d,
          currentConfig.b2b_shorts_cadence ?? 3
        )
      : null;

  // 1. Founder Manual Lock Gate Check
  if (currentConfig.manual_lock_until) {
    const lockUntilMs = Date.parse(currentConfig.manual_lock_until);
    if (Number.isFinite(lockUntilMs) && lockUntilMs > Date.parse(nowIso)) {
      return buildDecisionOutput({
        decision_id: decisionId,
        cadence,
        action_status: "HOLD_FOUNDER_LOCKED",
        bottleneck_stage: "FOUNDER_MANUAL_LOCK",
        red_team_finding: `Founder manual lock active until ${currentConfig.manual_lock_until}; AI parameter mutations suspended.`,
        coo_rationale: `维持创始人手动锁定配置至 ${currentConfig.manual_lock_until}，零参数变更。`,
        mutation: {},
        applied_diff: {},
        applied_diff_json: "{}",
        next_optional_plan_cmd: null,
        views_at_commit: metrics.humanViews7d,
        micro_conv_rate_at_commit: metrics.microConvRate7d,
        engineUsed: "deterministic_fallback",
        nextConfig: currentConfig,
        seasonality,
        metrics,
        channelAttribution,
        excludedEnterpriseCount: bundle.excludedEnterpriseCount,
        excludedEnterpriseDomains: bundle.excludedEnterpriseDomains,
      });
    }
  }

  // 2. Regression Watchdog Gate Check
  if (
    input.watchdogStatus === "AUTO_REVERTED_REGRESSION" ||
    input.watchdogStatus === "HOLD_SAMPLE_OR_COOLDOWN" ||
    input.watchdogStatus === "HOLD_FOUNDER_LOCKED"
  ) {
    const preservedStatus: CooActionStatus = input.watchdogStatus;
    const reasonText =
      input.watchdogReason?.trim() ||
      (preservedStatus === "AUTO_REVERTED_REGRESSION"
        ? "Regression watchdog auto-reverted prior commit due to micro-conversion drop."
        : "Cooldown window active (<48h and <20 new human views since last commit).");

    return buildDecisionOutput({
      decision_id: decisionId,
      cadence,
      action_status: preservedStatus,
      bottleneck_stage:
        preservedStatus === "HOLD_FOUNDER_LOCKED"
          ? "FOUNDER_MANUAL_LOCK"
          : "REGRESSION_WATCHDOG_HOLD",
      red_team_finding: reasonText,
      coo_rationale:
        preservedStatus === "AUTO_REVERTED_REGRESSION"
          ? "触发微转化劣化熔断，已自动回滚至上一版本健康参数。"
          : "处于48h冷却观察期且新增真实访问未满20，维持当前参数。",
      mutation: {},
      applied_diff: {},
      applied_diff_json: "{}",
      next_optional_plan_cmd: null,
      views_at_commit: metrics.humanViews7d,
      micro_conv_rate_at_commit: metrics.microConvRate7d,
      engineUsed: "deterministic_fallback",
      nextConfig: currentConfig,
      seasonality,
      metrics,
      channelAttribution,
      excludedEnterpriseCount: bundle.excludedEnterpriseCount,
      excludedEnterpriseDomains: bundle.excludedEnterpriseDomains,
    });
  }

  // 3. Minimum Sample Size Gate (Pass 1 Prosecutor Gate)
  const minSendsGate = parseEnvNumber(
    input.env?.COO_MIN_SENDS_GATE,
    DEFAULT_COO_MIN_SENDS_GATE
  );
  const minViewsGate = parseEnvNumber(
    input.env?.COO_MIN_VIEWS_GATE,
    DEFAULT_COO_MIN_VIEWS_GATE
  );

  if (metrics.sent7d < minSendsGate || metrics.humanViews7d < minViewsGate) {
    return buildDecisionOutput({
      decision_id: decisionId,
      cadence,
      action_status: "HOLD_SAMPLE_OR_COOLDOWN",
      bottleneck_stage: "INSUFFICIENT_SAMPLE",
      red_team_finding: `7d SMB sample size below statistical gate (sent=${metrics.sent7d}/${minSendsGate}, views=${metrics.humanViews7d}/${minViewsGate}); blocking premature weight thrashing.`,
      coo_rationale: `7d样本未达阈值(发送${metrics.sent7d}/${minSendsGate}, 访问${metrics.humanViews7d}/${minViewsGate})，维持原参数继续积累样本。`,
      mutation: {},
      applied_diff: {},
      applied_diff_json: "{}",
      next_optional_plan_cmd: null,
      views_at_commit: metrics.humanViews7d,
      micro_conv_rate_at_commit: metrics.microConvRate7d,
      engineUsed: "deterministic_fallback",
      nextConfig: currentConfig,
      seasonality,
      metrics,
      channelAttribution,
      excludedEnterpriseCount: bundle.excludedEnterpriseCount,
      excludedEnterpriseDomains: bundle.excludedEnterpriseDomains,
    });
  }

  // 4. Deterministic 40-Year B2B COO Baseline & Fallback Computation
  const weeklyRevTargetUsd = parseEnvNumber(
    input.env?.COO_WEEKLY_REV_TARGET_USD,
    DEFAULT_COO_WEEKLY_REV_TARGET_USD
  );
  const detDiagnosis = diagnoseBottleneckAndRedTeam(metrics, seasonality);
  const detHooks = scoreHooksDeterministically(
    bundle,
    currentConfig,
    seasonality,
    detDiagnosis.bottleneckStage,
    input.seoGeo7d,
    input.mode,
    input.litigationTriggers7d
  );
  const detCta = selectOptimalCtaMicrocopy(
    detHooks,
    seasonality,
    detDiagnosis.bottleneckStage,
    bundle
  );
  const detDelay = selectOptimalWarmNudgeDelayMins(
    metrics,
    detDiagnosis.bottleneckStage
  );

  const detProposal: CooBoundedMutation = {
    active_hook_weights: detHooks,
    cta_79_microcopy_id: detCta,
    warm_nudge_delay_mins: detDelay,
  };

  if (input.mode === "sunday") {
    detProposal.vertical_quota_weights = rebalanceVerticalQuotasDeterministically(
      bundle,
      currentConfig.vertical_quota_weights
    );
    detProposal.seasonal_phase_mode = seasonality.phase;
    if (channelAttribution) {
      detProposal.b2b_shorts_cadence =
        channelAttribution.recommended_b2b_shorts_cadence;
    }
  }

  const detAllowPlan =
    input.mode === "sunday" && metrics.netRevenue7dUsd < weeklyRevTargetUsd;
  const detOptionalPlan = detAllowPlan
    ? buildOptionalSundayPlanSnippet(
        detDiagnosis.bottleneckStage,
        metrics,
        weeklyRevTargetUsd,
        seasonality
      )
    : null;

  const detDiffResult = computeBoundedDiffAndNextConfig(
    currentConfig,
    detProposal,
    nowIso
  );

  const detRationale =
    input.mode === "sunday"
      ? `周度深调(${seasonality.phase}): 7d净收$${metrics.netRevenue7dUsd}，按单线索净收重配赛道配额并收敛${detHooks.cny_print}/${detHooks.bfsg_risk}/${detHooks.ecoback_de}钩子权重。`
      : `日度调优(${seasonality.phase}): 针对${detDiagnosis.bottleneckStage}将钩子调至${detHooks.cny_print}/${detHooks.bfsg_risk}/${detHooks.ecoback_de}，CTA=${detCta}，追单延迟${detDelay}m。`;

  // 5. Optional 2-Pass Gemini REST Adversarial Synthesis (when GEMINI_API_KEY set & !dryRun)
  const apiKey = (input.env?.GEMINI_API_KEY ?? "").trim();
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const model =
    (input.env?.COO_GEMINI_MODEL ?? "").trim() || DEFAULT_COO_GEMINI_MODEL;
  const timeoutMs = input.llmTimeoutMs ?? DEFAULT_COO_LLM_TIMEOUT_MS;

  if (apiKey && input.dryRun !== true && typeof fetchFn === "function") {
    try {
      const pass1Prompt = JSON.stringify({
        role: "Pass1_RedTeam_Prosecutor",
        cadence,
        seasonality,
        smbMetrics7d: metrics,
        ...(channelAttribution ? { channelAttribution } : {}),
        currentConfig: {
          active_hook_weights: currentConfig.active_hook_weights,
          vertical_quota_weights: currentConfig.vertical_quota_weights,
          cta_79_microcopy_id: currentConfig.cta_79_microcopy_id,
          warm_nudge_delay_mins: currentConfig.warm_nudge_delay_mins,
          seasonal_phase_mode: currentConfig.seasonal_phase_mode,
          b2b_shorts_cadence: currentConfig.b2b_shorts_cadence ?? 3,
        },
        schema: {
          bottleneck_stage: COO_BOTTLENECK_STAGES,
          red_team_finding: "1 concise sentence diagnosing primary revenue bottleneck",
        },
      });

      const rawPass1 = await callGeminiJsonPass({
        apiKey,
        model,
        prompt: pass1Prompt,
        timeoutMs,
        fetchFn,
      });
      const parsedPass1 = LlmPass1ProsecutorSchema.parse(rawPass1);

      const pass2Prompt = JSON.stringify({
        role: "Pass2_40Year_CrossBorder_B2B_COO",
        mode: input.mode,
        cadence,
        seasonality,
        prosecutorCritique: parsedPass1,
        smbMetrics7d: metrics,
        cohorts7d: bundle.smbCohorts7d,
        hooks7d: bundle.smbHooks7d,
        ...(channelAttribution ? { channelAttribution } : {}),
        weeklyRevTargetUsd,
        constraints: {
          active_hook_weights: `integers >=10 summing strictly to 100; max cny_print <= ${seasonality.maxCnyPrintHookWeight}`,
          vertical_quota_weights:
            input.mode === "sunday"
              ? "integers in [15..150] preserving >=15 exploration floor"
              : "FORBIDDEN in daily mode (omit key)",
          b2b_shorts_cadence:
            input.mode === "sunday" && channelAttribution
              ? "integer in [2..5]"
              : "FORBIDDEN in daily mode (omit key)",
          cta_79_microcopy_id: CTA_79_MICROCOPY_IDS,
          warm_nudge_delay_mins: "integer in [90..150]",
          seasonal_phase_mode: SEASONAL_PHASE_MODES,
          next_optional_plan_cmd: detAllowPlan
            ? "optional <12-line '/plan ...' snippet targeting structural bottleneck, SMB-only"
            : "MUST be null",
        },
      });

      const rawPass2 = await callGeminiJsonPass({
        apiKey,
        model,
        prompt: pass2Prompt,
        timeoutMs,
        fetchFn,
      });

      if (
        !rawPass2 ||
        typeof rawPass2 !== "object" ||
        Array.isArray(rawPass2)
      ) {
        throw new Error("Pass 2 output must be a JSON object");
      }

      const parsedPass2 = LlmPass2DecisionSchema.parse(rawPass2);

      // Mode-specific & Seasonal strict invariant checks on LLM proposal
      if (
        input.mode === "daily" &&
        (parsedPass2.mutation.vertical_quota_weights !== undefined ||
          parsedPass2.mutation.b2b_shorts_cadence !== undefined)
      ) {
        throw new Error("Daily mode cannot mutate Sunday-only levers");
      }

      if (parsedPass2.mutation.active_hook_weights) {
        if (
          seasonality.isAfterJan18PrintCutoff &&
          parsedPass2.mutation.active_hook_weights.cny_print > 15
        ) {
          throw new Error(
            "LLM violated post-2027-01-18 seasonal cap (cny_print > 15)"
          );
        }
        // Defense-in-depth seasonal pivot enforcement
        parsedPass2.mutation.active_hook_weights = applySeasonalPivot(
          parsedPass2.mutation.active_hook_weights,
          nowIso
        ).weights;
      } else if (
        seasonality.isAfterJan18PrintCutoff &&
        currentConfig.active_hook_weights.cny_print > 15
      ) {
        // Never leave outdated cny_print > 15 uncapped after Jan 18
        parsedPass2.mutation.active_hook_weights = detHooks;
      }

      const planCheck = validateOptionalPlanCmd(
        parsedPass2.next_optional_plan_cmd,
        detAllowPlan
      );
      if (!planCheck.valid) {
        throw new Error("LLM next_optional_plan_cmd failed validation");
      }

      if (
        containsForbiddenEnterpriseOrImmutableTokens(parsedPass2.coo_rationale) ||
        containsForbiddenEnterpriseOrImmutableTokens(
          parsedPass2.red_team_finding ?? parsedPass1.red_team_finding
        )
      ) {
        throw new Error("LLM text contained forbidden Negative ICP or immutable tokens");
      }

      const llmDiffResult = computeBoundedDiffAndNextConfig(
        currentConfig,
        parsedPass2.mutation,
        nowIso
      );

      if (
        Object.keys(llmDiffResult.appliedDiff).length === 0 &&
        Object.keys(detDiffResult.appliedDiff).length > 0
      ) {
        throw new Error("LLM proposed no-op mutation despite actionable deterministic diff");
      }

      const llmActionStatus: CooActionStatus =
        Object.keys(llmDiffResult.appliedDiff).length > 0
          ? "AUTO_COMMITTED"
          : "HOLD_SAMPLE_OR_COOLDOWN";

      return buildDecisionOutput({
        decision_id: decisionId,
        cadence,
        action_status: llmActionStatus,
        bottleneck_stage:
          parsedPass2.bottleneck_stage ?? parsedPass1.bottleneck_stage,
        red_team_finding:
          parsedPass2.red_team_finding ?? parsedPass1.red_team_finding,
        coo_rationale: parsedPass2.coo_rationale.replace(/\s+/g, " ").trim(),
        mutation: llmDiffResult.mutation,
        applied_diff: llmDiffResult.appliedDiff,
        applied_diff_json: JSON.stringify(llmDiffResult.appliedDiff),
        next_optional_plan_cmd:
          llmActionStatus === "AUTO_COMMITTED" ? planCheck.plan : null,
        views_at_commit: metrics.humanViews7d,
        micro_conv_rate_at_commit: metrics.microConvRate7d,
        engineUsed: "gemini_2pass",
        nextConfig: llmDiffResult.nextConfig,
        seasonality,
        metrics,
        channelAttribution,
        excludedEnterpriseCount: bundle.excludedEnterpriseCount,
        excludedEnterpriseDomains: bundle.excludedEnterpriseDomains,
      });
    } catch {
      // Seamless deterministic fallback on any HTTP, timeout, JSON, Zod, seasonal, or governance failure
    }
  }

  const detActionStatus: CooActionStatus =
    Object.keys(detDiffResult.appliedDiff).length > 0
      ? "AUTO_COMMITTED"
      : "HOLD_SAMPLE_OR_COOLDOWN";

  return buildDecisionOutput({
    decision_id: decisionId,
    cadence,
    action_status: detActionStatus,
    bottleneck_stage: detDiagnosis.bottleneckStage,
    red_team_finding: detDiagnosis.redTeamFinding,
    coo_rationale: detRationale,
    mutation: detDiffResult.mutation,
    applied_diff: detDiffResult.appliedDiff,
    applied_diff_json: JSON.stringify(detDiffResult.appliedDiff),
    next_optional_plan_cmd:
      detActionStatus === "AUTO_COMMITTED" ? detOptionalPlan : null,
    views_at_commit: metrics.humanViews7d,
    micro_conv_rate_at_commit: metrics.microConvRate7d,
    engineUsed: "deterministic_fallback",
    nextConfig: detDiffResult.nextConfig,
    seasonality,
    metrics,
    channelAttribution,
    excludedEnterpriseCount: bundle.excludedEnterpriseCount,
    excludedEnterpriseDomains: bundle.excludedEnterpriseDomains,
  });
}
