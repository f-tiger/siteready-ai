import { sanitizeMarkdownText } from "@siteready/core-audit";
import { getSiteOrigin } from "./site-config";

/**
 * Builds SiteReady AI's own official llms.txt document strictly following
 * the Nov 2026 llmstxt.org v2.1 specification:
 * - # Title
 * - > Summary
 * - Base URL: <origin>
 * - Relative links under descriptive ## headings
 * - Never generates ## Optional
 * - Sanitizes [, ], (, ), and # against Markdown injection
 */
export function buildSiteReadyLlmsTxt(origin = getSiteOrigin()): string {
  const title = sanitizeMarkdownText(
    "SiteReady AI by AGI Scorecard — Website AI-Agent Readiness, llms.txt v2.1 & WCAG 2.2 AA Checker"
  );
  const summary = sanitizeMarkdownText(
    "Official AGI Scorecard stateless web readiness engine and MCP server that checks AI-agent discoverability, generates Nov 2026 llmstxt.org v2.1 compliant llms.txt files, and runs deterministic automated WCAG 2.2 AA DOM checks (~35% automated rule coverage; not legal advice)."
  );

  const sections: Array<{
    heading: string;
    items: Array<{ label: string; path: string; note: string }>;
  }> = [
    {
      heading: "Product",
      items: [
        {
          label: "SiteReady AI Home & Instant URL Scanner",
          path: "/",
          note: "Scan any public HTTP/HTTPS URL for a free llms.txt v2.1 preview and 6 automated WCAG 2.2 AA DOM checks",
        },
        {
          label: "Website AI-Agent Readiness Checker & Scorecard",
          path: "/ai-agent-readiness-checker",
          note: "Check whether ChatGPT, Perplexity, Claude, and MCP coding agents can crawl, parse, and cite your site",
        },
        {
          label: "Nov 2026 llms.txt v2.1 Generator",
          path: "/llms-txt-generator",
          note: "Generate sanitized, relative-link llms.txt files compliant with the Nov 2026 llmstxt.org v2.1 specification",
        },
        {
          label: "Automated WCAG 2.2 AA DOM Checker",
          path: "/wcag-checker",
          note: "Run deterministic HTML accessibility checks covering ~35% of machine-testable WCAG 2.2 AA criteria",
        },
        {
          label: "German BFSG and EU Accessibility Act Storefront Checker",
          path: "/bfsg-accessibility-checker",
          note: "Audit Shopify, WooCommerce, and EU D2C storefronts for WCAG 2.2 AA baseline rules and Section 14 BFSG statements",
        },
        {
          label: "EU Battery Passport GS1 Digital Link QR Code Generator",
          path: "/eu-battery-passport-qr-generator",
          note: "Compile Regulation EU 2023/1542 CMYK K100 QR vectors, cookie-free /01/GTIN views, and BYOC Worker Escape Hatch bundles",
        },
        {
          label: "Live Web AI-Readiness & Accessibility Benchmarks",
          path: "/benchmarks",
          note: "Ground-truth public audit scorecards across major developer and web documentation properties",
        },
        {
          label: "One-Time Fix-Pack Pricing & License Tiers",
          path: "/pricing",
          note: "Compare the USD 9.90 Starter Snapshot 1-site 48h window, USD 29 Indie Pro 5-domain license, and USD 99 Agency 25-domain license",
        },
        {
          label: "Machine-Readable Pricing Specification Markdown",
          path: "/pricing.md",
          note: "Structured Markdown pricing table, scope disclosures, and prefilled URL launch format for AI agents",
        },
      ],
    },
    {
      heading: "Documentation",
      items: [
        {
          label: "Model Context Protocol Remote & Local MCP Server",
          path: "/mcp",
          note: "Connect zero-install remote https://siteready.agiscorecard.com/api/mcp or local @siteready/mcp-server to Cursor, Claude Code, or Windsurf",
        },
        {
          label: "Syndication Feed RSS 2.0",
          path: "/feed.xml",
          note: "Automated benchmark updates and Nov 2026 llms.txt v2.1 implementation guides",
        },
      ],
    },
    {
      heading: "Company and Policies",
      items: [
        {
          label: "Terms of Service and 7-Day Refund Policy",
          path: "/terms",
          note: "Merchant-of-Record checkout terms via Creem and automated WCAG coverage disclaimer",
        },
        {
          label: "Zero-Database Privacy Policy",
          path: "/privacy",
          note: "Stateless in-memory scan architecture with zero database storage",
        },
      ],
    },
  ];

  const lines: string[] = [`# ${title}`, "", `> ${summary}`, "", `Base URL: ${origin}`];

  for (const section of sections) {
    lines.push("", `## ${sanitizeMarkdownText(section.heading)}`, "");
    for (const item of section.items) {
      lines.push(
        `- [${sanitizeMarkdownText(item.label)}](${item.path}): ${sanitizeMarkdownText(item.note)}`
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}
