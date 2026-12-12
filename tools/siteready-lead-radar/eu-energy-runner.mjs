#!/usr/bin/env node
/**
 * SiteReady AI — Timeout-Hardened EU SMB Energy & Battery DPP Lead Radar Runner
 *
 * Strictly confined to CLI `tools/siteready-lead-radar/` (never imported by Cloudflare Worker).
 *
 * Execution Pipeline:
 * 1. Deterministic `qualifySmbTarget` gate FIRST (<5ms enterprise rejection; 5s pre-flight).
 *    Enterprise / denylisted targets (EcoFlow, Anker, Sigenergy/思格, Jackery, Bluetti, BYD, etc.)
 *    log to `skipped-enterprise.log` and return `{ skipped: true, domain, reason }` immediately
 *    without ever launching Playwright.
 * 2. Timeout-hardened Playwright + `@axe-core/playwright` audit (15s `domcontentloaded` + 1500ms
 *    settle timer — NEVER `networkidle`, preventing hangs on Shopify chat/pixel scripts), with
 *    deterministic offline `JSDOM` + `axe-core` execution for `--fixture-smb --dry-run` or CI
 *    environments without a cached Chromium binary.
 * 3. Extracts public battery SKU parameters (title, kWh, V, Ah, chemistry) and builds a
 *    truthful 3-Cut German SMB Diagnostic Report (BFSG/EAA WCAG 2.2 AA + Watermarked VO (EU)
 *    2023/1542 DPP Preview keeping unverified lab metrics `null` with `missing_reason` +
 *    `/llms.txt` v2.1 & `getecoback.com` verified badge preview).
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import axe from "axe-core";
import { JSDOM } from "jsdom";
import {
  appendSkippedEnterpriseLog,
  checkEnterpriseDenylistSync,
  qualifySmbTarget,
} from "./qualify-smb-target.mjs";
import { runGermanLitigationAudit } from "./german-litigation-checks.mjs";

const AXE_VM_SCRIPT = new vm.Script(axe.source);

export const WCAG_22_AA_TAGS = Object.freeze([
  "wcag2a",
  "wcag2aa",
  "wcag21aa",
  "wcag22aa",
]);

export const WCAG_COVERAGE_DISCLAIMER =
  "Automated DOM & axe-core checks cover ~35% of machine-testable WCAG 2.2 AA / German BFSG / EU EAA rules and do not constitute legal advice or full manual assistive-technology certification.";

export const DPP_WATERMARK_DE =
  "VORSCHAU · UNVERIFIZIERTER ÖFFENTLICHER SHOP-DATENSTAND · KEIN RECHTSGÜLTIGER EU-BATTERIEPASS (VO (EU) 2023/1542)";

export const FIXTURE_SMB_DOMAIN = "rhein-pedelec-manufaktur.de";

export const BUILTIN_SMB_FIXTURE = Object.freeze({
  domain: FIXTURE_SMB_DOMAIN,
  homepageHtml: `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Rhein Pedelec &amp; BalkonSpeicher Manufaktur Köln — 48V E-Bike Akkus &amp; 2.56 kWh LiFePO4</title>
    <link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0789/1234/t/2/assets/base.css" />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        "name": "Rhein Pedelec & Speicher Manufaktur GmbH",
        "url": "https://rhein-pedelec-manufaktur.de"
      }
    </script>
  </head>
  <body>
    <header>
      <a href="/"><img src="/cdn/logo-rhein-pedelec.svg" /></a>
      <button type="button" class="cart-drawer-toggle"><span class="icon-bag"></span></button>
    </header>
    <main>
      <h1>48V Pedelec Akkus &amp; 2,56 kWh LiFePO4 Balkonkraftwerk-Speicher aus Köln</h1>
      <h3>Direktversand ab Lager NRW — Neue Serie 2027</h3>
      <p>Kompakte E-Bike Rahmenakkus (720 Wh) und modulare LiFePO4 Heimspeicher für deutsche Haushalte.</p>
      <a href="/products/rheinvolt-speicher-2560">Zum Flaggschiff-Speicher</a>
      <form action="/newsletter" method="post">
        <input type="email" name="customer_email" placeholder="E-Mail für Datenblatt-Download" />
        <button type="submit"></button>
      </form>
    </main>
  </body>
</html>`,
  cookieModalHtml: `<!doctype html>
<html lang="de">
  <head>
    <meta charset="utf-8" />
    <title>Cookie-Einstellungen — Rhein Pedelec Manufaktur</title>
  </head>
  <body>
    <div id="cookie-consent-modal" role="dialog" aria-modal="true">
      <h4>Datenschutz &amp; Cookies</h4>
      <p>Wir nutzen Analyse-Skripte für unseren Shopify-Store.</p>
      <input type="checkbox" name="marketing_optin" />
      <button type="button" class="close-x"><img src="/icons/x.svg" /></button>
      <a href="#"></a>
    </div>
  </body>
</html>`,
  productHtml: `<!doctype html>
<html lang="de">
  <head>
    <meta charset="utf-8" />
    <title>RheinVolt BalkonSpeicher 2560 LiFePO4 (2.56 kWh / 51.2V / 50Ah) — Rhein Pedelec Manufaktur</title>
    <link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0789/1234/t/2/assets/product.css" />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Product",
        "name": "RheinVolt BalkonSpeicher 2560 LiFePO4",
        "brand": { "@type": "Brand", "name": "RheinVolt" },
        "sku": "RV-LFP-2560-DE",
        "description": "Modularer 2.56 kWh (2560 Wh) 51.2V 50Ah LiFePO4 Balkonkraftwerk-Speicher, Gewicht 24.5 kg, IP65."
      }
    </script>
  </head>
  <body>
    <main>
      <h1>RheinVolt BalkonSpeicher 2560 LiFePO4</h1>
      <img src="/cdn/products/rheinvolt-2560-front.jpg" />
      <table id="tech-specs">
        <tr><th>Zellchemie</th><td>LiFePO4 (Lithium-Eisenphosphat)</td></tr>
        <tr><th>Energiekapazität</th><td>2.56 kWh</td></tr>
        <tr><th>Nennspannung</th><td>51.2 V</td></tr>
        <tr><th>Nennkapazität</th><td>50 Ah</td></tr>
        <tr><th>Nettogewicht</th><td>24.5 kg</td></tr>
      </table>
      <form action="/cart/add" method="post">
        <input type="number" name="quantity" value="1" />
        <button type="submit" aria-label="In den Warenkorb">In den Warenkorb — 899,00 €</button>
      </form>
    </main>
  </body>
</html>`,
  llmsTxtStatus: 404,
  llmsTxtBody: null,
});

function summarizeAxeViolations(violations = []) {
  return violations.map((v) => ({
    id: v.id,
    impact: v.impact || "moderate",
    description: v.description,
    help: v.help,
    helpUrl: v.helpUrl,
    tags: Array.isArray(v.tags) ? v.tags.filter((t) => t.startsWith("wcag")) : [],
    nodeCount: Array.isArray(v.nodes) ? v.nodes.length : 0,
    sampleTargets: Array.isArray(v.nodes)
      ? v.nodes
          .slice(0, 3)
          .map((n) => (Array.isArray(n.target) ? n.target.join(" ") : String(n.target || "")))
          .filter(Boolean)
      : [],
  }));
}

function sanitizeHtmlForJsdomAxe(rawHtml) {
  const str = String(rawHtml || "<!doctype html><html><body></body></html>");
  return str
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(
      /<script\b(?![^>]*type\s*=\s*["']application\/ld\+json["'])[^>]*>[\s\S]*?<\/script>/gi,
      ""
    )
    .replace(
      /<link\b[^>]*\brel\s*=\s*["']?(?:stylesheet|preload|modulepreload|prefetch)["'\s>][^>]*>/gi,
      ""
    )
    .slice(0, 450_000);
}

/**
 * Runs deterministic `axe-core` WCAG 2.2 AA evaluation inside an isolated JSDOM window.
 * Used for `--fixture-smb --dry-run` and CI environments without a cached Chromium binary.
 */
