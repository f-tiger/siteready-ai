import { z } from "zod";
import type { D1DatabaseLike, D1PreparedStatement, KVNamespaceLike } from "@/lib/dpp/runtime";
import { enforceSeasonalHookWeightCaps } from "@/lib/gtm/seasonality-clock";

/**
 * Autonomous COO Bounded Mutation Space, Immutable Governance Guard & D1 Config Persistence
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge Runtime (`.open-next/worker.js`):
 * - Zero Node-only (`node:*`) or native C++ imports
 * - Strict Zod schemas restricting AI mutations to 5 numeric/enum levers (`gtm_ops_config`)
 * - Hard-blocks Creem SKU pricing, `OUTREACH_FROM_EMAIL` / `agiscorecard.com`, German UWG `DE_EU`
 *   cold-email suppression, Negative ICP enterprise denylist, EU-Rep denylist, and free-text HTML
 * - Supports non-blocking founder `/lock <hook>` (7-day lock), `/unlock`, and `/undo` rollback
 */

export const GTM_OPS_CONFIG_KV_KEY = "gtm:ops_config:v1" as const;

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

export const COO_CADENCES = ["DAILY_AUTO", "SUNDAY_AUTO"] as const;
export type CooCadence = (typeof COO_CADENCES)[number];

export const COO_ACTION_STATUSES = [
  "AUTO_COMMITTED",
  "HOLD_SAMPLE_OR_COOLDOWN",
  "HOLD_FOUNDER_LOCKED",
  "AUTO_REVERTED_REGRESSION",
] as const;
export type CooActionStatus = (typeof COO_ACTION_STATUSES)[number];

export const GTM_OPS_CONFIG_KEYS = [
  "active_hook_weights",
  "vertical_quota_weights",
  "cta_79_microcopy_id",
  "warm_nudge_delay_mins",
  "seasonal_phase_mode",
  "b2b_shorts_cadence",
] as const;
export type GtmOpsConfigKey = (typeof GTM_OPS_CONFIG_KEYS)[number];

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

export interface GtmOpsConfigValues {
  active_hook_weights: ActiveHookWeights;
  vertical_quota_weights: VerticalQuotaWeights;
  cta_79_microcopy_id: Cta79MicrocopyId;
  warm_nudge_delay_mins: number;
  seasonal_phase_mode: SeasonalPhaseMode;
  b2b_shorts_cadence?: number;
}

export interface GtmOpsConfigSnapshot extends GtmOpsConfigValues {
  b2b_shorts_cadence: number;
  manual_lock_until: string | null;
  is_founder_locked: boolean;
  updated_by: string;
  updated_at: string;
}

export const DEFAULT_GTM_OPS_CONFIG: Readonly<
  Required<GtmOpsConfigValues>
> = Object.freeze({
  active_hook_weights: Object.freeze({
    cny_print: 60,
    bfsg_risk: 25,
    ecoback_de: 15,
  }),
  vertical_quota_weights: Object.freeze({
    EBIKE: 100,
    BALCONY_STORAGE: 100,
    PORTABLE_POWER: 100,
  }),
  cta_79_microcopy_id: "V1_CNY_LOCK_NO_GTIN",
  warm_nudge_delay_mins: 105,
  seasonal_phase_mode: "AUTO_CALENDAR",
  b2b_shorts_cadence: 3,
});

/**
 * Autonomous AI mutation schema: every hook must retain `>= 10` exploration weight
 * and sum strictly to `100`.
 */
export const ActiveHookWeightsSchema = z
  .object({
    cny_print: z.number().int().min(10).max(80),
    bfsg_risk: z.number().int().min(10).max(80),
    ecoback_de: z.number().int().min(10).max(80),
  })
  .strict()
  .refine((w) => w.cny_print + w.bfsg_risk + w.ecoback_de === 100, {
    message: "active_hook_weights must sum strictly to 100 with each hook >= 10.",
  });

/**
 * Permissive reader schema for stored D1 config rows so founder `/lock <hook>` (`100/0/0`)
 * parses cleanly when reading `gtm_ops_config`.
 */
export const StoredHookWeightsSchema = z
  .object({
    cny_print: z.number().int().min(0).max(100),
    bfsg_risk: z.number().int().min(0).max(100),
    ecoback_de: z.number().int().min(0).max(100),
  })
  .strict()
  .refine((w) => w.cny_print + w.bfsg_risk + w.ecoback_de === 100, {
    message: "Stored hook weights must sum strictly to 100.",
  });

/**
 * Guaranteed exploration floor `>= 15` (`[15..150]`) so slower, high-ACV balcony/home storage
 * cohorts are never starved to zero.
 */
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

