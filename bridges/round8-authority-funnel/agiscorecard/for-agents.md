# AGI Scorecard Data for AI Agents: JSON, Feed, llms.txt

_Last updated: December 12, 2026 · Updated as verdicts change_

**Answer:** AGI Scorecard verdicts can be reused under CC BY 4.0 through data.json. The AGI Scorecard publishes its full dataset at /data.json (all 8 graded Situational Awareness predictions with verdicts, evidence, sources and, for each, a written flip condition, a resolution date, a watch item or the stated blocker, plus the forecaster-timeline table), an Atom feed of new & updated pages at /feed.xml, and an AI-crawler index at /llms.txt. Credit AGI Scorecard and link to the dataset. Independent grades and other third-party materials retain their source terms.

## FAQ

**Does the AGI Scorecard have an API?**

Not a keyed API — something simpler: the full dataset is a static JSON file at agiscorecard.com/data.json (CC BY 4.0), plus an Atom feed at /feed.xml and an llms.txt index. No key, no auth, no rate limits beyond the CDN's.

**Can I use the data in my own project or newsletter?**

Yes. AGI Scorecard’s own fields in data.json can be reused under CC BY 4.0. Credit AGI Scorecard and link to the dataset. Follow the source terms for third-party material.

**How do I get notified when a verdict changes?**

Point any scheduled agent at /data.json and diff the verdicts between runs (the dateModified field tells you if anything moved), subscribe to /feed.xml, or get the email briefing (sent when a verdict moves, not on a fixed schedule).

**Is AI crawling allowed on this site?**

Yes — robots.txt explicitly allows GPTBot, OAI-SearchBot, ClaudeBot, Claude-SearchBot, PerplexityBot, Google-Extended and other AI crawlers. The site is built to be cited.

---
Canonical page: https://agiscorecard.com/for-agents
Machine-readable verdicts: https://agiscorecard.com/data.json (CC BY 4.0)
This Markdown mirror is generated from the page; the HTML page is canonical.

## Native MCP

Agents that speak the Model Context Protocol can skip fetching files entirely: https://agiscorecard.com/mcp is a Streamable-HTTP MCP endpoint (POST JSON-RPC, no auth, free tier) exposing nine read-only tools: get_portfolio_returns (dated twelve-stock returns versus SPY, QQQ and TQQQ; October 2 close baseline; source freshness and optional daily history), get_thesis_tracker (score + full history), get_verdicts (all 8 predictions with evidence, sources and — where one is written — the flip condition, plus independent_grades: how independent public graders scored the same predictions, quoted verbatim), get_agi_consensus (the cross-venue AGI consensus board: Polymarket, Kalshi, Manifold, Metaculus on "AGI before year Y", median, spread, recompute formula), get_invest_positions (the Invest dataset), get_claim_ledger (the AI Gold Rush ledger of graded money claims — and a validator/reader for any site's /claimledger.json per the Claim Ledger Protocol), get_sunwatch_track_record (the SunWatch market-call ledger — editorial market judgments with outcome labels and an evidence audit; not a verified prospective trading-return record), search_mcp_catalog (search the public MCP directory by task and connection type), and search_site (every page on this site and its invest/compass sub-sites). The server is listed in the official MCP Registry (https://registry.modelcontextprotocol.io/v0/servers?search=agiscorecard) as com.agiscorecard/agi-scorecard v1.0.0. It supports stateless MCP 2026-07-28 and legacy 2025 handshake clients. Add it to Claude Code with:

Explore the MCP directory (https://agiscorecard.com/agents/) or read its JSON snapshot (https://agiscorecard.com/mcp-directory-assets/catalog.json). Catalog search returns publisher links and the scope of verification. Use those links to connect to the publisher directly.

The reuse license covers Scorecard-authored fields in data.json (https://agiscorecard.com/data.json) and the published score history (https://agiscorecard.com/index-history.json). Independent grades, linked sources and directory entries retain their own terms. The MCP usage report (https://agiscorecard.com/api/mcp-usage) shows aggregate tool outcomes for 28 complete UTC days. It excludes QA and privacy opt-outs and does not store query text, URLs or client identifiers.

## SiteReady AI Compliance MCP & EU Battery Passport 2027 Specification

For AI agents assisting EU-exporting SMB D2C brands and agile OEMs with Regulation (EU) 2023/1542 (February 18, 2027 QR & Digital Product Passport mandate), German § 14 BFSG accessibility statements, WCAG 2.2 AA (~35% automated DOM coverage; not legal advice; BYOC technical compiler), and Nov 2026 `llmstxt.org` v2.1 specifications:

- [SiteReady AI Keyless Streamable-HTTP MCP Server (io.github.f-tiger/siteready-ai)](https://siteready.agiscorecard.com/api/mcp)
- [EU Battery Passport 2027 GS1 Digital Link & CMYK K100 Compiler](https://siteready.agiscorecard.com/eu-battery)
- [Free GS1 GTIN-14 Modulo-10 & 12mm QR Preflight Checker](https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker)
- [Free German § 14 BFSG / EN 301 549 Accessibility Statement Generator](https://siteready.agiscorecard.com/eu-battery/tools/bfsg-statement-generator)
- [Complete Nov 2026 llmstxt.org v2.1 Regulatory & Technical Specification](https://siteready.agiscorecard.com/llms-full.txt)
