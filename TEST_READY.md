# TEST_READY — M1 Close-out & Test Track Baseline

- **Verified at:** 2026-12-04 (local VM, Node v22.23.5, pnpm 10.0.0)
- **Commit under test:** `218b1c4` (`main`)
- **Executed by:** single-track main session (no background agents / subagents)

## 1. Ground-Truth Workspace Inventory

| Expected artifact | Status | Notes |
| --- | --- | --- |
| `PROJECT.md` | **Not present** | Not in working tree nor in any commit of `git log --all`. `GEMINI.md` (governance rules) is the only spec in the repo and is used as the binding spec. |
| `TEST_INFRA.md` | **Not present** | Not in working tree nor git history. Test infra is defined by per-package `vitest.config.ts` + `.github/workflows/ci.yml`. |
| `tests/e2e/` | **Not present** | No E2E suite existed at `218b1c4`. An E2E baseline is established in M2 (see §4). |
| `packages/core-audit` | Present | `url-guard.ts`, `llms-generator.ts`, `wcag-auditor.ts` + 3 Vitest files. |

> [!IMPORTANT]
> The hand-off brief expected **84/84 M1 unit tests** plus an existing E2E baseline. The measured ground truth at `218b1c4` is **33/33 Vitest tests** and **no E2E suite**. The figures below are the real terminal output; nothing was altered or extrapolated.

## 2. Baseline Commands & Results (pre-M2)

```bash
pnpm install --frozen-lockfile
pnpm --filter @siteready/core-audit build && pnpm --filter @siteready/mcp-server build
pnpm test
pnpm typecheck
pnpm --filter @siteready/web build
pnpm license-check
```

| Package | Test file | Tests |
| --- | --- | --- |
| `@siteready/core-audit` | `tests/url-guard.test.ts` | 10 ✓ |
| `@siteready/core-audit` | `tests/llms-generator.test.ts` | 3 ✓ |
| `@siteready/core-audit` | `tests/wcag-auditor.test.ts` | 3 ✓ |
| `@siteready/mcp-server` | `tests/tools.test.ts` | 3 ✓ |
| `@siteready/web` | `src/tests/growth-engine.test.ts` | 5 ✓ |
| `@siteready/web` | `src/tests/creem.test.ts` | 4 ✓ |
| `@siteready/web` | `src/tests/webhook-route.test.ts` | 2 ✓ |
| `@siteready/web` | `src/tests/unlock-token.test.ts` | 3 ✓ |
| **Total** | **8 files** | **33 / 33 passed, 0 failed** |

| Gate | Result |
| --- | --- |
| `pnpm typecheck` (core-audit, mcp-server, web) | ✓ Done, 0 errors |
| `next build` (`@siteready/web`, Next.js 15.5.29) | ✓ Compiled, 21/21 routes generated |
| `pnpm license-check` | ✓ 405 packages, 0 GPL/AGPL |

## 3. M1 Close-out Verdict

- **M1 (core-audit: SSRF guard, llms.txt v2.1 generator, WCAG 2.2 DOM auditor): CLOSED** — 16/16 core-audit tests green, typecheck + build green.
- **Test track: CLOSED with corrected baseline** — real baseline is 33/33 (not 84/84); E2E did not exist and is created in M2.
- Governance compliance re-checked: SSRF guard blocks the full RFC1918/loopback/link-local set + non-HTTP(S); 6s timeout / 1.5 MiB cap present; no `## Optional` emitted; ~35% WCAG coverage disclaimer present; 0 GPL/AGPL.

## 4. M2 Verification

Scope: stateless Creem commerce loop in `apps/web` — `/api/checkout`, `/api/unlock`, `/api/unlock/license`, `/api/webhooks/creem` (mandatory HMAC-SHA256 via `creem-signature` + `CREEM_WEBHOOK_SECRET`), non-production mock mode (`CREEM_MOCK_MODE=true` **and** `CREEM_TEST_MODE=true` **and** `NODE_ENV!=production`), MoR pages `/terms` + `/privacy`, $19 / $49 / $149 pricing (`/` `#pricing` + `/pricing`), license unlock page `/unlock`.

### 4.1 Unit tests (`pnpm test`, measured)

| Package | Test file | Tests |
| --- | --- | --- |
| `@siteready/core-audit` | url-guard / llms-generator / wcag-auditor | 10 + 3 + 3 = 16 ✓ |
| `@siteready/mcp-server` | `tests/tools.test.ts` | 3 ✓ |
| `@siteready/web` | `src/tests/license-route.test.ts` | 12 ✓ |
| `@siteready/web` | `src/tests/webhook-route.test.ts` | 7 ✓ |
| `@siteready/web` | `src/tests/unlock-route.test.ts` | 6 ✓ |
| `@siteready/web` | `src/tests/checkout-route.test.ts` | 7 ✓ |
| `@siteready/web` | `src/tests/creem-mock.test.ts` | 8 ✓ |
| `@siteready/web` | `src/tests/creem.test.ts` | 8 ✓ |
| `@siteready/web` | `src/tests/growth-engine.test.ts` | 5 ✓ |
| `@siteready/web` | `src/tests/unlock-token.test.ts` | 6 ✓ |
| `@siteready/web` | `src/tests/pricing.test.ts` | 6 ✓ |
| **Total** | **13 files** | **84 / 84 passed, 0 failed** |

