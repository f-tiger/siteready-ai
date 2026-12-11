import { z } from "zod";
import { buildGs1DigitalLinkUrl, validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import { type DppCloudflareEnv, resolveDppEnv } from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

export const dynamic = "force-dynamic";

const ALLOWED_SUB_VERTICALS = [
  "EBIKE",
  "BALCONY_STORAGE",
  "PORTABLE_POWER",
] as const;

type EnergySubVertical = (typeof ALLOWED_SUB_VERTICALS)[number];

const DISQUALIFYING_KV_STATUSES = new Set([
  "revoked",
  "disputed",
  "expired",
  "lapsed",
  "canceled",
  "cancelled",
  "past_due",
  "inactive",
  "unpaid",
]);

const FEED_CACHE_CONTROL =
  "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

const BADGE_LABEL_DE = "EU-Batterieverordnung 2027 & BFSG Geprüft";
const BADGE_LABEL_EN = "EU Battery Reg 2027 & BFSG Verified";

const VerifiedEcobackBadgeSchema = z.object({
  label_de: z.literal(BADGE_LABEL_DE),
  label_en: z.literal(BADGE_LABEL_EN),
  zero_cookie: z.literal(true),
  svg: z.string().min(1),
});

const VerifiedEcobackBrandEntrySchema = z.object({
  domain: z.string().min(1),
  brand: z.string().min(1),
  sub_vertical: z.enum(ALLOWED_SUB_VERTICALS),
  flagship_sku: z.string().min(1),
  gtin14: z.string().regex(/^\d{14}$/).nullable(),
  capacity_kwh: z.number().positive().nullable(),
  cycle_life: z.number().int().positive().nullable(),
  chemistry: z.string().min(1).nullable(),
  dpp_public_url: z.string().url().nullable(),
  scorecard_url: z.string().url(),
  de_store_utm_url: z.string().url(),
  verified_at: z.string().min(1),
  badge: VerifiedEcobackBadgeSchema,
});

type VerifiedEcobackBrandEntry = z.infer<typeof VerifiedEcobackBrandEntrySchema>;

interface DppTenantCheckRow {
  tenant_id: string;
  license_key_hash: string;
  tier: string;
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
}

interface JoinedDppProModelRow {
  model_id: string;
  tenant_id: string;
  gtin14: string;
  regulatory_mode: "ITEM_DPP" | "BATCH_QR";
  public_json: string;
  operator_confirmed: number;
  status: string;
  updated_at: string;
  license_key_hash: string;
  tier: string;
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
}

interface PaidAnnualLeadRow {
  domain: string;
  brand_name: string;
  legal_entity: string | null;
  sub_vertical: string;
  flagship_sku: string | null;
  audit_snapshot_json: string | null;
  outreach_status: string;
  updated_at: string | null;
  created_at: string | null;
}

function buildDirectoryFeedHeaders(): Headers {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": FEED_CACHE_CONTROL,
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return headers;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function nonEmptyString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validHttpUrl(val: unknown): string | null {
  const str = nonEmptyString(val);
  if (!str) return null;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeStorefrontDomain(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\.+$/, "");
  if (!trimmed) return null;
  const normalized = normalizeDomainSlug(trimmed);
  if (!normalized) return null;
  if (/^\d+(?:\.\d+)+$/.test(normalized)) return null;
  const withoutPrefix = normalized.replace(/^(?:www|id|dpp|passport)\./i, "");
  if (withoutPrefix.includes(".")) {
    return normalizeDomainSlug(withoutPrefix) ?? normalized;
  }
  return normalized;
}

function extractDomainFromUrl(rawUrl: string | null | undefined): string | null {
  const valid = validHttpUrl(rawUrl);
  if (!valid) return null;
  try {
    const host = new URL(valid).hostname;
    return normalizeStorefrontDomain(host);
  } catch {
    return null;
  }
}

function normalizeBrandKey(brand: string): string {
  return brand
    .trim()
    .toLowerCase()
    .replace(/\b(?:gmbh|ug|ag|bv|b\.v\.|ltd|limited|inc|co)\b/gi, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

function isEnergySubVertical(val: unknown): val is EnergySubVertical {
  return (
    typeof val === "string" &&
    (ALLOWED_SUB_VERTICALS as readonly string[]).includes(val)
  );
}

/**
 * Enforces Negative ICP giant exclusion across domains, custom hostnames, brand names,
 * legal entities, and SKU titles (handling multi-word names like "Anker SOLIX" or "BYD Battery").
 */
function isNegativeIcpExcluded(rawValue: string | null | undefined): boolean {
  if (typeof rawValue !== "string") return false;
  const trimmed = rawValue.trim();
  if (!trimmed) return false;

  if (checkGtmNegativeIcp(trimmed).outOfScope) {
    return true;
  }

  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (slug && checkGtmNegativeIcp(`${slug}.com`).outOfScope) {
    return true;
  }

  return false;
}

function isDomainOptedOut(
  candidate: string | null | undefined,
  optedOutSet: ReadonlySet<string>
): boolean {
  if (!candidate || optedOutSet.size === 0) return false;
  const rawNorm = normalizeDomainSlug(candidate.trim().replace(/\.+$/, ""));
  const cleanNorm = normalizeStorefrontDomain(candidate);

  for (const checkHost of [rawNorm, cleanNorm]) {
    if (!checkHost) continue;
    if (optedOutSet.has(checkHost)) return true;
    for (const optedOut of optedOutSet) {
      if (checkHost === optedOut || checkHost.endsWith(`.${optedOut}`)) {
        return true;
      }
    }
  }
  return false;
}

async function isTenantLicenseActiveInKv(
  env: DppCloudflareEnv,
  licenseKeyHash: string,
  nowMs: number
): Promise<boolean> {
  if (!licenseKeyHash) return true;

  let rawKv: string | null = null;
  try {
    rawKv =
      (await env.KV_LICENSES.get(`license:${licenseKeyHash}`)) ??
      (await env.KV_LICENSES.get(licenseKeyHash));
  } catch {
    return true;
  }

  if (rawKv === null || rawKv === undefined) {
    return true;
  }

  const trimmed = rawKv.trim();
  if (!trimmed) {
    return false;
  }

  const lower = trimmed.toLowerCase();
  if (DISQUALIFYING_KV_STATUSES.has(lower)) {
    return false;
  }

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed.active === false || parsed.revoked === true) {
        return false;
      }
      const statusStr =
        typeof parsed.status === "string"
          ? parsed.status.trim().toLowerCase()
          : "";
      if (statusStr && DISQUALIFYING_KV_STATUSES.has(statusStr)) {
        return false;
      }
      const subStatusStr =
        typeof parsed.subscription_status === "string"
          ? parsed.subscription_status.trim().toLowerCase()
          : "";
      if (subStatusStr && DISQUALIFYING_KV_STATUSES.has(subStatusStr)) {
        return false;
      }
      const tierStr =
        typeof parsed.tier === "string" ? parsed.tier.trim().toUpperCase() : "";
      if (tierStr && tierStr !== "PRO_1499") {
        return false;
      }

      const rawExpiresAt =
        nonEmptyString(parsed.expires_at) ?? nonEmptyString(parsed.expiresAt);
      if (rawExpiresAt) {
        const expMs = Date.parse(rawExpiresAt);
        if (!Number.isFinite(expMs) || expMs <= nowMs) {
          return false;
        }
      }
    } catch {
      return false;
    }
  }

  return true;
}

function extractSlotString(slotOrVal: unknown): string | null {
  if (typeof slotOrVal === "string") return nonEmptyString(slotOrVal);
  if (isPlainObject(slotOrVal)) {
    return nonEmptyString(slotOrVal.value);
  }
  return null;
}

function extractSlotPositiveNumber(slotOrVal: unknown): number | null {
  if (
    typeof slotOrVal === "number" &&
    Number.isFinite(slotOrVal) &&
    slotOrVal > 0
  ) {
    return slotOrVal;
  }
  if (isPlainObject(slotOrVal)) {
    const inner = slotOrVal.value;
    if (typeof inner === "number" && Number.isFinite(inner) && inner > 0) {
      return inner;
    }
  }
  return null;
}

function extractCycleLife(
  fieldsObj: Record<string, unknown>,
  rootObj: Record<string, unknown>
): number | null {
  const slot = fieldsObj.expected_cycle_life;
  if (isPlainObject(slot)) {
    const val = slot.value;
    if (
      isPlainObject(val) &&
      typeof val.cycles === "number" &&
      Number.isFinite(val.cycles) &&
      val.cycles > 0
    ) {
      return Math.round(val.cycles);
    }
    if (
      typeof slot.cycles === "number" &&
      Number.isFinite(slot.cycles) &&
      slot.cycles > 0
    ) {
      return Math.round(slot.cycles);
    }
  }
  if (typeof slot === "number" && Number.isFinite(slot) && slot > 0) {
    return Math.round(slot);
  }
  if (
    typeof rootObj.cycle_life === "number" &&
    Number.isFinite(rootObj.cycle_life) &&
    rootObj.cycle_life > 0
  ) {
    return Math.round(rootObj.cycle_life);
  }
  return null;
}

function resolveDppSubVertical(params: {
  parsedJson: Record<string, unknown>;
  regulatoryMode: "ITEM_DPP" | "BATCH_QR";
  capacityKwh: number | null;
  chemistry: string | null;
  cycleLife: number | null;
  brandName: string;
  modelName: string;
  leadSubVertical?: string | null;
}): EnergySubVertical | null {
  const rawSubVertical = nonEmptyString(params.parsedJson.sub_vertical);
  if (rawSubVertical !== null) {
    const upper = rawSubVertical.toUpperCase();
    return isEnergySubVertical(upper) ? upper : null;
  }

  const rawBatteryCat = nonEmptyString(params.parsedJson.battery_category);
  if (rawBatteryCat !== null) {
    const upperCat = rawBatteryCat.toUpperCase();
    if (upperCat === "LMT_EBIKE") return "EBIKE";
    if (upperCat === "INDUSTRIAL_OVER_2KWH") return "BALCONY_STORAGE";
    if (upperCat === "PORTABLE_UNDER_2KWH") return "PORTABLE_POWER";
    return null;
  }

  if (params.leadSubVertical) {
    const upperLead = params.leadSubVertical.toUpperCase();
    return isEnergySubVertical(upperLead) ? upperLead : null;
  }

  // Fallback for valid battery DPP models where optional category string was omitted
  const hasBatterySignal =
    params.capacityKwh !== null ||
    params.chemistry !== null ||
    params.cycleLife !== null;
  if (!hasBatterySignal) {
    return null;
  }

  const combinedText = `${params.brandName} ${params.modelName}`;
  if (/\b(?:e-?bike|pedelec|e-?scooter|cargo\s*bike|velo|fahrrad)\b/i.test(combinedText)) {
    return "EBIKE";
  }
  if (
    params.regulatoryMode === "BATCH_QR" ||
    (params.capacityKwh !== null && params.capacityKwh <= 2)
  ) {
    return "PORTABLE_POWER";
  }
  return "BALCONY_STORAGE";
}

function normalizeIsoTimestamp(
  raw: string | null | undefined,
  fallbackIso: string
): string {
  if (typeof raw === "string" && raw.trim().length > 0) {
    const ms = Date.parse(raw.trim());
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return fallbackIso;
}

function buildDeStoreUtmUrl(
  explicitUtmUrl: string | null,
  domain: string
): string {
  if (explicitUtmUrl) {
    return explicitUtmUrl;
  }
  return `https://${domain}/?utm_source=getecoback&utm_medium=verified_directory&utm_campaign=eu_dpp_pro`;
}

function buildZeroCookieGermanComplianceBadge(brand: string): {
  label_de: typeof BADGE_LABEL_DE;
  label_en: typeof BADGE_LABEL_EN;
  zero_cookie: true;
  svg: string;
} {
  const safeBrand = escapeXml(brand);
  const safeLabelDe = escapeXml(BADGE_LABEL_DE);
  const ariaLabel = escapeXml(`${brand} — ${BADGE_LABEL_DE}`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="356" height="28" viewBox="0 0 356 28" role="img" aria-label="${ariaLabel}"><title>${ariaLabel}</title><rect width="356" height="28" rx="6" fill="#0f172a"/><rect x="1" y="1" width="96" height="26" rx="5" fill="#065f46"/><circle cx="15" cy="14" r="5" fill="#34d399"/><path d="M12.8 14.1l1.5 1.5 3.1-3.2" fill="none" stroke="#064e3b" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><text x="25" y="18" fill="#ecfdf5" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="11" font-weight="700">EU 2027 DPP</text><text x="107" y="18" fill="#f8fafc" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="11" font-weight="600">${safeLabelDe}</text><desc>${safeBrand}</desc></svg>`;

  return {
    label_de: BADGE_LABEL_DE,
    label_en: BADGE_LABEL_EN,
    zero_cookie: true,
    svg,
  };
}

export async function OPTIONS(): Promise<Response> {
  const headers = buildDirectoryFeedHeaders();
  headers.delete("content-type");
  return new Response(null, {
    status: 204,
    headers,
  });
}

export async function GET(): Promise<Response> {
  const env = await resolveDppEnv();
  const headers = buildDirectoryFeedHeaders();
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const nowMs = nowDate.getTime();
  const appOrigin = (
    env.PROD_BASE_URL?.trim() ||
    env.APP_URL?.trim() ||
    DEFAULT_SITE_ORIGIN
  ).replace(/\/+$/, "");

  // 1. Load opted-out domains from gtm_public_optouts
  const optedOutSet = new Set<string>();
  try {
    const optoutRes = await env.DB_EU.prepare(
      "SELECT domain FROM gtm_public_optouts"
    ).all<{ domain: string }>();
    for (const row of optoutRes.results ?? []) {
      const rawNorm = normalizeDomainSlug(row.domain ?? "");
      const cleanNorm = normalizeStorefrontDomain(row.domain);
      if (rawNorm) optedOutSet.add(rawNorm);
      if (cleanNorm) optedOutSet.add(cleanNorm);
    }
  } catch {
    // Gracefully proceed if table has not been populated yet
  }

  // 2. Pre-check KV_LICENSES across dpp_tenants so revoked/expired tenants cannot leak via either D1 source
  const inactiveTenantIds = new Set<string>();
  const inactiveTenantDomains = new Set<string>();
  try {
    const tenantRes = await env.DB_EU.prepare(
      `SELECT
        tenant_id,
        license_key_hash,
        tier,
        custom_hostname,
        eu_operator_name,
        eu_operator_impressum_url
      FROM dpp_tenants`
    ).all<DppTenantCheckRow>();

    for (const t of tenantRes.results ?? []) {
      const isActive = await isTenantLicenseActiveInKv(
        env,
        t.license_key_hash,
        nowMs
      );
      if (!isActive) {
        inactiveTenantIds.add(t.tenant_id);
        const hostFromImpressum = extractDomainFromUrl(
          t.eu_operator_impressum_url
        );
        const hostFromCustom = normalizeStorefrontDomain(t.custom_hostname);
        if (hostFromImpressum) inactiveTenantDomains.add(hostFromImpressum);
        if (hostFromCustom) inactiveTenantDomains.add(hostFromCustom);
      }
    }
  } catch {
    // Proceed with per-row KV check below
  }

  // 3. Load PAID_ANNUAL energy & mobility SMB leads from gtm_leads
  let paidAnnualLeads: PaidAnnualLeadRow[] = [];
  const paidLeadByDomain = new Map<string, PaidAnnualLeadRow>();
  try {
    const leadsRes = await env.DB_EU.prepare(
      `SELECT
        domain,
        brand_name,
        legal_entity,
        sub_vertical,
        flagship_sku,
        audit_snapshot_json,
        outreach_status,
        updated_at,
        created_at
      FROM gtm_leads
      WHERE outreach_status = 'PAID_ANNUAL'
        AND sub_vertical IN ('EBIKE', 'BALCONY_STORAGE', 'PORTABLE_POWER')
      ORDER BY updated_at DESC`
    ).all<PaidAnnualLeadRow>();

    paidAnnualLeads = leadsRes.results ?? [];
    for (const lead of paidAnnualLeads) {
      const normDom = normalizeStorefrontDomain(lead.domain);
      if (normDom && !paidLeadByDomain.has(normDom)) {
        paidLeadByDomain.set(normDom, lead);
      }
    }
  } catch {
    paidAnnualLeads = [];
  }

  // 4. Load PUBLISHED + operator_confirmed = 1 + PRO_1499 models from dpp_models JOIN dpp_tenants
  let dppRows: JoinedDppProModelRow[] = [];
  try {
    const modelsRes = await env.DB_EU.prepare(
      `SELECT
        m.model_id,
        m.tenant_id,
        m.gtin14,
        m.regulatory_mode,
        m.public_json,
        m.operator_confirmed,
        m.status,
        m.updated_at,
        t.license_key_hash,
        t.tier,
        t.custom_hostname,
        t.eu_operator_name,
        t.eu_operator_impressum_url
      FROM dpp_models m
      INNER JOIN dpp_tenants t ON m.tenant_id = t.tenant_id
      WHERE m.status = 'PUBLISHED'
        AND m.operator_confirmed = 1
        AND t.tier = 'PRO_1499'
      ORDER BY m.updated_at DESC`
    ).all<JoinedDppProModelRow>();
    dppRows = modelsRes.results ?? [];
  } catch {
    dppRows = [];
  }

  const seenDomains = new Set<string>();
  const seenBrandKeys = new Set<string>();
  const verifiedBrands: VerifiedEcobackBrandEntry[] = [];

  // Process Source 1: Verified DPP PRO_1499 models
  for (const row of dppRows) {
    if (
      row.status !== "PUBLISHED" ||
      Number(row.operator_confirmed) !== 1 ||
      row.tier !== "PRO_1499" ||
      inactiveTenantIds.has(row.tenant_id)
    ) {
      continue;
    }

    const gtinCheck = validateAndNormalizeGtin(row.gtin14);
    if (!gtinCheck.valid || !gtinCheck.gtin14) {
      continue;
    }

    const kvActive = await isTenantLicenseActiveInKv(
      env,
      row.license_key_hash,
      nowMs
    );
    if (!kvActive) {
      inactiveTenantIds.add(row.tenant_id);
      continue;
    }

    let parsedJson: Record<string, unknown>;
    try {
      const raw = JSON.parse(row.public_json);
      if (!isPlainObject(raw)) continue;
      parsedJson = raw;
    } catch {
      continue;
    }

    const fieldsObj = isPlainObject(parsedJson.public_fields)
      ? parsedJson.public_fields
      : parsedJson;

    const explicitUtmUrl = validHttpUrl(parsedJson.de_store_utm_url);
    const domain =
      normalizeStorefrontDomain(nonEmptyString(parsedJson.domain)) ??
      normalizeStorefrontDomain(nonEmptyString(parsedJson.store_domain)) ??
      extractDomainFromUrl(explicitUtmUrl) ??
      extractDomainFromUrl(row.eu_operator_impressum_url) ??
      normalizeStorefrontDomain(row.custom_hostname);

    if (!domain) continue;

    if (
      inactiveTenantDomains.has(domain) ||
      isDomainOptedOut(domain, optedOutSet) ||
      isDomainOptedOut(row.custom_hostname, optedOutSet) ||
      isDomainOptedOut(
        extractDomainFromUrl(row.eu_operator_impressum_url),
        optedOutSet
      )
    ) {
      continue;
    }

    const brand =
      nonEmptyString(parsedJson.brand_name) ??
      nonEmptyString(parsedJson.brand) ??
      extractSlotString(fieldsObj.manufacturer_identification) ??
      nonEmptyString(row.eu_operator_name);

    const modelName =
      nonEmptyString(parsedJson.model_name) ??
      nonEmptyString(parsedJson.model) ??
      nonEmptyString(row.model_id);

    if (!brand || !modelName) continue;

    // Enforce Negative ICP exclusion across domain, custom hostname, brand, operator, impressum, and SKU
    if (
      isNegativeIcpExcluded(domain) ||
      isNegativeIcpExcluded(row.custom_hostname) ||
      isNegativeIcpExcluded(brand) ||
      isNegativeIcpExcluded(row.eu_operator_name) ||
      isNegativeIcpExcluded(row.eu_operator_impressum_url) ||
      isNegativeIcpExcluded(modelName)
    ) {
      continue;
    }

    const capacityKwh =
      extractSlotPositiveNumber(fieldsObj.energy_capacity_kwh) ??
      extractSlotPositiveNumber(parsedJson.capacity_kwh);
    const cycleLife = extractCycleLife(fieldsObj, parsedJson);
    const chemistry =
      extractSlotString(fieldsObj.chemistry) ??
      nonEmptyString(parsedJson.chemistry);

    const matchingLead = paidLeadByDomain.get(domain);
    const subVertical = resolveDppSubVertical({
      parsedJson,
      regulatoryMode: row.regulatory_mode,
      capacityKwh,
      chemistry,
      cycleLife,
      brandName: brand,
      modelName,
      leadSubVertical: matchingLead?.sub_vertical ?? null,
    });

    if (!subVertical) {
      continue;
    }

    const brandKey = normalizeBrandKey(brand);
    if (seenDomains.has(domain) || (brandKey && seenBrandKeys.has(brandKey))) {
      continue;
    }

    const passportOrigin = row.custom_hostname
      ? `https://${row.custom_hostname.replace(/^https?:\/\//i, "").replace(/\/.*$/, "")}`
      : appOrigin;

    let dppPublicUrl = validHttpUrl(parsedJson.dpp_public_url);
    if (!dppPublicUrl) {
      let matchedUnit: {
        model_id: string;
        identifier_type: "SERIAL" | "BATCH";
        identifier_value: string;
      } | null = null;
      try {
        const unitRow = await env.DB_EU.prepare(
          "SELECT model_id, identifier_type, identifier_value FROM dpp_units WHERE model_id = ? LIMIT 1"
        )
          .bind(row.model_id)
          .first<{
            model_id: string;
            identifier_type: "SERIAL" | "BATCH";
            identifier_value: string;
          }>();
        if (unitRow && unitRow.model_id === row.model_id) {
          matchedUnit = unitRow;
        }
      } catch {
        matchedUnit = null;
      }

      try {
        dppPublicUrl = buildGs1DigitalLinkUrl({
          origin: passportOrigin,
          gtin: gtinCheck.gtin14,
          identifierType:
            matchedUnit?.identifier_type ??
            (row.regulatory_mode === "ITEM_DPP" ? "SERIAL" : "BATCH"),
          identifierValue:
            matchedUnit?.identifier_value ??
            (row.regulatory_mode === "ITEM_DPP" ? "SPEC-001" : "LOT-001"),
        });
      } catch {
        continue;
      }
    }

    const entryCandidate: VerifiedEcobackBrandEntry = {
      domain,
      brand,
      sub_vertical: subVertical,
      flagship_sku: modelName,
      gtin14: gtinCheck.gtin14,
      capacity_kwh: capacityKwh,
      cycle_life: cycleLife,
      chemistry,
      dpp_public_url: dppPublicUrl,
      scorecard_url: `${appOrigin}/scorecard/eu-audit/${encodeURIComponent(domain)}`,
      de_store_utm_url: buildDeStoreUtmUrl(explicitUtmUrl, domain),
      verified_at: normalizeIsoTimestamp(row.updated_at, nowIso),
      badge: buildZeroCookieGermanComplianceBadge(brand),
    };

    const checked = VerifiedEcobackBrandEntrySchema.safeParse(entryCandidate);
    if (checked.success) {
      seenDomains.add(domain);
      if (brandKey) seenBrandKeys.add(brandKey);
      verifiedBrands.push(checked.data);
    }
  }

  // Process Source 2: Paid annual energy & mobility SMBs in gtm_leads not already represented via Source 1
  for (const lead of paidAnnualLeads) {
    if (lead.outreach_status !== "PAID_ANNUAL") continue;
    if (!isEnergySubVertical(lead.sub_vertical)) continue;

    const domain = normalizeStorefrontDomain(lead.domain);
    const brand = nonEmptyString(lead.brand_name);
    if (!domain || !brand) continue;

    if (
      inactiveTenantDomains.has(domain) ||
      isDomainOptedOut(domain, optedOutSet) ||
      isDomainOptedOut(lead.domain, optedOutSet)
    ) {
      continue;
    }

    const flagshipSku =
      nonEmptyString(lead.flagship_sku) ?? `${brand} EU Flagship`;

    if (
      isNegativeIcpExcluded(domain) ||
      isNegativeIcpExcluded(lead.domain) ||
      isNegativeIcpExcluded(brand) ||
      isNegativeIcpExcluded(lead.legal_entity) ||
      isNegativeIcpExcluded(flagshipSku)
    ) {
      continue;
    }

    const brandKey = normalizeBrandKey(brand);
    if (seenDomains.has(domain) || (brandKey && seenBrandKeys.has(brandKey))) {
      continue;
    }

    let snapshotGtin14: string | null = null;
    let snapshotCapacityKwh: number | null = null;
    let snapshotCycleLife: number | null = null;
    let snapshotChemistry: string | null = null;
    let snapshotDppUrl: string | null = null;
    let snapshotDeStoreUtmUrl: string | null = null;

    if (lead.audit_snapshot_json) {
      try {
        const snap = JSON.parse(lead.audit_snapshot_json);
        if (isPlainObject(snap)) {
          if (typeof snap.gtin14 === "string") {
            const gCheck = validateAndNormalizeGtin(snap.gtin14);
            if (gCheck.valid && gCheck.gtin14) {
              snapshotGtin14 = gCheck.gtin14;
            }
          }
          snapshotCapacityKwh = extractSlotPositiveNumber(snap.capacity_kwh);
          if (
            typeof snap.cycle_life === "number" &&
            Number.isFinite(snap.cycle_life) &&
            snap.cycle_life > 0
          ) {
            snapshotCycleLife = Math.round(snap.cycle_life);
          }
          snapshotChemistry = nonEmptyString(snap.chemistry);
          snapshotDppUrl = validHttpUrl(snap.dpp_public_url);
          snapshotDeStoreUtmUrl = validHttpUrl(snap.de_store_utm_url);
        }
      } catch {
        // Keep unverified snapshot battery metrics null (never fabricate!)
      }
    }

    const entryCandidate: VerifiedEcobackBrandEntry = {
      domain,
      brand,
      sub_vertical: lead.sub_vertical,
      flagship_sku: flagshipSku,
      gtin14: snapshotGtin14,
      capacity_kwh: snapshotCapacityKwh,
      cycle_life: snapshotCycleLife,
      chemistry: snapshotChemistry,
      dpp_public_url: snapshotDppUrl,
      scorecard_url: `${appOrigin}/scorecard/eu-audit/${encodeURIComponent(domain)}`,
      de_store_utm_url: buildDeStoreUtmUrl(snapshotDeStoreUtmUrl, domain),
      verified_at: normalizeIsoTimestamp(
        lead.updated_at ?? lead.created_at,
        nowIso
      ),
      badge: buildZeroCookieGermanComplianceBadge(brand),
    };

    const checked = VerifiedEcobackBrandEntrySchema.safeParse(entryCandidate);
    if (checked.success) {
      seenDomains.add(domain);
      if (brandKey) seenBrandKeys.add(brandKey);
      verifiedBrands.push(checked.data);
    }
  }

  const payload = {
    version: "1.0" as const,
    directory_title_de: "EU-Batterieverordnung 2027 & BFSG Geprüfte Marken",
    generated_at: nowIso,
    count: verifiedBrands.length,
    brands: verifiedBrands,
    items: verifiedBrands,
  };

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers,
  });
}
