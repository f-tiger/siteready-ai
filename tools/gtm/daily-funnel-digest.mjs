#!/usr/bin/env node
/**
 * SiteReady AI — 07:00 Morning CRO & 22:00 Evening IC Stop-Loss Governance
 * (`tools/gtm/daily-funnel-digest.mjs`)
 *
 * Governance & Anti-Spam Boundaries (`AGENTS.md` & `GEMINI.md`):
 * - Internal founder observability & manual review queue ONLY.
 * - NEVER sends external cold emails or unsolicited messages to external leads.
 * - `--slot morning-cro` (07:00 UTC): Summarizes unpaid `WARM_VISITED` / `SAMPLE_DOWNLOADED`
 *   sniper follow-up targets + up to 20 live-verified outreach drafts for manual founder review.
 * - `--slot evening-ic` (22:00 UTC): Evaluates `EBIKE`, `BALCONY_STORAGE`, and `PORTABLE_POWER`
 *   cohorts against `GTM_STOPLOSS_SENDS` (default 40) and `GTM_STOPLOSS_VIEWS` (default 25),
 *   auto-flagging `[RED-LIGHT: HOOK/DELIVERABILITY FAIL]` or `[RED-LIGHT: OFFER/TRUST FRICTION]`.
 */

import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

try {
  dns.setDefaultResultOrder("ipv4first");
  if (typeof net.setDefaultAutoSelectFamily === "function") {
    net.setDefaultAutoSelectFamily(false);
  }
} catch {
  // Ignore if unsupported in custom runtime
}
import { checkEnterpriseDenylistSync } from "../siteready-lead-radar/qualify-smb-target.mjs";
import {
  BUILTIN_SAMPLE_LEADS,
  DEFAULT_PROD_BASE_URL,
  compileOutreachPack,
} from "./compile-outreach-pack.mjs";
import { sendReliableTelegram } from "./telegram-reliable.mjs";

export const GTM_SUB_VERTICALS = Object.freeze([
  "EBIKE",
  "BALCONY_STORAGE",
  "PORTABLE_POWER",
]);

export const FLAG_HOOK_DELIVERABILITY_FAIL = "[RED-LIGHT: HOOK/DELIVERABILITY FAIL]";
export const FLAG_OFFER_TRUST_FRICTION = "[RED-LIGHT: OFFER/TRUST FRICTION]";
export const FLAG_GREEN_LEARNING = "[GREEN/LEARNING]";

export const DEFAULT_STOPLOSS_SENDS = 40;
export const DEFAULT_STOPLOSS_VIEWS = 25;

const DRY_RUN_TELEMETRY_FIXTURE = Object.freeze({
  generated_at: "2026-12-10T07:00:00.000Z",
  window_24h: [
    {
      sub_vertical: "EBIKE",
      entity_region: "CN_HK",
      total_leads: 18,
      sent_leads: 12,
      human_dwell_20s: 4,
      preview_dpp_click: 3,
      sample_cmyk_download: 2,
      escape_hatch_expand: 1,
      checkout_79_click: 1,
      paid_79: 0,
      paid_annual: 0,
    },
    {
      sub_vertical: "BALCONY_STORAGE",
      entity_region: "CN_HK",
      total_leads: 14,
      sent_leads: 9,
      human_dwell_20s: 3,
      preview_dpp_click: 2,
      sample_cmyk_download: 1,
      escape_hatch_expand: 1,
      checkout_79_click: 0,
      paid_79: 0,
      paid_annual: 0,
    },
    {
      sub_vertical: "PORTABLE_POWER",
      entity_region: "DE_EU",
      total_leads: 10,
      sent_leads: 6,
      human_dwell_20s: 2,
      preview_dpp_click: 1,
      sample_cmyk_download: 0,
      escape_hatch_expand: 1,
      checkout_79_click: 0,
      paid_79: 0,
      paid_annual: 0,
    },
  ],
  cumulative: [
    {
      sub_vertical: "EBIKE",
      entity_region: "CN_HK",
      total_leads: 26,
      sent_leads: 18,
      human_dwell_20s: 6,
      preview_dpp_click: 4,
      sample_cmyk_download: 2,
      escape_hatch_expand: 2,
      checkout_79_click: 1,
      paid_79: 0,
      paid_annual: 0,
    },
    {
      sub_vertical: "BALCONY_STORAGE",
      entity_region: "CN_HK",
      total_leads: 20,
      sent_leads: 14,
      human_dwell_20s: 5,
      preview_dpp_click: 3,
      sample_cmyk_download: 1,
      escape_hatch_expand: 1,
      checkout_79_click: 1,
      paid_79: 0,
      paid_annual: 0,
    },
    {
      sub_vertical: "PORTABLE_POWER",
      entity_region: "DE_EU",
      total_leads: 12,
      sent_leads: 8,
      human_dwell_20s: 3,
      preview_dpp_click: 1,
      sample_cmyk_download: 1,
      escape_hatch_expand: 1,
      checkout_79_click: 0,
      paid_79: 0,
      paid_annual: 0,
    },
  ],
  top_unpaid_warm_domains: [
    {
      domain: "rheinvolt-ebike.de",
      brand_name: "RheinVolt Mobility",
      entity_region: "CN_HK",
      sub_vertical: "EBIKE",
      outreach_status: "SAMPLE_DOWNLOADED",
      intent_event_count: 4,
      last_event_type: "SAMPLE_CMYK_DOWNLOAD",
      contact_email: "b2b@rheinvolt-ebike.de",
    },
    {
      domain: "solarbalkon-direkt.de",
      brand_name: "SolarBalkon Direkt",
      entity_region: "CN_HK",
      sub_vertical: "BALCONY_STORAGE",
      outreach_status: "WARM_VISITED",
      intent_event_count: 2,
      last_event_type: "HUMAN_DWELL_20S",
      contact_email: "product@solarbalkon-direkt.de",
    },
    {
      domain: "bavaria-pedelec.de",
      brand_name: "Bavaria Pedelec Manufaktur",
      entity_region: "DE_EU",
      sub_vertical: "EBIKE",
      outreach_status: "WARM_VISITED",
      intent_event_count: 1,
      last_event_type: "ESCAPE_HATCH_EXPAND",
      linkedin_url: "https://www.linkedin.com/company/bavaria-pedelec-manufaktur",
    },
  ],
});

