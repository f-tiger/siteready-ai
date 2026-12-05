# SiteReady AI — Autonomous Growth & Live Web Benchmark Digest

- **Generated At**: 2026-12-05T21:19:44.997Z
- **Live Product**: https://siteready.agiscorecard.com
- **Public Benchmark Index**: https://siteready.agiscorecard.com/benchmarks
- **RSS Syndication Feed**: https://siteready.agiscorecard.com/feed.xml

> Disclaimer: Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and do not constitute legal advice or a complete accessibility conformance audit. Manual testing with assistive technologies is required for full compliance.

## 1. Ground-Truth Benchmark Telemetry (12 Public Sites Scanned)

- **Sites passing all 6 automated WCAG 2.2 AA DOM checks**: **4/12** (33%)
- **Sites missing a native `/llms.txt` file**: **6/12** (50%)
- **Total automated DOM errors detected**: **24** errors & **9** warnings

| Domain | WCAG Automated Passed | Errors | Warnings | Verified Links | Native `/llms.txt` | Public Scorecard |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| `siteready.agiscorecard.com` | 6/6 | 0 | 0 | 15 | Yes | [Live Scorecard](https://siteready.agiscorecard.com/check/siteready.agiscorecard.com) |
| `example.com` | 4/6 | 2 | 1 | 0 | No | [Live Scorecard](https://siteready.agiscorecard.com/check/example.com) |
| `www.iana.org` | 4/6 | 2 | 0 | 19 | No | [Live Scorecard](https://siteready.agiscorecard.com/check/www.iana.org) |
| `www.w3.org` | 5/6 | 1 | 0 | 62 | No | [Live Scorecard](https://siteready.agiscorecard.com/check/www.w3.org) |
| `developer.mozilla.org` | 5/6 | 1 | 0 | 111 | No | [Live Scorecard](https://siteready.agiscorecard.com/check/developer.mozilla.org) |
| `nodejs.org` | 5/6 | 7 | 0 | 11 | Yes | [Live Scorecard](https://siteready.agiscorecard.com/check/nodejs.org) |
| `www.python.org` | 6/6 | 0 | 6 | 63 | No | [Live Scorecard](https://siteready.agiscorecard.com/check/www.python.org) |
| `astro.build` | 6/6 | 0 | 0 | 53 | No | [Live Scorecard](https://siteready.agiscorecard.com/check/astro.build) |
| `vite.dev` | 4/6 | 4 | 0 | 7 | Yes | [Live Scorecard](https://siteready.agiscorecard.com/check/vite.dev) |
| `react.dev` | 4/6 | 6 | 1 | 21 | Yes | [Live Scorecard](https://siteready.agiscorecard.com/check/react.dev) |
| `svelte.dev` | 6/6 | 0 | 1 | 11 | Yes | [Live Scorecard](https://siteready.agiscorecard.com/check/svelte.dev) |
| `hono.dev` | 5/6 | 1 | 0 | 2 | Yes (legacy `## Optional`) | [Live Scorecard](https://siteready.agiscorecard.com/check/hono.dev) |

---

## 2. Ready-to-Publish Data Posts (Auto-Generated from Ground-Truth Telemetry)

### X (Twitter) / Bluesky Data Thread
```text
We ran deterministic, stateless DOM & AI-readiness audits across 12 major web & developer sites today:

• 50% still don't serve a native /llms.txt (or still use deprecated "## Optional" sections)
• Only 33% passed all 6 automated WCAG 2.2 AA DOM checks (24 errors, 9 warnings)

Test any public URL free (zero DB, SSRF-guarded):
https://siteready.agiscorecard.com

Live benchmark leaderboard:
https://siteready.agiscorecard.com/benchmarks
```

### Hacker News (`Show HN`) Submission
```text
Title: Show HN: SiteReady AI – Stateless llms.txt (v2.1) & WCAG 2.2 DOM Auditor on Cloudflare Workers

Body:
Hi HN, we built SiteReady AI (https://siteready.agiscorecard.com), a 100% stateless TypeScript web utility and MCP server running on Cloudflare Workers with zero databases.

What it does:
1. Fetches any public HTTP(S) page through a strict SSRF guard (blocks RFC1918/loopback/metadata IPs, 6s timeout, 1.5MB cap).
2. Generates a sanitized Nov 2026 llmstxt.org v2.1 llms.txt file (strictly relative same-origin links under descriptive ## headings, escaping Markdown injection vectors, never emitting deprecated ## Optional).
3. Runs 6 deterministic WCAG 2.2 AA DOM checks (html-lang, img-alt, heading-hierarchy, form-labels, landmark-roles, link-text) — explicitly stating ~35% automated rule coverage rather than fabricating fake "100% ADA compliant" scores.
4. Ships an open-source MCP server (@siteready/mcp-server) so Cursor / Claude Code can audit pages directly.

Live benchmarks across 12 reference sites: https://siteready.agiscorecard.com/benchmarks
Source repo: https://github.com/f-tiger/siteready-ai
```

### Reddit (`r/webdev` / `r/SideProject` / `r/SEO`) Post
```text
Title: Audited 12 popular developer & web sites for Nov 2026 llms.txt v2.1 + automated WCAG 2.2 AA DOM rules — 50% lack native llms.txt [Open-Source Core + Free Tool]

We built a zero-database, stateless scanner on Cloudflare Workers that checks any public URL for:
- Sanitized Nov 2026 llmstxt.org v2.1 llms.txt generation
- 6 deterministic WCAG 2.2 AA DOM checks (~35% automated coverage; transparent, no fake compliance claims)
- Embeddable live README SVG badges (https://siteready.agiscorecard.com/api/badge?url=https://example.com)

Try the free preview or browse the live scorecards: https://siteready.agiscorecard.com/benchmarks
```
