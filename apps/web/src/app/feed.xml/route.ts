import benchmarkSnapshot from "@/data/benchmark-snapshot.json";
import { getSiteOrigin } from "@/lib/site-config";

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export async function GET() {
  const origin = getSiteOrigin();
  const { summary, generatedAt, entries, disclaimer } = benchmarkSnapshot;
  const pubDate = new Date(generatedAt).toUTCString();

  const items = [
    {
      title: `Web AI-Readiness & Automated WCAG 2.2 AA Benchmark (${summary.totalAudited} Sites Audited)`,
      link: `${origin}/benchmarks`,
      guid: `${origin}/benchmarks#${generatedAt.slice(0, 10)}`,
      pubDate,
      description: `Ground-truth stateless scan across ${summary.totalAudited} reference sites: ${summary.perfectWcagCount}/${summary.totalAudited} passed all 6 automated WCAG 2.2 AA DOM checks, and ${summary.nativeLlmsTxtCount}/${summary.totalAudited} served a native /llms.txt file. ${disclaimer}`,
    },
    {
      title: "How to Generate a Nov 2026 llmstxt.org v2.1 Compliant llms.txt File",
      link: `${origin}/llms-txt-generator`,
      guid: `${origin}/llms-txt-generator`,
      pubDate,
      description:
        "Learn why the Nov 2026 llmstxt.org v2.1 specification deprecates ## Optional, enforces sanitized relative same-origin links under descriptive ## headings, and how to generate one in seconds.",
    },
    {
      title: "Automated WCAG 2.2 AA DOM Checks: What Machine Testing Catches (~35%) vs Manual QA",
      link: `${origin}/wcag-checker`,
      guid: `${origin}/wcag-checker`,
      pubDate,
      description: `Run 6 deterministic DOM accessibility checks (html-lang, img-alt, heading-hierarchy, form-labels, landmark-roles, link-text) with transparent coverage boundaries. ${disclaimer}`,
    },
    ...entries.slice(0, 6).map((entry) => ({
      title: `${entry.domain} Audit Scorecard: WCAG ${entry.passedChecks}/${entry.totalChecks} · ${entry.verifiedLinks} Verified Links`,
      link: `${origin}/check/${encodeURIComponent(entry.domain)}`,
      guid: `${origin}/check/${encodeURIComponent(entry.domain)}`,
      pubDate: new Date(entry.auditedAt).toUTCString(),
      description: `Live stateless audit for ${entry.domain}: ${entry.passedChecks}/${entry.totalChecks} automated WCAG 2.2 AA DOM checks passed (${entry.errors} errors, ${entry.warnings} warnings) and ${entry.verifiedLinks} verified same-origin links extracted for llms.txt v2.1.`,
    })),
  ];

  const rssItemsXml = items
    .map(
      (item) => `    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>
      <pubDate>${escapeXml(item.pubDate)}</pubDate>
      <description>${escapeXml(item.description)}</description>
    </item>`
    )
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>SiteReady AI — AI-Readiness &amp; Accessibility Benchmarks</title>
    <link>${escapeXml(origin)}</link>
    <description>Automated ground-truth llms.txt (Nov 2026 v2.1) and WCAG 2.2 AA DOM audit benchmarks from SiteReady AI.</description>
    <language>en-us</language>
    <lastBuildDate>${escapeXml(pubDate)}</lastBuildDate>
    <atom:link href="${escapeXml(`${origin}/feed.xml`)}" rel="self" type="application/rss+xml"/>
${rssItemsXml}
  </channel>
</rss>`;

  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=1800, s-maxage=3600",
    },
  });
}