function resolveThresholds(rawThresholds = {}) {
  const rawSends =
    rawThresholds.stopLossSends ??
    rawThresholds.sends ??
    rawThresholds.GTM_STOPLOSS_SENDS ??
    process.env.GTM_STOPLOSS_SENDS ??
    DEFAULT_STOPLOSS_SENDS;
  const rawViews =
    rawThresholds.stopLossViews ??
    rawThresholds.views ??
    rawThresholds.GTM_STOPLOSS_VIEWS ??
    process.env.GTM_STOPLOSS_VIEWS ??
    DEFAULT_STOPLOSS_VIEWS;

  const stopLossSends = Number.isFinite(Number(rawSends)) && Number(rawSends) > 0
    ? Number(rawSends)
    : DEFAULT_STOPLOSS_SENDS;
  const stopLossViews = Number.isFinite(Number(rawViews)) && Number(rawViews) > 0
    ? Number(rawViews)
    : DEFAULT_STOPLOSS_VIEWS;

  return { stopLossSends, stopLossViews };
}

/**
 * Evaluates a single cohort against IC stop-loss governance rules:
 * 1. `sent_leads >= GTM_STOPLOSS_SENDS` AND `human_dwell_20s === 0`
 *    -> `[RED-LIGHT: HOOK/DELIVERABILITY FAIL]`
 * 2. `human_dwell_20s >= GTM_STOPLOSS_VIEWS` (or `views >= GTM_STOPLOSS_VIEWS`)
 *    AND `(sample_cmyk_download + checkout_79_click) === 0`
 *    -> `[RED-LIGHT: OFFER/TRUST FRICTION]`
 * 3. Otherwise -> `[GREEN/LEARNING]`
 */
export function evaluateCohortStopLoss(cohort = {}, rawThresholds = {}) {
  const { stopLossSends, stopLossViews } = resolveThresholds(rawThresholds);

  const sub_vertical = String(cohort.sub_vertical ?? cohort.subVertical ?? "UNKNOWN");
  const entity_region = String(cohort.entity_region ?? cohort.entityRegion ?? "ALL");

  const total_leads = Math.max(0, Number(cohort.total_leads ?? cohort.totalLeads ?? 0));
  const sent_leads = Math.max(0, Number(cohort.sent_leads ?? cohort.sentLeads ?? 0));

  const rawDwell = cohort.human_dwell_20s ?? cohort.humanDwell20s;
  const rawViews = cohort.views ?? cohort.human_views ?? cohort.humanViews;
  const human_dwell_20s = Math.max(0, Number(rawDwell ?? rawViews ?? 0));
  const effectiveViews = Math.max(human_dwell_20s, Math.max(0, Number(rawViews ?? 0)));

  const preview_dpp_click = Math.max(
    0,
    Number(cohort.preview_dpp_click ?? cohort.previewDppClick ?? 0)
  );
  const sample_cmyk_download = Math.max(
    0,
    Number(cohort.sample_cmyk_download ?? cohort.sampleCmykDownload ?? 0)
  );
  const escape_hatch_expand = Math.max(
    0,
    Number(cohort.escape_hatch_expand ?? cohort.escapeHatchExpand ?? 0)
  );
  const checkout_79_click = Math.max(
    0,
    Number(cohort.checkout_79_click ?? cohort.checkout79Click ?? 0)
  );
  const paid_79 = Math.max(0, Number(cohort.paid_79 ?? cohort.paid79 ?? 0));
  const paid_annual = Math.max(0, Number(cohort.paid_annual ?? cohort.paidAnnual ?? 0));

  const highIntentActions = sample_cmyk_download + checkout_79_click;
  const totalPaid = paid_79 + paid_annual;

  let flag = FLAG_GREEN_LEARNING;
  let reason = "Cohort within learning bounds or showing positive human proof/checkout conversion.";

  if (sent_leads >= stopLossSends && human_dwell_20s === 0 && effectiveViews === 0) {
    flag = FLAG_HOOK_DELIVERABILITY_FAIL;
    reason = `Sent ${sent_leads} leads (>= ${stopLossSends}) with 0 verified 20s human dwell events. Pause sends and audit sender deliverability / subject-line hook.`;
  } else if (effectiveViews >= stopLossViews && highIntentActions === 0 && totalPaid === 0) {
    flag = FLAG_OFFER_TRUST_FRICTION;
    reason = `Recorded ${effectiveViews} human views (>= ${stopLossViews}) with 0 CMYK sample downloads and 0 $79 checkout clicks. Pause expansion and fix offer/trust friction.`;
  }

  const isRedLight = flag !== FLAG_GREEN_LEARNING;
  const dwellRatePct =
    sent_leads > 0 ? Number(((effectiveViews / sent_leads) * 100).toFixed(1)) : 0;
  const proofOrCheckoutRatePct =
    effectiveViews > 0 ? Number(((highIntentActions / effectiveViews) * 100).toFixed(1)) : 0;
  const paidRatePct =
    sent_leads > 0 ? Number(((totalPaid / sent_leads) * 100).toFixed(1)) : 0;

  return {
    sub_vertical,
    entity_region,
    flag,
    status: isRedLight ? "STOP_LOSS_RED_LIGHT" : "GREEN_LEARNING",
    pauseAutoQueue: isRedLight,
    reason,
    metrics: {
      total_leads,
      sent_leads,
      human_dwell_20s,
      views: effectiveViews,
      preview_dpp_click,
      sample_cmyk_download,
      escape_hatch_expand,
      checkout_79_click,
      paid_79,
      paid_annual,
    },
    rates: {
      dwellRatePct,
      proofOrCheckoutRatePct,
      paidRatePct,
    },
    thresholds: {
      stopLossSends,
      stopLossViews,
    },
  };
}

