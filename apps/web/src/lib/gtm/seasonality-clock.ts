/**
 * Export Calendar Seasonality Clock — Pre-CNY Print Cutoff, Ocean Transit & EU Battery DPP Enforcement
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge Runtime (`.open-next/worker.js`):
 * - Zero Node-only (`node:*`) or native C++ imports
 * - Auto-pivots messaging weights across the 2027 export calendar milestones:
 *   1. Through `2027-01-18T23:59:59.999Z`: Pre-CNY packaging & label print-house lock urgency (`cny_print` up to 80)
 *   2. After `2027-01-18T23:59:59.999Z` (ahead of `2027-02-06` CNY & `2027-02-18` EU enforcement):
 *      Caps `cny_print <= 15` (`[10..15]`) and shifts weight to `bfsg_risk` + `ecoback_de`
 *   3. On/after `2027-02-18T00:00:00.000Z`: Live EU Battery QR/DPP & German BFSG enforcement
 */

export const PRE_CNY_PRINT_CUTOFF_ISO = "2027-01-18T23:59:59.999Z" as const;
export const CNY_2027_START_ISO = "2027-02-06T00:00:00.000Z" as const;
export const EU_BATTERY_DPP_ENFORCEMENT_ISO = "2027-02-18T00:00:00.000Z" as const;

export const EXPORT_SEASONAL_PHASES = [
  "PRE_CNY_PRINT_URGENCY",
  "POST_JAN18_TRANSIT_AND_BFSG",
  "POST_FEB18_ENFORCEMENT_LIVE",
] as const;

export type ExportSeasonalPhase = (typeof EXPORT_SEASONAL_PHASES)[number];

export interface SeasonalHookWeights {
  cny_print: number;
  bfsg_risk: number;
  ecoback_de: number;
}

export interface ExportSeasonalityResolution {
  phase: ExportSeasonalPhase;
  nowIso: string;
  isAfterJan18PrintCutoff: boolean;
  isAfterFeb6Cny: boolean;
  isAfterFeb18Enforcement: boolean;
  maxCnyPrintHookWeight: number;
  emphasizeTransitDppBackfill: boolean;
  emphasizeBfsgStorefrontRisk: boolean;
  daysToJan18Cutoff: number;
  daysToFeb18Enforcement: number;
}

const MS_PER_DAY = 86_400_000;
const JAN_18_CUTOFF_MS = Date.parse(PRE_CNY_PRINT_CUTOFF_ISO);
const FEB_6_CNY_MS = Date.parse(CNY_2027_START_ISO);
const FEB_18_ENFORCEMENT_MS = Date.parse(EU_BATTERY_DPP_ENFORCEMENT_ISO);

function parseTimestampOrNow(nowIso?: string): { nowMs: number; resolvedIso: string } {
  if (typeof nowIso === "string" && nowIso.trim().length > 0) {
    const parsed = Date.parse(nowIso);
    if (!Number.isNaN(parsed)) {
      return { nowMs: parsed, resolvedIso: new Date(parsed).toISOString() };
    }
  }
  const nowMs = Date.now();
  return { nowMs, resolvedIso: new Date(nowMs).toISOString() };
}

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

/**
 * Resolves the active EU battery export seasonality phase and hook caps for `nowIso`.
 */
export function resolveExportSeasonality(nowIso?: string): ExportSeasonalityResolution {
  const { nowMs, resolvedIso } = parseTimestampOrNow(nowIso);

  const isAfterJan18PrintCutoff = nowMs > JAN_18_CUTOFF_MS;
  const isAfterFeb6Cny = nowMs >= FEB_6_CNY_MS;
  const isAfterFeb18Enforcement = nowMs >= FEB_18_ENFORCEMENT_MS;

  let phase: ExportSeasonalPhase = "PRE_CNY_PRINT_URGENCY";
  if (isAfterFeb18Enforcement) {
    phase = "POST_FEB18_ENFORCEMENT_LIVE";
  } else if (isAfterJan18PrintCutoff) {
    phase = "POST_JAN18_TRANSIT_AND_BFSG";
  }

  const maxCnyPrintHookWeight = isAfterJan18PrintCutoff ? 15 : 80;
  const daysToJan18Cutoff = normalizeZero(Math.ceil((JAN_18_CUTOFF_MS - nowMs) / MS_PER_DAY));
  const daysToFeb18Enforcement = normalizeZero(
    Math.ceil((FEB_18_ENFORCEMENT_MS - nowMs) / MS_PER_DAY)
  );

  return {
    phase,
    nowIso: resolvedIso,
    isAfterJan18PrintCutoff,
    isAfterFeb6Cny,
    isAfterFeb18Enforcement,
    maxCnyPrintHookWeight,
    emphasizeTransitDppBackfill: isAfterJan18PrintCutoff,
    emphasizeBfsgStorefrontRisk: isAfterJan18PrintCutoff,
    daysToJan18Cutoff,
    daysToFeb18Enforcement,
  };
}

