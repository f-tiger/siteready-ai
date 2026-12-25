# December 2026 EU SMB & Open-Source Web AI-Readiness, WCAG 2.2 AA & EU Battery DPP Cohort Dataset (`n=273`)

> **Live Diagnostic (Free, No Login):** Test any `.de`, `.at`, `.nl`, or `.eu` Shopify/WooCommerce store for `/01/` GS1 Digital Link DPP routing and BFSG DOM readiness -> **[https://www.siteready-eu.com/](https://www.siteready-eu.com/)**

**License:** [Creative Commons Attribution 4.0 International (CC-BY-4.0)](https://creativecommons.org/licenses/by/4.0/)  
**Captured (UTC):** `2026-12-20T13:18:56.555Z`  
**Files:**
- [`eu-273-aggregate-2026.json`](./eu-273-aggregate-2026.json) — Strictly de-identified CC-BY-4.0 aggregate percentiles, 2026-12-28 regulatory timeline split (active BFSG § 14 & EU AI Act Art. 50 vs. 2027-02-18 EU Battery DPP), and 6 vertical/platform sub-benchmark links
- [`eu-smb-ai-readiness-2026-12.csv`](./eu-smb-ai-readiness-2026-12.csv) — 273 rows, 28 columns (RFC 4180 CSV, zero formula-injection prefixes)
- [`eu-smb-ai-readiness-2026-12.json`](./eu-smb-ai-readiness-2026-12.json) — Machine-readable summary, platform breakdowns, methodology, sample limitations & all 273 records
- [`eu-battery-dpp-2027-02-18-annex-xiii-readiness.csv`](./eu-battery-dpp-2027-02-18-annex-xiii-readiness.csv) & [`eu-battery-dpp-2027-02-18-annex-xiii-readiness.json`](./eu-battery-dpp-2027-02-18-annex-xiii-readiness.json) — 24 statutory Regulation (EU) 2023/1542 Annex XIII / Annex VI, GS1 Digital Link (`01`/`21`/`10`), CMYK K100 QR, and TDDDG § 25 zero-cookie gates ahead of the `2027-02-18` mandatory enforcement deadline
- **Live de-identified aggregate benchmark & sub-benchmarks:** https://siteready.agiscorecard.com/benchmark (`/benchmark/ebike-lmt`, `/benchmark/balcony-solar-ess`, `/benchmark/portable-power`, `/benchmark/shopify-eu`, `/benchmark/woocommerce-eu`, `/benchmark/ai-act-art50-bfsg`)
- **63 Trilingual (DE / EN / 中文) EU Battery DPP, BFSG & AI-Readiness Playbooks Hub:** https://siteready.agiscorecard.com/eu-battery/guides
- **Live OSS mirror & interactive index:** https://siteready.agiscorecard.com/benchmarks

---

## Shopify EU Battery Passport QR Code 2027

Across **124 reachable EU Shopify SMB storefronts** in our `n=273` cohort, **0/124 (`0.0%`)** exposed a live GS1 Digital Link `/01/{gtin14}/(21|10)/` Battery Passport endpoint, while **115/124 (`92.7%`)** served only auto-generated Shopify UCP boilerplate on `/llms.txt`. Run a live pre-CNY check at [https://www.siteready-eu.com/](https://www.siteready-eu.com/).

## WooCommerce EU Batterieverordnung 2027 GS1 Digital Link

Across **22 reachable EU WooCommerce storefronts**, only **11/22 (`50.0%`)** exposed any `/llms.txt`, **1/22 (`4.5%`)** passed all 6 deterministic WCAG 2.2 AA DOM checks, and **0/22 (`0.0%`)** served a zero-cookie `/01/` GS1 Digital Link route compliant with Regulation (EU) 2023/1542 & TDDDG § 25. Note: EU Dec 2026 guidance defers carbon-footprint passport display (Row 17) and delays supply-chain due diligence to Aug 2027, so existing specs suffice to lock print-ready CMYK K100 QR codes before the Feb 18, 2027 customs cutoff.

## EN 301 549 BFSG Online-Shop Check

Only **22/202 (`10.9%`)** EU SMB storefronts included a German § 14 BFSG accessibility statement link, and only **11/202 (`5.4%`)** passed all 6 automated DOM checks (`18.25` average errors per store). All 3 storefronts using 3rd-party JS overlay widgets still failed deterministic DOM checks. Check your domain at [https://www.siteready-eu.com/](https://www.siteready-eu.com/).

---

## Headline Empirical Findings (`n=273` Reachable Endpoints)

| Measured Signal | All Endpoints (`n=273`) | EU SMB Stores (`n=202`, anonymized) | Public OSS Docs (`n=71`) |
| --- | ---: | ---: | ---: |
| Native `/llms.txt` present (any Markdown format) | 180/273 (`65.9%`) | 144/202 (`71.3%`) | 36/71 (`50.7%`) |
| ↳ Auto-generated Shopify UCP boilerplate (`# Agent Instructions`) | 115/273 (`42.1%`) | **115/202 (`56.9%`)** | 0/71 (`0.0%`) |
| ↳ Non-boilerplate / custom `/llms.txt` | 65/273 (`23.8%`) | 29/202 (`14.4%`) | 36/71 (`50.7%`) |
| Missing `/llms.txt` (incl. 404/non-native 200/timeout) | 93/273 (`34.1%`) | 58/202 (`28.7%`) | 35/71 (`49.3%`) |
| ↳ Returned HTTP `200` on `/llms.txt` but not native Markdown | 8/273 (`2.9%`) | 4/202 (`2.0%`) | 4/71 (`5.6%`) |
| **Strict Nov 2026 `llms.txt` v2.1 pass** (`>`, `Base URL:`, no `## Optional`) | **0/273 (`0.0%`)** | **0/202 (`0.0%`)** | **0/71 (`0.0%`)** |
| Contains deprecated `## Optional` heading | 12/273 (`4.4%`) | 4/202 (`2.0%`) | **8/71 (`11.3%`)** |
| **Live GS1 `/01/{gtin14}/(21\|10)/` EU Battery DPP link** | **0/273 (`0.0%`)** | **0/202 (`0.0%`)** | 0/71 (`0.0%`) |
| German § 14 BFSG accessibility statement link | 22/273 (`8.1%`) | 22/202 (`10.9%`) | 0/71 (`0.0%`) |
| Passed all 6 automated WCAG 2.2 AA DOM checks (`0` errors) | 38/273 (`13.9%`) | **11/202 (`5.4%`)** | 27/71 (`38.0%`) |
| Total deterministic DOM errors (avg/endpoint) | 4,134 (`15.14`) | 3,686 (`18.25`) | 448 (`6.31`) |
| 3rd-party JS overlay widget detected (still failed DOM checks) | 3/3 failed | 3/3 failed | 0 |

### EU SMB Storefront Breakdown by Commerce Stack (`n=202`)

Platform auto-generators mask the gap between Shopify and non-Shopify stores ahead of Google AI Mode (`UCP`) and ChatGPT Shopping (`ACP`):

| Platform Stack | Stores | Native `/llms.txt` | Shopify UCP Boilerplate | Deprecated `## Optional` | Perfect 6/6 WCAG DOM | Avg DOM Errors | § 14 BFSG Link |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `shopify` | 124 | 123/124 (`99.2%`) | **115/124 (`92.7%`)** | 1 | 8/124 (`6.5%`) | 20.92 | 10/124 (`8.1%`) |
| `woocommerce` | 22 | 11/22 (`50.0%`) | 0/22 (`0.0%`) | 2 | 1/22 (`4.5%`) | 13.14 | 1/22 (`4.5%`) |
| `custom-smb` | 56 | 10/56 (`17.9%`) | 0/56 (`0.0%`) | 1 | 2/56 (`3.6%`) | 14.34 | 11/56 (`19.6%`) |

Among the **78 non-Shopify EU SMB storefronts** (`woocommerce` + `custom-smb`), only **21/78 (`26.9%`)** expose any native `/llms.txt`, and **0/78 (`0.0%`)** serve a valid Nov 2026 `llms.txt` v2.1 manifest.

### Deterministic WCAG 2.2 AA DOM Failure Rates (`6` Rules)

| Rule ID | All (`n=273`) | EU SMB (`n=202`) | OSS Docs (`n=71`) |
| --- | ---: | ---: | ---: |
| `link-text` | 175/273 (`64.1%`) | 151/202 (`74.8%`) | 24/71 (`33.8%`) |
| `heading-hierarchy` | 142/273 (`52.0%`) | 125/202 (`61.9%`) | 17/71 (`23.9%`) |
| `img-alt` | 98/273 (`35.9%`) | 90/202 (`44.6%`) | 8/71 (`11.3%`) |
| `form-labels` | 87/273 (`31.9%`) | 78/202 (`38.6%`) | 9/71 (`12.7%`) |
| `landmark-roles` | 48/273 (`17.6%`) | 32/202 (`15.8%`) | 16/71 (`22.5%`) |
| `html-lang` | 16/273 (`5.9%`) | 10/202 (`5.0%`) | 6/71 (`8.5%`) |

### EU Battery Product Vertical Tags (`eu_smb_storefront`, multi-label)

- `LMT_EBIKE` (zero 2 kWh exemption under Reg. (EU) 2023/1542 Art. 77): **140** storefronts
- `INDUSTRIAL_OVER_2KWH` (>2 kWh home/balcony/industrial storage): **94** storefronts
- `PORTABLE_UNDER_2KWH`: **42** storefronts
- `unclassified`: **25** storefronts

### Public OSS Docs Shipping Deprecated `## Optional` in `/llms.txt` (`8/71`)

Developers maintaining these public documentation sites can verify live status via `/check/<domain>`:

- `hono.dev/` ([live check](https://siteready.agiscorecard.com/check/hono.dev))
- `trpc.io/` ([live check](https://siteready.agiscorecard.com/check/trpc.io))
- `bun.sh/` ([live check](https://siteready.agiscorecard.com/check/bun.sh))
- `www.solidjs.com/` ([live check](https://siteready.agiscorecard.com/check/www.solidjs.com))
- `tanstack.com/` ([live check](https://siteready.agiscorecard.com/check/tanstack.com))
- `rollupjs.org/` ([live check](https://siteready.agiscorecard.com/check/rollupjs.org))
- `webpack.js.org/` ([live check](https://siteready.agiscorecard.com/check/webpack.js.org))
- `preactjs.com/` ([live check](https://siteready.agiscorecard.com/check/preactjs.com))

---

## Methodology & Anonymization

1. **Candidate Funnel (`327 -> 273`)**: `327` candidate endpoints were evaluated (`249` SMB storefront candidates, `72` public OSS documentation candidates, `6` enterprise Negative-ICP canary domains). `24` were automatically excluded pre-audit (`6` enterprise denylist hits + `18` multinationals with `>15` `hreflang` country switchers). `30` were unreachable, WAF-blocked, parked, or timed out within `6s`. **`273` active reachable endpoints** were deterministically audited (`202` EU SMB + `71` OSS docs).
2. **SSRF-Guarded Stateless Scanning**: Every outbound HTTP check uses hop-by-hop redirect validation, blocks private/loopback/link-local RFC 1918 & cloud metadata IPs and non-HTTP(S) schemes, enforces a `6s` timeout, and aborts streaming bodies above `1.5 MiB`.
3. **Anonymization & Negative ICP Hygiene**:
   - All `202` EU SMB storefront records are anonymized (`record_id`: `eu-smb-001`..`eu-smb-202`, `site_ref`: `anonymized_eu_smb`). Zero SMB merchant domains, URLs, HTML titles, email addresses, or phone numbers are included.
   - Public OSS documentation records (`oss-001`..`oss-071`) retain public `host/path` references so findings are independently reproducible.
   - Raw scanner fallback label `custom-smb` on the `71` OSS rows is normalized to `oss_docs` in this mirror so OSS docs are never grouped with SMB storefronts.
4. **Zero Fabricated Metrics**: Every value reflects raw deterministic HTTP/DOM probe output captured on `2026-12-20 UTC`.

## Honest Sample Limitations

- **273 audited endpoints span 272 unique domains**: `pydantic.dev` was sampled at both `/` (`6/6` WCAG DOM checks passed, `0` errors) and `/docs/` (`4/6` passed, `5` errors), so the `oss_docs` cohort contains `71` URLs across `70` unique domains.
- **Unreachable exclusions**: `30` of `327` evaluated candidates were unreachable, WAF-blocked, parked, or timed out within `6s` and are excluded from the `n=273` denominator.
- **Cross-sectional snapshot**: Measurements were captured on `2026-12-20 UTC`; target sites may have updated `/llms.txt`, BFSG statements, or DPP routes since then.
- **Automated DOM subset (~35%)**: The 6 deterministic DOM rules (`img-alt`, `heading-hierarchy`, `form-labels`, `link-text`, `landmark-roles`, `html-lang`) cover approximately 35% of machine-testable WCAG 2.2 AA rules and do not evaluate keyboard traps, screen-reader semantics, or computed visual contrast.
- **Observational overlay finding (`n=3`)**: Only `3` EU SMB storefronts exposed detected 3rd-party JS overlay widgets (`digiacces`: 2, `eye-able`: 1); while `3/3` still failed deterministic DOM checks, `n=3` is observational, not a causal estimate.
- **SSR HTML scope**: GS1 Digital Link (`/01/{gtin14}/(21|10)/`) and German § 14 BFSG link checks inspect initial SSR HTML only; links injected solely by client-side JS or printed exclusively on physical packaging inserts are not captured.

---

## Reproduce on Your Own Site (Zero npm Required)

Run the same MIT checks via [SiteReady AI GitHub Marketplace Action](https://github.com/marketplace/actions/siteready-ai-llms-txt-v2-1-wcag-2-2-aa-eu-battery-dpp-audit):

```yaml
- uses: f-tiger/siteready-ai@v1
  with:
    url: https://your-store.example
    require_llms_txt: "true"
    fail_on_wcag_errors: "true"
    sarif_file: "siteready-results.sarif"
```

---

## Canonical Links & How to Cite

- **Live Benchmarks & Dataset Index:** https://siteready.agiscorecard.com/benchmarks
- **WooCommerce & Non-Shopify AI Shopping Rescue (`UCP`/`ACP`):** https://siteready.agiscorecard.com/woocommerce-ai-shopping-rescue
- **EU Battery Passport (Reg. (EU) 2023/1542, deadline 2027-02-18):** https://siteready.agiscorecard.com/eu-battery
- **German § 14 BFSG DOM Checker:** https://siteready.agiscorecard.com/bfsg-accessibility-checker
- **Instant Domain Scorecard Pattern:** https://siteready.agiscorecard.com/check/<domain> (example: [siteready.agiscorecard.com](https://siteready.agiscorecard.com/check/siteready.agiscorecard.com) · [nodejs.org](https://siteready.agiscorecard.com/check/nodejs.org))
- **Shopify OS 2.0 & `<8 KB` WooCommerce Kit:** https://github.com/f-tiger/shopify-woocommerce-eu-battery-dpp

```bibtex
@dataset{siteready_eu_smb_2026_12,
  title     = {December 2026 EU SMB and Open-Source Web AI-Readiness, WCAG 2.2 AA and EU Battery DPP Cohort Study (n=273)},
  author    = {{SiteReady AI (AGI Scorecard)}},
  year      = {2026},
  month     = {12},
  url       = {https://siteready.agiscorecard.com/benchmarks},
  note      = {CC-BY-4.0 dataset mirror: https://github.com/f-tiger/siteready-ai/tree/main/benchmarks}
}
```

> **Disclaimers**: Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and do not constitute legal advice or a complete accessibility conformance audit. Manual testing with assistive technologies is required for full compliance. SiteReady AI operates strictly as a technical compliance compiler and edge mirror (supporting Customer BYOC CNAME routing and standalone Cloudflare Worker `.zip` Escape Hatch export), NOT as the statutory 10-year EU Economic Operator under Regulation (EU) 2023/1542.
