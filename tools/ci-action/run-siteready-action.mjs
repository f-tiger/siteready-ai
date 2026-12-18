#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_TIMEOUT_MS = 6_000;
const MAX_LLMS_TXT_BYTES = 524_288; // 512 KiB
const SITEREADY_ORIGIN = "https://siteready.agiscorecard.com";
const GS1_AI_SET_82_RE = /^[!"%&'()*+,\-./0-9:;<=>?_A-Za-z]{1,20}$/;

async function loadCoreAudit() {
  if (process.env.VITEST) {
    return await import("@siteready/core-audit");
  }
  const distPath = fileURLToPath(
    new URL("../../packages/core-audit/dist/index.js", import.meta.url)
  );
  if (fs.existsSync(distPath)) {
    return await import(pathToFileURL(distPath).href);
  }
  return await import("@siteready/core-audit");
}

function parseBoolFlag(value, defaultValue = false) {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "y", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "n", "off"].includes(normalized)) return false;
  return defaultValue;
}

function parseOptionalInt(value) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return null;
  }
  const n = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Expected non-negative integer, received "${value}".`);
  }
  return n;
}

export function parseCliArgs(argv = process.argv.slice(2), env = process.env) {
  const opts = {
    url: env.INPUT_URL ?? "",
    htmlFile: env.INPUT_HTML_FILE ?? "",
    dppGtin: env.INPUT_DPP_GTIN ?? "",
    dppSerial: env.INPUT_DPP_SERIAL ?? "",
    dppBatch: env.INPUT_DPP_BATCH ?? "",
    requireLlmsTxt: parseBoolFlag(env.INPUT_REQUIRE_LLMS_TXT, false),
    failOnWcagErrors: parseBoolFlag(env.INPUT_FAIL_ON_WCAG_ERRORS, false),
    maxWcagErrors: parseOptionalInt(env.INPUT_MAX_WCAG_ERRORS),
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--url":
        opts.url = next ?? "";
        i += 1;
        break;
      case "--html-file":
        opts.htmlFile = next ?? "";
        i += 1;
        break;
      case "--dpp-gtin":
        opts.dppGtin = next ?? "";
        i += 1;
        break;
      case "--dpp-serial":
        opts.dppSerial = next ?? "";
        i += 1;
        break;
      case "--dpp-batch":
        opts.dppBatch = next ?? "";
        i += 1;
        break;
      case "--require-llms-txt":
        opts.requireLlmsTxt =
          next && !next.startsWith("--") ? parseBoolFlag(next, true) : true;
        if (next && !next.startsWith("--")) i += 1;
        break;
      case "--fail-on-wcag-errors":
        opts.failOnWcagErrors =
          next && !next.startsWith("--") ? parseBoolFlag(next, true) : true;
        if (next && !next.startsWith("--")) i += 1;
        break;
      case "--max-wcag-errors":
        opts.maxWcagErrors = parseOptionalInt(next);
        i += 1;
        break;
      case "--json":
        opts.json = true;
        break;
      default:
        if (!arg.startsWith("-") && !opts.url) {
          opts.url = arg;
        }
        break;
    }
  }

  return opts;
}

export function validateGtin14Mod10(rawInput) {
  const digits = String(rawInput ?? "").trim();
  if (!digits) {
    return { valid: false, gtin14: "", error: "GTIN is required." };
  }
  if (!/^\d+$/.test(digits)) {
    return {
      valid: false,
      gtin14: "",
      error: "GTIN must contain ASCII digits only (0-9).",
    };
  }
  if (![8, 12, 13, 14].includes(digits.length)) {
    return {
      valid: false,
      gtin14: "",
      error: `GTIN length must be 8, 12, 13, or 14 digits (got ${digits.length}).`,
    };
  }

  const payload = digits.slice(0, -1);
  const actualCheckDigit = Number.parseInt(digits.slice(-1), 10);
  let weightedSum = 0;
  for (let i = 0; i < payload.length; i += 1) {
    const posFromRight = payload.length - 1 - i;
    const digit = Number.parseInt(payload[i], 10);
    weightedSum += digit * (posFromRight % 2 === 0 ? 3 : 1);
  }
  const expectedCheckDigit = (10 - (weightedSum % 10)) % 10;
  if (actualCheckDigit !== expectedCheckDigit) {
    return {
      valid: false,
      gtin14: "",
      error: `GTIN Modulo-10 check digit mismatch: expected ${expectedCheckDigit}, got ${actualCheckDigit}.`,
    };
  }

  return {
    valid: true,
    gtin14: digits.padStart(14, "0"),
  };
}

export function verifyDppGs1({ dppGtin, dppSerial, dppBatch }) {
  const gtinRaw = String(dppGtin ?? "").trim();
  if (!gtinRaw) {
    return null;
  }

  const gtinCheck = validateGtin14Mod10(gtinRaw);
  if (!gtinCheck.valid) {
    return {
      valid: false,
      gtin14: "",
      digitalLinkPath: "",
      digitalLinkUrl: "",
      issues: [gtinCheck.error],
    };
  }

  const issues = [];
  const serial = String(dppSerial ?? "").trim();
  const batch = String(dppBatch ?? "").trim();

  if (serial && !GS1_AI_SET_82_RE.test(serial)) {
    issues.push(
      `dpp_serial violates GS1 AI (21) Character Set 82 or 20-char length cap.`
    );
  }
  if (batch && !GS1_AI_SET_82_RE.test(batch)) {
    issues.push(
      `dpp_batch violates GS1 AI (10) Character Set 82 or 20-char length cap.`
    );
  }

  let digitalLinkPath = `/01/${gtinCheck.gtin14}`;
  if (serial && issues.length === 0) {
    digitalLinkPath += `/21/${encodeURIComponent(serial)}`;
  } else if (batch && issues.length === 0) {
    digitalLinkPath += `/10/${encodeURIComponent(batch)}`;
  }

  return {
    valid: issues.length === 0,
    gtin14: gtinCheck.gtin14,
    digitalLinkPath: issues.length === 0 ? digitalLinkPath : "",
    digitalLinkUrl:
      issues.length === 0 ? `${SITEREADY_ORIGIN}${digitalLinkPath}` : "",
    issues,
  };
}

export function verifyLlmsTxtV21(content, expectedOrigin) {
  const text = String(content ?? "").replace(/\r\n/g, "\n").trim();
  const issues = [];
  if (!text) {
    return { valid: false, status: "invalid_v2_1", issues: ["Empty /llms.txt body."], linkCount: 0 };
  }

  const lines = text.split("\n").map((l) => l.trimEnd());
  if (!lines.some((line) => /^#\s+\S+/.test(line))) {
    issues.push("Missing H1 title line (`# Title`).");
  }
  if (!lines.some((line) => /^>\s+\S+/.test(line))) {
    issues.push("Missing summary blockquote (`> Summary`).");
  }
  const baseLine = lines.find((line) => /^Base URL:\s*\S+/i.test(line));
  if (!baseLine) {
    issues.push("Missing `Base URL:` directive required by Nov 2026 llmstxt.org v2.1.");
  } else if (expectedOrigin) {
    const declared = baseLine.replace(/^Base URL:\s*/i, "").trim().replace(/\/+$/, "");
    if (declared !== expectedOrigin.replace(/\/+$/, "")) {
      issues.push(
        `Declared Base URL (${declared}) differs from audited origin (${expectedOrigin}).`
      );
    }
  }
  if (lines.some((line) => /^##\s+Optional\b/i.test(line))) {
    issues.push("Contains deprecated `## Optional` heading disallowed by Nov 2026 v2.1.");
  }

  const linkMatches = [...text.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)];
  for (const m of linkMatches) {
    const target = m[1] ?? "";
    if (/^https?:\/\//i.test(target) && expectedOrigin) {
      try {
        const u = new URL(target);
        if (u.origin !== expectedOrigin) {
          issues.push(`Link targets off-origin URL instead of relative path: ${target}`);
          break;
        }
      } catch {
        // Ignore unparseable links
      }
    }
  }

  return {
    valid: issues.length === 0,
    status: issues.length === 0 ? "valid_v2_1" : "invalid_v2_1",
    issues,
    linkCount: linkMatches.length,
  };
}

