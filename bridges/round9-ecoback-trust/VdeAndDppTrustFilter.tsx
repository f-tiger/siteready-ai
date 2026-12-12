import * as React from "react";

/**
 * EcoBack DE — Objektiver Balkonkraftwerk-Speicher Amortisations-Rechner & VDE-4105 / EU-Batteriepass Filter
 *
 * Architectural, Regulatory & Neutrality Invariants:
 * 1. 100% Pure TypeScript React SSR & Hydration module:
 *    - Zero Node built-in modules, zero server-only crawler barrels, zero native/headless browser packages.
 *    - Zero tracking cookies and zero external marketplace or retailer affiliate links.
 * 2. Hard Negative ICP Enterprise Exclusion (`GEMINI.md` §4):
 *    - Unconditionally excludes Tier-1 / listed / unicorn hardware & energy conglomerates.
 * 3. 100% Formula-Driven Sort Neutrality:
 *    - `eur_per_kwh = round2(price_eur / capacity_kwh)`
 *    - `annual_usable_kwh = capacity_kwh * annual_full_cycles * round_trip_efficiency`
 *    - `annual_savings_eur = round2(annual_usable_kwh * household_tariff_eur_per_kwh)` (default `0.34` EUR/kWh)
 *    - `payback_years = round2(price_eur / annual_savings_eur)`
 *    - Ranking is strictly `payback_years` ASC -> `eur_per_kwh` ASC -> `brand_name` localeCompare.
 *      Verification status NEVER alters or boosts sort rank when `onlyVerified === false` or `true`.
 * 4. WCAG 2.2 AA Accessible Markup:
 *    - Semantic `<table aria-label="...">`, `<th scope="col">`, accessible `<input type="checkbox">`
 *      with explicit `<label htmlFor="...">`, `#065F46` on `#ECFDF5` (>= 7.34:1 contrast), and
 *      honest ~35% automated WCAG 2.2 AA DOM check disclaimer.
 */

export const VDE_DPP_TRUST_FILTER_LABEL =
  "Nur VDE-4105 & EU-Batteriepass 2027 verifizierte Datenblätter";

export const VDE_DPP_CALCULATOR_HEADING =
  "Balkonkraftwerk-Speicher Amortisations-Rechner (VDE-AR-N 4105 & EU-Batteriepass 2027)";

export const CANONICAL_SITEREADY_ORIGIN = "https://siteready.agiscorecard.com";
export const CANONICAL_SITEREADY_EU_BATTERY_URL =
  "https://siteready.agiscorecard.com/eu-battery";

export const DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH = 0.34;
export const DEFAULT_ANNUAL_FULL_CYCLES = 220;
export const DEFAULT_ROUND_TRIP_EFFICIENCY = 0.9;

const NEGATIVE_ICP_DOMAINS = new Set<string>([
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
  "sunsharetek.com",
  "sunsharetek.de",
  "sunsharetek.eu",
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
]);

const NEGATIVE_ICP_SUBSTRINGS = [
  "ecoflow",
  "ankersolix",
  "anker solix",
  "sigenergy",
  "思格",
  "jackery",
  "bluetti",
  "bluettipower",
  "zendure",
  "huawei",
  "sungrow",
  "sunsharetek",
  "growatt",
  "goodwe",
  "deyeinverter",
  "sonnenbatterie",
  "bosch-ebike",
  "bosch ebike",
  "bosch e-bike",
  "shimano",
  "giant-bicycles",
  "specialized",
] as const;

const NEGATIVE_ICP_WORD_RE =
  /\b(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|senec|tesla|shimano|specialized)\b/i;

const PUBLIC_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;

export interface BalconyPaybackFormulaInput {
  price_eur: number;
  capacity_kwh: number;
  annual_full_cycles?: number;
  round_trip_efficiency?: number;
  household_tariff_eur_per_kwh?: number;
}

export interface ObjectiveBalconyPaybackResult {
  eur_per_kwh: number;
  annual_usable_kwh: number;
  annual_savings_eur: number;
  payback_years: number;
  household_tariff_eur_per_kwh: number;
}

