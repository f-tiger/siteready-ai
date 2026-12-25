---
name: chrome-auto-browse-ai-shopping
license: MIT
description: "Audit and remediate Shopify, WooCommerce, and EU D2C storefronts for Chrome Auto Browse multi-step checkout execution, Chrome slash (/) shopping tab comparison Skills, Google Universal Cart GTIN-14 Product JSON-LD, Nov 2026 llmstxt.org v2.1 llms.txt discovery, and Google Sheets =AI() 3,000-cell EU Battery Passport supplier triage."
---

# SiteReady AI — Chrome Auto Browse, Universal Cart & Google Sheets `=AI()` Readiness Skill

SPDX-License-Identifier: MIT

Use this skill when making e-commerce storefronts (Shopify, WooCommerce, Shopware, Next.js) executable by agentic browsers (**auto browse in Gemini in Chrome**), side-by-side **Chrome `/` Skills** tab comparisons, **Google Universal Cart / AI Mode**, and **Google Sheets `=AI()`** B2B supplier compliance triage.

## Guardrails & Truthfulness Boundaries

1. **Deterministic DOM Boundary (~35% Automated Coverage)**: Automated HTML DOM checks evaluate machine-testable WCAG 2.2 AA rules (`html-lang`, `img-alt`, `heading-hierarchy`, `form-labels`, `landmark-roles`, `link-text`). Always state that automated DOM checks cover **~35% of machine-testable WCAG 2.2 AA criteria** and are **not legal advice** (`Keine Rechtsberatung`).
2. **SSRF & Public-URL Safety**: Only scan public `http://` or `https://` URLs authorized by the user. Never fetch loopback hosts, RFC1918 private networks, or cloud metadata addresses.
3. **Nov 2026 `llmstxt.org` v2.1 Purity**: Require `# Title`, `> Summary`, `Base URL:`, and sanitized relative links under descriptive `##` headings — **never** emit deprecated `## Optional`.

## Workflow

### Step 1: Run Live Zero-Key MCP Diagnostics (`io.github.f-tiger/siteready-ai`)

Call `https://siteready.agiscorecard.com/api/mcp` (`claude mcp add --transport http siteready https://siteready.agiscorecard.com/api/mcp`) or query `GET https://siteready.agiscorecard.com/api/public/audit-json?url=<encoded_url>`:

1. **`audit_site_readiness`**: Verify that variant selectors, quantity inputs, add-to-cart buttons, and consent modals expose explicit accessible names (`<label for>`, `aria-label`, semantic `<button>`) so Chrome Auto Browse multi-step tasks never stall on unnamed icon controls.
2. **`preview_llms_txt`**: Verify root `/llms.txt` v2.1 and Markdown (`.md`) spec mirrors so Chrome `/` Skills extract exact Wh/kWh capacity, warranty, and return fees during side-by-side tab comparisons instead of failing on untagged PDFs.

### Step 2: Verify Google Universal Cart & AI Mode Product Schema

Check initial server-rendered HTML (without client-only JS hydration) for:
- `robots.txt` allowing search discovery bots (`OAI-SearchBot`, `Google-Extended`, `PerplexityBot`, `Claude-SearchBot`) on public product routes while keeping `/api/*` rate-limited.
- `Schema.org/Product` JSON-LD containing nested `offers` (`price`, `priceCurrency`, `availability`) and valid Modulo-10 `gtin13` / `gtin14`.
- For EU battery-powered products (LMT E-bikes with **zero `2 kWh` exemption** by `2027-02-18`, balcony/home storage `> 2 kWh`, portable power stations), verify cookie-free GS1 Digital Link `/01/{gtin14}/21/{serial}` or `/10/{batch}` readiness (`0` `Set-Cookie`, `0` GA4/pixel scripts per TDDDG § 25).

### Step 3: Batch Triage Up to 3,000 Supplier or Client Rows in Google Sheets `=AI()`

- Import `templates/google-sheets/eu-battery-supplier-ai-audit-3000.csv` (or fetch `https://siteready.agiscorecard.com/api/public/sheets-ai-template`) into Google Sheets.
- Use `=AI(H2)` with Fill with Gemini to evaluate up to 3,000 supplier SKUs or agency client domains with cell-level web citations referencing `https://siteready.agiscorecard.com/benchmark` and `https://siteready.agiscorecard.com/chrome-auto-browse-readiness`.
