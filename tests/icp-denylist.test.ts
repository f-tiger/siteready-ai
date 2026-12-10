import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeGs1Mod10CheckDigit } from "@/lib/dpp/gs1";
import {
  buildThreeCutSmbDiagnostic,
  checkEnterpriseScopeSync,
} from "@/app/(marketing)/scorecard/eu-audit/[domain]/eu-audit-model";
import {
  SEARCH_VERIFIED_EU_ENERGY_SKUS_TOOL,
  searchVerifiedEuEnergySkus,
} from "../mcp/tools/search-eu-energy-skus";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

interface QualifyResult {
  qualified: boolean;
  skipped: boolean;
  domain: string;
  reason: string;
  matchedRule: string | null;
  detail: string;
  score: number;
  platform: string | null;
  verticals: string[];
  signals: string[];
  elapsedMs: number;
}

interface QualifyModule {
  checkEnterpriseDenylistSync: (rawTarget: string) => {
    blocked: boolean;
    hostname: string;
    matchedRule: string | null;
    reason: string | null;
  };
  qualifySmbTarget: (
    rawTarget: string,
    options?: {
      fetchFn?: typeof fetch;
      skippedLogPath?: string | false | null;
      timeoutMs?: number;
      skipPreflight?: boolean;
    }
  ) => Promise<QualifyResult>;
}

interface RadarReport {
  skipped: boolean;
  domain: string;
  reason?: string;
  mode?: string;
  dryRun?: boolean;
  elapsedMs: number;
  qualification?: {
    score: number;
    platform: string;
    verticals: string[];
  };
  cut1_bfsg_eaa?: {
    tags: string[];
    disclaimer: string;
    totalViolations: number;
    views: {
      homepage: { violationCount: number };
      cookieModal: { violationCount: number };
      productView: { violationCount: number };
    };
    artifactsUploaded: string[];
  };
  cut2_dpp_preview?: {
    watermark: string;
    extractedSku: {
      brand_name: string;
      model_name: string;
      battery_category: string;
      regulatory_mode: string;
    };
    public_fields: Record<
      string,
      {
        value: unknown;
        missing_reason: string | null;
        operator_confirmed: boolean;
      }
    >;
    preShipmentLockOffer: {
      priceUsd: number;
      ctaUrl: string;
    };
  };
  cut3_ai_procurement_ecoback?: {
    llmsTxtStatus: number;
    llmsTxtSpecVersion: string;
    suggestedLlmsTxtPreview: string;
    ecobackCalculatorPreview: {
      calculatorHost: string;
      badgeLabel: string;
    };
  };
  totalTargets?: number;
  qualifiedCount?: number;
  skippedCount?: number;
  results?: RadarReport[];
}

interface RunnerModule {
  runEuEnergyRadar: (options: {
    mode?: string;
    domain?: string;
    fixtureSmb?: boolean;
    csvPath?: string;
    dryRun?: boolean;
    skippedLogPath?: string | false | null;
    fetchFn?: typeof fetch;
  }) => Promise<RadarReport>;
}

async function loadQualifyModule(): Promise<QualifyModule> {
  const href = pathToFileURL(
    path.resolve(__dirname, "../tools/siteready-lead-radar/qualify-smb-target.mjs")
  ).href;
  return (await import(href)) as QualifyModule;
}

async function loadRunnerModule(): Promise<RunnerModule> {
  const href = pathToFileURL(
    path.resolve(__dirname, "../tools/siteready-lead-radar/eu-energy-runner.mjs")
  ).href;
  return (await import(href)) as RunnerModule;
}

function makeValidGtin14(prefix13: string): string {
  return `${prefix13}${computeGs1Mod10CheckDigit(prefix13)}`;
}

