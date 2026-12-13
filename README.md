# SiteReady AI (by AGI Scorecard) — Website AI-Agent Readiness, `llms.txt` v2.1, WCAG 2.2 AA & EU Battery DPP Checker

[![SiteReady AI Live Audit](https://siteready.agiscorecard.com/api/badge?url=https%3A%2F%2Fsiteready.agiscorecard.com)](https://siteready.agiscorecard.com/check/siteready.agiscorecard.com)
[![CI](https://github.com/f-tiger/siteready-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/f-tiger/siteready-ai/actions/workflows/ci.yml)
[![Autonomous Benchmarks](https://github.com/f-tiger/siteready-ai/actions/workflows/autonomous-growth.yml/badge.svg)](https://siteready.agiscorecard.com/benchmarks)
[![Glama MCP](https://glama.ai/mcp/servers/f-tiger/siteready-ai/badges/score.svg)](https://glama.ai/mcp/servers/f-tiger/siteready-ai)

**Live App:** [https://siteready.agiscorecard.com](https://siteready.agiscorecard.com) · **AI-Agent Readiness Checker:** [/ai-agent-readiness-checker](https://siteready.agiscorecard.com/ai-agent-readiness-checker) · **EU Battery Passport DPP:** [/eu-battery](https://siteready.agiscorecard.com/eu-battery) · **Live Benchmarks:** [/benchmarks](https://siteready.agiscorecard.com/benchmarks) · **Official `llms.txt`:** [/llms.txt](https://siteready.agiscorecard.com/llms.txt) · **MCP Docs:** [/mcp](https://siteready.agiscorecard.com/mcp)

**SiteReady AI** (official [AGI Scorecard](https://agiscorecard.com) web readiness platform) runs on **Cloudflare Workers** to check whether ChatGPT, Perplexity, Claude, and coding agents can reliably crawl and cite any public URL — generating injection-sanitized **Nov 2026 `llmstxt.org` v2.1** `llms.txt` documents, running **6 deterministic WCAG 2.2 AA HTML DOM checks**, exporting **Cursor / Claude Code / Windsurf Fix-Packs**, and compiling **EU Battery Passport (GS1 Digital Link DPP)** compliance artifacts.

## 10-Second Agent Skill & Remote MCP Setup

Install the pre-launch audit skill in Claude Code, Cursor, Codex, or any `skills`-compatible coding agent:

```bash
npx skills add f-tiger/siteready-ai --skill siteready-audit
```

Or connect the keyless Streamable-HTTP MCP server (`io.github.f-tiger/siteready-ai` in the official MCP Registry, zero install):

```bash
claude mcp add --transport http siteready https://siteready.agiscorecard.com/api/mcp
```

```json
{ "mcpServers": { "siteready": { "type": "http", "url": "https://siteready.agiscorecard.com/api/mcp" } } }
```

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
- **Model Context Protocol (Remote HTTP + Local Stdio / Docker)**:
  - Remote Streamable-HTTP (`/api/mcp`): `audit_site_readiness`, `preview_llms_txt`, `get_fix_pack_options`.
  - Local Stdio (`@siteready/mcp-server` & root `Dockerfile`): `audit_site` and `generate_llms_txt`.

---

## Monorepo Architecture

```text
siteready-ai/
├── apps/web/                 # Next.js 15 + OpenNext on Cloudflare Workers (Zero DB, Creem MoR checkout)
├── packages/core-audit/      # SSRF url-guard, Nov 2026 v2.1 llms-generator, WCAG 2.2 DOM auditor
├── packages/mcp-server/      # Stdio MCP server (@siteready/mcp-server)
├── skills/siteready-audit/   # Agent Skill (npx skills add f-tiger/siteready-ai --skill siteready-audit)
└── scripts/                  # License purity verifier & autonomous benchmark/IndexNow runner
```

## Stateless Creem Commerce (M2)

| Plan | Price (one-time) | Unlock mechanism | Product env var |
| --- | --- | --- | --- |
| Starter Snapshot | $9.90 | Verified `checkout_id` → signed 48h `siteready_unlock` cookie (1 URL) | `CREEM_PRODUCT_ID` |
| Indie Pro License | $29.00 | Creem license key, up to 5 domains, unlimited post-deploy re-scans | `CREEM_PRODUCT_ID_PRO` |
| Agency License | $99.00 | Creem license key, up to 25 domains, unlimited post-deploy re-scans | `CREEM_PRODUCT_ID_AGENCY` |

| Endpoint | Purpose |
| --- | --- |
| `POST /api/checkout` | `{ tier, url?, email?, discountCode? }` → Creem checkout (`x-api-key`, server-side only). URL passes `url-guard.ts` first. |
| `POST /api/unlock` | Verifies `checkoutId` with Creem (or the signed cookie) and returns the full report; Pro/Agency also return the issued license key(s). |
| `POST /api/unlock/license` | `{ licenseKey, url }` → Creem `licenses/activate` (new domain) or `licenses/validate` (known domain). Creem owns activation counts; we keep only a signed HttpOnly `siteready_license` cookie. |
| `POST /api/webhooks/creem` | HMAC-SHA256 verification of the raw body against `creem-signature` / `CREEM_WEBHOOK_SECRET` (always enforced), 256 KiB cap, structured logs. |
| `GET /pricing.md` | Agent-readable Markdown pricing specification. |

**Non-production mock mode** — set `CREEM_MOCK_MODE=true` (requires `CREEM_TEST_MODE=true` and `NODE_ENV!=production`) to simulate checkouts and license keys locally with HMAC-signed, self-describing IDs. Deployed builds always use the real Creem API. Send a signed sample webhook with `node scripts/creem-mock-webhook.mjs`.

Legal/MoR pages: [`/pricing`](https://siteready.agiscorecard.com/pricing), [`/pricing.md`](https://siteready.agiscorecard.com/pricing.md), [`/terms`](https://siteready.agiscorecard.com/terms), [`/privacy`](https://siteready.agiscorecard.com/privacy), license unlock at `/unlock`.

**Conversion hooks (optional `window.gtag`)** — `apps/web/src/lib/analytics.ts` emits `scan_submit`, `scan_preview_ready`, `begin_checkout` (`tier`, `value` 9.9/29/99, `currency`, `price_label`) and `unlock_complete` (`method`: checkout | license). SiteReady does not load gtag.js itself, so these are no-ops until an operator adds a gtag snippet (update the `/privacy` cookie section if you do). WebDriver/headless browsers are ignored; only allow-listed primitive params are sent — never URLs, domains, license keys or checkout IDs.

**CI** — `.github/workflows/ci.yml` runs build → `pnpm test` → `pnpm typecheck` → `pnpm test:e2e` (13 mock-mode checkout/unlock/license/webhook tests, sentinel credentials only) → `pnpm license-check` on every push / PR to `main`.

## Quickstart

```bash
pnpm install
pnpm build
pnpm test
pnpm test:e2e   # boots next dev in Creem mock mode; needs outbound HTTPS to example.com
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

<!-- mcp-name: io.github.f-tiger/siteready-ai -->