/**
 * Rolls up raw telemetry cohort rows across all 3 canonical sub-verticals
 * (`EBIKE`, `BALCONY_STORAGE`, `PORTABLE_POWER`) and evaluates stop-loss flags.
 */
export function evaluateAllCohortsStopLoss(rawRows = [], rawThresholds = {}) {
  const byVertical = new Map();
  for (const vertical of GTM_SUB_VERTICALS) {
    byVertical.set(vertical, {
      sub_vertical: vertical,
      entity_region: "ALL",
      total_leads: 0,
      sent_leads: 0,
      human_dwell_20s: 0,
      views: 0,
      preview_dpp_click: 0,
      sample_cmyk_download: 0,
      escape_hatch_expand: 0,
      checkout_79_click: 0,
      paid_79: 0,
      paid_annual: 0,
    });
  }

  for (const row of rawRows) {
    const vertical = String(row?.sub_vertical ?? row?.subVertical ?? "").toUpperCase();
    if (!byVertical.has(vertical)) {
      byVertical.set(vertical, {
        sub_vertical: vertical || "UNKNOWN",
        entity_region: "ALL",
        total_leads: 0,
        sent_leads: 0,
        human_dwell_20s: 0,
        views: 0,
        preview_dpp_click: 0,
        sample_cmyk_download: 0,
        escape_hatch_expand: 0,
        checkout_79_click: 0,
        paid_79: 0,
        paid_annual: 0,
      });
    }
    const bucket = byVertical.get(vertical);
    const rowDwell = Number(row.human_dwell_20s ?? row.humanDwell20s ?? row.views ?? 0);
    const rowViews = Math.max(rowDwell, Number(row.views ?? 0));

    bucket.total_leads += Number(row.total_leads ?? row.totalLeads ?? 0);
    bucket.sent_leads += Number(row.sent_leads ?? row.sentLeads ?? 0);
    bucket.human_dwell_20s += rowDwell;
    bucket.views += rowViews;
    bucket.preview_dpp_click += Number(row.preview_dpp_click ?? row.previewDppClick ?? 0);
    bucket.sample_cmyk_download += Number(
      row.sample_cmyk_download ?? row.sampleCmykDownload ?? 0
    );
    bucket.escape_hatch_expand += Number(
      row.escape_hatch_expand ?? row.escapeHatchExpand ?? 0
    );
    bucket.checkout_79_click += Number(row.checkout_79_click ?? row.checkout79Click ?? 0);
    bucket.paid_79 += Number(row.paid_79 ?? row.paid79 ?? 0);
    bucket.paid_annual += Number(row.paid_annual ?? row.paidAnnual ?? 0);
  }

  const evaluations = [];
  for (const bucket of byVertical.values()) {
    evaluations.push(evaluateCohortStopLoss(bucket, rawThresholds));
  }
  return evaluations;
}

function filterUnpaidWarmDomains(rawWarmList = [], prodBaseUrl = DEFAULT_PROD_BASE_URL) {
  const base = String(prodBaseUrl || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "");
  const filtered = [];
  for (const item of rawWarmList) {
    const domain = String(item?.domain || "")
      .trim()
      .toLowerCase();
    if (!domain) continue;

    // Negative ICP enforcement on telemetry surface
    if (checkEnterpriseDenylistSync(domain).blocked) continue;

    const status = String(item?.outreach_status || "WARM_VISITED").toUpperCase();
    if (status === "PAID_79" || status === "PAID_ANNUAL") continue;

    if (
      status === "WARM_VISITED" ||
      status === "SAMPLE_DOWNLOADED" ||
      Number(item?.intent_event_count ?? 0) > 0
    ) {
      filtered.push({
        domain,
        brand_name: String(item?.brand_name || domain),
        entity_region: String(item?.entity_region || "OTHER"),
        sub_vertical: String(item?.sub_vertical || "EBIKE"),
        outreach_status: status,
        intent_event_count: Number(item?.intent_event_count ?? 1),
        last_event_type: item?.last_event_type ? String(item.last_event_type) : null,
        scorecard_url: `${base}/scorecard/eu-audit/${encodeURIComponent(domain)}`,
      });
    }
  }
  return filtered.slice(0, 10);
}

