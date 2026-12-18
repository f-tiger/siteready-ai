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
  - Remote Streamable-HTTP (`/api/mcp`): `audit_site_readiness`, `preview_llms_txt`, `get_fix_pack_options`, `verify_eu_battery_gs1_dpp`, `generate_german_bfsg_accessibility_statement`, `search_verified_eu_energy_skus`.
  - Local Stdio (`@siteready/mcp-server` & root `Dockerfile`): `audit_site` and `generate_llms_txt`.

## EU Battery Passport (2027-02-18) & German BFSG Live Compliance Tools

| Tool / Guide | Purpose | Live Route |
| --- | --- | --- |
| EU Battery Passport DPP ($79 Lock → $420/$1,420) | GS1 Digital Link + `0 0 0 1 setcmykcolor` CMYK K100 QR vectors + BYOC CNAME + Worker `.zip` self-custody | [`/eu-battery`](https://siteready.agiscorecard.com/eu-battery) |
| GS1 Battery QR Checker (Free Preview) | Validate GS1 GTIN-14 / Digital Link AI (`01`/`21`/`10`) & preview pure-black CMYK K100 QR | [`/eu-battery/tools/gs1-battery-qr-checker`](https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker) |
| EU Battery Passport QR Generator | Generate pre-shipment GS1 Digital Link QR specifications for LMT E-bikes & >2kWh storage | [`/eu-battery-passport-qr-generator`](https://siteready.agiscorecard.com/eu-battery-passport-qr-generator) |
| German BFSG / WCAG 2.2 Checker (Zero Overlay) | Detect missing DOM labels, focus traps & risky 3rd-party JS overlay widgets without adding runtime scripts | [`/bfsg-accessibility-checker`](https://siteready.agiscorecard.com/bfsg-accessibility-checker) |
| BFSG Accessibility Statement Generator | Generate German statutory Barrierefreiheitserklärung draft for Shopify / WooCommerce | [`/eu-battery/tools/bfsg-statement-generator`](https://siteready.agiscorecard.com/eu-battery/tools/bfsg-statement-generator) |
| DE Lieferanten Batteriepass-Check | German importer/distributor supplier readiness check for Regulation (EU) 2023/1542 | [`/de/lieferanten-batteriepass-check`](https://siteready.agiscorecard.com/de/lieferanten-batteriepass-check) |
| LMT E-Bike Batteriepass 2027 Guide (DE) | Why LMT / E-bike batteries have zero 2 kWh exemption (100% mandatory by 2027-02-18) | [`/eu-battery/guides/de/lmt-ebike-battery-passport-2027`](https://siteready.agiscorecard.com/eu-battery/guides/de/lmt-ebike-battery-passport-2027) |
| Balkonkraftwerk >2kWh DPP Checklist (DE) | Annex XIII Tier-1 field checklist (Nov 2026 EU v4 auto-filter) | [`/eu-battery/guides/de/balcony-storage-over-2kwh-dpp-checklist`](https://siteready.agiscorecard.com/eu-battery/guides/de/balcony-storage-over-2kwh-dpp-checklist) |
| BFSG Abmahn-Abwehr (Shopify/WooCommerce) | Native theme DOM fixes vs risky JS accessibility overlays | [`/eu-battery/guides/de/shopify-woocommerce-bfsg-warning-letter-defense`](https://siteready.agiscorecard.com/eu-battery/guides/de/shopify-woocommerce-bfsg-warning-letter-defense) |
| Live Statutory GS1 DPP Sample (Cookie-Free) | Example zero-cookie, zero-GA4 customer compliance document (`/01/gtin/21/serial`) | [`/01/04260000000011/21/RV2027001`](https://siteready.agiscorecard.com/01/04260000000011/21/RV2027001) |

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

## GitHub Action (CI/CD Compliance Gate · Zero Registration)

Use **`f-tiger/siteready-ai@v1`** in any GitHub Actions workflow to audit deployed HTML (or local build artifacts via `html_file`) for Nov 2026 `llms.txt` v2.1 discoverability, 6 deterministic WCAG 2.2 AA DOM criteria (~35% automated coverage; not legal advice), and optional EU Battery Regulation (EU) 2023/1542 GS1 Digital Link identifiers:

```yaml
- name: SiteReady AI Readiness & Compliance Audit
  uses: f-tiger/siteready-ai@v1
  with:
    url: https://your-store.example
    require_llms_txt: "true"
    fail_on_wcag_errors: "true"
    # Optional EU Battery DPP GS1 check:
    # dpp_gtin: "4006381333931"
    # dpp_serial: "BAT2026DE01"
```

Outputs include `wcag_errors`, `wcag_passed_checks`, `llms_txt_live_status`, `dpp_digital_link`, `report_url`, and `bfsg_report_url`, plus a Markdown Job Summary with direct deep links into [SiteReady AI](https://siteready.agiscorecard.com/ai-agent-readiness-checker).

[![SiteReady AI Agent Readiness](https://img.shields.io/badge/SiteReady_AI-llms.txt_%26_WCAG_2.2-4f46e5)](https://siteready.agiscorecard.com/ai-agent-readiness-checker?utm_source=github_readme&utm_medium=badge)