export type CooBoundedMutation = z.infer<typeof CooBoundedMutationSchema>;

export type AppliedDiffMap = Record<string, { from: unknown; to: unknown }>;

export type MutationValidationResult =
  | {
      ok: true;
      status: "VALIDATED";
      mutation: CooBoundedMutation;
      appliedDiff: AppliedDiffMap;
    }
  | {
      ok: false;
      status: "REJECTED_IMMUTABLE_BOUNDARY";
      code: "IMMUTABLE_BOUNDARY_VIOLATION";
      reason: string;
    }
  | {
      ok: false;
      status: "HOLD_FOUNDER_LOCKED";
      code: "FOUNDER_LOCK_ACTIVE";
      manualLockUntil: string;
      reason: string;
    }
  | {
      ok: false;
      status: "REJECTED_SCHEMA_VALIDATION";
      code: "BOUNDED_SCHEMA_VIOLATION";
      reason: string;
      issues: z.ZodIssue[];
    };

const IMMUTABLE_RULE_MATCHERS: ReadonlyArray<{
  category: string;
  keyPattern?: RegExp;
  valuePattern?: RegExp;
}> = [
  {
    category: "Creem SKU pricing / payment configuration",
    keyPattern:
      /(?:^|_|-)(?:creem|price|prices|pricing|sku_price|lock_79_price|single_499_price|single_upgrade_420_price|pro_1499_price|pro_upgrade_1420_price|amount_usd|discount|coupon)(?:$|_|-)|creem/i,
    valuePattern: /(?:^|[^a-z0-9])creem_(?:live|test|sku|api|webhook)(?:$|[^a-z0-9])/i,
  },
  {
    category: "Outreach sender identity / canonical agiscorecard.com isolation",
    keyPattern:
      /outreach_from_email|outreach_sender_domain|sender_domain|sender_email|from_email|reply_to|agiscorecard/i,
    valuePattern: /agiscorecard\.com|outreach_from_email|outreach_sender_domain/i,
  },
  {
    category: "German UWG § 7 DE_EU cold-email suppression / unsubscribe guard",
    keyPattern:
      /(?:^|[^a-z0-9])(?:de_eu|uwg|allow_de_cold|cold_email_de|bypass_suppression|suppression|disable_unsub|unsubscribe_bypass)(?:$|[^a-z0-9])/i,
    valuePattern:
      /(?:^|[^a-z0-9])(?:de_eu|uwg|allow_de_cold|cold_email_de|bypass_suppression|disable_unsub)(?:$|[^a-z0-9])/i,
  },
  {
    category: "Negative ICP Enterprise Denylist (GEMINI.md §4)",
    keyPattern:
      /(?:ecoflow|ankersolix|sigenergy|思格|jackery|bluetti|bluettipower|zendure|huawei|sungrow|sungrowpower|growatt|goodwe|deyeinverter|sonnenbatterie|bosch-ebike|shimano|giant-bicycles|specialized|enterprise_denylist|(?:^|[^a-z0-9])(?:anker|byd|deye|catl|sonnen|senec|tesla)(?:$|[^a-z0-9]))/i,
    valuePattern:
      /(?:ecoflow|ankersolix|sigenergy|思格|jackery|bluetti|bluettipower|zendure|huawei|sungrow|sungrowpower|growatt|goodwe|deyeinverter|sonnenbatterie|bosch-ebike|shimano|giant-bicycles|specialized|(?:^|[^a-z0-9])(?:anker|byd|deye|catl|sonnen|senec|tesla)(?:$|[^a-z0-9])|\b(?:nyse|nasdaq|hkex|sse|szse)\s*:)/i,
  },
  {
    category: "Third-Party EU Authorized Representative (EU-Rep) Denylist",
    keyPattern:
      /(?:eu_rep|apex-ce|apexcespecialists|prolinx|euhob|sun-gmbh|sungmbh|vishtec|ecrep|kingsmead-service|bellacocool|cstar-eu|vatglobal|avask)/i,
    valuePattern:
      /(?:apex-ce|apexcespecialists|prolinx|euhob|sun-gmbh|sungmbh|vishtec|ecrep\.eu|ce-marking\.eu|kingsmead-service|bellacocool|cstar-eu|vatglobal|avask|avaskgroup)/i,
  },
  {
    category: "Raw HTML / free-text email body injection",
    keyPattern:
      /(?:^|_|-)(?:html|html_body|subject|text_body|email_body|raw_html|body_template|free_text|custom_html)(?:$|_|-)/i,
    valuePattern:
      /<\s*\/?\s*(?:script|iframe|object|embed|svg|img|a|div|span|p|br|table|style|form|input|button|link|meta)\b|<\s*script|javascript:|onerror\s*=|onload\s*=/i,
  },
];

