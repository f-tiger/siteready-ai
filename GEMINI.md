# SiteReady AI — Repository Governance & Non-Negotiable Rules

These rules govern all architecture, implementation, security, testing, and dependency decisions in this repository. Every change MUST comply with all rules below without exception.

## 1. Architecture
- **100% Stateless TypeScript Monorepo**: Structured around `apps/web`, `packages/core-audit`, and `packages/mcp-server`.
- **Zero Databases**: Strictly no databases or stateful persistence layers (no Postgres, Prisma, SQLite, or Redis).

## 2. Payment Stack (Creem-Only Stateless Flow)
- **Endpoints**: Use Creem exclusively:
  - `https://test-api.creem.io` when `CREEM_TEST_MODE=true`
  - `https://api.creem.io` in production
- **Authentication**: Authenticate strictly server-side via the `x-api-key` header. `CREEM_API_KEY` must **NEVER** be exposed to client bundles, browser storage, or client-accessible environment variables.
- **Webhook Verification**: Verify all incoming webhooks via HMAC-SHA256 using the `creem-signature` header and `CREEM_WEBHOOK_SECRET`.

## 3. Security
- **SSRF & Outbound Scan Protection**: Every outbound URL scan MUST pass through `url-guard.ts`, blocking:
  - `localhost`
  - `127.0.0.0/8`
  - `10.0.0.0/8`
  - `172.16.0.0/12`
  - `192.168.0.0/16`
  - `169.254.0.0/16`
  - All non-HTTP(S) schemes
- **Resource Limits**: Enforce a strict `6s` request timeout and `1.5MB` maximum HTML body size on every outbound scan.

## 4. Spec Accuracy (`llms.txt`)
- **Nov 2026 llmstxt.org v2.1 Compliance**: `llms.txt` generation MUST strictly follow the Nov 2026 `llmstxt.org` v2.1 specification:
  - `# Title`
  - `> Summary`
  - `Base URL:`
  - Relative links organized under descriptive `##` headings
  - **Never** generate `## Optional`
  - Sanitize `[`, `]`, `(`, `)`, and `#` against Markdown injection

## 5. Legal & QA Guardrail
- **Truthfulness**: Never fabricate WCAG scores or unverified URLs.
- **Legal & Coverage Disclaimer**: Explicitly state that automated DOM checks cover ~35% of machine-testable WCAG 2.2 AA rules and are not legal advice.
- **Test Integrity**: Never alter a failing Vitest assertion without printing the ground-truth verification first.

## 6. License Purity
- **Allowed Licenses Only**: Only `MIT`, `Apache-2.0`, `ISC`, `BSD`, or unmodified `MPL-2.0` dependencies are allowed.
- **Prohibited Licenses**: Zero `GPL` or `AGPL` packages anywhere in the dependency tree.