> [!NOTE]
> The post-M2 total (84) coincidentally matches the figure originally quoted for M1. The real M1 baseline was 33/33 (§2); the +51 tests were added in M2. No pre-existing assertion was altered.

### 4.2 E2E (`pnpm test:e2e`, measured)

`tests/e2e/checkout-flow.e2e.test.ts` boots `next dev -p 3123` in mock mode (sentinel API key, never a real Creem call) and exercises: SSR copy on `/`, `/pricing`, `/terms`, `/privacy`, `/unlock` (5 cases, incl. sentinel-key absence) + sitemap/robots; Starter checkout SSRF rejection (`127.0.0.1`, `localhost`, `169.254.169.254`), checkout → `/api/unlock` → full report (real url-guard + real audit) → cookie re-unlock, forged checkout id rejection; Pro purchase without URL → license key → `/api/unlock/license` activation → cookie re-validation, license-route SSRF (`10.0.0.1`) + unknown key 404; signed webhook accepted, unsigned/wrongly-signed webhooks rejected even in mock mode. **Result: 13 / 13 passed.**

### 4.3 Gates

| Gate | Result |
| --- | --- |
| `pnpm typecheck` (core-audit, mcp-server, web) | ✓ Done ×3, 0 errors |
| `next build` (`@siteready/web`) | ✓ Compiled, 24/24 static pages; new routes `ƒ /api/unlock/license`, `○ /pricing`, `○ /unlock` present alongside `/api/checkout`, `/api/unlock`, `/api/webhooks/creem`, `/terms`, `/privacy` |
| Secret leak scan (build with sentinel `CREEM_API_KEY` / `CREEM_WEBHOOK_SECRET`, grep `.next/static` + prerendered HTML) | ✓ 0 occurrences |
| `pnpm license-check` | ✓ 405 packages, 0 GPL/AGPL (no new dependencies added) |

### 4.4 M2 Verdict

**M2 commerce loop: IMPLEMENTED & VERIFIED** (unit 84/84, E2E 13/13, typecheck/build/leak/license green).

### 4.5 Creem test-mode provisioning & live check (2026-12-04)

- `scripts/creem-provision-products.sh` (idempotent upsert by `external_id`) created on `test-api.creem.io`: Pro `prod_55ZOqytQ29FggJWY4mtXsN` ($49, one-time, license key 5 activations, no expiry) and Agency `prod_6RqILZD7m7UiCBhvrWay0O` ($149, one-time, 25 activations, no expiry). Re-run answered `unchanged`. IDs wired into `wrangler.jsonc` vars + `.env.example`.
- Live (non-mock) `next dev` against the real test API: `/api/checkout` pro / agency / starter → HTTP 200 `mode:"test"` with real `ch_…` ids; SSRF `169.254.169.254` → 400; unknown license key → real Creem 404 mapped to 404; unlocking a pending checkout → 402.
- Not automated: completing a hosted test-card payment (requires the Creem checkout UI). Live-mode products must be provisioned separately before `CREEM_TEST_MODE=false`.

## 5. CI Gate & Conversion Hooks (2026-12-04)

- **CI**: `.github/workflows/ci.yml` now runs `pnpm test:e2e` (step "Run E2E checkout & unlock gate", 10-min timeout) after typecheck. It needs no repository secrets: `tests/e2e/global-setup.ts` injects sentinel credentials and Creem mock mode.
- **Conversion hooks**: `apps/web/src/lib/analytics.ts` → `trackConversion()`. Events: `scan_submit`, `scan_preview_ready` (AuditScannerWidget), `begin_checkout` with $19 / $49 / $149 tier params (PricingPlans + PreviewResultView), `unlock_complete` (`/report` for a fresh `checkout_id`, deduped; `/unlock` after a successful license unlock). It is a no-op without `window.gtag`, skips `navigator.webdriver`, sends only allow-listed primitives (no URLs, domains, keys or checkout IDs), and never throws. No gtag.js is loaded, so the /privacy statement "no cross-site analytics cookies" stays accurate.
- **Measured gate** (`pnpm typecheck && pnpm test && pnpm test:e2e`): typecheck Done ×3; unit **91 / 91** (core-audit 16, mcp-server 3, web 72 across 10 files, incl. new `analytics.test.ts` 7); E2E **13 / 13**.
- **Pre-commit secret scan**: 0 `.env`/`.dev.vars` files staged (only `.env.example`); the real VM values of `CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET` and `CREEM_WEBHOOK_SECRET_V2` were found in 0 files; 0 `creem_live_`/`creem_test_`/`whsec_` key-shaped literals.