export interface BalconyStorageEntryInput {
  id?: string;
  brand_name: string;
  model_name: string;
  domain?: string | null;
  chemistry?: string;
  price_eur: number;
  capacity_kwh: number;
  annual_full_cycles?: number;
  round_trip_efficiency?: number;
  max_ac_output_w?: number;
  pv_input_wp?: number;
  vde_4105_2026_03_verified: boolean;
  eu_dpp_2027_verified: boolean;
  gtin14?: string | null;
  dpp_url?: string | null;
  dpp_public_url?: string | null;
}

export interface EvaluatedBalconyStorageEntry {
  id: string;
  brand_name: string;
  model_name: string;
  domain: string | null;
  chemistry: string;
  price_eur: number;
  capacity_kwh: number;
  annual_full_cycles: number;
  round_trip_efficiency: number;
  max_ac_output_w: number | null;
  pv_input_wp: number | null;
  eur_per_kwh: number;
  annual_usable_kwh: number;
  annual_savings_eur: number;
  payback_years: number;
  vde_4105_2026_03_verified: boolean;
  eu_dpp_2027_verified: boolean;
  gtin14: string | null;
  verified_dpp_url: string | null;
  is_vde_and_dpp_verified: boolean;
}

export interface FilterAndSortBalconyOptions {
  onlyVerified?: boolean;
  household_tariff_eur_per_kwh?: number;
  householdTariffEurPerKwh?: number;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Validates GS1 Modulo-10 check digit on a canonical 14-digit GTIN.
 */
export function isValidGs1Gtin14(gtin14: string | null | undefined): boolean {
  if (typeof gtin14 !== "string" || !/^\d{14}$/.test(gtin14) || gtin14 === "00000000000000") {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 13; i += 1) {
    const digit = gtin14.charCodeAt(i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === gtin14.charCodeAt(13) - 48;
}

function normalizeHost(rawDomainOrUrl: string | null | undefined): string | null {
  if (typeof rawDomainOrUrl !== "string" || !rawDomainOrUrl.trim()) {
    return null;
  }
  const trimmed = rawDomainOrUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/\.+$/, "");
    } catch {
      return null;
    }
  }
  return trimmed
    .toLowerCase()
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
}

function isDeniedNegativeIcpHost(host: string | null): boolean {
  if (!host) return false;
  for (const denied of NEGATIVE_ICP_DOMAINS) {
    if (host === denied || host.endsWith(`.${denied}`)) {
      return true;
    }
  }
  return host.split(".").some((label) => NEGATIVE_ICP_WORD_RE.test(label));
}

/**
 * Defense-in-depth Negative ICP check filtering out Tier-1 / listed / unicorn enterprises.
 */
export function isNegativeIcpBalconyBrand(
  entry: Partial<BalconyStorageEntryInput>
): boolean {
  const id = String(entry.id ?? "").trim();
  const brand = String(entry.brand_name ?? "").trim();
  const model = String(entry.model_name ?? "").trim();
  const combinedRaw = `${id} ${brand} ${model}`;

  if (PUBLIC_TICKER_RE.test(combinedRaw)) {
    return true;
  }

  const combinedLower = combinedRaw.toLowerCase();
  for (const token of NEGATIVE_ICP_SUBSTRINGS) {
    if (combinedLower.includes(token)) {
      return true;
    }
  }
  if (NEGATIVE_ICP_WORD_RE.test(combinedLower)) {
    return true;
  }

  const candidateHosts = [
    normalizeHost(entry.domain),
    normalizeHost(entry.dpp_url),
    normalizeHost(entry.dpp_public_url),
  ];
  for (const host of candidateHosts) {
    if (isDeniedNegativeIcpHost(host)) {
      return true;
    }
  }

  return false;
}

/**
 * Validates and resolves a verified GS1 Digital Link DPP URL (`https://.../01/<gtin14>...`).
 * Rejects non-HTTPS URLs, query-parameterized affiliate/retailer links, and Negative ICP hosts.
 */