function detectImmutableBoundaryViolation(
  node: unknown,
  pathPrefix = "",
  depth = 0
): string | null {
  if (depth > 8 || node === null || node === undefined) {
    return null;
  }

  if (typeof node === "string") {
    for (const rule of IMMUTABLE_RULE_MATCHERS) {
      if (rule.valuePattern && rule.valuePattern.test(node)) {
        return `Immutable boundary violation (${rule.category}) in value at "${pathPrefix || "$root"}".`;
      }
    }
    return null;
  }

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const hit = detectImmutableBoundaryViolation(
        node[i],
        `${pathPrefix}[${i}]`,
        depth + 1
      );
      if (hit) return hit;
    }
    return null;
  }

  if (typeof node === "object") {
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      const nextPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      for (const rule of IMMUTABLE_RULE_MATCHERS) {
        if (rule.keyPattern && rule.keyPattern.test(key)) {
          return `Immutable boundary violation (${rule.category}) on forbidden key "${nextPath}".`;
        }
      }
      const childHit = detectImmutableBoundaryViolation(val, nextPath, depth + 1);
      if (childHit) return childHit;
    }
  }

  return null;
}

function computeConfigDiff(
  baseline: GtmOpsConfigValues,
  mutation: CooBoundedMutation
): AppliedDiffMap {
  const diff: AppliedDiffMap = {};
  for (const key of GTM_OPS_CONFIG_KEYS) {
    const nextVal = mutation[key];
    if (nextVal === undefined) continue;
    const prevVal = baseline[key] ?? DEFAULT_GTM_OPS_CONFIG[key];
    if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
      diff[key] = {
        from: structuredCloneSafe(prevVal),
        to: structuredCloneSafe(nextVal),
      };
    }
  }
  return diff;
}

function structuredCloneSafe<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

/**
 * Validates an AI-proposed autonomous config mutation against:
 * 1. Hardcoded immutable governance exclusions (`REJECTED_IMMUTABLE_BOUNDARY`)
 * 2. Active founder manual `/lock` window (`HOLD_FOUNDER_LOCKED`)
 * 3. Bounded numeric/enum Zod schema (`CooBoundedMutationSchema`)
 */
export function validateAutonomousMutationProposal(
  rawInput: unknown,
  options?: {
    currentConfig?: GtmOpsConfigSnapshot;
    manualLockUntil?: string | null;
    nowIso?: string;
  }
): MutationValidationResult {
  const immutableHit = detectImmutableBoundaryViolation(rawInput);
  if (immutableHit) {
    return {
      ok: false,
      status: "REJECTED_IMMUTABLE_BOUNDARY",
      code: "IMMUTABLE_BOUNDARY_VIOLATION",
      reason: immutableHit,
    };
  }

  const nowIso = options?.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const lockUntil =
    options?.manualLockUntil !== undefined
      ? options.manualLockUntil
      : (options?.currentConfig?.manual_lock_until ?? null);

  if (typeof lockUntil === "string" && lockUntil.trim().length > 0) {
    const lockMs = Date.parse(lockUntil);
    if (!Number.isNaN(lockMs) && !Number.isNaN(nowMs) && lockMs > nowMs) {
      return {
        ok: false,
        status: "HOLD_FOUNDER_LOCKED",
        code: "FOUNDER_LOCK_ACTIVE",
        manualLockUntil: lockUntil,
        reason: `Founder manual lock is active until ${lockUntil}; autonomous mutations are paused.`,
      };
    }
  }

  if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) {
    return {
      ok: false,
      status: "REJECTED_SCHEMA_VALIDATION",
      code: "BOUNDED_SCHEMA_VIOLATION",
      reason: "Mutation proposal must be a plain JSON object.",
      issues: [],
    };
  }

  const parsed = CooBoundedMutationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: "REJECTED_SCHEMA_VALIDATION",
      code: "BOUNDED_SCHEMA_VIOLATION",
      reason: parsed.error.issues.map((i) => `${i.path.join(".") || "$root"}: ${i.message}`).join("; "),
      issues: parsed.error.issues,
    };
  }

  const baseline: GtmOpsConfigValues = options?.currentConfig ?? DEFAULT_GTM_OPS_CONFIG;
  const appliedDiff = computeConfigDiff(baseline, parsed.data);

  return {
    ok: true,
    status: "VALIDATED",
    mutation: parsed.data,
    appliedDiff,
  };
}