async function fetchLiveLlmsTxt(origin, { validateOutboundUrl, fetchFn = globalThis.fetch, lookupFn }) {
  const llmsUrl = `${origin.replace(/\/+$/, "")}/llms.txt`;
  try {
    await validateOutboundUrl(llmsUrl, lookupFn ? { lookupFn } : {});
    const res = await fetchFn(llmsUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept: "text/plain,text/markdown;q=0.9,*/*;q=0.1",
        "User-Agent": "SiteReadyAI-GitHubAction/1.0 (+https://siteready.agiscorecard.com/ai-agent-readiness-checker)",
      },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      return {
        status: "missing",
        httpStatus: res.status,
        valid: false,
        issues: [`GET /llms.txt returned HTTP ${res.status}.`],
        linkCount: 0,
      };
    }
    const raw = await res.text();
    const byteLen = Buffer.byteLength(raw, "utf8");
    if (byteLen > MAX_LLMS_TXT_BYTES) {
      return {
        status: "invalid_v2_1",
        httpStatus: res.status,
        valid: false,
        issues: [`/llms.txt exceeds ${MAX_LLMS_TXT_BYTES} bytes (${byteLen}).`],
        linkCount: 0,
      };
    }
    const parsed = verifyLlmsTxtV21(raw, origin);
    return {
      ...parsed,
      httpStatus: res.status,
    };
  } catch (err) {
    return {
      status: "missing",
      httpStatus: 0,
      valid: false,
      issues: [err instanceof Error ? err.message : "Failed to fetch /llms.txt"],
      linkCount: 0,
    };
  }
}

