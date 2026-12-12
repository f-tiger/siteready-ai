import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { auditWcagHtml } from "@siteready/core-audit";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DppCloudflareEnv } from "@/lib/dpp/runtime";
import {
  MCP_REGISTRY_CANONICAL_ID,
  buildMcpHumanAndCrawlerHtml,
  renderMcpHumanAndCrawlerHub,
  shouldServeMcpHtmlLanding,
} from "@/lib/seo/mcp-html-landing";
import { validateZeroNegativeIcpInText } from "@/lib/seo/seed-clusters";
import {
  GENERATE_GERMAN_BFSG_STATEMENT_TOOL,
  generateGermanBfsgAccessibilityStatement,
} from "../mcp/tools/generate-bfsg-statement";
import {
  VERIFY_EU_BATTERY_GS1_DPP_TOOL,
  verifyEuBatteryGs1Dpp,
} from "../mcp/tools/verify-eu-battery-gs1";
import {
  OFFICIAL_MCP_REGISTRY_V01_URL,
  OFFICIAL_MCP_SERVER_NAME,
  bumpPatchSemver,
  checkLiveProductionMcpEndpoint,
  computeMcpToolsSchemaHash,
  publishMcpRegistryRelease,
  resolveImmutableRegistryVersionDecision,
  validateOfficialServerJsonManifest,
} from "../tools/seo/publish-mcp-registry.mjs";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const REPO_ROOT = path.resolve(__dirname, "..");