interface GtmOpsConfigRow {
  config_key: string;
  config_value_json: string;
  previous_value_json: string | null;
  baseline_metrics_json: string | null;
  manual_lock_until: string | null;
  updated_by: string;
  updated_at: string;
}

function parseJsonSafe(raw: string | null | undefined): unknown {
  if (typeof raw !== "string" || raw.trim().length === 0) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

async function ensureSeededOpsConfigRows(
  db: D1DatabaseLike,
  nowIso: string
): Promise<GtmOpsConfigRow[]> {
  const existing = await db
    .prepare(
      "SELECT config_key, config_value_json, previous_value_json, baseline_metrics_json, manual_lock_until, updated_by, updated_at FROM gtm_ops_config"
    )
    .all<GtmOpsConfigRow>();

  const rows = existing.results ?? [];
  const presentKeys = new Set(rows.map((r) => r.config_key));
  const missingStmts: D1PreparedStatement[] = [];

  for (const key of GTM_OPS_CONFIG_KEYS) {
    if (!presentKeys.has(key)) {
      missingStmts.push(
        db
          .prepare(
            "INSERT OR IGNORE INTO gtm_ops_config (config_key, config_value_json, previous_value_json, baseline_metrics_json, manual_lock_until, updated_by, updated_at) VALUES (?, ?, NULL, NULL, NULL, ?, ?)"
          )
          .bind(key, JSON.stringify(DEFAULT_GTM_OPS_CONFIG[key]), "default_seed", nowIso)
      );
    }
  }

  if (missingStmts.length > 0) {
    await db.batch(missingStmts);
    const reloaded = await db
      .prepare(
        "SELECT config_key, config_value_json, previous_value_json, baseline_metrics_json, manual_lock_until, updated_by, updated_at FROM gtm_ops_config"
      )
      .all<GtmOpsConfigRow>();
    return reloaded.results ?? [];
  }

  return rows;
}

/**
 * Reads the current 5-key `gtm_ops_config` snapshot from D1 (auto-seeding missing keys if empty).
 */
export async function getGtmOpsConfigSnapshot(
  db: D1DatabaseLike,
  nowIso?: string
): Promise<GtmOpsConfigSnapshot> {
  const resolvedNow = nowIso ?? new Date().toISOString();
  const rows = await ensureSeededOpsConfigRows(db, resolvedNow);
  const byKey = new Map<string, GtmOpsConfigRow>(rows.map((r) => [r.config_key, r]));

  const rawHooks = parseJsonSafe(byKey.get("active_hook_weights")?.config_value_json);
  const parsedHooks = StoredHookWeightsSchema.safeParse(rawHooks);
  const active_hook_weights: ActiveHookWeights = parsedHooks.success
    ? parsedHooks.data
    : { ...DEFAULT_GTM_OPS_CONFIG.active_hook_weights };

  const rawVerticals = parseJsonSafe(byKey.get("vertical_quota_weights")?.config_value_json);
  const parsedVerticals = VerticalQuotaWeightsSchema.safeParse(rawVerticals);
  const vertical_quota_weights: VerticalQuotaWeights = parsedVerticals.success
    ? parsedVerticals.data
    : { ...DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights };

  const rawCta = parseJsonSafe(byKey.get("cta_79_microcopy_id")?.config_value_json);
  const parsedCta = Cta79MicrocopyIdSchema.safeParse(rawCta);
  const cta_79_microcopy_id: Cta79MicrocopyId = parsedCta.success
    ? parsedCta.data
    : DEFAULT_GTM_OPS_CONFIG.cta_79_microcopy_id;

  const rawDelay = parseJsonSafe(byKey.get("warm_nudge_delay_mins")?.config_value_json);
  const parsedDelay = WarmNudgeDelayMinsSchema.safeParse(rawDelay);
  const warm_nudge_delay_mins: number = parsedDelay.success
    ? parsedDelay.data
    : DEFAULT_GTM_OPS_CONFIG.warm_nudge_delay_mins;

  const rawSeasonal = parseJsonSafe(byKey.get("seasonal_phase_mode")?.config_value_json);
  const parsedSeasonal = SeasonalPhaseModeSchema.safeParse(rawSeasonal);
  const seasonal_phase_mode: SeasonalPhaseMode = parsedSeasonal.success
    ? parsedSeasonal.data
    : DEFAULT_GTM_OPS_CONFIG.seasonal_phase_mode;

  const rawShortsCadence = parseJsonSafe(byKey.get("b2b_shorts_cadence")?.config_value_json);
  const parsedShortsCadence = B2bShortsCadenceSchema.safeParse(rawShortsCadence);
  const b2b_shorts_cadence: number = parsedShortsCadence.success
    ? parsedShortsCadence.data
    : DEFAULT_GTM_OPS_CONFIG.b2b_shorts_cadence;

  let manual_lock_until: string | null = null;
  let latestLockMs = -Infinity;
  let updated_at = resolvedNow;
  let updated_by = "migration_0004";
  let latestUpdatedMs = -Infinity;

  for (const row of rows) {
    if (row.manual_lock_until) {
      const ms = Date.parse(row.manual_lock_until);
      if (!Number.isNaN(ms) && ms > latestLockMs) {
        latestLockMs = ms;
        manual_lock_until = row.manual_lock_until;
      }
    }
    if (row.updated_at) {
      const uMs = Date.parse(row.updated_at);
      if (!Number.isNaN(uMs) && uMs >= latestUpdatedMs) {
        latestUpdatedMs = uMs;
        updated_at = row.updated_at;
        updated_by = row.updated_by || updated_by;
      }
    }
  }

  const nowMs = Date.parse(resolvedNow);
  const is_founder_locked = Boolean(
    manual_lock_until &&
      !Number.isNaN(Date.parse(manual_lock_until)) &&
      !Number.isNaN(nowMs) &&
      Date.parse(manual_lock_until) > nowMs
  );

  return {
    active_hook_weights,
    vertical_quota_weights,
    cta_79_microcopy_id,
    warm_nudge_delay_mins,
    seasonal_phase_mode,
    b2b_shorts_cadence,
    manual_lock_until,
    is_founder_locked,
    updated_by,
    updated_at,
  };
}

async function syncOpsConfigToKv(
  kv: KVNamespaceLike | null | undefined,
  snapshot: GtmOpsConfigSnapshot
): Promise<void> {
  if (!kv) return;
  await kv.put(GTM_OPS_CONFIG_KV_KEY, JSON.stringify(snapshot));
}

export interface CommitBoundedOpsMutationParams {
  cadence: CooCadence;
  mutation: CooBoundedMutation;
  bottleneckStage: string;
  redTeamFinding: string;
  cooRationale: string;
  nextOptionalPlanCmd?: string | null;
  viewsAtCommit?: number;
  microConvRateAtCommit?: number;
  baselineMetrics?: Record<string, unknown>;
  updatedBy?: string;
  decisionId?: string;
  nowIso?: string;
  enforceSeasonality?: boolean;
  kv?: KVNamespaceLike | null;
}

export interface CommitBoundedOpsMutationResult {
  committed: boolean;
  status: CooActionStatus;
  decisionId: string;
  appliedDiff: AppliedDiffMap;
  config: GtmOpsConfigSnapshot;
  reason?: string;
}

/**
 * Atomically validates and commits a bounded COO mutation to `gtm_ops_config`,
 * snapshotting `previous_value_json` + `baseline_metrics_json`, syncing `KV_LICENSES`,
 * and recording the decision in `gtm_coo_decisions`.
 */
export async function commitBoundedOpsMutation(
  db: D1DatabaseLike,
  params: CommitBoundedOpsMutationParams
): Promise<CommitBoundedOpsMutationResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const decisionId =
    params.decisionId ?? `coo_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const currentConfig = await getGtmOpsConfigSnapshot(db, nowIso);

  const validation = validateAutonomousMutationProposal(params.mutation, {
    currentConfig,
    nowIso,
  });

  if (!validation.ok) {
    if (validation.status === "HOLD_FOUNDER_LOCKED") {
      await db
        .prepare(
          `INSERT INTO gtm_coo_decisions (
            decision_id, cadence, action_status, bottleneck_stage, red_team_finding,
            coo_rationale, applied_diff_json, next_optional_plan_cmd,
            views_at_commit, micro_conv_rate_at_commit, created_at
          ) VALUES (?, ?, 'HOLD_FOUNDER_LOCKED', ?, ?, ?, '{}', NULL, ?, ?, ?)`
        )
        .bind(
          decisionId,
          params.cadence,
          params.bottleneckStage,
          params.redTeamFinding,
          validation.reason,
          Math.max(0, Math.trunc(params.viewsAtCommit ?? 0)),
          Number(params.microConvRateAtCommit ?? 0),
          nowIso
        )
        .run();

      return {
        committed: false,
        status: "HOLD_FOUNDER_LOCKED",
        decisionId,
        appliedDiff: {},
        config: currentConfig,
        reason: validation.reason,
      };
    }

    const err = new Error(validation.reason) as Error & { code?: string };
    err.code = validation.code;
    throw err;
  }

  const effectiveMutation: CooBoundedMutation = structuredCloneSafe(validation.mutation);
  const effectivePhaseMode =
    effectiveMutation.seasonal_phase_mode ?? currentConfig.seasonal_phase_mode;

  if (
    effectiveMutation.active_hook_weights &&
    params.enforceSeasonality !== false &&
    effectivePhaseMode === "AUTO_CALENDAR"
  ) {
    const seasonal = enforceSeasonalHookWeightCaps(
      effectiveMutation.active_hook_weights,
      nowIso
    );
    effectiveMutation.active_hook_weights = seasonal.weights;
  }

  const appliedDiff = computeConfigDiff(currentConfig, effectiveMutation);
  const viewsAtCommit = Math.max(0, Math.trunc(params.viewsAtCommit ?? 0));
  const microConvRateAtCommit = Number(params.microConvRateAtCommit ?? 0);
  const inferredBaselineConversions =
    typeof params.baselineMetrics?.baselineConversions === "number"
      ? params.baselineMetrics.baselineConversions
      : typeof params.baselineMetrics?.baselineMicroConversions === "number"
        ? params.baselineMetrics.baselineMicroConversions
        : Math.round(viewsAtCommit * microConvRateAtCommit);

  const baselineMetricsJson = JSON.stringify({
    decisionId,
    viewsAtCommit,
    microConvRateAtCommit,
    baselineConversions: inferredBaselineConversions,
    ...(params.baselineMetrics ?? {}),
    committedAt: nowIso,
  });

  const updatedBy =
    params.updatedBy ??
    (params.cadence === "SUNDAY_AUTO" ? "coo_sunday_auto" : "coo_daily_auto");

  const stmts: D1PreparedStatement[] = [];
  for (const key of GTM_OPS_CONFIG_KEYS) {
    const nextVal = effectiveMutation[key];
    if (nextVal === undefined || !(key in appliedDiff)) continue;
    stmts.push(
      db
        .prepare(
          `UPDATE gtm_ops_config
           SET previous_value_json = config_value_json,
               config_value_json = ?,
               baseline_metrics_json = ?,
               updated_by = ?,
               updated_at = ?
           WHERE config_key = ?`
        )
        .bind(JSON.stringify(nextVal), baselineMetricsJson, updatedBy, nowIso, key)
    );
  }

  stmts.push(
    db
      .prepare(
        `INSERT INTO gtm_coo_decisions (
          decision_id, cadence, action_status, bottleneck_stage, red_team_finding,
          coo_rationale, applied_diff_json, next_optional_plan_cmd,
          views_at_commit, micro_conv_rate_at_commit, created_at
        ) VALUES (?, ?, 'AUTO_COMMITTED', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        decisionId,
        params.cadence,
        params.bottleneckStage,
        params.redTeamFinding,
        params.cooRationale,
        JSON.stringify(appliedDiff),
        params.nextOptionalPlanCmd ?? null,
        viewsAtCommit,
        microConvRateAtCommit,
        nowIso
      )
  );

  await db.batch(stmts);
  const updatedConfig = await getGtmOpsConfigSnapshot(db, nowIso);
  await syncOpsConfigToKv(params.kv, updatedConfig);

  return {
    committed: true,
    status: "AUTO_COMMITTED",
    decisionId,
    appliedDiff,
    config: updatedConfig,
  };
}