export function buildSixLineNetFunnelFromSummary(funnelSummary, fallbackTelemetry = {}) {
  if (
    funnelSummary &&
    funnelSummary.six_line_report &&
    Array.isArray(funnelSummary.six_line_report.lines) &&
    funnelSummary.six_line_report.lines.length === 6
  ) {
    return {
      lines: funnelSummary.six_line_report.lines,
      text: funnelSummary.six_line_report.text,
      markdown:
        funnelSummary.six_line_report.markdown ||
        [
          `### ${funnelSummary.six_line_report.lines[0]}`,
          ...funnelSummary.six_line_report.lines.slice(1).map((l) => `- ${l}`),
        ].join("\n"),
    };
  }

  const cohortsArr = Array.isArray(fallbackTelemetry.cumulative)
    ? fallbackTelemetry.cumulative
    : Array.isArray(fallbackTelemetry.cohorts)
      ? fallbackTelemetry.cohorts
      : [];
  let sent = 0;
  let dwell = 0;
  let sample = 0;
  let checkout79 = 0;
  let paid79 = 0;
  let paidAnnual = 0;
  for (const row of cohortsArr) {
    sent += Number(row?.sent_leads ?? 0);
    dwell += Number(row?.human_dwell_20s ?? 0);
    sample += Number(row?.sample_cmyk_download ?? 0);
    checkout79 += Number(row?.checkout_79_click ?? 0);
    paid79 += Number(row?.paid_79 ?? 0);
    paidAnnual += Number(row?.paid_annual ?? 0);
  }
  const paidOrders = paid79 + paidAnnual;
  const paidUsd = paid79 * 79 + paidAnnual * 499;
  const lines = [
    "【SiteReady 7日净漏斗（已剔除沙箱/机房/巨头）】",
    `1) 外发触达 -> 网关预扫(到信信号): ${sent} -> 0 (已拦巨头:0 / 探针:0)`,
    `2) 真人审阅 -> 深度互动: ${dwell} -> ${sample}`,
    `3) 定价点击($79/$499/$1499): 共 ${checkout79} ($79:${checkout79} / $499:0 / $1499:0) -> 结账拉起 ${checkout79}`,
    `4) Creem 实收 USD: $${paidUsd} (${paidOrders} 单)`,
    `5) 四维拆分: 70%电池v4(阅${dwell}/$${paidUsd}) | 30%纯数字店(阅0/$0) | PlanC经销商(阅0/$0) | GEO-AI(阅0/$0)`,
  ];
  return {
    lines,
    text: lines.join("\n"),
    markdown: [`### ${lines[0]}`, ...lines.slice(1).map((l) => `- ${l}`)].join("\n"),
  };
}

async function fetchTelemetryJson({ prodBaseUrl, gtmAdminToken, fetchFn, dryRun, telemetryData }) {
  if (telemetryData && typeof telemetryData === "object") {
    return {
      telemetry: telemetryData,
      netFunnel7d: telemetryData.edge_net_funnel_7d ?? null,
      source: "injected_fixture",
    };
  }

  const base = String(prodBaseUrl || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "");
  const endpoint = `${base}/api/internal/gtm-telemetry`;
  const funnelEndpoint = `${base}/api/internal/telemetry/funnel?days=7`;

  if (dryRun && !gtmAdminToken && !fetchFn) {
    return {
      telemetry: DRY_RUN_TELEMETRY_FIXTURE,
      netFunnel7d: null,
      source: "builtin_dry_run_fixture",
    };
  }

  if (!gtmAdminToken) {
    if (dryRun) {
      return {
        telemetry: DRY_RUN_TELEMETRY_FIXTURE,
        netFunnel7d: null,
        source: "builtin_dry_run_fixture",
      };
    }
    const err = new Error(
      "GTM_ADMIN_TOKEN is required to fetch /api/internal/gtm-telemetry outside --dry-run."
    );
    err.code = "MISSING_GTM_ADMIN_TOKEN";
    throw err;
  }

  const effectiveFetch = fetchFn ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const reqHeaders = {
      Authorization: `Bearer ${gtmAdminToken}`,
      Accept: "application/json",
      "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-GtmGovernance/1.0",
    };
    const [res, funnelRes] = await Promise.all([
      effectiveFetch(endpoint, {
        method: "GET",
        headers: reqHeaders,
        signal: controller.signal,
      }),
      effectiveFetch(funnelEndpoint, {
        method: "GET",
        headers: reqHeaders,
        signal: controller.signal,
      }).catch(() => null),
    ]);

    if (!res.ok) {
      const err = new Error(`Telemetry API ${endpoint} returned HTTP ${res.status}.`);
      err.code = "TELEMETRY_HTTP_ERROR";
      throw err;
    }

    const payload = await res.json();
    const funnelPayload =
      funnelRes && funnelRes.ok
        ? await funnelRes.json().catch(() => null)
        : payload?.edge_net_funnel_7d ?? null;
    return { telemetry: payload, netFunnel7d: funnelPayload, source: endpoint };
  } finally {
    clearTimeout(timer);
  }
}

