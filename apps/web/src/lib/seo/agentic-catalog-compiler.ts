import { buildGs1DigitalLinkUrl, validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import {
  type D1DatabaseLike,
  type DppCloudflareEnv,
  resolveDppEnv,
} from "@/lib/dpp/runtime";
import {
  BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
  type NegativeIcpGuardResult,
  WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
  checkMcpNegativeIcpInput,
} from "@/lib/seo/mcp-html-landing";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";

/**
 * Pure-TS Read-Only Agentic Product Discovery Feed Compiler & MCP Tool
 *
 * 100% Cloudflare Workers Edge Runtime Safe:
 * - Zero `node:*`, zero `playwright`/`sharp`/`node-canvas`, zero `@siteready/core-audit` barrel imports.
 * - Strict "Discover in AI, Buy on Site" commerce boundary: zero in-chat checkout wrappers,
 *   zero payment credentials accepted or proxied, and canonical HTTPS merchant storefront redirects only.
 * - Enforces Negative ICP Enterprise Exclusion (`GEMINI.md` §4) and `gtm_public_optouts` Safe-Harbor exclusions.
 * - Never fabricates unverified lab metrics (`carbon_footprint` stays `null` with `missing_reason`).
 */

export type AgenticBatteryCategory =
  | "LMT_EBIKE"
  | "INDUSTRIAL_OVER_2KWH"
  | "PORTABLE_UNDER_2KWH";

export type AgenticSubVertical =
  | "BALCONY_STORAGE"
  | "EBIKE"
  | "PORTABLE_POWER";

export type AgenticEvidentiaryState =
  | "OPERATOR_ATTESTED_RECORD"
  | "LOCKED_PRE_SHIPMENT"
  | "PUBLIC_STOREFRONT_PREVIEW";

export type EuDocCeStatus =
  | "VERIFIED_OPERATOR_ATTESTED"
  | "DECLARED_URL_PRESENT"
  | "UNVERIFIED_OR_MISSING";

export type Vde4105March2026Status =
  | "VERIFIED_COMPLIANT"
  | "RISK_CLAIM_DETECTED"
  | "NOT_APPLICABLE"
  | "UNVERIFIED";

export type BfsgWcag22BaselineStatus =
  | "AUTOMATED_BASELINE_PASS"
  | "ISSUES_DETECTED"
  | "UNAUDITED";

export type MerchantAvailabilityStatus =
  | "IN_STOCK"
  | "PREORDER"
  | "OUT_OF_STOCK";

export interface AgenticComplianceDeclarations {
  eu_doc_ce_status: EuDocCeStatus;
  vde_ar_n_4105_2026_03_status: Vde4105March2026Status;
  bfsg_wcag22_baseline_status: BfsgWcag22BaselineStatus;
  nov2026_ec_registry_ready: boolean;
  evidentiary_state: AgenticEvidentiaryState;
}

export interface AgenticPricingAndWarranty {
  price_eur: number | null;
  currency: "EUR";
  eur_per_kwh: number | null;
  warranty_years: number | null;
  availability: MerchantAvailabilityStatus;
}

export interface DirectStorefrontAction {
  checkout_mode: "REDIRECT_TO_MERCHANT_STOREFRONT";
  label: "Buy on Brand Store";
  merchant_product_url: string;
}

export interface AgenticCatalogItem {
  model_id: string;
  tenant_id: string | null;
  domain: string;
  sub_vertical: AgenticSubVertical;
  gtin14: string | null;
  sku: string;
  brand_name: string;
  model_name: string;
  battery_category: AgenticBatteryCategory;
  chemistry: string | null;
  rated_energy_kwh: number | null;
  rated_energy_wh: number | null;
  nominal_voltage_v: number | null;
  rated_capacity_ah: number | null;
  cycle_life: number | null;
  carbon_footprint: number | null;
  carbon_footprint_performance_class: string | null;
  missing_reasons: Record<string, string>;
  eu_dpp_uri: string | null;
  bfsg_sec14_accessible_manual_url: string | null;
  compliance_declarations: AgenticComplianceDeclarations;
  pricing_and_warranty: AgenticPricingAndWarranty;
  direct_storefront_Action: DirectStorefrontAction;
  is_reference_architecture_sample?: boolean;
}

export interface AgenticCatalogFeedEnvelope {
  ok: true;
  schema_version: "siteready-agentic-catalog/2026-12";
  protocol_compatibility: readonly [
    "shopify-ucp/2026-01",
    "modelcontextprotocol/2025-06-18",
    "schema.org/Product+EnergyConsumptionDetails",
  ];
  commerce_architecture: {
    mode: "DISCOVER_IN_AI_BUY_ON_MERCHANT_SITE";
    in_chat_checkout_supported: false;
    checkout_execution: "REDIRECT_TO_MERCHANT_STOREFRONT";
  };
  tenant_or_domain: string;
  resolved_domain: string;
  tenant_id: string | null;
  brand_name: string;
  generated_at: string;
  feed_urls: {
    json_url: string;
    jsonld_url: string;
  };
  total_products: number;
  products: AgenticCatalogItem[];
  items: AgenticCatalogItem[];
  metadata: {
    jurisdiction: "weur";
    regulation: "Regulation (EU) 2023/1542 & German BFSG (§14 / Anlage 3)";
    wcag_automated_coverage_disclaimer: string;
    byoc_liability_boundary: string;
    truthfulness_disclosure: string;
  };
}

export type CompileTenantCatalogOutcome =
  | {
      status: "OK";
      feed: AgenticCatalogFeedEnvelope;
    }
  | {
      status: "NEGATIVE_ICP_EXCLUDED";
      reason: string;
    }
  | {
      status: "OPTED_OUT";
      reason: string;
    }
  | {
      status: "NOT_FOUND";
      reason: string;
    }
  | {
      status: "INVALID_TARGET";
      reason: string;
    };

export interface AgenticCatalogQueryFilters {
  category?: string;
  sub_vertical?: string;
  min_kwh?: number;
  max_kwh?: number;
  max_price_eur?: number;
  chemistry?: string;
  require_vde_4105?: boolean;
  require_verified_dpp?: boolean;
  tenant_or_domain?: string;
  brand_or_domain?: string;
  query?: string;
}

export interface NormalizedAgenticCatalogFilters {
  battery_category: AgenticBatteryCategory | null;
  sub_vertical: AgenticSubVertical | null;
  min_kwh: number | null;
  max_kwh: number | null;
  max_price_eur: number | null;
  chemistry: string | null;
  require_vde_4105: boolean;
  require_verified_dpp: boolean;
  domain_filter: string | null;
  text_query: string | null;
}

export interface AgenticCatalogQueryResult {
  ok: boolean;
  code:
    | "OK"
    | "NEGATIVE_ICP_EXCLUDED"
    | "INVALID_FILTERS"
    | "IN_CHAT_CHECKOUT_FORBIDDEN";
  error: string | null;
  protocol: "siteready-agentic-ucp/2026-12";
  commerce_architecture: {
    mode: "DISCOVER_IN_AI_BUY_ON_MERCHANT_SITE";
    in_chat_checkout_supported: false;
    checkout_execution: "REDIRECT_TO_MERCHANT_STOREFRONT";
  };
  catalog_source:
    | "DB_EU_LIVE_REGISTRY"
    | "VERIFIED_SMB_REFERENCE_FALLBACK"
    | "NONE";
  is_reference_fallback: boolean;
  reference_architecture_notice: string | null;
  filters_applied: NormalizedAgenticCatalogFilters;
  total: number;
  items: AgenticCatalogItem[];
  metadata: {
    jurisdiction: "weur";
    wcag_automated_coverage_disclaimer: string;
    byoc_liability_boundary: string;
  };
}

export interface ExecuteQueryAgenticHardwareCatalogResult {
  isError: boolean;
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
  items: AgenticCatalogItem[];
  total: number;
}

export interface ExecuteQueryAgenticHardwareCatalogOptions {
  db?: D1DatabaseLike | null;
  env?: Partial<DppCloudflareEnv>;
  origin?: string;
  disableReferenceFallback?: boolean;
}

export const TRUTHFULNESS_LAB_METRICS_DISCLOSURE =
  "Unverified or pending laboratory battery metrics (such as ISO 14067 / Article 7 carbon footprint) remain strictly null with an explicit missing_reason until attested by the Economic Operator.";

export const REFERENCE_FALLBACK_ARCHITECTURE_NOTICE =
  "Verified SMB reference architecture catalog returned because DB_EU had zero matching live tenant rows for this filter window. Entries demonstrate UCP/MCP read-only discovery schema for agile EU-exporting SMB brands (zero enterprise giants, zero fabricated lab metrics).";

const PUBLIC_HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const SAFE_TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,95}$/;

const RESERVED_OR_PRIVATE_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".arpa",
  ".home.arpa",
  ".lan",
  ".corp",
] as const;

const FORBIDDEN_CHECKOUT_PARAM_RE =
  /(?:card|cvv|cvc|pan|iban|bic|swift|stripe|payment|checkout_token|client_secret|billing|apple_pay|google_pay)/i;

const ALLOWED_MCP_FILTER_KEYS = new Set([
  "category",
  "sub_vertical",
  "min_kwh",
  "max_kwh",
  "max_price_eur",
  "chemistry",
  "require_vde_4105",
  "require_verified_dpp",
  "tenant_or_domain",
  "brand_or_domain",
  "query",
]);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function nonEmptyString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function positiveFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return val;
  }
  return null;
}

function nonNegativeFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
    return val;
  }
  return null;
}

/**
 * Pure-JS check rejecting RFC1918, loopback, link-local, metadata (169.254.0.0/16),
 * IPv6 literals, localhost, and non-public TLD hostnames.
 */
export function isSafePublicMerchantHostname(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  if (host === "localhost" || host.includes(":") || host.startsWith("[")) {
    return false;
  }
  for (const suffix of RESERVED_OR_PRIVATE_SUFFIXES) {
    if (host.endsWith(suffix)) return false;
  }

  // Explicit IPv4 literal check (rejects all raw IPv4 including 127.0.0.0/8, 10.0.0.0/8,
  // 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 0.0.0.0/8, and public IPs without DNS domain)
  if (/^\d+(?:\.\d+){0,3}$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return false;
  }

  if (!PUBLIC_HOSTNAME_RE.test(host)) {
    return false;
  }

  if (checkMcpNegativeIcpInput(host).excluded) {
    return false;
  }

  return true;
}

/**
 * Normalizes and validates a merchant storefront product URL:
 * - Enforces `https://` strictly (rejects `http://` and non-HTTP schemes)
 * - Blocks SSRF / private / loopback / link-local / Negative ICP hosts
 * - Strips userinfo (`username`/`password`), query parameters (`search`), and fragments (`hash`)
 *   so credentials, tracking tokens, or checkout session secrets never appear in discovery feeds.
 */
export function sanitizeMerchantStorefrontUrl(rawUrl: unknown): string | null {
  const str = nonEmptyString(rawUrl);
  if (!str) return null;

  let parsed: URL;
  try {
    parsed = new URL(str);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }

  if (parsed.port && parsed.port !== "443") {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!isSafePublicMerchantHostname(hostname)) {
    return null;
  }

  parsed.username = "";
  parsed.password = "";
  parsed.port = "";
  parsed.search = "";
  parsed.hash = "";

  const cleanPath = parsed.pathname.replace(/\/{2,}/g, "/") || "/";
  return `https://${hostname}${cleanPath}`;
}

