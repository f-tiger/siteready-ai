#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WCAG_AUTOMATED_DISCLAIMER,
  runSiteAudit,
  validateOutboundUrl,
} from "../packages/core-audit/dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const SITE_ORIGIN = (
  process.env.APP_URL?.trim() || "https://siteready.agiscorecard.com"
).replace(/\/+$/, "");

const INDEXNOW_KEY = "e8a4f92c1b7d4e6a9c3f0b2d5e7a8c1f";

const TARGETS = [
  "https://siteready.agiscorecard.com",
  "https://example.com",
  "https://www.iana.org",
  "https://www.w3.org",
  "https://developer.mozilla.org",
  "https://nodejs.org",
  "https://www.python.org",
  "https://astro.build",
  "https://vite.dev",
  "https://react.dev",
  "https://svelte.dev",
  "https://hono.dev",
];

/**
 * Checks whether a target origin already serves /llms.txt, passing strictly
 * through url-guard.ts with a 6s timeout and 1.5MB cap.
 */
async function probeNativeLlmsTxt(origin) {
  try {
    const candidate = await validateOutboundUrl(`${origin.replace(/\/+$/, "")}/llms.txt`);
    const res = await fetch(candidate.toString(), {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(6_000),
      headers: {
        "User-Agent": "SiteReadyAI-BenchmarkBot/1.0 (+https://siteready.agiscorecard.com)",
        Accept: "text/plain, text/markdown;q=0.9, */*;q=0.1",
      },
    });
    if (!res.ok) return { present: false, hasDeprecatedOptional: false };
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) {
      return { present: false, hasDeprecatedOptional: false };
    }
    const text = (await res.text()).slice(0, 65_536);
    const looksLikeLlms = text.trimStart().startsWith("# ");
    const hasDeprecatedOptional = /^##\s+Optional\b/im.test(text);
    return { present: looksLikeLlms, hasDeprecatedOptional };
  } catch {
    return { present: false, hasDeprecatedOptional: false };
  }
}

async function pingIndexNow(urls) {
  const host = new URL(SITE_ORIGIN).hostname;
  const body = {
    host,
    key: INDEXNOW_KEY,
    keyLocation: `${SITE_ORIGIN}/${INDEXNOW_KEY}.txt`,
    urlList: urls,
  };

  try {
    const res = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6_000),
    });
    console.log(`[IndexNow] Submitted ${urls.length} URLs -> HTTP ${res.status}`);
    return res.status;
  } catch (err) {
    console.warn(`[IndexNow] Submission warning: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function buildGrowthDigest(snapshot) {
  const { summary, entries, generatedAt } = snapshot;
  const pctFullWcag = summary.totalAudited
    ? Math.round((summary.perfectWcagCount / summary.totalAudited) * 100)
    : 0;
  const pctMissingLlms = summary.totalAudited
    ? Math.round(
        ((summary.totalAudited - summary.nativeLlmsTxtCount) / summary.totalAudited) * 100
      )
    : 0;

  const tableRows = entries
    .map(
      (e) =>
        `| \`${e.domain}\` | ${e.passedChecks}/${e.totalChecks} | ${e.errors} | ${e.warnings} | ${e.verifiedLinks} | ${e.hasNativeLlmsTxt ? (e.hasDeprecatedOptional ? "Yes (legacy `## Optional`)" : "Yes") : "No"} | [Live Scorecard](${SITE_ORIGIN}/check/${e.domain}) |`
    )
    .join("\n");

  return `# SiteReady AI — Autonomous Growth & Live Web Benchmark Digest

- **Generated At**: ${generatedAt}
- **Live Product**: ${SITE_ORIGIN}
- **Public Benchmark Index**: ${SITE_ORIGIN}/benchmarks
- **RSS Syndication Feed**: ${SITE_ORIGIN}/feed.xml

> ${WCAG_AUTOMATED_DISCLAIMER}

## 1. Ground-Truth Benchmark Telemetry (${summary.totalAudited} Public Sites Scanned)

- **Sites passing all 6 automated WCAG 2.2 AA DOM checks**: **${summary.perfectWcagCount}/${summary.totalAudited}** (${pctFullWcag}%)
- **Sites missing a native \`/llms.txt\` file**: **${summary.totalAudited - summary.nativeLlmsTxtCount}/${summary.totalAudited}** (${pctMissingLlms}%)
- **Total automated DOM errors detected**: **${summary.totalErrors}** errors & **${summary.totalWarnings}** warnings

| Domain | WCAG Automated Passed | Errors | Warnings | Verified Links | Native \`/llms.txt\` | Public Scorecard |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
${tableRows}

---

## 2. Ready-to-Publish Data Posts (Auto-Generated from Ground-Truth Telemetry)

### X (Twitter) / Bluesky Data Thread
\`\`\`text
We ran deterministic, stateless DOM & AI-readiness audits across ${summary.totalAudited} major web & developer sites today:

• ${pctMissingLlms}% still don't serve a native /llms.txt (or still use deprecated "## Optional" sections)
• Only ${pctFullWcag}% passed all 6 automated WCAG 2.2 AA DOM checks (${summary.totalErrors} errors, ${summary.totalWarnings} warnings)

Test any public URL free (zero DB, SSRF-guarded):
${SITE_ORIGIN}

Live benchmark leaderboard:
${SITE_ORIGIN}/benchmarks
\`\`\`

### Hacker News (\`Show HN\`) Submission
\`\`\`text
Title: Show HN: SiteReady AI – Stateless llms.txt (v2.1) & WCAG 2.2 DOM Auditor on Cloudflare Workers

Body:
Hi HN, we built SiteReady AI (${SITE_ORIGIN}), a 100% stateless TypeScript web utility and MCP server running on Cloudflare Workers with zero databases.

What it does:
1. Fetches any public HTTP(S) page through a strict SSRF guard (blocks RFC1918/loopback/metadata IPs, 6s timeout, 1.5MB cap).
2. Generates a sanitized Nov 2026 llmstxt.org v2.1 llms.txt file (strictly relative same-origin links under descriptive ## headings, escaping Markdown injection vectors, never emitting deprecated ## Optional).
3. Runs 6 deterministic WCAG 2.2 AA DOM checks (html-lang, img-alt, heading-hierarchy, form-labels, landmark-roles, link-text) — explicitly stating ~35% automated rule coverage rather than fabricating fake "100% ADA compliant" scores.
4. Ships an open-source MCP server (@siteready/mcp-server) so Cursor / Claude Code can audit pages directly.

Live benchmarks across ${summary.totalAudited} reference sites: ${SITE_ORIGIN}/benchmarks
Source repo: https://github.com/f-tiger/siteready-ai
\`\`\`

### Reddit (\`r/webdev\` / \`r/SideProject\` / \`r/SEO\`) Post
\`\`\`text
Title: Audited ${summary.totalAudited} popular developer & web sites for Nov 2026 llms.txt v2.1 + automated WCAG 2.2 AA DOM rules — ${pctMissingLlms}% lack native llms.txt [Open-Source Core + Free Tool]

We built a zero-database, stateless scanner on Cloudflare Workers that checks any public URL for:
- Sanitized Nov 2026 llmstxt.org v2.1 llms.txt generation
- 6 deterministic WCAG 2.2 AA DOM checks (~35% automated coverage; transparent, no fake compliance claims)
- Embeddable live README SVG badges (${SITE_ORIGIN}/api/badge?url=https://example.com)

Try the free preview or browse the live scorecards: ${SITE_ORIGIN}/benchmarks
\`\`\`
`;
}