export function formatMorningCroDigestText(report) {
  const lines = [
    `[SiteReady GTM · 07:00 Morning CRO Digest]${report.dryRun ? " (DRY-RUN)" : ""}`,
  ];
  if (report.netFunnelSixLines?.text) {
    lines.push("", report.netFunnelSixLines.text, "");
  }
  if (report.dispatchReadiness) {
    const dr = report.dispatchReadiness;
    const bounceMeta =
      typeof dr.rolling_50_bounce_rate_pct === "number"
        ? ` | bounce_50=${dr.rolling_50_bounce_rate_pct}% (${dr.bounced_rolling_50 ?? 0}/${dr.sent_rolling_50 ?? 0})`
        : "";
    lines.push(
      `Dispatch Readiness: ${dr.effective_mode} (RESEND_API_KEY=${dr.resend_api_key_ready ? "ACTIVE" : "DRY_RUN_UNSET"} | GTM_LIVE_DISPATCH_ENABLED=${dr.live_dispatch_flag_active ? "ACTIVE" : "OFF"} | paused=${dr.system_paused ? "YES" : "NO"}${bounceMeta})`
    );
    if (dr.system_paused) {
      lines.push(
        `[ALERT][CIRCUIT BREAKER PAUSED] Outbound GTM queue is HALTED: ${dr.pause_reason || "system_paused=1"}. Run bounce hygiene before unpausing.`
      );
    }
  }
  if (report.queueSummary) {
    const qs = report.queueSummary;
    lines.push(
      `Primed DB_EU Leads: ${qs.total_leads} (CN_HK=${qs.cn_hk_leads} | DE_EU=${qs.de_eu_leads} | live200=${qs.live_verified_leads}) | Queue: QUEUED=${qs.queued_count} | SENT=${qs.sent_count}`
    );
  }
  lines.push(`Unpaid Warm / Sample-Downloaded Leads (${report.unpaidWarmLeads.length}):`);

  if (report.unpaidWarmLeads.length === 0) {
    lines.push("- None in current window.");
  } else {
    for (const lead of report.unpaidWarmLeads) {
      lines.push(
        `- ${lead.domain} [${lead.sub_vertical}/${lead.entity_region}] status=${lead.outreach_status} events=${lead.intent_event_count} -> ${lead.scorecard_url}`
      );
    }
  }

  if (Array.isArray(report.topDeEuLinkedinLeads) && report.topDeEuLinkedinLeads.length > 0) {
    lines.push(
      "",
      `Top DE_EU High-ACV LinkedIn-Only Leads (UWG § 7 Safe, ${report.topDeEuLinkedinLeads.length}/3):`
    );
    for (const item of report.topDeEuLinkedinLeads) {
      lines.push(
        `- ${item.domain} [${item.sub_vertical}] wcag_err=${item.wcag_critical_count ?? 0}${item.linkedin_url ? ` -> ${item.linkedin_url}` : ""}`
      );
    }
  }

  if (Array.isArray(report.topCommunityThreads) && report.topCommunityThreads.length > 0) {
    lines.push(
      "",
      `Top Unsurfaced Community Intent Threads (Zero Auto-Post, ${report.topCommunityThreads.length}/3):`
    );
    for (const t of report.topCommunityThreads) {
      lines.push(
        `- [${t.intent_category} · ${t.intent_score}] ${t.subreddit_or_site}: ${String(t.title).slice(0, 90)} -> ${t.url}`
      );
    }
  }

  const dailyQuotaLabel = Number.parseInt(String(process.env.GTM_DAILY_QUOTA || "20"), 10) || 20;
  const autoSendModeLabel =
    report.dispatchReadiness?.effective_mode === "LIVE_RESEND_ACTIVE"
      ? `auto-send=ACTIVE · 08:00-18:00 UTC+8 <=${dailyQuotaLabel}/day`
      : `auto-send=${report.dispatchReadiness?.effective_mode || "DRY_RUN"}`;
  lines.push(
    "",
    `Top Live-Verified Outreach Queue Preview (${report.top20OutreachQueue.length}/20, ${autoSendModeLabel}):`
  );

  if (report.top20OutreachQueue.length === 0) {
    lines.push("- Queue empty.");
  } else {
    for (const item of report.top20OutreachQueue) {
      lines.push(
        `- ${item.domain} [${item.entity_region}/${item.channel}] (${item.char_count} chars)`
      );
    }
  }

  return lines.join("\n");
}