/**
 * Founder `/lock <hook>` command: forces 100% traffic to the chosen hook (`0` to others),
 * snapshots `previous_value_json`, and locks out AI overwrites for `lockDays` (default 7 days).
 */
export async function applyFounderManualHookLock(
  db: D1DatabaseLike,
  params: {
    hook: CooHookKey;
    lockDays?: number;
    nowIso?: string;
    actor?: string;
    kv?: KVNamespaceLike | null;
  }
): Promise<{
  locked: true;
  hook: CooHookKey;
  manualLockUntil: string;
  config: GtmOpsConfigSnapshot;
}> {
  if (!(COO_HOOK_KEYS as readonly string[]).includes(params.hook)) {
    throw new Error(`Invalid hook "${String(params.hook)}". Expected one of: ${COO_HOOK_KEYS.join(", ")}.`);
  }

  const nowIso = params.nowIso ?? new Date().toISOString();
  const lockDays = params.lockDays ?? 7;
  const manualLockUntil = new Date(
    Date.parse(nowIso) + lockDays * 86_400_000
  ).toISOString();
  const actor = params.actor ?? "founder_telegram_lock";

  await ensureSeededOpsConfigRows(db, nowIso);
  const hookRow = await db
    .prepare(
      "SELECT config_value_json, previous_value_json FROM gtm_ops_config WHERE config_key = 'active_hook_weights'"
    )
    .first<{ config_value_json: string; previous_value_json: string | null }>();

  const currentWeightsParsed = ActiveHookWeightsSchema.safeParse(
    parseJsonSafe(hookRow?.config_value_json)
  );
  // Preserve pre-lock >=10 balanced weights if founder re-locks from one hook to another
  const snapshotPreviousJson = currentWeightsParsed.success
    ? JSON.stringify(currentWeightsParsed.data)
    : (hookRow?.previous_value_json ?? JSON.stringify(DEFAULT_GTM_OPS_CONFIG.active_hook_weights));

  const lockedWeights: ActiveHookWeights = {
    cny_print: params.hook === "cny_print" ? 100 : 0,
    bfsg_risk: params.hook === "bfsg_risk" ? 100 : 0,
    ecoback_de: params.hook === "ecoback_de" ? 100 : 0,
  };

  await db.batch([
    db
      .prepare(
        `UPDATE gtm_ops_config
         SET previous_value_json = ?,
             config_value_json = ?,
             manual_lock_until = ?,
             updated_by = ?,
             updated_at = ?
         WHERE config_key = 'active_hook_weights'`
      )
      .bind(
        snapshotPreviousJson,
        JSON.stringify(lockedWeights),
        manualLockUntil,
        actor,
        nowIso
      ),
    db
      .prepare(
        `UPDATE gtm_ops_config
         SET manual_lock_until = ?,
             updated_at = ?
         WHERE config_key != 'active_hook_weights'`
      )
      .bind(manualLockUntil, nowIso),
  ]);

  const config = await getGtmOpsConfigSnapshot(db, nowIso);
  await syncOpsConfigToKv(params.kv, config);

  return {
    locked: true,
    hook: params.hook,
    manualLockUntil,
    config,
  };
}

