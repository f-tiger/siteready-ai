#!/usr/bin/env node
/**
 * 6-Hour Autonomous Community Intent-to-Scorecard & Compliant Lead Resolver
 * (`tools/gtm/push-community-radar-telegram.mjs`)
 *
 * Strictly READ-ONLY against Reddit RSS & HN Algolia (ZERO automated posting to Reddit/HN!)
 * and ZERO "Human 20s Manual Reply" Telegram homework spam by default (`sendTelegram = false`).
 *
 * Closed-loop automated execution pipeline:
 * 1. Scans Reddit RSS & HN Algolia (`scanCommunityIntent`) and loads unsurfaced threads from
 *    `/api/internal/gtm-telemetry`.
 * 2. Extracts external candidate product/storefront domains (`extractCandidateExternalDomains`),
 *    stripping forum/platform hosts, private/loopback SSRF targets, and all 22 Negative ICP
 *    enterprise denylist brands (`checkEnterpriseDenylistSync`).
 * 3. Pre-warms live stateless public scorecards (`${baseUrl}/check/${domain}`) with `FleetAnalyticsProbe`
 *    UA (zero human funnel distortion) and submits verified scorecards to IndexNow
 *    (`https://api.indexnow.org/indexnow`) for instant Bing / OAI-SearchBot / Perplexity indexing.
 * 4. Runs statutory UWG § 7-safe contact harvesting (`harvestSmbContacts` when available):
 *    - `DE_EU` entities: `contact_email` wiped to `null` (`enqueuedDeEuCount === 0`, UWG § 7 safe).
 *    - Compliant `CN_HK` exporter leads: synced to `DB_EU` and auto-enqueued via `enqueue_ready_cn_hk`
 *      for `auto-dispatcher.mjs` business-hour delivery.
 * 5. Marks processed threads via `action: "mark_community_surfaced"` without sending Telegram nagware.
 *
 * Usage:
 *   node tools/gtm/push-community-radar-telegram.mjs --dry-run
 *   node tools/gtm/push-community-radar-telegram.mjs --max-cards 5
 */
import net from "node:net";
import { parseArgs } from "node:util";
import { checkEnterpriseDenylistSync } from "../siteready-lead-radar/qualify-smb-target.mjs";
import { scanCommunityIntent } from "./scan-community-intent.mjs";

export const INDEXNOW_KEY = "e8a4f92c1b7d4e6a9c3f0b2d5e7a8c1f";

export const NON_TARGET_PLATFORM_DOMAINS = Object.freeze([
  "news.ycombinator.com",
  "ycombinator.com",
  "reddit.com",
  "redd.it",
  "github.com",
  "githubusercontent.com",
  "gitlab.com",
  "bitbucket.org",
  "npmjs.com",
  "pypi.org",
  "crates.io",
  "youtube.com",
  "youtu.be",
  "x.com",
  "twitter.com",
  "t.co",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "medium.com",
  "substack.com",
  "wikipedia.org",
  "arxiv.org",
  "google.com",
  "cloudflare.com",
  "vercel.app",
  "pages.dev",
  "workers.dev",
  "photovoltaikforum.com",
  "agiscorecard.com",
  "siteready.agiscorecard.com",
  "source.agiscorecard.com",
  "getecoback.com",
  "baipiaoji.com",
  "thedollscout.com",
]);

const RESERVED_TLD_SUFFIXES = Object.freeze([
  ".localhost",
  ".local",
  ".internal",
  ".test",
  ".example",
  ".invalid",
  ".onion",
]);

function isPlatformOrSelfHost(host) {
  for (const blocked of NON_TARGET_PLATFORM_DOMAINS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      return true;
    }
  }
  return false;
}

function isSafePublicDomain(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  const host = parsed.hostname.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (!host || !host.includes(".") || host.length > 253) {
    return null;
  }
  if (host === "localhost" || net.isIP(host) !== 0) {
    return null;
  }
  if (RESERVED_TLD_SUFFIXES.some((sfx) => host.endsWith(sfx))) {
    return null;
  }
  if (!/^[a-z0-9.-]+$/.test(host) || host.includes("..")) {
    return null;
  }
  if (isPlatformOrSelfHost(host)) {
    return null;
  }
  const deny = checkEnterpriseDenylistSync(host);
  if (deny.blocked) {
    return null;
  }
  return host;
}

