import { z } from "zod";

/**
 * Regulation (EU) 2023/1542 — EU Battery Regulation
 * Annex VI (QR Label & General Information) & Annex XIII (Battery Passport 3-Tier Access)
 *
 * Shared deterministic schema locked in Phase 0 across:
 * - Agent A: GS1 Digital Link public/RBAC views & VIES gate
 * - Agent B: Gemini multimodal PDF extractor & Trilingual Engineer Workspace
 * - Agent C: Creem 5-SKU upgrade handler & verified-dpp-feed API
 * - Agent D: 3-Cut SMB diagnostic preview & MCP search_verified_eu_energy_skus tool
 */

export const VisibilityTierSchema = z.enum([
  "PUBLIC",
  "LEGITIMATE_INTEREST",
  "AUTHORITY",
]);
export type VisibilityTier = z.infer<typeof VisibilityTierSchema>;

export const RegulatoryModeSchema = z.enum(["ITEM_DPP", "BATCH_QR"]);
export type RegulatoryMode = z.infer<typeof RegulatoryModeSchema>;

export const PassportStatusSchema = z.enum(["LOCKED_PRE_SHIPMENT", "PUBLISHED"]);
export type PassportStatus = z.infer<typeof PassportStatusSchema>;

export const BatteryCategorySchema = z.enum([
  "LMT_EBIKE",
  "INDUSTRIAL_OVER_2KWH",
  "PORTABLE_UNDER_2KWH",
  "SLI",
]);
export type BatteryCategory = z.infer<typeof BatteryCategorySchema>;

export const LifecycleStatusSchema = z.enum([
  "ORIGINAL",
  "REPURPOSED",
  "REUSED",
  "REMANUFACTURED",
  "WASTE",
]);
export type LifecycleStatus = z.infer<typeof LifecycleStatusSchema>;

export const HttpsVaultUrlSchema = z
  .string()
  .url()
  .refine((u) => u.startsWith("https://"), {
    message: "external_vault_url must use https://",
  });

/**
 * Standard tracked Annex VI / Annex XIII field with provenance, confidence, and operator sign-off.
 */
export function createDppFieldSchema<T extends z.ZodTypeAny>(
  valueSchema: T,
  fixedTier: VisibilityTier
) {
  return z.object({
    value: valueSchema.nullable(),
    visibility_tier: z.literal(fixedTier),
    confidence_score: z.number().min(0).max(1).nullable(),
    missing_reason: z.string().min(1).nullable(),
    operator_confirmed: z.boolean(),
  });
}

/**
 * Document-capable slot for LEGITIMATE_INTEREST and AUTHORITY tiers supporting
 * NDA-bound OEMs via `external_vault_url`.
 */
export function createDppDocumentFieldSchema<T extends z.ZodTypeAny>(
  valueSchema: T,
  fixedTier: "LEGITIMATE_INTEREST" | "AUTHORITY"
) {
  return z.object({
    value: valueSchema.nullable(),
    visibility_tier: z.literal(fixedTier),
    confidence_score: z.number().min(0).max(1).nullable(),
    missing_reason: z.string().min(1).nullable(),
    operator_confirmed: z.boolean(),
    external_vault_url: HttpsVaultUrlSchema.nullable().optional(),
  });
}

export const ConsumerQuickCardValueSchema = z.object({
  warranty_url: z.string().url(),
  compatible_inverters_or_chargers: z.string().min(1),
  expected_lifetime_years: z.number().positive(),
});

export const RecycledContentSharesValueSchema = z.object({
  cobalt_pct: z.number().min(0).max(100),
  lead_pct: z.number().min(0).max(100),
  lithium_pct: z.number().min(0).max(100),
  nickel_pct: z.number().min(0).max(100),
});

export const ExpectedCycleLifeValueSchema = z.object({
  cycles: z.number().int().positive(),
  reference_test: z.string().min(1),
  capacity_retention_pct: z.number().min(1).max(100),
});

export const DisassemblyValueSchema = z.object({
  part_catalog_summary: z.string().min(1),
  tool_sequence: z.string().min(1),
  diagram_svg_or_ref: z.string().min(1),
});