async function runJsdomAxeView(html, viewUrl) {
  const dom = new JSDOM(sanitizeHtmlForJsdomAxe(html), {
    url: viewUrl,
    runScripts: "outside-only",
  });
  try {
    AXE_VM_SCRIPT.runInContext(dom.getInternalVMContext());
    const axeResults = await dom.window.axe.run(dom.window.document, {
      runOnly: {
        type: "tag",
        values: [...WCAG_22_AA_TAGS],
      },
      rules: {
        // JSDOM has no layout/canvas rasterizer (and `canvas` C++ addon is banned by GEMINI.md §3)
        "color-contrast": { enabled: false },
      },
    });
    return summarizeAxeViolations(axeResults.violations);
  } finally {
    dom.window.close();
  }
}

function parseJsonLdProducts(html) {
  const products = [];
  const raw = String(html || "");
  for (const match of raw.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  )) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.["@graph"])
          ? parsed["@graph"]
          : [parsed];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const t = item["@type"];
        if (t === "Product" || (Array.isArray(t) && t.includes("Product"))) {
          products.push(item);
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return products;
}

function parseLocalizedNumber(raw) {
  if (typeof raw !== "string") return null;
  const num = Number.parseFloat(raw.replace(",", "."));
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Extracts public battery SKU specifications from HTML & Schema.org/Product JSON-LD.
 * STRICT TRUTHFULNESS (`GEMINI.md` §6): Never fabricates lab carbon footprint, recycled
 * cobalt/lithium/nickel/lead percentages, or EU Declaration of Conformity URLs —
 * missing statutory fields remain strictly `null` with an explicit German `missing_reason`.
 */
export function extractPublicBatterySkuPreview(html, domain) {
  const rawHtml = String(html || "");
  const products = parseJsonLdProducts(rawHtml);
  const primaryProduct = products[0] || null;

  const h1Match = rawHtml.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const titleMatch = rawHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const stripTags = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  const modelTitle =
    (typeof primaryProduct?.name === "string" && primaryProduct.name.trim()) ||
    (h1Match && stripTags(h1Match[1])) ||
    (titleMatch && stripTags(titleMatch[1]).split(/[—|–-]/)[0].trim()) ||
    `${domain} Flaggschiff-Batteriemodell`;

  const brandName =
    (typeof primaryProduct?.brand === "string" && primaryProduct.brand.trim()) ||
    (typeof primaryProduct?.brand?.name === "string" && primaryProduct.brand.name.trim()) ||
    domain.split(".")[0].replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  const combinedText = `${primaryProduct?.name || ""} ${primaryProduct?.description || ""} ${stripTags(rawHtml)}`;

  // Capacity (kWh or Wh -> kWh)
  let capacityKwh = null;
  const kwhMatch = combinedText.match(/\b(\d{1,3}(?:[.,]\d{1,3})?)\s*kwh\b/i);
  const whMatch = combinedText.match(/\b(\d{2,5}(?:[.,]\d{1,2})?)\s*wh\b/i);
  if (kwhMatch) {
    capacityKwh = parseLocalizedNumber(kwhMatch[1]);
  } else if (whMatch) {
    const wh = parseLocalizedNumber(whMatch[1]);
    if (wh !== null) {
      capacityKwh = Number((wh / 1000).toFixed(3));
    }
  }

  // Nominal Voltage (V)
  const voltMatch = combinedText.match(/\b(\d{2,3}(?:[.,]\d{1,2})?)\s*v(?:olt)?\b/i);
  const nominalVoltageV = voltMatch ? parseLocalizedNumber(voltMatch[1]) : null;

  // Rated Capacity (Ah)
  const ahMatch = combinedText.match(/\b(\d{1,4}(?:[.,]\d{1,2})?)\s*ah\b/i);
  const ratedCapacityAh = ahMatch ? parseLocalizedNumber(ahMatch[1]) : null;

  // Mass (kg)
  const kgMatch = combinedText.match(/\b(\d{1,3}(?:[.,]\d{1,2})?)\s*kg\b/i);
  const batteryMassKg = kgMatch ? parseLocalizedNumber(kgMatch[1]) : null;

  // Chemistry
  let chemistry = null;
  if (/\blifepo4\b|\blfp\b|\blithium[-\s]*eisenphosphat\b/i.test(combinedText)) {
    chemistry = "LiFePO4";
  } else if (/\bnmc\b|\bnickel[-\s]*mangan[-\s]*kobalt\b/i.test(combinedText)) {
    chemistry = "NMC";
  } else if (/\blto\b|\blithium[-\s]*titanat\b/i.test(combinedText)) {
    chemistry = "LTO";
  } else if (/\bna[-\s]*ion\b|\bnatrium[-\s]*ionen\b/i.test(combinedText)) {
    chemistry = "Na-Ion";
  } else if (/\bli[-\s]*ion\b|\blithium[-\s]*ionen\b/i.test(combinedText)) {
    chemistry = "Li-Ion";
  }

  // Category & Regulatory Mode inference under VO (EU) 2023/1542
  const isEbike = /\b(?:e-bike|ebike|pedelec|fahrradakku|lmt)\b/i.test(combinedText);
  let batteryCategory = "PORTABLE_UNDER_2KWH";
  if (isEbike) {
    batteryCategory = "LMT_EBIKE";
  } else if ((capacityKwh !== null && capacityKwh > 2) || /\b(?:balkonkraftwerk|heimspeicher|balkonspeicher)\b/i.test(combinedText)) {
    batteryCategory = "INDUSTRIAL_OVER_2KWH";
  }

  const regulatoryMode =
    batteryCategory === "LMT_EBIKE" || batteryCategory === "INDUSTRIAL_OVER_2KWH"
      ? "ITEM_DPP"
      : "BATCH_QR";

  const gtinCandidate =
    primaryProduct?.gtin14 ||
    primaryProduct?.gtin13 ||
    primaryProduct?.gtin ||
    primaryProduct?.ean ||
    null;

  const missingDppJsonLdProperties = [];
  if (!primaryProduct) missingDppJsonLdProperties.push("Schema.org/Product JSON-LD block");
  if (!gtinCandidate) missingDppJsonLdProperties.push("gtin13 / gtin14 (GS1 AI 01)");
  missingDppJsonLdProperties.push("subjectOf -> GS1 Digital Link (/01/{gtin14}/21/{serial})");
  missingDppJsonLdProperties.push("additionalProperty -> carbonFootprintKgCo2ePerKwh (Art. 7)");
  missingDppJsonLdProperties.push("additionalProperty -> recycledContentSharesPct (Art. 8)");

  return {
    hasProductJsonLd: Boolean(primaryProduct),
    missingDppJsonLdProperties,
    extractedSku: {
      brand_name: brandName,
      model_name: modelTitle,
      sku: typeof primaryProduct?.sku === "string" ? primaryProduct.sku : null,
      gtin_detected: typeof gtinCandidate === "string" ? gtinCandidate : null,
      battery_category: batteryCategory,
      regulatory_mode: regulatoryMode,
    },
    public_fields: {
      energy_capacity_kwh: {
        value: capacityKwh,
        visibility_tier: "PUBLIC",
        confidence_score: capacityKwh !== null ? 0.85 : null,
        missing_reason:
          capacityKwh !== null
            ? null
            : "Keine Nennenergie (kWh/Wh) im öffentlichen Produkt-DOM gefunden.",
        operator_confirmed: false,
      },
      nominal_voltage_v: {
        value: nominalVoltageV,
        visibility_tier: "PUBLIC",
        confidence_score: nominalVoltageV !== null ? 0.85 : null,
        missing_reason:
          nominalVoltageV !== null
            ? null
            : "Keine Nennspannung (V) im öffentlichen Produkt-DOM gefunden.",
        operator_confirmed: false,
      },
      rated_capacity_ah: {
        value: ratedCapacityAh,
        visibility_tier: "PUBLIC",
        confidence_score: ratedCapacityAh !== null ? 0.85 : null,
        missing_reason:
          ratedCapacityAh !== null
            ? null
            : "Keine Nennkapazität (Ah) im öffentlichen Produkt-DOM gefunden (Anhang VI Teil A).",
        operator_confirmed: false,
      },
      battery_mass_kg: {
        value: batteryMassKg,
        visibility_tier: "PUBLIC",
        confidence_score: batteryMassKg !== null ? 0.8 : null,
        missing_reason:
          batteryMassKg !== null
            ? null
            : "Kein Batterie-Eigengewicht (kg) im öffentlichen Produkt-DOM ausgewiesen.",
        operator_confirmed: false,
      },
      chemistry: {
        value: chemistry,
        visibility_tier: "PUBLIC",
        confidence_score: chemistry !== null ? 0.9 : null,
        missing_reason:
          chemistry !== null
            ? null
            : "Zellchemie (z. B. LiFePO4 / NMC) nicht maschinenlesbar deklariert.",
        operator_confirmed: false,
      },
      // STRICT NULL LAB METRICS — NEVER FABRICATED (`GEMINI.md` §6)
      carbon_footprint_kg_co2e_per_kwh: {
        value: null,
        visibility_tier: "PUBLIC",
        confidence_score: null,
        missing_reason:
          "Pflichtangabe fehlt: Kein verifiziertes CO2-Fußabdruck-Prüfzertifikat (kg CO2e/kWh) veröffentlicht (Art. 7 VO (EU) 2023/1542).",
        operator_confirmed: false,
      },
      carbon_footprint_performance_class: {
        value: null,
        visibility_tier: "PUBLIC",
        confidence_score: null,
        missing_reason:
          "Pflichtangabe fehlt: Keine CO2-Leistungsklasse hinterlegt (Art. 7 VO (EU) 2023/1542).",
        operator_confirmed: false,
      },
      recycled_content_shares_pct: {
        value: null,
        visibility_tier: "PUBLIC",
        confidence_score: null,
        missing_reason:
          "Pflichtangabe fehlt: Keine Labor-/Lieferkettennachweise für Rezyklatanteile (Kobalt, Lithium, Nickel, Blei) veröffentlicht (Art. 8 VO (EU) 2023/1542).",
        operator_confirmed: false,
      },
      eu_declaration_of_conformity_url: {
        value: null,
        visibility_tier: "PUBLIC",
        confidence_score: null,
        missing_reason:
          "Pflichtangabe fehlt: Keine öffentlich verlinkte EU-Konformitätserklärung (Art. 18 VO (EU) 2023/1542) gefunden.",
        operator_confirmed: false,
      },
      extinguishing_agent: {
        value: null,
        visibility_tier: "PUBLIC",
        confidence_score: null,
        missing_reason:
          "Pflichtangabe fehlt: Kein zugelassenes Löschmittel im öffentlichen Sicherheitsdatenblatt verknüpft (Anhang VI).",
        operator_confirmed: false,
      },
    },
  };
}

function buildSuggestedLlmsTxtV21(domain, brandName, modelName) {
  const safeBrand = String(brandName || domain).replace(/[\[\]()#]/g, "").trim();
  const safeModel = String(modelName || "EU Battery Series").replace(/[\[\]()#]/g, "").trim();
  return [
    `# ${safeBrand}`,
    `> EU-exporting energy & battery storefront (${domain}) — ${safeModel} technical documentation & GS1 Digital Link index.`,
    `Base URL: https://${domain}`,
    "",
    "## Products & Technical Datasheets",
    `- [${safeModel}](/products/flagship-battery): Public capacity, voltage, and cell chemistry datasheet`,
    "",
    "## EU Compliance & Legal",
    "- [EU Battery Regulation Disclosures](/pages/eu-battery-compliance): Regulation (EU) 2023/1542 conformity & take-back information",
    "- [Impressum & Economic Operator](/pages/impressum): Statutory EU Economic Operator identification",
  ].join("\n");
}

/**
 * Runs a real timeout-hardened Playwright + `@axe-core/playwright` scan against a live qualified SMB URL.
 * STRICT RULE: Uses `waitUntil: 'domcontentloaded'`, `timeout: 15000`, + `1500ms` settle timer — NEVER `networkidle`!
 */
async function scanLiveSmbWithPlaywright(targetUrl, domain, options = {}) {
  const [{ chromium }, { default: AxeBuilder }] = await Promise.all([
    import("playwright"),
    import("@axe-core/playwright"),
  ]);

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (err) {
    // Graceful fallback if headless Chromium binary is not downloaded in minimal container/CI
    if (options.fallbackHtml) {
      const homepageViolations = await runJsdomAxeView(options.fallbackHtml, targetUrl);
      return {
        engine: "jsdom-axe-fallback",
        homepageViolations,
        cookieModalViolations: [],
        productViewViolations: homepageViolations,
        productHtml: options.fallbackHtml,
        llmsTxtStatus: null,
        artifactsUploaded: [],
      };
    }
    throw err;
  }

  const artifactsUploaded = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent:
        "SiteReadyAI-EURadar/1.0 (+https://siteready.agiscorecard.com; WCAG 2.2 AA & EU Battery DPP Diagnostic)",
    });
    const page = await context.newPage();

    // 1. Homepage load — STRICT domcontentloaded + 1500ms settle (NEVER networkidle!)
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 15_000 });
    await page.waitForTimeout(1_500);

    const homepageAxe = await new AxeBuilder({ page })
      .withTags([...WCAG_22_AA_TAGS])
      .analyze();
    const homepageViolations = summarizeAxeViolations(homepageAxe.violations);

    // 2. Cookie modal inspection if dialog/banner present in DOM
    const cookieSelector = await page
      .locator('[role="dialog"], [id*="cookie" i], [class*="cookie" i], [id*="consent" i]')
      .first()
      .count();
    let cookieModalViolations = [];
    if (cookieSelector > 0) {
      const cookieAxe = await new AxeBuilder({ page })
        .include('[role="dialog"], [id*="cookie" i], [class*="cookie" i], [id*="consent" i]')
        .withTags([...WCAG_22_AA_TAGS])
        .analyze()
        .catch(() => ({ violations: [] }));
      cookieModalViolations = summarizeAxeViolations(cookieAxe.violations);
    }

    // Optional R2 (`BUCKET_EU`) screenshot upload when configured and not `--dry-run`
    if (!options.dryRun && options.bucketEu && typeof options.bucketEu.put === "function") {
      const pngBuffer = await page.screenshot({ fullPage: false, type: "png" });
      const key = `eu-radar/${domain}/cut1-homepage.png`;
      await options.bucketEu.put(key, new Uint8Array(pngBuffer), {
        httpMetadata: { contentType: "image/png" },
        customMetadata: { domain, auditedAt: new Date().toISOString() },
      });
      artifactsUploaded.push(key);
    }

    // 3. Locate flagship battery / E-bike product link on same origin
    const origin = new URL(page.url()).origin;
    const candidateProductHref = await page
      .evaluate((expectedOrigin) => {
        const anchors = Array.from(document.querySelectorAll("a[href]"));
        const pattern =
          /\b(?:product|products|produkt|shop|speicher|balkon|ebike|e-bike|pedelec|akku|battery|lifepo4)\b/i;
        for (const a of anchors) {
          try {
            const u = new URL(a.getAttribute("href") || "", expectedOrigin);
            if (u.origin === expectedOrigin && u.pathname !== "/" && pattern.test(u.pathname + " " + (a.textContent || ""))) {
              return u.toString();
            }
          } catch {
            // ignore invalid href
          }
        }
        return null;
      }, origin)
      .catch(() => null);

    let productHtml = await page.content();
    let productViewViolations = homepageViolations;

    if (candidateProductHref) {
      const guard = checkEnterpriseDenylistSync(candidateProductHref);
      if (!guard.blocked) {
        await page
          .goto(candidateProductHref, { waitUntil: "domcontentloaded", timeout: 15_000 })
          .catch(() => null);
        await page.waitForTimeout(1_500);
        productHtml = await page.content();
        const productAxe = await new AxeBuilder({ page })
          .withTags([...WCAG_22_AA_TAGS])
          .analyze();
        productViewViolations = summarizeAxeViolations(productAxe.violations);
      }
    }

    // Check `/llms.txt`
    let llmsTxtStatus = null;
    const fetchFn = options.fetchFn ?? globalThis.fetch;
    try {
      const llmsRes = await fetchFn(`${origin}/llms.txt`, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(4_000),
      });
      const ct = (llmsRes.headers?.get?.("content-type") || "").toLowerCase();
      llmsTxtStatus =
        llmsRes.status === 200 && !ct.includes("text/html") ? 200 : llmsRes.status === 200 ? 404 : llmsRes.status;
    } catch {
      llmsTxtStatus = null;
    }

    await context.close();
    return {
      engine: "playwright-axe",
      homepageViolations,
      cookieModalViolations,
      productViewViolations,
      productHtml,
      llmsTxtStatus,
      artifactsUploaded,
    };
  } finally {
    await browser.close();
  }
}