/**
 * Extracts deduplicated, SSRF-safe, non-enterprise external product/storefront domains
 * from discovered community threads (`url`, `title`, and `body`).
 */
export function extractCandidateExternalDomains(threads, { maxDomains = 5 } = {}) {
  const cap = Math.max(1, Math.min(15, Number(maxDomains) || 5));
  const seen = new Set();
  const domains = [];
  const urlRegex = /https?:\/\/[^\s)<>"'\]]+/gi;

  for (const thread of Array.isArray(threads) ? threads : []) {
    if (!thread || typeof thread !== "object") continue;
    const rawCandidates = [];
    if (typeof thread.url === "string" && thread.url.trim()) {
      rawCandidates.push(thread.url.trim());
    }
    for (const field of [thread.title, thread.body]) {
      if (typeof field === "string" && field.includes("http")) {
        const matches = field.match(urlRegex) || [];
        rawCandidates.push(...matches);
      }
    }

    for (const rawCandidate of rawCandidates) {
      const cleaned = rawCandidate.replace(/[.,;:!?]+$/, "");
      const domain = isSafePublicDomain(cleaned);
      if (!domain || seen.has(domain)) continue;
      seen.add(domain);
      domains.push(domain);
      if (domains.length >= cap) {
        return domains;
      }
    }
  }
  return domains;
}

export function resolveDiscussionUrl(thread) {
  const tid = String(thread?.thread_id || "").trim();
  const hnMatch = tid.match(/^serp_hn_(\d+)$/);
  if (hnMatch) {
    return `https://news.ycombinator.com/item?id=${hnMatch[1]}`;
  }
  return String(thread?.url || "").trim();
}

export function resolveReferenceToolUrl(category) {
  const cat = String(category || "").toUpperCase();
  if (cat === "BFSG_OVERLAY") {
    return "https://siteready.agiscorecard.com/bfsg-accessibility-checker";
  }
  if (cat === "EU_BATTERY_DPP") {
    return "https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker";
  }
  return "https://siteready.agiscorecard.com/benchmarks";
}

export function formatGoldenWindowTelegramMessage(threads, { maxCards = 3 } = {}) {
  const top = (Array.isArray(threads) ? threads : []).slice(0, maxCards);
  if (top.length === 0) return "";
  const lines = [
    "[SiteReady Autonomous Community Resolver Summary]",
    `Processed ${top.length} high-intent thread(s) via automated /check/<domain> IndexNow & UWG-safe lead pipeline:`,
    "",
  ];
  for (let i = 0; i < top.length; i += 1) {
    const t = top[i];
    const discussUrl = resolveDiscussionUrl(t);
    lines.push(
      `${i + 1}. [${t.intent_score ?? 0}pt | ${t.intent_category || "INTENT"}] ${String(t.title || "").slice(0, 120)}`,
      `Source: ${discussUrl}`,
      ...(t.url && t.url !== discussUrl ? [`Target: ${t.url}`] : []),
      ""
    );
  }
  return lines.join("\n").trim().slice(0, 3900);
}

async function defaultLoadHarvestFn() {
  try {
    const mod = await import("./harvest-smb-contacts.mjs");
    return typeof mod.harvestSmbContacts === "function" ? mod.harvestSmbContacts : null;
  } catch {
    return null;
  }
}

/**
 * Executes 100% automated closed-loop actions on discovered external domains:
 * 1. Pre-warms `${baseUrl}/check/${domain}` (6s timeout, Probe UA -> zero fake human analytics).
 * 2. Submits live-200 public scorecard URLs to IndexNow (`api.indexnow.org/indexnow`).
 * 3. Runs statutory UWG § 7-safe contact harvesting (`DE_EU` email wiped to null, `enqueuedDeEuCount === 0`;
 *    compliant `CN_HK` leads synced to `/api/internal/gtm-telemetry` + `enqueue_ready_cn_hk`).
 */