export function formatEveningIcDigestText(report) {
  const lines = [
    `[SiteReady GTM · 22:00 Evening IC Stop-Loss Governance]${report.dryRun ? " (DRY-RUN)" : ""}`,
    `Thresholds: sends>=${report.thresholds.stopLossSends} (0 dwell) | views>=${report.thresholds.stopLossViews} (0 sample/checkout)`,
    "",
  ];
  if (report.dispatchReadiness?.system_paused) {
    lines.push(
      `[ALERT][CIRCUIT BREAKER PAUSED] ${report.dispatchReadiness.pause_reason || "system_paused=1"}`,
      ""
    );
  }
  if (report.netFunnelSixLines?.text) {
    lines.push(report.netFunnelSixLines.text, "");
  }

  for (const cohort of report.cohortEvaluations) {
    const m = cohort.metrics;
    const r = cohort.rates;
    lines.push(
      `${cohort.sub_vertical}: ${cohort.flag}`,
      `  sent=${m.sent_leads} | dwell=${m.human_dwell_20s} (${r.dwellRatePct}%) | sample=${m.sample_cmyk_download} | checkout79=${m.checkout_79_click} (${r.proofOrCheckoutRatePct}%) | paid=${m.paid_79 + m.paid_annual} (${r.paidRatePct}%)`
    );
    if (cohort.pauseAutoQueue) {
      lines.push(`  ACTION: ${cohort.reason}`);
    }
  }

  lines.push("", `Unpaid Warm Domains (${report.unpaidWarmLeads.length}):`);
  if (report.unpaidWarmLeads.length === 0) {
    lines.push("- None");
  } else {
    for (const lead of report.unpaidWarmLeads.slice(0, 5)) {
      lines.push(`- ${lead.domain} (${lead.outreach_status}, ${lead.sub_vertical})`);
    }
  }

  return lines.join("\n");
}

async function sendFounderTelegramDigest({
  text,
  botToken,
  chatId,
  fetchFn,
  ledgerFetchFn,
  prodBaseUrl,
  gtmAdminToken,
  slot,
  force = false,
  enableLedger = false,
}) {
  return sendReliableTelegram({
    text,
    botToken,
    chatId,
    fetchFn,
    ledgerFetchFn,
    prodBaseUrl,
    gtmAdminToken,
    slot,
    source: `gh_digest_${slot || "unknown"}`,
    force,
    enableLedger,
  });
}

function buildEffectiveDispatchReadiness(telemetryDispatchReadiness, dryRun) {
  const cliResendSet = Boolean(
    typeof process.env.RESEND_API_KEY === "string" &&
      process.env.RESEND_API_KEY.trim().length > 0
  );
  const rawCliFlag =
    typeof process.env.GTM_LIVE_DISPATCH_ENABLED === "string"
      ? process.env.GTM_LIVE_DISPATCH_ENABLED.trim().toLowerCase()
      : "";
  const cliFlagDisabled =
    rawCliFlag === "false" || rawCliFlag === "0" || rawCliFlag === "off";

  const tel = telemetryDispatchReadiness && typeof telemetryDispatchReadiness === "object"
    ? telemetryDispatchReadiness
    : {};

  const resendReady =
    cliResendSet ||
    Boolean(tel.worker_resend_api_key_configured) ||
    Number(tel.observed_live_resend_deliveries ?? 0) > 0;
  const flagActive =
    !cliFlagDisabled && (tel.live_dispatch_flag_active !== false);
  const systemPaused = Boolean(tel.system_paused);

  let effectiveMode = "DRY_RUN_ONLY";
  if (dryRun) {
    effectiveMode = "DRY_RUN_CLI";
  } else if (systemPaused) {
    effectiveMode = "PAUSED_CIRCUIT_BREAKER";
  } else if (!flagActive) {
    effectiveMode = "DRY_RUN_FORCED_BY_FLAG";
  } else if (resendReady) {
    effectiveMode = "LIVE_RESEND_ACTIVE";
  }

  return {
    resend_api_key_ready: resendReady,
    cli_resend_api_key_configured: cliResendSet,
    worker_resend_api_key_configured: Boolean(tel.worker_resend_api_key_configured),
    live_dispatch_flag_active: flagActive,
    system_paused: systemPaused,
    observed_live_resend_deliveries: Number(tel.observed_live_resend_deliveries ?? 0),
    observed_dry_run_deliveries: Number(tel.observed_dry_run_deliveries ?? 0),
    effective_mode: effectiveMode,
  };
}

/**
 * Executes either the 07:00 `morning-cro` or 22:00 `evening-ic` GTM governance digest.
 */
