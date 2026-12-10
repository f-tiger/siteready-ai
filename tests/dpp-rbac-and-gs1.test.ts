import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getJsonLdRoute } from "@/app/(dpp)/01/[gtin]/jsonld/route";
import {
  createAuthorityAccessToken,
  getDppHmacSecret,
  handleGs1PassportRequest,
} from "@/app/(dpp)/_lib/dpp-view";
import { GET as getImporterSheet } from "@/app/api/dpp/importer-sheet/route";
import {
  GET as getVerifyRepairer,
  POST as postVerifyRepairer,
} from "@/app/api/dpp/verify-repairer/route";
import {
  computeGs1Mod10CheckDigit,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import type { DppCloudflareEnv } from "@/lib/dpp/runtime";
import type { BatteryPassportPayload } from "@/lib/dpp/schema";
import {
  isPlatformDefaultHost,
  normalizeRequestHost,
  verifyTenantHostForGtin,
} from "@/lib/dpp/tenant-host";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

function makeValidGtin14(prefix13: string): string {
  return `${prefix13}${computeGs1Mod10CheckDigit(prefix13)}`;
}

const BRAND_A_GTIN14 = makeValidGtin14("0401234567890"); // 14-digit canonical GTIN for Brand A
const BRAND_B_GTIN14 = makeValidGtin14("0426000012345"); // 14-digit canonical GTIN for Brand B
const LOCKED_GTIN14 = makeValidGtin14("0409876543210"); // $79 LOCKED_PRE_SHIPMENT GTIN
const BATCH_GTIN14 = makeValidGtin14("0405555512345"); // <=2kWh BATCH_QR GTIN

const SECRET_BOM_MARKER = "SECRET_CATL_LFP_PRISMATIC_BOM_REV9";
const SECRET_TOOL_MARKER = "SECRET_INSULATED_TORX_T25_BUSBAR_SEQ";
const SECRET_AUTHORITY_MARKER = "CONFIDENTIAL_TUV_RHEINLAND_UN38_3_REPORT_998877";

function buildSamplePassportPayload(overrides: Partial<BatteryPassportPayload> = {}): BatteryPassportPayload {
  return {
    schema_version: "eu-2023-1542-v1",
    model_id: "mdl_brand_a_5kwh",
    tenant_id: "ten_brand_a",
    gtin14: BRAND_A_GTIN14,
    regulatory_mode: "ITEM_DPP",
    battery_category: "INDUSTRIAL_OVER_2KWH",
    status: "PUBLISHED",
    brand_name: "RheinVolt Storage",
    model_name: "RV-Balcony-5120",
    eu_operator_name: "RheinVolt GmbH",
    eu_operator_address: "Industriestr. 42, 50996 Köln, Germany",
    eu_operator_impressum_url: "https://rheinvolt-example.de/impressum",
    de_store_utm_url: "https://rheinvolt-example.de/products/rv-5120",
    operator_confirmed: true,
    economic_operator_tos_accepted: true,
    public_fields: {
      manufacturer_identification: {
        value: "RheinVolt Manufacturing GmbH",
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      manufacturing_place_and_date: {
        value: "Aachen, Germany · 2026-10",
        visibility_tier: "PUBLIC",
        confidence_score: 0.98,
        missing_reason: null,
        operator_confirmed: true,
      },
      battery_mass_kg: {
        value: 46.5,
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      rated_capacity_ah: {
        value: 100,
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      energy_capacity_kwh: {
        value: 5.12,
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      nominal_voltage_v: {
        value: 51.2,
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      chemistry: {
        value: "LiFePO4 (Lithium Iron Phosphate)",
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      hazardous_substances: {
        value: "None above 0.1% w/w Annex I threshold; electrolyte EC/DMC enclosed",
        visibility_tier: "PUBLIC",
        confidence_score: 0.96,
        missing_reason: null,
        operator_confirmed: true,
      },
      extinguishing_agent: {
        value: "Copious water mist or Class D dry chemical extinguisher",
        visibility_tier: "PUBLIC",
        confidence_score: 0.97,
        missing_reason: null,
        operator_confirmed: true,
      },
      critical_raw_materials: {
        value: "Lithium (1.4%), Natural Graphite (9.8%), Phosphorus (3.1%)",
        visibility_tier: "PUBLIC",
        confidence_score: 0.95,
        missing_reason: null,
        operator_confirmed: true,
      },
      separate_collection_and_return_info: {
        value:
          "Return end-of-life LFP storage packs free of charge via municipal Wertstoffhof or authorized RheinVolt BattG take-back partners. Never dispose in household waste.",
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      warranty_and_compatibility_summary: {
        value: {
          warranty_url: "https://rheinvolt-example.de/garantie",
          compatible_inverters_or_chargers: "48V CAN-Bus Hybrid Inverters (Victron, SMA Sunny Island)",
          expected_lifetime_years: 12,
        },
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      eu_declaration_of_conformity_url: {
        value: "https://rheinvolt-example.de/docs/eu-doc-rv5120.pdf",
        visibility_tier: "PUBLIC",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
      carbon_footprint_kg_co2e_per_kwh: {
        value: 61.4,
        visibility_tier: "PUBLIC",
        confidence_score: 0.94,
        missing_reason: null,
        operator_confirmed: true,
      },
      carbon_footprint_performance_class: {
        value: "Class B",
        visibility_tier: "PUBLIC",
        confidence_score: 0.94,
        missing_reason: null,
        operator_confirmed: true,
      },
      recycled_content_shares_pct: {
        value: {
          cobalt_pct: 0,
          lead_pct: 0,
          lithium_pct: 6.5,
          nickel_pct: 0,
        },
        visibility_tier: "PUBLIC",
        confidence_score: 0.93,
        missing_reason: null,
        operator_confirmed: true,
      },
      expected_cycle_life: {
        value: {
          cycles: 6000,
          reference_test: "IEC 62619 @ 25C 0.5C/0.5C",
          capacity_retention_pct: 80,
        },
        visibility_tier: "PUBLIC",
        confidence_score: 0.96,
        missing_reason: null,
        operator_confirmed: true,
      },
    },
    legitimate_interest_fields: {
      detailed_composition_bom: {
        value: SECRET_BOM_MARKER,
        visibility_tier: "LEGITIMATE_INTEREST",
        confidence_score: 0.98,
        missing_reason: null,
        operator_confirmed: true,
      },
      disassembly_and_part_numbers: {
        value: {
          part_catalog_summary: "BMS-RV5120-V3, Fuse-150A-HV, Cell-Module-16S1P",
          tool_sequence: SECRET_TOOL_MARKER,
          diagram_svg_or_ref: "r2://eu-dpp/rv5120-exploded.svg",
        },
        visibility_tier: "LEGITIMATE_INTEREST",
        confidence_score: 0.97,
        missing_reason: null,
        operator_confirmed: true,
      },
      safety_measures_for_disassembly: {
        value: "Wear 1000V IEC 60903 insulated gloves and discharge pack below 30% SoC.",
        visibility_tier: "LEGITIMATE_INTEREST",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
    },
    authority_fields: {
      test_reports_compliance_proof: {
        value: SECRET_AUTHORITY_MARKER,
        visibility_tier: "AUTHORITY",
        confidence_score: 0.99,
        missing_reason: null,
        operator_confirmed: true,
      },
    },
    ...overrides,
  };
}

async function seedTenantsAndModels(env: DppCloudflareEnv): Promise<void> {
  // Tenant A (id.brand-a.de)
  await env.DB_EU.prepare(
    `INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      "ten_brand_a",
      "hash_lic_brand_a",
      "PRO_1499",
      "id.brand-a.de",
      "RheinVolt GmbH",
      "https://rheinvolt-example.de/impressum",
      0
    )
    .run();

  // Tenant B (id.brand-b.de)
  await env.DB_EU.prepare(
    `INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      "ten_brand_b",
      "hash_lic_brand_b",
      "SINGLE_499",
      "id.brand-b.de",
      "NordRad Mobility GmbH",
      "https://nordrad-example.de/impressum",
      0
    )
    .run();

  const brandAPassport = buildSamplePassportPayload();
  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      brandAPassport.model_id,
      brandAPassport.tenant_id,
      BRAND_A_GTIN14,
      "ITEM_DPP",
      JSON.stringify({
        brand_name: brandAPassport.brand_name,
        model_name: brandAPassport.model_name,
        battery_category: brandAPassport.battery_category,
        eu_operator_name: brandAPassport.eu_operator_name,
        eu_operator_address: brandAPassport.eu_operator_address,
        eu_operator_impressum_url: brandAPassport.eu_operator_impressum_url,
        operator_confirmed: true,
        economic_operator_tos_accepted: true,
        public_fields: brandAPassport.public_fields,
      }),
      JSON.stringify(brandAPassport.legitimate_interest_fields),
      JSON.stringify(brandAPassport.authority_fields),
      1,
      "PUBLISHED"
    )
    .run();

  const brandBPassport = buildSamplePassportPayload({
    model_id: "mdl_brand_b_ebike",
    tenant_id: "ten_brand_b",
    gtin14: BRAND_B_GTIN14,
    battery_category: "LMT_EBIKE",
    brand_name: "NordRad",
    model_name: "NR-commuter-720Wh",
    eu_operator_name: "NordRad Mobility GmbH",
    eu_operator_impressum_url: "https://nordrad-example.de/impressum",
  });

  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      brandBPassport.model_id,
      brandBPassport.tenant_id,
      BRAND_B_GTIN14,
      "ITEM_DPP",
      JSON.stringify(brandBPassport),
      JSON.stringify(brandBPassport.legitimate_interest_fields),
      JSON.stringify(brandBPassport.authority_fields),
      1,
      "PUBLISHED"
    )
    .run();

  // $79 Pre-Shipment Locked Model under Brand A
  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      "mdl_locked_transit",
      "ten_brand_a",
      LOCKED_GTIN14,
      "ITEM_DPP",
      JSON.stringify({
        brand_name: "RheinVolt Storage",
        model_name: "RV-Transit-10kWh",
        eu_operator_name: "RheinVolt GmbH",
        eu_operator_address: "Industriestr. 42, 50996 Köln, Germany",
        eu_operator_impressum_url: "https://rheinvolt-example.de/impressum",
      }),
      JSON.stringify(brandAPassport.legitimate_interest_fields),
      JSON.stringify(brandAPassport.authority_fields),
      0,
      "LOCKED_PRE_SHIPMENT"
    )
    .run();

  // <=2kWh BATCH_QR Model with honest null carbon footprint
  const batchPassport = buildSamplePassportPayload({
    model_id: "mdl_portable_batch",
    tenant_id: "ten_brand_a",
    gtin14: BATCH_GTIN14,
    regulatory_mode: "BATCH_QR",
    battery_category: "PORTABLE_UNDER_2KWH",
    model_name: "RV-Camp-1024Wh",
  });
  batchPassport.public_fields.carbon_footprint_kg_co2e_per_kwh = {
    value: null,
    visibility_tier: "PUBLIC",
    confidence_score: null,
    missing_reason: "Not required for <=2kWh portable batteries under Art. 7",
    operator_confirmed: true,
  };

  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      batchPassport.model_id,
      batchPassport.tenant_id,
      BATCH_GTIN14,
      "BATCH_QR",
      JSON.stringify(batchPassport),
      "{}",
      "{}",
      1,
      "PUBLISHED"
    )
    .run();

  // Register a unit row in dpp_units
  await env.DB_EU.prepare(
    `INSERT INTO dpp_units (unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      "unit_rv_01",
      "mdl_brand_a_5kwh",
      BRAND_A_GTIN14,
      "SERIAL",
      "SN-2026_01.REV2",
      "ORIGINAL"
    )
    .run();
}

describe("SiteReady AI EU Battery DPP — GS1 Mod-10, Tenant Host Guard, 3-Tier RBAC & Resilient VIES Gate", () => {
  let env: DppCloudflareEnv;

  beforeEach(async () => {
    env = installSqlBackedDppTestEnv({
      VIES_MOCK_MODE: "true",
      DPP_MAGIC_LINK_SECRET: "unit-test-hmac-secret-eu-2023-1542",
    });
    await seedTenantsAndModels(env);
  });

  afterEach(() => {
    clearDppTestEnv();
  });

  describe("1. GS1 Modulo-10 Check-Digit & Character Set 82 Identifier Validation", () => {
    it("accepts valid GTIN-8, GTIN-12, GTIN-13, and GTIN-14 and normalizes to canonical GTIN-14", () => {
      // GTIN-8: 40170725 -> padded 0000004017072 + check digit
      const gtin8Prefix13 = "0000004017072";
      const gtin8 = `4017072${computeGs1Mod10CheckDigit(gtin8Prefix13)}`;
      const res8 = validateAndNormalizeGtin(gtin8);
      expect(res8.valid).toBe(true);
      expect(res8.gtin14).toBe(`${gtin8Prefix13}${computeGs1Mod10CheckDigit(gtin8Prefix13)}`);

      // GTIN-12 (UPC): 12 digits
      const gtin12Prefix13 = "0061414100003";
      const gtin12 = `61414100003${computeGs1Mod10CheckDigit(gtin12Prefix13)}`;
      const res12 = validateAndNormalizeGtin(gtin12);
      expect(res12.valid).toBe(true);
      expect(res12.gtin14?.length).toBe(14);

      // GTIN-13 (EAN-13): 13 digits matching BRAND_A_GTIN14 without leading 0
      const gtin13 = BRAND_A_GTIN14.slice(1);
      const res13 = validateAndNormalizeGtin(gtin13);
      expect(res13.valid).toBe(true);
      expect(res13.gtin14).toBe(BRAND_A_GTIN14);

      // GTIN-14: canonical 14 digits
      const res14 = validateAndNormalizeGtin(BRAND_A_GTIN14);
      expect(res14.valid).toBe(true);
      expect(res14.gtin14).toBe(BRAND_A_GTIN14);
    });

    it("rejects corrupted Mod-10 check digits, all-zero GTINs, and unsupported lengths", async () => {
      const lastDigit = Number(BRAND_A_GTIN14.slice(-1));
      const badDigit = (lastDigit + 1) % 10;
      const corruptedGtin = `${BRAND_A_GTIN14.slice(0, 13)}${badDigit}`;

      const check = validateAndNormalizeGtin(corruptedGtin);
      expect(check.valid).toBe(false);
      expect(check.expectedCheckDigit).toBe(lastDigit);
      expect(check.actualCheckDigit).toBe(badDigit);

      expect(validateAndNormalizeGtin("00000000000000").valid).toBe(false);
      expect(validateAndNormalizeGtin("1234567890").valid).toBe(false);

      const req = new Request(
        `https://siteready.agiscorecard.com/01/${corruptedGtin}/21/SN-2026_01.REV2`,
        { headers: { Accept: "application/ld+json" } }
      );
      const httpRes = await handleGs1PassportRequest(req, {
        gtin: corruptedGtin,
        identifierType: "SERIAL",
        identifierValue: "SN-2026_01.REV2",
      });
      expect(httpRes.status).toBe(404);
    });

    it("allows GS1 AI(21)/AI(10) factory codes with '-', '_', '.' while blocking '..' path traversal", async () => {
      expect(validateGs1Identifier("SN-2026_01.REV2").valid).toBe(true);
      expect(validateGs1Identifier("BATCH_DE-09.A1").valid).toBe(true);

      expect(validateGs1Identifier("..").valid).toBe(false);
      expect(validateGs1Identifier(".").valid).toBe(false);
      expect(validateGs1Identifier("%2e%2e").valid).toBe(false);
      expect(validateGs1Identifier("SN..TRAVERSE").valid).toBe(false);
      expect(validateGs1Identifier("BAD\\SLASH").valid).toBe(false);

      const traversalReq = new Request(
        `https://siteready.agiscorecard.com/01/${BRAND_A_GTIN14}/21/%2e%2e`,
        { headers: { Accept: "text/html" } }
      );
      const traversalRes = await handleGs1PassportRequest(traversalReq, {
        gtin: BRAND_A_GTIN14,
        identifierType: "SERIAL",
        identifierValue: "%2e%2e",
      });
      expect(traversalRes.status).toBe(404);
    });
  });

  describe("2. BYOC Custom Hostname Tenant Isolation", () => {
    it("recognizes canonical platform hosts and enforces strict 404 isolation on cross-tenant BYOC probing", async () => {
      expect(normalizeRequestHost("ID.Brand-A.DE:8443")).toBe("id.brand-a.de");
      expect(isPlatformDefaultHost("siteready.agiscorecard.com")).toBe(true);
      expect(isPlatformDefaultHost("localhost:3000")).toBe(true);
      expect(isPlatformDefaultHost("127.0.0.1:8787")).toBe(true);
      expect(isPlatformDefaultHost("preview-dpp.workers.dev")).toBe(true);
      expect(isPlatformDefaultHost("staging.siteready.pages.dev")).toBe(true);
      expect(isPlatformDefaultHost("id.brand-a.de")).toBe(false);

      // Matching BYOC host (case-insensitive + port) succeeds
      const allowedCheck = await verifyTenantHostForGtin(
        env.DB_EU,
        BRAND_A_GTIN14,
        "ID.Brand-A.DE:443"
      );
      expect(allowedCheck.allowed).toBe(true);

      // Cross-tenant probing: Brand B's CNAME requesting Brand A's GTIN -> 404
      const crossCheck = await verifyTenantHostForGtin(
        env.DB_EU,
        BRAND_A_GTIN14,
        "id.brand-b.de"
      );
      expect(crossCheck).toEqual({
        allowed: false,
        status: 404,
        reason: "CROSS_TENANT_HOST_MISMATCH",
        normalizedHost: "id.brand-b.de",
      });

      const crossReq = new Request(
        `https://id.brand-b.de/01/${BRAND_A_GTIN14}/21/SN-2026_01.REV2`,
        {
          headers: {
            Host: "id.brand-b.de",
            Accept: "application/ld+json",
          },
        }
      );
      const crossRes = await handleGs1PassportRequest(crossReq, {
        gtin: BRAND_A_GTIN14,
        identifierType: "SERIAL",
        identifierValue: "SN-2026_01.REV2",
      });
      expect(crossRes.status).toBe(404);
      expect(crossRes.headers.get("set-cookie")).toBeNull();
    });
  });

  describe("3. Content Negotiation, 4 EU Languages, Cookie-Free Headers & LOCKED_PRE_SHIPMENT", () => {
    it("serves application/ld+json when requested via Accept header or /01/[gtin]/jsonld route", async () => {
      const req = new Request(
        `https://id.brand-a.de/01/${BRAND_A_GTIN14}/21/SN-2026_01.REV2`,
        {
          headers: {
            Host: "id.brand-a.de",
            Accept: "application/ld+json",
          },
        }
      );
      const res = await handleGs1PassportRequest(req, {
        gtin: BRAND_A_GTIN14,
        identifierType: "SERIAL",
        identifierValue: "SN-2026_01.REV2",
      });

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/ld+json");
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");

      const doc = (await res.json()) as Record<string, unknown>;
      expect(doc.gtin14).toBe(BRAND_A_GTIN14);
      expect(doc.identifier_type).toBe("SERIAL");
      expect(doc.identifier_value).toBe("SN-2026_01.REV2");
      expect(doc.viewer_tier).toBe("PUBLIC");

      // Also verify dedicated middleware rewrite endpoint `/01/[gtin]/jsonld`
      const rewriteReq = new Request(
        `https://id.brand-a.de/01/${BRAND_A_GTIN14}/jsonld?ai=21&id=SN-2026_01.REV2`,
        { headers: { Host: "id.brand-a.de" } }
      );
      const rewriteRes = await getJsonLdRoute(rewriteReq, {
        params: Promise.resolve({ gtin: BRAND_A_GTIN14 }),
      });
      expect(rewriteRes.status).toBe(200);
      expect(rewriteRes.headers.get("content-type")).toContain("application/ld+json");
      expect(rewriteRes.headers.get("set-cookie")).toBeNull();
    });

    it("renders cookie-free, tracker-free WCAG 2.2 AA HTML across DE, EN, FR, and NL", async () => {
      const langExpectations: Array<{
        lang: string;
        expectedHtmlLang: string;
        expectedPhrase: string;
      }> = [
        {
          lang: "de",
          expectedHtmlLang: '<html lang="de">',
          expectedPhrase: "Verbraucher-Kurzübersicht",
        },
        {
          lang: "en",
          expectedHtmlLang: '<html lang="en">',
          expectedPhrase: "Consumer Quick Card",
        },
        {
          lang: "fr",
          expectedHtmlLang: '<html lang="fr">',
          expectedPhrase: "Fiche Rapide Consommateur",
        },
        {
          lang: "nl",
          expectedHtmlLang: '<html lang="nl">',
          expectedPhrase: "Consumentenoverzicht",
        },
      ];

      for (const item of langExpectations) {
        const req = new Request(
          `https://id.brand-a.de/01/${BRAND_A_GTIN14}/21/SN-2026_01.REV2?lang=${item.lang}`,
          {
            headers: {
              Host: "id.brand-a.de",
              Accept: "text/html,application/xhtml+xml",
            },
          }
        );
        const res = await handleGs1PassportRequest(req, {
          gtin: BRAND_A_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-2026_01.REV2",
        });

        expect(res.status).toBe(200);
        expect(res.headers.get("set-cookie")).toBeNull();
        const html = await res.text();
        expect(html).toContain(item.expectedHtmlLang);
        expect(html).toContain(item.expectedPhrase);
        expect(html).toContain("https://rheinvolt-example.de/impressum");
        expect(html).toContain("weur");
        expect(html).toContain('scope="col"');
        expect(html.toLowerCase()).not.toContain("googletagmanager");
        expect(html.toLowerCase()).not.toContain("google-analytics");
        expect(html.toLowerCase()).not.toContain("fonts.googleapis.com");
      }

      // Verify Accept-Language negotiation when ?lang= is omitted
      const frHeaderReq = new Request(
        `https://id.brand-a.de/01/${BRAND_A_GTIN14}/21/SN-2026_01.REV2`,
        {
          headers: {
            Host: "id.brand-a.de",
            Accept: "text/html",
            "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.7",
          },
        }
      );
      const frRes = await handleGs1PassportRequest(frHeaderReq, {
        gtin: BRAND_A_GTIN14,
        identifierType: "SERIAL",
        identifierValue: "SN-2026_01.REV2",
      });
      expect(await frRes.text()).toContain("Fiche Rapide Consommateur");
    });

    it("renders trilingual EN/DE/FR pre-shipment compliance reservation notice for LOCKED_PRE_SHIPMENT models", async () => {
      const req = new Request(
        `https://id.brand-a.de/01/${LOCKED_GTIN14}/21/TRANSIT-CONT-88`,
        {
          headers: {
            Host: "id.brand-a.de",
            Accept: "text/html",
          },
        }
      );
      const res = await handleGs1PassportRequest(req, {
        gtin: LOCKED_GTIN14,
        identifierType: "SERIAL",
        identifierValue: "TRANSIT-CONT-88",
      });

      expect(res.status).toBe(200);
      expect(res.headers.get("set-cookie")).toBeNull();
      const html = await res.text();
      expect(html).toContain("LOCKED_PRE_SHIPMENT");
      expect(html).toContain("<strong>EN:</strong>");
      expect(html).toContain("<strong>DE:</strong>");
      expect(html).toContain("<strong>FR:</strong>");
      expect(html).toContain("RheinVolt GmbH");
      expect(html).toContain(LOCKED_GTIN14);
      expect(html).not.toContain(SECRET_BOM_MARKER);
      expect(html).not.toContain(SECRET_AUTHORITY_MARKER);
    });

    it("renders BATCH_QR (/01/[gtin]/10/[batch]) preserving null carbon footprint with missing_reason", async () => {
      const req = new Request(
        `https://id.brand-a.de/01/${BATCH_GTIN14}/10/BATCH-2026_Q4.1`,
        {
          headers: {
            Host: "id.brand-a.de",
            Accept: "application/ld+json",
          },
        }
      );
      const res = await handleGs1PassportRequest(req, {
        gtin: BATCH_GTIN14,
        identifierType: "BATCH",
        identifierValue: "BATCH-2026_Q4.1",
      });
      expect(res.status).toBe(200);
      const doc = (await res.json()) as {
        public_fields: {
          carbon_footprint_kg_co2e_per_kwh: { value: number | null; missing_reason: string | null };
        };
      };
      expect(doc.public_fields.carbon_footprint_kg_co2e_per_kwh.value).toBeNull();
      expect(doc.public_fields.carbon_footprint_kg_co2e_per_kwh.missing_reason).toContain("<=2kWh");
    });
  });

  describe("4. Annex XIII 3-Tier RBAC & Resilient VIES Repairer State Machine", () => {
    it("guarantees PUBLIC requests never expose legitimate_interest_fields or authority_fields", async () => {
      const htmlRes = await handleGs1PassportRequest(
        new Request(`https://id.brand-a.de/01/${BRAND_A_GTIN14}/21/SN-2026_01.REV2`, {
          headers: { Host: "id.brand-a.de", Accept: "text/html" },
        }),
        {
          gtin: BRAND_A_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-2026_01.REV2",
        }
      );
      const html = await htmlRes.text();
      expect(html).not.toContain(SECRET_BOM_MARKER);
      expect(html).not.toContain(SECRET_TOOL_MARKER);
      expect(html).not.toContain(SECRET_AUTHORITY_MARKER);

      const jsonRes = await handleGs1PassportRequest(
        new Request(`https://id.brand-a.de/01/${BRAND_A_GTIN14}/21/SN-2026_01.REV2`, {
          headers: { Host: "id.brand-a.de", Accept: "application/ld+json" },
        }),
        {
          gtin: BRAND_A_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-2026_01.REV2",
        }
      );
      const jsonText = await jsonRes.text();
      expect(jsonText).not.toContain(SECRET_BOM_MARKER);
      expect(jsonText).not.toContain(SECRET_AUTHORITY_MARKER);
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      expect(parsed.legitimate_interest_fields).toBeUndefined();
      expect(parsed.authority_fields).toBeUndefined();
    });

    it("issues 72h VIES_VERIFIED Magic Link for @t-online.de repairer, unlocks watermarked SVG disassembly, and hides AUTHORITY fields", async () => {
      const verifyReq = new Request("https://id.brand-a.de/api/dpp/verify-repairer", {
        method: "POST",
        headers: {
          Host: "id.brand-a.de",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          gtin: BRAND_A_GTIN14,
          email: "meister.schmidt@t-online.de",
          vatId: "DE 123 456 789",
          serial: "SN-2026_01.REV2",
        }),
      });

      const verifyRes = await postVerifyRepairer(verifyReq);
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.headers.get("cache-control")).toBe("private, no-store");
      expect(verifyRes.headers.get("set-cookie")).toBeNull();

      const grantData = (await verifyRes.json()) as {
        status: string;
        verificationMode: string;
        ttlHours: number;
        grantToken: string;
        magicLinkUrl: string;
        watermarkedDisassemblySvg: string;
      };
      expect(grantData.status).toBe("GRANTED");
      expect(grantData.verificationMode).toBe("VIES_VERIFIED");
      expect(grantData.ttlHours).toBe(72);
      expect(grantData.watermarkedDisassemblySvg).toContain("patternTransform=\"rotate(-32)\"");
      expect(grantData.watermarkedDisassemblySvg).toContain("DE123456789 | m***@t-online.de |");

      // Access the GS1 Digital Link using the issued Magic Link token (HTML)
      const unlockedHtmlRes = await handleGs1PassportRequest(
        new Request(grantData.magicLinkUrl, {
          headers: { Host: "id.brand-a.de", Accept: "text/html" },
        }),
        {
          gtin: BRAND_A_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-2026_01.REV2",
        }
      );
      expect(unlockedHtmlRes.status).toBe(200);
      expect(unlockedHtmlRes.headers.get("cache-control")).toBe("private, no-store");
      expect(unlockedHtmlRes.headers.get("set-cookie")).toBeNull();

      const unlockedHtml = await unlockedHtmlRes.text();
      expect(unlockedHtml).toContain(SECRET_BOM_MARKER);
      expect(unlockedHtml).toContain(SECRET_TOOL_MARKER);
      expect(unlockedHtml).toContain("patternTransform=\"rotate(-32)\"");
      expect(unlockedHtml).toContain("DE123456789 | m***@t-online.de |");
      // CRITICAL: AUTHORITY tier fields MUST STILL BE HIDDEN from repairers!
      expect(unlockedHtml).not.toContain(SECRET_AUTHORITY_MARKER);

      // Verify JSON-LD with repairer token also omits authority_fields
      const unlockedJsonRes = await handleGs1PassportRequest(
        new Request(grantData.magicLinkUrl, {
          headers: { Host: "id.brand-a.de", Accept: "application/ld+json" },
        }),
        {
          gtin: BRAND_A_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-2026_01.REV2",
        }
      );
      const unlockedJson = (await unlockedJsonRes.json()) as Record<string, unknown>;
      expect(unlockedJson.viewer_tier).toBe("LEGITIMATE_INTEREST");
      expect(unlockedJson.legitimate_interest_fields).toBeDefined();
      expect(unlockedJson.authority_fields).toBeUndefined();
    });

    it("falls back to PROVISIONAL_24H on VIES MS_UNAVAILABLE / TIMEOUT for @gmx.de & @web.de and enforces immediate one-click revocation", async () => {
      const provReq = new Request("https://id.brand-a.de/api/dpp/verify-repairer", {
        method: "POST",
        headers: {
          Host: "id.brand-a.de",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          gtin: BRAND_A_GTIN14,
          email: "werkstatt.koeln@gmx.de",
          vatId: "DE99MS_UNAVAILABLE",
          serial: "SN-2026_01.REV2",
        }),
      });

      const provRes = await postVerifyRepairer(provReq);
      expect(provRes.status).toBe(200);
      expect(provRes.headers.get("cache-control")).toBe("private, no-store");
      const provBody = (await provRes.json()) as {
        status: string;
        verificationMode: string;
        ttlHours: number;
        grantId: string;
        grantToken: string;
        magicLinkUrl: string;
        revokeUrl: string;
      };
      expect(provBody.status).toBe("PROVISIONAL_GRANTED");
      expect(provBody.verificationMode).toBe("PROVISIONAL_24H");
      expect(provBody.ttlHours).toBe(24);
      expect(provBody.revokeUrl).toContain("action=revoke");

      // Also verify @web.de with simulated VIES 4,000ms TIMEOUT
      const timeoutRes = await postVerifyRepairer(
        new Request("https://id.brand-a.de/api/dpp/verify-repairer", {
          method: "POST",
          headers: { Host: "id.brand-a.de", "Content-Type": "application/json" },
          body: JSON.stringify({
            gtin: BRAND_A_GTIN14,
            email: "ebike.service@web.de",
            vatId: "DE88TIMEOUT",
          }),
        })
      );
      expect(timeoutRes.status).toBe(200);
      const timeoutJson = (await timeoutRes.json()) as { verificationMode: string };
      expect(timeoutJson.verificationMode).toBe("PROVISIONAL_24H");

      // Execute one-click revocation via GET revokeUrl
      const revokeRes = await getVerifyRepairer(
        new Request(provBody.revokeUrl, {
          method: "GET",
          headers: { Host: "id.brand-a.de" },
        })
      );
      expect(revokeRes.status).toBe(200);
      const revokeJson = (await revokeRes.json()) as { status: string; revoked: boolean };
      expect(revokeJson.status).toBe("REVOKED");
      expect(revokeJson.revoked).toBe(true);

      // Verify revoked token is immediately blocked with HTTP 403 and leaks zero Tier 2 fields
      const blockedHtmlRes = await handleGs1PassportRequest(
        new Request(provBody.magicLinkUrl, {
          headers: { Host: "id.brand-a.de", Accept: "text/html" },
        }),
        {
          gtin: BRAND_A_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-2026_01.REV2",
        }
      );
      expect(blockedHtmlRes.status).toBe(403);
      expect(blockedHtmlRes.headers.get("cache-control")).toBe("private, no-store");
      const blockedHtml = await blockedHtmlRes.text();
      expect(blockedHtml).not.toContain(SECRET_BOM_MARKER);
      expect(blockedHtml).not.toContain(SECRET_TOOL_MARKER);

      const blockedJsonRes = await handleGs1PassportRequest(
        new Request(provBody.magicLinkUrl, {
          headers: { Host: "id.brand-a.de", Accept: "application/ld+json" },
        }),
        {
          gtin: BRAND_A_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-2026_01.REV2",
        }
      );
      expect(blockedJsonRes.status).toBe(403);
      const blockedJsonText = await blockedJsonRes.text();
      expect(blockedJsonText).not.toContain(SECRET_BOM_MARKER);
    });

    it("rejects invalid EU VAT syntax or VIES valid=false with 403, and queues micro-shops without VAT with 202", async () => {
      // Invalid VAT syntax
      const badSyntaxRes = await postVerifyRepairer(
        new Request("https://id.brand-a.de/api/dpp/verify-repairer", {
          method: "POST",
          headers: { Host: "id.brand-a.de", "Content-Type": "application/json" },
          body: JSON.stringify({
            gtin: BRAND_A_GTIN14,
            email: "shop@t-online.de",
            vatId: "XX-NOT-EU-1",
          }),
        })
      );
      expect(badSyntaxRes.status).toBe(403);

      // VIES valid === false
      const invalidViesRes = await postVerifyRepairer(
        new Request("https://id.brand-a.de/api/dpp/verify-repairer", {
          method: "POST",
          headers: { Host: "id.brand-a.de", "Content-Type": "application/json" },
          body: JSON.stringify({
            gtin: BRAND_A_GTIN14,
            email: "shop@t-online.de",
            vatId: "DE12345INVALID",
          }),
        })
      );
      expect(invalidViesRes.status).toBe(403);

      // Micro bicycle repair shop without VAT ID -> HTTP 202 QUEUED_FOR_OWNER_APPROVAL
      const microShopRes = await postVerifyRepairer(
        new Request("https://id.brand-a.de/api/dpp/verify-repairer", {
          method: "POST",
          headers: { Host: "id.brand-a.de", "Content-Type": "application/json" },
          body: JSON.stringify({
            gtin: BRAND_A_GTIN14,
            email: "fahrrad.keller@web.de",
          }),
        })
      );
      expect(microShopRes.status).toBe(202);
      const microJson = (await microShopRes.json()) as {
        status: string;
        verificationMode: string;
        grantToken?: string;
        notification: { requesterMaskedEmail: string };
      };
      expect(microJson.status).toBe("QUEUED_FOR_OWNER_APPROVAL");
      expect(microJson.verificationMode).toBe("OWNER_APPROVED");
      expect(microJson.grantToken).toBeUndefined();
      expect(microJson.notification.requesterMaskedEmail).toBe("f***@web.de");
    });

    it("unlocks AUTHORITY tier ONLY when a valid signed authority_token is verified", async () => {
      const authToken = await createAuthorityAccessToken({
        modelId: "mdl_brand_a_5kwh",
        authorityId: "BNetzA_DE_MarketSurveillance",
        expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
        secret: getDppHmacSecret(env),
      });

      const authRes = await handleGs1PassportRequest(
        new Request(
          `https://id.brand-a.de/01/${BRAND_A_GTIN14}/21/SN-2026_01.REV2?authority_token=${encodeURIComponent(
            authToken
          )}`,
          { headers: { Host: "id.brand-a.de", Accept: "application/ld+json" } }
        ),
        {
          gtin: BRAND_A_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-2026_01.REV2",
        }
      );
      expect(authRes.status).toBe(200);
      expect(authRes.headers.get("cache-control")).toBe("private, no-store");
      const authDoc = (await authRes.json()) as {
        viewer_tier: string;
        authority_fields?: { test_reports_compliance_proof: { value: string } };
      };
      expect(authDoc.viewer_tier).toBe("AUTHORITY");
      expect(authDoc.authority_fields?.test_reports_compliance_proof.value).toBe(
        SECRET_AUTHORITY_MARKER
      );
    });
  });

  describe("5. Bilingual EN/DE Importer Readiness Sheet (/api/dpp/importer-sheet)", () => {
    it("generates passing 4-point bilingual EN/DE JSON and HTML readiness proofs", async () => {
      const jsonRes = await getImporterSheet(
        new Request(
          `https://id.brand-a.de/api/dpp/importer-sheet?gtin=${BRAND_A_GTIN14}&format=json`,
          { headers: { Host: "id.brand-a.de" } }
        )
      );
      expect(jsonRes.status).toBe(200);
      expect(jsonRes.headers.get("set-cookie")).toBeNull();
      const report = (await jsonRes.json()) as {
        overallReady: boolean;
        bilingualLanguages: string[];
        checks: Array<{ id: string; passed: boolean }>;
        disclaimer: string;
      };
      expect(report.overallReady).toBe(true);
      expect(report.bilingualLanguages).toEqual(["EN", "DE"]);
      expect(report.checks).toHaveLength(4);
      expect(report.checks.every((c) => c.passed)).toBe(true);
      expect(report.disclaimer).toContain("35%");

      const htmlRes = await getImporterSheet(
        new Request(
          `https://id.brand-a.de/api/dpp/importer-sheet?gtin=${BRAND_A_GTIN14}&format=html`,
          { headers: { Host: "id.brand-a.de" } }
        )
      );
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get("content-type")).toContain("text/html");
      expect(htmlRes.headers.get("set-cookie")).toBeNull();
      const html = await htmlRes.text();
      expect(html).toContain("READY / BEREIT");
      expect(html).toContain("PASS / BESTANDEN");
    });

    it("enforces cross-tenant BYOC 404 and Mod-10 400 on importer-sheet and verify-repairer", async () => {
      const crossSheetRes = await getImporterSheet(
        new Request(
          `https://id.brand-b.de/api/dpp/importer-sheet?gtin=${BRAND_A_GTIN14}&format=json`,
          { headers: { Host: "id.brand-b.de" } }
        )
      );
      expect(crossSheetRes.status).toBe(404);

      const crossVerifyRes = await postVerifyRepairer(
        new Request("https://id.brand-b.de/api/dpp/verify-repairer", {
          method: "POST",
          headers: { Host: "id.brand-b.de", "Content-Type": "application/json" },
          body: JSON.stringify({
            gtin: BRAND_A_GTIN14,
            email: "meister@t-online.de",
            vatId: "DE123456789",
          }),
        })
      );
      expect(crossVerifyRes.status).toBe(404);

      const badCheckDigit = `${BRAND_A_GTIN14.slice(0, 13)}${(Number(BRAND_A_GTIN14.slice(-1)) + 1) % 10}`;
      const badSheetRes = await getImporterSheet(
        new Request(
          `https://id.brand-a.de/api/dpp/importer-sheet?gtin=${badCheckDigit}&format=json`,
          { headers: { Host: "id.brand-a.de" } }
        )
      );
      expect(badSheetRes.status).toBe(400);
    });
  });
});
