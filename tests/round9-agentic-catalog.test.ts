import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GET as getAgentCatalogRoute,
  OPTIONS as optionsAgentCatalogRoute,
} from "@/app/api/public/agent-catalog/[tenant_or_domain]/route";
import {
  type DppCloudflareEnv,
  createInMemoryDppEnv,
} from "@/lib/dpp/runtime";
import { validateZeroNegativeIcpInText } from "@/lib/seo/seed-clusters";
import {
  QUERY_AGENTIC_HARDWARE_CATALOG_TOOL,
  VERIFIED_SMB_REFERENCE_CATALOG,
  executeQueryAgenticHardwareCatalogMcpTool,
  queryAgenticHardwareCatalog,
  sanitizeMerchantStorefrontUrl,
} from "../mcp/tools/query-agentic-hardware-catalog";
import { SqliteD1Adapter, clearDppTestEnv } from "./helpers/dpp-sql-env";

const REPO_ROOT = path.resolve(__dirname, "..");

function loadRound9CatalogMigrationsSql(): string {
  const migrationsDir = path.join(REPO_ROOT, "apps/web/migrations");
  const requiredMigrations = [
    "0001_eu_dpp.sql",
    "0002_gtm_telemetry.sql",
    "0005_compounding_flywheel.sql",
    "0007_round9_litigation_and_agent_feed.sql",
  ];
  return requiredMigrations
    .map((file) => fs.readFileSync(path.join(migrationsDir, file), "utf8"))
    .join("\n\n");
}

