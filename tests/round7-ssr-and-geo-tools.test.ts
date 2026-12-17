import fs from "node:fs";
import path from "node:path";
import React from "react";
import { auditWcagHtml } from "@siteready/core-audit";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import EuBatteryProgrammaticGuidePage, {
  generateMetadata as generateGuideMetadata,
  generateStaticParams as generateGuideStaticParams,
} from "@/app/(marketing)/eu-battery/guides/[locale]/[slug]/page";
import BfsgStatementGeneratorPage, {
  generateMetadata as generateBfsgToolMetadata,
} from "@/app/(marketing)/eu-battery/tools/bfsg-statement-generator/page";
import Gs1BatteryQrCheckerPage, {
  generateMetadata as generateQrToolMetadata,
} from "@/app/(marketing)/eu-battery/tools/gs1-battery-qr-checker/page";
import sitemap from "@/app/sitemap";
import type { DppCloudflareEnv } from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import {
  buildSeoJsonLdGraph,
  mapSeoLocaleToBcp47,
  serializeJsonLdSafe,
} from "@/lib/seo/jsonld-graph";
import {
  SEO_GUIDE_LOCALES,
  SEO_TOPIC_SLUGS,
  assertSeedClustersNegativeIcpClean,
  buildGuideMarkdownResponse,
  buildReciprocalHreflangAlternates,
  countCitationCapsuleWords,
  listAllSeedGuides,
  listMicroToolDefinitions,
  renderGuideAsMarkdown,
  seedProgrammaticSeoPagesInDb,
  validateZeroNegativeIcpInText,
} from "@/lib/seo/seed-clusters";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

