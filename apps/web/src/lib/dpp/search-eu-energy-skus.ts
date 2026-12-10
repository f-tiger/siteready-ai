import { buildGs1DigitalLinkUrl, validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import { type DppCloudflareEnv, resolveDppEnv } from "@/lib/dpp/runtime";
import {
  type BatteryCategory,
  BatteryCategorySchema,
  type PublicTierFields,
} from "@/lib/dpp/schema";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";

/**
 * Read-Only MCP Tool: `search_verified_eu_energy_skus`
 *
 * Queries `DB_EU` (Cloudflare D1 Western Europe `weur` jurisdiction) strictly for
 * operator-confirmed (`operator_confirmed = 1`), published (`status = 'PUBLISHED'`)
 * EU Battery Digital Product Passports under Regulation (EU) 2023/1542.
 *
 * 100% Cloudflare Workers Edge pure-JS safe (zero Playwright, zero fs, zero native addons).
 */

export const SEARCH_VERIFIED_EU_ENERGY_SKUS_TOOL = {
  name: "search_verified_eu_energy_skus",
  description:
    "Search operator-confirmed, published EU Battery Digital Product Passports (Regulation (EU) 2023/1542) in SiteReady AI's Western Europe (DB_EU) registry by battery category (LMT_EBIKE, INDUSTRIAL_OVER_2KWH, PORTABLE_UNDER_2KWH, SLI), minimum energy capacity (kWh), and cell chemistry substring (e.g. LiFePO4, LFP, NMC). Returns verified public technical datasheets and canonical GS1 Digital Link URLs.",
  inputSchema: {
    type: "object",
    properties: {
      category: {
        type: "string",
        enum: ["LMT_EBIKE", "INDUSTRIAL_OVER_2KWH", "PORTABLE_UNDER_2KWH", "SLI"],
        description:
          "Optional EU Battery Regulation category filter (LMT_EBIKE | INDUSTRIAL_OVER_2KWH | PORTABLE_UNDER_2KWH | SLI).",
      },
      min_capacity_kwh: {
        type: "number",
        minimum: 0,
        description:
          "Optional minimum rated battery energy capacity in kWh (e.g. 2.0 for >2kWh balcony/home storage).",
      },
      chemistry: {
        type: "string",
        description:
          "Optional case-insensitive cell chemistry substring filter (e.g. 'LiFePO4', 'LFP', 'NMC').",
      },
    },
    additionalProperties: false,
  },
  annotations: {
    title: "Search Verified EU Energy & Battery DPP SKUs",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
} as const;

export interface SearchVerifiedEuEnergySkusInput {
  category?: BatteryCategory;
  min_capacity_kwh?: number;
  chemistry?: string;
}

const ALLOWED_FILTER_KEYS = new Set(["category", "min_capacity_kwh", "chemistry"]);

export const SearchVerifiedEuEnergySkusInputSchema = {
  safeParse(
    raw: unknown
  ):
    | { success: true; data: SearchVerifiedEuEnergySkusInput }
    | { success: false; error: { issues: Array<{ path: string[]; message: string }> } } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        success: false,
        error: { issues: [{ path: [], message: "Expected an object of filter parameters." }] },
      };
    }
    const obj = raw as Record<string, unknown>;
    const issues: Array<{ path: string[]; message: string }> = [];
    const data: SearchVerifiedEuEnergySkusInput = {};

    for (const key of Object.keys(obj)) {
      if (!ALLOWED_FILTER_KEYS.has(key)) {
        issues.push({ path: [key], message: `Unrecognized filter property "${key}".` });
      }
    }

    if (obj.category !== undefined) {
      const catCheck = BatteryCategorySchema.safeParse(obj.category);
      if (!catCheck.success) {
        issues.push({
          path: ["category"],
          message:
            "Expected one of LMT_EBIKE, INDUSTRIAL_OVER_2KWH, PORTABLE_UNDER_2KWH, SLI.",
        });
      } else {
        data.category = catCheck.data;
      }
    }

    if (obj.min_capacity_kwh !== undefined) {
      if (
        typeof obj.min_capacity_kwh !== "number" ||
        !Number.isFinite(obj.min_capacity_kwh) ||
        obj.min_capacity_kwh < 0
      ) {
        issues.push({
          path: ["min_capacity_kwh"],
          message: "min_capacity_kwh must be a finite non-negative number.",
        });
      } else {
        data.min_capacity_kwh = obj.min_capacity_kwh;
      }
    }

    if (obj.chemistry !== undefined) {
      if (typeof obj.chemistry !== "string" || obj.chemistry.trim().length === 0 || obj.chemistry.trim().length > 64) {
        issues.push({
          path: ["chemistry"],
          message: "chemistry must be a non-empty string up to 64 characters.",
        });
      } else {
        data.chemistry = obj.chemistry.trim();
      }
    }

    if (issues.length > 0) {
      return { success: false, error: { issues } };
    }
    return { success: true, data };
  },
};