export const PublicTierFieldsSchema = z.object({
  manufacturer_identification: createDppFieldSchema(z.string().min(1), "PUBLIC"),
  manufacturing_place_and_date: createDppFieldSchema(z.string().min(1), "PUBLIC"),
  battery_mass_kg: createDppFieldSchema(z.number().positive(), "PUBLIC"),
  rated_capacity_ah: createDppFieldSchema(z.number().positive(), "PUBLIC"),
  energy_capacity_kwh: createDppFieldSchema(z.number().positive(), "PUBLIC"),
  nominal_voltage_v: createDppFieldSchema(z.number().positive(), "PUBLIC"),
  chemistry: createDppFieldSchema(z.string().min(1), "PUBLIC"),
  hazardous_substances: createDppFieldSchema(z.string().min(1), "PUBLIC"),
  extinguishing_agent: createDppFieldSchema(z.string().min(1), "PUBLIC"),
  critical_raw_materials: createDppFieldSchema(z.string().min(1), "PUBLIC"),
  separate_collection_and_return_info: createDppFieldSchema(z.string().min(1), "PUBLIC"),
  warranty_and_compatibility_summary: createDppFieldSchema(ConsumerQuickCardValueSchema, "PUBLIC"),
  eu_declaration_of_conformity_url: createDppFieldSchema(z.string().url(), "PUBLIC"),
  // Mandatory for ITEM_DPP (>2kWh & LMT E-bikes under Art. 77 / Annex XIII); optional for BATCH_QR (<=2kWh)
  carbon_footprint_kg_co2e_per_kwh: createDppFieldSchema(z.number().nonnegative(), "PUBLIC"),
  carbon_footprint_performance_class: createDppFieldSchema(z.string().min(1), "PUBLIC"),
  recycled_content_shares_pct: createDppFieldSchema(RecycledContentSharesValueSchema, "PUBLIC"),
  expected_cycle_life: createDppFieldSchema(ExpectedCycleLifeValueSchema, "PUBLIC"),
});

export const LegitimateInterestTierFieldsSchema = z.object({
  detailed_composition_bom: createDppDocumentFieldSchema(
    z.string().min(1),
    "LEGITIMATE_INTEREST"
  ),
  disassembly_and_part_numbers: createDppDocumentFieldSchema(
    DisassemblyValueSchema,
    "LEGITIMATE_INTEREST"
  ),
  safety_measures_for_disassembly: createDppDocumentFieldSchema(
    z.string().min(1),
    "LEGITIMATE_INTEREST"
  ),
});

export const AuthorityTierFieldsSchema = z.object({
  test_reports_compliance_proof: createDppDocumentFieldSchema(z.string().min(1), "AUTHORITY"),
});

export const BatteryPassportSchema = z.object({
  schema_version: z.literal("eu-2023-1542-v1").default("eu-2023-1542-v1"),
  model_id: z.string().min(1),
  tenant_id: z.string().min(1),
  gtin14: z.string().regex(/^\d{14}$/, "gtin14 must be a canonical 14-digit GTIN"),
  regulatory_mode: RegulatoryModeSchema,
  battery_category: BatteryCategorySchema,
  status: PassportStatusSchema,
  brand_name: z.string().min(1),
  model_name: z.string().min(1),
  eu_operator_name: z.string().min(1),
  eu_operator_address: z.string().min(1),
  eu_operator_impressum_url: z.string().url(),
  de_store_utm_url: z.string().url().nullable().optional(),
  operator_confirmed: z.boolean(),
  economic_operator_tos_accepted: z.boolean().default(false),
  public_fields: PublicTierFieldsSchema,
  legitimate_interest_fields: LegitimateInterestTierFieldsSchema,
  authority_fields: AuthorityTierFieldsSchema,
});

export type BatteryPassportPayload = z.infer<typeof BatteryPassportSchema>;
export type PublicTierFields = z.infer<typeof PublicTierFieldsSchema>;
export type LegitimateInterestTierFields = z.infer<typeof LegitimateInterestTierFieldsSchema>;
export type AuthorityTierFields = z.infer<typeof AuthorityTierFieldsSchema>;

export const MANDATORY_BATCH_QR_PUBLIC_KEYS = [
  "manufacturer_identification",
  "manufacturing_place_and_date",
  "battery_mass_kg",
  "rated_capacity_ah",
  "energy_capacity_kwh",
  "nominal_voltage_v",
  "chemistry",
  "hazardous_substances",
  "extinguishing_agent",
  "critical_raw_materials",
  "separate_collection_and_return_info",
  "warranty_and_compatibility_summary",
  "eu_declaration_of_conformity_url",
] as const satisfies ReadonlyArray<keyof PublicTierFields>;

export const MANDATORY_ITEM_DPP_PUBLIC_KEYS = [
  ...MANDATORY_BATCH_QR_PUBLIC_KEYS,
  "carbon_footprint_kg_co2e_per_kwh",
  "carbon_footprint_performance_class",
  "recycled_content_shares_pct",
  "expected_cycle_life",
] as const satisfies ReadonlyArray<keyof PublicTierFields>;

export const MANDATORY_ITEM_DPP_RESTRICTED_KEYS = [
  "detailed_composition_bom",
  "disassembly_and_part_numbers",
  "safety_measures_for_disassembly",
] as const satisfies ReadonlyArray<keyof LegitimateInterestTierFields>;

export const MANDATORY_ITEM_DPP_AUTHORITY_KEYS = [
  "test_reports_compliance_proof",
] as const satisfies ReadonlyArray<keyof AuthorityTierFields>;

interface GenericFieldSlot {
  value: unknown;
  operator_confirmed: boolean;
  external_vault_url?: string | null;
}