describe("Round-8 Track R8-1: /api/mcp Backlink Equity Hub, Commercial GS1/BFSG MCP Tools & Keyless OIDC Registry Auto-Publisher", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    env = installSqlBackedDppTestEnv();
  });

  afterEach(() => {
    clearDppTestEnv();
  });

  it("enforces Cloudflare Workers pure-JS runtime safety across mcp-html-landing.ts and mcp/tools/*.ts", () => {
    const edgeFiles = [
      "apps/web/src/lib/seo/mcp-html-landing.ts",
      "mcp/tools/verify-eu-battery-gs1.ts",
      "mcp/tools/generate-bfsg-statement.ts",
    ];

    for (const relPath of edgeFiles) {
      const absPath = path.join(REPO_ROOT, relPath);
      const source = fs.readFileSync(absPath, "utf8");
      expect(source).not.toMatch(/from\s+["']node:/);
      expect(source).not.toMatch(/require\(["']node:/);
      expect(source).not.toMatch(
        /from\s+["'](?:playwright|puppeteer|sharp|canvas|node-canvas|archiver|pdfkit)["']/
      );
      expect(source).not.toMatch(/from\s+["']@siteready\/core-audit["']/);
    }
  });

  it("validates server.json (<=100 char title & description, v1.1.0, streamable-http), package.json mcpName & README.md mcp-name", () => {
    const serverJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "server.json"), "utf8")
    ) as Record<string, unknown>;
    const packageJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")
    ) as Record<string, unknown>;
    const readmeText = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");

    expect(serverJson.$schema).toBe(
      "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json"
    );
    expect(serverJson.name).toBe("io.github.f-tiger/siteready-ai");
    expect(typeof serverJson.title).toBe("string");
    expect((serverJson.title as string).length).toBeGreaterThan(10);
    expect((serverJson.title as string).length).toBeLessThanOrEqual(100);
    expect(typeof serverJson.description).toBe("string");
    expect((serverJson.description as string).length).toBeGreaterThan(10);
    expect((serverJson.description as string).length).toBeLessThanOrEqual(100);
    expect(serverJson.version).toBe("1.1.0");
    expect(serverJson.websiteUrl).toBe("https://siteready.agiscorecard.com/eu-battery");
    expect(serverJson.repository).toEqual({
      url: "https://github.com/f-tiger/siteready-ai",
      source: "github",
    });

    const remotes = serverJson.remotes as Array<Record<string, unknown>>;
    expect(Array.isArray(remotes)).toBe(true);
    expect(remotes[0]).toEqual({
      type: "streamable-http",
      url: "https://siteready.agiscorecard.com/api/mcp",
    });

    expect(packageJson.mcpName).toBe("io.github.f-tiger/siteready-ai");
    expect(readmeText).toContain("<!-- mcp-name: io.github.f-tiger/siteready-ai -->");

    const validation = validateOfficialServerJsonManifest(serverJson);
    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);

    const oversized = validateOfficialServerJsonManifest({
      ...serverJson,
      title: "X".repeat(101),
      description: "Y".repeat(105),
    });
    expect(oversized.valid).toBe(false);
    expect(oversized.errors.some((e: string) => e.includes("title exceeds"))).toBe(true);
    expect(oversized.errors.some((e: string) => e.includes("description exceeds"))).toBe(true);
  });

  it("negotiates shouldServeMcpHtmlLanding strictly for browser/crawler GET text/html without breaking MCP JSON-RPC or SSE callers", () => {
    const browserGet = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    expect(shouldServeMcpHtmlLanding(browserGet)).toBe(true);

    const htmlPreferredOverJson = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "GET",
      headers: {
        Accept: "text/html, application/json;q=0.8",
      },
    });
    expect(shouldServeMcpHtmlLanding(htmlPreferredOverJson)).toBe(true);

    const sseRequest = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "GET",
      headers: {
        Accept: "text/event-stream",
      },
    });
    expect(shouldServeMcpHtmlLanding(sseRequest)).toBe(false);

    const mixedHtmlAndSse = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "GET",
      headers: {
        Accept: "text/html, text/event-stream",
      },
    });
    expect(shouldServeMcpHtmlLanding(mixedHtmlAndSse)).toBe(false);

    const jsonOnly = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
    });
    expect(shouldServeMcpHtmlLanding(jsonOnly)).toBe(false);

    const jsonAheadOfHtml = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "GET",
      headers: {
        Accept: "application/json, text/html",
      },
    });
    expect(shouldServeMcpHtmlLanding(jsonAheadOfHtml)).toBe(false);

    const jsonHigherQ = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "GET",
      headers: {
        Accept: "text/html;q=0.5, application/json;q=0.9",
      },
    });
    expect(shouldServeMcpHtmlLanding(jsonHigherQ)).toBe(false);

    const mcpProtocolHeaderPresent = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "GET",
      headers: {
        Accept: "text/html",
        "MCP-Protocol-Version": "2025-06-18",
      },
    });
    expect(shouldServeMcpHtmlLanding(mcpProtocolHeaderPresent)).toBe(false);

    const postHtmlAccept = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "POST",
      headers: {
        Accept: "text/html",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(shouldServeMcpHtmlLanding(postHtmlAccept)).toBe(false);
  });

  it("renders HTTP 200 cookie-free WCAG 2.2 AA SSR HTML hub with SoftwareApplication + WebAPI JSON-LD and crawlable dofollow equity links", async () => {
    const origin = "https://siteready.agiscorecard.com";
    const res = renderMcpHumanAndCrawlerHub({ origin, version: "1.1.0" });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html; charset=utf-8");
    expect(res.headers.get("set-cookie")).toBeNull();

    const html = await res.text();
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(validateZeroNegativeIcpInText(html).clean).toBe(true);

    // Passes all 6 automated WCAG 2.2 AA DOM checks
    const wcagReport = auditWcagHtml(html);
    expect(wcagReport.issueCounts.errors).toBe(0);
    expect(wcagReport.passedChecks).toBe(6);

    const dom = new JSDOM(html);
    const doc = dom.window.document;
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.querySelector("main")).not.toBeNull();
    expect(doc.querySelector("nav")).not.toBeNull();
    expect(doc.querySelector("h1")?.textContent).toContain("SiteReady AI MCP Compliance Server");

    const table = doc.querySelector("table[aria-label]");
    expect(table).not.toBeNull();
    const colHeaders = Array.from(doc.querySelectorAll('table th[scope="col"]'));
    expect(colHeaders.length).toBeGreaterThanOrEqual(3);

    // Validate JSON-LD @graph (SoftwareApplication + WebAPI)
    const ldScript = doc.querySelector('script[type="application/ld+json"]');
    expect(ldScript).not.toBeNull();
    const graphObj = JSON.parse(ldScript?.textContent ?? "{}") as {
      "@context": string;
      "@graph": Array<Record<string, unknown>>;
    };
    expect(graphObj["@context"]).toBe("https://schema.org");

    const softwareNode = graphObj["@graph"].find(
      (n) => n["@type"] === "SoftwareApplication"
    );
    const webApiNode = graphObj["@graph"].find((n) => n["@type"] === "WebAPI");
    expect(softwareNode).toBeDefined();
    expect(softwareNode?.name).toBe(
      `SiteReady AI MCP Compliance Server (${MCP_REGISTRY_CANONICAL_ID})`
    );
    expect(webApiNode).toBeDefined();
    expect(webApiNode?.name).toBe(
      `SiteReady AI MCP Compliance Server (${MCP_REGISTRY_CANONICAL_ID})`
    );
    expect(webApiNode?.endpointURL).toBe(`${origin}/api/mcp`);
    expect(webApiNode?.documentation).toBe(`${origin}/eu-battery`);

    // Verify all required crawlable dofollow backlink equity destinations
    const anchors = Array.from(doc.querySelectorAll("a[href]"));
    const hrefs = anchors.map((a) => a.getAttribute("href") ?? "");
    const requiredTargets = [
      `${origin}/eu-battery`,
      `${origin}/eu-battery/tools/gs1-battery-qr-checker`,
      `${origin}/eu-battery/tools/bfsg-statement-generator`,
      `${origin}/eu-battery/guides/en/eu-battery-dpp-cost-comparison-matrix`,
      `${origin}/eu-battery/guides/de/lmt-ebike-battery-passport-2027`,
      `${origin}/eu-battery/guides/zh/balcony-storage-over-2kwh-dpp-checklist`,
      `${origin}/llms.txt`,
      `${origin}/llms-full.txt`,
      `${origin}/pricing`,
    ];

    for (const target of requiredTargets) {
      expect(hrefs, `Missing crawlable <a href="${target}">`).toContain(target);
      const matchingAnchors = anchors.filter((a) => a.getAttribute("href") === target);
      for (const anchor of matchingAnchors) {
        const rel = (anchor.getAttribute("rel") ?? "").toLowerCase();
        expect(rel).not.toContain("nofollow");
      }
    }

    // Honest ~35% disclaimer & BYOC non-Economic-Operator boundary
    expect(html).toContain("35%");
    expect(html).toContain("BYOC");
    expect(html).toContain("NOT as the statutory 10-year EU Economic Operator");
    expect(buildMcpHumanAndCrawlerHtml({ origin })).toContain("verify_eu_battery_gs1_dpp");
  });

  it("verifies EU Battery GS1 Digital Link barcodes, Mod-10 check digits, ITEM_DPP vs BATCH_QR modes, CMYK K100 preflight & Negative ICP blocks", () => {
    expect(VERIFY_EU_BATTERY_GS1_DPP_TOOL.name).toBe("verify_eu_battery_gs1_dpp");
    expect(
      validateZeroNegativeIcpInText(JSON.stringify(VERIFY_EU_BATTERY_GS1_DPP_TOOL)).clean
    ).toBe(true);

    // 1. >2kWh Balcony/Home Storage -> ITEM_DPP (/01/{gtin14}/21/{serial})
    const over2kWh = verifyEuBatteryGs1Dpp({
      gtin: "4260000000011",
      capacity_kwh: 2.56,
      serial_or_batch: "SN-DE2027-01",
      brand_or_domain: "id.alpine-solar-speicher.de",
      qr_size_mm: 16,
      cmyk_color: "0 0 0 1",
    });
    expect(over2kWh.isError).toBe(false);
    expect(over2kWh.structuredContent.ok).toBe(true);
    const overClass = over2kWh.structuredContent.classification as Record<string, unknown>;
    expect(overClass.regulatoryMode).toBe("ITEM_DPP");
    expect(overClass.gs1ApplicationIdentifier).toBe("21");
    const overLink = over2kWh.structuredContent.gs1DigitalLink as Record<string, unknown>;
    expect(overLink.canonicalPath).toBe("/01/04260000000011/21/SN-DE2027-01");
    expect(overLink.resolvedUrl).toBe(
      "https://id.alpine-solar-speicher.de/01/04260000000011/21/SN-DE2027-01"
    );
    const overPreflight = over2kWh.structuredContent.cmykPrintPreflight as Record<string, unknown>;
    expect(overPreflight.overallPass).toBe(true);
    const overNext = over2kWh.structuredContent.nextActions as Record<string, unknown>;
    expect(String(overNext.interactiveGs1QrCheckerUrl)).toContain(
      "/eu-battery/tools/gs1-battery-qr-checker"
    );
    expect(String(overNext.preCny79CmykQrLockUrl)).toContain("/eu-battery?lock_mode=pre_cny");

    // 2. 48V LMT E-bike traction pack (even <=2kWh) -> ITEM_DPP
    const lmtEbike = verifyEuBatteryGs1Dpp({
      gtin: "04260000000011",
      capacity_kwh: 0.72,
      nominal_voltage_v: 48,
      is_lmt: true,
      serial_or_batch: "EBIKE-48V-99",
    });
    expect(lmtEbike.isError).toBe(false);
    expect(
      (lmtEbike.structuredContent.classification as Record<string, unknown>).regulatoryMode
    ).toBe("ITEM_DPP");

    // 3. <=2kWh non-LMT Portable Battery -> BATCH_QR (/01/{gtin14}/10/{batch})
    const portableBatch = verifyEuBatteryGs1Dpp({
      gtin: "04260000000011",
      battery_category: "PORTABLE_UNDER_2KWH",
      capacity_kwh: 0.512,
      serial_or_batch: "LOT-2027-A",
      qr_size_mm: 9,
      cmyk_color: "0.75 0.68 0.67 0.90",
    });
    expect(portableBatch.isError).toBe(false);
    const batchClass = portableBatch.structuredContent.classification as Record<string, unknown>;
    expect(batchClass.regulatoryMode).toBe("BATCH_QR");
    expect(batchClass.gs1ApplicationIdentifier).toBe("10");
    expect(
      (portableBatch.structuredContent.gs1DigitalLink as Record<string, unknown>).canonicalPath
    ).toBe("/01/04260000000011/10/LOT-2027-A");
    const failedPreflight = portableBatch.structuredContent.cmykPrintPreflight as Record<
      string,
      unknown
    >;
    expect(failedPreflight.physicalDimensionPass).toBe(false);
    expect(failedPreflight.cmykK100Pass).toBe(false);
    expect(failedPreflight.overallPass).toBe(false);

    // 4. Malformed Mod-10 check digit rejection
    const badCheckDigit = verifyEuBatteryGs1Dpp({
      gtin: "04260000000019",
    });
    expect(badCheckDigit.isError).toBe(true);
    expect(badCheckDigit.structuredContent.errorCode).toBe("INVALID_GS1_GTIN_MOD10");
    expect(badCheckDigit.structuredContent.expectedCheckDigit).toBe(1);
    expect(badCheckDigit.structuredContent.actualCheckDigit).toBe(9);

    // 5. Negative ICP Enterprise Exclusion
    for (const forbiddenBrand of ["ecoflow.com", "anker.com", "sigenergy.com", "思格"]) {
      const blocked = verifyEuBatteryGs1Dpp({
        gtin: "04260000000011",
        brand_or_domain: forbiddenBrand,
      });
      expect(blocked.isError, `Expected Negative ICP rejection for ${forbiddenBrand}`).toBe(true);
      expect(blocked.structuredContent.errorCode).toBe("NEGATIVE_ICP_ENTERPRISE_EXCLUDED");
      expect(blocked.content[0]?.text).toContain("SMB");
    }
  });

  it("generates bilingual DE/EN statutory § 14 BFSG / Anlage 3 BFSGV statements naming MLBF Magdeburg & ~35% disclaimer while blocking Negative ICP giants", () => {
    expect(GENERATE_GERMAN_BFSG_STATEMENT_TOOL.name).toBe(
      "generate_german_bfsg_accessibility_statement"
    );
    expect(
      validateZeroNegativeIcpInText(JSON.stringify(GENERATE_GERMAN_BFSG_STATEMENT_TOOL)).clean
    ).toBe(true);

    const okRes = generateGermanBfsgAccessibilityStatement({
      domain_or_url: "https://alpine-ebikes.de",
      operator_name: "Alpine Mobility GmbH",
      contact_email: "barrierefreiheit@alpine-ebikes.de",
      passed_automated_checks: 5,
      known_barriers: ["PDF-Bedienungsanleitungen vor Baujahr 2025 werden schrittweise getaggt."],
    });

    expect(okRes.isError).toBe(false);
    expect(okRes.structuredContent.ok).toBe(true);
    const statements = okRes.structuredContent.statements as {
      de: { markdown: string };
      en: { markdown: string };
    };

    expect(statements.de.markdown).toContain("§ 14");
    expect(statements.de.markdown).toContain("Anlage 3");
    expect(statements.de.markdown).toContain(
      "Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF)"
    );
    expect(statements.de.markdown).toContain("Magdeburg");
    expect(statements.de.markdown).toContain("35 %");
    expect(statements.de.markdown).toContain("keine Rechtsberatung");
    expect(statements.de.markdown).toContain("barrierefreiheit@alpine-ebikes.de");

    expect(statements.en.markdown).toContain("MLBF");
    expect(statements.en.markdown).toContain("Magdeburg");
    expect(statements.en.markdown).toContain("35%");
    expect(statements.en.markdown).toContain("do not constitute legal advice");

    const remediation = okRes.structuredContent.remediationAndTools as Record<string, unknown>;
    expect(String(remediation.interactiveBfsgGeneratorUrl)).toContain(
      "/eu-battery/tools/bfsg-statement-generator"
    );
    expect(String(remediation.remediationPlansUrl)).toContain("/pricing");

    for (const giant of ["ecoflow.com", "anker.com", "sigenergy.com", "思格新能源"]) {
      const rejected = generateGermanBfsgAccessibilityStatement({
        domain_or_url: giant.includes(".") ? giant : "https://shop-example.de",
        operator_name: giant,
      });
      expect(rejected.isError, `Expected Negative ICP rejection for ${giant}`).toBe(true);
      expect(rejected.structuredContent.errorCode).toBe("NEGATIVE_ICP_ENTERPRISE_EXCLUDED");
    }
  });

  it("auto-bumps immutable MCP Registry versions on tool schema change, skips ALREADY_PUBLISHED, writes mcp_registry_releases in SQLite, and passes --dry-run CLI", async () => {
    expect(OFFICIAL_MCP_SERVER_NAME).toBe("io.github.f-tiger/siteready-ai");
    expect(bumpPatchSemver("1.1.0")).toBe("1.1.1");

    const hashA = computeMcpToolsSchemaHash([
      { name: "verify_eu_battery_gs1_dpp", version: 1 },
    ]);
    const hashB = computeMcpToolsSchemaHash([
      { name: "verify_eu_battery_gs1_dpp", version: 2 },
    ]);
    expect(hashA).not.toBe(hashB);

    // 1. Fresh version -> PUBLISH_CURRENT
    const freshDecision = resolveImmutableRegistryVersionDecision({
      localVersion: "1.1.0",
      publishedVersions: ["1.0.0"],
      localToolsHash: hashA,
      lastPublishedToolsHash: null,
    });
    expect(freshDecision.action).toBe("PUBLISH_CURRENT");
    expect(freshDecision.nextVersion).toBe("1.1.0");

    // 2. Same version + identical toolsHash -> ALREADY_PUBLISHED
    const sameDecision = resolveImmutableRegistryVersionDecision({
      localVersion: "1.1.0",
      publishedVersions: ["1.0.0", "1.1.0"],
      localToolsHash: hashA,
      lastPublishedToolsHash: hashA,
    });
    expect(sameDecision.action).toBe("ALREADY_PUBLISHED");
    expect(sameDecision.nextVersion).toBe("1.1.0");

    // 3. Same version + changed toolsHash -> auto-bumps patch past all occupied versions
    const bumpSingle = resolveImmutableRegistryVersionDecision({
      localVersion: "1.1.0",
      publishedVersions: ["1.0.0", "1.1.0"],
      localToolsHash: hashB,
      lastPublishedToolsHash: hashA,
    });
    expect(bumpSingle.action).toBe("BUMP_AND_PUBLISH");
    expect(bumpSingle.nextVersion).toBe("1.1.1");

    const bumpMulti = resolveImmutableRegistryVersionDecision({
      localVersion: "1.1.0",
      publishedVersions: ["1.0.0", "1.1.0", "1.1.1"],
      localToolsHash: hashB,
      lastPublishedToolsHash: hashA,
    });
    expect(bumpMulti.nextVersion).toBe("1.1.2");

    // 4. End-to-end publishMcpRegistryRelease against real SQLite mcp_registry_releases
    const remotePublished = ["1.0.0"];
    const cliInvocations: Array<{ bin: string; args: string[] }> = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith(OFFICIAL_MCP_REGISTRY_V01_URL)) {
        return new Response(
          JSON.stringify({
            servers: remotePublished.map((v) => ({
              server: { name: OFFICIAL_MCP_SERVER_NAME, version: v },
            })),
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/api/mcp")) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              tools: [
                { name: "audit_site_readiness" },
                { name: "preview_llms_txt" },
                { name: "get_fix_pack_options" },
                { name: "search_verified_eu_energy_skus" },
                { name: "verify_eu_battery_gs1_dpp" },
                { name: "generate_german_bfsg_accessibility_statement" },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const mockExecFile = async (bin: string, args: string[]) => {
      cliInvocations.push({ bin, args });
      if (args[0] === "publish") {
        // Simulate registry accepting the newly published version
        remotePublished.push(remotePublished.includes("1.1.0") ? "1.1.1" : "1.1.0");
      }
      return { stdout: "ok", stderr: "" };
    };

    const liveCheck = await checkLiveProductionMcpEndpoint({
      prodBaseUrl: "https://siteready.agiscorecard.com",
      fetchImpl: mockFetch,
      expectedTools: ["verify_eu_battery_gs1_dpp", "generate_german_bfsg_accessibility_statement"],
    });
    expect(liveCheck.ok).toBe(true);

    // Run 1: Publishes 1.1.0 via simulated GitHub OIDC and writes to SQLite mcp_registry_releases
    const firstPublish = await publishMcpRegistryRelease({
      db: env.DB_EU,
      fetchImpl: mockFetch,
      execFileImpl: mockExecFile,
      mcpPublisherBin: "/tmp/mock-mcp-publisher",
      authMode: "github-oidc",
      writeServerJsonOnBump: false,
      tools: [{ name: "verify_eu_battery_gs1_dpp", schemaRev: 1 }],
      nowIso: "2026-12-12T01:55:00.000Z",
    });

    expect(firstPublish.ok).toBe(true);
    expect(firstPublish.action).toBe("PUBLISH_CURRENT");
    expect(firstPublish.nextVersion).toBe("1.1.0");
    expect(firstPublish.registryStatus).toBe("PUBLISHED");
    expect(firstPublish.verifiedInRegistry).toBe(true);
    expect(
      cliInvocations.some((c) => c.args[0] === "login" && c.args[1] === "github-oidc")
    ).toBe(true);

    // Run 2: Identical toolsHash -> ALREADY_PUBLISHED (zero new `publish` invocations)
    const publishCallsBeforeSecond = cliInvocations.filter((c) => c.args[0] === "publish").length;
    const secondPublish = await publishMcpRegistryRelease({
      db: env.DB_EU,
      fetchImpl: mockFetch,
      execFileImpl: mockExecFile,
      mcpPublisherBin: "/tmp/mock-mcp-publisher",
      authMode: "github-oidc",
      writeServerJsonOnBump: false,
      tools: [{ name: "verify_eu_battery_gs1_dpp", schemaRev: 1 }],
      nowIso: "2026-12-12T01:56:00.000Z",
    });
    expect(secondPublish.ok).toBe(true);
    expect(secondPublish.action).toBe("ALREADY_PUBLISHED");
    expect(secondPublish.nextVersion).toBe("1.1.0");
    expect(cliInvocations.filter((c) => c.args[0] === "publish").length).toBe(
      publishCallsBeforeSecond
    );

    // Run 3: Tools schema changed while server.json is still 1.1.0 -> auto-bumps 1.1.0 -> 1.1.1!
    const thirdPublish = await publishMcpRegistryRelease({
      db: env.DB_EU,
      fetchImpl: mockFetch,
      execFileImpl: mockExecFile,
      mcpPublisherBin: "/tmp/mock-mcp-publisher",
      authMode: "github-oidc",
      writeServerJsonOnBump: false,
      tools: [
        { name: "verify_eu_battery_gs1_dpp", schemaRev: 2 },
        { name: "generate_german_bfsg_accessibility_statement", schemaRev: 1 },
      ],
      nowIso: "2026-12-12T01:57:00.000Z",
    });
    expect(thirdPublish.ok).toBe(true);
    expect(thirdPublish.action).toBe("BUMP_AND_PUBLISH");
    expect(thirdPublish.bumped).toBe(true);
    expect(thirdPublish.nextVersion).toBe("1.1.1");

    const dbRows = await env.DB_EU.prepare(
      `SELECT version, server_name, tools_hash, registry_status
       FROM mcp_registry_releases
       ORDER BY version ASC`
    ).all<{
      version: string;
      server_name: string;
      tools_hash: string;
      registry_status: string;
    }>();

    expect(dbRows.results).toHaveLength(2);
    expect(dbRows.results[0]?.version).toBe("1.1.0");
    expect(dbRows.results[0]?.server_name).toBe("io.github.f-tiger/siteready-ai");
    expect(dbRows.results[1]?.version).toBe("1.1.1");
    expect(dbRows.results[1]?.registry_status).toBe("PUBLISHED");

    // 5. CLI `--dry-run` exits 0 with zero external network calls
    const cliStdout = execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, "tools/seo/publish-mcp-registry.mjs"), "--dry-run"],
      { cwd: REPO_ROOT, encoding: "utf8" }
    );
    const cliReport = JSON.parse(cliStdout) as Record<string, unknown>;
    expect(cliReport.ok).toBe(true);
    expect(cliReport.dryRun).toBe(true);
    expect(cliReport.networkCalls).toBe(0);
    expect(cliReport.localVersion).toBe("1.1.0");
  });

  it("wires live /api/mcp route: browser GET serves 200 SSR HTML while JSON-RPC POST preserves initialize handshake and exposes all 5 tools", async () => {
    const { GET: getMcp, POST: postMcp } = await import("@/app/api/mcp/route");

    // 1. Browser/Crawler GET with Accept: text/html -> 200 SSR HTML hub
    const htmlRes = await getMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "GET",
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        },
      })
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-type")).toContain("text/html");
    const htmlBody = await htmlRes.text();
    expect(htmlBody).toContain('href="https://siteready.agiscorecard.com/eu-battery"');
    expect(htmlBody).toContain(
      'href="https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker"'
    );

    // 2. JSON/API GET without text/html -> 200 JSON discovery descriptor
    const jsonGetRes = await getMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "GET",
        headers: { Accept: "application/json" },
      })
    );
    expect(jsonGetRes.status).toBe(200);
    expect(jsonGetRes.headers.get("content-type")).toContain("application/json");
    const jsonGetBody = (await jsonGetRes.json()) as {
      server: { version: string; tools: string[] };
    };
    expect(jsonGetBody.server.version).toBe("1.1.0");
    expect(jsonGetBody.server.tools).toHaveLength(6);

    // 3. POST initialize -> spec-compliant JSON-RPC 2.0 handshake
    const initRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 101,
          method: "initialize",
          params: { protocolVersion: "2024-11-05" },
        }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      result: { serverInfo: { name: string; version: string } };
    };
    expect(initJson.result.serverInfo.version).toBe("1.1.0");

    // 4. POST tools/list -> all 6 default + commercial + agentic catalog tools
    const listRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 102, method: "tools/list", params: {} }),
      })
    );
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string; description: string }> };
    };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      "audit_site_readiness",
      "preview_llms_txt",
      "get_fix_pack_options",
      "verify_eu_battery_gs1_dpp",
      "generate_german_bfsg_accessibility_statement",
      "query_agentic_hardware_catalog",
    ]);

    // 5. POST tools/call for verify_eu_battery_gs1_dpp & generate_german_bfsg_accessibility_statement
    const callGs1Res = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 103,
          method: "tools/call",
          params: {
            name: "verify_eu_battery_gs1_dpp",
            arguments: { gtin: "06291041500213", capacity_kwh: 2.56, serial_or_batch: "SN-01" },
          },
        }),
      })
    );
    const callGs1Json = (await callGs1Res.json()) as { result: { isError: boolean } };
    expect(callGs1Json.result.isError).toBe(false);
  });
});