/**
 * Founder `/unlock` command: clears `manual_lock_until = null` across `gtm_ops_config`
 * and restores balanced (`>= 10`, sum `100`) hook weights if `active_hook_weights` was pinned `100/0/0`.
 */
export async function clearFounderManualLock(
  db: D1DatabaseLike,
  params?: {
    nowIso?: string;
    actor?: string;
    kv?: KVNamespaceLike | null;
  }
): Promise<{
  unlocked: true;
  manualLockUntil: null;
  config: GtmOpsConfigSnapshot;
}> {
  const nowIso = params?.nowIso ?? new Date().toISOString();
  const actor = params?.actor ?? "founder_telegram_unlock";

  await ensureSeededOpsConfigRows(db, nowIso);
  const hookRow = await db
    .prepare(
      "SELECT config_value_json, previous_value_json FROM gtm_ops_config WHERE config_key = 'active_hook_weights'"
    )
    .first<{ config_value_json: string; previous_value_json: string | null }>();

  const currentBalanced = ActiveHookWeightsSchema.safeParse(
    parseJsonSafe(hookRow?.config_value_json)
  );
  const stmts: D1PreparedStatement[] = [];

  if (!currentBalanced.success) {
    const previousBalanced = ActiveHookWeightsSchema.safeParse(
      parseJsonSafe(hookRow?.previous_value_json)
    );
    const restoredWeights = previousBalanced.success
      ? previousBalanced.data
      : DEFAULT_GTM_OPS_CONFIG.active_hook_weights;

    stmts.push(
      db
        .prepare(
          `UPDATE gtm_ops_config
           SET config_value_json = ?,
               manual_lock_until = NULL,
               updated_by = ?,
               updated_at = ?
           WHERE config_key = 'active_hook_weights'`
        )
        .bind(JSON.stringify(restoredWeights), actor, nowIso)
    );
    stmts.push(
      db
        .prepare(
          `UPDATE gtm_ops_config
           SET manual_lock_until = NULL,
               updated_at = ?
           WHERE config_key != 'active_hook_weights'`
        )
        .bind(nowIso)
    );
  } else {
    stmts.push(
      db
        .prepare(
          `UPDATE gtm_ops_config
           SET manual_lock_until = NULL,
               updated_by = ?,
               updated_at = ?`
        )
        .bind(actor, nowIso)
    );
  }

  await db.batch(stmts);
  const config = await getGtmOpsConfigSnapshot(db, nowIso);
  await syncOpsConfigToKv(params?.kv, config);

  return {
    unlocked: true,
    manualLockUntil: null,
    config,
  };
}

