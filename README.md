# SiteReady AI — Open-Core EU Battery Passport (2023/1542), `llms.txt` v2.1, WCAG 2.2 AA & MCP Toolkit

[![GitHub Marketplace](https://img.shields.io/badge/GitHub%20Marketplace-SiteReady%20AI%20v1.3.1-2563eb?logo=github)](https://github.com/marketplace/actions/siteready-ai-llms-txt-v2-1-wcag-2-2-aa-eu-battery-dpp-audit)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-io.github.f--tiger%2Fsiteready--ai%401.3.1-0f766e)](https://registry.modelcontextprotocol.io/v0.1/servers?search=siteready)
[![SiteReady AI MCP server](https://glama.ai/mcp/servers/f-tiger/siteready-ai/badges/score.svg)](https://glama.ai/mcp/servers/f-tiger/siteready-ai)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![CI](https://github.com/f-tiger/siteready-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/f-tiger/siteready-ai/actions/workflows/ci.yml)
[![SiteReady AI Live Audit](https://siteready.agiscorecard.com/api/badge?url=https%3A%2F%2Fsiteready.agiscorecard.com)](https://siteready-eu.com/check/siteready-eu.com)

> **Instant 10-Second EU Storefront & AI-Shopping Diagnostic (No Login):** Check your Shopify or WooCommerce store's `/01/` GS1 Digital Link readiness, BFSG / WCAG 2.2 AA DOM signals, and ChatGPT / Google AI crawlability -> **[Run Free Scan on siteready-eu.com](https://siteready-eu.com/?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp)** · **[273-Site EU Benchmark Dataset](https://siteready-eu.com/benchmarks?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp)** · **[Agency & Creator Partners (`/partners`)](https://siteready-eu.com/partners?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp)**

**GitHub Marketplace:** [SiteReady AI Action](https://github.com/marketplace/actions/siteready-ai-llms-txt-v2-1-wcag-2-2-aa-eu-battery-dpp-audit) · **Source & Releases:** [f-tiger/siteready-ai](https://github.com/f-tiger/siteready-ai) · **Live Platform:** [siteready-eu.com](https://siteready-eu.com/?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp) · **273-Site EU Benchmark (CC BY 4.0):** [/benchmarks](https://siteready-eu.com/benchmarks?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp) · **WooCommerce AI Shopping Rescue (`UCP`/`ACP`):** [/woocommerce-ai-shopping-rescue](https://siteready-eu.com/woocommerce-ai-shopping-rescue?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp) · **EU Battery DPP (2027-02-18):** [/eu-battery](https://siteready-eu.com/eu-battery?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp) · **Agency & Creator Partners:** [/partners](https://siteready-eu.com/partners?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp) · **Self-Serve Rescue:** [/vs/profound](https://siteready-eu.com/vs/profound?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp) · **Zero-Overlay (FTC Dec 2026 Refund Window):** [/vs/accessibe](https://siteready-eu.com/vs/accessibe?utm_source=github&utm_medium=readme&utm_campaign=opencore_mcp) · **`n8n` Source-DOM Template:** [`overlay-widget-vs-source-dom-audit.json`](./templates/n8n/overlay-widget-vs-source-dom-audit.json) · **`SKILL.md` & MCP Supply-Chain / AIBOM Auditor:** [SkillShield (`agiscorecard.com/skillshield`)](https://agiscorecard.com/skillshield?gh=f-tiger%2Fsiteready-ai&utm_source=github_oss&utm_medium=readme&utm_campaign=siteready_ai_skillshield_bridge) · **US CBP 7501 & Section 301 Tariff Calculator:** [source.agiscorecard.com](https://source.agiscorecard.com/?utm_source=github_oss&utm_medium=readme&utm_campaign=siteready_ai_cross_bridge) · **Shopify & WooCommerce Storefront Kit:** [f-tiger/shopify-woocommerce-eu-battery-dpp](https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp) · **Desktop Extension (`.mcpb`):** [v1.3.1 Download](https://github.com/f-tiger/siteready-ai/releases/download/v1.3.1/siteready-mcp-1.3.1.mcpb)

100% stateless, **MIT-licensed** European compliance engineering and AI-search readiness toolkit — ready to run with **zero npm installation** via GitHub Marketplace, the Official MCP Registry, or a 1-click `.mcpb` Desktop Extension.

---

## Quick Start (Zero-Install · Zero npm Required)

### 1. GitHub Marketplace Action (`<2s` Pre-Bundled Node 20)

Live on [GitHub Marketplace](https://github.com/marketplace/actions/siteready-ai-llms-txt-v2-1-wcag-2-2-aa-eu-battery-dpp-audit) — single-file `dist/action/index.mjs` executes in under 2 seconds with PR Sticky Comments, SARIF 2.1.0 Code Scanning output, batch BOM CSV SKU GTIN-14 validation (`dpp_csv`), and live README SVG badges:

```yaml
- name: SiteReady AI Readiness & EU Compliance Gate
  uses: f-tiger/siteready-ai@v1
  with:
    url: https://your-store.example
    require_llms_txt: "true"
    fail_on_wcag_errors: "true"
    post_pr_comment: "true"
    sarif_file: "siteready-results.sarif"
    github_token: ${{ secrets.GITHUB_TOKEN }}
    # Optional EU Battery DPP (2023/1542) single-SKU or multi-SKU BOM CSV check:
    # dpp_gtin: "4006381333931"
    # dpp_serial: "BAT2027DE01"
    # dpp_csv: "./battery-skus-bom.csv"
```

### 2. Official MCP Registry — Keyless Remote Streamable-HTTP (`io.github.f-tiger/siteready-ai@1.3.1`)

Connect directly in **Claude Code**, **Cursor**, **Windsurf**, or any Streamable-HTTP MCP host with zero local install:

```bash
claude mcp add --transport http siteready https://siteready.agiscorecard.com/api/mcp
```

Or add to your MCP client config:

```json
{
  "mcpServers": {
    "siteready": {
      "type": "http",
      "url": "https://siteready.agiscorecard.com/api/mcp"
    }
  }
}
```

Prefer an Agent Skill? Install our **100% white-box Markdown skills** directly from GitHub (zero shell postinstall hooks, zero `.env` / secret reads; also discoverable at [`/.well-known/agent-skills.json`](https://siteready.agiscorecard.com/.well-known/agent-skills.json), and independently verifiable via [**SkillShield `SKILL.md` / `.mcp.json` Supply-Chain & OWASP AIBOM Auditor**](https://agiscorecard.com/skillshield?gh=f-tiger%2Fsiteready-ai&utm_source=github_oss&utm_medium=readme_skills&utm_campaign=siteready_ai_skillshield_bridge)):

```bash
# Google Antigravity, Claude Code & Cursor — AI-search llms.txt v2.1, .cloud.run launch & WCAG 2.2 AA DOM skill
npx skills add f-tiger/siteready-ai --skill siteready-audit -a antigravity
npx skills add f-tiger/siteready-ai --skill siteready-audit

# EU Battery Passport DPP (2023/1542) GS1 GTIN-14, BOM CSV & TDDDG § 25 skill
npx skills add f-tiger/siteready-ai --skill eu-battery-dpp-2027

# Chrome Auto Browse, Slash (/) Shopping Skills, Universal Cart & Google Sheets =AI() 3,000-cell triage skill
npx skills add f-tiger/siteready-ai --skill chrome-auto-browse-ai-shopping
```

- **Shipping on Google Antigravity Apps (`*.cloud.run`), AI Studio, or Vercel?** Run a free 6s Public Suffix (`DR 0`), `--no-cpu-boost` cold-start (`<6s`), `llms.txt` v2.1 & WCAG 2.2 AA launch check + claim a free Verified AI-Ready SVG Badge -> **[AI App Launch Scanner (`siteready-eu.com/?cohort=indie_launch`)](https://siteready-eu.com/?cohort=indie_launch&utm_source=github&utm_medium=readme&utm_campaign=cloudrun_launch)**
- **Chrome Auto Browse, `/` Skills & Google Sheets `=AI()` 3,000-Cell Triage Hub + CSV Template**: [/chrome-auto-browse-readiness](https://siteready-eu.com/chrome-auto-browse-readiness?utm_source=github&utm_medium=readme&utm_campaign=opencore_skills) · [`templates/google-sheets/eu-battery-supplier-ai-audit-3000.csv`](./templates/google-sheets/eu-battery-supplier-ai-audit-3000.csv)

### Inspect Online via Glama

- Browse tools and maintenance score on the [SiteReady AI Glama MCP Server listing](https://glama.ai/mcp/servers/f-tiger/siteready-ai).
- Test the server directly in the browser using [MCP Inspector](https://glama.ai/mcp/inspector).

### 3. One-Click Desktop Extension (`.mcpb` Bundle)

Download the self-contained MIT stdio bundle directly from GitHub Releases and double-click to install in **Claude Desktop** or any compatible MCPB host:

- **[Download `siteready-mcp-1.3.0.mcpb` (Release v1.3.0)](https://github.com/f-tiger/siteready-ai/releases/download/v1.3.0/siteready-mcp-1.3.0.mcpb)**

---

## Local CLI & TypeScript SDK (Run Directly from GitHub Source)

Need the EU Battery Passport CLI (`@siteready/eu-battery-dpp`: single-SKU or 500-SKU CSV BOM GTIN-14 Modulo-10, Annex VI/XIII Zod, SSRF-guarded `/01/*` Cookie/GA4 leak scanner, bilingual Pre-CNY print approval sheet) or the stateless `@siteready/core-audit` CLI locally? Clone and run directly from this GitHub repository:

```bash
git clone --depth 1 https://github.com/f-tiger/siteready-ai.git
cd siteready-ai && pnpm install && pnpm build

# 1. Validate GTIN-14 Modulo-10, GS1 Character Set 82 & EU 2023/1542 Art. 77 applicability (LMT has ZERO 2 kWh exemption)
node packages/eu-battery-dpp/dist/cli.js check-gtin 4006381333931 --serial BAT2027DE01 --category LMT_EBIKE

# 2. Batch-validate a multi-SKU supplier BOM CSV (sku,gtin,serial,batch,category,kwh) ahead of 2027-02-18
node packages/eu-battery-dpp/dist/cli.js check-csv ./battery-skus-bom.csv

# 3. Scan any live /01/{gtin14}/21/{serial} Battery Passport URL for Set-Cookie / GA4 / Shopify pixels (TDDDG § 25)
node packages/eu-battery-dpp/dist/cli.js scan-cookies https://siteready.agiscorecard.com/01/04260000000011/21/RV2027001

# 4. Validate an Annex VI / Annex XIII Battery Passport JSON file
node packages/eu-battery-dpp/dist/cli.js validate ./passport.json

# 5. Generate a 1-page bilingual (ZH/EN) Pre-CNY Carton Print-Run Approval Sheet
node packages/eu-battery-dpp/dist/cli.js approval-sheet --brand "VoltBike GmbH" --gtin 4006381333931 --category LMT_EBIKE --kwh 0.72

# 6. Run stateless llms.txt v2.1 + 6 deterministic WCAG 2.2 AA DOM checks
node packages/core-audit/dist/cli.js check https://your-site.example
```

- **Shopify OS 2.0 & WooCommerce (`<8 KB`) Zero-Cookie Storefront Kit + ZH/DE/EN Engineering Guide**: [github.com/f-tiger/shopify-woocommerce-eu-battery-dpp](https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp)

---

## Workflow Templates (`n8n`), PR Gate Example & Storefront Companion Kit

- **Agent Skills (`SKILL.md`):**
  - [`skills/siteready-audit/SKILL.md`](./skills/siteready-audit/SKILL.md) — `llms.txt` v2.1 & WCAG 2.2 AA DOM audit workflow
  - [`skills/eu-battery-dpp-2027/SKILL.md`](./skills/eu-battery-dpp-2027/SKILL.md) — Regulation (EU) 2023/1542 (`2027-02-18`) GTIN-14 Mod-10, 500-SKU BOM CSV, and TDDDG § 25 `/01/*` zero-cookie workflow
- **Copy-Paste GitHub Actions PR Compliance Badge Bot:**
  - [`.github/workflows/example-pr-gate.yml`](./.github/workflows/example-pr-gate.yml) — sticky PR comment with visual live compliance badge, SARIF 2.1.0 upload, and EU Battery DPP GS1 validation
- **Ready-to-Import `n8n` Automation Templates (Zero Hardcoded Secrets):**
  - [`templates/n8n/competitor-llms-wcag-drift-monitor.json`](./templates/n8n/competitor-llms-wcag-drift-monitor.json) — daily `GET https://siteready.agiscorecard.com/api/public/audit-json` drift monitor with Slack alerts, live scorecard URLs, and SVG badges
  - [`templates/n8n/woocommerce-ai-shopping-readiness-check.json`](./templates/n8n/woocommerce-ai-shopping-readiness-check.json) — daily WooCommerce & non-Shopify AI Shopping (`UCP`/`ACP`, WAF `403`, SSR price, `Product`/`Offer` JSON-LD) gap checker calling zero-auth `/api/public/audit-json` with Slack/Discord/webhook alerts
  - [`templates/n8n/eu-battery-dpp-bom-validator.json`](./templates/n8n/eu-battery-dpp-bom-validator.json) — fetches the live CC-BY-4.0 Annex XIII matrix + `/api/public/verified-dpp-feed` and runs GS1 GTIN-14 Mod-10 & Character Set 82 BOM checks before printing
- **Zero-Auth Public Endpoints, Agency Partner Hub & Cross-Border Rescue:**
  - Zero-Auth GET Audit Oracle: `https://siteready.agiscorecard.com/api/public/audit-json?url=https%3A%2F%2Fexample.com` (`&format=markdown` supported)
  - A2A Agent Card (`v1.0.0`): `https://siteready.agiscorecard.com/.well-known/agent-card.json` (and legacy alias `/.well-known/agent.json`)
  - Self-Serve Profound Alternative (`$9.90 / $29 / $99` & `$79 / $499 / $1,499` EU DPP): [siteready-eu.com/vs/profound](https://siteready-eu.com/vs/profound?utm_source=github_oss&utm_medium=readme&utm_campaign=siteready_ai_rescue)
  - Overlay Migration & FTC Refund Alternative — Zero-Overlay Source-DOM Checks (`$9.90 / $29 / $99`): [siteready-eu.com/vs/accessibe](https://siteready-eu.com/vs/accessibe?utm_source=github_oss&utm_medium=readme&utm_campaign=accessibe_ftc_refund_2026)
  - Shopify / WooCommerce Agency & Creator Partner Program (`$0` Pre-Sales Client Audit + `$99` 25-Store Pack / `35%` Partner Share): [siteready-eu.com/partners](https://siteready-eu.com/partners?utm_source=github_oss&utm_medium=readme&utm_campaign=siteready_ai_partners)
  - Exporting to Both EU & US? Free `2026` CBP Form 7501 (`Ch. 99 §301 -> §232 -> Base + MPF`) Landed-Cost & TradeTwin Quote Checker: [source.agiscorecard.com](https://source.agiscorecard.com/?utm_source=github_oss&utm_medium=readme&utm_campaign=siteready_ai_us_tariff)
- **Shopify & WooCommerce Storefront Companion Kit (`f-tiger/shopify-woocommerce-eu-battery-dpp`):**
  - Shopify OS 2.0 Liquid Section (zero OAuth, zero cookies): [`shopify/sections/eu-battery-dpp-block.liquid`](https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp/blob/main/shopify/sections/eu-battery-dpp-block.liquid)
  - WooCommerce `<8 KB` Drop-In Plugin: [`woocommerce/siteready-eu-compliance/`](https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp/tree/main/woocommerce/siteready-eu-compliance)
  - Trilingual Engineering Guides: [`guides/en/README.md`](https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp/blob/main/guides/en/README.md) · [`guides/de/README.md`](https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp/blob/main/guides/de/README.md) · [`guides/zh/README.md`](https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp/blob/main/guides/zh/README.md)

---

## Public Empirical Benchmark Datasets (CC-BY-4.0 · `n=273` Cohort + `2027-02-18` Annex XIII Matrix)

Download the anonymized December 2026 scan of **273 reachable endpoints** (`202` anonymized EU-selling SMB hardware/D2C storefronts + `71` public OSS documentation URLs across `70` unique OSS domains; `24` Negative-ICP enterprises excluded, `30` unreachable) alongside the **24-requirement Regulation (EU) 2023/1542 Annex XIII / GS1 Digital Link / TDDDG § 25 Readiness Matrix**:

- **Download Cohort (`n=273`):** [`benchmarks/eu-smb-ai-readiness-2026-12.csv`](./benchmarks/eu-smb-ai-readiness-2026-12.csv) · [`benchmarks/eu-smb-ai-readiness-2026-12.json`](./benchmarks/eu-smb-ai-readiness-2026-12.json)
- **Download `2027-02-18` Annex XIII Matrix (`24` gates):** [`benchmarks/eu-battery-dpp-2027-02-18-annex-xiii-readiness.csv`](./benchmarks/eu-battery-dpp-2027-02-18-annex-xiii-readiness.csv) · [`benchmarks/eu-battery-dpp-2027-02-18-annex-xiii-readiness.json`](./benchmarks/eu-battery-dpp-2027-02-18-annex-xiii-readiness.json) · [Dataset Card & Limitations](./benchmarks/README.md)
- **Live Index & Tools:** [Benchmarks](https://siteready-eu.com/benchmarks?utm_source=github_oss&utm_medium=oss&utm_campaign=siteready_ai_dataset) · [WooCommerce AI Shopping Rescue (`UCP`/`ACP`)](https://siteready-eu.com/woocommerce-ai-shopping-rescue?utm_source=github_oss&utm_medium=oss&utm_campaign=siteready_ai_dataset) · [EU Battery DPP (2027-02-18)](https://siteready-eu.com/eu-battery?utm_source=github_oss&utm_medium=oss&utm_campaign=siteready_ai_dataset) · [Agency Partners (`/partners`)](https://siteready-eu.com/partners?utm_source=github_oss&utm_medium=oss&utm_campaign=siteready_ai_dataset) · [Instant Check (`/check/<domain>`)](https://siteready-eu.com/check/siteready-eu.com)

| Key Finding | Result |
| --- | --- |
| Shopify vs non-Shopify `/llms.txt` gap | **`123/124` (`99.2%`)** Shopify (`115` auto-generated UCP boilerplate) vs **`11/22` (`50.0%`)** WooCommerce & **`10/56` (`17.9%`)** custom SMB |
| Strict Nov 2026 `llms.txt` v2.1 (`Base URL:`, no `## Optional`) | **`0/273` (`0.0%`)** passed · **`8/71`** OSS docs still serve deprecated `## Optional` |
| Live GS1 `/01/{gtin14}/(21\|10)/` EU Battery DPP link | **`0/202` (`0.0%`)** EU SMB storefronts ahead of `2027-02-18` |
| Automated WCAG 2.2 AA DOM (~35% subset) & § 14 BFSG | **`11/202` (`5.4%`)** EU SMB passed 6/6 (`18.25` avg errors) · **`22/202` (`10.9%`)** BFSG link · **`3/3`** overlay-widget sites failed DOM checks |

---

## Open-Core Architecture Boundary

| Layer | License | What It Includes |
| --- | :---: | --- |
| **Open-Source Packages (this repo)** | **MIT** | `<2s` GitHub Marketplace Action (`uses: f-tiger/siteready-ai@v1`, PR Sticky Comments + SARIF 2.1.0), `.mcpb` Desktop Extension & stateless `@siteready/mcp-server`, `@siteready/eu-battery-dpp` (GS1 Mod-10, Annex VI/XIII Zod, `/01/*` cookie-leak scanner, bilingual approval sheet), `@siteready/core-audit` (SSRF `url-guard`, Nov 2026 `llms.txt` v2.1 without `## Optional`, 6 deterministic WCAG 2.2 AA DOM checks, § 14 BFSG draft) |
| **Hosted Compliance Compiler ([siteready-eu.com](https://siteready-eu.com/eu-battery))** | Commercial | Print-ready **CMYK K100 (`0 0 0 1 setcmykcolor`)** PostScript EPS/PDF QR vectors (`$79` lock), Western Europe (`weur`) zero-cookie `/01/*` hosting + **EU VIES VAT** repairer RBAC gate, **BYOC CNAME** routing + standalone **Cloudflare Worker `.zip` Escape Hatch** export (`$420`/`$1,420`), and one-time IDE Fix-Packs (`$9.90` / `$29` / `$99`) |

## Disclaimers

> - **WCAG Automated Coverage**: Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and do not constitute legal advice or a complete accessibility conformance audit. Manual testing with assistive technologies is required for full compliance.
> - **EU Battery Regulation Liability Boundary**: SiteReady AI operates strictly as a technical compliance compiler and edge mirror (supporting Customer BYOC CNAME routing and standalone Cloudflare Worker `.zip` Escape Hatch self-custody export), NOT as the statutory 10-year EU Economic Operator or legal data custodian under Regulation (EU) 2023/1542.

<!-- mcp-name: io.github.f-tiger/siteready-ai -->
