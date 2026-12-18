#!/usr/bin/env node
/**
 * SiteReady AI — Zero-API Public Community Intent Radar (`tools/gtm/scan-community-intent.mjs`)
 *
 * Strictly confined to CLI `tools/gtm/` (never imported by `apps/web/**`).
 * ZERO commercial Reddit API lock-in and ZERO automated posting (read-only radar for human digest).
 *
 * Pipeline:
 * 1. Queries public Reddit RSS/Atom feeds (`r/Balkonkraftwerk`, `r/ebikes`, `r/shopify`, `r/ecommerce`)
 *    and optional public SERP/forum JSON (`source` in `'REDDIT_RSS' | 'SERP_FORUM'`), with deterministic
 *    offline fixture threads in `--dry-run` and injectable `fetchFn` / `rawFeeds` for tests.
 * 2. Unconditionally blocks any thread mentioning or promoting Negative ICP giants (`ecoflow`, `anker`,
 *    `ankersolix`, `sigenergy`, `思格`, `jackery`, `bluetti`, `zendure`, `tesla`, `byd`, `huawei`, etc.).
 * 3. Scores remaining threads (`intent_score` integer `0..100`) into `intent_category`:
 *    - `'EU_BATTERY_DPP'` (Regulation (EU) 2023/1542, Batteriepass, QR, GS1 Digital Link, CMYK)
 *    - `'BFSG_OVERLAY'` (BFSG, EAA, Barrierefreiheit, WCAG 2.2 AA, UserWay/accessiBe/EqualWeb/Nagish)
 *    - `'AI_SHOPPING_GEO'` (ChatGPT Shopping, OAI-SearchBot, PerplexityBot, `llms.txt`, Product GTIN JSON-LD)
 * 4. Generates a peer-engineering, non-promotional `draft_reply_hint` and persists threads with
 *    `intent_score >= 40` into `options.db` (`gtm_community_radar` from `0005_compounding_flywheel.sql`)
 *    and/or remotely via `POST ${baseUrl}/api/internal/gtm-telemetry` (`action: "upsert_community_radar"`).
 */

import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

try {
  dns.setDefaultResultOrder("ipv4first");
  if (typeof net.setDefaultAutoSelectFamily === "function") {
    net.setDefaultAutoSelectFamily(false);
  }
} catch {
  // Ignore if unsupported in custom runtime
}
import {
  ENTERPRISE_DENYLIST,
  checkEnterpriseDenylistSync,
} from "../siteready-lead-radar/qualify-smb-target.mjs";

export const MIN_PERSIST_INTENT_SCORE = 40;
const DEFAULT_FEED_TIMEOUT_MS = 6_000;
const MAX_FEED_BYTES = 1_048_576; // 1 MiB cap per RSS feed

const USER_AGENT =
  "SiteReadyAI-CommunityIntentRadar/1.0 (+https://siteready.agiscorecard.com; read-only public RSS digest)";

export const DEFAULT_REDDIT_RSS_FEEDS = Object.freeze([
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/Balkonkraftwerk",
    url: "https://www.reddit.com/r/Balkonkraftwerk/new.rss",
  },
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/ebikes",
    url: "https://www.reddit.com/r/ebikes/new.rss",
  },
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/shopify",
    url: "https://www.reddit.com/r/shopify/new.rss",
  },
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/ecommerce",
    url: "https://www.reddit.com/r/ecommerce/new.rss",
  },
]);

export const DEFAULT_SERP_FORUM_FEEDS = Object.freeze([
  {
    source: "SERP_FORUM",
    subreddit_or_site: "hn/eu-battery-dpp",
    url: "https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=15&query=%22Digital%20Product%20Passport%22",
  },
  {
    source: "SERP_FORUM",
    subreddit_or_site: "hn/eaa-bfsg-wcag",
    url: "https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=15&query=%22European%20Accessibility%20Act%22",
  },
  {
    source: "SERP_FORUM",
    subreddit_or_site: "hn/wcag-overlay",
    url: "https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=15&query=accessiBe",
  },
  {
    source: "SERP_FORUM",
    subreddit_or_site: "hn/ai-shopping-llms",
    url: "https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=15&query=llms.txt",
  },
  {
    source: "SERP_FORUM",
    subreddit_or_site: "hn/userway-overlay-breach",
    url: "https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=15&query=UserWay",
  },
  {
    source: "SERP_FORUM",
    subreddit_or_site: "hn/bfsg-accessibility",
    url: "https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=15&query=BFSG",
  },
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/accessibility",
    url: "https://www.reddit.com/r/accessibility/new.rss",
  },
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/webdev",
    url: "https://www.reddit.com/r/webdev/new.rss",
  },
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/LegaladviceGerman",
    url: "https://www.reddit.com/r/LegaladviceGerman/new.rss",
  },
]);

/**
 * Deterministic offline `--dry-run` feeds covering all 3 intent categories, a low-intent noise post,
 * and Negative ICP giant traps (`EcoFlow`, `Anker Solix`, `Sigenergy / 思格`) to verify filtering.
 */