async function main() {
  const shouldPingIndexNow = process.argv.includes("--ping-indexnow");
  const entries = [];

  for (const target of TARGETS) {
    try {
      const report = await runSiteAudit(target);
      const domain = new URL(report.url).hostname.toLowerCase();
      const nativeLlms = await probeNativeLlmsTxt(report.origin);

      entries.push({
        domain,
        url: report.url,
        origin: report.origin,
        title: report.llmsTxt.title,
        passedChecks: report.wcag.passedChecks,
        totalChecks: report.wcag.totalChecks,
        errors: report.wcag.issueCounts.errors,
        warnings: report.wcag.issueCounts.warnings,
        verifiedLinks: report.llmsTxt.linkCount,
        sectionsCount: report.llmsTxt.sections.length,
        hasNativeLlmsTxt: nativeLlms.present,
        hasDeprecatedOptional: nativeLlms.hasDeprecatedOptional,
        auditedAt: report.auditedAt,
      });
      console.log(
        `[Audit OK] ${domain}: WCAG ${report.wcag.passedChecks}/${report.wcag.totalChecks} (${report.wcag.issueCounts.errors}E/${report.wcag.issueCounts.warnings}W), links=${report.llmsTxt.linkCount}, nativeLlms=${nativeLlms.present}`
      );
    } catch (err) {
      console.warn(
        `[Audit Skip] ${target}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const summary = {
    totalAudited: entries.length,
    perfectWcagCount: entries.filter((e) => e.passedChecks === e.totalChecks && e.errors === 0)
      .length,
    nativeLlmsTxtCount: entries.filter((e) => e.hasNativeLlmsTxt).length,
    totalErrors: entries.reduce((acc, e) => acc + e.errors, 0),
    totalWarnings: entries.reduce((acc, e) => acc + e.warnings, 0),
  };

  const snapshot = {
    generatedAt: new Date().toISOString(),
    siteOrigin: SITE_ORIGIN,
    disclaimer: WCAG_AUTOMATED_DISCLAIMER,
    summary,
    entries,
  };

  const snapshotPath = path.join(ROOT_DIR, "apps/web/src/data/benchmark-snapshot.json");
  await fs.mkdir(path.dirname(snapshotPath), { recursive: true });
  await fs.writeFile(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

  const digestPath = path.join(ROOT_DIR, "reports/latest-growth-digest.md");
  await fs.mkdir(path.dirname(digestPath), { recursive: true });
  const digestMarkdown = buildGrowthDigest(snapshot);
  await fs.writeFile(digestPath, digestMarkdown, "utf8");

  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `${digestMarkdown}\n`, "utf8");
  }

  if (shouldPingIndexNow) {
    const urlsToSubmit = [
      `${SITE_ORIGIN}/`,
      `${SITE_ORIGIN}/llms-txt-generator`,
      `${SITE_ORIGIN}/wcag-checker`,
      `${SITE_ORIGIN}/mcp`,
      `${SITE_ORIGIN}/benchmarks`,
      `${SITE_ORIGIN}/llms.txt`,
      `${SITE_ORIGIN}/feed.xml`,
      ...entries.map((e) => `${SITE_ORIGIN}/check/${encodeURIComponent(e.domain)}`),
    ];
    await pingIndexNow(urlsToSubmit);
  }

  console.log(
    `[Done] Wrote ${entries.length} ground-truth benchmark entries to apps/web/src/data/benchmark-snapshot.json`
  );
}

main().catch((err) => {
  console.error("Autonomous growth runner failed:", err);
  process.exit(1);
});