export function resolveVerifiedGs1DppUrl(
  rawUrl: string | null | undefined,
  gtin14: string | null | undefined
): string | null {
  if (typeof gtin14 !== "string" || !isValidGs1Gtin14(gtin14) || typeof rawUrl !== "string" || !rawUrl.trim()) {
    return null;
  }
  const cleanGtin = gtin14.trim();
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") {
      return null;
    }
    // Disallow query strings or fragments used by e-commerce tracking/referral links
    if (parsed.search.length > 0) {
      return null;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/\.+$/, "");
    if (isDeniedNegativeIcpHost(host)) {
      return null;
    }
    // Require canonical GS1 Digital Link `/01/<14-digit-gtin>` path structure
    if (!parsed.pathname.includes(`/01/${cleanGtin}`)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Pure deterministic German household balcony-storage payback formula:
 * - `eur_per_kwh = round2(price_eur / capacity_kwh)`
 * - `annual_usable_kwh = capacity_kwh * annual_full_cycles * round_trip_efficiency`
 * - `annual_savings_eur = round2(annual_usable_kwh * household_tariff_eur_per_kwh)`
 * - `payback_years = round2(price_eur / annual_savings_eur)`
 */
export function computeObjectiveBalconyPayback(
  input: BalconyPaybackFormulaInput
): ObjectiveBalconyPaybackResult {
  const priceEur = Number(input.price_eur);
  const capacityKwh = Number(input.capacity_kwh);
  const annualFullCycles = Number(input.annual_full_cycles ?? DEFAULT_ANNUAL_FULL_CYCLES);
  const roundTripEfficiency = Number(
    input.round_trip_efficiency ?? DEFAULT_ROUND_TRIP_EFFICIENCY
  );
  const tariff =
    typeof input.household_tariff_eur_per_kwh === "number" &&
    Number.isFinite(input.household_tariff_eur_per_kwh) &&
    input.household_tariff_eur_per_kwh > 0
      ? input.household_tariff_eur_per_kwh
      : DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH;

  if (!Number.isFinite(priceEur) || priceEur <= 0) {
    throw new RangeError("price_eur must be a positive finite number");
  }
  if (!Number.isFinite(capacityKwh) || capacityKwh <= 0) {
    throw new RangeError("capacity_kwh must be a positive finite number");
  }
  if (!Number.isFinite(annualFullCycles) || annualFullCycles <= 0) {
    throw new RangeError("annual_full_cycles must be a positive finite number");
  }
  if (
    !Number.isFinite(roundTripEfficiency) ||
    roundTripEfficiency <= 0 ||
    roundTripEfficiency > 1
  ) {
    throw new RangeError("round_trip_efficiency must be in (0, 1]");
  }

  const eur_per_kwh = round2(priceEur / capacityKwh);
  const annual_usable_kwh = Number(
    (capacityKwh * annualFullCycles * roundTripEfficiency).toFixed(6)
  );
  const annual_savings_eur = round2(annual_usable_kwh * tariff);
  if (annual_savings_eur <= 0) {
    throw new RangeError("annual_savings_eur must be greater than zero");
  }
  const payback_years = round2(priceEur / annual_savings_eur);

  return {
    eur_per_kwh,
    annual_usable_kwh,
    annual_savings_eur,
    payback_years,
    household_tariff_eur_per_kwh: tariff,
  };
}

/**
 * Filters out Negative ICP giants, optionally filters to strictly VDE-4105 + EU-DPP 2027
 * verified SMB models (`onlyVerified === true`), and sorts 100% deterministically by formula:
 * `payback_years` ASC -> `eur_per_kwh` ASC -> `brand_name` localeCompare.
 */
export function filterAndSortBalconyStorageEntries(
  entries: readonly BalconyStorageEntryInput[],
  options?: boolean | FilterAndSortBalconyOptions
): EvaluatedBalconyStorageEntry[] {
  const onlyVerified =
    typeof options === "boolean" ? options : Boolean(options?.onlyVerified);
  const tariff =
    typeof options === "object" && options !== null
      ? (options.household_tariff_eur_per_kwh ??
        options.householdTariffEurPerKwh ??
        DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH)
      : DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH;

  const evaluated: EvaluatedBalconyStorageEntry[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (isNegativeIcpBalconyBrand(entry)) continue;

    const brandName = String(entry.brand_name ?? "").trim();
    const modelName = String(entry.model_name ?? "").trim();
    if (!brandName || !modelName) continue;

    const priceEur = Number(entry.price_eur);
    const capacityKwh = Number(entry.capacity_kwh);
    const annualCycles = Number(entry.annual_full_cycles ?? DEFAULT_ANNUAL_FULL_CYCLES);
    const efficiency = Number(
      entry.round_trip_efficiency ?? DEFAULT_ROUND_TRIP_EFFICIENCY
    );

    if (
      !Number.isFinite(priceEur) ||
      priceEur <= 0 ||
      !Number.isFinite(capacityKwh) ||
      capacityKwh <= 0 ||
      !Number.isFinite(annualCycles) ||
      annualCycles <= 0 ||
      !Number.isFinite(efficiency) ||
      efficiency <= 0 ||
      efficiency > 1
    ) {
      continue;
    }

    const metrics = computeObjectiveBalconyPayback({
      price_eur: priceEur,
      capacity_kwh: capacityKwh,
      annual_full_cycles: annualCycles,
      round_trip_efficiency: efficiency,
      household_tariff_eur_per_kwh: tariff,
    });

    const rawGtin = typeof entry.gtin14 === "string" ? entry.gtin14.trim() : null;
    const validGtin = isValidGs1Gtin14(rawGtin) ? rawGtin : null;
    const verifiedDppUrl = resolveVerifiedGs1DppUrl(
      entry.dpp_url ?? entry.dpp_public_url ?? null,
      validGtin
    );

    const isFullyVerified = Boolean(
      entry.vde_4105_2026_03_verified === true &&
        entry.eu_dpp_2027_verified === true &&
        validGtin &&
        verifiedDppUrl
    );

    if (onlyVerified && !isFullyVerified) {
      continue;
    }

    const deterministicId =
      typeof entry.id === "string" && entry.id.trim()
        ? entry.id.trim()
        : `${brandName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${modelName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")}`;

    evaluated.push({
      id: deterministicId,
      brand_name: brandName,
      model_name: modelName,
      domain: normalizeHost(entry.domain),
      chemistry: String(entry.chemistry ?? "LiFePO4 (LFP)").trim() || "LiFePO4 (LFP)",
      price_eur: round2(priceEur),
      capacity_kwh: Number(capacityKwh.toFixed(4)),
      annual_full_cycles: annualCycles,
      round_trip_efficiency: efficiency,
      max_ac_output_w:
        typeof entry.max_ac_output_w === "number" && Number.isFinite(entry.max_ac_output_w)
          ? entry.max_ac_output_w
          : null,
      pv_input_wp:
        typeof entry.pv_input_wp === "number" && Number.isFinite(entry.pv_input_wp)
          ? entry.pv_input_wp
          : null,
      eur_per_kwh: metrics.eur_per_kwh,
      annual_usable_kwh: metrics.annual_usable_kwh,
      annual_savings_eur: metrics.annual_savings_eur,
      payback_years: metrics.payback_years,
      vde_4105_2026_03_verified: Boolean(entry.vde_4105_2026_03_verified),
      eu_dpp_2027_verified: Boolean(entry.eu_dpp_2027_verified),
      gtin14: isFullyVerified ? validGtin : null,
      verified_dpp_url: isFullyVerified ? verifiedDppUrl : null,
      is_vde_and_dpp_verified: isFullyVerified,
    });
  }

  return evaluated.sort((a, b) => {
    if (a.payback_years !== b.payback_years) {
      return a.payback_years - b.payback_years;
    }
    if (a.eur_per_kwh !== b.eur_per_kwh) {
      return a.eur_per_kwh - b.eur_per_kwh;
    }
    const brandCmp = a.brand_name.localeCompare(b.brand_name, "de");
    if (brandCmp !== 0) {
      return brandCmp;
    }
    return a.model_name.localeCompare(b.model_name, "de");
  });
}

/**
 * Pure proof helper confirming verification flags never perturb objective payback ranking.
 */
export function verifyBalconySortNeutrality(
  entries: readonly BalconyStorageEntryInput[],
  householdTariffEurPerKwh = DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH
): { orderPreserved: boolean; withVerificationIds: string[]; strippedVerificationIds: string[] } {
  const withVerificationIds = filterAndSortBalconyStorageEntries(entries, {
    onlyVerified: false,
    household_tariff_eur_per_kwh: householdTariffEurPerKwh,
  }).map((item) => item.id);

  const strippedVerificationIds = filterAndSortBalconyStorageEntries(
    entries.map((item) => ({
      ...item,
      vde_4105_2026_03_verified: false,
      eu_dpp_2027_verified: false,
      gtin14: null,
      dpp_url: null,
      dpp_public_url: null,
    })),
    {
      onlyVerified: false,
      household_tariff_eur_per_kwh: householdTariffEurPerKwh,
    }
  ).map((item) => item.id);

  const orderPreserved =
    withVerificationIds.length === strippedVerificationIds.length &&
    withVerificationIds.every((id, idx) => id === strippedVerificationIds[idx]);

  return {
    orderPreserved,
    withVerificationIds,
    strippedVerificationIds,
  };
}

function formatDeNumber(value: number, decimals = 2): string {
  const fixed = value.toFixed(decimals);
  const [intPart, decPart] = fixed.split(".");
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return decimals > 0 ? `${groupedInt},${decPart}` : groupedInt;
}

export interface VdeAndDppTrustFilterProps {
  entries: readonly BalconyStorageEntryInput[];
  onlyVerified?: boolean;
  defaultOnlyVerified?: boolean;
  onOnlyVerifiedChange?: (nextOnlyVerified: boolean) => void;
  householdTariffEurPerKwh?: number;
  idPrefix?: string;
}

/**
 * WCAG 2.2 AA Compliant German Balcony Storage Payback Calculator & VDE-4105 / EU-DPP 2027 Filter.
 */
export function VdeAndDppTrustFilter({
  entries,
  onlyVerified,
  defaultOnlyVerified = false,
  onOnlyVerifiedChange,
  householdTariffEurPerKwh = DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH,
  idPrefix = "ecoback-vde-dpp",
}: VdeAndDppTrustFilterProps): React.ReactElement {
  const [internalOnlyVerified, setInternalOnlyVerified] = React.useState<boolean>(
    onlyVerified ?? defaultOnlyVerified
  );
  const activeOnlyVerified =
    typeof onlyVerified === "boolean" ? onlyVerified : internalOnlyVerified;

  const tariff =
    Number.isFinite(householdTariffEurPerKwh) && householdTariffEurPerKwh > 0
      ? householdTariffEurPerKwh
      : DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH;

  const visibleEntries = filterAndSortBalconyStorageEntries(entries, {
    onlyVerified: activeOnlyVerified,
    household_tariff_eur_per_kwh: tariff,
  });

  const headingId = `${idPrefix}-heading`;
  const checkboxId = `${idPrefix}-verified-toggle`;
  const onboardingHeadingId = `${idPrefix}-oem-onboarding-heading`;

  const handleToggleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.checked;
    if (typeof onlyVerified !== "boolean") {
      setInternalOnlyVerified(nextValue);
    }
    onOnlyVerifiedChange?.(nextValue);
  };

  return (
    <section
      lang="de"
      aria-labelledby={headingId}
      data-cookie-free="true"
      data-dpp-sort-neutral="true"
      data-only-verified={activeOnlyVerified ? "true" : "false"}
      style={{
        maxWidth: "1120px",
        margin: "0 auto",
        padding: "24px 16px",
        color: "#0F172A",
        backgroundColor: "#FFFFFF",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <header style={{ marginBottom: "18px" }}>
        <h1
          id={headingId}
          style={{
            fontSize: "24px",
            lineHeight: 1.25,
            fontWeight: 700,
            color: "#0F172A",
            margin: "0 0 10px 0",
          }}
        >
          {VDE_DPP_CALCULATOR_HEADING}
        </h1>
        <p style={{ fontSize: "15px", lineHeight: 1.55, color: "#334155", margin: 0 }}>
          Objektive Amortisationsrechnung für KMU-Balkonkraftwerk-Speicher bei{" "}
          <strong>{formatDeNumber(tariff, 2)} €/kWh</strong> deutschem Referenz-Haushaltsstrompreis.{" "}
          <strong>100 % Sortierneutralität:</strong> Die Reihenfolge berechnet sich ausschließlich
          aus Amortisationszeit (Jahre) und <strong>EUR/kWh</strong> — eine Verifizierung kauft
          oder verbessert niemals einen Rangplatz.
        </p>
      </header>

      <div
        role="region"
        aria-label="Konformitätsfilter für VDE-AR-N 4105 und EU-Batteriepass 2027"
        style={{
          marginBottom: "18px",
          padding: "14px 16px",
          borderRadius: "10px",
          border: "1px solid #047857",
          backgroundColor: "#ECFDF5",
          color: "#065F46",
        }}
      >
        <label
          htmlFor={checkboxId}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "10px",
            minHeight: "32px",
            cursor: "pointer",
            fontWeight: 700,
            fontSize: "15px",
            color: "#065F46",
          }}
        >
          <input
            id={checkboxId}
            type="checkbox"
            checked={activeOnlyVerified}
            onChange={handleToggleChange}
            style={{
              width: "20px",
              height: "20px",
              accentColor: "#065F46",
              cursor: "pointer",
            }}
          />
          <span>{VDE_DPP_TRUST_FILTER_LABEL}</span>
        </label>
        <p style={{ margin: "6px 0 0 30px", fontSize: "13px", lineHeight: 1.45, color: "#065F46" }}>
          Schützt vor unzulässigen &gt;800-W- / &gt;960-Wp-„Plug &amp; Play“-Angaben ohne
          VDE-AR-N-4105-Nachweis und zeigt bei aktivem Filter ausschließlich Modelle mit geprüfter
          GS1-GTIN-14 und maschinenlesbarem EU-Batteriepass (VO (EU) 2023/1542 ab 18.02.2027).
        </p>
      </div>

      <div style={{ overflowX: "auto" }}>
        <table
          aria-label="Objektiver Balkonkraftwerk-Speicher Amortisations- und EUR/kWh-Vergleich"
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: "14px",
            lineHeight: 1.45,
          }}
        >
          <caption
            style={{
              textAlign: "left",
              fontWeight: 600,
              padding: "0 0 10px 0",
              color: "#1E293B",
            }}
          >
            Formelbasierte Sortierung nach Amortisationsdauer (Jahre aufsteigend) bei{" "}
            {formatDeNumber(tariff, 2)} €/kWh
          </caption>
          <thead>
            <tr style={{ backgroundColor: "#F8FAFC", borderBottom: "2px solid #CBD5E1" }}>
              <th scope="col" style={{ textAlign: "left", padding: "10px 12px", color: "#0F172A" }}>
                Rang
              </th>
              <th scope="col" style={{ textAlign: "left", padding: "10px 12px", color: "#0F172A" }}>
                Marke &amp; Modell
              </th>
              <th scope="col" style={{ textAlign: "right", padding: "10px 12px", color: "#0F172A" }}>
                Kapazität
              </th>
              <th scope="col" style={{ textAlign: "right", padding: "10px 12px", color: "#0F172A" }}>
                EUR/kWh
              </th>
              <th scope="col" style={{ textAlign: "right", padding: "10px 12px", color: "#0F172A" }}>
                Ersparnis/Jahr
              </th>
              <th scope="col" style={{ textAlign: "right", padding: "10px 12px", color: "#0F172A" }}>
                Amortisation
              </th>
              <th scope="col" style={{ textAlign: "left", padding: "10px 12px", color: "#0F172A" }}>
                VDE-4105 &amp; EU-Batteriepass 2027
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleEntries.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  style={{
                    padding: "16px 12px",
                    color: "#334155",
                    borderBottom: "1px solid #E2E8F0",
                  }}
                >
                  Keine KMU-Speichermodelle erfüllen derzeit die ausgewählten Filterkriterien.
                </td>
              </tr>
            ) : (
              visibleEntries.map((item, idx) => (
                <tr key={item.id} style={{ borderBottom: "1px solid #E2E8F0" }}>
                  <td style={{ padding: "12px", fontWeight: 700, color: "#0F172A" }}>
                    #{idx + 1}
                  </td>
                  <td style={{ padding: "12px", color: "#0F172A" }}>
                    <div style={{ fontWeight: 600 }}>
                      {item.brand_name} {item.model_name}
                    </div>
                    <div style={{ fontSize: "12px", color: "#475569" }}>
                      {item.chemistry} · {formatDeNumber(item.price_eur, 2)} €
                      {item.gtin14 ? (
                        <>
                          {" "}
                          · GS1 GTIN-14: <code>{item.gtin14}</code>
                        </>
                      ) : null}
                    </div>
                  </td>
                  <td
                    style={{
                      padding: "12px",
                      textAlign: "right",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatDeNumber(item.capacity_kwh, 2)} kWh
                  </td>
                  <td
                    style={{
                      padding: "12px",
                      textAlign: "right",
                      fontWeight: 600,
                      color: "#0F172A",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatDeNumber(item.eur_per_kwh, 2)} €/kWh
                  </td>
                  <td
                    style={{
                      padding: "12px",
                      textAlign: "right",
                      color: "#1E293B",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatDeNumber(item.annual_savings_eur, 2)} €/J.
                  </td>
                  <td
                    style={{
                      padding: "12px",
                      textAlign: "right",
                      fontWeight: 700,
                      color: "#0F172A",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatDeNumber(item.payback_years, 2)} Jahre
                  </td>
                  <td style={{ padding: "12px" }}>
                    {item.is_vde_and_dpp_verified && item.verified_dpp_url && item.gtin14 ? (
                      <a
                        href={item.verified_dpp_url}
                        target="_blank"
                        rel="noopener"
                        aria-label={`VDE-4105 und EU-Batteriepass 2027 Datenblatt für ${item.brand_name} ${item.model_name} (GTIN ${item.gtin14}) öffnen`}
                        data-dpp-gtin14={item.gtin14}
                        data-dpp-sort-neutral="true"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "6px",
                          minHeight: "28px",
                          minWidth: "28px",
                          padding: "4px 10px",
                          borderRadius: "9999px",
                          border: "1px solid #047857",
                          backgroundColor: "#ECFDF5",
                          color: "#065F46",
                          fontSize: "13px",
                          fontWeight: 600,
                          textDecoration: "none",
                        }}
                      >
                        <span>VDE-4105 &amp; EU-DPP Verifiziert</span>
                      </a>
                    ) : (
                      <span
                        style={{
                          display: "inline-block",
                          padding: "4px 10px",
                          borderRadius: "9999px",
                          border: "1px solid #94A3B8",
                          backgroundColor: "#F8FAFC",
                          color: "#334155",
                          fontSize: "13px",
                        }}
                      >
                        Ungeprüfte Herstellerangabe
                      </span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <aside
        aria-labelledby={onboardingHeadingId}
        style={{
          marginTop: "20px",
          padding: "16px",
          borderRadius: "10px",
          border: "1px solid #CBD5E1",
          backgroundColor: "#F8FAFC",
        }}
      >
        <h2
          id={onboardingHeadingId}
          style={{
            fontSize: "16px",
            lineHeight: 1.35,
            fontWeight: 700,
            color: "#0F172A",
            margin: "0 0 6px 0",
          }}
        >
          Für KMU-Speicherhersteller &amp; EU-Importeure: Technisches VDE-4105 &amp; EU-Batteriepass Onboarding
        </h2>
        <p style={{ margin: 0, fontSize: "13.5px", lineHeight: 1.5, color: "#334155" }}>
          Hersteller und D2C-Eigenmarken können ihre CE-/VDE-AR-N-4105-Konformitätsdaten und
          GS1-Digital-Link-Batteriepässe (VO (EU) 2023/1542) über den{" "}
          <a
            href={CANONICAL_SITEREADY_EU_BATTERY_URL}
            style={{ color: "#065F46", fontWeight: 700, textDecoration: "underline" }}
          >
            SiteReady AI EU-Batteriepass 2027 Compliance-Compiler
          </a>{" "}
          kompilieren und verifizieren lassen (Sortierneutralität bleibt zu 100 % gewahrt).
        </p>
      </aside>

      <footer
        style={{
          marginTop: "18px",
          paddingTop: "12px",
          borderTop: "1px solid #E2E8F0",
          fontSize: "12px",
          lineHeight: 1.5,
          color: "#475569",
        }}
      >
        <p style={{ margin: 0 }}>
          Technischer Hinweis &amp; Haftungsabgrenzung: Automatisierte BFSG-/WCAG-2.2-AA-DOM-Prüfungen
          decken ca. ~35 % der maschinell prüfbaren Regeln ab und ersetzen keine Rechtsberatung.
          Gesetzlicher Wirtschaftsakteur nach VO (EU) 2023/1542 bleibt der jeweilige Hersteller bzw.
          EU-Importeur; technische Spezifikationen unter{" "}
          <a
            href={CANONICAL_SITEREADY_EU_BATTERY_URL}
            style={{ color: "#065F46", fontWeight: 600 }}
          >
            siteready.agiscorecard.com/eu-battery
          </a>
          .
        </p>
      </footer>
    </section>
  );
}

export default VdeAndDppTrustFilter;