export async function runDailyFunnelDigest(options = {}) {
  const slot = String(options.slot || "morning-cro").toLowerCase();
  if (slot !== "morning-cro" && slot !== "evening-ic") {
    const err = new Error(`Invalid --slot "${slot}". Expected "morning-cro" or "evening-ic".`);
    err.code = "INVALID_SLOT";
    throw err;
  }

  const dryRun = Boolean(options.dryRun);
  const prodBaseUrl = String(
    options.prodBaseUrl ??
      process.env.PROD_BASE_URL ??
      process.env.APP_URL ??
      DEFAULT_PROD_BASE_URL
  ).replace(/\/+$/, "");
  const gtmAdminToken = options.gtmAdminToken ?? process.env.GTM_ADMIN_TOKEN ?? "";

  const { telemetry, netFunnel7d, source: telemetrySource } = await fetchTelemetryJson({
    prodBaseUrl,
    gtmAdminToken,
    fetchFn: options.telemetryFetchFn ?? options.fetchFn,
    dryRun,
    telemetryData: options.telemetryData,
  });
  const netFunnelSixLines = buildSixLineNetFunnelFromSummary(netFunnel7d, telemetry);

  const rawWarmDomains =
    telemetry.top_unpaid_warm_domains ?? telemetry.unpaid_warm_leads ?? [];
  const unpaidWarmLeads = filterUnpaidWarmDomains(rawWarmDomains, prodBaseUrl);

  const thresholds = resolveThresholds(options.thresholds);
  const cumulativeRows = Array.isArray(telemetry.cumulative)
    ? telemetry.cumulative
    : Array.isArray(telemetry.cohorts)
      ? telemetry.cohorts
      : [];
  const cohortEvaluations = evaluateAllCohortsStopLoss(cumulativeRows, thresholds);
  const redLightCount = cohortEvaluations.filter((c) => c.pauseAutoQueue).length;

  const dispatchReadiness = buildEffectiveDispatchReadiness(
    telemetry.dispatch_readiness,
    dryRun
  );

  const topDeEuLinkedinLeads = (Array.isArray(telemetry.top_de_eu_linkedin_leads)
    ? telemetry.top_de_eu_linkedin_leads
    : []
  )
    .filter((item) => {
      const dom = String(item?.domain || "").trim().toLowerCase();
      return Boolean(dom) && !checkEnterpriseDenylistSync(dom).blocked;
    })
    .slice(0, 3);

  const topCommunityThreads = (Array.isArray(telemetry.community_radar_top3)
    ? telemetry.community_radar_top3
    : []
  )
    .filter((t) => {
      const title = String(t?.title || "");
      const urlStr = String(t?.url || "");
      return (
        Boolean(title) &&
        !checkEnterpriseDenylistSync(title).blocked &&
        !checkEnterpriseDenylistSync(urlStr).blocked
      );
    })
    .slice(0, 3);

  let top20OutreachQueue = [];
  if (slot === "morning-cro") {
    const candidateLeads =
      options.candidateLeads ??
      telemetry.ready_leads ??
      (dryRun ? [...BUILTIN_SAMPLE_LEADS] : []);

    if (Array.isArray(candidateLeads) && candidateLeads.length > 0) {
      let fromEmailDomain;
      if (process.env.OUTREACH_FROM_EMAIL) {
        const rawFrom = String(process.env.OUTREACH_FROM_EMAIL).trim();
        const angle = rawFrom.match(/<([^<>]+)>/);
        const addr = (angle ? angle[1] : rawFrom).trim();
        if (addr.includes("@")) {
          fromEmailDomain = addr.split("@").pop().trim();
        }
      }
      const configuredSender =
        options.senderDomain ||
        process.env.OUTREACH_SENDER_DOMAIN ||
        fromEmailDomain ||
        (dryRun ? "mail.siteready-eu.com" : undefined);

      const compiled = await compileOutreachPack({
        leads: candidateLeads,
        inPath: options.leadsInPath,
        senderDomain: configuredSender,
        prodBaseUrl,
        dryRun: dryRun || Boolean(options.offlineCompile),
        fetchFn: options.scorecardFetchFn,
      });

      const combinedQueue = [
        ...compiled.emailDrafts.map((d) => ({
          domain: d.domain,
          entity_region: d.entity_region,
          sub_vertical: d.sub_vertical,
          channel: d.channel,
          recipient: d.to,
          char_count: d.char_count,
          audit_url: d.audit_url,
          preview: d.body,
        })),
        ...compiled.linkedinNotes
          .filter((n) => n.entity_region === "DE_EU")
          .map((n) => ({
            domain: n.domain,
            entity_region: n.entity_region,
            sub_vertical: n.sub_vertical,
            channel: n.channel,
            recipient: n.linkedin_url,
            char_count: n.char_count,
            audit_url: n.audit_url,
            preview: n.note,
          })),
      ];
      top20OutreachQueue = combinedQueue.slice(0, 20);
    }
  }

  const silentUnlessActionable = Boolean(options.silentUnlessActionable);
  const hasPaidRevenue =
    cumulativeRows.some(
      (r) => Number(r?.paid_79 || 0) > 0 || Number(r?.paid_annual || 0) > 0
    ) ||
    cohortEvaluations.some(
      (c) =>
        Number(c?.paid_79 ?? c?.metrics?.paid_79 ?? 0) > 0 ||
        Number(c?.paid_annual ?? c?.metrics?.paid_annual ?? 0) > 0
    ) ||
    Number(
      netFunnel7d?.creem_revenue_usd ??
        netFunnel7d?.verified_net_usd ??
        netFunnel7d?.totals?.creem_revenue_usd ??
        0
    ) > 0;
  const isPausedP0 = Boolean(dispatchReadiness?.system_paused);
  const isActionableAlert =
    Boolean(options.forceTelegram) || hasPaidRevenue || isPausedP0;

  const report = {
    ok: true,
    slot,
    generatedAt: new Date().toISOString(),
    dryRun,
    silentUnlessActionable,
    isActionableAlert,
    autoColdEmailSent: false,
    telemetrySource,
    prodBaseUrl,
    thresholds,
    redLightCount,
    hasRedLight: redLightCount > 0,
    cohortEvaluations,
    queueSummary: telemetry.queue_summary ?? null,
    dispatchReadiness,
    topDeEuLinkedinLeads: silentUnlessActionable ? [] : topDeEuLinkedinLeads,
    topCommunityThreads: silentUnlessActionable ? [] : topCommunityThreads,
    unpaidWarmLeads,
    top20OutreachQueue,
    netFunnel7d: netFunnel7d ?? null,
    netFunnelSixLines,
    digestText: "",
    telegram: { sent: false, reason: dryRun ? "dry_run_mode" : "not_attempted" },
  };

  report.digestText =
    slot === "morning-cro"
      ? formatMorningCroDigestText(report)
      : formatEveningIcDigestText(report);

  const stepSummaryPath = String(process.env.GITHUB_STEP_SUMMARY ?? "").trim();
  if (stepSummaryPath && netFunnelSixLines?.markdown) {
    try {
      fs.appendFileSync(stepSummaryPath, `\n${netFunnelSixLines.markdown}\n`, "utf8");
    } catch {
      // Non-fatal if GITHUB_STEP_SUMMARY is unwritable
    }
  }

  if (silentUnlessActionable && !isActionableAlert) {
    report.telegram = {
      sent: false,
      skipped: true,
      reason: "silent_unless_paid_or_p0",
    };
  } else if (!dryRun || options.sendTelegram === true) {
    report.telegram = await sendFounderTelegramDigest({
      text: report.digestText,
      botToken: options.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN,
      chatId:
        options.telegramChatId ||
        process.env.TELEGRAM_CRO_CHAT_ID ||
        process.env.TELEGRAM_CHAT_ID,
      fetchFn: options.telegramFetchFn ?? options.fetchFn,
      ledgerFetchFn: options.telemetryFetchFn ?? options.fetchFn,
      prodBaseUrl,
      gtmAdminToken,
      slot,
      force: Boolean(options.forceTelegram),
      enableLedger: Boolean(
        options.enableLedger ??
          (!dryRun && gtmAdminToken && !options.telegramFetchFn && !options.fetchFn)
      ),
    });

    if (
      !dryRun &&
      slot === "morning-cro" &&
      report.telegram.sent &&
      gtmAdminToken &&
      topCommunityThreads.length > 0
    ) {
      const effectiveFetch = options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch;
      await effectiveFetch(`${prodBaseUrl}/api/internal/gtm-telemetry`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gtmAdminToken}`,
          "Content-Type": "application/json",
          "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-GtmGovernance/1.0",
        },
        body: JSON.stringify({
          action: "mark_community_surfaced",
          thread_ids: topCommunityThreads.map((t) => t.thread_id),
        }),
      }).catch(() => null);
    }
  }

  if (options.outPath) {
    const outTarget = path.resolve(options.outPath);
    fs.mkdirSync(path.dirname(outTarget), { recursive: true });
    fs.writeFileSync(outTarget, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

function parseCliArgs(argv) {
  const opts = {
    slot: "morning-cro",
    dryRun: false,
    forceTelegram: false,
    silentUnlessActionable: false,
    leadsInPath: undefined,
    outPath: undefined,
    prodBaseUrl: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--slot" && argv[i + 1]) {
      opts.slot = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--slot=")) {
      opts.slot = arg.slice("--slot=".length);
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--force-telegram") {
      opts.forceTelegram = true;
    } else if (arg === "--silent-unless-actionable") {
      opts.silentUnlessActionable = true;
    } else if (arg === "--leads-in" && argv[i + 1]) {
      opts.leadsInPath = argv[i + 1];
      i += 1;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outPath = argv[i + 1];
      i += 1;
    } else if (arg === "--prod-base-url" && argv[i + 1]) {
      opts.prodBaseUrl = argv[i + 1];
      i += 1;
    }
  }

  return opts;
}

async function runCli() {
  try {
    const cliOpts = parseCliArgs(process.argv.slice(2));
    const report = await runDailyFunnelDigest(cliOpts);
    process.stdout.write(`${report.digestText}\n\n`);
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: report.ok,
          slot: report.slot,
          dryRun: report.dryRun,
          autoColdEmailSent: report.autoColdEmailSent,
          telemetrySource: report.telemetrySource,
          redLightCount: report.redLightCount,
          flags: report.cohortEvaluations.map((c) => ({
            sub_vertical: c.sub_vertical,
            flag: c.flag,
          })),
          unpaidWarmCount: report.unpaidWarmLeads.length,
          top20QueueCount: report.top20OutreachQueue.length,
          telegram: report.telegram,
        },
        null,
        2
      )}\n`
    );
    const hasTgEnv = Boolean(
      String(process.env.TELEGRAM_BOT_TOKEN || "").trim() &&
        String(process.env.TELEGRAM_CRO_CHAT_ID || process.env.TELEGRAM_CHAT_ID || "").trim()
    );
    if (
      !report.dryRun &&
      hasTgEnv &&
      !report.telegram?.sent &&
      !report.telegram?.skipped
    ) {
      process.stderr.write(
        `::error::[daily-funnel-digest] Telegram delivery failed for slot=${report.slot}: ${JSON.stringify(report.telegram)}\n`
      );
      process.exitCode = 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[daily-funnel-digest] ABORT: ${message}\n`);
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  runCli();
}