describe("Negative ICP Mandate — Enterprise Denylist, SMB Lead Radar, 3-Cut Audit & MCP Search", () => {
  let tmpDir: string;
  let skippedLogPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteready-icp-test-"));
    skippedLogPath = path.join(tmpDir, "skipped-enterprise.log");
  });

  afterEach(() => {
    clearDppTestEnv();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("rejects EVERY hard-blocked Tier-1 enterprise domain, regional subdomain, ccTLD variant & brand token in <500ms total with ZERO network calls", async () => {
    const { qualifySmbTarget } = await loadQualifyModule();

    const forbiddenFetch = vi.fn(async () => {
      throw new Error("Network fetch MUST NOT be called for denylisted enterprise domains!");
    }) as unknown as typeof fetch;

    const enterpriseTargets = [
      "ecoflow.com",
      "de.ecoflow.com",
      "ecoflow.de",
      "anker.com",
      "anker.de",
      "ankersolix.com",
      "eu.ankersolix.com",
      "sigenergy.com",
      "shop.de.sigenergy.com",
      "sigenergy.de",
      "https://思格.cn",
      "jackery.com",
      "jackery.de",
      "bluettipower.com",
      "bluettipower.eu",
      "bluetti.de",
      "zendure.com",
      "zendure.de",
      "byd.com",
      "huawei.com",
      "sungrowpower.com",
      "growatt.com",
      "goodwe.com",
      "deyeinverter.com",
      "catl.com",
      "sonnen.de",
      "senec.com",
      "tesla.com",
      "bosch-ebike.com",
      "shimano.com",
      "giant-bicycles.com",
      "specialized.com",
    ];

    const startedAt = performance.now();
    for (const target of enterpriseTargets) {
      const result = await qualifySmbTarget(target, {
        fetchFn: forbiddenFetch,
        skippedLogPath,
      });
      expect(result.qualified).toBe(false);
      expect(result.skipped).toBe(true);
      expect(result.reason).toBe("enterprise_denylist");
      expect(result.elapsedMs).toBeLessThan(50);

      // Edge-safe scorecard gate must also reject synchronously
      const edgeScope = checkEnterpriseScopeSync(target);
      expect(edgeScope.outOfScope).toBe(true);
    }
    const totalElapsedMs = performance.now() - startedAt;

    expect(totalElapsedMs).toBeLessThan(500);
    expect(forbiddenFetch).not.toHaveBeenCalled();

    const logLines = fs
      .readFileSync(skippedLogPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { domain: string; reason: string });
    expect(logLines.length).toBe(enterpriseTargets.length);
    expect(logLines.every((entry) => entry.reason === "enterprise_denylist")).toBe(true);
  });

  it("enforces synchronous SSRF blocking on localhost, RFC1918 private IPs, link-local metadata, and non-HTTP(S) schemes", async () => {
    const { qualifySmbTarget } = await loadQualifyModule();
    const forbiddenFetch = vi.fn() as unknown as typeof fetch;

    const ssrfTargets = [
      "localhost",
      "http://localhost:3000/admin",
      "http://127.0.0.1:8080",
      "http://10.0.0.42",
      "http://172.16.5.10",
      "http://172.31.255.254",
      "http://192.168.1.1",
      "http://169.254.169.254/latest/meta-data",
      "ftp://rhein-pedelec.de/catalog.csv",
      "file:///etc/passwd",
    ];

    for (const unsafe of ssrfTargets) {
      const res = await qualifySmbTarget(unsafe, {
        fetchFn: forbiddenFetch,
        skippedLogPath: false,
      });
      expect(res.qualified).toBe(false);
      expect(res.skipped).toBe(true);
      expect(res.reason).toMatch(/^ssrf_blocked/);
    }
    expect(forbiddenFetch).not.toHaveBeenCalled();
  });

  it("rejects public-company IR/tickers, >15 hreflang links, Demandware/SAP Hybris headers, and existing /01/ GS1 DPP portals while boosting Shopify/WooCommerce/Shoplazza EU SMBs", async () => {
    const { qualifySmbTarget } = await loadQualifyModule();

    // 1. Public-company stock ticker (`NASDAQ:` / `HKEX:` / `/investor-relations`)
    const tickerRes = await qualifySmbTarget("listed-solar-corp.de", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(
          `<!doctype html><html><body><footer>Listed on NASDAQ: SOLR · <a href="/investor-relations">IR</a></footer></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        ),
    });
    expect(tickerRes.qualified).toBe(false);
    expect(tickerRes.reason).toBe("public_company_ir_ticker");

    const hkexRes = await qualifySmbTarget("hk-battery-group.eu", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(`<!doctype html><html><body>Stock Code: HKEX: 01211</body></html>`, {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    });
    expect(hkexRes.qualified).toBe(false);
    expect(hkexRes.reason).toBe("public_company_ir_ticker");

    // 2. > 15 hreflang country switchers
    const hreflangLinks = Array.from({ length: 17 }, (_, i) => {
      const locales = [
        "de-de",
        "de-at",
        "de-ch",
        "en-gb",
        "en-us",
        "fr-fr",
        "it-it",
        "es-es",
        "nl-nl",
        "pl-pl",
        "sv-se",
        "da-dk",
        "fi-fi",
        "no-no",
        "pt-pt",
        "cs-cz",
        "ja-jp",
      ];
      return `<link rel="alternate" hreflang="${locales[i]}" href="https://global-energy.eu/${locales[i]}" />`;
    }).join("\n");

    const multinationalRes = await qualifySmbTarget("global-energy.eu", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(`<!doctype html><html><head>${hreflangLinks}</head><body>Store</body></html>`, {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    });
    expect(multinationalRes.qualified).toBe(false);
    expect(multinationalRes.reason).toBe("excessive_hreflang_enterprise");

    // 3. Demandware / SAP Hybris enterprise commerce headers & markup
    const demandwareRes = await qualifySmbTarget("enterprise-bikes.de", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(`<!doctype html><html><body><div class="dwvar_bike_capacity"></div></body></html>`, {
          status: 200,
          headers: {
            "content-type": "text/html",
            server: "Demandware eCommerce Server",
          },
        }),
    });
    expect(demandwareRes.qualified).toBe(false);
    expect(demandwareRes.reason).toBe("enterprise_commerce_stack");

    const hybrisRes = await qualifySmbTarget("hybris-energy.de", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(`<!doctype html><html><body>Powered by SAP Hybris ycommerce</body></html>`, {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    });
    expect(hybrisRes.qualified).toBe(false);
    expect(hybrisRes.reason).toBe("enterprise_commerce_stack");

    // 4. Existing GS1 Digital Link `/01/04260000000017/21/SN1` DPP portal
    const existingDppRes = await qualifySmbTarget("already-compliant-akku.de", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(
          `<!doctype html><html lang="de"><body><a href="/01/04260000000017/21/SN1">EU-Batteriepass</a></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        ),
    });
    expect(existingDppRes.qualified).toBe(false);
    expect(existingDppRes.reason).toBe("existing_gs1_dpp_portal");

    // 5. Boosts Shopify, WooCommerce, and Shoplazza `.de` / `.eu` E-bike & balcony storage SMBs
    const shopifySmb = await qualifySmbTarget("rhein-pedelec-shop.de", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(
          `<!doctype html><html lang="de"><head><script src="https://cdn.shopify.com/s/trekkie.js"></script></head><body><h1>48V Pedelec E-Bike Akku 720 Wh &amp; Balkonkraftwerk Speicher 2.56 kWh LiFePO4</h1></body></html>`,
          { status: 200, headers: { "content-type": "text/html", "x-shopid": "99281" } }
        ),
    });
    expect(shopifySmb.qualified).toBe(true);
    expect(shopifySmb.platform).toBe("shopify");
    expect(shopifySmb.score).toBeGreaterThanOrEqual(80);
    expect(shopifySmb.verticals).toContain("LMT_EBIKE");
    expect(shopifySmb.verticals).toContain("INDUSTRIAL_OVER_2KWH");

    const wooSmb = await qualifySmbTarget("nordsee-balkonspeicher.de", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(
          `<!doctype html><html lang="de"><head><link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css" /></head><body><h1>5.12 kWh LiFePO4 Balkonkraftwerk Speicher</h1></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        ),
    });
    expect(wooSmb.qualified).toBe(true);
    expect(wooSmb.platform).toBe("woocommerce");
    expect(wooSmb.score).toBeGreaterThanOrEqual(70);

    const shoplazzaSmb = await qualifySmbTarget("alpine-powerstation.eu", {
      skippedLogPath,
      fetchFn: async () =>
        new Response(
          `<!doctype html><html lang="de"><head><meta name="generator" content="Shoplazza" /></head><body><h1>1.28 kWh LiFePO4 Portable Power Station</h1></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        ),
    });
    expect(shoplazzaSmb.qualified).toBe(true);
    expect(shoplazzaSmb.platform).toBe("shoplazza");
    expect(shoplazzaSmb.score).toBeGreaterThanOrEqual(70);
  });

  it("skips de.ecoflow.com and sigenergy.com in <500ms and produces a complete, truthful 3-Cut report on --fixture-smb --dry-run", async () => {
    const { runEuEnergyRadar } = await loadRunnerModule();

    const startSkip = performance.now();
    const skipEcoflow = await runEuEnergyRadar({
      mode: "eu-energy",
      domain: "de.ecoflow.com",
      dryRun: true,
      skippedLogPath,
    });
    const skipSigenergy = await runEuEnergyRadar({
      mode: "eu-energy",
      domain: "sigenergy.com",
      dryRun: true,
      skippedLogPath,
    });
    const skipElapsed = performance.now() - startSkip;

    expect(skipElapsed).toBeLessThan(500);
    expect(skipEcoflow.skipped).toBe(true);
    expect(skipEcoflow.reason).toBe("enterprise_denylist");
    expect(skipSigenergy.skipped).toBe(true);
    expect(skipSigenergy.reason).toBe("enterprise_denylist");

    // Run `--fixture-smb --dry-run`
    const fixtureReport = await runEuEnergyRadar({
      mode: "eu-energy",
      fixtureSmb: true,
      dryRun: true,
      skippedLogPath,
    });

    expect(fixtureReport.skipped).toBe(false);
    expect(fixtureReport.elapsedMs).toBeLessThan(15_000);
    expect(fixtureReport.qualification?.platform).toBe("shopify");

    // Cut 1: WCAG 2.2 AA / BFSG / EAA findings + ~35% disclaimer
    expect(fixtureReport.cut1_bfsg_eaa?.tags).toEqual([
      "wcag2a",
      "wcag2aa",
      "wcag21aa",
      "wcag22aa",
    ]);
    expect(fixtureReport.cut1_bfsg_eaa?.disclaimer).toContain("35%");
    expect(fixtureReport.cut1_bfsg_eaa?.totalViolations).toBeGreaterThan(0);
    expect(fixtureReport.cut1_bfsg_eaa?.artifactsUploaded).toEqual([]);

    // Cut 2: Watermarked German DPP Preview — public specs extracted, lab fields strictly NULL
    const cut2 = fixtureReport.cut2_dpp_preview!;
    expect(cut2.watermark).toContain("VORSCHAU");
    expect(cut2.extractedSku.regulatory_mode).toBe("ITEM_DPP");
    expect(cut2.public_fields.energy_capacity_kwh.value).toBe(2.56);
    expect(cut2.public_fields.nominal_voltage_v.value).toBe(51.2);
    expect(cut2.public_fields.rated_capacity_ah.value).toBe(50);
    expect(cut2.public_fields.chemistry.value).toBe("LiFePO4");

    // Truthfulness check (`GEMINI.md` §6): lab metrics MUST remain null with missing_reason
    expect(cut2.public_fields.carbon_footprint_kg_co2e_per_kwh.value).toBeNull();
    expect(cut2.public_fields.carbon_footprint_kg_co2e_per_kwh.missing_reason).toBeTruthy();
    expect(cut2.public_fields.recycled_content_shares_pct.value).toBeNull();
    expect(cut2.public_fields.recycled_content_shares_pct.missing_reason).toBeTruthy();
    expect(cut2.preShipmentLockOffer.priceUsd).toBe(79);
    expect(cut2.preShipmentLockOffer.ctaUrl).toContain("/eu-battery?domain=");

    // Cut 3: /llms.txt v2.1 + getecoback.com calculator badge preview
    const cut3 = fixtureReport.cut3_ai_procurement_ecoback!;
    expect(cut3.llmsTxtStatus).toBe(404);
    expect(cut3.llmsTxtSpecVersion).toBe("2.1-nov-2026");
    expect(cut3.suggestedLlmsTxtPreview).toContain("Base URL:");
    expect(cut3.suggestedLlmsTxtPreview).not.toContain("## Optional");
    expect(cut3.ecobackCalculatorPreview.calculatorHost).toBe("getecoback.com");
    expect(cut3.ecobackCalculatorPreview.badgeLabel).toBe("EU-DPP Datenblatt Verifiziert");

    // Sample CSV batch check
    const sampleCsvPath = path.resolve(
      __dirname,
      "../tools/siteready-lead-radar/eu-energy-targets.sample.csv"
    );
    const csvReport = await runEuEnergyRadar({
      mode: "eu-energy",
      csvPath: sampleCsvPath,
      dryRun: true,
      skippedLogPath,
    });
    expect(csvReport.totalTargets).toBeGreaterThanOrEqual(4);
    expect(csvReport.skippedCount).toBe(0);
    expect(csvReport.qualifiedCount).toBe(csvReport.totalTargets);
  });

  it("builds Edge-safe 3-Cut SMB diagnostic view data and enforces zero Playwright imports in apps/web and mcp", async () => {
    const { enterpriseBlocked, diagnostic } = await buildThreeCutSmbDiagnostic(
      "rhein-pedelec-manufaktur.de",
      {
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: async (input) => {
          const url = String(input);
          if (url.endsWith("/llms.txt")) {
            return new Response("Not Found", { status: 404 });
          }
          return new Response(
            `<!doctype html><html><head><title>Rhein Pedelec 48V 15Ah</title></head><body><div id="cookie-banner">Cookies</div><h1>Rhein Pedelec Akku 0.72 kWh 48V 15Ah LiFePO4</h1><img src="/akku.jpg" /></body></html>`,
            { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
          );
        },
      }
    );

    expect(enterpriseBlocked).toBeNull();
    expect(diagnostic).not.toBeNull();
    expect(diagnostic!.lock79Href).toBe("/eu-battery?domain=rhein-pedelec-manufaktur.de");
    expect(diagnostic!.cut1.disclaimer).toContain("35%");
    expect(diagnostic!.cut2.regulatoryMode).toBe("ITEM_DPP");
    const carbonSlot = diagnostic!.cut2.slots.find(
      (s) => s.key === "carbon_footprint_kg_co2e_per_kwh"
    );
    expect(carbonSlot?.valueDisplay).toBeNull();
    expect(carbonSlot?.missingReasonDe).toContain("null");
    expect(diagnostic!.cut3.generatedLlmsPreview).not.toContain("## Optional");

    // Verify zero `playwright` / `@axe-core/playwright` imports in `apps/web/src/app/(marketing)/scorecard/eu-audit` and `mcp/`
    const scorecardPageSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        "../apps/web/src/app/(marketing)/scorecard/eu-audit/[domain]/page.tsx"
      ),
      "utf8"
    );
    const scorecardModelSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        "../apps/web/src/app/(marketing)/scorecard/eu-audit/[domain]/eu-audit-model.ts"
      ),
      "utf8"
    );
    const mcpToolSrc = fs.readFileSync(
      path.resolve(__dirname, "../mcp/tools/search-eu-energy-skus.ts"),
      "utf8"
    );

    for (const src of [scorecardPageSrc, scorecardModelSrc, mcpToolSrc]) {
      expect(src).not.toMatch(/from\s+["']playwright["']/);
      expect(src).not.toMatch(/from\s+["']@axe-core\/playwright["']/);
    }
  });

  it("queries SQLite-backed DB_EU via searchVerifiedEuEnergySkus and filters by category, min_capacity_kwh, and chemistry while excluding LOCKED_PRE_SHIPMENT and unconfirmed models", async () => {
    expect(SEARCH_VERIFIED_EU_ENERGY_SKUS_TOOL.name).toBe("search_verified_eu_energy_skus");
    expect(SEARCH_VERIFIED_EU_ENERGY_SKUS_TOOL.annotations.readOnlyHint).toBe(true);
    expect(SEARCH_VERIFIED_EU_ENERGY_SKUS_TOOL.annotations.destructiveHint).toBe(false);
    expect(SEARCH_VERIFIED_EU_ENERGY_SKUS_TOOL.annotations.idempotentHint).toBe(true);

    const env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
    });

    // Seed 2 tenants (1 default mirror, 1 BYOC custom hostname)
    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "ten_nordlicht",
        "hash_pro_1",
        "PRO_1499",
        "dpp.nordlicht-speicher.de",
        "Nordlicht Speicher GmbH",
        "https://nordlicht-speicher.de/impressum"
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "ten_rheinbike",
        "hash_single_2",
        "SINGLE_499",
        null,
        "Rhein Pedelec Manufaktur GmbH",
        "https://rhein-pedelec.de/impressum"
      )
      .run();

    const gtinBalconyLfp = makeValidGtin14("0426000000101");
    const gtinEbikeNmc = makeValidGtin14("0426000000102");
    const gtinLockedDraft = makeValidGtin14("0426000000103");
    const gtinUnconfirmed = makeValidGtin14("0426000000104");

    const mkSlot = <T>(value: T) => ({
      value,
      visibility_tier: "PUBLIC",
      confidence_score: 0.99,
      missing_reason: null,
      operator_confirmed: true,
    });

    // Model 1: PUBLISHED + operator_confirmed=1 (>2kWh LiFePO4 Balcony Storage)
    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "mdl_nordlicht_5120",
        "ten_nordlicht",
        gtinBalconyLfp,
        "ITEM_DPP",
        JSON.stringify({
          brand_name: "Nordlicht",
          model_name: "Nordlicht BalkonSpeicher 5.12",
          battery_category: "INDUSTRIAL_OVER_2KWH",
          de_store_utm_url:
            "https://nordlicht-speicher.de/products/5120?utm_source=siteready_dpp",
          public_fields: {
            energy_capacity_kwh: mkSlot(5.12),
            rated_capacity_ah: mkSlot(100),
            nominal_voltage_v: mkSlot(51.2),
            chemistry: mkSlot("LiFePO4 (LFP)"),
            battery_mass_kg: mkSlot(46.5),
            carbon_footprint_kg_co2e_per_kwh: mkSlot(61.4),
            carbon_footprint_performance_class: mkSlot("B"),
            expected_cycle_life: mkSlot({
              cycles: 6000,
              reference_test: "IEC 62619 @ 25C 80% DoD",
              capacity_retention_pct: 80,
            }),
          },
        }),
        JSON.stringify({ detailed_composition_bom: "NDA_SECRET_BOM" }),
        JSON.stringify({ test_reports_compliance_proof: "AUTHORITY_ONLY_PDF" }),
        1,
        "PUBLISHED"
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_units (unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind("unit_nl_1", "mdl_nordlicht_5120", gtinBalconyLfp, "SERIAL", "NL2027-0001", "ORIGINAL")
      .run();

    // Model 2: PUBLISHED + operator_confirmed=1 (0.72 kWh NMC E-bike battery)
    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "mdl_rhein_720",
        "ten_rheinbike",
        gtinEbikeNmc,
        "ITEM_DPP",
        JSON.stringify({
          brand_name: "RheinPedelec",
          model_name: "RheinPack Intube 720",
          battery_category: "LMT_EBIKE",
          public_fields: {
            energy_capacity_kwh: mkSlot(0.72),
            rated_capacity_ah: mkSlot(15),
            nominal_voltage_v: mkSlot(48),
            chemistry: mkSlot("NMC811"),
            battery_mass_kg: mkSlot(3.8),
          },
        }),
        "{}",
        "{}",
        1,
        "PUBLISHED"
      )
      .run();

    // Model 3: LOCKED_PRE_SHIPMENT ($79 lock — MUST NEVER be returned!)
    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "mdl_locked_79",
        "ten_nordlicht",
        gtinLockedDraft,
        "ITEM_DPP",
        JSON.stringify({
          brand_name: "Nordlicht",
          model_name: "Locked Carton Print Draft",
          battery_category: "INDUSTRIAL_OVER_2KWH",
          public_fields: {
            energy_capacity_kwh: mkSlot(10.24),
            chemistry: mkSlot("LiFePO4"),
          },
        }),
        1,
        "LOCKED_PRE_SHIPMENT"
      )
      .run();

    // Model 4: PUBLISHED in column but operator_confirmed = 0 (MUST NEVER be returned!)
    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "mdl_unconfirmed",
        "ten_rheinbike",
        gtinUnconfirmed,
        "ITEM_DPP",
        JSON.stringify({
          brand_name: "RheinPedelec",
          model_name: "Unconfirmed Prototype",
          battery_category: "LMT_EBIKE",
          public_fields: {
            energy_capacity_kwh: mkSlot(0.9),
            chemistry: mkSlot("LiFePO4"),
          },
        }),
        0,
        "PUBLISHED"
      )
      .run();

    // Unfiltered search returns ONLY the 2 published & operator_confirmed models
    const allVerified = await searchVerifiedEuEnergySkus({});
    expect(allVerified.isError).toBe(false);
    expect(allVerified.total).toBe(2);
    expect(allVerified.items.map((i) => i.model_id).sort()).toEqual([
      "mdl_nordlicht_5120",
      "mdl_rhein_720",
    ]);

    // Ensure zero restricted/authority leakage in serialized MCP text output
    const rawMcpText = allVerified.content[0]!.text;
    expect(rawMcpText).not.toContain("NDA_SECRET_BOM");
    expect(rawMcpText).not.toContain("AUTHORITY_ONLY_PDF");

    // Filter by min_capacity_kwh >= 2.0 and case-insensitive chemistry "lifepo4"
    const storageRes = await searchVerifiedEuEnergySkus({
      category: "INDUSTRIAL_OVER_2KWH",
      min_capacity_kwh: 2.0,
      chemistry: "lifepo4",
    });
    expect(storageRes.total).toBe(1);
    const card = storageRes.items[0]!;
    expect(card.model_id).toBe("mdl_nordlicht_5120");
    expect(card.capacity_kwh).toBe(5.12);
    expect(card.dpp_public_url).toBe(
      `https://dpp.nordlicht-speicher.de/01/${gtinBalconyLfp}/21/NL2027-0001`
    );

    // Filter by LMT_EBIKE + case-insensitive "nmc"
    const ebikeRes = await searchVerifiedEuEnergySkus({
      category: "LMT_EBIKE",
      chemistry: "nmc",
    });
    expect(ebikeRes.total).toBe(1);
    expect(ebikeRes.items[0]!.model_id).toBe("mdl_rhein_720");
    expect(ebikeRes.items[0]!.dpp_public_url).toBe(
      `https://siteready.agiscorecard.com/01/${gtinEbikeNmc}/21/SN-VERIFIED`
    );
  });
});