function assembleThreeCutReport({
  domain,
  dryRun,
  engine,
  elapsedMs,
  qualification,
  homepageViolations,
  cookieModalViolations,
  productViewViolations,
  productHtml,
  llmsTxtStatus,
  artifactsUploaded,
  litigationAudit = null,
  siteOrigin = "https://siteready.agiscorecard.com",
}) {
  const dppExtraction = extractPublicBatterySkuPreview(productHtml, domain);
  const totalViolations =
    homepageViolations.length + cookieModalViolations.length + productViewViolations.length;
  const capacityKwh = dppExtraction.public_fields.energy_capacity_kwh.value;

  return {
    skipped: false,
    mode: "eu-energy",
    domain,
    auditedAt: new Date().toISOString(),
    dryRun: Boolean(dryRun),
    engine,
    elapsedMs,
    scorecardUrl: `${siteOrigin}/scorecard/eu-audit/${encodeURIComponent(domain)}`,
    qualification: {
      score: qualification.score,
      platform: qualification.platform,
      verticals: qualification.verticals,
      signals: qualification.signals,
    },
    ...(litigationAudit ? { german_litigation_audit: litigationAudit } : {}),
    cut1_bfsg_eaa: {
      title: "Cut 1 — German BFSG / EU EAA Storefront, Cookie Modal & Checkout Audit",
      standard: "WCAG 2.2 AA (axe-core tags: wcag2a, wcag2aa, wcag21aa, wcag22aa)",
      tags: [...WCAG_22_AA_TAGS],
      disclaimer: WCAG_COVERAGE_DISCLAIMER,
      totalViolations,
      ...(litigationAudit
        ? {
            germanLitigationSummary: {
              evidence_sha256: litigationAudit.evidence_sha256,
              audited_at: litigationAudit.audited_at,
              bfsg_sec14_annex3_missing_fields:
                litigationAudit.bfsg_sec14_annex3_missing_fields,
              untagged_pdf_urls: litigationAudit.untagged_pdf_urls,
              reflow_320px_overflow: litigationAudit.reflow_320px_overflow,
              cookie_modal_focus_trap: litigationAudit.cookie_modal_focus_trap,
              vde_4105_plug_play_risk_claims:
                litigationAudit.vde_4105_plug_play_risk_claims,
            },
          }
        : {}),
      views: {
        homepage: {
          violationCount: homepageViolations.length,
          violations: homepageViolations,
        },
        cookieModal: {
          violationCount: cookieModalViolations.length,
          violations: cookieModalViolations,
        },
        productView: {
          violationCount: productViewViolations.length,
          violations: productViewViolations,
        },
      },
      artifactsUploaded,
    },
    cut2_dpp_preview: {
      title: "Cut 2 — Watermarked German EU Battery DPP Preview (VO (EU) 2023/1542)",
      regulation: "Regulation (EU) 2023/1542 Annex VI & Annex XIII",
      watermark: DPP_WATERMARK_DE,
      status: "UNVERIFIED_PUBLIC_PREVIEW",
      extractedSku: dppExtraction.extractedSku,
      public_fields: dppExtraction.public_fields,
      missingMandatoryCount: Object.values(dppExtraction.public_fields).filter(
        (slot) => slot.value === null
      ).length,
      preShipmentLockOffer: {
        sku: "LOCK_79",
        priceUsd: 79,
        label: "$79 Pre-Shipment CMYK K100 QR Lock",
        ctaUrl: `${siteOrigin}/eu-battery?domain=${encodeURIComponent(domain)}`,
      },
    },
    cut3_ai_procurement_ecoback: {
      title: "Cut 3 — /llms.txt v2.1 AI Procurement Gap & getecoback.com Calculator Preview",
      llmsTxtStatus: llmsTxtStatus ?? 404,
      llmsTxtPresent: llmsTxtStatus === 200,
      llmsTxtSpecVersion: "2.1-nov-2026",
      hasProductJsonLd: dppExtraction.hasProductJsonLd,
      missingDppJsonLdProperties: dppExtraction.missingDppJsonLdProperties,
      suggestedLlmsTxtPreview: buildSuggestedLlmsTxtV21(
        domain,
        dppExtraction.extractedSku.brand_name,
        dppExtraction.extractedSku.model_name
      ),
      ecobackCalculatorPreview: {
        calculatorHost: "getecoback.com",
        badgeLabel: "EU-DPP Datenblatt Verifiziert",
        sampleGs1Path: "/01/{gtin14}/21/{serial}",
        germanReferenceTariffEurPerKwh: 0.34,
        detectedCapacityKwh: capacityKwh,
        sortingNeutralityGuarantee:
          "Pure verification badge: never alters getecoback.com objective EUR/kWh & German electricity tariff payback sorting.",
      },
    },
  };
}