/**
 * Restores `previous_value_json` across `gtm_ops_config` rows where `previous_value_json IS NOT NULL`
 * (or the specific keys recorded in `applied_diff_json` when `decisionId` is provided).
 */
export async function undoCooConfigMutation(
  db: D1DatabaseLike,
  params?: {
    decisionId?: string | null;
    nowIso?: string;
    actor?: string;
    kv?: KVNamespaceLike | null;
  }
): Promise<{
  restored: boolean;
  restoredKeys: GtmOpsConfigKey[];
  restoredDiff: Record<string, { revertedFrom: unknown; restoredTo: unknown }>;
  config: GtmOpsConfigSnapshot;
}> {
  const nowIso = params?.nowIso ?? new Date().toISOString();
  const actor = params?.actor ?? "coo_undo";
  const rows = await ensureSeededOpsConfigRows(db, nowIso);
  const byKey = new Map<string, GtmOpsConfigRow>(rows.map((r) => [r.config_key, r]));

  let targetDiffFromDecision: Record<string, { from?: unknown; to?: unknown }> | null = null;
  if (params?.decisionId) {
    const decisionRow = await db
      .prepare("SELECT applied_diff_json FROM gtm_coo_decisions WHERE decision_id = ?")
      .bind(params.decisionId)
      .first<{ applied_diff_json: string }>();
    const parsedDiff = parseJsonSafe(decisionRow?.applied_diff_json);
    if (parsedDiff && typeof parsedDiff === "object" && !Array.isArray(parsedDiff)) {
      targetDiffFromDecision = parsedDiff as Record<string, { from?: unknown; to?: unknown }>;
    }
  }

  const candidateKeys: GtmOpsConfigKey[] =
    targetDiffFromDecision && Object.keys(targetDiffFromDecision).length > 0
      ? GTM_OPS_CONFIG_KEYS.filter((k) => k in targetDiffFromDecision)
      : [...GTM_OPS_CONFIG_KEYS];

  const stmts: D1PreparedStatement[] = [];
  const restoredKeys: GtmOpsConfigKey[] = [];
  const restoredDiff: Record<string, { revertedFrom: unknown; restoredTo: unknown }> = {};

  for (const key of candidateKeys) {
    const row = byKey.get(key);
    if (!row) continue;

    let restoreJson: string | null = row.previous_value_json;
    if (
      restoreJson === null &&
      targetDiffFromDecision &&
      targetDiffFromDecision[key] &&
      targetDiffFromDecision[key].from !== undefined
    ) {
      restoreJson = JSON.stringify(targetDiffFromDecision[key].from);
    }

    if (restoreJson === null) continue;

    stmts.push(
      db
        .prepare(
          `UPDATE gtm_ops_config
           SET config_value_json = ?,
               previous_value_json = NULL,
               updated_by = ?,
               updated_at = ?
           WHERE config_key = ?`
        )
        .bind(restoreJson, actor, nowIso, key)
    );

    restoredKeys.push(key);
    restoredDiff[key] = {
      revertedFrom: parseJsonSafe(row.config_value_json),
      restoredTo: parseJsonSafe(restoreJson),
    };
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
  }

  const config = await getGtmOpsConfigSnapshot(db, nowIso);
  await syncOpsConfigToKv(params?.kv, config);

  return {
    restored: restoredKeys.length > 0,
    restoredKeys,
    restoredDiff,
    config,
  };
}