export async function autoResolveCommunityDomains(domains, options = {}) {
  const cleanDomains = (Array.isArray(domains) ? domains : []).filter(
    (d) => typeof d === "string" && d.trim() && !checkEnterpriseDenylistSync(d).blocked
  );
  const dryRun = Boolean(options.dryRun);
  const baseUrl = String(
    options.baseUrl || process.env.PROD_BASE_URL || "https://siteready.agiscorecard.com"
  ).replace(/\/+$/, "");
  const gtmAdminToken = String(options.gtmAdminToken || process.env.GTM_ADMIN_TOKEN || "").trim();
  const fetchFn = options.fetchFn || globalThis.fetch;

  const result = {
    candidateDomains: cleanDomains,
    prewarmedScorecards: [],
    indexNowSubmittedCount: 0,
    indexNowStatus: null,
    harvestedLeadCount: 0,
    syncedLeadCount: 0,
    enqueuedCnHkCount: 0,
    enqueuedDeEuCount: 0,
  };

  if (cleanDomains.length === 0) {
    return result;
  }

  if (dryRun) {
    result.prewarmedScorecards = cleanDomains.map((d) => `${baseUrl}/check/${encodeURIComponent(d)}`);
    return result;
  }

  // Step 1: Pre-warm live `/check/<domain>` public compliance & llms.txt scorecards (6s timeout)
  for (const domain of cleanDomains) {
    const scorecardUrl = `${baseUrl}/check/${encodeURIComponent(domain)}`;
    try {
      const res = await fetchFn(scorecardUrl, {
        method: "GET",
        headers: {
          "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-AutonomousCommunityResolver/1.0",
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(6_000),
      });
      if (res.ok) {
        result.prewarmedScorecards.push(scorecardUrl);
      }
    } catch {
      // Non-fatal if target domain times out during live edge audit
    }
  }

  // Step 2: Submit verified public scorecards to IndexNow for Bing / ChatGPT / Perplexity discovery
  if (result.prewarmedScorecards.length > 0 && options.enableIndexNow !== false) {
    try {
      const host = new URL(baseUrl).hostname;
      const idxRes = await fetchFn("https://api.indexnow.org/indexnow", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          host,
          key: INDEXNOW_KEY,
          keyLocation: `${baseUrl}/${INDEXNOW_KEY}.txt`,
          urlList: result.prewarmedScorecards,
        }),
        signal: AbortSignal.timeout(6_000),
      });
      result.indexNowStatus = Number(idxRes.status || 0);
      if (idxRes.ok || idxRes.status === 202) {
        result.indexNowSubmittedCount = result.prewarmedScorecards.length;
      }
    } catch {
      result.indexNowStatus = null;
    }
  }

  // Step 3: Compliant UWG § 7-safe SMB lead harvesting & CN_HK auto-queue sync
  const harvestFn =
    options.harvestFn !== undefined ? options.harvestFn : await defaultLoadHarvestFn();
  if (typeof harvestFn === "function" && gtmAdminToken) {
    try {
      const harvestOut = await harvestFn({
        domains: cleanDomains,
        dryRun: false,
        runAudit: true,
        sampleCachePath: false,
      });
      const rawLeads = Array.isArray(harvestOut?.leads) ? harvestOut.leads : [];
      const preparedLeads = [];
      for (const lead of rawLeads) {
        if (!lead?.domain || checkEnterpriseDenylistSync(lead.domain).blocked) {
          continue;
        }
        const isDeEu = lead.entity_region === "DE_EU";
        preparedLeads.push({
          ...lead,
          // Statutory German UWG § 7 hard invariant: NEVER retain or enqueue cold email for DE_EU
          contact_email: isDeEu ? null : lead.contact_email ?? null,
          outreach_channel: isDeEu ? "LINKEDIN_ONLY" : lead.outreach_channel,
          audit_live_verified: result.prewarmedScorecards.some((u) =>
            u.endsWith(`/check/${encodeURIComponent(lead.domain)}`)
          )
            ? 1
            : lead.audit_live_verified
              ? 1
              : 0,
        });
      }
      result.harvestedLeadCount = preparedLeads.length;

      if (preparedLeads.length > 0) {
        const syncRes = await fetchFn(`${baseUrl}/api/internal/gtm-telemetry`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${gtmAdminToken}`,
            "Content-Type": "application/json",
            "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-AutonomousCommunityResolver/1.0",
          },
          body: JSON.stringify({ leads: preparedLeads }),
          signal: AbortSignal.timeout(15_000),
        });
        if (syncRes.ok) {
          result.syncedLeadCount = preparedLeads.length;
        }

        const readyCnHk = preparedLeads.filter(
          (l) =>
            l.entity_region === "CN_HK" &&
            l.outreach_channel === "EMAIL_AND_LINKEDIN" &&
            typeof l.contact_email === "string" &&
            l.contact_email.includes("@")
        );
        if (readyCnHk.length > 0) {
          const enqRes = await fetchFn(`${baseUrl}/api/internal/gtm-telemetry`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${gtmAdminToken}`,
              "Content-Type": "application/json",
              "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-AutonomousCommunityResolver/1.0",
            },
            body: JSON.stringify({ action: "enqueue_ready_cn_hk" }),
            signal: AbortSignal.timeout(15_000),
          });
          if (enqRes.ok) {
            const enqJson = await enqRes.json().catch(() => ({}));
            result.enqueuedCnHkCount = Number(enqJson.enqueued ?? readyCnHk.length);
          }
        }
      }
    } catch {
      // Non-fatal if harvester or optional @siteready/core-audit dist is absent
    }
  }

  return result;
}