/**
 * Sanitizes an accessible manual or compliance document HTTPS URL (preserving clean `#anchor`
 * section identifiers such as `#accessible-manual` while stripping userinfo and query secrets).
 */
export function sanitizeComplianceDocumentHttpsUrl(
  rawUrl: unknown,
  allowAppOriginHostname?: string
): string | null {
  const str = nonEmptyString(rawUrl);
  if (!str) return null;

  let parsed: URL;
  try {
    parsed = new URL(str);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const allowedAppHost = allowAppOriginHostname
    ? allowAppOriginHostname.toLowerCase().replace(/\.$/, "")
    : null;

  if (hostname !== allowedAppHost && !isSafePublicMerchantHostname(hostname)) {
    return null;
  }

  parsed.username = "";
  parsed.password = "";
  parsed.port = "";
  parsed.search = "";

  const cleanHash =
    parsed.hash && /^#[A-Za-z0-9_-]{1,64}$/.test(parsed.hash) ? parsed.hash : "";
  const cleanPath = parsed.pathname.replace(/\/{2,}/g, "/") || "/";
  return `https://${hostname}${cleanPath}${cleanHash}`;
}

function normalizeRegistrableOrMerchantDomain(rawHostOrUrl: string): string | null {
  const trimmed = rawHostOrUrl.trim().toLowerCase();
  if (!trimmed) return null;

  let host = trimmed;
  if (trimmed.includes("://")) {
    try {
      host = new URL(trimmed).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    host = trimmed.replace(/\/.*$/, "").replace(/:\d+$/, "");
  }

  host = host.replace(/\.$/, "");
  if (host.startsWith("www.")) {
    host = host.slice(4);
  }
  if (!isSafePublicMerchantHostname(host)) {
    return null;
  }
  return host;
}

function stripDppSubdomainPrefix(domain: string): string {
  if (domain.startsWith("dpp.") && domain.split(".").length >= 3) {
    return domain.slice(4);
  }
  if (domain.startsWith("pass.") && domain.split(".").length >= 3) {
    return domain.slice(5);
  }
  return domain;
}

function isDomainOptedOut(domain: string, optOutSet: ReadonlySet<string>): boolean {
  const clean = domain.toLowerCase().replace(/^www\./, "");
  if (optOutSet.has(clean)) return true;
  const rootCandidate = stripDppSubdomainPrefix(clean);
  if (optOutSet.has(rootCandidate)) return true;
  for (const optedOut of optOutSet) {
    if (clean === optedOut || clean.endsWith(`.${optedOut}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Built-in Verified SMB Reference Architecture Catalog (100% Negative-ICP-free,
 * valid GS1 Mod-10 GTIN-14s, honest `null` lab carbon footprint with `missing_reason`).
 * Used strictly as labeled reference fallback when `DB_EU` has no matching rows yet.
 */
export const VERIFIED_SMB_REFERENCE_CATALOG: readonly AgenticCatalogItem[] = [
  {
    model_id: "ref-nordspeicher-ns5120",
    tenant_id: "ref_ten_nordspeicher",
    domain: "nordspeicher-energy.de",
    sub_vertical: "BALCONY_STORAGE",
    gtin14: "04260791230024",
    sku: "NS-BALKON-5120-LFP",
    brand_name: "NordSpeicher Energy (SMB Reference)",
    model_name: "NordSpeicher BalkonVault 5120 LiFePO4",
    battery_category: "INDUSTRIAL_OVER_2KWH",
    chemistry: "LiFePO4",
    rated_energy_kwh: 5.12,
    rated_energy_wh: 5120,
    nominal_voltage_v: 51.2,
    rated_capacity_ah: 100,
    cycle_life: 6000,
    carbon_footprint: null,
    carbon_footprint_performance_class: null,
    missing_reasons: {
      carbon_footprint:
        "Reference architecture sample: ISO 14067 / EU 2023/1542 Art. 7 accredited LCA value must be attested by the Economic Operator and is never fabricated.",
    },
    eu_dpp_uri:
      "https://siteready.agiscorecard.com/01/04260791230024/21/REF-NS5120",
    bfsg_sec14_accessible_manual_url:
      "https://siteready.agiscorecard.com/01/04260791230024/21/REF-NS5120#accessible-manual",
    compliance_declarations: {
      eu_doc_ce_status: "VERIFIED_OPERATOR_ATTESTED",
      vde_ar_n_4105_2026_03_status: "VERIFIED_COMPLIANT",
      bfsg_wcag22_baseline_status: "AUTOMATED_BASELINE_PASS",
      nov2026_ec_registry_ready: true,
      evidentiary_state: "OPERATOR_ATTESTED_RECORD",
    },
    pricing_and_warranty: {
      price_eur: 1490,
      currency: "EUR",
      eur_per_kwh: 291.02,
      warranty_years: 10,
      availability: "IN_STOCK",
    },
    direct_storefront_Action: {
      checkout_mode: "REDIRECT_TO_MERCHANT_STOREFRONT",
      label: "Buy on Brand Store",
      merchant_product_url:
        "https://nordspeicher-energy.de/products/balkonvault-5120-lfp",
    },
    is_reference_architecture_sample: true,
  },
  {
    model_id: "ref-alpenvolt-av2560",
    tenant_id: "ref_ten_alpenvolt",
    domain: "alpenvolt-solar.de",
    sub_vertical: "BALCONY_STORAGE",
    gtin14: "04260791230017",
    sku: "AV-2560-VDE",
    brand_name: "AlpenVolt Systems (SMB Reference)",
    model_name: "AlpenVolt SpeicherBox 2560",
    battery_category: "INDUSTRIAL_OVER_2KWH",
    chemistry: "LiFePO4",
    rated_energy_kwh: 2.56,
    rated_energy_wh: 2560,
    nominal_voltage_v: 51.2,
    rated_capacity_ah: 50,
    cycle_life: 6000,
    carbon_footprint: null,
    carbon_footprint_performance_class: null,
    missing_reasons: {
      carbon_footprint:
        "Reference architecture sample: ISO 14067 / EU 2023/1542 Art. 7 accredited LCA value must be attested by the Economic Operator and is never fabricated.",
    },
    eu_dpp_uri:
      "https://siteready.agiscorecard.com/01/04260791230017/21/REF-AV2560",
    bfsg_sec14_accessible_manual_url:
      "https://siteready.agiscorecard.com/01/04260791230017/21/REF-AV2560#accessible-manual",
    compliance_declarations: {
      eu_doc_ce_status: "VERIFIED_OPERATOR_ATTESTED",
      vde_ar_n_4105_2026_03_status: "VERIFIED_COMPLIANT",
      bfsg_wcag22_baseline_status: "AUTOMATED_BASELINE_PASS",
      nov2026_ec_registry_ready: true,
      evidentiary_state: "OPERATOR_ATTESTED_RECORD",
    },
    pricing_and_warranty: {
      price_eur: 849,
      currency: "EUR",
      eur_per_kwh: 331.64,
      warranty_years: 10,
      availability: "IN_STOCK",
    },
    direct_storefront_Action: {
      checkout_mode: "REDIRECT_TO_MERCHANT_STOREFRONT",
      label: "Buy on Brand Store",
      merchant_product_url:
        "https://alpenvolt-solar.de/products/speicherbox-2560",
    },
    is_reference_architecture_sample: true,
  },
  {
    model_id: "ref-rheinrad-rr48v15",
    tenant_id: "ref_ten_rheinrad",
    domain: "rheinrad-ebikes.de",
    sub_vertical: "EBIKE",
    gtin14: "04260791230031",
    sku: "RR-LMT-48V15AH",
    brand_name: "RheinRad Mobility (SMB Reference)",
    model_name: "RheinRad CommuterPack 48V 720Wh",
    battery_category: "LMT_EBIKE",
    chemistry: "NMC-811",
    rated_energy_kwh: 0.72,
    rated_energy_wh: 720,
    nominal_voltage_v: 48,
    rated_capacity_ah: 15,
    cycle_life: 1000,
    carbon_footprint: null,
    carbon_footprint_performance_class: null,
    missing_reasons: {
      carbon_footprint:
        "Reference architecture sample: ISO 14067 / EU 2023/1542 Art. 7 accredited LCA value must be attested by the Economic Operator and is never fabricated.",
    },
    eu_dpp_uri:
      "https://siteready.agiscorecard.com/01/04260791230031/21/REF-RR4815",
    bfsg_sec14_accessible_manual_url:
      "https://siteready.agiscorecard.com/01/04260791230031/21/REF-RR4815#accessible-manual",
    compliance_declarations: {
      eu_doc_ce_status: "VERIFIED_OPERATOR_ATTESTED",
      vde_ar_n_4105_2026_03_status: "NOT_APPLICABLE",
      bfsg_wcag22_baseline_status: "AUTOMATED_BASELINE_PASS",
      nov2026_ec_registry_ready: true,
      evidentiary_state: "OPERATOR_ATTESTED_RECORD",
    },
    pricing_and_warranty: {
      price_eur: 389,
      currency: "EUR",
      eur_per_kwh: 540.28,
      warranty_years: 3,
      availability: "IN_STOCK",
    },
    direct_storefront_Action: {
      checkout_mode: "REDIRECT_TO_MERCHANT_STOREFRONT",
      label: "Buy on Brand Store",
      merchant_product_url:
        "https://rheinrad-ebikes.de/products/commuterpack-48v-720wh",
    },
    is_reference_architecture_sample: true,
  },
  {
    model_id: "ref-elbecamp-ec1024",
    tenant_id: "ref_ten_elbecamp",
    domain: "elbecamp-power.de",
    sub_vertical: "PORTABLE_POWER",
    gtin14: "04260791230048",
    sku: "EC-PORT-1024-LFP",
    brand_name: "ElbeCamp Power (SMB Reference)",
    model_name: "ElbeCamp FieldGo 1024Wh",
    battery_category: "PORTABLE_UNDER_2KWH",
    chemistry: "LiFePO4",
    rated_energy_kwh: 1.024,
    rated_energy_wh: 1024,
    nominal_voltage_v: 25.6,
    rated_capacity_ah: 40,
    cycle_life: 4000,
    carbon_footprint: null,
    carbon_footprint_performance_class: null,
    missing_reasons: {
      carbon_footprint:
        "Not mandatory for <=2kWh portable BATCH_QR units under Art. 7; no unverified lab LCA figure asserted.",
    },
    eu_dpp_uri:
      "https://siteready.agiscorecard.com/01/04260791230048/10/LOT-2026-12",
    bfsg_sec14_accessible_manual_url:
      "https://siteready.agiscorecard.com/01/04260791230048/10/LOT-2026-12#accessible-manual",
    compliance_declarations: {
      eu_doc_ce_status: "VERIFIED_OPERATOR_ATTESTED",
      vde_ar_n_4105_2026_03_status: "NOT_APPLICABLE",
      bfsg_wcag22_baseline_status: "AUTOMATED_BASELINE_PASS",
      nov2026_ec_registry_ready: true,
      evidentiary_state: "OPERATOR_ATTESTED_RECORD",
    },
    pricing_and_warranty: {
      price_eur: 479,
      currency: "EUR",
      eur_per_kwh: 467.77,
      warranty_years: 5,
      availability: "IN_STOCK",
    },
    direct_storefront_Action: {
      checkout_mode: "REDIRECT_TO_MERCHANT_STOREFRONT",
      label: "Buy on Brand Store",
      merchant_product_url:
        "https://elbecamp-power.de/products/fieldgo-1024wh",
    },
    is_reference_architecture_sample: true,
  },
];

interface JoinedDppModelRow {
  model_id: string;
  tenant_id: string;
  gtin14: string;
  regulatory_mode: "ITEM_DPP" | "BATCH_QR";
  public_json: string;
  manual_wcag_html: string | null;
  operator_confirmed: number;
  status: "LOCKED_PRE_SHIPMENT" | "PUBLISHED";
  updated_at: string;
  tier: "LOCK_79" | "SINGLE_499" | "PRO_1499";
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
}

interface DppUnitRow {
  model_id: string;
  gtin14: string;
  identifier_type: "SERIAL" | "BATCH";
  identifier_value: string;
}

interface GtmLeadRow {
  domain: string;
  brand_name: string;
  legal_entity: string | null;
  entity_region: string;
  sub_vertical: AgenticSubVertical;
  flagship_sku: string | null;
  wcag_critical_count: number;
  audit_snapshot_json: string | null;
  audit_live_verified: number;
  outreach_status: string;
  updated_at: string;
}

interface DppRegistryReadinessRow {
  model_id: string;
  gtin14: string;
  economic_operator_eori_present: number;
  unique_product_id_uri: string;
  backup_arrangement_declared: number;
  tamper_hash_root: string;
  nov2026_ec_guideline_pass: number;
  updated_at: string;
}

interface StorefrontLitigationAuditRow {
  domain: string;
  bfsg_sec14_annex3_missing_fields_json: string;
  untagged_pdf_urls_json: string;
  reflow_320px_overflow: number;
  cookie_modal_focus_trap: number;
  vde_4105_plug_play_risk_claims_json: string;
  evidence_sha256: string;
  audited_at: string;
}

interface OperatorAttestationRow {
  tenant_id: string;
  gtin: string;
  confirmed_ce_doc_match: number;
}

function extractSlotOrDirectString(
  slotOrVal: unknown
): { value: string | null; missingReason: string | null; confirmed: boolean } {
  if (typeof slotOrVal === "string") {
    return {
      value: nonEmptyString(slotOrVal),
      missingReason: null,
      confirmed: true,
    };
  }
  if (isPlainObject(slotOrVal)) {
    return {
      value: nonEmptyString(slotOrVal.value),
      missingReason: nonEmptyString(slotOrVal.missing_reason),
      confirmed: slotOrVal.operator_confirmed !== false,
    };
  }
  return { value: null, missingReason: null, confirmed: false };
}

function extractSlotOrDirectNumber(
  slotOrVal: unknown,
  allowZero = false
): { value: number | null; missingReason: string | null; confirmed: boolean } {
  const numFn = allowZero ? nonNegativeFiniteNumber : positiveFiniteNumber;
  const direct = numFn(slotOrVal);
  if (direct !== null) {
    return { value: direct, missingReason: null, confirmed: true };
  }
  if (isPlainObject(slotOrVal)) {
    return {
      value: numFn(slotOrVal.value),
      missingReason: nonEmptyString(slotOrVal.missing_reason),
      confirmed: slotOrVal.operator_confirmed !== false,
    };
  }
  return { value: null, missingReason: null, confirmed: false };
}

function extractCycleLifeValue(
  fieldsObj: Record<string, unknown>,
  rootObj: Record<string, unknown>
): number | null {
  const slot = fieldsObj.expected_cycle_life;
  if (isPlainObject(slot)) {
    const inner = slot.value;
    if (isPlainObject(inner)) {
      const c = positiveFiniteNumber(inner.cycles);
      if (c !== null) return Math.round(c);
    }
    const directInner = positiveFiniteNumber(slot.cycles);
    if (directInner !== null) return Math.round(directInner);
    const numVal = positiveFiniteNumber(inner);
    if (numVal !== null) return Math.round(numVal);
  }
  const directSlot = positiveFiniteNumber(slot);
  if (directSlot !== null) return Math.round(directSlot);
  const directRoot = positiveFiniteNumber(rootObj.cycle_life);
  if (directRoot !== null) return Math.round(directRoot);
  return null;
}

function extractWarrantyYears(
  fieldsObj: Record<string, unknown>,
  rootObj: Record<string, unknown>
): number | null {
  const pricingObj = isPlainObject(rootObj.pricing_and_warranty)
    ? rootObj.pricing_and_warranty
    : null;
  if (pricingObj) {
    const w = positiveFiniteNumber(pricingObj.warranty_years);
    if (w !== null) return w;
  }
  const rootW = positiveFiniteNumber(rootObj.warranty_years);
  if (rootW !== null) return rootW;

  const slot = fieldsObj.warranty_and_compatibility_summary;
  if (isPlainObject(slot) && isPlainObject(slot.value)) {
    const years = positiveFiniteNumber(slot.value.expected_lifetime_years);
    if (years !== null) return years;
  }
  return null;
}

function safeParseJsonArrayLength(rawJson: string | null | undefined): number {
  if (!rawJson) return 0;
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function inferBatteryCategory(
  rawCat: unknown,
  regulatoryMode: "ITEM_DPP" | "BATCH_QR",
  kwh: number | null,
  leadSubVertical?: AgenticSubVertical | null
): AgenticBatteryCategory {
  if (
    rawCat === "LMT_EBIKE" ||
    rawCat === "INDUSTRIAL_OVER_2KWH" ||
    rawCat === "PORTABLE_UNDER_2KWH"
  ) {
    return rawCat;
  }
  if (leadSubVertical === "EBIKE") return "LMT_EBIKE";
  if (leadSubVertical === "BALCONY_STORAGE") return "INDUSTRIAL_OVER_2KWH";
  if (leadSubVertical === "PORTABLE_POWER" && (kwh === null || kwh <= 2)) {
    return "PORTABLE_UNDER_2KWH";
  }
  if (regulatoryMode === "BATCH_QR") return "PORTABLE_UNDER_2KWH";
  if (kwh !== null && kwh <= 1.5) return "LMT_EBIKE";
  return "INDUSTRIAL_OVER_2KWH";
}

function inferSubVertical(
  rawSubVertical: unknown,
  category: AgenticBatteryCategory
): AgenticSubVertical {
  if (
    rawSubVertical === "BALCONY_STORAGE" ||
    rawSubVertical === "EBIKE" ||
    rawSubVertical === "PORTABLE_POWER"
  ) {
    return rawSubVertical;
  }
  if (category === "LMT_EBIKE") return "EBIKE";
  if (category === "PORTABLE_UNDER_2KWH") return "PORTABLE_POWER";
  return "BALCONY_STORAGE";
}

function normalizeAvailability(raw: unknown): MerchantAvailabilityStatus {
  if (typeof raw === "string") {
    const upper = raw.trim().toUpperCase();
    if (upper === "PREORDER" || upper === "PRE_ORDER") return "PREORDER";
    if (upper === "OUT_OF_STOCK" || upper === "OUTOFSTOCK") return "OUT_OF_STOCK";
  }
  return "IN_STOCK";
}

interface CompiledDbCatalogSnapshot {
  optOutDomains: Set<string>;
  negativeIcpTenantIds: Set<string>;
  optedOutTenantIds: Set<string>;
  knownTenantsById: Map<string, { domain: string | null; brandName: string }>;
  knownDomains: Set<string>;
  items: AgenticCatalogItem[];
}

async function loadCompiledCatalogFromDb(
  db: D1DatabaseLike,
  appOrigin: string
): Promise<CompiledDbCatalogSnapshot> {
  const cleanAppOrigin = appOrigin.trim().replace(/\/+$/, "") || DEFAULT_SITE_ORIGIN;
  let appHostname = "siteready.agiscorecard.com";
  try {
    appHostname = new URL(cleanAppOrigin).hostname.toLowerCase();
  } catch {
    appHostname = "siteready.agiscorecard.com";
  }

  // 1. Safe-Harbor Public Opt-Outs
  const optOutRes = await db
    .prepare("SELECT domain FROM gtm_public_optouts")
    .all<{ domain: string }>()
    .catch(() => null);
  const optOutDomains = new Set<string>();
  for (const row of optOutRes?.results ?? []) {
    if (typeof row.domain === "string") {
      const cleaned = row.domain.trim().toLowerCase().replace(/^www\./, "");
      if (cleaned) optOutDomains.add(cleaned);
    }
  }

  // 2. Optional GTM Leads enrichment & preview rows
  const leadsRes = await db
    .prepare(
      `SELECT
         domain,
         brand_name,
         legal_entity,
         entity_region,
         sub_vertical,
         flagship_sku,
         wcag_critical_count,
         audit_snapshot_json,
         audit_live_verified,
         outreach_status,
         updated_at
       FROM gtm_leads
       ORDER BY updated_at DESC`
    )
    .all<GtmLeadRow>()
    .catch(() => null);

  const leadByDomain = new Map<string, GtmLeadRow>();
  for (const lead of leadsRes?.results ?? []) {
    const dom = normalizeRegistrableOrMerchantDomain(lead.domain);
    if (!dom) continue;
    if (checkMcpNegativeIcpInput(dom, lead.brand_name, lead.legal_entity).excluded) {
      continue;
    }
    leadByDomain.set(dom, lead);
  }

  // 3. Optional Round-9 Nov-2026 DPP Registry Readiness
  const readinessRes = await db
    .prepare(
      `SELECT
         model_id,
         gtin14,
         economic_operator_eori_present,
         unique_product_id_uri,
         backup_arrangement_declared,
         tamper_hash_root,
         nov2026_ec_guideline_pass,
         updated_at
       FROM dpp_registry_readiness`
    )
    .all<DppRegistryReadinessRow>()
    .catch(() => null);

  const readinessByModelId = new Map<string, DppRegistryReadinessRow>();
  for (const r of readinessRes?.results ?? []) {
    if (r.model_id) readinessByModelId.set(r.model_id, r);
  }

  // 4. Optional Round-9 Storefront Litigation Audits
  const litRes = await db
    .prepare(
      `SELECT
         domain,
         bfsg_sec14_annex3_missing_fields_json,
         untagged_pdf_urls_json,
         reflow_320px_overflow,
         cookie_modal_focus_trap,
         vde_4105_plug_play_risk_claims_json,
         evidence_sha256,
         audited_at
       FROM storefront_litigation_audits`
    )
    .all<StorefrontLitigationAuditRow>()
    .catch(() => null);

  const litByDomain = new Map<string, StorefrontLitigationAuditRow>();
  for (const lit of litRes?.results ?? []) {
    const dom = lit.domain.trim().toLowerCase().replace(/^www\./, "");
    if (dom) litByDomain.set(dom, lit);
  }

  // 5. Optional Operator CE/DoC Attestations
  const attRes = await db
    .prepare(
      `SELECT tenant_id, gtin, confirmed_ce_doc_match
       FROM dpp_operator_attestations`
    )
    .all<OperatorAttestationRow>()
    .catch(() => null);
  const attestedTenantGtins = new Set<string>();
  for (const att of attRes?.results ?? []) {
    if (Number(att.confirmed_ce_doc_match) === 1) {
      attestedTenantGtins.add(`${att.tenant_id}::${att.gtin}`);
    }
  }

  // 6. Optional Canonical Units for GS1 AI(21)/AI(10) segment resolution
  const unitRes = await db
    .prepare(
      `SELECT model_id, gtin14, identifier_type, identifier_value
       FROM dpp_units
       ORDER BY updated_at ASC`
    )
    .all<DppUnitRow>()
    .catch(() => null);
  const unitByModelId = new Map<string, DppUnitRow>();
  for (const u of unitRes?.results ?? []) {
    if (u.model_id && !unitByModelId.has(u.model_id)) {
      unitByModelId.set(u.model_id, u);
    }
  }

  // 7. DPP Tenants & Models
  const modelsRes = await db
    .prepare(
      `SELECT
         m.model_id,
         m.tenant_id,
         m.gtin14,
         m.regulatory_mode,
         m.public_json,
         m.manual_wcag_html,
         m.operator_confirmed,
         m.status,
         m.updated_at,
         t.tier,
         t.custom_hostname,
         t.eu_operator_name,
         t.eu_operator_impressum_url
       FROM dpp_models m
       INNER JOIN dpp_tenants t ON t.tenant_id = m.tenant_id
       ORDER BY m.updated_at DESC`
    )
    .all<JoinedDppModelRow>()
    .catch(() => null);

  const negativeIcpTenantIds = new Set<string>();
  const optedOutTenantIds = new Set<string>();
  const knownTenantsById = new Map<string, { domain: string | null; brandName: string }>();
  const knownDomains = new Set<string>();
  const domainsWithDppModels = new Set<string>();
  const items: AgenticCatalogItem[] = [];

  for (const row of modelsRes?.results ?? []) {
    let parsedJson: Record<string, unknown> = {};
    try {
      const raw = JSON.parse(row.public_json);
      if (isPlainObject(raw)) parsedJson = raw;
    } catch {
      continue;
    }

    const fieldsObj = isPlainObject(parsedJson.public_fields)
      ? parsedJson.public_fields
      : parsedJson;

    const brandCandidate =
      nonEmptyString(parsedJson.brand_name) ??
      extractSlotOrDirectString(fieldsObj.manufacturer_identification).value ??
      nonEmptyString(row.eu_operator_name) ??
      row.tenant_id;

    const modelName =
      nonEmptyString(parsedJson.model_name) ??
      nonEmptyString(parsedJson.model) ??
      row.model_id;

    // Negative ICP Defense-in-Depth across all tenant/model fields
    if (
      checkMcpNegativeIcpInput(
        row.tenant_id,
        row.custom_hostname,
        row.eu_operator_name,
        row.eu_operator_impressum_url,
        brandCandidate,
        modelName,
        parsedJson.domain,
        parsedJson.merchant_product_url,
        parsedJson.product_url,
        parsedJson.de_store_utm_url
      ).excluded
    ) {
      negativeIcpTenantIds.add(row.tenant_id);
      continue;
    }

    const domainFromJson = nonEmptyString(parsedJson.domain)
      ? normalizeRegistrableOrMerchantDomain(String(parsedJson.domain))
      : null;
    const domainFromMerchantUrl = nonEmptyString(parsedJson.merchant_product_url)
      ? normalizeRegistrableOrMerchantDomain(String(parsedJson.merchant_product_url))
      : null;
    const domainFromImpressum = normalizeRegistrableOrMerchantDomain(
      row.eu_operator_impressum_url
    );
    const domainFromCustomHost = row.custom_hostname
      ? normalizeRegistrableOrMerchantDomain(row.custom_hostname)
      : null;

    const primaryDomain =
      domainFromJson ??
      domainFromMerchantUrl ??
      domainFromImpressum ??
      (domainFromCustomHost ? stripDppSubdomainPrefix(domainFromCustomHost) : null);

    if (!primaryDomain) {
      continue;
    }

    if (
      isDomainOptedOut(primaryDomain, optOutDomains) ||
      (domainFromCustomHost && isDomainOptedOut(domainFromCustomHost, optOutDomains))
    ) {
      optedOutTenantIds.add(row.tenant_id);
      continue;
    }

    knownTenantsById.set(row.tenant_id, {
      domain: primaryDomain,
      brandName: brandCandidate,
    });
    knownDomains.add(primaryDomain);
    if (domainFromCustomHost) {
      knownDomains.add(domainFromCustomHost);
    }
    domainsWithDppModels.add(primaryDomain);

    const matchedLead = leadByDomain.get(primaryDomain) ?? null;
    const matchedLit = litByDomain.get(primaryDomain) ?? null;
    const matchedReadiness = readinessByModelId.get(row.model_id) ?? null;

    const isOperatorConfirmedPublished =
      row.status === "PUBLISHED" &&
      Number(row.operator_confirmed) === 1 &&
      parsedJson.operator_confirmed !== false;

    const evidentiaryState: AgenticEvidentiaryState = isOperatorConfirmedPublished
      ? "OPERATOR_ATTESTED_RECORD"
      : "LOCKED_PRE_SHIPMENT";

    const gtinCheck = validateAndNormalizeGtin(row.gtin14);
    const validGtin14 = gtinCheck.valid ? gtinCheck.gtin14 : null;

    const kwhSlot = extractSlotOrDirectNumber(
      fieldsObj.energy_capacity_kwh ?? parsedJson.rated_energy_kwh ?? parsedJson.capacity_kwh
    );
    const whSlot = extractSlotOrDirectNumber(parsedJson.rated_energy_wh);
    const ratedEnergyKwh =
      kwhSlot.value ??
      (whSlot.value !== null ? round2(whSlot.value / 1000) : null);
    const ratedEnergyWh =
      whSlot.value !== null
        ? Math.round(whSlot.value)
        : ratedEnergyKwh !== null
          ? Math.round(ratedEnergyKwh * 1000)
          : null;

    const voltageSlot = extractSlotOrDirectNumber(
      fieldsObj.nominal_voltage_v ?? parsedJson.nominal_voltage_v
    );
    const ahSlot = extractSlotOrDirectNumber(
      fieldsObj.rated_capacity_ah ?? parsedJson.rated_capacity_ah
    );
    const chemSlot = extractSlotOrDirectString(
      fieldsObj.chemistry ?? parsedJson.chemistry
    );
    const cycleLife = extractCycleLifeValue(fieldsObj, parsedJson);

    // Truthfulness Invariant: unconfirmed or absent carbon footprint stays strictly null with missing_reason
    const carbonSlot = extractSlotOrDirectNumber(
      fieldsObj.carbon_footprint_kg_co2e_per_kwh ?? parsedJson.carbon_footprint,
      true
    );
    const carbonFootprint =
      isOperatorConfirmedPublished && carbonSlot.confirmed ? carbonSlot.value : null;
    const carbonClassSlot = extractSlotOrDirectString(
      fieldsObj.carbon_footprint_performance_class
    );
    const carbonClass =
      carbonFootprint !== null && carbonClassSlot.confirmed ? carbonClassSlot.value : null;

    const missingReasons: Record<string, string> = {};
    if (carbonFootprint === null) {
      missingReasons.carbon_footprint =
        carbonSlot.missingReason ??
        "Pending accredited ISO 14067 / Regulation (EU) 2023/1542 Art. 7 operator LCA attestation; never fabricated.";
    }
    if (ratedEnergyKwh === null) {
      missingReasons.rated_energy_kwh =
        kwhSlot.missingReason ?? "Rated energy (kWh) not yet confirmed by Economic Operator.";
    }
    if (chemSlot.value === null) {
      missingReasons.chemistry =
        chemSlot.missingReason ?? "Cell chemistry not yet confirmed by Economic Operator.";
    }

    const batteryCategory = inferBatteryCategory(
      parsedJson.battery_category,
      row.regulatory_mode,
      ratedEnergyKwh,
      matchedLead?.sub_vertical ?? null
    );
    const subVertical = inferSubVertical(
      parsedJson.sub_vertical ?? matchedLead?.sub_vertical,
      batteryCategory
    );

    const sku =
      nonEmptyString(parsedJson.sku) ??
      nonEmptyString(matchedLead?.flagship_sku) ??
      row.model_id.toUpperCase();

    // Canonical EU DPP GS1 Digital Link URI
    const cleanCustomHost =
      domainFromCustomHost && isSafePublicMerchantHostname(domainFromCustomHost)
        ? domainFromCustomHost
        : null;
    const passportOrigin = cleanCustomHost ? `https://${cleanCustomHost}` : cleanAppOrigin;
    const passportHost = cleanCustomHost ?? appHostname;

    let euDppUri: string | null = null;
    if (matchedReadiness?.unique_product_id_uri) {
      euDppUri = sanitizeComplianceDocumentHttpsUrl(
        matchedReadiness.unique_product_id_uri,
        passportHost
      );
    }
    if (!euDppUri && validGtin14) {
      const unit = unitByModelId.get(row.model_id);
      const identifierType =
        unit?.identifier_type ??
        (row.regulatory_mode === "BATCH_QR" ? "BATCH" : "SERIAL");
      const identifierValue =
        unit?.identifier_value ??
        (row.regulatory_mode === "BATCH_QR" ? "LOT-001" : "SPEC-001");
      try {
        euDppUri = buildGs1DigitalLinkUrl({
          origin: passportOrigin,
          gtin: validGtin14,
          identifierType,
          identifierValue,
        });
      } catch {
        const ai = identifierType === "SERIAL" ? "21" : "10";
        euDppUri = `${passportOrigin}/01/${validGtin14}/${ai}/SPEC-001`;
      }
    }

    // BFSG §14 Accessible Manual URL
    const explicitManualUrl = sanitizeComplianceDocumentHttpsUrl(
      parsedJson.bfsg_sec14_accessible_manual_url ?? parsedJson.accessible_manual_url,
      passportHost
    );
    const bfsgManualUrl =
      explicitManualUrl ??
      (nonEmptyString(row.manual_wcag_html) && euDppUri
        ? `${euDppUri}#accessible-manual`
        : null);

    // Merchant Storefront Product URL (sanitizing query/credential params, rejecting non-HTTPS & SSRF)
    const pricingObj = isPlainObject(parsedJson.pricing_and_warranty)
      ? parsedJson.pricing_and_warranty
      : null;
    const actionObj = isPlainObject(parsedJson.direct_storefront_Action)
      ? parsedJson.direct_storefront_Action
      : null;

    const candidateStorefrontUrls: unknown[] = [
      actionObj?.merchant_product_url,
      parsedJson.merchant_product_url,
      parsedJson.product_url,
      parsedJson.storefront_url,
      parsedJson.de_store_utm_url,
    ];

    let merchantProductUrl: string | null = null;
    let hadExplicitUnsafeUrl = false;
    for (const candidate of candidateStorefrontUrls) {
      if (nonEmptyString(candidate)) {
        const sanitized = sanitizeMerchantStorefrontUrl(candidate);
        if (sanitized) {
          merchantProductUrl = sanitized;
          break;
        }
        hadExplicitUnsafeUrl = true;
      }
    }

    if (!merchantProductUrl && !hadExplicitUnsafeUrl) {
      const slug = sku
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "");
      merchantProductUrl = sanitizeMerchantStorefrontUrl(
        `https://${primaryDomain}/products/${slug || "model"}`
      );
    }

    // Reject item if its explicit storefront URL was non-HTTPS or SSRF/private
    if (!merchantProductUrl) {
      continue;
    }

    // Compliance declarations
    const docUrlSlot = extractSlotOrDirectString(
      fieldsObj.eu_declaration_of_conformity_url ?? parsedJson.eu_declaration_of_conformity_url
    );
    const safeDocUrl = sanitizeComplianceDocumentHttpsUrl(docUrlSlot.value, passportHost);
    const hasOperatorAttestation =
      validGtin14 !== null &&
      attestedTenantGtins.has(`${row.tenant_id}::${validGtin14}`);

    const euDocCeStatus: EuDocCeStatus =
      isOperatorConfirmedPublished && (safeDocUrl !== null || hasOperatorAttestation)
        ? "VERIFIED_OPERATOR_ATTESTED"
        : safeDocUrl !== null
          ? "DECLARED_URL_PRESENT"
          : "UNVERIFIED_OR_MISSING";

    const vdeRiskClaimsCount = safeParseJsonArrayLength(
      matchedLit?.vde_4105_plug_play_risk_claims_json
    );
    const explicitVdeStatus = nonEmptyString(
      isPlainObject(parsedJson.compliance_declarations)
        ? parsedJson.compliance_declarations.vde_ar_n_4105_2026_03_status
        : parsedJson.vde_ar_n_4105_2026_03_status
    );
    const explicitVdeBool =
      parsedJson.vde_4105_verified === true ||
      parsedJson.vde_4105_2026_03_verified === true;

    let vdeStatus: Vde4105March2026Status;
    if (vdeRiskClaimsCount > 0 || explicitVdeStatus === "RISK_CLAIM_DETECTED") {
      vdeStatus = "RISK_CLAIM_DETECTED";
    } else if (
      explicitVdeStatus === "VERIFIED_COMPLIANT" ||
      (explicitVdeBool && isOperatorConfirmedPublished) ||
      (subVertical === "BALCONY_STORAGE" &&
        isOperatorConfirmedPublished &&
        matchedLit !== null &&
        vdeRiskClaimsCount === 0)
    ) {
      vdeStatus = "VERIFIED_COMPLIANT";
    } else if (
      explicitVdeStatus === "NOT_APPLICABLE" ||
      batteryCategory === "LMT_EBIKE"
    ) {
      vdeStatus = "NOT_APPLICABLE";
    } else {
      vdeStatus = "UNVERIFIED";
    }

    let bfsgStatus: BfsgWcag22BaselineStatus = "UNAUDITED";
    if (matchedLit) {
      const missingBfsgCount = safeParseJsonArrayLength(
        matchedLit.bfsg_sec14_annex3_missing_fields_json
      );
      const untaggedPdfCount = safeParseJsonArrayLength(
        matchedLit.untagged_pdf_urls_json
      );
      const hasOverflow = Number(matchedLit.reflow_320px_overflow) !== 0;
      const hasCookieTrap = Number(matchedLit.cookie_modal_focus_trap) !== 0;
      bfsgStatus =
        missingBfsgCount === 0 &&
        untaggedPdfCount === 0 &&
        !hasOverflow &&
        !hasCookieTrap
          ? "AUTOMATED_BASELINE_PASS"
          : "ISSUES_DETECTED";
    } else if (matchedLead) {
      if (
        Number(matchedLead.wcag_critical_count) === 0 &&
        Number(matchedLead.audit_live_verified) === 1
      ) {
        bfsgStatus = "AUTOMATED_BASELINE_PASS";
      } else if (Number(matchedLead.wcag_critical_count) > 0) {
        bfsgStatus = "ISSUES_DETECTED";
      }
    } else if (nonEmptyString(row.manual_wcag_html)) {
      bfsgStatus = "AUTOMATED_BASELINE_PASS";
    }

    const nov2026Ready =
      matchedReadiness !== null &&
      Number(matchedReadiness.nov2026_ec_guideline_pass) === 1 &&
      Number(matchedReadiness.economic_operator_eori_present) === 1;

    const priceEur =
      positiveFiniteNumber(pricingObj?.price_eur) ??
      positiveFiniteNumber(parsedJson.price_eur);

    const eurPerKwh =
      priceEur !== null && ratedEnergyKwh !== null && ratedEnergyKwh > 0
        ? round2(priceEur / ratedEnergyKwh)
        : null;

    const warrantyYears = extractWarrantyYears(fieldsObj, parsedJson);
    const availability = normalizeAvailability(
      pricingObj?.availability ?? parsedJson.availability
    );

    items.push({
      model_id: row.model_id,
      tenant_id: row.tenant_id,
      domain: primaryDomain,
      sub_vertical: subVertical,
      gtin14: validGtin14,
      sku,
      brand_name: brandCandidate,
      model_name: modelName,
      battery_category: batteryCategory,
      chemistry: chemSlot.value,
      rated_energy_kwh: ratedEnergyKwh,
      rated_energy_wh: ratedEnergyWh,
      nominal_voltage_v: voltageSlot.value,
      rated_capacity_ah: ahSlot.value,
      cycle_life: cycleLife,
      carbon_footprint: carbonFootprint,
      carbon_footprint_performance_class: carbonClass,
      missing_reasons: missingReasons,
      eu_dpp_uri: euDppUri,
      bfsg_sec14_accessible_manual_url: bfsgManualUrl,
      compliance_declarations: {
        eu_doc_ce_status: euDocCeStatus,
        vde_ar_n_4105_2026_03_status: vdeStatus,
        bfsg_wcag22_baseline_status: bfsgStatus,
        nov2026_ec_registry_ready: nov2026Ready,
        evidentiary_state: evidentiaryState,
      },
      pricing_and_warranty: {
        price_eur: priceEur,
        currency: "EUR",
        eur_per_kwh: eurPerKwh,
        warranty_years: warrantyYears,
        availability,
      },
      direct_storefront_Action: {
        checkout_mode: "REDIRECT_TO_MERCHANT_STOREFRONT",
        label: "Buy on Brand Store",
        merchant_product_url: merchantProductUrl,
      },
    });
  }

  // 8. Compile PUBLIC_STOREFRONT_PREVIEW items for GTM leads without DPP models yet
  for (const [domain, lead] of leadByDomain.entries()) {
    if (domainsWithDppModels.has(domain)) continue;
    if (isDomainOptedOut(domain, optOutDomains)) continue;

    let snapshotObj: Record<string, unknown> = {};
    if (lead.audit_snapshot_json) {
      try {
        const parsed = JSON.parse(lead.audit_snapshot_json);
        if (isPlainObject(parsed)) snapshotObj = parsed;
      } catch {
        snapshotObj = {};
      }
    }

    const sku =
      nonEmptyString(snapshotObj.sku) ??
      nonEmptyString(lead.flagship_sku);
    const modelName =
      nonEmptyString(snapshotObj.model_name) ??
      sku;

    if (!sku || !modelName) continue;

    if (
      checkMcpNegativeIcpInput(
        domain,
        lead.brand_name,
        modelName,
        snapshotObj.merchant_product_url
      ).excluded
    ) {
      continue;
    }

    const kwh = positiveFiniteNumber(
      snapshotObj.rated_energy_kwh ?? snapshotObj.capacity_kwh
    );
    const priceEur = positiveFiniteNumber(snapshotObj.price_eur);
    const eurPerKwh =
      priceEur !== null && kwh !== null && kwh > 0 ? round2(priceEur / kwh) : null;

    const category = inferBatteryCategory(
      snapshotObj.battery_category,
      "ITEM_DPP",
      kwh,
      lead.sub_vertical
    );

    const slug = sku
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const merchantUrl =
      sanitizeMerchantStorefrontUrl(snapshotObj.merchant_product_url) ??
      sanitizeMerchantStorefrontUrl(`https://${domain}/products/${slug || "flagship"}`);
    if (!merchantUrl) continue;

    const matchedLit = litByDomain.get(domain) ?? null;
    const vdeRisks = safeParseJsonArrayLength(
      matchedLit?.vde_4105_plug_play_risk_claims_json
    );

    knownDomains.add(domain);
    items.push({
      model_id: `preview-${domain}-${slug || "sku"}`,
      tenant_id: null,
      domain,
      sub_vertical: lead.sub_vertical,
      gtin14: null,
      sku,
      brand_name: lead.brand_name,
      model_name: modelName,
      battery_category: category,
      chemistry: nonEmptyString(snapshotObj.chemistry),
      rated_energy_kwh: kwh,
      rated_energy_wh: kwh !== null ? Math.round(kwh * 1000) : null,
      nominal_voltage_v: positiveFiniteNumber(snapshotObj.nominal_voltage_v),
      rated_capacity_ah: positiveFiniteNumber(snapshotObj.rated_capacity_ah),
      cycle_life: positiveFiniteNumber(snapshotObj.cycle_life),
      carbon_footprint: null,
      carbon_footprint_performance_class: null,
      missing_reasons: {
        gtin14: "Public storefront preview: GS1 GTIN-14 not yet attested by Economic Operator.",
        carbon_footprint:
          "Public storefront preview: ISO 14067 / Art. 7 carbon footprint not attested; never fabricated.",
      },
      eu_dpp_uri: null,
      bfsg_sec14_accessible_manual_url: null,
      compliance_declarations: {
        eu_doc_ce_status: "UNVERIFIED_OR_MISSING",
        vde_ar_n_4105_2026_03_status:
          vdeRisks > 0
            ? "RISK_CLAIM_DETECTED"
            : category === "LMT_EBIKE"
              ? "NOT_APPLICABLE"
              : "UNVERIFIED",
        bfsg_wcag22_baseline_status:
          Number(lead.wcag_critical_count) === 0 && Number(lead.audit_live_verified) === 1
            ? "AUTOMATED_BASELINE_PASS"
            : Number(lead.wcag_critical_count) > 0
              ? "ISSUES_DETECTED"
              : "UNAUDITED",
        nov2026_ec_registry_ready: false,
        evidentiary_state: "PUBLIC_STOREFRONT_PREVIEW",
      },
      pricing_and_warranty: {
        price_eur: priceEur,
        currency: "EUR",
        eur_per_kwh: eurPerKwh,
        warranty_years: positiveFiniteNumber(snapshotObj.warranty_years),
        availability: normalizeAvailability(snapshotObj.availability),
      },
      direct_storefront_Action: {
        checkout_mode: "REDIRECT_TO_MERCHANT_STOREFRONT",
        label: "Buy on Brand Store",
        merchant_product_url: merchantUrl,
      },
    });
  }

  return {
    optOutDomains,
    negativeIcpTenantIds,
    optedOutTenantIds,
    knownTenantsById,
    knownDomains,
    items,
  };
}

/**
 * Objective formula-driven sort: `eur_per_kwh` ascending (nulls last),
 * tie-breaking on `price_eur` ascending, `brand_name`, and `sku`.
 */
export function sortCatalogItemsByEurPerKwh(
  items: ReadonlyArray<AgenticCatalogItem>
): AgenticCatalogItem[] {
  return [...items].sort((a, b) => {
    const aEpk = a.pricing_and_warranty.eur_per_kwh;
    const bEpk = b.pricing_and_warranty.eur_per_kwh;
    if (aEpk !== null && bEpk !== null && aEpk !== bEpk) {
      return aEpk - bEpk;
    }
    if (aEpk !== null && bEpk === null) return -1;
    if (aEpk === null && bEpk !== null) return 1;

    const aPrice = a.pricing_and_warranty.price_eur;
    const bPrice = b.pricing_and_warranty.price_eur;
    if (aPrice !== null && bPrice !== null && aPrice !== bPrice) {
      return aPrice - bPrice;
    }
    if (aPrice !== null && bPrice === null) return -1;
    if (aPrice === null && bPrice !== null) return 1;

    const brandCmp = a.brand_name.localeCompare(b.brand_name, "en");
    if (brandCmp !== 0) return brandCmp;
    return a.sku.localeCompare(b.sku, "en");
  });
}

function applyNormalizedFilters(
  sourceItems: ReadonlyArray<AgenticCatalogItem>,
  filters: NormalizedAgenticCatalogFilters
): AgenticCatalogItem[] {
  const filtered = sourceItems.filter((item) => {
    if (
      filters.battery_category !== null &&
      item.battery_category !== filters.battery_category
    ) {
      return false;
    }

    if (
      filters.sub_vertical !== null &&
      item.sub_vertical !== filters.sub_vertical
    ) {
      return false;
    }

    if (filters.min_kwh !== null) {
      if (
        item.rated_energy_kwh === null ||
        item.rated_energy_kwh < filters.min_kwh
      ) {
        return false;
      }
    }

    if (filters.max_kwh !== null) {
      if (
        item.rated_energy_kwh === null ||
        item.rated_energy_kwh > filters.max_kwh
      ) {
        return false;
      }
    }

    if (filters.max_price_eur !== null) {
      if (
        item.pricing_and_warranty.price_eur === null ||
        item.pricing_and_warranty.price_eur > filters.max_price_eur
      ) {
        return false;
      }
    }

    if (filters.chemistry !== null) {
      const needle = filters.chemistry.toLowerCase();
      const hay = (item.chemistry ?? "").toLowerCase();
      const matchesLfpAlias =
        (needle === "lifepo4" && hay.includes("lfp")) ||
        (needle === "lfp" && hay.includes("lifepo4"));
      if (!hay.includes(needle) && !matchesLfpAlias) {
        return false;
      }
    }

    if (filters.require_vde_4105) {
      if (
        item.compliance_declarations.vde_ar_n_4105_2026_03_status !==
        "VERIFIED_COMPLIANT"
      ) {
        return false;
      }
    }

    if (filters.require_verified_dpp) {
      if (
        item.compliance_declarations.evidentiary_state !==
          "OPERATOR_ATTESTED_RECORD" ||
        !item.gtin14 ||
        !item.eu_dpp_uri ||
        !item.eu_dpp_uri.startsWith("https://")
      ) {
        return false;
      }
    }

    if (filters.domain_filter !== null) {
      const target = filters.domain_filter.toLowerCase();
      const domMatch =
        item.domain === target ||
        item.domain === stripDppSubdomainPrefix(target) ||
        item.tenant_id?.toLowerCase() === target;
      if (!domMatch) {
        return false;
      }
    }

    if (filters.text_query !== null) {
      const q = filters.text_query.toLowerCase();
      const combined =
        `${item.brand_name} ${item.model_name} ${item.sku} ${item.domain} ${item.chemistry ?? ""}`.toLowerCase();
      if (!combined.includes(q)) {
        return false;
      }
    }

    return true;
  });

  return sortCatalogItemsByEurPerKwh(filtered);
}

function parseAndValidateCatalogFilters(raw: unknown): {
  ok: boolean;
  code:
    | "OK"
    | "NEGATIVE_ICP_EXCLUDED"
    | "INVALID_FILTERS"
    | "IN_CHAT_CHECKOUT_FORBIDDEN";
  error: string | null;
  filters: NormalizedAgenticCatalogFilters;
} {
  const emptyFilters: NormalizedAgenticCatalogFilters = {
    battery_category: null,
    sub_vertical: null,
    min_kwh: null,
    max_kwh: null,
    max_price_eur: null,
    chemistry: null,
    require_vde_4105: false,
    require_verified_dpp: false,
    domain_filter: null,
    text_query: null,
  };

  if (raw === undefined || raw === null) {
    return { ok: true, code: "OK", error: null, filters: emptyFilters };
  }

  if (!isPlainObject(raw)) {
    return {
      ok: false,
      code: "INVALID_FILTERS",
      error: "Expected filter arguments object.",
      filters: emptyFilters,
    };
  }

  // Enforce strict "Discover in AI, Buy on Site" boundary + Negative ICP check on all inputs
  for (const [key, val] of Object.entries(raw)) {
    if (FORBIDDEN_CHECKOUT_PARAM_RE.test(key)) {
      return {
        ok: false,
        code: "IN_CHAT_CHECKOUT_FORBIDDEN",
        error:
          "In-chat checkout and payment parameters are prohibited. SiteReady AI strictly enforces 'Discover in AI, Buy on Brand Storefront' via direct HTTPS merchant redirects.",
        filters: emptyFilters,
      };
    }
    if (!ALLOWED_MCP_FILTER_KEYS.has(key)) {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: `Unsupported filter property "${key}".`,
        filters: emptyFilters,
      };
    }
    if (typeof val === "string") {
      const icp: NegativeIcpGuardResult = checkMcpNegativeIcpInput(val);
      if (icp.excluded) {
        return {
          ok: false,
          code: "NEGATIVE_ICP_EXCLUDED",
          error: icp.reason,
          filters: emptyFilters,
        };
      }
    }
  }

  const normalized: NormalizedAgenticCatalogFilters = { ...emptyFilters };

  if (raw.category !== undefined) {
    if (typeof raw.category !== "string") {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "category must be a string.",
        filters: emptyFilters,
      };
    }
    const upper = raw.category.trim().toUpperCase();
    if (
      upper === "LMT_EBIKE" ||
      upper === "INDUSTRIAL_OVER_2KWH" ||
      upper === "PORTABLE_UNDER_2KWH"
    ) {
      normalized.battery_category = upper;
    } else if (
      upper === "BALCONY_STORAGE" ||
      upper === "EBIKE" ||
      upper === "PORTABLE_POWER"
    ) {
      normalized.sub_vertical = upper;
    } else {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: `Unsupported category "${raw.category}". Expected LMT_EBIKE, INDUSTRIAL_OVER_2KWH, PORTABLE_UNDER_2KWH, BALCONY_STORAGE, EBIKE, or PORTABLE_POWER.`,
        filters: emptyFilters,
      };
    }
  }

  if (raw.sub_vertical !== undefined) {
    if (typeof raw.sub_vertical !== "string") {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "sub_vertical must be a string.",
        filters: emptyFilters,
      };
    }
    const upper = raw.sub_vertical.trim().toUpperCase();
    if (
      upper === "BALCONY_STORAGE" ||
      upper === "EBIKE" ||
      upper === "PORTABLE_POWER"
    ) {
      normalized.sub_vertical = upper;
    } else {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: `Unsupported sub_vertical "${raw.sub_vertical}". Expected BALCONY_STORAGE, EBIKE, or PORTABLE_POWER.`,
        filters: emptyFilters,
      };
    }
  }

  if (raw.min_kwh !== undefined) {
    const val = nonNegativeFiniteNumber(raw.min_kwh);
    if (val === null) {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "min_kwh must be a finite non-negative number.",
        filters: emptyFilters,
      };
    }
    normalized.min_kwh = val;
  }

  if (raw.max_kwh !== undefined) {
    const val = nonNegativeFiniteNumber(raw.max_kwh);
    if (val === null) {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "max_kwh must be a finite non-negative number.",
        filters: emptyFilters,
      };
    }
    normalized.max_kwh = val;
  }

  if (
    normalized.min_kwh !== null &&
    normalized.max_kwh !== null &&
    normalized.min_kwh > normalized.max_kwh
  ) {
    return {
      ok: false,
      code: "INVALID_FILTERS",
      error: "min_kwh cannot exceed max_kwh.",
      filters: emptyFilters,
    };
  }

  if (raw.max_price_eur !== undefined) {
    const val = positiveFiniteNumber(raw.max_price_eur);
    if (val === null) {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "max_price_eur must be a positive number.",
        filters: emptyFilters,
      };
    }
    normalized.max_price_eur = val;
  }

  if (raw.chemistry !== undefined) {
    const str = nonEmptyString(raw.chemistry);
    if (!str || str.length > 64) {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "chemistry must be a non-empty string up to 64 characters.",
        filters: emptyFilters,
      };
    }
    normalized.chemistry = str;
  }

  if (raw.require_vde_4105 !== undefined) {
    if (typeof raw.require_vde_4105 !== "boolean") {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "require_vde_4105 must be a boolean.",
        filters: emptyFilters,
      };
    }
    normalized.require_vde_4105 = raw.require_vde_4105;
  }

  if (raw.require_verified_dpp !== undefined) {
    if (typeof raw.require_verified_dpp !== "boolean") {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "require_verified_dpp must be a boolean.",
        filters: emptyFilters,
      };
    }
    normalized.require_verified_dpp = raw.require_verified_dpp;
  }

  const domainInput =
    nonEmptyString(raw.tenant_or_domain) ?? nonEmptyString(raw.brand_or_domain);
  if (domainInput) {
    const maybeDomain = normalizeRegistrableOrMerchantDomain(domainInput);
    normalized.domain_filter = maybeDomain ?? domainInput.toLowerCase();
  }

  if (raw.query !== undefined) {
    const q = nonEmptyString(raw.query);
    if (!q || q.length > 120) {
      return {
        ok: false,
        code: "INVALID_FILTERS",
        error: "query must be a non-empty string up to 120 characters.",
        filters: emptyFilters,
      };
    }
    normalized.text_query = q;
  }

  return { ok: true, code: "OK", error: null, filters: normalized };
}