function isNonEmptyValue(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === "string") return val.trim().length > 0;
  if (typeof val === "number") return Number.isFinite(val);
  if (typeof val === "object") {
    const entries = Object.values(val as Record<string, unknown>);
    return entries.length > 0 && entries.every((v) => isNonEmptyValue(v));
  }
  return Boolean(val);
}

function isFieldSlotReady(slot: GenericFieldSlot, allowExternalVault: boolean): boolean {
  if (slot.operator_confirmed !== true) return false;
  if (isNonEmptyValue(slot.value)) return true;
  if (
    allowExternalVault &&
    typeof slot.external_vault_url === "string" &&
    HttpsVaultUrlSchema.safeParse(slot.external_vault_url).success
  ) {
    return true;
  }
  return false;
}

/**
 * Lists every mandatory regulatory field key that is missing (`null`), invalid, or lacks
 * `operator_confirmed === true` for the passport's `regulatory_mode`.
 */
export function listBlockingFieldsForPublish(payload: unknown): string[] {
  const parsed = BatteryPassportSchema.safeParse(payload);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => i.path.join(".") || "schema_root");
  }
  const data = parsed.data;
  const blocking: string[] = [];

  if (data.operator_confirmed !== true) {
    blocking.push("operator_confirmed");
  }
  if (data.economic_operator_tos_accepted !== true) {
    blocking.push("economic_operator_tos_accepted");
  }

  const requiredPublicKeys =
    data.regulatory_mode === "ITEM_DPP"
      ? MANDATORY_ITEM_DPP_PUBLIC_KEYS
      : MANDATORY_BATCH_QR_PUBLIC_KEYS;

  for (const key of requiredPublicKeys) {
    const slot = data.public_fields[key];
    if (!isFieldSlotReady(slot, false)) {
      blocking.push(`public_fields.${key}`);
    }
  }

  if (data.regulatory_mode === "ITEM_DPP") {
    for (const key of MANDATORY_ITEM_DPP_RESTRICTED_KEYS) {
      const slot = data.legitimate_interest_fields[key];
      if (!isFieldSlotReady(slot, true)) {
        blocking.push(`legitimate_interest_fields.${key}`);
      }
    }
    for (const key of MANDATORY_ITEM_DPP_AUTHORITY_KEYS) {
      const slot = data.authority_fields[key];
      if (!isFieldSlotReady(slot, true)) {
        blocking.push(`authority_fields.${key}`);
      }
    }
  }

  return blocking;
}

/**
 * Strict transition gate: returns `true` ONLY when payload passes `BatteryPassportSchema`
 * AND every mandatory field for `ITEM_DPP` (>2kWh / LMT E-bike) or `BATCH_QR` (<=2kWh portable)
 * is non-null (or backed by a valid HTTPS `external_vault_url` on NDA document slots)
 * and has `operator_confirmed === true` + Economic Operator ToS accepted.
 */
export function canTransitionToPublished(payload: unknown): boolean {
  return listBlockingFieldsForPublish(payload).length === 0;
}

export interface RedactedPassportView {
  schema_version: string;
  model_id: string;
  tenant_id: string;
  gtin14: string;
  regulatory_mode: RegulatoryMode;
  battery_category: BatteryCategory;
  status: PassportStatus;
  brand_name: string;
  model_name: string;
  eu_operator_name: string;
  eu_operator_address: string;
  eu_operator_impressum_url: string;
  de_store_utm_url?: string | null;
  viewer_tier: VisibilityTier;
  public_fields: PublicTierFields;
  legitimate_interest_fields?: LegitimateInterestTierFields;
  authority_fields?: AuthorityTierFields;
}

/**
 * Enforces Annex XIII 3-Tier RBAC field isolation:
 * - PUBLIC: never receives `legitimate_interest_fields` or `authority_fields`
 * - LEGITIMATE_INTEREST: receives `public_fields` + `legitimate_interest_fields`, never `authority_fields`
 * - AUTHORITY: receives all 3 tiers
 */
export function redactPassportForViewer(
  payload: BatteryPassportPayload,
  viewerTier: VisibilityTier
): RedactedPassportView {
  const base: RedactedPassportView = {
    schema_version: payload.schema_version,
    model_id: payload.model_id,
    tenant_id: payload.tenant_id,
    gtin14: payload.gtin14,
    regulatory_mode: payload.regulatory_mode,
    battery_category: payload.battery_category,
    status: payload.status,
    brand_name: payload.brand_name,
    model_name: payload.model_name,
    eu_operator_name: payload.eu_operator_name,
    eu_operator_address: payload.eu_operator_address,
    eu_operator_impressum_url: payload.eu_operator_impressum_url,
    de_store_utm_url: payload.de_store_utm_url ?? null,
    viewer_tier: viewerTier,
    public_fields: payload.public_fields,
  };

  if (viewerTier === "LEGITIMATE_INTEREST" || viewerTier === "AUTHORITY") {
    base.legitimate_interest_fields = payload.legitimate_interest_fields;
  }
  if (viewerTier === "AUTHORITY") {
    base.authority_fields = payload.authority_fields;
  }
  return base;
}