export interface VerifiedEuEnergySkuCard {
  model_id: string;
  tenant_id: string;
  gtin14: string;
  brand_name: string;
  model_name: string;
  category: BatteryCategory;
  regulatory_mode: "ITEM_DPP" | "BATCH_QR";
  capacity_kwh: number | null;
  rated_capacity_ah: number | null;
  nominal_voltage_v: number | null;
  chemistry: string | null;
  battery_mass_kg: number | null;
  carbon_footprint_kg_co2e_per_kwh: number | null;
  carbon_footprint_performance_class: string | null;
  expected_cycle_life: {
    cycles: number;
    reference_test: string;
    capacity_retention_pct: number;
  } | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
  de_store_utm_url: string | null;
  dpp_public_url: string;
  updated_at: string;
}

export interface SearchVerifiedEuEnergySkusResult {
  isError: boolean;
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: {
    ok: true;
    regulation: "Regulation (EU) 2023/1542";
    jurisdiction: "weur";
    filters: {
      category: BatteryCategory | null;
      min_capacity_kwh: number | null;
      chemistry: string | null;
    };
    total: number;
    items: VerifiedEuEnergySkuCard[];
  };
  items: VerifiedEuEnergySkuCard[];
  total: number;
}

interface JoinedDppModelTenantRow {
  model_id: string;
  tenant_id: string;
  gtin14: string;
  regulatory_mode: "ITEM_DPP" | "BATCH_QR";
  public_json: string;
  operator_confirmed: number;
  status: "LOCKED_PRE_SHIPMENT" | "PUBLISHED";
  updated_at: string;
  tier: "LOCK_79" | "SINGLE_499" | "PRO_1499";
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
}

interface DppUnitLookupRow {
  model_id: string;
  gtin14: string;
  identifier_type: "SERIAL" | "BATCH";
  identifier_value: string;
}

function extractSlotValue<T>(slot: unknown): T | null {
  if (!slot || typeof slot !== "object") return null;
  const val = (slot as { value?: unknown }).value;
  return val === undefined || val === null ? null : (val as T);
}