async function seedRound9CatalogDatabase(env: DppCloudflareEnv): Promise<void> {
  const db = env.DB_EU;
  const now = "2026-12-12T03:00:00.000Z";

  // 1. Paid/verified SMB #1: NordSpeicher Energy (2 balcony storage LiFePO4 SKUs, VDE-4105 verified)
  await db
    .prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "ten_nordspeicher",
      "hash_nordspeicher_pro_1499",
      "PRO_1499",
      "dpp.nordspeicher-energy.de",
      "NordSpeicher Energy GmbH",
      "https://nordspeicher-energy.de/impressum",
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO gtm_leads (
         domain, brand_name, legal_entity, entity_region, sub_vertical, flagship_sku,
         wcag_critical_count, audit_live_verified, outreach_channel, outreach_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "nordspeicher-energy.de",
      "NordSpeicher Energy",
      "NordSpeicher Energy GmbH",
      "DE_EU",
      "BALCONY_STORAGE",
      "NS-5120-LFP",
      0,
      1,
      "EMAIL_AND_LINKEDIN",
      "PAID_ANNUAL",
      now,
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO storefront_litigation_audits (
         domain, bfsg_sec14_annex3_missing_fields_json, untagged_pdf_urls_json,
         reflow_320px_overflow, cookie_modal_focus_trap, vde_4105_plug_play_risk_claims_json,
         evidence_sha256, audited_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "nordspeicher-energy.de",
      "[]",
      "[]",
      0,
      0,
      "[]",
      "sha256_nordspeicher_clean_baseline_001",
      now
    )
    .run();

  // SKU 1A: 5.12 kWh @ 1,490 EUR -> 291.02 EUR/kWh (cheapest EUR/kWh, carbon footprint attested)
  await db
    .prepare(
      `INSERT INTO dpp_models (
         model_id, tenant_id, gtin14, regulatory_mode, public_json, manual_wcag_html,
         operator_confirmed, status, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "mdl_ns_5120",
      "ten_nordspeicher",
      "04260791230024",
      "ITEM_DPP",
      JSON.stringify({
        brand_name: "NordSpeicher Energy",
        model_name: "NordSpeicher BalkonVault 5120",
        sku: "NS-5120-LFP",
        battery_category: "INDUSTRIAL_OVER_2KWH",
        sub_vertical: "BALCONY_STORAGE",
        price_eur: 1490,
        warranty_years: 10,
        availability: "IN_STOCK",
        vde_4105_verified: true,
        // Includes userinfo + query tokens to verify strict URL credential/query sanitization
        merchant_product_url:
          "https://tracking_user:secret@nordspeicher-energy.de/products/balkonvault-5120?utm_source=ai&session_secret=xyz#buy",
        public_fields: {
          energy_capacity_kwh: {
            value: 5.12,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          nominal_voltage_v: {
            value: 51.2,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          rated_capacity_ah: {
            value: 100,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          chemistry: {
            value: "LiFePO4",
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          expected_cycle_life: {
            value: {
              cycles: 6000,
              reference_test: "IEC 62619 @ 25C",
              capacity_retention_pct: 80,
            },
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          eu_declaration_of_conformity_url: {
            value: "https://nordspeicher-energy.de/compliance/eu-doc-ns5120.pdf",
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          carbon_footprint_kg_co2e_per_kwh: {
            value: 61.4,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          carbon_footprint_performance_class: {
            value: "B",
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
        },
      }),
      "<section id='accessible-manual'><h2>NordSpeicher Bedienungsanleitung (WCAG 2.2 AA)</h2></section>",
      1,
      "PUBLISHED",
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO dpp_registry_readiness (
         model_id, gtin14, economic_operator_eori_present, unique_product_id_uri,
         backup_arrangement_declared, tamper_hash_root, nov2026_ec_guideline_pass, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "mdl_ns_5120",
      "04260791230024",
      1,
      "https://dpp.nordspeicher-energy.de/01/04260791230024/21/NS5120-0001",
      1,
      "tamper_root_ns5120_sha256",
      1,
      now
    )
    .run();

  // SKU 1B: 2.56 kWh @ 920 EUR -> 359.38 EUR/kWh (carbon_footprint unconfirmed -> must stay null with missing_reason)
  await db
    .prepare(
      `INSERT INTO dpp_models (
         model_id, tenant_id, gtin14, regulatory_mode, public_json, manual_wcag_html,
         operator_confirmed, status, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "mdl_ns_2560",
      "ten_nordspeicher",
      "04260791230017",
      "ITEM_DPP",
      JSON.stringify({
        brand_name: "NordSpeicher Energy",
        model_name: "NordSpeicher BalkonCompact 2560",
        sku: "NS-2560-LFP",
        battery_category: "INDUSTRIAL_OVER_2KWH",
        sub_vertical: "BALCONY_STORAGE",
        price_eur: 920,
        warranty_years: 10,
        availability: "IN_STOCK",
        vde_4105_verified: true,
        merchant_product_url:
          "https://nordspeicher-energy.de/products/balkoncompact-2560",
        public_fields: {
          energy_capacity_kwh: {
            value: 2.56,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          nominal_voltage_v: {
            value: 51.2,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          rated_capacity_ah: {
            value: 50,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          chemistry: {
            value: "LiFePO4",
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          expected_cycle_life: {
            value: {
              cycles: 6000,
              reference_test: "IEC 62619",
              capacity_retention_pct: 80,
            },
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          carbon_footprint_kg_co2e_per_kwh: {
            value: null,
            visibility_tier: "PUBLIC",
            confidence_score: null,
            missing_reason:
              "TÜV Rheinland ISO 14067 LCA report scheduled Q1 2027; unverified lab figures omitted.",
            operator_confirmed: false,
          },
        },
      }),
      "<section id='accessible-manual'><h2>BalkonCompact 2560 Manual</h2></section>",
      1,
      "PUBLISHED",
      now
    )
    .run();

  // 2. SMB #2: AlpenVolt Systems (3.20 kWh @ 999 EUR -> 312.19 EUR/kWh, BUT has VDE-4105 >800W Plug&Play risk claim!)
  await db
    .prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "ten_alpenvolt",
      "hash_alpenvolt_single_499",
      "SINGLE_499",
      null,
      "AlpenVolt Systems GmbH",
      "https://alpenvolt-solar.de/impressum",
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO storefront_litigation_audits (
         domain, bfsg_sec14_annex3_missing_fields_json, untagged_pdf_urls_json,
         reflow_320px_overflow, cookie_modal_focus_trap, vde_4105_plug_play_risk_claims_json,
         evidence_sha256, audited_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "alpenvolt-solar.de",
      '["schlichtungsstelle_contact"]',
      "[]",
      0,
      1,
      '["2400W Schuko Plug & Play ohne Elektriker"]',
      "sha256_alpenvolt_risk_001",
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO dpp_models (
         model_id, tenant_id, gtin14, regulatory_mode, public_json, manual_wcag_html,
         operator_confirmed, status, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "mdl_av_3200",
      "ten_alpenvolt",
      "04260791230055",
      "ITEM_DPP",
      JSON.stringify({
        brand_name: "AlpenVolt Systems",
        model_name: "AlpenVolt Maxx 3200",
        sku: "AV-3200-LFP",
        battery_category: "INDUSTRIAL_OVER_2KWH",
        sub_vertical: "BALCONY_STORAGE",
        price_eur: 999,
        warranty_years: 8,
        availability: "IN_STOCK",
        merchant_product_url: "https://alpenvolt-solar.de/products/maxx-3200",
        public_fields: {
          energy_capacity_kwh: {
            value: 3.2,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          chemistry: {
            value: "LiFePO4",
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
        },
      }),
      null,
      1,
      "PUBLISHED",
      now
    )
    .run();

  // 3. SMB #3: RheinRad Mobility (48V 15Ah = 0.72 kWh LMT E-bike battery pack @ 389 EUR -> 540.28 EUR/kWh)
  await db
    .prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "ten_rheinrad",
      "hash_rheinrad_single_499",
      "SINGLE_499",
      "dpp.rheinrad-ebikes.de",
      "RheinRad Mobility GmbH",
      "https://rheinrad-ebikes.de/impressum",
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO dpp_models (
         model_id, tenant_id, gtin14, regulatory_mode, public_json, manual_wcag_html,
         operator_confirmed, status, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "mdl_rr_48v15",
      "ten_rheinrad",
      "04260791230031",
      "ITEM_DPP",
      JSON.stringify({
        brand_name: "RheinRad Mobility",
        model_name: "RheinRad TrekkingPack 48V 15Ah",
        sku: "RR-48V15-LMT",
        battery_category: "LMT_EBIKE",
        sub_vertical: "EBIKE",
        price_eur: 389,
        warranty_years: 3,
        availability: "IN_STOCK",
        bfsg_sec14_accessible_manual_url:
          "https://rheinrad-ebikes.de/manuals/rr-48v15-wcag.html",
        merchant_product_url:
          "https://rheinrad-ebikes.de/products/trekkingpack-48v-15ah",
        public_fields: {
          energy_capacity_kwh: {
            value: 0.72,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          nominal_voltage_v: {
            value: 48,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          rated_capacity_ah: {
            value: 15,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          chemistry: {
            value: "NMC-811",
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          expected_cycle_life: {
            value: {
              cycles: 1000,
              reference_test: "EN 50604-1",
              capacity_retention_pct: 80,
            },
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          eu_declaration_of_conformity_url: {
            value: "https://rheinrad-ebikes.de/compliance/ce-doc-48v15.pdf",
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
        },
      }),
      "<section><h2>RheinRad 48V Manual</h2></section>",
      1,
      "PUBLISHED",
      now
    )
    .run();

  // 4. Opted-out SMB domain in `gtm_public_optouts` (must NEVER appear in multi-brand queries and must return HTTP 404)
  await db
    .prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "ten_optedout_brand",
      "hash_optedout_499",
      "SINGLE_499",
      null,
      "SpreeSolar GmbH",
      "https://spreesolar-optout.de/impressum",
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO dpp_models (
         model_id, tenant_id, gtin14, regulatory_mode, public_json, manual_wcag_html,
         operator_confirmed, status, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "mdl_optout_1",
      "ten_optedout_brand",
      "04260791230048",
      "ITEM_DPP",
      JSON.stringify({
        brand_name: "SpreeSolar",
        model_name: "SpreeSolar Hidden 2048",
        sku: "SS-2048",
        battery_category: "INDUSTRIAL_OVER_2KWH",
        price_eur: 599,
        merchant_product_url: "https://spreesolar-optout.de/products/ss-2048",
        public_fields: {
          energy_capacity_kwh: {
            value: 2.048,
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
          chemistry: {
            value: "LiFePO4",
            visibility_tier: "PUBLIC",
            confidence_score: 1,
            missing_reason: null,
            operator_confirmed: true,
          },
        },
      }),
      null,
      1,
      "PUBLISHED",
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO gtm_public_optouts (domain, verification_method, created_at)
       VALUES (?, ?, ?)`
    )
    .bind("spreesolar-optout.de", "ROBOTS_TXT", now)
    .run();

  // 5. Enterprise Negative ICP row seeded into DB_EU to verify defense-in-depth exclusion
  await db
    .prepare(
      `INSERT INTO gtm_leads (
         domain, brand_name, legal_entity, entity_region, sub_vertical, flagship_sku,
         wcag_critical_count, audit_snapshot_json, audit_live_verified,
         outreach_channel, outreach_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "de.ecoflow.com",
      "EcoFlow Europe",
      "EcoFlow Inc.",
      "DE_EU",
      "BALCONY_STORAGE",
      "EF-STREAM-ULTRA",
      2,
      JSON.stringify({
        sku: "EF-STREAM-ULTRA",
        model_name: "EcoFlow STREAM Ultra",
        rated_energy_kwh: 1.92,
        price_eur: 999,
        chemistry: "LiFePO4",
      }),
      1,
      "BLOCKED",
      "NEW",
      now,
      now
    )
    .run();
}

describe("Round-9 Track R9-2: Agentic Product Discovery Feeds (UCP / MCP & Schema.org JSON-LD)", () => {
  let env: DppCloudflareEnv;

  beforeEach(async () => {
    const sqliteDb = new SqliteD1Adapter(loadRound9CatalogMigrationsSql());
    env = createInMemoryDppEnv({
      DB_EU: sqliteDb,
      APP_URL: "https://siteready.agiscorecard.com",
    });
    globalThis.__DPP_TEST_ENV__ = env;
    await seedRound9CatalogDatabase(env);
  });

  afterEach(() => {
    clearDppTestEnv();
  });

  it("enforces 100% pure-JS Cloudflare Workers Edge bundle safety across all 3 production files", () => {
    const edgePaths = [
      "apps/web/src/lib/seo/agentic-catalog-compiler.ts",
      "apps/web/src/app/api/public/agent-catalog/[tenant_or_domain]/route.ts",
      "mcp/tools/query-agentic-hardware-catalog.ts",
    ];

    for (const relPath of edgePaths) {
      const source = fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
      expect(source).not.toMatch(/from\s+["']node:/);
      expect(source).not.toMatch(/require\(["']node:/);
      expect(source).not.toMatch(
        /from\s+["'](?:playwright|@axe-core\/playwright|puppeteer|sharp|canvas|node-canvas|archiver|pdfkit)["']/
      );
      expect(source).not.toMatch(/from\s+["']@siteready\/core-audit["']/);
    }

    // Verify tool definition and built-in SMB reference catalog contain zero Negative ICP brand mentions
    const toolTextCheck = validateZeroNegativeIcpInText(
      JSON.stringify(QUERY_AGENTIC_HARDWARE_CATALOG_TOOL)
    );
    expect(toolTextCheck.clean).toBe(true);

    const refTextCheck = validateZeroNegativeIcpInText(
      JSON.stringify(VERIFIED_SMB_REFERENCE_CATALOG)
    );
    expect(refTextCheck.clean).toBe(true);
  });

  it("sanitizes merchant storefront URLs strictly to canonical HTTPS and rejects non-HTTPS, SSRF, and Negative ICP URLs", () => {
    expect(
      sanitizeMerchantStorefrontUrl(
        "https://user:secret_pass@nordspeicher-energy.de/products/ns-5120?api_key=leak&token=123#checkout"
      )
    ).toBe("https://nordspeicher-energy.de/products/ns-5120");

    // Non-HTTPS rejected
    expect(
      sanitizeMerchantStorefrontUrl("http://nordspeicher-energy.de/products/ns-5120")
    ).toBeNull();
    expect(sanitizeMerchantStorefrontUrl("javascript:alert(1)")).toBeNull();

    // SSRF / Private / Loopback / Metadata rejected
    expect(sanitizeMerchantStorefrontUrl("https://localhost/products/pack")).toBeNull();
    expect(sanitizeMerchantStorefrontUrl("https://127.0.0.1/products/pack")).toBeNull();
    expect(sanitizeMerchantStorefrontUrl("https://10.0.0.5/products/pack")).toBeNull();
    expect(sanitizeMerchantStorefrontUrl("https://172.16.4.1/products/pack")).toBeNull();
    expect(sanitizeMerchantStorefrontUrl("https://192.168.1.10/products/pack")).toBeNull();
    expect(
      sanitizeMerchantStorefrontUrl("https://169.254.169.254/latest/meta-data")
    ).toBeNull();
    expect(sanitizeMerchantStorefrontUrl("https://[::1]/products/pack")).toBeNull();

    // Negative ICP rejected
    expect(
      sanitizeMerchantStorefrontUrl("https://de.ecoflow.com/products/stream")
    ).toBeNull();
    expect(
      sanitizeMerchantStorefrontUrl("https://sigenergy.com/en/products/sigenstor")
    ).toBeNull();
  });

  it("serves UCP/MCP JSON feed with verified specs, eur_per_kwh, sanitized Buy on Brand Store URLs, zero payment credentials, and zero Set-Cookie", async () => {
    const corsRes = await optionsAgentCatalogRoute();
    expect(corsRes.status).toBe(204);
    expect(corsRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(corsRes.headers.get("set-cookie")).toBeNull();

    const req = new Request(
      "https://siteready.agiscorecard.com/api/public/agent-catalog/nordspeicher-energy.de",
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    );
    const res = await getAgentCatalogRoute(req, {
      params: Promise.resolve({ tenant_or_domain: "nordspeicher-energy.de" }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe(
      "public, s-maxage=900, stale-while-revalidate=3600"
    );
    expect(res.headers.get("set-cookie")).toBeNull();

    const rawText = await res.text();
    // Strict "Discover in AI, Buy on Site" check: zero payment credential fields anywhere in payload
    expect(rawText).not.toMatch(
      /card_number|credit_card|cvv|cvc|payment_token|client_secret|stripe_key|creem_api_key|iban/i
    );

    const body = JSON.parse(rawText) as Record<string, any>;
    expect(body.ok).toBe(true);
    expect(body.resolved_domain).toBe("nordspeicher-energy.de");
    expect(body.total_products).toBe(2);
    expect(body.metadata.wcag_automated_coverage_disclaimer).toContain("35%");
    expect(body.metadata.byoc_liability_boundary).toContain("technical compliance compiler");

    // Objective eur_per_kwh ascending sort: 5.12 kWh (291.02 EUR/kWh) before 2.56 kWh (359.38 EUR/kWh)
    const [first, second] = body.products;
    expect(first.sku).toBe("NS-5120-LFP");
    expect(first.gtin14).toBe("04260791230024");
    expect(first.battery_category).toBe("INDUSTRIAL_OVER_2KWH");
    expect(first.chemistry).toBe("LiFePO4");
    expect(first.rated_energy_kwh).toBe(5.12);
    expect(first.rated_energy_wh).toBe(5120);
    expect(first.nominal_voltage_v).toBe(51.2);
    expect(first.rated_capacity_ah).toBe(100);
    expect(first.cycle_life).toBe(6000);
    expect(first.carbon_footprint).toBe(61.4);
    expect(first.eu_dpp_uri).toBe(
      "https://dpp.nordspeicher-energy.de/01/04260791230024/21/NS5120-0001"
    );
    expect(first.bfsg_sec14_accessible_manual_url).toBe(
      "https://dpp.nordspeicher-energy.de/01/04260791230024/21/NS5120-0001#accessible-manual"
    );
    expect(first.compliance_declarations).toEqual({
      eu_doc_ce_status: "VERIFIED_OPERATOR_ATTESTED",
      vde_ar_n_4105_2026_03_status: "VERIFIED_COMPLIANT",
      bfsg_wcag22_baseline_status: "AUTOMATED_BASELINE_PASS",
      nov2026_ec_registry_ready: true,
      evidentiary_state: "OPERATOR_ATTESTED_RECORD",
    });
    expect(first.pricing_and_warranty).toEqual({
      price_eur: 1490,
      currency: "EUR",
      eur_per_kwh: 291.02,
      warranty_years: 10,
      availability: "IN_STOCK",
    });
    // Credentials & query params stripped from merchant storefront URL
    expect(first.direct_storefront_Action).toEqual({
      checkout_mode: "REDIRECT_TO_MERCHANT_STOREFRONT",
      label: "Buy on Brand Store",
      merchant_product_url: "https://nordspeicher-energy.de/products/balkonvault-5120",
    });

    // Second item: unconfirmed carbon_footprint stays strictly null with missing_reason
    expect(second.sku).toBe("NS-2560-LFP");
    expect(second.pricing_and_warranty.eur_per_kwh).toBe(359.38);
    expect(second.carbon_footprint).toBeNull();
    expect(second.missing_reasons.carbon_footprint).toContain("ISO 14067");
  });

  it("negotiates Schema.org @graph JSON-LD (Product + EnergyConsumptionDetails + Offer + PropertyValue) via ?format=jsonld and Accept: application/ld+json", async () => {
    const jsonLdQueryReq = new Request(
      "https://siteready.agiscorecard.com/api/public/agent-catalog/ten_rheinrad?format=jsonld",
      { method: "GET" }
    );
    const res = await getAgentCatalogRoute(jsonLdQueryReq, {
      params: Promise.resolve({ tenant_or_domain: "ten_rheinrad" }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/ld+json; charset=utf-8");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const ld = (await res.json()) as Record<string, any>;
    expect(ld["@context"]).toBe("https://schema.org");
    expect(Array.isArray(ld["@graph"])).toBe(true);

    const productNode = ld["@graph"].find((n: any) => n["@type"] === "Product");
    const energyNode = ld["@graph"].find(
      (n: any) => n["@type"] === "EnergyConsumptionDetails"
    );
    expect(productNode).toBeDefined();
    expect(energyNode).toBeDefined();
    expect(productNode.sku).toBe("RR-48V15-LMT");
    expect(productNode.gtin14).toBe("04260791230031");
    expect(productNode.hasEnergyConsumptionDetails["@type"]).toBe(
      "EnergyConsumptionDetails"
    );
    expect(productNode.offers["@type"]).toBe("Offer");
    expect(productNode.offers.priceCurrency).toBe("EUR");
    expect(productNode.offers.price).toBe("389.00");
    expect(productNode.offers.url).toBe(
      "https://rheinrad-ebikes.de/products/trekkingpack-48v-15ah"
    );
    expect(
      productNode.additionalProperty.some(
        (p: any) => p["@type"] === "PropertyValue" && p.propertyID === "rated_energy_kwh"
      )
    ).toBe(true);
    expect(productNode.potentialAction).toEqual({
      "@type": "BuyAction",
      name: "Buy on Brand Store",
      target: "https://rheinrad-ebikes.de/products/trekkingpack-48v-15ah",
    });

    // Also test Accept: application/ld+json header content negotiation
    const acceptHeaderReq = new Request(
      "https://siteready.agiscorecard.com/api/public/agent-catalog/rheinrad-ebikes.de",
      {
        method: "GET",
        headers: { Accept: "application/ld+json" },
      }
    );
    const acceptRes = await getAgentCatalogRoute(acceptHeaderReq, {
      params: Promise.resolve({ tenant_or_domain: "rheinrad-ebikes.de" }),
    });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.headers.get("content-type")).toBe(
      "application/ld+json; charset=utf-8"
    );
  });

  it("returns HTTP 403 NEGATIVE_ICP_EXCLUDED for Negative ICP giants and HTTP 404 for opted-out or unknown domains", async () => {
    const enterpriseTargets = [
      "de.ecoflow.com",
      "ankersolix.com",
      "sigenergy.com",
      "bluettipower.eu",
      "sunsharetek.com",
      "bosch-ebike.com",
      encodeURIComponent("思格"),
    ];

    for (const target of enterpriseTargets) {
      const req = new Request(
        `https://siteready.agiscorecard.com/api/public/agent-catalog/${target}`
      );
      const res = await getAgentCatalogRoute(req, {
        params: Promise.resolve({ tenant_or_domain: target }),
      });
      expect(res.status).toBe(403);
      expect(res.headers.get("set-cookie")).toBeNull();
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.ok).toBe(false);
      expect(body.code).toBe("NEGATIVE_ICP_EXCLUDED");
    }

    // Opted-out domain (both by domain and by tenant_id) -> HTTP 404
    const optOutDomainRes = await getAgentCatalogRoute(
      new Request(
        "https://siteready.agiscorecard.com/api/public/agent-catalog/spreesolar-optout.de"
      ),
      { params: Promise.resolve({ tenant_or_domain: "spreesolar-optout.de" }) }
    );
    expect(optOutDomainRes.status).toBe(404);
    expect(optOutDomainRes.headers.get("set-cookie")).toBeNull();

    const optOutTenantRes = await getAgentCatalogRoute(
      new Request(
        "https://siteready.agiscorecard.com/api/public/agent-catalog/ten_optedout_brand"
      ),
      { params: Promise.resolve({ tenant_or_domain: "ten_optedout_brand" }) }
    );
    expect(optOutTenantRes.status).toBe(404);

    // Unknown SMB domain -> HTTP 404
    const unknownRes = await getAgentCatalogRoute(
      new Request(
        "https://siteready.agiscorecard.com/api/public/agent-catalog/nonexistent-smb-solar.de"
      ),
      { params: Promise.resolve({ tenant_or_domain: "nonexistent-smb-solar.de" }) }
    );
    expect(unknownRes.status).toBe(404);
  });

  it("filters and sorts multi-brand hardware deterministically in executeQueryAgenticHardwareCatalogMcpTool and blocks Negative ICP & payment params", async () => {
    // 1. All BALCONY_STORAGE (>2kWh): excludes opted-out SpreeSolar and seeded EcoFlow row, sorted by eur_per_kwh ascending
    const balconyAll = await executeQueryAgenticHardwareCatalogMcpTool({
      sub_vertical: "BALCONY_STORAGE",
      min_kwh: 2.0,
    });
    expect(balconyAll.isError).toBe(false);
    expect(balconyAll.total).toBe(3);
    expect(balconyAll.items.map((i) => i.sku)).toEqual([
      "NS-5120-LFP", // 291.02 EUR/kWh
      "AV-3200-LFP", // 312.19 EUR/kWh
      "NS-2560-LFP", // 359.38 EUR/kWh
    ]);
    expect(balconyAll.items.some((i) => i.domain.includes("ecoflow"))).toBe(false);
    expect(balconyAll.items.some((i) => i.domain.includes("spreesolar-optout"))).toBe(
      false
    );

    // 2. Filter BALCONY_STORAGE with require_vde_4105: true -> excludes AlpenVolt (which had a >800W Plug & Play risk claim)
    const balconyVdeOnly = await executeQueryAgenticHardwareCatalogMcpTool({
      sub_vertical: "BALCONY_STORAGE",
      require_vde_4105: true,
      require_verified_dpp: true,
      chemistry: "LiFePO4",
    });
    expect(balconyVdeOnly.isError).toBe(false);
    expect(balconyVdeOnly.total).toBe(2);
    expect(balconyVdeOnly.items.map((i) => i.sku)).toEqual([
      "NS-5120-LFP",
      "NS-2560-LFP",
    ]);

    // 3. Filter EBIKE
    const ebikeRes = await executeQueryAgenticHardwareCatalogMcpTool({
      sub_vertical: "EBIKE",
      max_price_eur: 500,
    });
    expect(ebikeRes.isError).toBe(false);
    expect(ebikeRes.total).toBe(1);
    expect(ebikeRes.items[0]?.sku).toBe("RR-48V15-LMT");
    expect(ebikeRes.items[0]?.battery_category).toBe("LMT_EBIKE");
    expect(ebikeRes.items[0]?.nominal_voltage_v).toBe(48);

    // 4. Negative ICP queries blocked
    for (const badArg of [
      { brand_or_domain: "de.ecoflow.com" },
      { tenant_or_domain: "sigenergy.com" },
      { query: "思格 SigenStor" },
      { query: "NASDAQ:TSLA" },
    ]) {
      const blocked = await executeQueryAgenticHardwareCatalogMcpTool(badArg);
      expect(blocked.isError).toBe(true);
      expect(blocked.total).toBe(0);
      expect(blocked.structuredContent.code).toBe("NEGATIVE_ICP_EXCLUDED");
    }

    // 5. Payment / in-chat checkout parameters strictly forbidden
    const paymentAttempt = await executeQueryAgenticHardwareCatalogMcpTool({
      sub_vertical: "BALCONY_STORAGE",
      payment_token: "tok_visa_1234",
    });
    expect(paymentAttempt.isError).toBe(true);
    expect(paymentAttempt.structuredContent.code).toBe("IN_CHAT_CHECKOUT_FORBIDDEN");

    // 6. Empty DB_EU fallback returns labeled verified SMB reference catalog sorted by eur_per_kwh
    const emptyDb = new SqliteD1Adapter(loadRound9CatalogMigrationsSql());
    const fallbackMcp = await executeQueryAgenticHardwareCatalogMcpTool(
      { sub_vertical: "BALCONY_STORAGE" },
      { db: emptyDb }
    );
    expect(fallbackMcp.isError).toBe(false);
    expect(fallbackMcp.structuredContent.catalog_source).toBe(
      "VERIFIED_SMB_REFERENCE_FALLBACK"
    );
    expect(fallbackMcp.structuredContent.is_reference_fallback).toBe(true);
    expect(fallbackMcp.total).toBe(2);
    expect(
      fallbackMcp.items[0]!.pricing_and_warranty.eur_per_kwh! <=
        fallbackMcp.items[1]!.pricing_and_warranty.eur_per_kwh!
    ).toBe(true);

    // Direct DB helper without fallback returns 0 items on empty DB
    const rawEmpty = await queryAgenticHardwareCatalog(emptyDb, {
      sub_vertical: "BALCONY_STORAGE",
    });
    expect(rawEmpty.ok).toBe(true);
    expect(rawEmpty.total).toBe(0);
  });

  it("exposes query_agentic_hardware_catalog on live POST /api/mcp JSON-RPC tools/list and tools/call", async () => {
    const { POST: postMcp } = await import("@/app/api/mcp/route");

    const listRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 901, method: "tools/list", params: {} }),
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(listJson.result.tools.map((t) => t.name)).toContain(
      "query_agentic_hardware_catalog"
    );

    const callRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 902,
          method: "tools/call",
          params: {
            name: "query_agentic_hardware_catalog",
            arguments: { sub_vertical: "BALCONY_STORAGE", require_vde_4105: true },
          },
        }),
      })
    );
    expect(callRes.status).toBe(200);
    const callJson = (await callRes.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(callJson.result.isError).toBe(false);
    const parsed = JSON.parse(callJson.result.content[0]!.text) as Record<string, unknown>;
    expect(parsed.ok).toBe(true);
    expect(parsed.commerce_architecture).toEqual({
      mode: "DISCOVER_IN_AI_BUY_ON_MERCHANT_SITE",
      in_chat_checkout_supported: false,
      checkout_execution: "REDIRECT_TO_MERCHANT_STOREFRONT",
    });
  });
});