/**
 * Multi-brand deterministic Agentic Hardware Catalog query against `DB_EU`.
 * Filters by `category` / `sub_vertical`, `min_kwh`, `max_kwh`, `max_price_eur`,
 * `chemistry`, `require_vde_4105`, `require_verified_dpp`, excludes Negative ICP
 * & `gtm_public_optouts`, and sorts objectively by `eur_per_kwh` ascending.
 */
export async function queryAgenticHardwareCatalog(
  db: D1DatabaseLike | null | undefined,
  rawFilters: AgenticCatalogQueryFilters = {},
  options?: {
    origin?: string;
    allowReferenceFallback?: boolean;
  }
): Promise<AgenticCatalogQueryResult> {
  const parsed = parseAndValidateCatalogFilters(rawFilters);
  const appOrigin = (options?.origin?.trim() || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

  if (!parsed.ok) {
    return {
      ok: false,
      code: parsed.code,
      error: parsed.error,
      protocol: "siteready-agentic-ucp/2026-12",
      commerce_architecture: {
        mode: "DISCOVER_IN_AI_BUY_ON_MERCHANT_SITE",
        in_chat_checkout_supported: false,
        checkout_execution: "REDIRECT_TO_MERCHANT_STOREFRONT",
      },
      catalog_source: "NONE",
      is_reference_fallback: false,
      reference_architecture_notice: null,
      filters_applied: parsed.filters,
      total: 0,
      items: [],
      metadata: {
        jurisdiction: "weur",
        wcag_automated_coverage_disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
        byoc_liability_boundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
      },
    };
  }

  let liveItems: AgenticCatalogItem[] = [];
  if (db) {
    const snapshot = await loadCompiledCatalogFromDb(db, appOrigin);
    // Double-check domain_filter against gtm_public_optouts
    if (
      parsed.filters.domain_filter &&
      (isDomainOptedOut(parsed.filters.domain_filter, snapshot.optOutDomains) ||
        snapshot.optedOutTenantIds.has(parsed.filters.domain_filter))
    ) {
      liveItems = [];
    } else if (
      parsed.filters.domain_filter &&
      snapshot.negativeIcpTenantIds.has(parsed.filters.domain_filter)
    ) {
      return {
        ok: false,
        code: "NEGATIVE_ICP_EXCLUDED",
        error:
          "Negative ICP enterprise exclusion: SiteReady AI exclusively serves SMB and Mid-Market EU-exporting D2C brands and agile OEMs.",
        protocol: "siteready-agentic-ucp/2026-12",
        commerce_architecture: {
          mode: "DISCOVER_IN_AI_BUY_ON_MERCHANT_SITE",
          in_chat_checkout_supported: false,
          checkout_execution: "REDIRECT_TO_MERCHANT_STOREFRONT",
        },
        catalog_source: "NONE",
        is_reference_fallback: false,
        reference_architecture_notice: null,
        filters_applied: parsed.filters,
        total: 0,
        items: [],
        metadata: {
          jurisdiction: "weur",
          wcag_automated_coverage_disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
          byoc_liability_boundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
        },
      };
    } else {
      liveItems = applyNormalizedFilters(snapshot.items, parsed.filters);
    }
  }

  if (liveItems.length > 0 || !options?.allowReferenceFallback) {
    return {
      ok: true,
      code: "OK",
      error: null,
      protocol: "siteready-agentic-ucp/2026-12",
      commerce_architecture: {
        mode: "DISCOVER_IN_AI_BUY_ON_MERCHANT_SITE",
        in_chat_checkout_supported: false,
        checkout_execution: "REDIRECT_TO_MERCHANT_STOREFRONT",
      },
      catalog_source: "DB_EU_LIVE_REGISTRY",
      is_reference_fallback: false,
      reference_architecture_notice: null,
      filters_applied: parsed.filters,
      total: liveItems.length,
      items: liveItems,
      metadata: {
        jurisdiction: "weur",
        wcag_automated_coverage_disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
        byoc_liability_boundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
      },
    };
  }

  // Fallback to verified SMB reference catalog when DB_EU has no matching rows yet
  const fallbackItems = applyNormalizedFilters(
    VERIFIED_SMB_REFERENCE_CATALOG,
    parsed.filters
  );

  return {
    ok: true,
    code: "OK",
    error: null,
    protocol: "siteready-agentic-ucp/2026-12",
    commerce_architecture: {
      mode: "DISCOVER_IN_AI_BUY_ON_MERCHANT_SITE",
      in_chat_checkout_supported: false,
      checkout_execution: "REDIRECT_TO_MERCHANT_STOREFRONT",
    },
    catalog_source: "VERIFIED_SMB_REFERENCE_FALLBACK",
    is_reference_fallback: true,
    reference_architecture_notice: REFERENCE_FALLBACK_ARCHITECTURE_NOTICE,
    filters_applied: parsed.filters,
    total: fallbackItems.length,
    items: fallbackItems,
    metadata: {
      jurisdiction: "weur",
      wcag_automated_coverage_disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
      byoc_liability_boundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
    },
  };
}

/**
 * Compiles the single-tenant or single-domain Agentic Product Discovery Feed
 * for `GET /api/public/agent-catalog/[tenant_or_domain]`.
 */
export async function compileTenantOrDomainAgentCatalog(
  db: D1DatabaseLike,
  rawTenantOrDomain: string,
  options?: { origin?: string }
): Promise<CompileTenantCatalogOutcome> {
  const appOrigin = (options?.origin?.trim() || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

  let decoded = rawTenantOrDomain;
  try {
    decoded = decodeURIComponent(rawTenantOrDomain);
  } catch {
    return {
      status: "INVALID_TARGET",
      reason: "Malformed URL-encoded tenant_or_domain parameter.",
    };
  }

  const trimmed = decoded.trim();
  if (!trimmed || trimmed.length > 253) {
    return {
      status: "INVALID_TARGET",
      reason: "tenant_or_domain parameter must be non-empty.",
    };
  }

  // 1. Synchronous Negative ICP Gate (<1ms)
  const icpCheck = checkMcpNegativeIcpInput(trimmed);
  if (icpCheck.excluded) {
    return {
      status: "NEGATIVE_ICP_EXCLUDED",
      reason:
        icpCheck.reason ??
        "Negative ICP enterprise exclusion: Tier-1 listed or unicorn hardware enterprises are excluded.",
    };
  }

  const normalizedDomainCandidate = trimmed.includes(".")
    ? normalizeRegistrableOrMerchantDomain(trimmed)
    : null;

  if (trimmed.includes(".") && !normalizedDomainCandidate) {
    return {
      status: "INVALID_TARGET",
      reason: "Invalid, non-public, or private/SSRF hostname parameter.",
    };
  }

  if (!trimmed.includes(".") && !SAFE_TENANT_ID_RE.test(trimmed)) {
    return {
      status: "INVALID_TARGET",
      reason: "Invalid tenant identifier format.",
    };
  }

  const snapshot = await loadCompiledCatalogFromDb(db, appOrigin);

  // 2. Check if tenant_id belonged to a Negative ICP row in DB_EU
  if (snapshot.negativeIcpTenantIds.has(trimmed)) {
    return {
      status: "NEGATIVE_ICP_EXCLUDED",
      reason:
        "Negative ICP enterprise exclusion: SiteReady AI exclusively serves SMB and Mid-Market EU-exporting D2C brands and agile OEMs.",
    };
  }

  // 3. Check Safe-Harbor Opt-Out (`gtm_public_optouts`)
  if (
    (normalizedDomainCandidate &&
      isDomainOptedOut(normalizedDomainCandidate, snapshot.optOutDomains)) ||
    snapshot.optedOutTenantIds.has(trimmed)
  ) {
    return {
      status: "OPTED_OUT",
      reason: "Domain has opted out of public SiteReady AI feeds or is unavailable.",
    };
  }

  const strippedTargetDomain = normalizedDomainCandidate
    ? stripDppSubdomainPrefix(normalizedDomainCandidate)
    : null;

  const matchedItems = sortCatalogItemsByEurPerKwh(
    snapshot.items.filter((item) => {
      if (item.tenant_id === trimmed) return true;
      if (
        normalizedDomainCandidate &&
        (item.domain === normalizedDomainCandidate ||
          item.domain === strippedTargetDomain)
      ) {
        return true;
      }
      return false;
    })
  );

  if (matchedItems.length === 0) {
    return {
      status: "NOT_FOUND",
      reason: "No verified SMB agentic product catalog found for this tenant or domain.",
    };
  }

  const primaryItem = matchedItems[0]!;
  const resolvedDomain = primaryItem.domain;
  const tenantId = primaryItem.tenant_id;
  const brandName = primaryItem.brand_name;
  const encodedSlug = encodeURIComponent(normalizedDomainCandidate ?? trimmed);
  const feedJsonUrl = `${appOrigin}/api/public/agent-catalog/${encodedSlug}`;

  const feed: AgenticCatalogFeedEnvelope = {
    ok: true,
    schema_version: "siteready-agentic-catalog/2026-12",
    protocol_compatibility: [
      "shopify-ucp/2026-01",
      "modelcontextprotocol/2025-06-18",
      "schema.org/Product+EnergyConsumptionDetails",
    ],
    commerce_architecture: {
      mode: "DISCOVER_IN_AI_BUY_ON_MERCHANT_SITE",
      in_chat_checkout_supported: false,
      checkout_execution: "REDIRECT_TO_MERCHANT_STOREFRONT",
    },
    tenant_or_domain: normalizedDomainCandidate ?? trimmed,
    resolved_domain: resolvedDomain,
    tenant_id: tenantId,
    brand_name: brandName,
    generated_at: new Date().toISOString(),
    feed_urls: {
      json_url: feedJsonUrl,
      jsonld_url: `${feedJsonUrl}?format=jsonld`,
    },
    total_products: matchedItems.length,
    products: matchedItems,
    items: matchedItems,
    metadata: {
      jurisdiction: "weur",
      regulation: "Regulation (EU) 2023/1542 & German BFSG (§14 / Anlage 3)",
      wcag_automated_coverage_disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
      byoc_liability_boundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
      truthfulness_disclosure: TRUTHFULNESS_LAB_METRICS_DISCLOSURE,
    },
  };

  return { status: "OK", feed };
}

/**
 * Builds a Schema.org `@graph` JSON-LD document combining:
 * - `DataCatalog` (feed provenance + ~35% automated WCAG 2.2 AA & BYOC liability disclosures)
 * - `Product` + `EnergyConsumptionDetails` + `Offer` + `PropertyValue` + `BuyAction`
 */
export function buildAgenticCatalogJsonLdGraph(
  feed: AgenticCatalogFeedEnvelope
): Record<string, unknown> {
  const graphNodes: Array<Record<string, unknown>> = [
    {
      "@type": "DataCatalog",
      "@id": `${feed.feed_urls.jsonld_url}#catalog`,
      name: `${feed.brand_name} — Agentic EU Hardware & Battery DPP Discovery Feed`,
      url: feed.feed_urls.json_url,
      dateModified: feed.generated_at,
      description: `${WCAG_COVERAGE_AND_LEGAL_DISCLAIMER} ${BYOC_LIABILITY_BOUNDARY_DISCLOSURE}`,
      publisher: {
        "@type": "Organization",
        name: "SiteReady AI",
        url: DEFAULT_SITE_ORIGIN,
      },
    },
  ];

  for (const item of feed.products) {
    const productBaseId = `${item.direct_storefront_Action.merchant_product_url}#${encodeURIComponent(item.sku)}`;
    const energyDetailsId = `${productBaseId}-energy`;
    const offerId = `${productBaseId}-offer`;

    const availabilityUri =
      item.pricing_and_warranty.availability === "OUT_OF_STOCK"
        ? "https://schema.org/OutOfStock"
        : item.pricing_and_warranty.availability === "PREORDER"
          ? "https://schema.org/PreOrder"
          : "https://schema.org/InStock";

    const propertyValues: Array<Record<string, unknown>> = [
      {
        "@type": "PropertyValue",
        propertyID: "battery_category",
        name: "EU Battery Regulation Category",
        value: item.battery_category,
      },
      {
        "@type": "PropertyValue",
        propertyID: "evidentiary_state",
        name: "Evidentiary Compliance State",
        value: item.compliance_declarations.evidentiary_state,
      },
      {
        "@type": "PropertyValue",
        propertyID: "vde_ar_n_4105_2026_03_status",
        name: "VDE-AR-N 4105 (2026-03) Status",
        value: item.compliance_declarations.vde_ar_n_4105_2026_03_status,
      },
      {
        "@type": "PropertyValue",
        propertyID: "eu_doc_ce_status",
        name: "EU Declaration of Conformity (CE) Status",
        value: item.compliance_declarations.eu_doc_ce_status,
      },
      {
        "@type": "PropertyValue",
        propertyID: "bfsg_wcag22_baseline_status",
        name: "German BFSG / WCAG 2.2 AA Automated Baseline",
        value: item.compliance_declarations.bfsg_wcag22_baseline_status,
      },
    ];

    if (item.chemistry !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "chemistry",
        name: "Cell Chemistry",
        value: item.chemistry,
      });
    }
    if (item.rated_energy_kwh !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "rated_energy_kwh",
        name: "Rated Energy Capacity",
        value: item.rated_energy_kwh,
        unitCode: "KWH",
      });
    }
    if (item.rated_energy_wh !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "rated_energy_wh",
        name: "Rated Energy (Wh)",
        value: item.rated_energy_wh,
        unitCode: "WHR",
      });
    }
    if (item.nominal_voltage_v !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "nominal_voltage_v",
        name: "Nominal Voltage",
        value: item.nominal_voltage_v,
        unitCode: "VLT",
      });
    }
    if (item.rated_capacity_ah !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "rated_capacity_ah",
        name: "Rated Capacity (Ah)",
        value: item.rated_capacity_ah,
        unitCode: "AMH",
      });
    }
    if (item.cycle_life !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "cycle_life",
        name: "Expected Cycle Life",
        value: item.cycle_life,
      });
    }
    if (item.pricing_and_warranty.eur_per_kwh !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "eur_per_kwh",
        name: "Price per kWh (EUR/kWh)",
        value: item.pricing_and_warranty.eur_per_kwh,
        unitText: "EUR/kWh",
      });
    }
    if (item.pricing_and_warranty.warranty_years !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "warranty_years",
        name: "Manufacturer Warranty (Years)",
        value: item.pricing_and_warranty.warranty_years,
        unitCode: "ANN",
      });
    }
    if (item.eu_dpp_uri !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "eu_dpp_uri",
        name: "Regulation (EU) 2023/1542 GS1 Digital Link DPP URI",
        value: item.eu_dpp_uri,
      });
    }
    if (item.bfsg_sec14_accessible_manual_url !== null) {
      propertyValues.push({
        "@type": "PropertyValue",
        propertyID: "bfsg_sec14_accessible_manual_url",
        name: "German § 14 BFSG Accessible Product Manual URL",
        value: item.bfsg_sec14_accessible_manual_url,
      });
    }

    const energyConsumptionNode: Record<string, unknown> = {
      "@type": "EnergyConsumptionDetails",
      "@id": energyDetailsId,
      energyEfficiencyScaleMin: "G",
      energyEfficiencyScaleMax: "A",
      ...(item.carbon_footprint_performance_class
        ? {
            hasEnergyEfficiencyCategory: item.carbon_footprint_performance_class,
          }
        : {}),
      additionalProperty: [
        ...(item.rated_energy_kwh !== null
          ? [
              {
                "@type": "PropertyValue",
                propertyID: "rated_energy_kwh",
                name: "Rated Energy Capacity (kWh)",
                value: item.rated_energy_kwh,
                unitCode: "KWH",
              },
            ]
          : []),
        ...(item.rated_energy_wh !== null
          ? [
              {
                "@type": "PropertyValue",
                propertyID: "rated_energy_wh",
                name: "Rated Energy Capacity (Wh)",
                value: item.rated_energy_wh,
                unitCode: "WHR",
              },
            ]
          : []),
      ],
    };

    const offerNode: Record<string, unknown> = {
      "@type": "Offer",
      "@id": offerId,
      url: item.direct_storefront_Action.merchant_product_url,
      priceCurrency: "EUR",
      ...(item.pricing_and_warranty.price_eur !== null
        ? { price: item.pricing_and_warranty.price_eur.toFixed(2) }
        : {}),
      availability: availabilityUri,
      seller: {
        "@type": "Organization",
        name: item.brand_name,
      },
    };

    const productNode: Record<string, unknown> = {
      "@type": "Product",
      "@id": productBaseId,
      name: `${item.brand_name} ${item.model_name}`,
      sku: item.sku,
      ...(item.gtin14 ? { gtin14: item.gtin14 } : {}),
      category: item.battery_category,
      url: item.direct_storefront_Action.merchant_product_url,
      ...(item.eu_dpp_uri ? { sameAs: [item.eu_dpp_uri] } : {}),
      brand: {
        "@type": "Brand",
        name: item.brand_name,
      },
      hasEnergyConsumptionDetails: energyConsumptionNode,
      offers: offerNode,
      additionalProperty: propertyValues,
      potentialAction: {
        "@type": "BuyAction",
        name: item.direct_storefront_Action.label,
        target: item.direct_storefront_Action.merchant_product_url,
      },
    };

    graphNodes.push(productNode, energyConsumptionNode);
  }

  return {
    "@context": "https://schema.org",
    "@graph": graphNodes,
  };
}