export function buildDeepLinks(auditedUrl, dppResult) {
  const encodedUrl = encodeURIComponent(auditedUrl);
  const utm = "utm_source=github_action&utm_medium=ci_summary";
  return {
    readinessUrl: `${SITEREADY_ORIGIN}/ai-agent-readiness-checker?url=${encodedUrl}&${utm}`,
    bfsgUrl: `${SITEREADY_ORIGIN}/bfsg-accessibility-checker?url=${encodedUrl}&${utm}`,
    gs1Url:
      dppResult && dppResult.gtin14
        ? `${SITEREADY_ORIGIN}/eu-battery/tools/gs1-battery-qr-checker?gtin=${encodeURIComponent(dppResult.gtin14)}&${utm}`
        : `${SITEREADY_ORIGIN}/eu-battery/tools/gs1-battery-qr-checker?${utm}`,
    pricingUrl: `${SITEREADY_ORIGIN}/pricing?${utm}`,
    mcpUrl: `${SITEREADY_ORIGIN}/mcp?${utm}`,
  };
}

export function buildStepSummary(result) {
  const { report, llmsLive, dpp, links, passed, failureReasons } = result;
  const statusEmoji = passed ? "PASS" : "FAIL";
  const lines = [
    `## SiteReady AI — AI-Agent Readiness, WCAG 2.2 AA & EU Compliance (${statusEmoji})`,
    "",
    `| Signal | Result | Detail |`,
    `|---|---|---|`,
    `| Audited Target | \`${report.url}\` | ${report.htmlByteLength.toLocaleString("en-US")} bytes fetched cleanly |`,
    `| Live \`/llms.txt\` (v2.1) | \`${llmsLive.status}\` | ${llmsLive.issues.length ? llmsLive.issues[0] : `${llmsLive.linkCount} relative links verified`} |`,
    `| Generated \`llms.txt\` Preview | ${report.llmsTxt.linkCount} links | Spec \`${report.llmsTxt.specVersion}\` across ${report.llmsTxt.sections.length} sections |`,
    `| WCAG 2.2 AA DOM Rules | ${report.wcag.passedChecks}/${report.wcag.totalChecks} passed | ${report.wcag.issueCounts.errors} errors, ${report.wcag.issueCounts.warnings} warnings |`,
  ];

  if (dpp) {
    lines.push(
      `| EU Battery DPP GS1 (01) | ${dpp.valid ? "Valid" : "Invalid"} | ${
        dpp.valid
          ? `\`${dpp.digitalLinkPath}\` (GTIN-14 \`${dpp.gtin14}\`)`
          : dpp.issues.join("; ")
      } |`
    );
  }

  if (failureReasons.length > 0) {
    lines.push("", "### Blocking Gate Failures", ...failureReasons.map((r) => `- ${r}`));
  }

  if (report.wcag.issues.length > 0) {
    lines.push("", "### Top Deterministic DOM Issues");
    for (const issue of report.wcag.issues.slice(0, 8)) {
      lines.push(
        `- **${issue.severity.toUpperCase()}** \`${issue.ruleId}\` (${issue.wcagCriterion}): ${issue.message}`
      );
    }
  }

  lines.push(
    "",
    "### Next Fixes & Deep-Link Reports",
    `- [Open interactive AI-Agent Readiness & \`llms.txt\` Fix-Pack report](${links.readinessUrl})`,
    `- [Run German BFSG § 14 / WCAG 2.2 Fix-Pack diagnostic](${links.bfsgUrl})`,
    `- [Verify EU Battery DPP GS1 Digital Link QR & CMYK K100 print pack](${links.gs1Url})`,
    `- [Zero-install Remote MCP for Cursor / Claude Code](${links.mcpUrl}) · [Fix-Pack & Pro plans](${links.pricingUrl})`,
    "",
    `> ${report.wcag.disclaimer}`
  );

  return lines.join("\n") + "\n";
}