export async function runCommunityRadarTelegramPush(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const sendTelegram = Boolean(options.sendTelegram); // FALSE by default: zero manual-reply homework spam
  const maxCards = Math.max(1, Math.min(10, Number(options.maxCards) || 5));
  const minScore = Math.max(40, Math.min(95, Number(options.minScore) || 50));
  const baseUrl = String(
    options.baseUrl || process.env.PROD_BASE_URL || "https://siteready.agiscorecard.com"
  ).replace(/\/+$/, "");
  const gtmAdminToken = String(options.gtmAdminToken || process.env.GTM_ADMIN_TOKEN || "").trim();
  const botToken = String(options.botToken || process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(
    options.chatId || process.env.TELEGRAM_CRO_CHAT_ID || process.env.TELEGRAM_CHAT_ID || ""
  ).trim();
  const fetchFn = options.fetchFn || globalThis.fetch;

  const scanRes = await scanCommunityIntent({
    dryRun,
    baseUrl,
    gtmAdminToken: dryRun ? "" : gtmAdminToken,
    fetchFn: options.scanFetchFn,
  });

  if (dryRun) {
    const qualified = (scanRes.threads || []).filter((t) => Number(t.intent_score || 0) >= minScore);
    const candidateDomains = extractCandidateExternalDomains(qualified, { maxDomains: maxCards });
    const autoPipeline = await autoResolveCommunityDomains(candidateDomains, {
      dryRun: true,
      baseUrl,
    });
    const preview = formatGoldenWindowTelegramMessage(qualified, { maxCards });
    return {
      ok: true,
      dryRun: true,
      mode: "AUTONOMOUS_PIPELINE_SILENT",
      scanned: scanRes.threads?.length || 0,
      qualifiedCount: qualified.length,
      telegramSent: false,
      telegramSkippedReason: "AUTONOMOUS_PIPELINE_NO_MANUAL_HOMEWORK",
      markedSurfaced: 0,
      autoPipeline,
      preview,
    };
  }

  if (!gtmAdminToken) {
    return { ok: false, error: "MISSING_GTM_ADMIN_TOKEN", telegramSent: false };
  }

  const telRes = await fetchFn(`${baseUrl}/api/internal/gtm-telemetry`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${gtmAdminToken}`,
      "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-CommunityRadarPush/1.0",
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!telRes.ok) {
    return { ok: false, error: `TELEMETRY_HTTP_${telRes.status}`, telegramSent: false };
  }
  const telemetry = await telRes.json();
  const unsurfaced = (
    Array.isArray(telemetry.community_radar_top3) ? telemetry.community_radar_top3 : []
  ).filter((t) => Number(t.intent_score || 0) >= minScore);

  // Merge freshly scanned high-intent threads so external Show HN / forum URLs resolve immediately
  const combinedMap = new Map();
  for (const t of [...unsurfaced, ...(Array.isArray(scanRes.threads) ? scanRes.threads : [])]) {
    if (t?.thread_id && Number(t.intent_score || 0) >= minScore && !combinedMap.has(t.thread_id)) {
      combinedMap.set(t.thread_id, t);
    }
  }
  const actionableThreads =
    unsurfaced.length > 0 ? Array.from(combinedMap.values()).slice(0, maxCards * 2) : [];

  if (unsurfaced.length === 0) {
    return {
      ok: true,
      dryRun: false,
      mode: "AUTONOMOUS_PIPELINE_SILENT",
      scanned: scanRes.threads?.length || 0,
      qualifiedCount: 0,
      telegramSent: false,
      telegramSkippedReason: "no_new_unsurfaced_threads",
      markedSurfaced: 0,
      note: "no_new_unsurfaced_threads",
    };
  }

  // Execute 100% automated domain scorecard pre-warm + IndexNow + UWG-safe lead harvest/enqueue
  const candidateDomains = extractCandidateExternalDomains(actionableThreads, {
    maxDomains: maxCards,
  });
  const autoPipeline = await autoResolveCommunityDomains(candidateDomains, {
    dryRun: false,
    baseUrl,
    gtmAdminToken,
    fetchFn,
    harvestFn: options.harvestFn,
    enableIndexNow: options.enableIndexNow,
  });

  // Never send manual-reply homework to Telegram unless explicitly opted in via sendTelegram: true
  let telegramSent = false;
  let telegramError = null;
  let telegramSkippedReason = "AUTONOMOUS_PIPELINE_NO_MANUAL_HOMEWORK";
  if (sendTelegram) {
    telegramSkippedReason = null;
    const message = formatGoldenWindowTelegramMessage(unsurfaced, { maxCards });
    if (botToken && chatId) {
      const tgRes = await fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: message,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (tgRes.ok) {
        telegramSent = true;
      } else {
        telegramError = `TELEGRAM_HTTP_${tgRes.status}`;
      }
    } else {
      telegramError = "MISSING_TELEGRAM_CREDENTIALS";
    }
  }

  // Mark threads processed after automated pipeline execution so they are never re-queued
  let markedSurfaced = 0;
  const ids = unsurfaced.slice(0, maxCards).map((t) => t.thread_id).filter(Boolean);
  if (ids.length > 0 && (!sendTelegram || telegramSent)) {
    const markRes = await fetchFn(`${baseUrl}/api/internal/gtm-telemetry`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${gtmAdminToken}`,
        "Content-Type": "application/json",
        "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-CommunityRadarPush/1.0",
      },
      body: JSON.stringify({ action: "mark_community_surfaced", thread_ids: ids }),
      signal: AbortSignal.timeout(15_000),
    });
    if (markRes.ok) {
      const mj = await markRes.json().catch(() => ({}));
      markedSurfaced = Number(mj.updated || ids.length);
    }
  }

  return {
    ok: sendTelegram ? telegramSent || !botToken : true,
    dryRun: false,
    mode: sendTelegram ? "OPT_IN_TELEGRAM_SUMMARY" : "AUTONOMOUS_PIPELINE_SILENT",
    scanned: scanRes.threads?.length || 0,
    qualifiedCount: unsurfaced.length,
    telegramSent,
    telegramSkippedReason,
    telegramError,
    markedSurfaced,
    surfacedIds: ids,
    autoPipeline,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      "dry-run": { type: "boolean", default: false },
      "send-telegram": { type: "boolean", default: false },
      "max-cards": { type: "string", default: "5" },
      "min-score": { type: "string", default: "50" },
    },
  });
  const res = await runCommunityRadarTelegramPush({
    dryRun: Boolean(values["dry-run"]),
    sendTelegram: Boolean(values["send-telegram"]),
    maxCards: Number(values["max-cards"]) || 5,
    minScore: Number(values["min-score"]) || 50,
  });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}