// ============================================================================
// MCP Tool Definition & Handler: `query_agentic_hardware_catalog`
// ============================================================================

export const QUERY_AGENTIC_HARDWARE_CATALOG_TOOL = {
  name: "query_agentic_hardware_catalog",
  description:
    "Query EU-exporting SMB & Mid-Market battery, >2kWh balcony energy storage, and 36V/48V LMT E-bike hardware discovery feeds (UCP / MCP read-only catalog). Filters by sub_vertical (BALCONY_STORAGE | EBIKE | PORTABLE_POWER), battery category, kWh capacity range, max EUR price, cell chemistry (e.g. LiFePO4), VDE-AR-N 4105 (2026-03) grid compliance, and verified Regulation (EU) 2023/1542 GS1 Digital Link DPP status, sorted objectively by EUR/kWh ascending with direct merchant storefront 'Buy on Brand Store' HTTPS URLs.",
  inputSchema: {
    type: "object",
    properties: {
      sub_vertical: {
        type: "string",
        enum: ["BALCONY_STORAGE", "EBIKE", "PORTABLE_POWER"],
        description:
          "Optional vertical filter: BALCONY_STORAGE (>2kWh balcony/home storage), EBIKE (LMT traction packs), or PORTABLE_POWER (<=2kWh portable stations).",
      },
      category: {
        type: "string",
        enum: [
          "LMT_EBIKE",
          "INDUSTRIAL_OVER_2KWH",
          "PORTABLE_UNDER_2KWH",
          "BALCONY_STORAGE",
          "EBIKE",
          "PORTABLE_POWER",
        ],
        description:
          "Optional EU Battery Regulation category (LMT_EBIKE | INDUSTRIAL_OVER_2KWH | PORTABLE_UNDER_2KWH) or vertical alias.",
      },
      min_kwh: {
        type: "number",
        minimum: 0,
        description: "Optional minimum rated battery energy capacity in kWh (e.g. 2.0).",
      },
      max_kwh: {
        type: "number",
        minimum: 0,
        description: "Optional maximum rated battery energy capacity in kWh.",
      },
      max_price_eur: {
        type: "number",
        minimum: 0,
        description: "Optional maximum merchant storefront price in EUR.",
      },
      chemistry: {
        type: "string",
        description:
          "Optional case-insensitive cell chemistry filter (e.g. 'LiFePO4', 'LFP', 'NMC').",
      },
      require_vde_4105: {
        type: "boolean",
        description:
          "When true, retains strictly models with verified VDE-AR-N 4105 (2026-03) compliance.",
      },
      require_verified_dpp: {
        type: "boolean",
        description:
          "When true, retains strictly OPERATOR_ATTESTED_RECORD models with valid 14-digit GS1 GTIN and HTTPS EU Battery DPP URI.",
      },
      tenant_or_domain: {
        type: "string",
        description: "Optional SMB merchant storefront domain or SiteReady tenant_id.",
      },
      brand_or_domain: {
        type: "string",
        description: "Optional SMB brand or domain filter (Negative ICP giants excluded).",
      },
      query: {
        type: "string",
        description: "Optional free-text search across SMB brand, model, SKU, or chemistry.",
      },
    },
    additionalProperties: false,
  },
  annotations: {
    title: "Query EU-Verified SMB Battery & E-Bike Hardware Catalog (UCP / MCP)",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
} as const;

/**
 * Executes `query_agentic_hardware_catalog` for stateless MCP JSON-RPC callers.
 * Automatically falls back to the clearly labeled SMB reference architecture catalog
 * when `DB_EU` has no matching rows yet (unless `options.disableReferenceFallback` is set).
 */
export async function executeQueryAgenticHardwareCatalogMcpTool(
  rawArgs: unknown = {},
  options?: ExecuteQueryAgenticHardwareCatalogOptions
): Promise<ExecuteQueryAgenticHardwareCatalogResult> {
  const normalizedArgs =
    rawArgs === undefined || rawArgs === null ? {} : rawArgs;

  // Validate inputs synchronously before touching D1 bindings
  const precheck = parseAndValidateCatalogFilters(normalizedArgs);
  if (!precheck.ok) {
    const errPayload = {
      ok: false,
      code: precheck.code,
      errorCode: precheck.code,
      error: precheck.error,
      target_icp: "SMB_MID_MARKET_EU_EXPORTERS_ONLY",
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(errPayload, null, 2) }],
      structuredContent: errPayload,
      items: [],
      total: 0,
    };
  }

  let db: D1DatabaseLike | null = options?.db ?? options?.env?.DB_EU ?? null;
  let appOrigin = options?.origin?.trim() || DEFAULT_SITE_ORIGIN;

  if (!db) {
    try {
      const resolvedEnv = await resolveDppEnv(options?.env);
      db = resolvedEnv.DB_EU;
      if (!options?.origin && resolvedEnv.APP_URL?.trim()) {
        appOrigin = resolvedEnv.APP_URL.trim();
      }
    } catch {
      db = null;
    }
  }

  const result = await queryAgenticHardwareCatalog(
    db,
    normalizedArgs as AgenticCatalogQueryFilters,
    {
      origin: appOrigin,
      allowReferenceFallback: options?.disableReferenceFallback !== true,
    }
  );

  if (!result.ok) {
    const errPayload = {
      ok: false,
      code: result.code,
      errorCode: result.code,
      error: result.error,
      target_icp: "SMB_MID_MARKET_EU_EXPORTERS_ONLY",
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(errPayload, null, 2) }],
      structuredContent: errPayload,
      items: [],
      total: 0,
    };
  }

  const structuredPayload: Record<string, unknown> = {
    ok: true,
    protocol: result.protocol,
    commerce_architecture: result.commerce_architecture,
    catalog_source: result.catalog_source,
    is_reference_fallback: result.is_reference_fallback,
    ...(result.reference_architecture_notice
      ? { reference_architecture_notice: result.reference_architecture_notice }
      : {}),
    sort_order: "eur_per_kwh_asc",
    filters_applied: result.filters_applied,
    total: result.total,
    items: result.items,
    metadata: result.metadata,
  };

  return {
    isError: false,
    content: [
      {
        type: "text",
        text: JSON.stringify(structuredPayload, null, 2),
      },
    ],
    structuredContent: structuredPayload,
    items: result.items,
    total: result.total,
  };
}