export const BUILTIN_DRY_RUN_COMMUNITY_FEEDS = Object.freeze([
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/Balkonkraftwerk",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>newest submissions : Balkonkraftwerk</title>
  <entry>
    <id>t3_r6dpp01</id>
    <title>EU Batterieverordnung 2023/1542 Batteriepass QR-Code Pflicht ab 2027 für 2.56 kWh Speicher — GS1 Digital Link?</title>
    <link href="https://www.reddit.com/r/Balkonkraftwerk/comments/r6dpp01/eu_batterieverordnung_2023_1542_batteriepass_qr/" />
    <updated>2026-12-11T08:15:00Z</updated>
    <content type="html">&lt;p&gt;Wir importieren als kleiner D2C-Händler eigene 51.2V LiFePO4 Balkonspeicher. Wie setzt ihr den EU-Batteriepass (VO (EU) 2023/1542) und den GS1 Digital Link QR-Code für Karton-Druckplatten vor CNY um?&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>t3_r6trap01</id>
    <title>EcoFlow Stream Ultra vs Anker Solix Solarbank 2 Pro und Sigenergy 思格 Erfahrungen?</title>
    <link href="https://www.reddit.com/r/Balkonkraftwerk/comments/r6trap01/ecoflow_vs_anker_solix_sigenergy/" />
    <updated>2026-12-11T08:10:00Z</updated>
    <content type="html">&lt;p&gt;Überlege zwischen EcoFlow, Bluetti, Jackery oder Zendure für meinen Balkon.&lt;/p&gt;</content>
  </entry>
</feed>`,
  },
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/shopify",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>newest submissions : shopify</title>
  <entry>
    <id>t3_r6bfsg02</id>
    <title>German BFSG / EAA accessibility audit: Are UserWay or accessiBe overlay widgets enough or Abmahnung risk?</title>
    <link href="https://www.reddit.com/r/shopify/comments/r6bfsg02/german_bfsg_eaa_accessibility_userway_accessibe/" />
    <updated>2026-12-11T09:05:00Z</updated>
    <content type="html">&lt;p&gt;Our German Shopify e-bike store currently pays $490/yr for an EqualWeb / UserWay overlay widget, but our WCAG 2.2 AA Barrierefreiheit check still flags missing form labels and cookie modal focus traps. What native alternative works?&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>t3_r6noise01</id>
    <title>Which thermal shipping label printer do you use for DHL parcels?</title>
    <link href="https://www.reddit.com/r/shopify/comments/r6noise01/thermal_shipping_label_printer/" />
    <updated>2026-12-11T09:00:00Z</updated>
    <content type="html">&lt;p&gt;Looking for a 4x6 USB thermal printer for daily warehouse fulfillment.&lt;/p&gt;</content>
  </entry>
</feed>`,
  },
  {
    source: "REDDIT_RSS",
    subreddit_or_site: "r/ecommerce",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>newest submissions : ecommerce</title>
  <entry>
    <id>t3_r6geo03</id>
    <title>ChatGPT Shopping &amp; Perplexity not showing our products — OAI-SearchBot robots.txt, GTIN JSON-LD, and llms.txt?</title>
    <link href="https://www.reddit.com/r/ecommerce/comments/r6geo03/chatgpt_shopping_oai_searchbot_llms_txt_gtin/" />
    <updated>2026-12-11T09:40:00Z</updated>
    <content type="html">&lt;p&gt;We noticed our robots.txt blocked GPTBot and OAI-SearchBot, and our Schema.org Product JSON-LD is missing gtin13 and offers availability. Has anyone tested llms.txt for AI shopping discovery?&lt;/p&gt;</content>
  </entry>
</feed>`,
  },
  {
    source: "SERP_FORUM",
    subreddit_or_site: "photovoltaikforum.com",
    items: [
      {
        thread_id: "serp_pvf_dpp_2027",
        title: "CE-Konformitätserklärung & EU-Batteriepass (VO 2023/1542) für Eigenmarken-Heimspeicher >2kWh",
        url: "https://www.photovoltaikforum.com/thread/241902-eu-batteriepass-2023-1542-gs1-qr",
        body: "Welche Pflichtfelder aus Anhang VI und XIII müssen über den QR-Code ohne Tracking-Cookies abrufbar sein?",
        discovered_at: "2026-12-11T10:00:00.000Z",
      },
    ],
  },
]);

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const NEGATIVE_ICP_BRAND_REGEXES = ENTERPRISE_DENYLIST.blocked_brand_tokens.map((rawToken) => {
  const token = String(rawToken || "").trim().toLowerCase();
  if (/[^\x00-\x7f]/.test(token)) {
    // CJK token (e.g. `思格`)
    return { token, re: new RegExp(escapeRegex(token), "i") };
  }
  if (token === "specialized") {
    // Match Specialized Bicycle brand references without false-blocking generic lowercase adjective "specialized tools"
    return {
      token,
      re: /\bspecialized(?:\.(?:com|de|eu)|\s+(?:turbo|levo|como|vado|ebikes?|e-bikes?|bicycles?|bikes?))\b/i,
    };
  }
  if (token === "catl" || token === "byd") {
    return { token, re: new RegExp(`\\b${escapeRegex(token)}\\b`, "i") };
  }
  const pattern = escapeRegex(token).replace(/\\-/g, "[-\\s]?");
  return { token, re: new RegExp(`\\b${pattern}\\b`, "i") };
});

const NEGATIVE_ICP_DOMAIN_SUBSTRINGS = ENTERPRISE_DENYLIST.blocked_domains.map((d) =>
  String(d).toLowerCase()
);

function decodeXmlEntities(text) {
  return String(text || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&amp;/gi, "&");
}

function stripTagsToPlainText(raw) {
  return decodeXmlEntities(raw)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractXmlTagContent(block, tagNames) {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
    const m = block.match(re);
    if (m && m[1] !== undefined) {
      return m[1].trim();
    }
  }
  return "";
}

function extractEntryUrl(block) {
  // Atom `<link rel="alternate" href="..." />` or `<link href="..." />`
  for (const m of block.matchAll(/<link\b([^>]*?)\/?>/gi)) {
    const attrs = m[1] || "";
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (hrefMatch && hrefMatch[1]) {
      const relMatch = attrs.match(/\brel\s*=\s*["']([^"']+)["']/i);
      if (!relMatch || relMatch[1].toLowerCase() === "alternate") {
        return decodeXmlEntities(hrefMatch[1].trim());
      }
    }
  }
  // RSS 2.0 `<link>https://...</link>`
  const textLink = extractXmlTagContent(block, ["link", "guid"]);
  if (textLink && /^https?:\/\//i.test(decodeXmlEntities(textLink))) {
    return decodeXmlEntities(textLink.trim());
  }
  return "";
}

function inferSubredditOrSite(url, fallbackSubredditOrSite) {
  if (url) {
    const subMatch = String(url).match(/reddit\.com\/(r\/[A-Za-z0-9_]+)/i);
    if (subMatch) return subMatch[1];
    if (!fallbackSubredditOrSite) {
      try {
        return new URL(url).hostname.replace(/^www\./i, "");
      } catch {
        // ignore
      }
    }
  }
  return String(fallbackSubredditOrSite || "community").trim();
}

function buildDeterministicThreadId(source, rawId, url) {
  const prefix = source === "SERP_FORUM" ? "serp" : "reddit";
  const cleanId = String(rawId || "").trim();
  if (cleanId && /^[A-Za-z0-9_:-]{3,80}$/.test(cleanId) && !cleanId.startsWith("http")) {
    const slug = cleanId.replace(/[^A-Za-z0-9_-]/g, "_");
    return slug.startsWith(`${prefix}_`) ? slug : `${prefix}_${slug}`;
  }
  const digest = crypto
    .createHash("sha256")
    .update(`${source}:${url || cleanId}`)
    .digest("hex")
    .slice(0, 16);
  return `${prefix}_${digest}`;
}

/**
 * Parses an Atom (`<entry>`) or RSS 2.0 (`<item>`) XML feed string into raw community thread objects.
 *
 * @param {string} xmlText
 * @param {{ source?: 'REDDIT_RSS' | 'SERP_FORUM'; subreddit_or_site?: string }} [meta]
 */
export function parseRssOrAtomFeed(xmlText, meta = {}) {
  const rawXml = String(xmlText || "");
  if (!rawXml.trim()) return [];

  const source = meta.source === "SERP_FORUM" ? "SERP_FORUM" : "REDDIT_RSS";
  const blocks = [];

  for (const m of rawXml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    blocks.push(m[1]);
  }
  if (blocks.length === 0) {
    for (const m of rawXml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
      blocks.push(m[1]);
    }
  }

  const parsedEntries = [];
  for (const block of blocks) {
    const rawId = stripTagsToPlainText(extractXmlTagContent(block, ["id", "guid"]));
    const title = stripTagsToPlainText(extractXmlTagContent(block, ["title"]));
    const url = extractEntryUrl(block);
    const body = stripTagsToPlainText(
      extractXmlTagContent(block, ["content", "description", "summary", "content:encoded"])
    );
    const publishedRaw = stripTagsToPlainText(
      extractXmlTagContent(block, ["updated", "published", "pubDate", "dc:date"])
    );

    if (!title || !url) continue;

    let discoveredAt = null;
    if (publishedRaw) {
      const ts = Date.parse(publishedRaw);
      if (Number.isFinite(ts)) {
        discoveredAt = new Date(ts).toISOString();
      }
    }

    const subredditOrSite = inferSubredditOrSite(url, meta.subreddit_or_site);
    parsedEntries.push({
      thread_id: buildDeterministicThreadId(source, rawId, url),
      source,
      subreddit_or_site: subredditOrSite,
      title,
      url,
      body,
      discovered_at: discoveredAt,
    });
  }

  return parsedEntries;
}

/**
 * Checks whether a community thread mentions, asks about, or promotes any Negative ICP giant
 * (`ecoflow`, `anker`, `ankersolix`, `sigenergy`, `思格`, `jackery`, `bluetti`, `zendure`, `tesla`, `byd`, `huawei`, etc.).
 *
 * @param {{ title?: string; body?: string; url?: string; subreddit_or_site?: string }} thread
 * @returns {{ blocked: boolean; matchedRule: string | null }}
 */
export function isNegativeIcpCommunityThread(thread) {
  const title = String(thread?.title || "");
  const body = String(thread?.body || "");
  const url = String(thread?.url || "");
  const site = String(thread?.subreddit_or_site || "");
  const combined = `${title}\n${body}\n${url}\n${site}`;
  const combinedLower = combined.toLowerCase();

  if (url) {
    const urlDeny = checkEnterpriseDenylistSync(url);
    if (urlDeny.blocked && urlDeny.reason === "enterprise_denylist") {
      return {
        blocked: true,
        matchedRule: urlDeny.matchedRule || "enterprise_url",
      };
    }
  }

  for (const domain of NEGATIVE_ICP_DOMAIN_SUBSTRINGS) {
    if (combinedLower.includes(domain)) {
      return {
        blocked: true,
        matchedRule: `domain:${domain}`,
      };
    }
  }

  for (const { token, re } of NEGATIVE_ICP_BRAND_REGEXES) {
    if (re.test(combined)) {
      return {
        blocked: true,
        matchedRule: `brand_token:${token}`,
      };
    }
  }

  return {
    blocked: false,
    matchedRule: null,
  };
}

const DPP_RULES = [
  { re: /\b2023\/1542\b/i, points: 50 },
  { re: /\bbatteriepass(?:es|pflicht)?\b|\bbattery\s+passport\b/i, points: 48 },
  { re: /\bdigital(?:er)?\s+produktpass\b|\bdigital\s+product\s+passport\b/i, points: 44 },
  { re: /\bbatterieverordnung\b|\beu\s+battery\s+regulation\b/i, points: 42 },
  { re: /\bgs1\s+digital\s+link\b|\bgs1\b[\s\S]{0,40}\b(?:qr|gtin|01\/)/i, points: 36 },
  { re: /\b(?:annex|anhang)\s+(?:vi|xiii)\b/i, points: 24 },
  { re: /\bce[-\s]?konformit(?:ä|ae)t|\beu[-\s]?konformit(?:ä|ae)tserkl(?:ä|ae)rung|\bdeclaration\s+of\s+conformity\b/i, points: 24 },
  { re: /\bqr[-\s]?code\b[\s\S]{0,60}\b(?:akku|batterie|battery|speicher|lifepo4|ebike|e-bike|balkonkraftwerk)\b/i, points: 32 },
  { re: /\b(?:akku|batterie|battery|speicher|lifepo4|ebike|e-bike)\b[\s\S]{0,60}\b(?:qr[-\s]?code|dpp)\b/i, points: 30 },
  { re: /\bcmyk\b|\bdruckplatte|\btypenschild|\bnameplate\b/i, points: 14 },
];

const BFSG_OVERLAY_RULES = [
  { re: /\bbfsg\b|\bbarrierefreiheitsst(?:ä|ae)rkungsgesetz\b/i, points: 48 },
  { re: /\b(?:accessibe|acsbapp|userway|equalweb|nagish)\b/i, points: 48 },
  { re: /\beuropean\s+accessibility\s+act\b|\beaa\b[\s\S]{0,40}\b(?:accessibility|wcag|shopify|store|ecommerce|compliance|2025|2026)\b/i, points: 40 },
  { re: /\bbarrierefrei(?:heit|er|e)?\b/i, points: 36 },
  { re: /\baccessibility\s+overlay\b|\boverlay\s+widget\b/i, points: 40 },
  { re: /\bwcag\s*2\.[12]\b|\bwcag\b/i, points: 30 },
  { re: /\ben\s*301\s*549\b|\bbitv\b/i, points: 26 },
  { re: /\babmahnung\b[\s\S]{0,50}\b(?:barrierefrei|bfsg|wcag|shop|online[-\s]?shop)\b/i, points: 28 },
  { re: /\bfocus\s+trap\b|\baria-label\b|\bscreen\s*reader\b/i, points: 16 },
];

const AI_SHOPPING_GEO_RULES = [
  { re: /\boai-searchbot\b/i, points: 50 },
  { re: /\bllms\.txt\b|\bllmstxt\b/i, points: 50 },
  { re: /\bchatgpt\s+shopping\b|\bperplexity\s+shopping\b|\bai\s+shopping\b/i, points: 46 },
  { re: /\b(?:perplexitybot|claudebot|gptbot)\b/i, points: 38 },
  { re: /\brobots\.txt\b[\s\S]{0,60}\b(?:chatgpt|openai|perplexity|claude|ai|bot|crawler)\b/i, points: 32 },
  { re: /\b(?:json-ld|schema\.org)\b[\s\S]{0,70}\b(?:gtin|gtin13|gtin14|offers|product|chatgpt|perplexity|ai)\b/i, points: 32 },
  { re: /\bgenerative\s+engine\s+optimization\b|\b(?:aeo|geo)\b[\s\S]{0,40}\b(?:shopify|ecommerce|product|feed|citations?)\b/i, points: 28 },
];

const QUESTION_INTENT_RE =
  /\?|\b(?:how\s+do|how\s+to|anyone|recommend|alternative|wie\s+setzt|hat\s+jemand|erfahrung(?:en)?|pflicht|brauch(?:t|en)\s+man|welch(?:e|er|es)|compliant|compliance|audit|help)\b/i;

function evaluateCategoryRuleSet(rules, title, combined) {
  let rawScore = 0;
  let titleHits = 0;
  for (const rule of rules) {
    if (rule.re.test(combined)) {
      rawScore += rule.points;
      if (rule.re.test(title)) {
        titleHits += 1;
      }
    }
  }
  if (rawScore > 0 && titleHits > 0) {
    rawScore += Math.min(14, titleHits * 7);
  }
  return rawScore;
}

/**
 * Generates a helpful, strictly non-promotional technical peer-engineering pointer (`draft_reply_hint`).
 *
 * @param {'EU_BATTERY_DPP' | 'BFSG_OVERLAY' | 'AI_SHOPPING_GEO'} intentCategory
 * @param {{ title?: string; subreddit_or_site?: string }} [thread]
 * @returns {string}
 */
export function buildDraftReplyHint(intentCategory, thread = {}) {
  const isGerman =
    /r\/Balkonkraftwerk|\.de\b|photovoltaikforum|batteriepass|barrierefrei|bfsg|konformit/i.test(
      `${thread?.subreddit_or_site || ""} ${thread?.title || ""}`
    );

  if (intentCategory === "EU_BATTERY_DPP") {
    return isGerman
      ? "Technischer Hinweis zu VO (EU) 2023/1542: Statische Druckplattendaten von dynamischen Feldern trennen — QR-Code als GS1 Digital Link (/01/{14-stellige GTIN}/21/{Seriennr.} bzw. /10/{Charge}) in reinem CMYK K100 (0/0/0/1) Vektorformat anlegen und die Zielroute strikt ohne Tracking-Cookies/Drittskripte ausliefern, damit Karton- & Typenschild-Druckplatten stabil bleiben, während DoC- und Laborwerte nachgepflegt werden."
      : "Peer engineering pointer for Regulation (EU) 2023/1542: Decouple physical packaging plates from mutable lab records by encoding a GS1 Digital Link URI (/01/{14-digit GTIN}/21/{serial} or /10/{batch}) as an ISO/IEC 18004 pure CMYK K100 (0 0 0 1) vector QR resolving to a cookie-free statutory endpoint, so pre-shipment carton plates stay valid while Annex VI/XIII fields mature.";
  }

  if (intentCategory === "BFSG_OVERLAY") {
    return isGerman
      ? "Technischer Hinweis zum BFSG / EN 301 549: Laufzeit-JS-Overlays (UserWay, accessiBe, EqualWeb) beheben keine fehlenden nativen DOM-Labels im initialen HTML und scheitern oft an Tastaturfokus-Fallen im Cookie-Banner (~300 KB Zusatzskript). Besser direkt im Theme korrigieren: aria-label an Icon-Buttons, explizite <label for>-Verknüpfungen an Formularen, ESC/Tab-Fokusführung im Consent-Modal sowie eine maschinenlesbare Barrierefreiheitserklärung."
      : "Peer engineering pointer on BFSG / EAA compliance: Runtime JS overlay widgets (UserWay, accessiBe, EqualWeb) mutate the DOM post-hydration without fixing underlying SSR markup or cookie-modal keyboard focus traps, while adding ~300KB third-party script weight. Patch theme templates directly: add explicit <label for> bindings, aria-label on icon buttons, WCAG 2.2 AA focus management in modals, and a statutory accessibility statement.";
  }

  return isGerman
    ? "Technischer Hinweis für AI-Shopping-Indexierung: In /robots.txt explizit Allow: / für OAI-SearchBot und PerplexityBot setzen (unabhängig von Trainings-Crawlern), im Produkt-Template vollständiges Schema.org Product JSON-LD inkl. offers (price, priceCurrency, availability) sowie gtin13/gtin14 ausspielen und unter /llms.txt eine strukturierte Markdown-Übersicht der kanonischen Produktspezifikationen bereitstellen."
    : "Peer engineering pointer for AI Shopping / GEO discovery: Verify /robots.txt explicitly permits OAI-SearchBot and PerplexityBot on product paths, ensure server-rendered Schema.org Product JSON-LD includes nested offers (price, priceCurrency, availability) plus valid gtin13/gtin14 identifiers, and publish a clean /llms.txt index linking canonical technical spec sheets.";
}

/**
 * Scores a public community thread (`intent_score` integer `0..100`) and classifies `intent_category`.
 *
 * @param {{ title?: string; body?: string; subreddit_or_site?: string; url?: string }} thread
 * @returns {{
 *   intent_category: 'EU_BATTERY_DPP' | 'BFSG_OVERLAY' | 'AI_SHOPPING_GEO';
 *   intent_score: number;
 *   category_scores: {
 *     EU_BATTERY_DPP: number;
 *     BFSG_OVERLAY: number;
 *     AI_SHOPPING_GEO: number;
 *   };
 *   draft_reply_hint: string;
 * }}
 */
export function scoreCommunityThreadIntent(thread) {
  const title = String(thread?.title || "");
  const body = String(thread?.body || "");
  const combined = `${title}\n${body}`;

  const dppRaw = evaluateCategoryRuleSet(DPP_RULES, title, combined);
  const bfsgRaw = evaluateCategoryRuleSet(BFSG_OVERLAY_RULES, title, combined);
  const geoRaw = evaluateCategoryRuleSet(AI_SHOPPING_GEO_RULES, title, combined);

  /** @type {'EU_BATTERY_DPP' | 'BFSG_OVERLAY' | 'AI_SHOPPING_GEO'} */
  let winningCategory = "EU_BATTERY_DPP";
  let winningRaw = dppRaw;

  if (bfsgRaw > winningRaw) {
    winningCategory = "BFSG_OVERLAY";
    winningRaw = bfsgRaw;
  }
  if (geoRaw > winningRaw) {
    winningCategory = "AI_SHOPPING_GEO";
    winningRaw = geoRaw;
  }

  let finalScore = winningRaw;
  if (finalScore > 0 && QUESTION_INTENT_RE.test(combined)) {
    finalScore += 10;
  }

  const clampedScore = Math.max(0, Math.min(100, Math.round(finalScore)));

  return {
    intent_category: winningCategory,
    intent_score: clampedScore,
    category_scores: {
      EU_BATTERY_DPP: Math.min(100, Math.round(dppRaw)),
      BFSG_OVERLAY: Math.min(100, Math.round(bfsgRaw)),
      AI_SHOPPING_GEO: Math.min(100, Math.round(geoRaw)),
    },
    draft_reply_hint: buildDraftReplyHint(winningCategory, thread),
  };
}

async function readBoundedFeedText(response, maxBytes = MAX_FEED_BYTES) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          const keep = value.subarray(0, Math.max(0, value.byteLength - (total - maxBytes)));
          if (keep.byteLength > 0) chunks.push(keep);
          await reader.cancel().catch(() => undefined);
          break;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

async function runPreparedStatement(db, sql, params) {
  const targetDb = db?.sqlite && typeof db.prepare !== "function" ? db.sqlite : db;
  const stmt = targetDb.prepare(sql);
  if (typeof stmt.bind === "function") {
    return await stmt.bind(...params).run();
  }
  return stmt.run(...params);
}

/**
 * Upserts qualified community intent threads (`intent_score >= 40`) into SQLite / Cloudflare D1
 * `gtm_community_radar` (`0005_compounding_flywheel.sql`), preserving `surfaced_in_digest` on conflict.
 *
 * @param {any} db
 * @param {Array<{
 *   thread_id: string;
 *   source: 'REDDIT_RSS' | 'SERP_FORUM';
 *   subreddit_or_site: string;
 *   title: string;
 *   url: string;
 *   intent_category: 'EU_BATTERY_DPP' | 'BFSG_OVERLAY' | 'AI_SHOPPING_GEO';
 *   intent_score: number;
 *   draft_reply_hint: string;
 *   surfaced_in_digest?: number;
 *   discovered_at?: string;
 * }>} threads
 * @param {string} [nowIso]
 */
export async function persistCommunityRadarThreadsInDb(db, threads, nowIso = new Date().toISOString()) {
  if (!db || !Array.isArray(threads) || threads.length === 0) {
    return 0;
  }

  const upsertSql = `
    INSERT INTO gtm_community_radar (
      thread_id,
      source,
      subreddit_or_site,
      title,
      url,
      intent_category,
      intent_score,
      draft_reply_hint,
      surfaced_in_digest,
      discovered_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(thread_id) DO UPDATE SET
      source = excluded.source,
      subreddit_or_site = excluded.subreddit_or_site,
      title = excluded.title,
      url = excluded.url,
      intent_category = excluded.intent_category,
      intent_score = excluded.intent_score,
      draft_reply_hint = excluded.draft_reply_hint
  `;

  let persisted = 0;
  for (const t of threads) {
    // Defense-in-depth Negative ICP check before writing to DB
    if (isNegativeIcpCommunityThread(t).blocked) continue;

    await runPreparedStatement(db, upsertSql, [
      String(t.thread_id),
      t.source === "SERP_FORUM" ? "SERP_FORUM" : "REDDIT_RSS",
      String(t.subreddit_or_site || "community"),
      String(t.title),
      String(t.url),
      t.intent_category,
      Math.max(0, Math.min(100, Math.round(Number(t.intent_score) || 0))),
      String(t.draft_reply_hint),
      t.surfaced_in_digest === 1 ? 1 : 0,
      String(t.discovered_at || nowIso),
    ]);
    persisted += 1;
  }

  return persisted;
}

function normalizeRawFeedCollection(rawFeeds, defaultNowIso) {
  const entries = [];
  if (!rawFeeds) return entries;

  const feedArray = Array.isArray(rawFeeds)
    ? rawFeeds
    : typeof rawFeeds === "object"
      ? Object.entries(rawFeeds).map(([key, val]) =>
          typeof val === "string"
            ? { source: "REDDIT_RSS", subreddit_or_site: key, xml: val }
            : { subreddit_or_site: key, ...val }
        )
      : [];

  for (const feed of feedArray) {
    if (!feed) continue;
    if (typeof feed === "string") {
      entries.push(...parseRssOrAtomFeed(feed, { source: "REDDIT_RSS" }));
      continue;
    }

    const source = feed.source === "SERP_FORUM" ? "SERP_FORUM" : "REDDIT_RSS";
    const siteLabel =
      feed.subreddit_or_site || feed.subreddit || feed.site || (source === "SERP_FORUM" ? "serp-forum" : "r/community");

    if (typeof feed.xml === "string") {
      entries.push(
        ...parseRssOrAtomFeed(feed.xml, {
          source,
          subreddit_or_site: siteLabel,
        })
      );
    }

    const items = Array.isArray(feed.items)
      ? feed.items
      : Array.isArray(feed.threads)
        ? feed.threads
        : !feed.xml && feed.title && feed.url
          ? [feed]
          : [];

    for (const item of items) {
      if (!item?.title || !item?.url) continue;
      const itemSource = item.source === "REDDIT_RSS" || item.source === "SERP_FORUM" ? item.source : source;
      const itemSite = inferSubredditOrSite(
        item.url,
        item.subreddit_or_site || item.subreddit || item.site || siteLabel
      );
      entries.push({
        thread_id: buildDeterministicThreadId(
          itemSource,
          item.thread_id || item.id || item.guid || "",
          item.url
        ),
        source: itemSource,
        subreddit_or_site: itemSite,
        title: stripTagsToPlainText(item.title),
        url: String(item.url).trim(),
        body: stripTagsToPlainText(item.body || item.snippet || item.description || item.content || ""),
        discovered_at: item.discovered_at || defaultNowIso,
      });
    }
  }

  return entries;
}

/**
 * Main community intent scanner entrypoint.
 *
 * @param {{
 *   dryRun?: boolean;
 *   sync?: boolean;
 *   minScore?: number;
 *   limit?: number;
 *   nowIso?: string;
 *   db?: any;
 *   fetchFn?: typeof fetch;
 *   syncFetchFn?: typeof fetch;
 *   rawFeeds?: any;
 *   serpItems?: Array<Record<string, any>>;
 *   serpJsonPath?: string;
 *   feeds?: Array<{ source?: 'REDDIT_RSS' | 'SERP_FORUM'; subreddit_or_site: string; url: string }>;
 *   baseUrl?: string;
 *   prodBaseUrl?: string;
 *   gtmAdminToken?: string;
 *   timeoutMs?: number;
 *   outPath?: string;
 * }} [options]
 */
export async function scanCommunityIntent(options = {}) {
  const startedAt = performance.now();
  const dryRun = Boolean(options.dryRun);
  const sync = Boolean(options.sync);
  const minScore =
    Number.isFinite(Number(options.minScore)) && Number(options.minScore) >= 0
      ? Math.min(100, Math.round(Number(options.minScore)))
      : MIN_PERSIST_INTENT_SCORE;
  const maxThreads =
    Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(100, Math.floor(Number(options.limit)))
      : 30;
  const nowIso = options.nowIso || new Date().toISOString();
  const timeoutMs = Math.min(10_000, Math.max(250, Number(options.timeoutMs) || DEFAULT_FEED_TIMEOUT_MS));

  const candidateItems = [];
  const feedErrors = [];

  if (options.rawFeeds !== undefined) {
    candidateItems.push(...normalizeRawFeedCollection(options.rawFeeds, nowIso));
  } else if (dryRun && !options.fetchFn) {
    candidateItems.push(...normalizeRawFeedCollection(BUILTIN_DRY_RUN_COMMUNITY_FEEDS, nowIso));
  } else {
    const fetchFn = options.fetchFn ?? globalThis.fetch;
    const feedsToQuery =
      Array.isArray(options.feeds) && options.feeds.length > 0
        ? options.feeds
        : !options.fetchFn && options.includeSerpFeeds !== false
          ? [...DEFAULT_REDDIT_RSS_FEEDS, ...DEFAULT_SERP_FORUM_FEEDS]
          : DEFAULT_REDDIT_RSS_FEEDS;

    const settled = await Promise.allSettled(
      feedsToQuery.map(async (feedDef) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetchFn(feedDef.url, {
            method: "GET",
            signal: controller.signal,
            headers: {
              Accept: "application/atom+xml,application/rss+xml,application/xml,text/xml,application/json;q=0.8,*/*;q=0.1",
              "User-Agent": USER_AGENT,
            },
          });
          if (!res.ok) {
            feedErrors.push({
              url: feedDef.url,
              status: res.status,
              error: `HTTP ${res.status}`,
            });
            return [];
          }
          const rawBody = await readBoundedFeedText(res);
          const trimmed = rawBody.trim();
          if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            const parsedJson = JSON.parse(trimmed);
            const items = Array.isArray(parsedJson)
              ? parsedJson
              : Array.isArray(parsedJson?.items)
                ? parsedJson.items
                : Array.isArray(parsedJson?.threads)
                  ? parsedJson.threads
                  : Array.isArray(parsedJson?.hits)
                    ? parsedJson.hits
                        .filter((h) => h && (h.title || h.story_title))
                        .map((h) => ({
                          thread_id: `hn_${String(h.objectID || "")}`,
                          title: String(h.title || h.story_title || ""),
                          url: String(
                            h.url ||
                              h.story_url ||
                              `https://news.ycombinator.com/item?id=${encodeURIComponent(String(h.objectID || ""))}`
                          ),
                          body: String(h.story_text || h.comment_text || ""),
                          discovered_at: h.created_at || nowIso,
                        }))
                    : [];
            return normalizeRawFeedCollection(
              [
                {
                  source: feedDef.source === "SERP_FORUM" ? "SERP_FORUM" : "REDDIT_RSS",
                  subreddit_or_site: feedDef.subreddit_or_site,
                  items,
                },
              ],
              nowIso
            );
          }
          return parseRssOrAtomFeed(rawBody, {
            source: feedDef.source === "SERP_FORUM" ? "SERP_FORUM" : "REDDIT_RSS",
            subreddit_or_site: feedDef.subreddit_or_site,
          });
        } catch (err) {
          feedErrors.push({
            url: feedDef.url,
            status: 0,
            error: err instanceof Error ? err.message : String(err),
          });
          return [];
        } finally {
          clearTimeout(timer);
        }
      })
    );

    for (const entry of settled) {
      if (entry.status === "fulfilled" && Array.isArray(entry.value)) {
        candidateItems.push(...entry.value);
      }
    }
  }

  if (Array.isArray(options.serpItems) && options.serpItems.length > 0) {
    candidateItems.push(
      ...normalizeRawFeedCollection(
        [{ source: "SERP_FORUM", subreddit_or_site: "serp-forum", items: options.serpItems }],
        nowIso
      )
    );
  }

  if (options.serpJsonPath) {
    const resolvedSerp = path.resolve(options.serpJsonPath);
    if (fs.existsSync(resolvedSerp)) {
      const parsed = JSON.parse(fs.readFileSync(resolvedSerp, "utf8"));
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.items)
          ? parsed.items
          : Array.isArray(parsed?.threads)
            ? parsed.threads
            : [];
      candidateItems.push(
        ...normalizeRawFeedCollection(
          [{ source: "SERP_FORUM", subreddit_or_site: "serp-forum", items }],
          nowIso
        )
      );
    }
  }

  const seenUrls = new Set();
  const seenIds = new Set();
  const blockedNegativeIcp = [];
  const evaluatedThreads = [];

  for (const rawThread of candidateItems) {
    const cleanUrl = String(rawThread.url || "").trim();
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) continue;
    if (seenUrls.has(cleanUrl) || seenIds.has(rawThread.thread_id)) continue;
    seenUrls.add(cleanUrl);
    seenIds.add(rawThread.thread_id);

    // Unconditional Negative ICP giant filter FIRST
    const negCheck = isNegativeIcpCommunityThread(rawThread);
    if (negCheck.blocked) {
      blockedNegativeIcp.push({
        thread_id: rawThread.thread_id,
        title: rawThread.title,
        url: cleanUrl,
        matchedRule: negCheck.matchedRule,
      });
      continue;
    }

    const scored = scoreCommunityThreadIntent(rawThread);
    evaluatedThreads.push({
      thread_id: rawThread.thread_id,
      source: rawThread.source === "SERP_FORUM" ? "SERP_FORUM" : "REDDIT_RSS",
      subreddit_or_site: rawThread.subreddit_or_site,
      title: rawThread.title,
      url: cleanUrl,
      intent_category: scored.intent_category,
      intent_score: scored.intent_score,
      draft_reply_hint: scored.draft_reply_hint,
      surfaced_in_digest: 0,
      discovered_at: rawThread.discovered_at || nowIso,
    });
  }

  evaluatedThreads.sort(
    (a, b) => b.intent_score - a.intent_score || a.thread_id.localeCompare(b.thread_id)
  );

  const qualifiedThreads = evaluatedThreads
    .filter((t) => t.intent_score >= minScore)
    .slice(0, maxThreads);

  let persistedDbCount = 0;
  if (options.db && qualifiedThreads.length > 0) {
    persistedDbCount = await persistCommunityRadarThreadsInDb(
      options.db,
      qualifiedThreads,
      nowIso
    );
  }

  let syncResult = {
    attempted: false,
    synced: false,
    skippedReason: dryRun ? "dry_run" : sync ? null : "sync_flag_not_set",
    status: null,
  };

  if (sync && !dryRun && qualifiedThreads.length > 0) {
    const baseUrl = String(
      options.baseUrl ||
        options.prodBaseUrl ||
        process.env.PROD_BASE_URL ||
        process.env.APP_URL ||
        "https://siteready.agiscorecard.com"
    ).replace(/\/+$/, "");
    const gtmAdminToken = String(
      options.gtmAdminToken || process.env.GTM_ADMIN_TOKEN || ""
    ).trim();

    if (!gtmAdminToken) {
      throw new Error("GTM_ADMIN_TOKEN is required when `--sync` is enabled outside `--dry-run`.");
    }

    const syncFetchFn = options.syncFetchFn ?? options.fetchFn ?? globalThis.fetch;
    syncResult.attempted = true;
    const res = await syncFetchFn(`${baseUrl}/api/internal/gtm-telemetry`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${gtmAdminToken}`,
        "Content-Type": "application/json",
        "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-CommunityRadar/1.0",
      },
      body: JSON.stringify({
        action: "upsert_community_radar",
        threads: qualifiedThreads,
      }),
      signal: AbortSignal.timeout(20_000),
    });

    syncResult.status = res.status;
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(
        `Community radar telemetry sync failed with HTTP ${res.status}: ${errBody.slice(0, 240)}`
      );
    }
    syncResult.synced = true;
    syncResult.skippedReason = null;
  }

  const report = {
    ok: true,
    mode: "scan-community-intent",
    dryRun,
    minScore,
    generatedAt: nowIso,
    elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    summary: {
      totalEvaluated: evaluatedThreads.length + blockedNegativeIcp.length,
      qualifiedCount: qualifiedThreads.length,
      belowThresholdCount: evaluatedThreads.length - qualifiedThreads.length,
      blockedNegativeIcpCount: blockedNegativeIcp.length,
      persistedDbCount,
      byCategory: {
        EU_BATTERY_DPP: qualifiedThreads.filter((t) => t.intent_category === "EU_BATTERY_DPP").length,
        BFSG_OVERLAY: qualifiedThreads.filter((t) => t.intent_category === "BFSG_OVERLAY").length,
        AI_SHOPPING_GEO: qualifiedThreads.filter((t) => t.intent_category === "AI_SHOPPING_GEO").length,
      },
    },
    threads: qualifiedThreads,
    allEvaluated: evaluatedThreads,
    blockedNegativeIcp,
    feedErrors,
    sync: syncResult,
  };

  if (options.outPath) {
    const resolvedOut = path.resolve(options.outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

async function main() {
  const { values } = parseArgs({
    options: {
      "dry-run": { type: "boolean", default: false },
      sync: { type: "boolean", default: false },
      "min-score": { type: "string", default: String(MIN_PERSIST_INTENT_SCORE) },
      limit: { type: "string", default: "30" },
      "serp-json": { type: "string", default: "" },
      out: { type: "string", default: "" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    process.stdout.write(
      [
        "Usage: node tools/gtm/scan-community-intent.mjs [--dry-run] [--sync] [--min-score 40] [--limit 30] [--serp-json <path>] [--out <path>]",
        "",
      ].join("\n")
    );
    return;
  }

  const report = await scanCommunityIntent({
    dryRun: Boolean(values["dry-run"]),
    sync: Boolean(values.sync),
    minScore: Number.parseInt(values["min-score"], 10),
    limit: Number.parseInt(values.limit, 10) || 30,
    serpJsonPath: values["serp-json"] || undefined,
    outPath: values.out || undefined,
  });

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    process.stderr.write(`[scan-community-intent] ABORT: ${err?.message || err}\n`);
    process.exit(1);
  });
}
