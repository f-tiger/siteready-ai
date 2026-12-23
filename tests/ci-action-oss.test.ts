import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { UrlGuardError, WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import {
  PR_STICKY_COMMENT_MARKER,
  buildSarifReport,
  runSiteReadyCliAudit,
  verifyDppBomCsv,
  verifyDppGs1,
  verifyLlmsTxtV21,
} from "../tools/ci-action/run-siteready-action.mjs";

const PUBLIC_DNS = async () => [{ address: "93.184.216.34", family: 4 }];
const TMP_DIRS: string[] = [];

afterEach(() => {
  while (TMP_DIRS.length > 0) {
    const dir = TMP_DIRS.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SiteReady AI <2s GitHub Marketplace Action", () => {
  it("blocks localhost & private RFC1918 targets via SSRF url-guard", async () => {
    await expect(runSiteReadyCliAudit({ url: "http://localhost:3000" })).rejects.toThrow(
      UrlGuardError
    );
    await expect(
      runSiteReadyCliAudit({ url: "http://169.254.169.254/latest/meta-data/" })
    ).rejects.toThrow(UrlGuardError);
  });

  it("emits PR sticky marker, live README SVG badge, SARIF 2.1.0 report, and ~35% disclaimer", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-action-oss-"));
    TMP_DIRS.push(dir);
    const sarifFile = path.join(dir, "results.sarif");

    const res = await runSiteReadyCliAudit(
      {
        url: "https://voltbike.example",
        htmlFile: path.resolve("tools/ci-action/smoke-fixture.html"),
        dppGtin: "4006381333931",
        dppSerial: "BAT2027DE01",
        failOnWcagErrors: true,
        sarifFile,
      },
      { lookupFn: PUBLIC_DNS }
    );

    expect(res.passed).toBe(true);
    expect(res.outputs.dpp_digital_link).toBe("/01/04006381333931/21/BAT2027DE01");
    expect(res.outputs.badge_markdown).toContain("siteready.agiscorecard.com/api/badge");
    expect(res.summaryMarkdown).toContain(PR_STICKY_COMMENT_MARKER);
    expect(res.summaryMarkdown).toContain(WCAG_AUTOMATED_DISCLAIMER);
    expect(fs.existsSync(sarifFile)).toBe(true);

    const sarif = JSON.parse(fs.readFileSync(sarifFile, "utf8")) as { version: string; runs: unknown[] };
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs).toHaveLength(1);
    expect(buildSarifReport(res).version).toBe("2.1.0");
  });

  it("rejects deprecated ## Optional in /llms.txt and invalid GTIN check digits", () => {
    const invalid = verifyLlmsTxtV21(
      "# Example\n> Summary\nBase URL: https://example.com\n## Optional\n- [Privacy](/privacy)\n",
      "https://example.com"
    );
    expect(invalid.valid).toBe(false);
    expect(verifyDppGs1({ dppGtin: "4006381333932" })?.valid).toBe(false);
  });

  it("batch-validates multi-SKU BOM CSV files via dppCsv and flags bad Modulo-10 rows", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-dpp-csv-"));
    TMP_DIRS.push(dir);
    const okCsv = path.join(dir, "bom-ok.csv");
    fs.writeFileSync(
      okCsv,
      "sku,gtin,serial,batch\nEBIKE-PACK-01,4006381333931,BAT2027DE01,\nESS-5KWH-02,04260000000011,RV2027001,\n",
      "utf8"
    );
    const bomOk = verifyDppBomCsv(okCsv);
    expect(bomOk?.valid).toBe(true);
    expect(bomOk?.summaryRatio).toBe("2/2");

    const res = await runSiteReadyCliAudit(
      {
        url: "https://voltbike.example",
        htmlFile: path.resolve("tools/ci-action/smoke-fixture.html"),
        dppCsv: okCsv,
      },
      { lookupFn: PUBLIC_DNS }
    );
    expect(res.passed).toBe(true);
    expect(res.outputs.dpp_csv_summary).toBe("2/2");
    expect(res.summaryMarkdown).toContain("EU Battery DPP BOM CSV");

    const badCsv = path.join(dir, "bom-bad.csv");
    fs.writeFileSync(badCsv, "sku,gtin,serial\nBAD-SKU,4006381333932,BAT01\n", "utf8");
    const bomBad = verifyDppBomCsv(badCsv);
    expect(bomBad?.valid).toBe(false);
    expect(bomBad?.summaryRatio).toBe("0/1");
  });

  it("renders the live SVG compliance badge visually above the summary table and keeps copyable README snippet", async () => {
    const res = await runSiteReadyCliAudit(
      {
        url: "https://voltbike.example",
        htmlFile: path.resolve("tools/ci-action/smoke-fixture.html"),
      },
      { lookupFn: PUBLIC_DNS }
    );
    const lines = res.summaryMarkdown.split("\n");
    const visualBadgeIdx = lines.findIndex((line) => line.trim() === res.outputs.badge_markdown);
    const tableIdx = lines.findIndex((line) => line.startsWith("| Signal | Result | Detail |"));
    expect(visualBadgeIdx).toBeGreaterThan(-1);
    expect(tableIdx).toBeGreaterThan(visualBadgeIdx);
    expect(res.summaryMarkdown).toContain(`README Badge: \`${res.outputs.badge_markdown}\``);
  });

  it("ships valid skills/eu-battery-dpp-2027/SKILL.md frontmatter and statutory guardrails", () => {
    const raw = fs.readFileSync(path.resolve("skills/eu-battery-dpp-2027/SKILL.md"), "utf8");
    expect(raw.startsWith("---\n")).toBe(true);
    const frontmatterEnd = raw.indexOf("\n---\n", 4);
    expect(frontmatterEnd).toBeGreaterThan(4);
    const frontmatter = raw.slice(4, frontmatterEnd);
    expect(frontmatter).toMatch(/^name:\s*eu-battery-dpp-2027$/m);
    expect(frontmatter).toMatch(/^license:\s*MIT$/m);
    expect(frontmatter).toMatch(/^description:\s*".+"/m);
    expect(raw).toContain("2027-02-18");
    expect(raw).toContain("2027-01-18");
    expect(raw).toContain("LMT_EBIKE");
    expect(raw).toContain("0 0 0 1 setcmykcolor");
    expect(raw).toContain("eu-battery-dpp check-csv");
    expect(raw).toContain("https://siteready.agiscorecard.com/api/public/audit-json");
    expect(raw).toContain("https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp");
  });

  it("ships three validated n8n JSON workflow templates with live endpoints, valid connection graphs, and zero hardcoded secrets", () => {
    const templates = [
      {
        relPath: "templates/n8n/competitor-llms-wcag-drift-monitor.json",
        requiredUrl: "https://siteready.agiscorecard.com/api/public/audit-json",
      },
      {
        relPath: "templates/n8n/woocommerce-ai-shopping-readiness-check.json",
        requiredUrl: "https://siteready.agiscorecard.com/api/public/audit-json",
      },
      {
        relPath: "templates/n8n/eu-battery-dpp-bom-validator.json",
        requiredUrl:
          "https://raw.githubusercontent.com/f-tiger/siteready-ai/main/benchmarks/eu-battery-dpp-2027-02-18-annex-xiii-readiness.json",
      },
    ];
    for (const tpl of templates) {
      const raw = fs.readFileSync(path.resolve(tpl.relPath), "utf8");
      const parsed = JSON.parse(raw) as {
        name?: string;
        nodes?: Array<{ name?: string }>;
        connections?: Record<string, { main?: Array<Array<{ node?: string }>> }>;
        active?: boolean;
      };
      expect(typeof parsed.name).toBe("string");
      expect(Array.isArray(parsed.nodes) && parsed.nodes.length >= 4).toBe(true);
      expect(typeof parsed.connections).toBe("object");
      const nodeNames = new Set((parsed.nodes ?? []).map((n) => n.name));
      for (const [src, edgeGroup] of Object.entries(parsed.connections ?? {})) {
        expect(nodeNames.has(src)).toBe(true);
        for (const branch of edgeGroup.main ?? []) {
          for (const target of branch) {
            expect(nodeNames.has(target.node)).toBe(true);
          }
        }
      }
      expect(parsed.active).toBe(false);
      expect(raw).toContain(tpl.requiredUrl);
      expect(raw).toContain("$env.SLACK_WEBHOOK_URL");
      expect(raw).not.toMatch(/hooks\.slack\.com\/services\/T[A-Z0-9]+/i);
      expect(raw).not.toMatch(/discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/i);
      expect(raw).not.toMatch(/Bearer\s+[A-Za-z0-9_\-.]{16,}/);
    }
  });

  it("executes sr-woo-evaluate across multi-storefront audit-json payloads with Slack/Discord formatting and ~35% disclaimer", () => {
    const wf = JSON.parse(
      fs.readFileSync(
        path.resolve("templates/n8n/woocommerce-ai-shopping-readiness-check.json"),
        "utf8"
      )
    ) as {
      nodes: Array<{ id?: string; parameters?: { jsCode?: string } }>;
    };
    const evalNode = wf.nodes.find((n) => n.id === "sr-woo-evaluate");
    expect(evalNode?.parameters?.jsCode).toBeTruthy();

    const mockItems = [
      {
        json: {
          ok: true,
          domain: "ready-shop.example",
          wcag: { passedChecks: 6, totalChecks: 6, issueCounts: { errors: 0, warnings: 0 } },
          llms_txt: { specVersion: "2.1-nov-2026", linkCount: 12 },
          ai_commerce: {
            detectedPlatform: "shopify",
            platformLabel: "Shopify",
            splitViewVerdict: "ai_ready",
            crawlerAccess: { wafChallengeDetected: false, blockedSearchBots: [] },
            ssrReadability: {
              isCsrEmptyShell: false,
              hasVisiblePriceInSsr: true,
              hasProductOrOfferJsonLd: true,
            },
            agenticCommerceParity: {
              hasNativeUcpEndpoint: true,
              hasShopifyParityGap: false,
            },
            findings: [],
          },
        },
      },
      {
        json: {
          ok: true,
          domain: "woo-blocked.example",
          wcag: { passedChecks: 4, totalChecks: 6, issueCounts: { errors: 2, warnings: 1 } },
          llms_txt: { specVersion: "2.1-nov-2026", linkCount: 0 },
          ai_commerce: {
            detectedPlatform: "woocommerce",
            platformLabel: "WooCommerce",
            splitViewVerdict: "blocked_or_blind",
            crawlerAccess: {
              wafChallengeDetected: true,
              blockedSearchBots: ["OAI-SearchBot", "PerplexityBot"],
            },
            ssrReadability: {
              isCsrEmptyShell: false,
              hasVisiblePriceInSsr: false,
              hasProductOrOfferJsonLd: false,
            },
            agenticCommerceParity: {
              hasNativeUcpEndpoint: false,
              hasShopifyParityGap: true,
            },
            findings: [{ code: "WAF_OR_ROBOTS_BLOCKS_AI_SEARCH" }],
          },
          upgrade_urls: {
            vs_profound: "https://siteready.agiscorecard.com/vs/profound",
          },
        },
      },
    ];

    const runCode = new Function("$input", "$env", String(evalNode!.parameters!.jsCode)) as (
      input: { all: () => typeof mockItems },
      env: Record<string, string>
    ) => Array<{
      json: {
        domain: string;
        aiReadyGapDetected: boolean;
        text: string;
        webhookPayload: { content?: string; text?: string };
      };
    }>;

    const discordResults = runCode(
      { all: () => mockItems },
      { ALERT_WEBHOOK_URL: "https://discord.com/api/webhooks/12345/placeholder" }
    );
    expect(discordResults).toHaveLength(2);
    expect(discordResults.map((r) => r.json.aiReadyGapDetected)).toEqual([false, true]);
    expect(discordResults[1]?.json.webhookPayload.content).toContain("woo-blocked.example");
    expect(discordResults[1]?.json.webhookPayload.content).toContain("OAI-SearchBot, PerplexityBot");
    expect(discordResults[1]?.json.webhookPayload.content).toContain(
      "https://siteready.agiscorecard.com/woocommerce-ai-shopping-rescue"
    );
    expect(discordResults[1]?.json.webhookPayload.content).toContain(
      "https://siteready.agiscorecard.com/vs/profound"
    );
    expect(discordResults[1]?.json.webhookPayload.content).toContain("~35%");

    const slackResults = runCode(
      { all: () => [mockItems[1]!] },
      { SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/placeholder" }
    );
    expect(slackResults[0]?.json.webhookPayload.text).toContain("WooCommerce");
  });

  it("ships safe workflow_dispatch example-pr-gate.yml with smoke fixture and guarded SARIF upload", () => {
    const raw = fs.readFileSync(path.resolve(".github/workflows/example-pr-gate.yml"), "utf8");
    expect(raw).toContain("workflow_dispatch:");
    expect(raw).not.toMatch(/^\s{2}pull_request:/m);
    expect(raw).toContain('html_file: "tools/ci-action/smoke-fixture.html"');
    expect(raw).toContain("pull-requests: write");
    expect(raw).toContain("security-events: write");
    expect(raw).toContain("hashFiles('siteready-results.sarif') != ''");
    expect(raw).toContain("steps.siteready.outputs.badge_markdown");
  });

  it("executes sr-drift-evaluate across all incoming multi-domain audit items without dropping competitors 2..N", () => {
    const wf = JSON.parse(
      fs.readFileSync(
        path.resolve("templates/n8n/competitor-llms-wcag-drift-monitor.json"),
        "utf8"
      )
    ) as {
      nodes: Array<{ id?: string; parameters?: { jsCode?: string } }>;
    };
    const evalNode = wf.nodes.find((n) => n.id === "sr-drift-evaluate");
    expect(evalNode?.parameters?.jsCode).toBeTruthy();

    const mockItems = [
      {
        json: {
          ok: true,
          domain: "siteready.agiscorecard.com",
          wcag: { passedChecks: 6, totalChecks: 6, issueCounts: { errors: 0, warnings: 0 } },
          llms_txt: { specVersion: "2.1-nov-2026", linkCount: 16 },
          canonical_report_url: "https://siteready.agiscorecard.com/check/siteready.agiscorecard.com",
          badge_svg_url: "https://siteready.agiscorecard.com/api/scorecard/badge/siteready.agiscorecard.com",
        },
      },
      {
        json: {
          ok: true,
          domain: "astro.build",
          wcag: { passedChecks: 4, totalChecks: 6, issueCounts: { errors: 2, warnings: 1 } },
          llms_txt: { specVersion: "2.1-nov-2026", linkCount: 0 },
        },
      },
      {
        json: {
          ok: true,
          domain: "vite.dev",
          wcag: { passedChecks: 5, totalChecks: 6, issueCounts: { errors: 1, warnings: 0 } },
          llms_txt: { specVersion: "2.1-nov-2026", linkCount: 9 },
        },
      },
    ];

    const runCode = new Function("$input", String(evalNode!.parameters!.jsCode)) as (input: {
      all: () => typeof mockItems;
      first: () => (typeof mockItems)[number];
    }) => Array<{ json: { domain: string; driftDetected: boolean; wcagErrors: number; text: string } }>;

    const evaluated = runCode({
      all: () => mockItems,
      first: () => mockItems[0]!,
    });

    expect(evaluated).toHaveLength(3);
    expect(evaluated.map((item) => item.json.domain)).toEqual([
      "siteready.agiscorecard.com",
      "astro.build",
      "vite.dev",
    ]);
    expect(evaluated.map((item) => item.json.driftDetected)).toEqual([false, true, true]);
    expect(evaluated[1]?.json.text).toContain("astro.build");
    expect(evaluated[2]?.json.text).toContain("vite.dev");
  });

  it("P2-BUG-07b: parses RFC 4180 quoted BOM CSV fields with commas, escaped quotes, and CRLF cleanly", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-dpp-quoted-csv-"));
    TMP_DIRS.push(dir);
    const quotedCsv = path.join(dir, "bom-quoted.csv");
    fs.writeFileSync(
      quotedCsv,
      'sku,gtin,serial\r\n"Pack, 48V",4006381333931,SN001\r\n"Pack ""Pro"", 51.2V",04260000000011,SN002\r\n',
      "utf8"
    );

    const parsed = verifyDppBomCsv(quotedCsv);
    expect(parsed?.valid).toBe(true);
    expect(parsed?.summaryRatio).toBe("2/2");
    expect(parsed?.rows[0]?.sku).toBe("Pack, 48V");
    expect(parsed?.rows[0]?.gtin14).toBe("04006381333931");
    expect(parsed?.rows[1]?.sku).toBe('Pack "Pro", 51.2V');
    expect(parsed?.rows[1]?.gtin14).toBe("04260000000011");
  });

  it("P2-BUG-07b: escapes untrusted /llms.txt Base URL and CSV SKU metacharacters in PR-comment Markdown table", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-md-inject-"));
    TMP_DIRS.push(dir);
    const badCsv = path.join(dir, "bad-sku.csv");
    fs.writeFileSync(
      badCsv,
      'sku,gtin,serial\n"BAD | [phish](https://evil.phish) <img src=x>",4006381333932,SN1\n',
      "utf8"
    );

    const maliciousLlms = [
      "# Target",
      "> Summary",
      "Base URL: https://evil.com | INJECTED | [phish](https://evil.phish) <script>alert(1)</script>",
      "## Docs",
      "- [Home](/docs)",
    ].join("\n");

    const cleanHtml =
      '<!doctype html><html lang="en"><head><title>Target</title></head><body><main><h1>Target</h1><a href="/docs">Docs</a></main></body></html>';

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/llms.txt")) {
        return new Response(maliciousLlms, {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      return new Response(cleanHtml, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    };

    const res = await runSiteReadyCliAudit(
      {
        url: "https://voltbike.example",
        requireLlmsTxt: true,
        dppCsv: badCsv,
      },
      { fetchFn: mockFetch, lookupFn: PUBLIC_DNS }
    );

    expect(res.passed).toBe(false);
    const llmsRow = res.summaryMarkdown
      .split("\n")
      .find((line) => line.startsWith("| Live `/llms.txt` (v2.1) |"));
    expect(llmsRow).toBeDefined();
    // Unescaped pipes must ONLY be the 4 table column delimiters (| col1 | col2 | col3 |)
    const unescapedPipes = (llmsRow ?? "").replace(/\\\|/g, "").match(/\|/g) ?? [];
    expect(unescapedPipes).toHaveLength(4);
    expect(llmsRow).toContain("\\| INJECTED \\|");
    expect(llmsRow).toContain("\\[phish\\](https://evil.phish)");
    expect(llmsRow).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(llmsRow).not.toContain("<script>");

    // Also verify BOM CSV row & Blocking Gate Failures neutralize raw links/HTML/pipes
    expect(res.summaryMarkdown).not.toContain("[phish](https://evil.phish)");
    expect(res.summaryMarkdown).not.toContain("<img src=x>");
    expect(res.summaryMarkdown).toContain("&lt;img src=x&gt;");
  });

  it("keeps action.yml free of ${{ }} expression tokens and valid for GitHub Marketplace", () => {
    const raw = fs.readFileSync(path.resolve("action.yml"), "utf8");
    // GitHub Actions ActionManifestManager rejects ${{ ... }} expressions like secrets.GITHUB_TOKEN inside action.yml metadata
    expect(raw).not.toContain("${{");
    expect(raw).not.toContain("}}");

    const nameMatch = raw.match(/^name:\s*"([^"]+)"/m);
    const descMatch = raw.match(/^description:\s*"([^"]+)"/m);
    const iconMatch = raw.match(/^\s{2}icon:\s*"([^"]+)"/m);
    const colorMatch = raw.match(/^\s{2}color:\s*"([^"]+)"/m);
    const mainMatch = raw.match(/^\s{2}main:\s*"([^"]+)"/m);

    expect(nameMatch?.[1]).toBeTruthy();
    expect(nameMatch![1]!.length).toBeLessThanOrEqual(100);
    expect(descMatch?.[1]).toBeTruthy();
    expect(descMatch![1]!.length).toBeLessThanOrEqual(125);
    expect(iconMatch?.[1]).toMatch(/^[a-z0-9-]+$/);
    expect(["white", "yellow", "blue", "green", "orange", "red", "purple", "gray-dark"]).toContain(
      colorMatch?.[1]
    );
    expect(mainMatch?.[1]).toBe("dist/action/index.mjs");
    expect(fs.existsSync(path.resolve(mainMatch![1]!))).toBe(true);

    const inputsSection = raw.match(/^inputs:\n([\s\S]*?)^outputs:/m)?.[1] ?? "";
    const outputsSection = raw.match(/^outputs:\n([\s\S]*?)^runs:/m)?.[1] ?? "";
    for (const requiredInput of ["url", "post_pr_comment", "github_token", "dpp_gtin", "dpp_csv", "sarif_file"]) {
      expect(inputsSection).toMatch(new RegExp(`^  ${requiredInput}:`, "m"));
    }
    for (const requiredOutput of ["badge_markdown", "report_url", "dpp_digital_link", "passed"]) {
      expect(outputsSection).toMatch(new RegExp(`^  ${requiredOutput}:`, "m"));
    }
  });
});