export function parseTargetsCsv(csvContent) {
  const lines = String(csvContent || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  if (lines.length === 0) return [];

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const domainIdx = Math.max(0, headers.indexOf("domain"));
  const hasHeader = headers.includes("domain");
  const startRow = hasHeader ? 1 : 0;

  const targets = [];
  for (let i = startRow; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.trim());
    const domain = cols[domainIdx];
    if (domain) {
      targets.push({
        domain,
        segment: headers.includes("segment") ? cols[headers.indexOf("segment")] || null : null,
        country: headers.includes("country") ? cols[headers.indexOf("country")] || null : null,
        platformHint: headers.includes("platform_hint")
          ? cols[headers.indexOf("platform_hint")] || null
          : null,
      });
    }
  }
  return targets;
}

async function runSingleDomainRadar(targetDomain, options = {}) {
  const startedAt = performance.now();
  const isFixture = Boolean(options.fixtureSmb);
  const dryRun = Boolean(options.dryRun);

  // Build fixture fetchFn when `--fixture-smb` is requested and targetDomain is the fixture domain
  const effectiveFetchFn =
    isFixture && (!options.domain || targetDomain === FIXTURE_SMB_DOMAIN)
      ? async () =>
          new Response(BUILTIN_SMB_FIXTURE.homepageHtml, {
            status: 200,
            headers: {
              "content-type": "text/html; charset=utf-8",
              "x-shopid": "7891234",
            },
          })
      : options.fetchFn;

  // Fast-path when `harvestSingleSmbDomain` already ran `qualifySmbTarget` and fetched `prefetchedHtml`:
  // avoids a duplicate homepage HTTP round-trip and avoids running `axe.run()` 3 times on identical HTML!
  if (typeof options.prefetchedHtml === "string" && options.prefetchedHtml.length > 0 && dryRun) {
    const syncCheck = checkEnterpriseDenylistSync(targetDomain);
    if (syncCheck.blocked) {
      return {
        skipped: true,
        domain: syncCheck.hostname || String(targetDomain),
        reason: syncCheck.reason,
        matchedRule: syncCheck.matchedRule ?? null,
        detail: syncCheck.detail,
        elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      };
    }
    const cleanDomain = syncCheck.hostname || String(targetDomain).trim().toLowerCase();
    const baseOrigin = `https://${cleanDomain}`;
    const homepageViolations = await runJsdomAxeView(options.prefetchedHtml, `${baseOrigin}/`);
    const qualification = options.prefetchedQualification || {
      qualified: true,
      skipped: false,
      domain: cleanDomain,
      score: 75,
      platform: "custom",
      verticals: [],
      signals: [],
    };

    const litigationAudit = await runGermanLitigationAudit({
      domain: cleanDomain,
      homepageHtml: options.prefetchedHtml,
      productHtml: options.prefetchedHtml,
      dryRun: true,
      db: options.db,
    }).catch(() => null);

    return assembleThreeCutReport({
      domain: cleanDomain,
      dryRun,
      engine: "jsdom-axe-prefetched",
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      qualification,
      homepageViolations,
      cookieModalViolations: [],
      productViewViolations: [],
      productHtml: options.prefetchedHtml,
      llmsTxtStatus: 404,
      artifactsUploaded: [],
      litigationAudit: litigationAudit?.ok ? litigationAudit : null,
      siteOrigin: options.siteOrigin,
    });
  }

  // STEP 1: ALWAYS run `qualifySmbTarget` FIRST!
  // Rejects EcoFlow / Anker / Sigenergy (`思格`) / listed enterprises in <5ms without Playwright!
  const qualification = await qualifySmbTarget(targetDomain, {
    fetchFn: effectiveFetchFn,
    skippedLogPath: options.skippedLogPath,
    timeoutMs: options.preflightTimeoutMs ?? 5_000,
  });

  if (!qualification.qualified || qualification.skipped) {
    return {
      skipped: true,
      domain: qualification.domain || String(targetDomain),
      reason: qualification.reason,
      matchedRule: qualification.matchedRule ?? null,
      detail: qualification.detail,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }

  const maybeSyncLitigationRow = async (litAudit) => {
    if (!litAudit?.ok || !litAudit.row || dryRun || !options.syncTelemetry) return;
    const token = String(options.gtmAdminToken || process.env.GTM_ADMIN_TOKEN || "").trim();
    if (!token) return;
    const prodBase = String(
      options.siteOrigin || process.env.PROD_BASE_URL || "https://siteready.agiscorecard.com"
    ).replace(/\/+$/, "");
    const fFn = options.fetchFn || globalThis.fetch;
    await fFn(`${prodBase}/api/internal/gtm-telemetry`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "upsert_litigation_audits",
        audits: [litAudit.row],
      }),
    }).catch(() => null);
  };

  // STEP 2: Run 3-Cut diagnostic audit
  if (isFixture || (dryRun && options.fetchFn)) {
    if (isFixture) {
      const fixturePages = BUILTIN_SMB_FIXTURE;
      const baseOrigin = `https://${qualification.domain}`;
      const [homepageViolations, cookieModalViolations, productViewViolations, litigationAudit] =
        await Promise.all([
          runJsdomAxeView(fixturePages.homepageHtml, `${baseOrigin}/`),
          runJsdomAxeView(fixturePages.cookieModalHtml, `${baseOrigin}/#cookie-consent`),
          runJsdomAxeView(fixturePages.productHtml, `${baseOrigin}/products/flagship-battery`),
          runGermanLitigationAudit({
            domain: qualification.domain,
            homepageHtml: fixturePages.homepageHtml,
            cookieModalHtml: fixturePages.cookieModalHtml,
            productHtml: fixturePages.productHtml,
            dryRun: true,
            db: options.db,
          }).catch(() => null),
        ]);

      return assembleThreeCutReport({
        domain: qualification.domain,
        dryRun,
        engine: "jsdom-axe-dry-run",
        elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
        qualification,
        homepageViolations,
        cookieModalViolations,
        productViewViolations,
        productHtml: fixturePages.productHtml,
        llmsTxtStatus: fixturePages.llmsTxtStatus,
        artifactsUploaded: [],
        litigationAudit: litigationAudit?.ok ? litigationAudit : null,
        siteOrigin: options.siteOrigin,
      });
    }

    const singleHtml =
      qualification.html || "<!doctype html><html lang=\"de\"><body><h1>Store</h1></body></html>";
    const baseOrigin = `https://${qualification.domain}`;
    const [homepageViolations, litigationAudit] = await Promise.all([
      runJsdomAxeView(singleHtml, `${baseOrigin}/`),
      runGermanLitigationAudit({
        domain: qualification.domain,
        homepageHtml: singleHtml,
        productHtml: singleHtml,
        dryRun: true,
        db: options.db,
      }).catch(() => null),
    ]);

    return assembleThreeCutReport({
      domain: qualification.domain,
      dryRun,
      engine: "jsdom-axe-dry-run",
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      qualification,
      homepageViolations,
      cookieModalViolations: [],
      productViewViolations: [],
      productHtml: singleHtml,
      llmsTxtStatus: 404,
      artifactsUploaded: [],
      litigationAudit: litigationAudit?.ok ? litigationAudit : null,
      siteOrigin: options.siteOrigin,
    });
  }

  // Live qualified SMB scan via timeout-hardened Playwright (15s domcontentloaded + 1500ms settle)
  const liveScan = await scanLiveSmbWithPlaywright(qualification.url, qualification.domain, {
    dryRun,
    bucketEu: options.bucketEu,
    fetchFn: options.fetchFn,
    fallbackHtml: qualification.html,
  });

  const litigationAudit = await runGermanLitigationAudit({
    domain: qualification.domain,
    homepageHtml: qualification.html || liveScan.productHtml,
    productHtml: liveScan.productHtml,
    dryRun,
    fetchFn: options.fetchFn,
    db: options.db,
  }).catch(() => null);

  await maybeSyncLitigationRow(litigationAudit);

  return assembleThreeCutReport({
    domain: qualification.domain,
    dryRun,
    engine: liveScan.engine,
    elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    qualification,
    homepageViolations: liveScan.homepageViolations,
    cookieModalViolations: liveScan.cookieModalViolations,
    productViewViolations: liveScan.productViewViolations,
    productHtml: liveScan.productHtml,
    llmsTxtStatus: liveScan.llmsTxtStatus,
    artifactsUploaded: liveScan.artifactsUploaded,
    litigationAudit: litigationAudit?.ok ? litigationAudit : null,
    siteOrigin: options.siteOrigin,
  });
}