export async function runSiteReadyCliAudit(rawOpts, deps = {}) {
  const core = deps.coreAudit ?? (await loadCoreAudit());
  const { runSiteAudit, validateOutboundUrl, WCAG_AUTOMATED_DISCLAIMER } = core;

  const opts = {
    url: "",
    htmlFile: "",
    dppGtin: "",
    dppSerial: "",
    dppBatch: "",
    requireLlmsTxt: false,
    failOnWcagErrors: false,
    maxWcagErrors: null,
    ...rawOpts,
  };

  let report;
  let llmsLive;

  if (opts.htmlFile) {
    const resolvedFile = path.resolve(opts.htmlFile);
    const html = fs.readFileSync(resolvedFile, "utf8");
    const targetUrl = String(opts.url ?? "").trim();
    if (!targetUrl) {
      throw new Error("`url` (logical canonical origin URL) is required alongside `html_file`.");
    }
    const parsedTarget = new URL(targetUrl);
    if (parsedTarget.protocol !== "https:" && parsedTarget.protocol !== "http:") {
      throw new Error(`Invalid protocol for fixture base url: ${parsedTarget.protocol}`);
    }
    const fixtureFetch = async () =>
      new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    const publicDnsStub = async () => [{ address: "93.184.216.34", family: 4 }];
    report = await runSiteAudit(targetUrl, undefined, {
      fetchFn: deps.fetchFn ?? fixtureFetch,
      lookupFn: deps.lookupFn ?? publicDnsStub,
    });
    llmsLive = {
      status: "skipped_fixture",
      httpStatus: 0,
      valid: true,
      issues: ["Skipped live /llms.txt fetch in local HTML fixture mode."],
      linkCount: report.llmsTxt.linkCount,
    };
  } else {
    const targetUrl = String(opts.url ?? "").trim();
    if (!targetUrl) {
      throw new Error("Missing required input: pass `url` (or `html_file` + `url`).");
    }
    report = await runSiteAudit(targetUrl, undefined, {
      fetchFn: deps.fetchFn,
      lookupFn: deps.lookupFn,
    });
    llmsLive = await fetchLiveLlmsTxt(report.origin, {
      validateOutboundUrl,
      fetchFn: deps.fetchFn ?? globalThis.fetch,
      lookupFn: deps.lookupFn,
    });
  }

  if (!report.wcag.disclaimer) {
    report.wcag.disclaimer = WCAG_AUTOMATED_DISCLAIMER;
  }

  const dpp = verifyDppGs1({
    dppGtin: opts.dppGtin,
    dppSerial: opts.dppSerial,
    dppBatch: opts.dppBatch,
  });

  const failureReasons = [];
  if (opts.requireLlmsTxt && !llmsLive.valid) {
    failureReasons.push(
      `require_llms_txt=true failed (${llmsLive.status}): ${llmsLive.issues.join("; ")}`
    );
  }
  if (opts.failOnWcagErrors && report.wcag.issueCounts.errors > 0) {
    failureReasons.push(
      `fail_on_wcag_errors=true failed: ${report.wcag.issueCounts.errors} WCAG DOM errors detected.`
    );
  }
  if (
    opts.maxWcagErrors !== null &&
    report.wcag.issueCounts.errors > opts.maxWcagErrors
  ) {
    failureReasons.push(
      `max_wcag_errors=${opts.maxWcagErrors} exceeded (${report.wcag.issueCounts.errors} errors).`
    );
  }
  if (dpp && !dpp.valid) {
    failureReasons.push(`EU Battery DPP GS1 check failed: ${dpp.issues.join("; ")}`);
  }

  const passed = failureReasons.length === 0;
  const links = buildDeepLinks(report.url, dpp);
  const outputs = {
    audited_url: report.url,
    wcag_passed_checks: String(report.wcag.passedChecks),
    wcag_total_checks: String(report.wcag.totalChecks),
    wcag_errors: String(report.wcag.issueCounts.errors),
    wcag_warnings: String(report.wcag.issueCounts.warnings),
    llms_txt_live_status: llmsLive.status,
    llms_txt_generated_links: String(report.llmsTxt.linkCount),
    dpp_digital_link: dpp?.digitalLinkPath ?? "",
    report_url: links.readinessUrl,
    bfsg_report_url: links.bfsgUrl,
    passed: passed ? "true" : "false",
  };

  const result = {
    passed,
    failureReasons,
    report,
    llmsLive,
    dpp,
    links,
    outputs,
    summaryMarkdown: "",
  };
  result.summaryMarkdown = buildStepSummary(result);
  return result;
}

function writeGithubActionFiles(result, env = process.env) {
  if (env.GITHUB_OUTPUT) {
    const outputLines = Object.entries(result.outputs).map(([k, v]) => {
      const safe = String(v).replace(/[\r\n]/g, " ");
      return `${k}=${safe}`;
    });
    fs.appendFileSync(env.GITHUB_OUTPUT, `${outputLines.join("\n")}\n`, "utf8");
  }
  if (env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, result.summaryMarkdown, "utf8");
  }
}

async function main() {
  const opts = parseCliArgs();
  const result = await runSiteReadyCliAudit(opts);
  writeGithubActionFiles(result);

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          passed: result.passed,
          failureReasons: result.failureReasons,
          outputs: result.outputs,
          wcag: result.report.wcag,
          llmsLive: result.llmsLive,
          dpp: result.dpp,
          links: result.links,
        },
        null,
        2
      )
    );
  } else {
    console.log(result.summaryMarkdown);
  }

  if (!result.passed) {
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err) => {
    console.error(`[siteready-audit] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
