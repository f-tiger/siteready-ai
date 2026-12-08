---
name: siteready-audit
license: MIT
description: "Audit any public HTTP or HTTPS website for AI-search discoverability (Nov 2026 llmstxt.org v2.1 llms.txt and pricing.md) and deterministic WCAG 2.2 AA HTML DOM accessibility checks (~35% machine-testable rule coverage). Use when checking AI SEO or GEO readiness, generating sanitized llms.txt files, or catching European Accessibility Act (EAA) and WCAG 2.2 DOM regressions before launch."
---

# SiteReady AI — `llms.txt` v2.1 & WCAG 2.2 AA DOM Readiness Skill

SPDX-License-Identifier: MIT

Use this skill to verify that a public website can be cleanly crawled and cited by AI search engines (ChatGPT Search, Perplexity, Claude) and passes core deterministic WCAG 2.2 AA HTML DOM checks without fabricating legal compliance scores.

## Scope & Truthfulness Guardrails

1. **Deterministic DOM Boundary**: Automated HTML DOM checks evaluate 6 machine-testable WCAG 2.2 AA rules (`html-lang` 3.1.1, `img-alt` 1.1.1, `heading-hierarchy` 1.3.1 and 2.4.6, `form-labels` 1.3.1 and 3.3.2, `landmark-roles` 1.3.1 and 2.4.1, `link-text` 2.4.4). Always state that automated DOM checks cover **~35% of machine-testable WCAG 2.2 AA criteria** and are **not legal advice** or a substitute for assistive-technology manual testing.
2. **Nov 2026 `llmstxt.org` v2.1 Specification**:
   - Required header order: `# Title`, `> Summary`, `Base URL: https://example.com`.
   - Group verified same-origin relative links under descriptive `##` headings (for example `## Documentation`, `## Pricing`, `## Core Pages`).
   - **Never** emit the deprecated `## Optional` section.
   - Escape `[`, `]`, `(`, `)`, and `#` inside link titles and strip control characters to prevent Markdown and prompt injection.
3. **SSRF & Public-URL Safety**: Only audit public `http://` or `https://` URLs authorized by the user. Never scan loopback hosts, RFC1918 private networks, or cloud metadata endpoints.

## Workflow

### Step 1: Connect or Call the Keyless Remote MCP (Preferred, Zero Install)

If your host supports Streamable-HTTP MCP (`https://siteready.agiscorecard.com/api/mcp`), call its 3 tools directly:
- `audit_site_readiness` (`{ "url": "https://your-site.com" }`): Returns the 6-check WCAG 2.2 AA DOM breakdown, sample findings, and `llms.txt` link summary.
- `preview_llms_txt` (`{ "url": "https://your-site.com" }`): Returns an injection-sanitized Nov 2026 `llms.txt` v2.1 preview and section inventory.
- `get_fix_pack_options` (`{ "url": "https://your-site.com" }`): Returns prefilled one-time Fix-Pack export options (`$9.90` Starter Snapshot, `$29` Indie Pro for 5 domains, `$99` Agency for 25 domains) and structured `/pricing.md`.

Quick setup if not yet configured:

```bash
claude mcp add --transport http siteready https://siteready.agiscorecard.com/api/mcp
```

### Step 2: Check Agent-Readable Discovery Files

For any production marketing or SaaS site, verify three root endpoints:
1. `robots.txt` — Confirm search discovery bots (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`) are allowed rather than blocked by WAF rules.
2. `/llms.txt` — Must follow Nov 2026 v2.1 format (`# Title`, `> Summary`, `Base URL:`, descriptive `##` sections, relative links, zero `## Optional`).
3. `/pricing.md` (if commercial) — Plain Markdown table of free limits and paid tiers so autonomous buying agents do not skip JavaScript-gated pricing pages.

### Step 3: Remediate & Re-Verify

- Apply concrete HTML fixes in the user's codebase (`<html lang="...">`, `<main>` landmark, explicit `<label>` or `aria-label` on controls, single `<h1>` without skipped heading levels, descriptive link text instead of `"click here"`, meaningful `alt` attributes).
- Share the public live scorecard `https://siteready.agiscorecard.com/check/<domain>` or prefilled scanner `https://siteready.agiscorecard.com/?url=https%3A%2F%2F<domain>` when the user wants a full downloadable `llms.txt` + IDE Fix-Pack or post-deploy verification badge.
