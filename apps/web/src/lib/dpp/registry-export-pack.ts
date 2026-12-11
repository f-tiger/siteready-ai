import { NextResponse } from "next/server";
import type { DppKvLicenseRecord } from "@/lib/billing/dpp-creem-handler";
import {
  type Gs1IdentifierType,
  buildGs1DigitalLinkPath,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import {
  type DppCloudflareEnv,
  type DppModelRow,
  type DppTenantRow,
  type DppUnitRow,
  resolveDppEnv,
  sha256Hex,
} from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";

/**
 * Round-6 EU Battery Regulation (EU) 2023/1542:
 * - Non-Destructive Frozen Archival Grace Mode (Art. 77 / Annex XIII physical carton QR continuity)
 * - Art. 13(6) QR-Only (<=2kWh) vs Art. 77 Battery Passport (LMT E-bikes, EV, >2kWh storage) classifier
 * - Economic Operator CE/DoC Parameter Accuracy Attestation Gate (`dpp_operator_attestations`)
 * - ISO/IEC 15459 / EU Central DPP Registry Batch Declaration Pack (`.json` + RFC-4180 `.csv`)
 * - Zero-Cookie Storefront Verification SVG Badge
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge Runtime (zero `node:*` or native imports).
 */

export type Gs1PassportGraceMode =
  | "LOCKED_PRE_SHIPMENT"
  | "FROZEN_ARCHIVAL_READONLY"
  | "LAPSED_GRACE_DISABLED"
  | "ACTIVE";

export interface Gs1MaintenanceBanner {
  en: string;
  de: string;
  fr: string;
  nl: string;
}

export interface Gs1PassportGraceInput {
  modelStatus?: string | null;
  tenantTier?: string | null;
  licenseStatus?: string | null;
  subscriptionStatus?: string | null;
  expiresAtIso?: string | null;
  nowIso?: string;
  frozenGraceEnabled?: boolean | number | null;
}

export interface Gs1PassportGraceResolution {
  mode: Gs1PassportGraceMode;
  httpStatus: number;
  isArchivalFrozen: boolean;
  allowSkuEdits: boolean;
  allowRegistryExport: boolean;
  allowEcobackDirectoryBoost: boolean;
  maintenanceBanner: Gs1MaintenanceBanner | null;
}

export type EuBatteryRegulatoryArticle = "ART_13_6_QR_ONLY" | "ART_77_PASSPORT";

export type EuDppIdentifierGranularity = "BATCH_AI_10" | "SERIAL_AI_21";

export type CarbonFootprintDelegatedStatus =
  | "DECLARED"
  | "Pending EU Delegated Format";

export const ZERO_COOKIE_DPP_BADGE_LABEL =
  "EU Battery Art. 13/77 & BFSG Preflight Verified" as const;

export const CE_ATTESTATION_REQUIRED_MESSAGE =
  "Explicit Economic Operator CE/DoC parameter accuracy attestation (confirmed_ce_doc_match = true) is required before unlocking production print status or EU Registry export." as const;

export const FROZEN_ARCHIVAL_MAINTENANCE_BANNER: Readonly<Gs1MaintenanceBanner> = {
  en: "Archival Compliance Snapshot (Read-Only): Active passport maintenance is paused. Printed GS1 compliance data remains publicly accessible.",
  de: "Archiviertes Konformitäts-Datenblatt (Schreibgeschützt): Aktive Wartung pausiert. Gedruckte GS1-Pflichtangaben bleiben dauerhaft abrufbar.",
  fr: "Instantané de conformité archivé (Lecture seule) : Maintenance active en pause. Les données GS1 imprimées restent accessibles.",
  nl: "Gearchiveerde conformiteitsopname (Alleen-lezen): Actief onderhoud gepauzeerd. Gedrukte GS1-gegevens blijven toegankelijk.",
};

const LAPSED_LICENSE_STATUSES = new Set([
  "expired",
  "lapsed",
  "past_due",
  "canceled",
  "cancelled",
  "revoked",
  "disputed",
  "unpaid",
]);

const ISO_TIMESTAMP_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
const SIMPLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/**
 * Convenience wrapper normalizing any valid GTIN-8/12/13/14 into canonical 14-digit GTIN-14.
 */
export function normalizeAndValidateGtin14(rawGtin: unknown): {
  valid: boolean;
  gtin14: string | null;
  error?: string;
} {
  if (typeof rawGtin !== "string" || rawGtin.trim().length === 0) {
    return {
      valid: false,
      gtin14: null,
      error: "GTIN is required and must be a valid GS1 GTIN-8, GTIN-12, GTIN-13, or GTIN-14.",
    };
  }
  const res = validateAndNormalizeGtin(rawGtin);
  return {
    valid: res.valid,
    gtin14: res.gtin14,
    error: res.error,
  };
}

function hasStatusLapsed(rawStatus: string | null | undefined): boolean {
  if (typeof rawStatus !== "string") return false;
  const normalized = rawStatus.trim().toLowerCase();
  if (!normalized) return false;
  return LAPSED_LICENSE_STATUSES.has(normalized);
}

function hasTimestampExpired(
  expiresAtIso: string | null | undefined,
  nowIso?: string
): boolean {
  if (typeof expiresAtIso !== "string") return false;
  const trimmedExp = expiresAtIso.trim();
  if (!trimmedExp || !ISO_TIMESTAMP_PREFIX_RE.test(trimmedExp)) {
    return false;
  }
  const expMs = Date.parse(trimmedExp);
  if (!Number.isFinite(expMs)) {
    return false;
  }
  const referenceIso =
    typeof nowIso === "string" && nowIso.trim().length > 0
      ? nowIso.trim()
      : new Date().toISOString();
  const nowMs = Date.parse(referenceIso);
  if (!Number.isFinite(nowMs)) {
    return false;
  }
  return expMs <= nowMs;
}

/**
 * Resolves the GS1 Digital Link Passport grace/lifecycle state so physical battery cartons
 * printed with GS1 QR codes NEVER 404 when an annual subscription lapses (`FROZEN_ARCHIVAL_READONLY`),
 * while pausing SKU mutations, EU Registry batch exports, and EcoBack directory boosts.
 */
export function resolveGs1PassportGraceState(
  input: Gs1PassportGraceInput
): Gs1PassportGraceResolution {
  if (input.modelStatus === "LOCKED_PRE_SHIPMENT") {
    return {
      mode: "LOCKED_PRE_SHIPMENT",
      httpStatus: 200,
      isArchivalFrozen: false,
      allowSkuEdits: true,
      allowRegistryExport: true,
      allowEcobackDirectoryBoost: false,
      maintenanceBanner: null,
    };
  }

  const isLapsed =
    hasStatusLapsed(input.licenseStatus) ||
    hasStatusLapsed(input.subscriptionStatus) ||
    hasTimestampExpired(input.expiresAtIso, input.nowIso);

  if (isLapsed) {
    const graceEnabled =
      input.frozenGraceEnabled !== false && input.frozenGraceEnabled !== 0;

    if (graceEnabled) {
      return {
        mode: "FROZEN_ARCHIVAL_READONLY",
        httpStatus: 200,
        isArchivalFrozen: true,
        allowSkuEdits: false,
        allowRegistryExport: false,
        allowEcobackDirectoryBoost: false,
        maintenanceBanner: { ...FROZEN_ARCHIVAL_MAINTENANCE_BANNER },
      };
    }

    return {
      mode: "LAPSED_GRACE_DISABLED",
      httpStatus: 410,
      isArchivalFrozen: true,
      allowSkuEdits: false,
      allowRegistryExport: false,
      allowEcobackDirectoryBoost: false,
      maintenanceBanner: { ...FROZEN_ARCHIVAL_MAINTENANCE_BANNER },
    };
  }

  return {
    mode: "ACTIVE",
    httpStatus: 200,
    isArchivalFrozen: false,
    allowSkuEdits: true,
    allowRegistryExport: true,
    allowEcobackDirectoryBoost: true,
    maintenanceBanner: null,
  };
}

export interface ClassifyEuBatteryRegulatoryArticleInput {
  batteryCategory?: string | null;
  regulatoryMode?: string | null;
  ratedCapacityKwh?: number | null;
}

/**
 * Classifies an EU battery SKU under Regulation (EU) 2023/1542:
 * - `ART_77_PASSPORT`: All `LMT_EBIKE` (e-bikes / e-scooters regardless of kWh), `EV_BATTERY`,
 *   `INDUSTRIAL_OVER_2KWH`, any battery with `ratedCapacityKwh > 2`, or `regulatoryMode === "ITEM_DPP"`
 *   when category is not explicitly `PORTABLE_UNDER_2KWH`.
 * - `ART_13_6_QR_ONLY`: `<= 2kWh` portable/industrial batteries (`PORTABLE_UNDER_2KWH` or `BATCH_QR` <= 2kWh).
 */
export function classifyEuBatteryRegulatoryArticle(
  input: ClassifyEuBatteryRegulatoryArticleInput
): EuBatteryRegulatoryArticle {
  const category =
    typeof input.batteryCategory === "string"
      ? input.batteryCategory.trim().toUpperCase()
      : "";
  const mode =
    typeof input.regulatoryMode === "string"
      ? input.regulatoryMode.trim().toUpperCase()
      : "";
  const kwh =
    typeof input.ratedCapacityKwh === "number" && Number.isFinite(input.ratedCapacityKwh)
      ? input.ratedCapacityKwh
      : null;

  if (
    category === "LMT_EBIKE" ||
    category === "EV_BATTERY" ||
    category === "INDUSTRIAL_OVER_2KWH"
  ) {
    return "ART_77_PASSPORT";
  }

  if (kwh !== null && kwh > 2) {
    return "ART_77_PASSPORT";
  }

  if (mode === "ITEM_DPP" && category !== "PORTABLE_UNDER_2KWH") {
    return "ART_77_PASSPORT";
  }

  return "ART_13_6_QR_ONLY";
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeBadgeHref(rawUrl: string): string {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (trimmed.startsWith("/01/")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // fall through to safe default
  }
  return "https://siteready.agiscorecard.com";
}

function normalizeVerifiedDate(rawDate?: string): string {
  if (typeof rawDate === "string" && rawDate.trim().length > 0) {
    const trimmed = rawDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

export interface ZeroCookieDppStorefrontBadgeParams {
  gtin14: string;
  regulatoryArticle: EuBatteryRegulatoryArticle;
  passportUrl: string;
  verifiedDate?: string;
}

export interface ZeroCookieDppStorefrontBadge {
  label: typeof ZERO_COOKIE_DPP_BADGE_LABEL;
  svg: string;
  embedHtml: string;
}

/**
 * Generates a 100% inline `<svg>` storefront trust & compliance badge with zero external
 * scripts, zero cookies, and zero external font dependencies (GDPR Art. 5(1)(c) compliant).
 */
export function buildZeroCookieDppStorefrontBadge(
  params: ZeroCookieDppStorefrontBadgeParams
): ZeroCookieDppStorefrontBadge {
  const gtinCheck = normalizeAndValidateGtin14(params.gtin14);
  const safeGtin = escapeXml(gtinCheck.gtin14 ?? params.gtin14.trim());
  const articlePill =
    params.regulatoryArticle === "ART_77_PASSPORT"
      ? "Art. 77 DPP"
      : "Art. 13(6) QR";
  const dateLabel = escapeXml(normalizeVerifiedDate(params.verifiedDate));
  const safeMainLabel = escapeXml(ZERO_COOKIE_DPP_BADGE_LABEL);
  const safeArticlePill = escapeXml(articlePill);
  const safeUrl = escapeXml(sanitizeBadgeHref(params.passportUrl));
  const ariaText = escapeXml(
    `${ZERO_COOKIE_DPP_BADGE_LABEL} — GTIN ${gtinCheck.gtin14 ?? params.gtin14} (${articlePill}, ${dateLabel})`
  );

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="44" viewBox="0 0 440 44" role="img" aria-label="${ariaText}">`,
    `<title>${ariaText}</title>`,
    `<rect x="0.5" y="0.5" width="439" height="43" rx="6" fill="#0f172a" stroke="#1e293b"/>`,
    `<rect x="312" y="1" width="127" height="42" rx="5" fill="#065f46"/>`,
    `<circle cx="18" cy="22" r="6" fill="#10b981"/>`,
    `<path d="M15.2 22.1l1.9 1.9 3.8-4" fill="none" stroke="#062e22" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<text x="32" y="18" fill="#f8fafc" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="700">${safeMainLabel}</text>`,
    `<text x="32" y="33" fill="#cbd5e1" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="10">GS1 GTIN-14: ${safeGtin}</text>`,
    `<text x="375.5" y="19" text-anchor="middle" fill="#ecfdf5" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="700">${safeArticlePill}</text>`,
    `<text x="375.5" y="33" text-anchor="middle" fill="#a7f3d0" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="9.5">${dateLabel}</text>`,
    `</svg>`,
  ].join("");

  const embedHtml = `<a href="${safeUrl}" rel="noopener" aria-label="${ariaText}" style="display:inline-block;text-decoration:none;line-height:0">${svg}</a>`;

  return {
    label: ZERO_COOKIE_DPP_BADGE_LABEL,
    svg,
    embedHtml,
  };
}

export interface EuDppRegistryExportInput {
  gtin14: string;
  baseOrigin?: string | null;
  regulatoryMode?: string | null;
  batteryCategory?: string | null;
  identifierType?: Gs1IdentifierType | null;
  identifierValue?: string | null;
  euEconomicOperator: string;
  manufacturerName: string;
  chemistry?: string | null;
  ratedCapacityKwh?: number | null;
  nominalVoltageV?: number | null;
  carbonFootprintKgCo2ePerKwh?: number | null;
  attestationId: string;
  attestedAt: string;
}

export interface EuDppRegistryDeclarationRecord {
  iso_15459_issuing_agency: "GS1";
  unique_product_identifier_gtin14: string;
  gs1_digital_link_uri: string;
  regulatory_article: EuBatteryRegulatoryArticle;
  identifier_granularity: EuDppIdentifierGranularity;
  eu_economic_operator: string;
  manufacturer_name: string;
  battery_category: string;
  chemistry: string | null;
  rated_capacity_kwh: number | null;
  nominal_voltage_v: number | null;
  carbon_footprint_kg_co2e_per_kwh: number | null;
  carbon_footprint_delegated_status: CarbonFootprintDelegatedStatus;
  ce_doc_confirmed: true;
  attestation_id: string;
  attested_at: string;
}

export interface EuDppRegistryExportPack {
  schema_version: "eu-2023-1542-registry-export-v1";
  filename_json: string;
  filename_csv: string;
  record: EuDppRegistryDeclarationRecord;
  records: EuDppRegistryDeclarationRecord[];
  json: string;
  csv: string;
  storefront_badge: ZeroCookieDppStorefrontBadge;
}

const REGISTRY_CSV_COLUMNS: ReadonlyArray<keyof EuDppRegistryDeclarationRecord> = [
  "iso_15459_issuing_agency",
  "unique_product_identifier_gtin14",
  "gs1_digital_link_uri",
  "regulatory_article",
  "identifier_granularity",
  "eu_economic_operator",
  "manufacturer_name",
  "battery_category",
  "chemistry",
  "rated_capacity_kwh",
  "nominal_voltage_v",
  "carbon_footprint_kg_co2e_per_kwh",
  "carbon_footprint_delegated_status",
  "ce_doc_confirmed",
  "attestation_id",
  "attested_at",
];

function escapeRfc4180CsvCell(val: unknown): string {
  if (val === null || val === undefined) {
    return "";
  }
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "";
  }
  if (typeof val === "boolean") {
    return val ? "true" : "false";
  }
  let str = String(val);
  // Mitigate spreadsheet formula injection on untrusted text cells while preserving valid text
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function normalizeOrigin(rawOrigin?: string | null): string {
  const candidate =
    typeof rawOrigin === "string" && rawOrigin.trim().length > 0
      ? rawOrigin.trim()
      : "https://siteready.agiscorecard.com";
  const parsed = new URL(candidate);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("GS1 Digital Link baseOrigin must use https:// or http://.");
  }
  return `${parsed.protocol}//${parsed.host}`;
}

/**
 * Builds the downloadable ISO/IEC 15459 / EU Central DPP Registry declaration pack
 * (`.json` + RFC-4180 `.csv` + zero-cookie storefront `<svg>` badge).
 * Never fabricates missing lab metrics: `null` carbon footprint values remain `null`
 * with `carbon_footprint_delegated_status = "Pending EU Delegated Format"`.
 */
export function buildEuDppRegistryExportPack(
  input: EuDppRegistryExportInput
): EuDppRegistryExportPack {
  const gtinCheck = validateAndNormalizeGtin(input.gtin14);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    throw new Error(gtinCheck.error ?? "Invalid GTIN-14 for EU DPP Registry export.");
  }
  const gtin14 = gtinCheck.gtin14;

  const ratedCapacityKwh =
    typeof input.ratedCapacityKwh === "number" &&
    Number.isFinite(input.ratedCapacityKwh) &&
    input.ratedCapacityKwh > 0
      ? input.ratedCapacityKwh
      : null;

  const nominalVoltageV =
    typeof input.nominalVoltageV === "number" &&
    Number.isFinite(input.nominalVoltageV) &&
    input.nominalVoltageV > 0
      ? input.nominalVoltageV
      : null;

  const carbonFootprint =
    typeof input.carbonFootprintKgCo2ePerKwh === "number" &&
    Number.isFinite(input.carbonFootprintKgCo2ePerKwh) &&
    input.carbonFootprintKgCo2ePerKwh >= 0
      ? input.carbonFootprintKgCo2ePerKwh
      : null;

  const carbonDelegatedStatus: CarbonFootprintDelegatedStatus =
    carbonFootprint !== null ? "DECLARED" : "Pending EU Delegated Format";

  const regulatoryArticle = classifyEuBatteryRegulatoryArticle({
    batteryCategory: input.batteryCategory,
    regulatoryMode: input.regulatoryMode,
    ratedCapacityKwh,
  });

  const resolvedIdentifierType: Gs1IdentifierType =
    input.identifierType === "SERIAL" || input.identifierType === "BATCH"
      ? input.identifierType
      : regulatoryArticle === "ART_77_PASSPORT"
        ? "SERIAL"
        : "BATCH";

  const identifierGranularity: EuDppIdentifierGranularity =
    resolvedIdentifierType === "SERIAL" ? "SERIAL_AI_21" : "BATCH_AI_10";

  const defaultIdentifierVal =
    resolvedIdentifierType === "SERIAL"
      ? `SN-${gtin14.slice(-6)}`
      : `BATCH-${gtin14.slice(-6)}`;

  const rawIdVal =
    typeof input.identifierValue === "string" && input.identifierValue.trim().length > 0
      ? input.identifierValue.trim()
      : defaultIdentifierVal;

  const validIdCheck = validateGs1Identifier(rawIdVal, { alreadyDecoded: true });
  const safeIdVal =
    validIdCheck.valid && validIdCheck.decoded
      ? validIdCheck.decoded
      : defaultIdentifierVal;

  const cleanOrigin = normalizeOrigin(input.baseOrigin);
  const gs1Path = buildGs1DigitalLinkPath({
    gtin: gtin14,
    identifierType: resolvedIdentifierType,
    identifierValue: safeIdVal,
  });
  const gs1DigitalLinkUri = `${cleanOrigin}${gs1Path}`;

  const batteryCategory =
    typeof input.batteryCategory === "string" && input.batteryCategory.trim().length > 0
      ? input.batteryCategory.trim()
      : regulatoryArticle === "ART_77_PASSPORT"
        ? "INDUSTRIAL_OVER_2KWH"
        : "PORTABLE_UNDER_2KWH";

  const chemistry =
    typeof input.chemistry === "string" && input.chemistry.trim().length > 0
      ? input.chemistry.trim()
      : null;

  const record: EuDppRegistryDeclarationRecord = {
    iso_15459_issuing_agency: "GS1",
    unique_product_identifier_gtin14: gtin14,
    gs1_digital_link_uri: gs1DigitalLinkUri,
    regulatory_article: regulatoryArticle,
    identifier_granularity: identifierGranularity,
    eu_economic_operator: input.euEconomicOperator.trim(),
    manufacturer_name: input.manufacturerName.trim(),
    battery_category: batteryCategory,
    chemistry,
    rated_capacity_kwh: ratedCapacityKwh,
    nominal_voltage_v: nominalVoltageV,
    carbon_footprint_kg_co2e_per_kwh: carbonFootprint,
    carbon_footprint_delegated_status: carbonDelegatedStatus,
    ce_doc_confirmed: true,
    attestation_id: input.attestationId,
    attested_at: input.attestedAt,
  };

  const records = [record];

  const headerLine = REGISTRY_CSV_COLUMNS.join(",");
  const rowLines = records.map((rec) =>
    REGISTRY_CSV_COLUMNS.map((col) => escapeRfc4180CsvCell(rec[col])).join(",")
  );
  const csv = `${[headerLine, ...rowLines].join("\r\n")}\r\n`;

  const storefrontBadge = buildZeroCookieDppStorefrontBadge({
    gtin14,
    regulatoryArticle,
    passportUrl: gs1DigitalLinkUri,
    verifiedDate: input.attestedAt,
  });

  const jsonPayload = {
    schema_version: "eu-2023-1542-registry-export-v1" as const,
    ...record,
    declarations: records,
    storefront_badge: {
      label: storefrontBadge.label,
      passport_url: gs1DigitalLinkUri,
    },
  };

  return {
    schema_version: "eu-2023-1542-registry-export-v1",
    filename_json: `eu-dpp-registry-${gtin14}.json`,
    filename_csv: `eu-dpp-registry-${gtin14}.csv`,
    record,
    records,
    json: JSON.stringify(jsonPayload, null, 2),
    csv,
    storefront_badge: storefrontBadge,
  };
}

export interface DppOperatorAttestationRow {
  attestation_id: string;
  tenant_id: string;
  gtin: string;
  attested_email_hash: string;
  confirmed_ce_doc_match: number;
  frozen_grace_enabled: number;
  created_at: string;
}

interface ExtendedKvLicenseShape extends Partial<DppKvLicenseRecord> {
  tenantId?: string;
  active?: boolean;
  revoked?: boolean;
  subscription_status?: string | null;
  subscriptionStatus?: string | null;
  expires_at?: string | null;
  expiresAt?: string | null;
}

const PRIVATE_NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "private, no-store",
};

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function extractSlotString(slotOrVal: unknown): string | null {
  if (typeof slotOrVal === "string") {
    const t = slotOrVal.trim();
    return t.length > 0 ? t : null;
  }
  if (isPlainObject(slotOrVal) && typeof slotOrVal.value === "string") {
    const t = slotOrVal.value.trim();
    return t.length > 0 ? t : null;
  }
  return null;
}

function extractSlotNumber(slotOrVal: unknown): number | null {
  if (typeof slotOrVal === "number" && Number.isFinite(slotOrVal)) {
    return slotOrVal;
  }
  if (
    isPlainObject(slotOrVal) &&
    typeof slotOrVal.value === "number" &&
    Number.isFinite(slotOrVal.value)
  ) {
    return slotOrVal.value;
  }
  return null;
}

function extractLicenseKeyFromHeadersOrBody(
  req: Request,
  body?: Record<string, unknown>
): string | null {
  const headerKey = req.headers.get("x-license-key")?.trim();
  if (headerKey) return headerKey;

  const authHeader = req.headers.get("authorization")?.trim();
  if (authHeader && /^bearer\s+/i.test(authHeader)) {
    const bearerToken = authHeader.replace(/^bearer\s+/i, "").trim();
    if (bearerToken.length > 0) return bearerToken;
  }

  if (body) {
    const bodySnake =
      typeof body.license_key === "string" ? body.license_key.trim() : "";
    if (bodySnake) return bodySnake;

    const bodyCamel =
      typeof body.licenseKey === "string" ? body.licenseKey.trim() : "";
    if (bodyCamel) return bodyCamel;
  }

  return null;
}

function checkCandidateNegativeIcp(rawCandidate: string | null | undefined): {
  blocked: boolean;
  reason: string | null;
} {
  if (typeof rawCandidate !== "string") {
    return { blocked: false, reason: null };
  }
  const trimmed = rawCandidate.trim();
  if (!trimmed) {
    return { blocked: false, reason: null };
  }

  const direct = checkGtmNegativeIcp(trimmed);
  if (direct.outOfScope) {
    return { blocked: true, reason: direct.reason };
  }

  // Also test hyphenated token form so free-text brand/operator names like "BYD Europe" or "Anker GmbH" match brand subtokens
  const hyphenated = trimmed
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[^a-z0-9.\u4e00-\u9fff-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (hyphenated && hyphenated !== trimmed.toLowerCase()) {
    const tokenCheck = checkGtmNegativeIcp(hyphenated);
    if (tokenCheck.outOfScope) {
      return { blocked: true, reason: tokenCheck.reason };
    }
  }

  return { blocked: false, reason: null };
}

function parseKvLicensePayload(rawKv: string | null): ExtendedKvLicenseShape | null {
  if (typeof rawKv !== "string") return null;
  const trimmed = rawKv.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (isPlainObject(parsed)) {
        return parsed as ExtendedKvLicenseShape;
      }
    } catch {
      return null;
    }
  }
  const lower = trimmed.toLowerCase();
  if (LAPSED_LICENSE_STATUSES.has(lower) || lower === "inactive") {
    return { status: lower as DppKvLicenseRecord["status"] };
  }
  if (
    trimmed === "LOCK_79" ||
    trimmed === "SINGLE_499" ||
    trimmed === "PRO_1499"
  ) {
    return { tier: trimmed, status: "active" };
  }
  return { status: "active" };
}

async function authenticateAttestTenant(
  req: Request,
  env: DppCloudflareEnv,
  body?: Record<string, unknown>
): Promise<
  | {
      ok: true;
      tenant: DppTenantRow;
      kvRecord: ExtendedKvLicenseShape | null;
      grace: Gs1PassportGraceResolution;
    }
  | {
      ok: false;
      response: Response;
    }
> {
  const rawLicenseKey = extractLicenseKeyFromHeadersOrBody(req, body);
  if (!rawLicenseKey) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: "UNAUTHORIZED",
          message:
            "Missing EU DPP License Key. Provide x-license-key, Authorization: Bearer <licenseKey>, or license_key.",
        },
        { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
      ),
    };
  }

  const licenseKeyHash = await sha256Hex(rawLicenseKey);

  const [dbTenant, kvByPrefixedHash, kvByRawHash] = await Promise.all([
    env.DB_EU.prepare("SELECT * FROM dpp_tenants WHERE license_key_hash = ?")
      .bind(licenseKeyHash)
      .first<DppTenantRow>(),
    env.KV_LICENSES.get(`license:${licenseKeyHash}`),
    env.KV_LICENSES.get(licenseKeyHash),
  ]);

  const kvRaw = kvByPrefixedHash ?? kvByRawHash;
  const kvRecord = parseKvLicensePayload(kvRaw);

  let tenant: DppTenantRow | null = dbTenant;
  if (!tenant && kvRecord) {
    const candidateTenantId =
      typeof kvRecord.tenant_id === "string" && kvRecord.tenant_id.trim()
        ? kvRecord.tenant_id.trim()
        : typeof kvRecord.tenantId === "string" && kvRecord.tenantId.trim()
          ? kvRecord.tenantId.trim()
          : null;

    if (candidateTenantId) {
      tenant = await env.DB_EU.prepare(
        "SELECT * FROM dpp_tenants WHERE tenant_id = ?"
      )
        .bind(candidateTenantId)
        .first<DppTenantRow>();
    }

    if (!tenant && candidateTenantId) {
      const normalizedTier =
        kvRecord.tier === "LOCK_79" ||
        kvRecord.tier === "SINGLE_499" ||
        kvRecord.tier === "PRO_1499"
          ? kvRecord.tier
          : "SINGLE_499";
      tenant = {
        tenant_id: candidateTenantId,
        license_key_hash: licenseKeyHash,
        tier: normalizedTier,
        custom_hostname:
          typeof kvRecord.custom_hostname === "string"
            ? kvRecord.custom_hostname
            : null,
        eu_operator_name:
          typeof kvRecord.eu_operator_name === "string" &&
          kvRecord.eu_operator_name.trim()
            ? kvRecord.eu_operator_name.trim()
            : "Verified EU Economic Operator",
        eu_operator_impressum_url:
          typeof kvRecord.eu_operator_impressum_url === "string" &&
          kvRecord.eu_operator_impressum_url.trim()
            ? kvRecord.eu_operator_impressum_url.trim()
            : "https://example.de/impressum",
        upgrade_credit_used: kvRecord.upgrade_credit_used ? 1 : 0,
        created_at: new Date().toISOString(),
      };
    }
  }

  if (!tenant) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: "UNAUTHORIZED",
          message: "Invalid or unrecognized EU DPP License Key.",
        },
        { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
      ),
    };
  }

  // Enforce Negative ICP denylist on tenant hostname, operator name, and impressum URL
  const tenantIcpCandidates = [
    tenant.custom_hostname,
    tenant.eu_operator_name,
    tenant.eu_operator_impressum_url,
    kvRecord?.custom_hostname ?? null,
    kvRecord?.eu_operator_name ?? null,
  ];
  for (const candidate of tenantIcpCandidates) {
    const icp = checkCandidateNegativeIcp(candidate);
    if (icp.blocked) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            ok: false,
            error: "NEGATIVE_ICP_EXCLUDED",
            message:
              icp.reason ??
              "Tier-1 enterprise domain or brand is excluded under SiteReady AI Negative ICP governance.",
          },
          { status: 403, headers: PRIVATE_NO_STORE_HEADERS }
        ),
      };
    }
  }

  const derivedLicenseStatus =
    kvRecord?.revoked === true
      ? "revoked"
      : kvRecord?.active === false
        ? "expired"
        : typeof kvRecord?.status === "string"
          ? kvRecord.status
          : null;

  const subscriptionStatus =
    typeof kvRecord?.subscription_status === "string"
      ? kvRecord.subscription_status
      : typeof kvRecord?.subscriptionStatus === "string"
        ? kvRecord.subscriptionStatus
        : null;

  const expiresAtIso =
    typeof kvRecord?.expires_at === "string"
      ? kvRecord.expires_at
      : typeof kvRecord?.expiresAt === "string"
        ? kvRecord.expiresAt
        : null;

  const grace = resolveGs1PassportGraceState({
    tenantTier: tenant.tier,
    licenseStatus: derivedLicenseStatus,
    subscriptionStatus,
    expiresAtIso,
  });

  if (grace.isArchivalFrozen || !grace.allowSkuEdits) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: "TENANT_FROZEN_ARCHIVAL_READONLY",
          grace_mode: "FROZEN_ARCHIVAL_READONLY",
          maintenance_banner: grace.maintenanceBanner,
        },
        { status: 403, headers: PRIVATE_NO_STORE_HEADERS }
      ),
    };
  }

  return {
    ok: true,
    tenant,
    kvRecord,
    grace,
  };
}