/**
 * Deterministic weighted hook selector (`cny_print` | `bfsg_risk` | `ecoback_de`)
 * using FNV-1a hashing on string seeds (e.g. lead domain) or numeric bucket selection.
 */
export function selectWeightedHookDeterministic(
  weights: { cny_print: number; bfsg_risk: number; ecoback_de: number },
  seedOrRandom?: string | number
): CooHookKey {
  const wCny = Math.max(0, Number(weights.cny_print) || 0);
  const wBfsg = Math.max(0, Number(weights.bfsg_risk) || 0);
  const wEco = Math.max(0, Number(weights.ecoback_de) || 0);
  const total = wCny + wBfsg + wEco;

  if (total <= 0) {
    return "cny_print";
  }

  let bucket = 0;
  if (typeof seedOrRandom === "number" && Number.isFinite(seedOrRandom)) {
    if (!Number.isInteger(seedOrRandom) && seedOrRandom >= 0 && seedOrRandom < 1) {
      bucket = seedOrRandom * total;
    } else {
      bucket = ((Math.trunc(seedOrRandom) % total) + total) % total;
    }
  } else if (typeof seedOrRandom === "string" && seedOrRandom.length > 0) {
    let hash = 2166136261;
    for (let i = 0; i < seedOrRandom.length; i++) {
      hash ^= seedOrRandom.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    bucket = (hash >>> 0) % total;
  }

  if (bucket < wCny) return "cny_print";
  if (bucket < wCny + wBfsg) return "bfsg_risk";
  return "ecoback_de";
}
