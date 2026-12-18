#!/usr/bin/env node
/**
 * 6-Hour Golden-Window Reddit/HN Community Combat Desk -> Telegram Push
 * (`tools/gtm/push-community-radar-telegram.mjs`)
 *
 * Strictly READ-ONLY against Reddit RSS & HN Algolia (ZERO automated posting to Reddit/HN!).
 * Runs `scanCommunityIntent`, fetches unsurfaced high-intent threads from
 * `/api/internal/gtm-telemetry`, formats direct clickable HN/Reddit URLs + zero-hype peer
 * engineering reply hints, pushes to the owner's Telegram bot for 20-second human review,
 * and marks delivered threads via `action: "mark_community_surfaced"`.
 *
 * Usage:
 *   node tools/gtm/push-community-radar-telegram.mjs --dry-run
 *   node tools/gtm/push-community-radar-telegram.mjs --max-cards 3
 */
import { parseArgs } from "node:util";
import { scanCommunityIntent } from "./scan-community-intent.mjs";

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
    "🎯 OPC Reddit/HN Golden-Window Alert (Read-Only · Human 20s Manual Reply)",
    `Found ${top.length} unsurfaced high-intent thread(s):`,
    "",
  ];
  for (let i = 0; i < top.length; i += 1) {
    const t = top[i];
    const discussUrl = resolveDiscussionUrl(t);
    const refTool = resolveReferenceToolUrl(t.intent_category);
    const hint = String(t.draft_reply_hint || "").replace(/\s+/g, " ").trim().slice(0, 320);
    lines.push(
      `${i + 1}. [${t.intent_score ?? 0}pt | ${t.intent_category || "INTENT"}] (${t.subreddit_or_site || t.source || "forum"})`,
      `Title: ${String(t.title || "").slice(0, 140)}`,
      `Discuss: ${discussUrl}`,
      ...(t.url && t.url !== discussUrl ? [`Article: ${t.url}`] : []),
      `Peer Draft: ${hint}`,
      `Optional Tool Link (only if helpful): ${refTool}`,
      ""
    );
  }
  return lines.join("\n").trim().slice(0, 3900);
}

export async function runCommunityRadarTelegramPush(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const maxCards = Math.max(1, Math.min(5, Number(options.maxCards) || 3));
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
    const preview = formatGoldenWindowTelegramMessage(qualified, { maxCards });
    return {
      ok: true,
      dryRun: true,
      scanned: scanRes.threads?.length || 0,
      qualifiedCount: qualified.length,
      telegramSent: false,
      markedSurfaced: 0,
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

  if (unsurfaced.length === 0) {
    return {
      ok: true,
      dryRun: false,
      scanned: scanRes.threads?.length || 0,
      qualifiedCount: 0,
      telegramSent: false,
      markedSurfaced: 0,
      note: "no_new_unsurfaced_threads",
    };
  }

  const message = formatGoldenWindowTelegramMessage(unsurfaced, { maxCards });
  let telegramSent = false;
  let telegramError = null;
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

  let markedSurfaced = 0;
  if (telegramSent) {
    const ids = unsurfaced.slice(0, maxCards).map((t) => t.thread_id).filter(Boolean);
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
    ok: telegramSent || !botToken,
    dryRun: false,
    scanned: scanRes.threads?.length || 0,
    qualifiedCount: unsurfaced.length,
    telegramSent,
    telegramError,
    markedSurfaced,
    surfacedIds: unsurfaced.slice(0, maxCards).map((t) => t.thread_id),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      "dry-run": { type: "boolean", default: false },
      "max-cards": { type: "string", default: "3" },
      "min-score": { type: "string", default: "50" },
    },
  });
  const res = await runCommunityRadarTelegramPush({
    dryRun: Boolean(values["dry-run"]),
    maxCards: Number(values["max-cards"]) || 3,
    minScore: Number(values["min-score"]) || 50,
  });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}