function normalizePassportPublicJson(
  rawJson: string,
  row: JoinedDppModelTenantRow
): {
  skip: boolean;
  brandName: string;
  modelName: string;
  category: BatteryCategory;
  deStoreUtmUrl: string | null;
  publicFields: Partial<PublicTierFields>;
} | null {
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(rawJson);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    parsed = raw as Record<string, unknown>;
  } catch {
    return null;
  }

  // Defense-in-depth: never expose drafts or unconfirmed payloads even if JSON disagrees
  if (typeof parsed.status === "string" && parsed.status !== "PUBLISHED") {
    return {
      skip: true,
      brandName: "",
      modelName: "",
      category: "PORTABLE_UNDER_2KWH",
      deStoreUtmUrl: null,
      publicFields: {},
    };
  }
  if (parsed.operator_confirmed === false) {
    return {
      skip: true,
      brandName: "",
      modelName: "",
      category: "PORTABLE_UNDER_2KWH",
      deStoreUtmUrl: null,
      publicFields: {},
    };
  }

  const nestedPublic =
    parsed.public_fields && typeof parsed.public_fields === "object"
      ? (parsed.public_fields as Partial<PublicTierFields>)
      : (parsed as unknown as Partial<PublicTierFields>);

  const capacityKwh = extractSlotValue<number>(nestedPublic.energy_capacity_kwh);

  const parsedCat = BatteryCategorySchema.safeParse(parsed.battery_category);
  const category: BatteryCategory = parsedCat.success
    ? parsedCat.data
    : row.regulatory_mode === "ITEM_DPP"
      ? capacityKwh !== null && capacityKwh <= 2
        ? "LMT_EBIKE"
        : "INDUSTRIAL_OVER_2KWH"
      : "PORTABLE_UNDER_2KWH";

  const brandName =
    (typeof parsed.brand_name === "string" && parsed.brand_name.trim()) ||
    extractSlotValue<string>(nestedPublic.manufacturer_identification) ||
    row.eu_operator_name;

  const modelName =
    (typeof parsed.model_name === "string" && parsed.model_name.trim()) || row.model_id;

  const deStoreUtmUrl =
    typeof parsed.de_store_utm_url === "string" &&
    parsed.de_store_utm_url.startsWith("https://")
      ? parsed.de_store_utm_url
      : null;

  return {
    skip: false,
    brandName,
    modelName,
    category,
    deStoreUtmUrl,
    publicFields: nestedPublic,
  };
}

/**
 * Executes `search_verified_eu_energy_skus` deterministically against `DB_EU`.
 */
