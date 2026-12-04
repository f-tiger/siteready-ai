# SiteReady AI — Stateless `llms.txt` (Nov 2026 v2.1) & WCAG 2.2 AA DOM Auditor

[![SiteReady AI Live Audit](https://siteready.agiscorecard.com/api/badge?url=https%3A%2F%2Fsiteready.agiscorecard.com)](https://siteready.agiscorecard.com/check/siteready.agiscorecard.com)
[![CI](https://github.com/f-tiger/siteready-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/f-tiger/siteready-ai/actions/workflows/ci.yml)
[![Autonomous Benchmarks](https://github.com/f-tiger/siteready-ai/actions/workflows/autonomous-growth.yml/badge.svg)](https://siteready.agiscorecard.com/benchmarks)

**Live App:** [https://siteready.agiscorecard.com](https://siteready.agiscorecard.com) · **Live Benchmarks:** [/benchmarks](https://siteready.agiscorecard.com/benchmarks) · **Official `llms.txt`:** [/llms.txt](https://siteready.agiscorecard.com/llms.txt) · **MCP Docs:** [/mcp](https://siteready.agiscorecard.com/mcp)

SiteReady AI is a **100% stateless TypeScript monorepo** running on **Cloudflare Workers** with **zero databases**. Point it at any public HTTP(S) URL to generate an injection-sanitized **Nov 2026 `llmstxt.org` v2.1** `llms.txt` document, run **6 deterministic WCAG 2.2 AA HTML DOM checks**, and export an actionable **Cursor / Claude Code / Windsurf Fix-Pack**.

---

## Key Capabilities

- **Nov 2026 `llmstxt.org` v2.1 Generator** (`/llms-txt-generator`):
  - Emits `# Title`, `> Summary`, `Base URL:`, and verified same-origin relative links grouped under descriptive `##` headings.
  - **Never** generates the deprecated `## Optional` section.
  - Escapes `[`, `]`, `(`, `)`, and `#` and strips control characters against Markdown/prompt injection.
- **Deterministic WCAG 2.2 AA Automated DOM Checker** (`/wcag-checker`):
  - Evaluates `html-lang` (`3.1.1`), `img-alt` (`1.1.1`), `heading-hierarchy` (`1.3.1 / 2.4.6`), `form-labels` (`1.3.1 / 3.3.2`), `landmark-roles` (`1.3.1 / 2.4.1`), and `link-text` (`2.4.4`).
  - **Honest Coverage Boundary**: Explicitly discloses that automated DOM checks cover ~35% of machine-testable WCAG 2.2 AA criteria and are not legal advice.
- **Hardened SSRF Outbound Guard** (`packages/core-audit/src/url-guard.ts`):
  - Blocks `localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, IPv6 loopback/ULA/link-local, and non-HTTP(S) schemes with DNS-over-HTTPS fallback on Cloudflare Workers, strict `6s` timeout, and `1.5 MiB` HTML size cap.
- **Shareable Public Scorecards & Live SVG Badges**:
  - Public scorecard for any domain: `https://siteready.agiscorecard.com/check/<domain>`
  - Embeddable live README badge:
    ```markdown
    [![SiteReady AI Audit](https://siteready.agiscorecard.com/api/badge?url=https://yourdomain.com)](https://siteready.agiscorecard.com/check/yourdomain.com)
    ```
- **Model Context Protocol (`@siteready/mcp-server`)**:
  - Exposes `audit_site` and `generate_llms_txt` over stdio for Cursor, Claude Desktop, Claude Code, and Windsurf.

---

## Monorepo Architecture

```text
siteready-ai/
├── apps/web/                 # Next.js 15 + OpenNext on Cloudflare Workers (Zero DB, Creem MoR checkout)
├── packages/core-audit/      # SSRF url-guard, Nov 2026 v2.1 llms-generator, WCAG 2.2 DOM auditor
├── packages/mcp-server/      # Stdio MCP server (@siteready/mcp-server)
└── scripts/                  # License purity verifier & autonomous benchmark/IndexNow runner
```

## Quickstart

```bash
pnpm install
pnpm build
pnpm test
pnpm typecheck
pnpm license-check
```

### Use the MCP Server in Cursor / Claude Desktop

```json
{
  "mcpServers": {
    "siteready-ai": {
      "command": "node",
      "args": ["/absolute/path/to/siteready-ai/packages/mcp-server/dist/index.js"]
    }
  }
}
```

## Disclaimer

> Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and do not constitute legal advice or a complete accessibility conformance audit. Manual testing with assistive technologies is required for full compliance.