/**
 * Main programmatic entrypoint for EU SMB Energy & Battery DPP Lead Radar.
 */
export async function runEuEnergyRadar(options = {}) {
  const mode = options.mode ?? "eu-energy";
  if (mode !== "eu-energy") {
    throw new Error(`Unsupported radar mode "${mode}". Expected "eu-energy".`);
  }

  // Batch CSV mode (`--csv <path>`)
  if (options.csvPath) {
    const startedAt = performance.now();
    const resolvedCsv = path.resolve(options.csvPath);
    const csvContent = fs.readFileSync(resolvedCsv, "utf8");
    const rows = parseTargetsCsv(csvContent);

    const results = [];
    for (const row of rows) {
      if (options.dryRun && !options.fetchFn && !options.fixtureSmb) {
        // Offline dry-run qualification check against local denylist + fixture template
        const syncCheck = checkEnterpriseDenylistSync(row.domain);
        if (syncCheck.blocked) {
          if (syncCheck.reason === "enterprise_denylist") {
            appendSkippedEnterpriseLog(
              {
                domain: syncCheck.hostname,
                reason: syncCheck.reason,
                matchedRule: syncCheck.matchedRule,
                detail: syncCheck.detail,
              },
              options.skippedLogPath
            );
          }
          results.push({
            skipped: true,
            domain: syncCheck.hostname,
            reason: syncCheck.reason,
            matchedRule: syncCheck.matchedRule,
            detail: syncCheck.detail,
          });
          continue;
        }
        const itemReport = await runSingleDomainRadar(row.domain, {
          ...options,
          fetchFn: async () =>
            new Response(
              BUILTIN_SMB_FIXTURE.productHtml.replaceAll(FIXTURE_SMB_DOMAIN, row.domain),
              {
                status: 200,
                headers: {
                  "content-type": "text/html; charset=utf-8",
                  ...(row.platformHint === "shopify" ? { "x-shopid": "1001" } : {}),
                },
              }
            ),
        });
        results.push(itemReport);
      } else {
        const itemReport = await runSingleDomainRadar(row.domain, options);
        results.push(itemReport);
      }
    }

    const skippedCount = results.filter((r) => r.skipped).length;
    const qualifiedCount = results.length - skippedCount;

    return {
      mode: "eu-energy",
      dryRun: Boolean(options.dryRun),
      csvPath: resolvedCsv,
      totalTargets: results.length,
      qualifiedCount,
      skippedCount,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      results,
    };
  }

  // Single-domain or `--fixture-smb` mode
  const targetDomain = options.domain || (options.fixtureSmb ? FIXTURE_SMB_DOMAIN : "");
  if (!targetDomain) {
    throw new Error("Provide `domain`, `fixtureSmb: true`, or `csvPath` to runEuEnergyRadar.");
  }

  return runSingleDomainRadar(targetDomain, options);
}

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: "string", default: "eu-energy" },
      domain: { type: "string", default: "" },
      "fixture-smb": { type: "boolean", default: false },
      csv: { type: "string", default: "" },
      "dry-run": { type: "boolean", default: false },
      out: { type: "string", default: "" },
      "skipped-log": { type: "string", default: "" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    process.stdout.write(
      [
        "Usage: node tools/siteready-lead-radar/eu-energy-runner.mjs [options]",
        "",
        "Options:",
        "  --mode eu-energy       Radar vertical mode (default: eu-energy)",
        "  --domain <domain>      Audit a single candidate domain (enterprise denylist enforced first)",
        "  --fixture-smb          Run deterministic 3-Cut diagnostic against built-in German SMB E-bike/battery fixture",
        "  --csv <path>           Run batch qualification & 3-Cut diagnostic over a CSV target list",
        "  --dry-run              Disable R2 external uploads and use fast offline fixture/pre-flight mode",
        "  --out <file.json>      Write JSON diagnostic output to file instead of stdout",
        "  --skipped-log <path>   Custom output path for skipped-enterprise.log",
        "  -h, --help             Show this help message",
        "",
      ].join("\n")
    );
    return;
  }

  const report = await runEuEnergyRadar({
    mode: values.mode,
    domain: values.domain || undefined,
    fixtureSmb: Boolean(values["fixture-smb"]),
    csvPath: values.csv || undefined,
    dryRun: Boolean(values["dry-run"]),
    skippedLogPath: values["skipped-log"] || undefined,
  });

  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (values.out) {
    const outPath = path.resolve(values.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, serialized, "utf8");
    process.stderr.write(`Wrote EU Energy Radar report to ${outPath}\n`);
  } else {
    process.stdout.write(serialized);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`EU Energy Radar error: ${err?.message || err}\n`);
    process.exit(1);
  });
}