/**
 * Enforces calendar-bound hook weight caps while guaranteeing all 3 integer weights
 * remain `>= 10` and sum strictly to `100`.
 *
 * - Through `2027-01-18T23:59:59.999Z`: `cny_print` allowed up to `80`.
 * - After `2027-01-18T23:59:59.999Z`: `cny_print` capped at `<= 15` (`[10..15]`), shifting
 *   excess integer points deterministically (~70% to `bfsg_risk`, remainder to `ecoback_de`).
 */
export function enforceSeasonalHookWeightCaps(
  weights: SeasonalHookWeights,
  nowIso?: string
): {
  weights: SeasonalHookWeights;
  wasCapped: boolean;
  phase: ExportSeasonalPhase;
} {
  const seasonality = resolveExportSeasonality(nowIso);
  const maxCny = seasonality.maxCnyPrintHookWeight;

  const inCny = Math.round(Number(weights.cny_print) || 0);
  const inBfsg = Math.round(Number(weights.bfsg_risk) || 0);
  const inEco = Math.round(Number(weights.ecoback_de) || 0);

  const alreadyValidAndWithinCap =
    Number.isInteger(weights.cny_print) &&
    Number.isInteger(weights.bfsg_risk) &&
    Number.isInteger(weights.ecoback_de) &&
    inCny >= 10 &&
    inCny <= maxCny &&
    inBfsg >= 10 &&
    inEco >= 10 &&
    inCny + inBfsg + inEco === 100;

  if (alreadyValidAndWithinCap) {
    return {
      weights: {
        cny_print: inCny,
        bfsg_risk: inBfsg,
        ecoback_de: inEco,
      },
      wasCapped: false,
      phase: seasonality.phase,
    };
  }

  const clampedCny = Math.max(10, Math.min(maxCny, inCny));
  const excessFromCny = Math.max(0, inCny - clampedCny);

  // Shift ~70% of excess CNY print weight to German BFSG / EU DPP storefront risk,
  // and the remaining ~30% to EcoBack DE winter channel positioning.
  const bfsgShift = Math.round(excessFromCny * 0.7);
  const ecoShift = excessFromCny - bfsgShift;

  const remainingPool = 100 - clampedCny; // in [20..90]
  const maxOther = remainingPool - 10;

  let targetBfsg = Math.max(10, Math.min(maxOther, inBfsg + bfsgShift));
  let targetEco = remainingPool - targetBfsg;

  if (targetEco < 10) {
    targetEco = 10;
    targetBfsg = remainingPool - 10;
  } else if (targetEco > maxOther) {
    targetEco = maxOther;
    targetBfsg = remainingPool - maxOther;
  }

  // Incorporate inEco preference when input didn't sum to 100 and excessFromCny was 0
  if (excessFromCny === 0 && inCny + inBfsg + inEco !== 100) {
    const rawOtherSum = Math.max(1, Math.max(0, inBfsg) + Math.max(0, inEco));
    const proportionalBfsg = Math.round((Math.max(0, inBfsg) / rawOtherSum) * remainingPool);
    targetBfsg = Math.max(10, Math.min(maxOther, proportionalBfsg));
    targetEco = remainingPool - targetBfsg;
  }

  const normalized: SeasonalHookWeights = {
    cny_print: clampedCny,
    bfsg_risk: targetBfsg,
    ecoback_de: targetEco,
  };

  const wasCapped =
    normalized.cny_print !== weights.cny_print ||
    normalized.bfsg_risk !== weights.bfsg_risk ||
    normalized.ecoback_de !== weights.ecoback_de;

  return {
    weights: normalized,
    wasCapped,
    phase: seasonality.phase,
  };
}