export async function searchVerifiedEuEnergySkus(
  rawArgs: unknown = {},
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<SearchVerifiedEuEnergySkusResult> {
  const normalizedInput =
    rawArgs === undefined || rawArgs === null ? {} : rawArgs;
  const parsedArgs = SearchVerifiedEuEnergySkusInputSchema.safeParse(normalizedInput);

  if (!parsedArgs.success) {
    const errText = `Invalid search_verified_eu_energy_skus arguments: ${parsedArgs.error.issues
      .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
      .join("; ")}`;
    return {
      isError: true,
      content: [{ type: "text", text: errText }],
      items: [],
      total: 0,
    };
  }

  const filters = parsedArgs.data;
  const env = await resolveDppEnv(overrideEnv);
  const defaultOrigin = (env.APP_URL?.trim() || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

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
       t.tier,
       t.custom_hostname,
       t.eu_operator_name,
       t.eu_operator_impressum_url
     FROM dpp_models m
     JOIN dpp_tenants t ON t.tenant_id = m.tenant_id
     WHERE m.status = 'PUBLISHED' AND m.operator_confirmed = 1
     ORDER BY m.updated_at DESC`
  ).all<JoinedDppModelTenantRow>();

  // Optional single-pass lookup of canonical unit serial/batch identifiers
  const unitByModelId = new Map<string, DppUnitLookupRow>();
  try {
    const unitsRes = await env.DB_EU.prepare(
      `SELECT model_id, gtin14, identifier_type, identifier_value
       FROM dpp_units
       ORDER BY updated_at ASC`
    ).all<DppUnitLookupRow>();
    for (const u of unitsRes.results ?? []) {
      if (u.model_id && !unitByModelId.has(u.model_id)) {
        unitByModelId.set(u.model_id, u);
      }
    }
  } catch {
    // Fallback to deterministic model-level GS1 identifier segment if units table is empty
  }

  const chemistryNeedle = filters.chemistry ? filters.chemistry.toLowerCase() : null;
  const items: VerifiedEuEnergySkuCard[] = [];

  for (const row of modelsRes.results ?? []) {
    // Enforce strict DB status & operator_confirmed invariant
    if (row.status !== "PUBLISHED" || Number(row.operator_confirmed) !== 1) {
      continue;
    }

    const gtinCheck = validateAndNormalizeGtin(row.gtin14);
    if (!gtinCheck.valid || !gtinCheck.gtin14) {
      continue;
    }

    const extracted = normalizePassportPublicJson(row.public_json, row);
    if (!extracted || extracted.skip) {
      continue;
    }

    const pf = extracted.publicFields;
    const capacityKwh = extractSlotValue<number>(pf.energy_capacity_kwh);
    const ratedCapacityAh = extractSlotValue<number>(pf.rated_capacity_ah);
    const nominalVoltageV = extractSlotValue<number>(pf.nominal_voltage_v);
    const chemistry = extractSlotValue<string>(pf.chemistry);
    const batteryMassKg = extractSlotValue<number>(pf.battery_mass_kg);
    const carbonFootprint = extractSlotValue<number>(pf.carbon_footprint_kg_co2e_per_kwh);
    const carbonClass = extractSlotValue<string>(pf.carbon_footprint_performance_class);
    const expectedCycleLife = extractSlotValue<{
      cycles: number;
      reference_test: string;
      capacity_retention_pct: number;
    }>(pf.expected_cycle_life);

    // 1. Filter by `category`
    if (filters.category && extracted.category !== filters.category) {
      continue;
    }

    // 2. Filter by `min_capacity_kwh`
    if (filters.min_capacity_kwh !== undefined) {
      if (
        typeof capacityKwh !== "number" ||
        !Number.isFinite(capacityKwh) ||
        capacityKwh < filters.min_capacity_kwh
      ) {
        continue;
      }
    }

    // 3. Filter by case-insensitive `chemistry` substring
    if (chemistryNeedle !== null) {
      if (
        typeof chemistry !== "string" ||
        !chemistry.toLowerCase().includes(chemistryNeedle)
      ) {
        continue;
      }
    }

    const matchedUnit = unitByModelId.get(row.model_id);
    const identifierType =
      matchedUnit?.identifier_type ??
      (row.regulatory_mode === "BATCH_QR" ? "BATCH" : "SERIAL");
    const identifierValue =
      matchedUnit?.identifier_value ??
      (row.regulatory_mode === "BATCH_QR" ? "BATCH-01" : "SN-VERIFIED");

    const cleanCustomHost = row.custom_hostname
      ? row.custom_hostname.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")
      : null;
    const passportOrigin = cleanCustomHost ? `https://${cleanCustomHost}` : defaultOrigin;

    let dppPublicUrl: string;
    try {
      dppPublicUrl = buildGs1DigitalLinkUrl({
        origin: passportOrigin,
        gtin: gtinCheck.gtin14,
        identifierType,
        identifierValue,
      });
    } catch {
      const aiKey = identifierType === "SERIAL" ? "21" : "10";
      dppPublicUrl = `${defaultOrigin}/01/${gtinCheck.gtin14}/${aiKey}/SN-VERIFIED`;
    }

    items.push({
      model_id: row.model_id,
      tenant_id: row.tenant_id,
      gtin14: gtinCheck.gtin14,
      brand_name: extracted.brandName,
      model_name: extracted.modelName,
      category: extracted.category,
      regulatory_mode: row.regulatory_mode,
      capacity_kwh: capacityKwh,
      rated_capacity_ah: ratedCapacityAh,
      nominal_voltage_v: nominalVoltageV,
      chemistry,
      battery_mass_kg: batteryMassKg,
      carbon_footprint_kg_co2e_per_kwh: carbonFootprint,
      carbon_footprint_performance_class: carbonClass,
      expected_cycle_life: expectedCycleLife,
      eu_operator_name: row.eu_operator_name,
      eu_operator_impressum_url: row.eu_operator_impressum_url,
      de_store_utm_url: extracted.deStoreUtmUrl,
      dpp_public_url: dppPublicUrl,
      updated_at: row.updated_at,
    });
  }

  const structuredPayload = {
    ok: true as const,
    regulation: "Regulation (EU) 2023/1542" as const,
    jurisdiction: "weur" as const,
    filters: {
      category: filters.category ?? null,
      min_capacity_kwh: filters.min_capacity_kwh ?? null,
      chemistry: filters.chemistry ?? null,
    },
    total: items.length,
    items,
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
    items,
    total: items.length,
  };
}
