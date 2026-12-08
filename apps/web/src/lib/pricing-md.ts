import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { PRICING_PLANS } from "./pricing";
import { getSiteOrigin, SUPPORT_EMAIL } from "./site-config";

/**
 * Generates a machine-readable Markdown pricing & capability specification
 * at /pricing.md for AI procurement agents, IDE assistants, and founders.
 */
export function buildPricingMarkdown(origin = getSiteOrigin()): string {
  const lines: string[] = [
    "# SiteReady AI — Pricing & One-Time Fix-Pack Plans",
    "",
    "> Stateless Nov 2026 `llms.txt` v2.1 generator and automated WCAG 2.2 AA DOM checker (~35% machine-testable rule coverage). One-time payment via Creem (Merchant of Record, tax invoice included). No recurring subscription.",
    "",
    `- Canonical Web Scanner: ${origin}/`,
    `- Human Pricing Page: ${origin}/pricing`,
    `- Prefilled Domain Audit Pattern: \`${origin}/?url=https%3A%2F%2Fyour-domain.com\``,
    `- Remote Streamable-HTTP MCP Endpoint: \`${origin}/api/mcp\` (\`io.github.f-tiger/siteready-ai\`)`,
    `- Support & Refund Contact: \`${SUPPORT_EMAIL}\` (7-day refund policy)`,
    "",
    "## Free Tier ($0 — No Account Required)",
    "",
    "- Instant SSRF-guarded DOM scan of any public HTTP/HTTPS URL",
    "- Automated WCAG 2.2 AA pass/fail summary across 6 machine-testable DOM checks + top 3 sample findings",
    "- 12-line Nov 2026 `llmstxt.org` v2.1 `llms.txt` preview",
    "- Free remote MCP tools (`audit_site_readiness`, `preview_llms_txt`, `get_fix_pack_options`) for Cursor, Claude Code, and Windsurf",
    "",
    "## Paid One-Time Plans (Creem Merchant of Record)",
    "",
    "| Tier ID | Plan Name | One-Time Price (USD) | Domains Covered | Unlock Mode | Re-Scan Window |",
    "| --- | --- | --- | --- | --- | --- |",
    "| `starter` | Starter Snapshot | $9.90 | 1 submitted URL | Signed checkout receipt | 48-hour fix & verify window |",
    "| `pro` | Indie Pro License | $29.00 | Up to 5 domains ($5.80/domain) | Creem license key | Unlimited post-deploy re-scans (never expires) |",
    "| `agency` | Agency License | $99.00 | Up to 25 domains ($3.96/domain) | Creem license key | Unlimited post-deploy re-scans (never expires) |",
  ];

  for (const plan of PRICING_PLANS) {
    lines.push("", `### ${plan.name} — ${plan.priceLabel} USD (one-time, tier: \`${plan.tier}\`)`, "");
    lines.push(`- **Tagline**: ${plan.tagline}`);
    lines.push(`- **Domains**: ${plan.domains}`);
    lines.push(
      `- **Start Checkout**: Open \`${origin}/?url=https%3A%2F%2Fyour-domain.com\` (for 1-site Starter Snapshot) or \`${origin}/pricing\` (for Indie Pro / Agency license keys)`
    );
    for (const feat of plan.features) {
      lines.push(`- ${feat}`);
    }
  }

  lines.push(
    "",
    "## Scope & Automated Coverage Disclosure",
    "",
    `- ${WCAG_AUTOMATED_DISCLAIMER}`,
    "- Zero-database architecture: scanned HTML and generated `llms.txt` deliverables are processed in memory and never stored server-side.",
    ""
  );

  return lines.join("\n");
}
