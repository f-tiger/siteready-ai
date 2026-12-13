# SiteReady AI — Repository Governance & Non-Negotiable Rules

These rules govern all architecture, implementation, security, testing, and dependency decisions in this repository. Every change MUST comply with all rules below without exception.

## 1. Architecture & Scoped EU Battery DPP Storage
- **TypeScript Monorepo**: Structured around `apps/web`, `packages/core-audit`, `packages/mcp-server`, and `tools/siteready-lead-radar`.
- **Stateless Core + Scoped Cloudflare EU Bindings**:
  - Core WCAG 2.2 AA & `llms.txt` v2.1 audit flows remain 100% stateless with zero external databases (no Postgres, Prisma, or Redis).
  - Cloudflare-native EU jurisdiction bindings in `apps/web/wrangler.jsonc` (`DB_EU` D1 `weur`, `BUCKET_EU` R2 `eu`, `KV_LICENSES` KV) are authorized strictly for EU Battery Digital Product Passport (Regulation (EU) 2023/1542) records, VIES repairer grants, and 5-SKU license upgrade state.
- **Documented GA4 Customer-Document Exception (`AGENTS.md`)**:
  - `(marketing)` routes on `siteready.agiscorecard.com` report via dedicated cookieless Consent Mode v2 stream `G-PJXS6PG6EG` (`SiteReadyAnalytics`, registered in `agi-site/tools/fleet-analytics/registry.json`), with `FleetGa4Bridge` disabling `G-FZXLMBB5QB` on the dedicated host to prevent double-counting while preserving `G-FZXLMBB5QB` (`OPC 真实变现雷达（agiscorecard）`) fallback on legacy `agiscorecard.com`.
  - Statutory GS1 Digital Link customer compliance documents under `/(dpp)/01/*` and `/(dpp)/p/*` (`apps/web/src/app/(dpp)/layout.tsx`) render via an isolated cookie-free, analytics-free root layout (`zero tracking scripts`, `zero GA4`, `zero Set-Cookie`, `zero external Google Fonts`).

## 2. Payment Stack (Creem-Only Flow & HTTP 200 Webhook Compatibility)
- **Endpoints**: Use Creem exclusively:
  - `https://test-api.creem.io` when `CREEM_TEST_MODE=true`
  - `https://api.creem.io` in production
- **Authentication**: Authenticate strictly server-side via the `x-api-key` header. `CREEM_API_KEY` must **NEVER** be exposed to client bundles, browser storage, or client-accessible environment variables.
- **Webhook Verification**: Verify all incoming webhooks via HMAC-SHA256 using the `creem-signature` header and `CREEM_WEBHOOK_SECRET`, preserving HTTP 200 compatibility for existing SiteReady SKUs (`starter` / `pro` / `agency`) alongside the 5 EU Battery DPP SKUs (`CREEM_SKU_LOCK_79`, `CREEM_SKU_SINGLE_499`, `CREEM_SKU_SINGLE_UPGRADE_420`, `CREEM_SKU_PRO_1499`, `CREEM_SKU_PRO_UPGRADE_1420`).

## 3. Security & Cloudflare Edge Pure-JS Constraint
- **SSRF & Outbound Scan Protection**: Every outbound URL scan MUST pass through `url-guard.ts`, blocking:
  - `localhost`
  - `127.0.0.0/8`
  - `10.0.0.0/8`
  - `172.16.0.0/12`
  - `192.168.0.0/16`
  - `169.254.0.0/16`
  - All non-HTTP(S) schemes
- **Resource Limits**: Enforce a strict `6s` request timeout and `1.5MB` maximum HTML body size on every outbound core scan.
- **Cloudflare Edge Pure-JS Runtime Safety**:
  - **BANNED in Worker runtime bundle**: `canvas` (`node-canvas`), `sharp`, `archiver`, `pdfkit` (with `fs`/native streams), `puppeteer`, and `playwright`.
  - **REQUIRED pure-JS stack**: `zod`, `pdf-lib` + raw ASCII PostScript EPS (`0 0 0 1 setcmykcolor` CMYK K100 vectors), `fflate` (ZIP packaging), `uqr` (pure-TS ISO/IEC 18004 QR matrix), and server-rendered inline `<svg>` watermarks. Keep `playwright` and `@axe-core/playwright` strictly inside CLI `tools/` and `devDependencies`.

## 4. Negative ICP Mandate (Enterprise Exclusion)
- **Hard Enterprise Denylist**: Never target, audit, or queue Tier-1/large listed or unicorn energy/hardware enterprises — explicitly excluding:
  - `ecoflow.com`, `anker.com`, `ankersolix.com`, `sigenergy.com` (思格), `jackery.com`, `bluettipower.com`, `bluettipower.eu`, `zendure.com`, `byd.com`, `huawei.com`, `sungrowpower.com`, `growatt.com`, `goodwe.com`, `deyeinverter.com`, `catl.com`, `sonnen.de`, `senec.com`, `tesla.com`, `bosch-ebike.com`, `shimano.com`, `giant-bicycles.com`, `specialized.com` (including regional subdomains and brand tokens), plus public companies with IR/ticker signatures (`NYSE:`, `NASDAQ:`, `HKEX:`, `SSE:`, `SZSE:`) or >15 `hreflang` country switchers.
- **Target ICP**: Strictly SMB / Mid-Market EU-exporting D2C brands and agile OEMs (Shopify, WooCommerce, Shoplazza, or mid-sized `.de`/`.eu` storefronts selling E-bikes, >2kWh balcony/home storage, or portable power stations).

## 5. Spec Accuracy (`llms.txt`)
- **Nov 2026 llmstxt.org v2.1 Compliance**: `llms.txt` generation MUST strictly follow the Nov 2026 `llmstxt.org` v2.1 specification:
  - `# Title`
  - `> Summary`
  - `Base URL:`
  - Relative links organized under descriptive `##` headings
  - **Never** generate `## Optional`
  - Sanitize `[`, `]`, `(`, `)`, and `#` against Markdown injection

## 6. Legal, Liability Boundary & QA Guardrail
- **BYOC + Self-Custody Escape Hatch Liability Boundary**: SiteReady AI operates strictly as a technical compliance compiler and edge mirror (supporting Customer `BYOC` CNAME routing and standalone Cloudflare Worker `.zip` Escape Hatch export), NOT as the statutory 10-year EU Economic Operator or legal custodian under Regulation (EU) 2023/1542.
- **Truthfulness**: Never fabricate WCAG scores, lab battery metrics (carbon footprint / recycled cobalt share must remain `null` with `missing_reason` if absent), or unverified URLs.
- **Legal & Coverage Disclaimer**: Explicitly state that automated DOM checks cover ~35% of machine-testable WCAG 2.2 AA rules and are not legal advice.
- **Test Integrity**: Never alter a failing Vitest assertion without printing the ground-truth verification first.

## 7. Fleet Preservation & License Purity
- **Fleet Freeze Hygiene**: Keep `baipiaoji.com` and `thedollscout` frozen in passive maintenance mode; preserve Cloudflare WAF bot-filtering hygiene across fleet touchpoints.
- **Allowed Licenses Only**: Only `MIT`, `Apache-2.0`, `ISC`, `BSD`, or unmodified `MPL-2.0` dependencies are allowed. Zero `GPL` or `AGPL` packages anywhere in the dependency tree.