interface ParsedModelExportMetadata {
  brandName: string;
  euOperatorName: string;
  manufacturerName: string;
  batteryCategory: string | null;
  chemistry: string | null;
  ratedCapacityKwh: number | null;
  nominalVoltageV: number | null;
  carbonFootprintKgCo2ePerKwh: number | null;
}

function parseModelPublicMetadata(
  model: DppModelRow,
  tenant: DppTenantRow
): ParsedModelExportMetadata {
  let parsedRoot: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(model.public_json || "{}");
    if (isPlainObject(raw)) {
      parsedRoot = raw;
    }
  } catch {
    parsedRoot = {};
  }

  const publicFields = isPlainObject(parsedRoot.public_fields)
    ? parsedRoot.public_fields
    : parsedRoot;

  const brandName =
    (typeof parsedRoot.brand_name === "string" && parsedRoot.brand_name.trim()) ||
    tenant.eu_operator_name;

  const euOperatorName =
    (typeof parsedRoot.eu_operator_name === "string" &&
      parsedRoot.eu_operator_name.trim()) ||
    tenant.eu_operator_name;

  const manufacturerName =
    extractSlotString(publicFields.manufacturer_identification) ??
    (typeof parsedRoot.manufacturer_name === "string" &&
    parsedRoot.manufacturer_name.trim()
      ? parsedRoot.manufacturer_name.trim()
      : brandName);

  const batteryCategory =
    typeof parsedRoot.battery_category === "string" &&
    parsedRoot.battery_category.trim()
      ? parsedRoot.battery_category.trim()
      : null;

  const chemistry =
    extractSlotString(publicFields.chemistry) ??
    extractSlotString(parsedRoot.chemistry);

  const ratedCapacityKwh =
    extractSlotNumber(publicFields.energy_capacity_kwh) ??
    extractSlotNumber(publicFields.rated_capacity_kwh) ??
    extractSlotNumber(parsedRoot.energy_capacity_kwh) ??
    extractSlotNumber(parsedRoot.rated_capacity_kwh);

  const nominalVoltageV =
    extractSlotNumber(publicFields.nominal_voltage_v) ??
    extractSlotNumber(parsedRoot.nominal_voltage_v);

  const carbonFootprintKgCo2ePerKwh =
    extractSlotNumber(publicFields.carbon_footprint_kg_co2e_per_kwh) ??
    extractSlotNumber(parsedRoot.carbon_footprint_kg_co2e_per_kwh);

  return {
    brandName,
    euOperatorName,
    manufacturerName,
    batteryCategory,
    chemistry,
    ratedCapacityKwh,
    nominalVoltageV,
    carbonFootprintKgCo2ePerKwh,
  };
}