function wrapInHtmlDocument(bodyHtml: string, lang = "en", title = "SiteReady AI Test"): string {
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title></head><body>${bodyHtml}</body></html>`;
}

function extractJsonLdGraph(html: string): {
  "@context": string;
  "@graph": Array<Record<string, unknown>>;
} {
  const dom = new JSDOM(html);
  const script = dom.window.document.querySelector('script[type="application/ld+json"]');
  expect(script).not.toBeNull();
  const raw = script?.textContent ?? "";
  expect(raw.length).toBeGreaterThan(20);
  return JSON.parse(raw) as {
    "@context": string;
    "@graph": Array<Record<string, unknown>>;
  };
}

describe("Round-7 Track 2: Trilingual SSR Micro-Tools, 80-Word Citation Capsules & JSON-LD Graph", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    env = installSqlBackedDppTestEnv();
  });

  afterEach(() => {
    clearDppTestEnv();
  });

  it("enforces pure-JS Cloudflare Workers runtime safety (zero node:*, playwright, sharp, or canvas imports in owned web files)", () => {
    const ownedWebFiles = [
      "apps/web/src/lib/seo/jsonld-graph.ts",
      "apps/web/src/lib/seo/seed-clusters.ts",
      "apps/web/src/app/(marketing)/eu-battery/guides/[locale]/[slug]/page.tsx",
      "apps/web/src/app/(marketing)/eu-battery/tools/gs1-battery-qr-checker/page.tsx",
      "apps/web/src/app/(marketing)/eu-battery/tools/bfsg-statement-generator/page.tsx",
      "apps/web/src/app/sitemap.ts",
    ];

    for (const relPath of ownedWebFiles) {
      const absPath = path.resolve(__dirname, "..", relPath);
      const source = fs.readFileSync(absPath, "utf8");
      expect(source).not.toMatch(/from\s+["']node:/);
      expect(source).not.toMatch(/require\(["']node:/);
      expect(source).not.toMatch(/from\s+["'](?:playwright|puppeteer|sharp|canvas|node-canvas|archiver|pdfkit)["']/);
    }
  });

  it("validates 15 trilingual SMB seed guides + 2 micro-tools with 55-85w Citation Capsules, >=4 table rows, >=3 FAQs & zero Negative ICP tokens", () => {
    const summary = assertSeedClustersNegativeIcpClean();
    expect(summary.guideCount).toBe(15);
    expect(summary.toolCount).toBe(2);

    const guides = listAllSeedGuides();
    expect(guides).toHaveLength(15);

    const staticParams = generateGuideStaticParams();
    expect(staticParams).toHaveLength(15);

    for (const topic of SEO_TOPIC_SLUGS) {
      for (const locale of SEO_GUIDE_LOCALES) {
        const match = guides.find((g) => g.slug === topic && g.locale === locale);
        expect(match, `Missing guide for ${locale}/${topic}`).toBeDefined();
      }
    }

    for (const guide of guides) {
      const wordCount = countCitationCapsuleWords(guide.citation_capsule_80w, guide.locale);
      expect(
        wordCount,
        `Capsule word count out of 55..85 range for ${guide.dbSlug}: got ${wordCount}`
      ).toBeGreaterThanOrEqual(55);
      expect(
        wordCount,
        `Capsule word count out of 55..85 range for ${guide.dbSlug}: got ${wordCount}`
      ).toBeLessThanOrEqual(85);

      expect(guide.structured_table.columns.length).toBeGreaterThanOrEqual(4);
      expect(guide.structured_table.rows.length).toBeGreaterThanOrEqual(4);
      expect(guide.faqs.length).toBeGreaterThanOrEqual(3);
      expect(guide.liabilityAndWcagNotice).toMatch(/35\s*%/);
    }

    for (const tool of listMicroToolDefinitions()) {
      const wordCount = countCitationCapsuleWords(tool.citation_capsule_80w, "en");
      expect(wordCount).toBeGreaterThanOrEqual(55);
      expect(wordCount).toBeLessThanOrEqual(85);
      expect(tool.structured_table.rows.length).toBeGreaterThanOrEqual(4);
      expect(tool.faqs.length).toBeGreaterThanOrEqual(3);
    }

    // Confirm Negative ICP guard catches forbidden giants & brand tokens
    expect(validateZeroNegativeIcpInText("Audit ecoflow.com balcony pack").clean).toBe(false);
    expect(validateZeroNegativeIcpInText("Compare ankersolix.com storage").clean).toBe(false);
    expect(validateZeroNegativeIcpInText("评测 思格 储能系统").clean).toBe(false);
    expect(validateZeroNegativeIcpInText("sigenergy.com inverter").clean).toBe(false);
  });

  it("renders all 15 trilingual SSR guides with reciprocal hreflang metadata, semantic tables, @graph JSON-LD, 0 WCAG DOM errors & UTF-8 Markdown output", async () => {
    const guides = listAllSeedGuides();
    const origin = "https://siteready.agiscorecard.com";

    for (const guide of guides) {
      const metadata = await generateGuideMetadata({
        params: Promise.resolve({ locale: guide.locale, slug: guide.slug }),
      });

      const expectedAlternates = buildReciprocalHreflangAlternates(
        guide.slug,
        guide.locale,
        origin
      );
      expect(metadata.alternates?.canonical).toBe(expectedAlternates.canonical);
      expect(metadata.alternates?.languages).toEqual({
        "zh-CN": `${origin}/eu-battery/guides/zh/${guide.slug}`,
        en: `${origin}/eu-battery/guides/en/${guide.slug}`,
        de: `${origin}/eu-battery/guides/de/${guide.slug}`,
        "x-default": `${origin}/eu-battery/guides/en/${guide.slug}`,
      });

      const element = await EuBatteryProgrammaticGuidePage({
        params: Promise.resolve({ locale: guide.locale, slug: guide.slug }),
      });
      const bodyMarkup = renderToStaticMarkup(element);
      const fullHtml = wrapInHtmlDocument(
        bodyMarkup,
        mapSeoLocaleToBcp47(guide.locale),
        guide.title
      );

      // 1. 80-word Citation Capsule rendered at top
      const dom = new JSDOM(fullHtml);
      const doc = dom.window.document;
      const capsuleEl = doc.querySelector('section[data-citation-capsule="true"]');
      expect(capsuleEl).not.toBeNull();
      expect(capsuleEl?.textContent).toContain(guide.citation_capsule_80w);

      // 2. Semantic <table aria-label="..."> with <caption> and <th scope="col">
      const tableEl = doc.querySelector("table[aria-label]");
      expect(tableEl).not.toBeNull();
      expect(tableEl?.getAttribute("aria-label")).toBe(guide.structured_table.ariaLabel);
      expect(tableEl?.querySelector("caption")?.textContent).toBe(
        guide.structured_table.caption
      );
      const colHeaders = Array.from(tableEl?.querySelectorAll('th[scope="col"]') ?? []);
      expect(colHeaders.length).toBe(guide.structured_table.columns.length);

      // 3. Visible reciprocal hreflang switcher & $79 Pre-CNY CTA
      expect(doc.querySelector('a[hreflang="de"]')?.getAttribute("href")).toBe(
        expectedAlternates.languages.de
      );
      expect(doc.querySelector('a[hreflang="en"]')?.getAttribute("href")).toBe(
        expectedAlternates.languages.en
      );
      expect(doc.querySelector('a[hreflang="zh-CN"]')?.getAttribute("href")).toBe(
        expectedAlternates.languages["zh-CN"]
      );
      expect(fullHtml).toContain("/eu-battery?lock_mode=pre_cny");
      expect(fullHtml).toContain("?format=md");

      // 4. Schema.org @graph JSON-LD
      const parsedJsonLd = extractJsonLdGraph(fullHtml);
      expect(parsedJsonLd["@context"]).toBe("https://schema.org");
      const types = parsedJsonLd["@graph"].map((node) => node["@type"]);
      expect(types).toEqual([
        "Organization",
        "SoftwareApplication",
        "TechArticle",
        "FAQPage",
      ]);

      const techArticle = parsedJsonLd["@graph"].find(
        (n) => n["@type"] === "TechArticle"
      );
      expect(techArticle?.inLanguage).toBe(mapSeoLocaleToBcp47(guide.locale));
      expect(techArticle?.description).toBe(guide.citation_capsule_80w);

      const softwareApp = parsedJsonLd["@graph"].find(
        (n) => n["@type"] === "SoftwareApplication"
      );
      const offers = (softwareApp?.offers ?? []) as Array<{ sku: string; price: string }>;
      expect(offers.map((o) => `${o.sku}:${o.price}`)).toEqual([
        "LOCK_79:79.00",
        "SINGLE_499:499.00",
        "PRO_1499:1499.00",
      ]);

      // 5. Automated WCAG 2.2 AA DOM check passes with 0 errors
      const wcag = auditWcagHtml(fullHtml);
      expect(wcag.issueCounts.errors).toBe(0);
      expect(wcag.passedChecks).toBe(6);

      // 6. Clean UTF-8 Markdown rendering for AI retrieval agents
      const md = renderGuideAsMarkdown(guide, origin);
      expect(md).toContain(`# ${guide.title}`);
      expect(md).toContain(`> ${guide.citation_capsule_80w}`);
      expect(md).toContain("| --- |");
      expect(md).toContain(`${origin}/eu-battery?lock_mode=pre_cny`);
      expect(validateZeroNegativeIcpInText(md).clean).toBe(true);
    }

    // Markdown Response helper returns Content-Type: text/markdown; charset=utf-8
    const mdRes = buildGuideMarkdownResponse("de", "lmt-ebike-battery-passport-2027", origin);
    expect(mdRes.status).toBe(200);
    expect(mdRes.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    const mdText = await mdRes.text();
    expect(mdText).toContain("2027-02-18");

    const missingRes = buildGuideMarkdownResponse("fr", "unknown-topic", origin);
    expect(missingRes.status).toBe(404);

    // Unknown locale/slug throws Next.js notFound()
    await expect(
      EuBatteryProgrammaticGuidePage({
        params: Promise.resolve({ locale: "fr", slug: "lmt-ebike-battery-passport-2027" }),
      })
    ).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/i);
  });

  it("escapes </script> in serializeJsonLdSafe to prevent XSS breakout", () => {
    const hostileGraph = buildSeoJsonLdGraph({
      origin: "https://siteready.agiscorecard.com",
      pageUrl: "https://siteready.agiscorecard.com/eu-battery/guides/en/test",
      headline: "Test </script><script>alert('xss')</script>",
      description: "Capsule",
      locale: "en",
      faqs: [{ question: "Q?", answer: "A </script>" }],
    });

    const serialized = serializeJsonLdSafe(hostileGraph);
    expect(serialized).not.toContain("</script>");
    expect(serialized).toContain("\\u003c/script\\u003e");
    const roundTripped = JSON.parse(serialized) as { "@graph": Array<{ headline?: string }> };
    expect(roundTripped["@graph"][2]?.headline).toBe(
      "Test </script><script>alert('xss')</script>"
    );
  });

  it("validates GS1 Mod-10 check digits, ITEM_DPP/BATCH_QR paths, >=12mm dimensions & CMYK K100 rules via SSR in gs1-battery-qr-checker", async () => {
    const meta = generateQrToolMetadata();
    expect(meta.alternates?.canonical).toContain("/eu-battery/tools/gs1-battery-qr-checker");

    // Case A: Valid GTIN-14 ITEM_DPP + 16mm pure CMYK K100
    const passEl = await Gs1BatteryQrCheckerPage({
      searchParams: Promise.resolve({
        gtin: "06291041500213",
        mode: "ITEM_DPP",
        id: "SN-2027-88",
        size_mm: "16",
        ink_mode: "CMYK_K100",
      }),
    });
    const passHtml = wrapInHtmlDocument(renderToStaticMarkup(passEl), "en", "GS1 Checker");
    expect(passHtml).toContain('data-gs1-check-result="PASS"');
    expect(passHtml).toContain("/01/06291041500213/21/SN-2027-88");
    expect(passHtml).toContain("/eu-battery?gtin=06291041500213&amp;lock_mode=pre_cny");
    expect(passHtml).toContain("/api/scorecard/sample-cmyk");
    expect(passHtml).toContain("0 0 0 1 setcmykcolor");

    const passAudit = auditWcagHtml(passHtml);
    expect(passAudit.issueCounts.errors).toBe(0);
    const passGraph = extractJsonLdGraph(passHtml);
    expect(passGraph["@graph"].map((n) => n["@type"])).toEqual([
      "Organization",
      "SoftwareApplication",
      "TechArticle",
      "FAQPage",
    ]);

    // Case B: Valid GTIN-13 normalized to GTIN-14 in BATCH_QR mode
    const batchEl = await Gs1BatteryQrCheckerPage({
      searchParams: Promise.resolve({
        gtin: "4006381333931",
        mode: "BATCH_QR",
        id: "LOT-2027-B2",
        size_mm: "14",
      }),
    });
    const batchHtml = renderToStaticMarkup(batchEl);
    expect(batchHtml).toContain('data-gs1-check-result="PASS"');
    expect(batchHtml).toContain("/01/04006381333931/10/LOT-2027-B2");

    // Case C: Malformed check digit (9 instead of 3) + undersized 9mm + RGB Rich-Black smudge warning
    const failEl = await Gs1BatteryQrCheckerPage({
      searchParams: Promise.resolve({
        gtin: "06291041500219",
        mode: "ITEM_DPP",
        id: "SN-2027-88",
        size_mm: "9",
        ink_mode: "RGB_RICH_BLACK",
      }),
    });
    const failHtml = renderToStaticMarkup(failEl);
    expect(failHtml).toContain('data-gs1-check-result="FAIL"');
    expect(failHtml).toContain("expected 3, got 9");
    expect(failHtml).toContain("06291041500213");
    expect(failHtml).toContain("DIMENSION WARNING");
    expect(failHtml).toContain("PRE-PRESS SMUDGE WARNING");
  });

  it("renders bilingual DE/EN Barrierefreiheitserklärung for SMBs and hard-blocks Negative ICP giants in bfsg-statement-generator", async () => {
    const meta = generateBfsgToolMetadata();
    expect(meta.alternates?.canonical).toContain("/eu-battery/tools/bfsg-statement-generator");

    // Case A: Valid German SMB E-Bike brand
    const smbEl = await BfsgStatementGeneratorPage({
      searchParams: Promise.resolve({
        brand: "Nordwind Lastenrad Manufaktur GmbH",
        domain: "nordwind-lastenrad.de",
        email: "barrierefreiheit@nordwind-lastenrad.de",
        country: "DE",
      }),
    });
    const smbHtml = wrapInHtmlDocument(renderToStaticMarkup(smbEl), "en", "BFSG Generator");
    expect(smbHtml).toContain('data-bfsg-statement-preview="true"');
    expect(smbHtml).not.toContain('data-negative-icp-blocked="true"');
    expect(smbHtml).toContain("Erklärung zur Barrierefreiheit gemäß § 14 BFSG");
    expect(smbHtml).toContain("EAA &amp; BFSG § 14 Accessibility Statement");
    expect(smbHtml).toContain("Nordwind Lastenrad Manufaktur GmbH (DE)");
    expect(smbHtml).toContain("barrierefreiheit@nordwind-lastenrad.de");
    expect(smbHtml).toContain("Marktüberwachungsstelle der Länder");
    expect(smbHtml).toContain("35%");
    expect(smbHtml).toContain("2.4.11 Focus Not Obscured");
    expect(smbHtml).toContain("2.5.8 Target Size");
    expect(smbHtml).toContain("1.4.3 Contrast");

    const dom = new JSDOM(smbHtml);
    const tableEl = dom.window.document.querySelector("table[aria-label]");
    expect(tableEl).not.toBeNull();
    expect(tableEl?.querySelectorAll('th[scope="col"]').length).toBe(4);

    const wcag = auditWcagHtml(smbHtml);
    expect(wcag.issueCounts.errors).toBe(0);

    // Case B: Negative ICP giant domains & brand tokens MUST be blocked
    const blockedInputs = [
      { domain: "ecoflow.com", brand: "Power Co", email: "info@example.de" },
      { domain: "ankersolix.com", brand: "Storage Co", email: "info@example.de" },
      { domain: "sigenergy.com", brand: "Energy Co", email: "info@example.de" },
      { domain: "clean-smb.de", brand: "思格储能", email: "info@clean-smb.de" },
    ];

    for (const blocked of blockedInputs) {
      const blockedEl = await BfsgStatementGeneratorPage({
        searchParams: Promise.resolve(blocked),
      });
      const blockedHtml = renderToStaticMarkup(blockedEl);
      expect(blockedHtml).toContain('data-negative-icp-blocked="true"');
      expect(blockedHtml).not.toContain('data-bfsg-statement-preview="true"');
    }
  });

  it("seeds seo_programmatic_pages cleanly into real SQLite (preserving 7d telemetry on conflict) and exposes all routes in sitemap.ts", async () => {
    const firstSeed = await seedProgrammaticSeoPagesInDb(
      env.DB_EU,
      "2026-12-11T12:00:00.000Z"
    );
    expect(firstSeed.seededGuides).toBe(15);
    expect(firstSeed.seededTools).toBe(2);
    expect(firstSeed.totalRows).toBe(17);

    // Simulate organic + AI referral views & paid conversions recorded by Round-7 attribution
    await env.DB_EU.prepare(
      "UPDATE seo_programmatic_pages SET organic_views_7d = 14, ai_referred_views_7d = 9, conversions_7d = 2 WHERE slug = ?"
    )
      .bind("de/lmt-ebike-battery-passport-2027")
      .run();

    // Re-seed idempotently and confirm 7d counters remain intact
    await seedProgrammaticSeoPagesInDb(env.DB_EU, "2026-12-11T18:00:00.000Z");

    const allRows = await env.DB_EU.prepare(
      "SELECT slug, cluster, locale, title, citation_capsule_80w, structured_table_json, faq_json, organic_views_7d, ai_referred_views_7d, conversions_7d, active FROM seo_programmatic_pages ORDER BY slug ASC"
    ).all<{
      slug: string;
      cluster: string;
      locale: string;
      title: string;
      citation_capsule_80w: string;
      structured_table_json: string;
      faq_json: string;
      organic_views_7d: number;
      ai_referred_views_7d: number;
      conversions_7d: number;
      active: number;
    }>();

    expect(allRows.results).toHaveLength(17);
    const preservedDeRow = allRows.results.find(
      (r) => r.slug === "de/lmt-ebike-battery-passport-2027"
    );
    expect(preservedDeRow?.organic_views_7d).toBe(14);
    expect(preservedDeRow?.ai_referred_views_7d).toBe(9);
    expect(preservedDeRow?.conversions_7d).toBe(2);
    expect(preservedDeRow?.active).toBe(1);
    expect(JSON.parse(preservedDeRow?.structured_table_json ?? "{}").rows.length).toBeGreaterThanOrEqual(4);
    expect(JSON.parse(preservedDeRow?.faq_json ?? "[]").length).toBeGreaterThanOrEqual(3);

    // Verify sitemap.ts includes core routes, /eu-battery, /llms-full.txt, 2 micro-tools & 15 guides with reciprocal alternates
    const entries = sitemap();
    const urls = entries.map((e) => e.url);

    expect(urls).toContain("https://siteready.agiscorecard.com/");
    expect(urls).toContain("https://siteready.agiscorecard.com/eu-battery");
    expect(urls).toContain("https://siteready.agiscorecard.com/llms.txt");
    expect(urls).toContain("https://siteready.agiscorecard.com/llms-full.txt");
    expect(urls).toContain(
      "https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker"
    );
    expect(urls).toContain(
      "https://siteready.agiscorecard.com/eu-battery/tools/bfsg-statement-generator"
    );

    for (const guide of listAllSeedGuides()) {
      const expectedUrl = `https://siteready.agiscorecard.com/eu-battery/guides/${guide.locale}/${guide.slug}`;
      const entry = entries.find((e) => e.url === expectedUrl);
      expect(entry, `Missing sitemap entry for ${expectedUrl}`).toBeDefined();
      expect(entry?.alternates?.languages).toEqual({
        "zh-CN": `https://siteready.agiscorecard.com/eu-battery/guides/zh/${guide.slug}`,
        en: `https://siteready.agiscorecard.com/eu-battery/guides/en/${guide.slug}`,
        de: `https://siteready.agiscorecard.com/eu-battery/guides/de/${guide.slug}`,
        "x-default": `https://siteready.agiscorecard.com/eu-battery/guides/en/${guide.slug}`,
      });
    }

    // Confirm zero Negative ICP domains appear anywhere in sitemap.ts
    for (const url of urls) {
      const parsed = new URL(url);
      expect(checkGtmNegativeIcp(parsed.hostname).outOfScope).toBe(false);
      if (parsed.pathname.startsWith("/check/")) {
        const checkedDomain = decodeURIComponent(parsed.pathname.slice("/check/".length));
        expect(checkGtmNegativeIcp(checkedDomain).outOfScope).toBe(false);
      }
    }
  });

  it("renders instant live GS1 QR & CMYK preview on /eu-battery/tools/gs1-battery-qr-checker even without query params", async () => {
    const defaultEl = await Gs1BatteryQrCheckerPage({
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(defaultEl);
    expect(html).toContain('data-gs1-preview-mode="instant_demo"');
    expect(html).toContain('data-gs1-check-result="PASS"');
    expect(html).toContain("/01/06291041500213/21/SN-2027-001");
    expect(html).toContain("/eu-battery?lock_mode=pre_cny");
  });
});