function checkModelNegativeIcp(meta: ParsedModelExportMetadata): {
  blocked: boolean;
  reason: string | null;
} {
  for (const candidate of [
    meta.brandName,
    meta.euOperatorName,
    meta.manufacturerName,
  ]) {
    const check = checkCandidateNegativeIcp(candidate);
    if (check.blocked) return check;
  }
  return { blocked: false, reason: null };
}

function wantsCsvResponse(req: Request, explicitFormat?: unknown): boolean {
  if (typeof explicitFormat === "string") {
    const fmt = explicitFormat.trim().toLowerCase();
    if (fmt === "csv") return true;
    if (fmt === "json") return false;
  }
  const urlFmt = new URL(req.url).searchParams.get("format")?.trim().toLowerCase();
  if (urlFmt === "csv") return true;
  if (urlFmt === "json") return false;

  const accept = (req.headers.get("accept") ?? "").toLowerCase();
  return accept.includes("text/csv") && !accept.includes("application/json");
}

function buildAttestAndExportResponse(params: {
  wantsCsv: boolean;
  gtin14: string;
  attestation: DppOperatorAttestationRow;
  exportPack: EuDppRegistryExportPack;
}): Response {
  if (params.wantsCsv) {
    return new Response(params.exportPack.csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="eu-dpp-registry-${params.gtin14}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  return NextResponse.json(
    {
      ok: true,
      attestation: {
        attestation_id: params.attestation.attestation_id,
        tenant_id: params.attestation.tenant_id,
        gtin: params.attestation.gtin,
        gtin14: params.gtin14,
        attested_email_hash: params.attestation.attested_email_hash,
        confirmed_ce_doc_match: params.attestation.confirmed_ce_doc_match === 1,
        frozen_grace_enabled: params.attestation.frozen_grace_enabled === 1,
        created_at: params.attestation.created_at,
      },
      export_pack: params.exportPack,
    },
    { status: 200, headers: PRIVATE_NO_STORE_HEADERS }
  );
}

function normalizeOperatorEmail(rawEmail: unknown): string | null {
  if (typeof rawEmail !== "string") return null;
  const trimmed = rawEmail.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || /[\r\n\0]/.test(trimmed)) {
    return null;
  }
  if (!SIMPLE_EMAIL_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Handles `POST /api/dpp/attest-and-export`:
 * Verifies active non-frozen license & Negative ICP compliance, enforces mandatory Economic Operator
 * CE/DoC accuracy sign-off (`confirmed_ce_doc_match = true`), persists SHA-256 hashed operator email
 * into `dpp_operator_attestations`, and returns the ISO/IEC 15459 EU DPP Registry pack (`.json` or `.csv`).
 */
export async function handleDppAttestAndExportPost(req: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!isPlainObject(parsed)) {
      return NextResponse.json(
        { ok: false, error: "INVALID_JSON_BODY", message: "Expected a JSON object body." },
        { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
      );
    }
    body = parsed;
  } catch {
    return NextResponse.json(
      { ok: false, error: "INVALID_JSON_BODY", message: "Malformed JSON request body." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const env = await resolveDppEnv();
  const auth = await authenticateAttestTenant(req, env, body);
  if (!auth.ok) {
    return auth.response;
  }

  const gtinCheck = normalizeAndValidateGtin14(body.gtin);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    return NextResponse.json(
      {
        ok: false,
        error: "INVALID_GTIN",
        message: gtinCheck.error ?? "Invalid GS1 GTIN check digit.",
      },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const gtin14 = gtinCheck.gtin14;

  const rawCeConfirmed =
    body.confirmed_ce_doc_match ?? body.confirmedCeDocMatch;
  const isCeConfirmed = rawCeConfirmed === true || rawCeConfirmed === 1;
  if (!isCeConfirmed) {
    return NextResponse.json(
      {
        ok: false,
        error: "CE_ATTESTATION_REQUIRED",
        message: CE_ATTESTATION_REQUIRED_MESSAGE,
      },
      { status: 403, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const normalizedEmail = normalizeOperatorEmail(
    body.operator_email ?? body.operatorEmail
  );
  if (!normalizedEmail) {
    return NextResponse.json(
      {
        ok: false,
        error: "INVALID_OPERATOR_EMAIL",
        message:
          "A valid Economic Operator email address (operator_email) is required for CE/DoC attestation.",
      },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const emailDomain = normalizedEmail.split("@")[1] ?? "";
  const emailIcp = checkCandidateNegativeIcp(emailDomain);
  if (emailIcp.blocked) {
    return NextResponse.json(
      {
        ok: false,
        error: "NEGATIVE_ICP_EXCLUDED",
        message:
          emailIcp.reason ??
          "Enterprise email domain is excluded under SiteReady AI Negative ICP governance.",
      },
      { status: 403, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const modelRow = await env.DB_EU.prepare(
    "SELECT * FROM dpp_models WHERE tenant_id = ? AND gtin14 = ?"
  )
    .bind(auth.tenant.tenant_id, gtin14)
    .first<DppModelRow>();

  if (!modelRow) {
    return NextResponse.json(
      {
        ok: false,
        error: "MODEL_NOT_FOUND",
        message: "No EU Battery Passport model found for this tenant and GTIN-14.",
      },
      { status: 404, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const modelMeta = parseModelPublicMetadata(modelRow, auth.tenant);
  const modelIcp = checkModelNegativeIcp(modelMeta);
  if (modelIcp.blocked) {
    return NextResponse.json(
      {
        ok: false,
        error: "NEGATIVE_ICP_EXCLUDED",
        message:
          modelIcp.reason ??
          "Enterprise brand is excluded under SiteReady AI Negative ICP governance.",
      },
      { status: 403, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const rawFrozenGrace =
    body.frozen_grace_enabled ?? body.frozenGraceEnabled;
  const frozenGraceFlag =
    rawFrozenGrace === false || rawFrozenGrace === 0 ? 0 : 1;

  const attestedEmailHash = await sha256Hex(normalizedEmail);
  const candidateAttestationId = `att_${crypto.randomUUID()}`;
  const attestedAt = new Date().toISOString();

  await env.DB_EU.prepare(
    `INSERT INTO dpp_operator_attestations (
      attestation_id,
      tenant_id,
      gtin,
      attested_email_hash,
      confirmed_ce_doc_match,
      frozen_grace_enabled,
      created_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(tenant_id, gtin) DO UPDATE SET
      attested_email_hash = excluded.attested_email_hash,
      confirmed_ce_doc_match = 1,
      frozen_grace_enabled = excluded.frozen_grace_enabled,
      created_at = excluded.created_at`
  )
    .bind(
      candidateAttestationId,
      auth.tenant.tenant_id,
      gtin14,
      attestedEmailHash,
      frozenGraceFlag,
      attestedAt
    )
    .run();

  const persistedAttestation =
    (await env.DB_EU.prepare(
      "SELECT * FROM dpp_operator_attestations WHERE tenant_id = ? AND gtin = ?"
    )
      .bind(auth.tenant.tenant_id, gtin14)
      .first<DppOperatorAttestationRow>()) ?? {
      attestation_id: candidateAttestationId,
      tenant_id: auth.tenant.tenant_id,
      gtin: gtin14,
      attested_email_hash: attestedEmailHash,
      confirmed_ce_doc_match: 1,
      frozen_grace_enabled: frozenGraceFlag,
      created_at: attestedAt,
    };

  const firstUnit = await env.DB_EU.prepare(
    "SELECT * FROM dpp_units WHERE model_id = ? ORDER BY updated_at ASC LIMIT 1"
  )
    .bind(modelRow.model_id)
    .first<DppUnitRow>();

  const baseOrigin = auth.tenant.custom_hostname
    ? `https://${auth.tenant.custom_hostname}`
    : env.APP_URL ?? new URL(req.url).origin;

  const exportPack = buildEuDppRegistryExportPack({
    gtin14,
    baseOrigin,
    regulatoryMode: modelRow.regulatory_mode,
    batteryCategory: modelMeta.batteryCategory,
    identifierType: firstUnit?.identifier_type ?? null,
    identifierValue: firstUnit?.identifier_value ?? null,
    euEconomicOperator: modelMeta.euOperatorName,
    manufacturerName: modelMeta.manufacturerName,
    chemistry: modelMeta.chemistry,
    ratedCapacityKwh: modelMeta.ratedCapacityKwh,
    nominalVoltageV: modelMeta.nominalVoltageV,
    carbonFootprintKgCo2ePerKwh: modelMeta.carbonFootprintKgCo2ePerKwh,
    attestationId: persistedAttestation.attestation_id,
    attestedAt: persistedAttestation.created_at,
  });

  return buildAttestAndExportResponse({
    wantsCsv: wantsCsvResponse(req, body.format),
    gtin14,
    attestation: persistedAttestation,
    exportPack,
  });
}

/**
 * Handles `GET /api/dpp/attest-and-export?gtin=...&format=csv|json`:
 * Requires active non-frozen license AND an existing `confirmed_ce_doc_match = 1` record in
 * `dpp_operator_attestations` (returns `403 CE_ATTESTATION_REQUIRED` if unattested).
 */
export async function handleDppAttestAndExportGet(req: Request): Promise<Response> {
  const env = await resolveDppEnv();
  const auth = await authenticateAttestTenant(req, env);
  if (!auth.ok) {
    return auth.response;
  }

  const { searchParams } = new URL(req.url);
  const gtinCheck = normalizeAndValidateGtin14(searchParams.get("gtin"));
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    return NextResponse.json(
      {
        ok: false,
        error: "INVALID_GTIN",
        message: gtinCheck.error ?? "Valid ?gtin= parameter is required.",
      },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const gtin14 = gtinCheck.gtin14;

  const modelRow = await env.DB_EU.prepare(
    "SELECT * FROM dpp_models WHERE tenant_id = ? AND gtin14 = ?"
  )
    .bind(auth.tenant.tenant_id, gtin14)
    .first<DppModelRow>();

  if (!modelRow) {
    return NextResponse.json(
      {
        ok: false,
        error: "MODEL_NOT_FOUND",
        message: "No EU Battery Passport model found for this tenant and GTIN-14.",
      },
      { status: 404, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const modelMeta = parseModelPublicMetadata(modelRow, auth.tenant);
  const modelIcp = checkModelNegativeIcp(modelMeta);
  if (modelIcp.blocked) {
    return NextResponse.json(
      {
        ok: false,
        error: "NEGATIVE_ICP_EXCLUDED",
        message:
          modelIcp.reason ??
          "Enterprise brand is excluded under SiteReady AI Negative ICP governance.",
      },
      { status: 403, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const attestation = await env.DB_EU.prepare(
    "SELECT * FROM dpp_operator_attestations WHERE tenant_id = ? AND gtin = ? AND confirmed_ce_doc_match = 1"
  )
    .bind(auth.tenant.tenant_id, gtin14)
    .first<DppOperatorAttestationRow>();

  if (!attestation) {
    return NextResponse.json(
      {
        ok: false,
        error: "CE_ATTESTATION_REQUIRED",
        message: CE_ATTESTATION_REQUIRED_MESSAGE,
      },
      { status: 403, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }

  const firstUnit = await env.DB_EU.prepare(
    "SELECT * FROM dpp_units WHERE model_id = ? ORDER BY updated_at ASC LIMIT 1"
  )
    .bind(modelRow.model_id)
    .first<DppUnitRow>();

  const baseOrigin = auth.tenant.custom_hostname
    ? `https://${auth.tenant.custom_hostname}`
    : env.APP_URL ?? new URL(req.url).origin;

  const exportPack = buildEuDppRegistryExportPack({
    gtin14,
    baseOrigin,
    regulatoryMode: modelRow.regulatory_mode,
    batteryCategory: modelMeta.batteryCategory,
    identifierType: firstUnit?.identifier_type ?? null,
    identifierValue: firstUnit?.identifier_value ?? null,
    euEconomicOperator: modelMeta.euOperatorName,
    manufacturerName: modelMeta.manufacturerName,
    chemistry: modelMeta.chemistry,
    ratedCapacityKwh: modelMeta.ratedCapacityKwh,
    nominalVoltageV: modelMeta.nominalVoltageV,
    carbonFootprintKgCo2ePerKwh: modelMeta.carbonFootprintKgCo2ePerKwh,
    attestationId: attestation.attestation_id,
    attestedAt: attestation.created_at,
  });

  return buildAttestAndExportResponse({
    wantsCsv: wantsCsvResponse(req, searchParams.get("format")),
    gtin14,
    attestation,
    exportPack,
  });
}
