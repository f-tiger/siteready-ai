#!/usr/bin/env node
/**
 * SiteReady AI — Self-Throttling Jitter Dispatcher & Automated Lifecycle Drip Scheduler
 * (`tools/gtm/auto-dispatcher.mjs`)
 *
 * Governance & Anti-Spam Boundaries (`AGENTS.md` & `GEMINI.md`):
 * 1. Zero Unsolicited Emails in `--dry-run` or Missing API Key:
 *    Whenever `--dry-run` is passed, `options.dryRun === true`, or `RESEND_API_KEY` is
 *    empty/unset, ZERO network requests are sent to `https://api.resend.com/emails`.
 *    Deterministic `dryrun_msg_<queue_id>` IDs are recorded instead.
 * 2. Primary Domain Protection:
 *    Hard-aborts non-zero whenever `OUTREACH_FROM_EMAIL` uses `agiscorecard.com` or any
 *    `*.agiscorecard.com` subdomain (even in `--dry-run`).
 * 3. Negative ICP & UWG § 7 Enforcement:
 *    Re-verifies every queued job right before dispatch against `checkEnterpriseDenylistSync`,
 *    `DE_EU` cold-email prohibition, `gtm_suppressions`, and live `PAID_79` / `PAID_ANNUAL`
 *    payment status (`SKIPPED_ALREADY_PAID`).
 * 4. RFC 8058 One-Click Unsubscribe:
 *    Attaches canonical HMAC-SHA256 signed `List-Unsubscribe` & `List-Unsubscribe-Post`
 *    headers matching `/api/public/unsubscribe`.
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

export const DEFAULT_PROD_BASE_URL = "https://siteready.agiscorecard.com";
export const DEFAULT_DRY_RUN_FROM_EMAIL = "audit@mail.siteready-eu.com";
export const DEFAULT_GTM_UNSUB_HMAC_SECRET = "siteready-gtm-unsub-local-hmac-secret";
export const FORBIDDEN_SENDER_ROOT = "agiscorecard.com";
export const DISPATCHER_PROBE_USER_AGENT =
  "FleetAnalyticsProbe/1.0 SiteReadyAI-AutoDispatcher/1.0";

export const GTM_DRIP_STEP_TYPES = Object.freeze([
  "INITIAL_CNY_AUDIT",
  "WARM_NUDGE_DELAYED",
  "FOLLOWUP_GEO_AND_DPP_UPGRADE",
  "TRANSIT_UPGRADE_D3",
  "TRANSIT_UPGRADE_D14",
  "TRANSIT_UPGRADE_D25",
]);

const PRESALE_STEPS = new Set([
  "INITIAL_CNY_AUDIT",
  "WARM_NUDGE_DELAYED",
  "FOLLOWUP_GEO_AND_DPP_UPGRADE",
]);
const SIMPLE_EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const DOMAIN_SLUG_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const LIVE_AUDIT_OUT_OF_SCOPE_RE =
  /Enterprise Out-of-Scope|Ungültige Domain-Kennung|Zero Enterprise Scan Executed/i;
const HTML_TAG_RE = /<\/?[a-z][a-z0-9-]*(\s[^>]*)?>/i;
const MARKDOWN_LINK_RE = /\[[^\]]+\]\(\s*https?:\/\//i;
const URL_GLOBAL_RE = /https?:\/\/[^\s<>"')]+/gi;

export function normalizeDomainSlug(raw) {
  if (typeof raw !== "string") return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const cleaned = decoded
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");

  if (!cleaned || cleaned.length > 253) return null;
  if (!DOMAIN_SLUG_RE.test(cleaned)) return null;
  return cleaned;
}

/**
 * Validates `OUTREACH_FROM_EMAIL` (plain email or `"Display Name <email@domain>"`),
 * rejecting empty/malformed values and `agiscorecard.com` / `*.agiscorecard.com`.
 */
export function assertSafeOutreachFromEmail(fromEmail) {
  const raw = typeof fromEmail === "string" ? fromEmail.trim() : "";
  if (!raw) {
    throw new Error(
      "MISSING_OUTREACH_FROM_EMAIL: OUTREACH_FROM_EMAIL must be a non-empty sender address."
    );
  }
  if (/[\r\n]/.test(raw)) {
    throw new Error("INVALID_OUTREACH_FROM_EMAIL: Newline characters are prohibited.");
  }

  let candidateEmail = raw;
  const angleMatch = raw.match(/^([^<>]+)<\s*([^<>\s]+)\s*>$/);
  if (angleMatch) {
    candidateEmail = angleMatch[2].trim();
  } else if (raw.includes("<") || raw.includes(">")) {
    throw new Error(`INVALID_OUTREACH_FROM_EMAIL: Malformed angle-addr "${raw}".`);
  }

  if (!SIMPLE_EMAIL_RE.test(candidateEmail)) {
    throw new Error(`INVALID_OUTREACH_FROM_EMAIL: Malformed email address "${raw}".`);
  }

  const emailLower = candidateEmail.toLowerCase();
  const senderDomain = normalizeDomainSlug(emailLower.slice(emailLower.lastIndexOf("@") + 1));
  if (!senderDomain) {
    throw new Error(`INVALID_OUTREACH_FROM_EMAIL: Invalid sender domain in "${raw}".`);
  }

  if (
    senderDomain === FORBIDDEN_SENDER_ROOT ||
    senderDomain.endsWith(`.${FORBIDDEN_SENDER_ROOT}`)
  ) {
    throw new Error(
      `FORBIDDEN_SENDER_DOMAIN: Outreach sender "${raw}" cannot use primary brand domain ${FORBIDDEN_SENDER_ROOT} or its subdomains.`
    );
  }

  const entCheck = checkEnterpriseDenylistSync(senderDomain);
  if (entCheck.blocked) {
    throw new Error(
      `FORBIDDEN_SENDER_DOMAIN: Sender domain "${senderDomain}" is excluded by Negative ICP.`
    );
  }

  let displayName = angleMatch ? angleMatch[1].trim() : "";
  if (displayName) {
    // Strip outer quotes if already quoted, then quote safely if RFC 5322 specials (:;,@()[]) appear
    if (displayName.startsWith('"') && displayName.endsWith('"') && displayName.length >= 2) {
      displayName = displayName.slice(1, -1).replace(/\\"/g, '"').trim();
    }
    if (/[:;,@()[\]\\]/.test(displayName)) {
      displayName = `"${displayName.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    }
  }

  return {
    formattedFrom: angleMatch ? `${displayName} <${emailLower}>` : emailLower,
    email: emailLower,
    domain: senderDomain,
    isVerifiedSitereadyEuDomain:
      senderDomain === "siteready-eu.com" || senderDomain.endsWith(".siteready-eu.com"),
  };
}

export function sanitizeHttpErrorBody(rawText, maxLen = 360) {
  const cleaned = String(rawText ?? "")
    .replace(/re_[A-Za-z0-9_]{8,}/g, "re_[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+/gi, "Bearer [REDACTED]")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "(empty response body)";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

export function detectCloudflareWafChallenge(res, bodyText = "") {
  const cfMitigated =
    typeof res?.headers?.get === "function" ? String(res.headers.get("cf-mitigated") ?? "") : "";
  if (cfMitigated.toLowerCase().includes("challenge")) {
    return true;
  }
  const sample = String(bodyText ?? "").slice(0, 1200);
  return (
    /<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(sample) ||
    /cf-browser-verification|__cf_chl_opt|Enable JavaScript and cookies to continue/i.test(sample)
  );
}

function escapeHtmlAttrOrText(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatResendEmailPayload({ from, to, subject, text, html, headers }) {
  const validated = assertSafeOutreachFromEmail(from);
  const recipient = String(to ?? "").trim().toLowerCase();
  if (!SIMPLE_EMAIL_RE.test(recipient)) {
    throw new Error(`INVALID_RESEND_RECIPIENT: "${String(to)}" is not a valid email address.`);
  }
  const cleanSubject = String(subject ?? "").replace(/[\r\n]+/g, " ").trim();
  const cleanText = String(text ?? "").trim();
  const cleanHtml = typeof html === "string" ? html.trim() : "";
  if (!cleanSubject || !cleanText) {
    throw new Error("INVALID_RESEND_PAYLOAD: Both subject and text body must be non-empty.");
  }
  return {
    from: validated.formattedFrom,
    to: [recipient],
    subject: cleanSubject,
    text: cleanText,
    ...(cleanHtml ? { html: cleanHtml } : {}),
    ...(headers && typeof headers === "object" ? { headers } : {}),
  };
}

const SSRF_SAFE_PUBLIC_DOMAIN_RE = /^([a-z0-9-]+\.)+[a-z]{2,}$/i;
const FORBIDDEN_INTERNAL_TLDS = [".localhost", ".local", ".internal", ".arpa", ".home.arpa"];

function extractNumericLlmsCandidate(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === "string" && /^\d{3}$/.test(raw.trim())) {
    return Number.parseInt(raw.trim(), 10);
  }
  return null;
}

function resolveStoredJobLlmsTxtStatus(job) {
  if (!job || typeof job !== "object") {
    return { resolved: false, llms_status: 0, verified_404: false };
  }

  const directCandidates = [
    job.llms_status,
    job.llmsTxtStatus,
    job.cut3_geo_llms?.llmsTxtStatus,
    job.cut3_ai_procurement_ecoback?.llmsTxtStatus,
    job.cut3?.llmsTxtHttpStatus,
  ];

  for (const raw of directCandidates) {
    const code = extractNumericLlmsCandidate(raw);
    if (code === 404 || code === 410) {
      return { resolved: true, llms_status: 404, verified_404: true };
    }
    if (code === 200) {
      return { resolved: true, llms_status: 200, verified_404: false };
    }
  }

  let parsedSnap = null;
  if (typeof job.audit_snapshot_json === "string" && job.audit_snapshot_json.trim()) {
    try {
      const parsed = JSON.parse(job.audit_snapshot_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        parsedSnap = parsed;
      }
    } catch {
      parsedSnap = null;
    }
  } else if (
    job.audit_snapshot_json &&
    typeof job.audit_snapshot_json === "object" &&
    !Array.isArray(job.audit_snapshot_json)
  ) {
    parsedSnap = job.audit_snapshot_json;
  }

  if (parsedSnap) {
    const snapCandidates = [
      parsedSnap.llms_status,
      parsedSnap.llmsTxtStatus,
      parsedSnap.cut3_geo_llms?.llmsTxtStatus,
      parsedSnap.cut3_ai_procurement_ecoback?.llmsTxtStatus,
      parsedSnap.cut3?.llmsTxtHttpStatus,
    ];
    for (const raw of snapCandidates) {
      const code = extractNumericLlmsCandidate(raw);
      if (code === 404 || code === 410) {
        return { resolved: true, llms_status: 404, verified_404: true };
      }
      if (code === 200) {
        return { resolved: true, llms_status: 200, verified_404: false };
      }
    }
  }

  return { resolved: false, llms_status: 0, verified_404: false };
}

function normalizeSsrfSafeLlmsDomain(rawDomain) {
  if (typeof rawDomain !== "string") return null;
  const trimmed = rawDomain.trim().toLowerCase().replace(/\.+$/, "");
  if (!trimmed || trimmed.length > 253) return null;
  if (/[\s/@:?#\\]/.test(trimmed)) return null;
  if (!SSRF_SAFE_PUBLIC_DOMAIN_RE.test(trimmed)) return null;
  if (net.isIP(trimmed) !== 0) return null;
  if (
    trimmed === "localhost" ||
    FORBIDDEN_INTERNAL_TLDS.some((tld) => trimmed.endsWith(tld))
  ) {
    return null;
  }
  const labels = trimmed.split(".");
  if (labels.some((lbl) => !lbl || lbl.startsWith("-") || lbl.endsWith("-"))) {
    return null;
  }
  if (checkEnterpriseDenylistSync(trimmed).blocked) {
    return null;
  }
  return trimmed;
}

/**
 * Truth-driven per-domain `/llms.txt` status verifier (`GEMINI.md` §3 & §6):
 * 1. Checks pre-resolved `job.llms_status` or `job.audit_snapshot_json` (`404` / `200`).
 * 2. Otherwise (when `fetchFn` is provided and not `--dry-run`), executes an SSRF-safe
 *    4s-timeout `GET https://${cleanDomain}/llms.txt`:
 *    - Returns `{ llms_status: 404, verified_404: true }` ONLY on explicit HTTP `404` / `410`.
 *    - Returns `{ llms_status: 200, verified_404: false }` on HTTP `200` non-HTML Markdown.
 *    - Returns `{ llms_status: status || 0, verified_404: false }` on timeout, WAF, HTML SPA shell, or other statuses.
 */
export async function probeDomainLlmsTxtStatus(
  domain,
  { fetchFn, timeoutMs = 4000, job, dryRun = false } = {}
) {
  const stored = resolveStoredJobLlmsTxtStatus(job);
  if (stored.resolved) {
    return {
      llms_status: stored.llms_status,
      verified_404: stored.verified_404,
    };
  }

  const cleanDomain = normalizeSsrfSafeLlmsDomain(domain ?? job?.domain);
  if (!cleanDomain || dryRun || typeof fetchFn !== "function") {
    return {
      llms_status: 0,
      verified_404: false,
    };
  }

  const controller = new AbortController();
  const safeTimeoutMs = Math.max(250, Math.min(10_000, Number(timeoutMs) || 4000));
  const timer = setTimeout(() => controller.abort(), safeTimeoutMs);

  try {
    const res = await fetchFn(`https://${cleanDomain}/llms.txt`, {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept: "text/plain, text/markdown;q=0.9, */*;q=0.5",
        "User-Agent": DISPATCHER_PROBE_USER_AGENT,
      },
      signal: controller.signal,
    });

    const status = Number(res?.status) || 0;
    const contentType =
      typeof res?.headers?.get === "function"
        ? String(res.headers.get("content-type") ?? "").toLowerCase()
        : "";
    const rawBody =
      typeof res?.text === "function" ? await res.text().catch(() => "") : "";
    const snippet = String(rawBody ?? "").slice(0, 4096);

    if (detectCloudflareWafChallenge(res, snippet)) {
      return {
        llms_status: status,
        verified_404: false,
      };
    }

    if (status === 404 || status === 410) {
      return {
        llms_status: 404,
        verified_404: true,
      };
    }

    if (status === 200) {
      const isHtml =
        contentType.includes("text/html") || /<!doctype html|<html/i.test(snippet);
      if (!isHtml) {
        return {
          llms_status: 200,
          verified_404: false,
        };
      }
      return {
        llms_status: 0,
        verified_404: false,
      };
    }

    return {
      llms_status: status,
      verified_404: false,
    };
  } catch {
    return {
      llms_status: 0,
      verified_404: false,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds the compact above-the-fold EU/German statutory penalty + $79 pre-CNY QR lock
 * multipart HTML + plain-text email (zero external <img> tags so inbox placement is preserved
 * without "blocked external images" warnings, and primary CTA button fits on mobile Screen 1).
 */
export function buildPenaltyFirstVisualEmail({
  job,
  prodBaseUrl,
  unsubscribeUrl,
  llmsProbe,
}) {
  const cleanBase = String(prodBaseUrl || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "");
  const cleanDomain =
    normalizeDomainSlug(job?.domain) ||
    String(job?.domain ?? "storefront.example")
      .trim()
      .toLowerCase();
  const safeDomainHtml = escapeHtmlAttrOrText(cleanDomain);
  const safeDomainLabel = safeDomainHtml.replace(/\./g, "&#8203;.");

  const rawTextBody = String(job?.text_body ?? "");
  const urlFromBodyMatch = rawTextBody.match(URL_GLOBAL_RE);
  let extractedSkuFromUrl = "";
  if (urlFromBodyMatch?.[0]) {
    try {
      extractedSkuFromUrl = new URL(urlFromBodyMatch[0]).searchParams.get("sku") || "";
    } catch {
      extractedSkuFromUrl = "";
    }
  }
  const rawSku =
    String(job?.flagship_sku || extractedSkuFromUrl || "DPP-SKU")
      .trim()
      .slice(0, 24) || "DPP-SKU";
  const safeSkuHtml = escapeHtmlAttrOrText(rawSku);

  const wcagMatch = rawTextBody.match(/(\d+)\s*处\s*BFSG/);
  const wcagCount = Math.max(
    1,
    Number(job?.wcag_critical_count ?? (wcagMatch ? wcagMatch[1] : 3)) || 3
  );

  const stepType = String(job?.step_type || "INITIAL_CNY_AUDIT");
  const isWarmNudge = stepType === "WARM_NUDGE_DELAYED";
  const isFollowupUpgrade = stepType === "FOLLOWUP_GEO_AND_DPP_UPGRADE";

  const fallbackRawUrl = isWarmNudge
    ? `${cleanBase}/eu-battery?domain=${encodeURIComponent(cleanDomain)}&sku=${encodeURIComponent(rawSku)}&lock_mode=pre_cny`
    : `${cleanBase}/scorecard/eu-audit/${encodeURIComponent(cleanDomain)}?domain=${encodeURIComponent(cleanDomain)}&sku=${encodeURIComponent(rawSku)}&lock_mode=pre_cny`;

  const utmWrappedText = ensureStandardOutreachUtmInText(
    urlFromBodyMatch?.[0] || fallbackRawUrl,
    {
      stepType,
      cohortBucket: job?.cohort_bucket,
      cohortTrack: job?.cohort_track,
      hookId: job?.hook_angle,
    }
  );
  const trackingUrl = (utmWrappedText.match(URL_GLOBAL_RE) ?? [fallbackRawUrl])[0];
  const safeTrackingHref = escapeHtmlAttrOrText(trackingUrl);

  let cleanDisplayHost = "siteready.agiscorecard.com";
  try {
    cleanDisplayHost = new URL(cleanBase).host;
  } catch {
    cleanDisplayHost = "siteready.agiscorecard.com";
  }
  const displayUrl = isWarmNudge
    ? `${cleanDisplayHost}/eu-battery?domain=${cleanDomain}`
    : `${cleanDisplayHost}/scorecard/eu-audit/${cleanDomain}`;
  const safeDisplayUrlHtml = escapeHtmlAttrOrText(displayUrl);
  const safeUnsubHref = escapeHtmlAttrOrText(unsubscribeUrl || `${cleanBase}/api/public/unsubscribe`);

  const storedLlms = resolveStoredJobLlmsTxtStatus(job);
  const verifiedLlms404 =
    llmsProbe && typeof llmsProbe === "object"
      ? llmsProbe.llms_status === 404 && llmsProbe.verified_404 === true
      : job?.verified_llms_404 === true ||
        (storedLlms.resolved && storedLlms.llms_status === 404 && storedLlms.verified_404 === true);

  const bullet3GapClauseHtml = verifiedLlms404
    ? "（另实测 /llms&#8203;.txt 返回 404，AI 采购索引缺失）"
    : "（叠加 § 14 BFSG 现行 EN 301 549 V3.2.1 / V4.1.1 前瞻基准与 EU 2023/1542 Art. 77 扫码履约缺口）";
  const bullet3GapClauseText = verifiedLlms404
    ? "（另实测 /llms.txt 返回 404，AI 采购索引缺失）"
    : "（叠加 § 14 BFSG 现行 EN 301 549 V3.2.1 / V4.1.1 前瞻基准与 EU 2023/1542 Art. 77 扫码履约缺口）";

  const subject = isWarmNudge
    ? `[GS1 / EU 2023/1542] Pre-GTIN CMYK K100 QR Readiness Report for ${cleanDomain}`
    : isFollowupUpgrade
      ? `[GS1 / EU 2023/1542] [实测工具更新] Technical Pre-Check & QR Readiness Report for ${cleanDomain} (${wcagCount} DOM findings)`
      : `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${cleanDomain} (${wcagCount} DOM findings)`;

  const preheaderText = isFollowupUpgrade
    ? `工程预检工具更新：已为 ${safeDomainLabel} 开放 BFSG 无障碍（EN 301 549 V3.2.1 / V4.1.1）与 EU 2023/1542 电池二维码在线核验；印厂截单前 $79 锁定自有域 CMYK K100 矢量码（100% 抵扣年费）。`
    : `GS1 Digital Link / EU 2023/1542 Art. 77 & BFSG 自动化技术预检报告：印厂截单前 $79 锁定自有域 CMYK K100 矢量码（100% 抵扣年费）。`;

  const bannerEyebrowHtml = isFollowupUpgrade
    ? "GS1 / EU 2023/1542 工程预检更新 · 新增 BFSG / EU 电池二维码在线实测"
    : "GS1 Digital Link &amp; EU 2023/1542 Art. 77 · 自动化技术预检与印前就绪报告";

  const ctaButtonLabel = isWarmNudge
    ? `无需先备齐 GTIN · 立即用 $79 锁定 ${safeSkuHtml} 印厂矢量码 →`
    : isFollowupUpgrade
      ? `在线核验 ${wcagCount} 处 DOM 检测项与二维码缺口 · $79 锁定 ${safeSkuHtml} 印厂矢量码 →`
      : `查看 ${wcagCount} 处 DOM 技术预检详情并锁定 $79 印厂矢量码 →`;

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtmlAttrOrText(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
    ${preheaderText}
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:6px 6px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;">

          <tr>
            <td style="background-color:#0f172a;padding:11px 16px;border-bottom:2px solid #4f46e5;">
              <div style="font-size:11px;font-weight:700;color:#c7d2fe;letter-spacing:0.4px;">
                ${bannerEyebrowHtml}
              </div>
              <div style="padding-top:3px;font-size:16px;font-weight:800;color:#ffffff;line-height:1.3;">
                Technical Pre-Check &amp; CMYK K100 QR Readiness Summary
              </div>
              <div style="padding-top:3px;font-size:12px;color:#e2e8f0;line-height:1.35;">
                受检域名：<strong style="color:#ffffff;">${safeDomainLabel}</strong>（参考型号 <strong style="color:#ffffff;">${safeSkuHtml}</strong>）自动化 DOM 与扫码链路摘要
              </div>
            </td>
          </tr>

          <tr>
            <td style="padding:10px 14px 8px 14px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:9px 11px;font-size:12.5px;line-height:1.45;color:#1e293b;">
                <tr>
                  <td style="padding-bottom:6px;">
                    <strong>1. GS1 Digital Link 扫码解析（EU 2023/1542 Art. 77）：</strong>商品页尚未检出公开 <strong>/01/{GTIN-14}/21/{SN}</strong> 电池护照二维码路由；支持按欧盟 Nov 2026 v4 指南仅填一阶必填规格（自动豁免未定稿碳足迹项）。
                  </td>
                </tr>
                <tr>
                  <td style="padding-bottom:6px;">
                    <strong>2. 独立站前端无障碍检测（§ 14 BFSG / EN 301 549 V3.2.1）：</strong>自动化抽检发现 <strong>${wcagCount} 处可机测 DOM 待修复项</strong>（含 V4.1.1 前瞻基准），已生成对应修复建议清单。
                  </td>
                </tr>
                <tr>
                  <td>
                    <strong>3. 印前矢量与出货时序：</strong>支持在包装刀版定稿前预先绑定自有域 CNAME 并导出纯黑 <code>0 0 0 1 setcmykcolor</code> 矢量码，避免到港后重贴标${bullet3GapClauseHtml}。
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding:2px 14px 12px 14px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0f172a;border-radius:8px;">
                <tr>
                  <td style="padding:11px 14px;text-align:center;">
                    <div style="font-size:13px;font-weight:700;color:#f8fafc;line-height:1.4;">
                      印厂截单前 <span style="color:#38bdf8;font-size:15px;font-weight:800;">$79</span> 预留自有域（id&#8203;.${safeDomainLabel}）印厂 CMYK K100 矢量码（另有 $9.90 单 SKU 快修包）
                    </div>
                    <div style="font-size:11.5px;color:#cbd5e1;margin-top:3px;">
                      先行印箱发运、在途云端补填一阶规格书 · <strong>已付金额可 100% 全额抵扣年度方案</strong>
                    </div>
                    <div style="margin-top:9px;">
                      <a href="${safeTrackingHref}" target="_blank" rel="noopener" style="display:block;background-color:#4f46e5;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:11px 14px;border-radius:6px;">
                        ${ctaButtonLabel}
                      </a>
                    </div>
                    <div style="font-size:11px;color:#94a3b8;margin-top:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">
                      技术报告链接：<a href="${safeTrackingHref}" style="color:#7dd3fc;text-decoration:underline;">${safeDisplayUrlHtml}</a>
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding:0 14px 10px 14px;">
              <div style="background-color:#f0fdf4;border:1px solid #bbf7d0;border-radius:7px;padding:8px 11px;font-size:12px;line-height:1.45;color:#166534;">
                <strong>🔒 免外链样张获取：</strong>如内网不便访问外链，可直接<strong>回复「样张」</strong>获取 ${safeSkuHtml} 印厂 CMYK K100 矢量码样张（PDF/EPS）与 ${wcagCount} 处 DOM 修复参考附件。
              </div>
            </td>
          </tr>

          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:10px 14px;font-size:11px;line-height:1.5;color:#64748b;">
              <strong style="color:#334155;">SiteReady Engineering Diagnostics</strong> · audit@mail&#8203;.siteready-eu&#8203;.com<br>
              <span style="color:#94a3b8;">参考标准：§ 14 BFSG（现行 EN 301 549 V3.2.1 基准及 V4.1.1 前瞻）与 EU 2023/1542 Art. 77；自动 DOM 抽检覆盖 ~35% 可机测 WCAG 2.2 AA 规则，非法律意见。<a href="${safeUnsubHref}" style="color:#64748b;text-decoration:underline;">一键退订</a>或回 TD。</span>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = `【${isFollowupUpgrade ? "GS1 / EU 2023/1542 工程预检更新 · 新增 BFSG / EU 电池二维码在线实测" : "GS1 Digital Link & EU 2023/1542 Art. 77 技术预检报告"}】
受检域名：${cleanDomain}（参考型号 ${rawSku}）

1. GS1 Digital Link 扫码解析（EU 2023/1542 Art. 77）：未检出公开 /01/{GTIN-14}/21/{SN} 电池护照路由；支持按 Nov 2026 欧盟 v4 指南仅填一阶必填规格。
2. 前端无障碍检测（§ 14 BFSG / EN 301 549 V3.2.1）：自动化抽检发现 ${wcagCount} 处可机测 DOM 待修复项（含 V4.1.1 前瞻基准）。
3. 印前矢量与出货时序：支持提前绑定自有域 CNAME 并导出纯黑 0 0 0 1 setcmykcolor 矢量码${bullet3GapClauseText}。

【$79 预留自有域 CMYK K100 矢量码（另有 $9.90 单 SKU 快修包 · 100% 抵扣升级）】
查看 ${wcagCount} 处 DOM 技术预检详情与二维码样张预览：
${trackingUrl}

🔒 如不便访问外链，直接回复“样张”，可获取 ${rawSku} 的 CMYK K100 矢量码 PDF/EPS 样张与修复清单附件。
--
SiteReady Engineering Diagnostics (audit@mail.siteready-eu.com) | 参考 BFSG / EN 301 549 V3.2.1 (含 V4.1.1 前瞻) 与 EU 2023/1542 Art. 77；自动抽检覆盖 ~35% WCAG 2.2 AA，非法律意见。退订：${unsubscribeUrl || cleanBase}`;

  return {
    subject,
    html,
    text,
  };
}

export function appendCiStepSummary(markdownBlock) {
  const summaryPath = String(process.env.GITHUB_STEP_SUMMARY ?? "").trim();
  if (!summaryPath || !markdownBlock) return false;
  try {
    fs.appendFileSync(summaryPath, `${markdownBlock}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

export async function notifyTelegramDispatchFailure({ env = {}, summaryText, telegramFetchFn }) {
  const token = String(env.TELEGRAM_BOT_TOKEN ?? "").trim();
  const chatId = String(env.TELEGRAM_CRO_CHAT_ID ?? env.TELEGRAM_CHAT_ID ?? "").trim();
  if (!token || !chatId || !summaryText) return false;
  const fetchImpl =
    typeof telegramFetchFn === "function"
      ? telegramFetchFn
      : process.env.VITEST
        ? null
        : globalThis.fetch;
  if (typeof fetchImpl !== "function") return false;
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: String(summaryText).slice(0, 3800),
        disable_web_page_preview: true,
      }),
    });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

/**
 * Computes the 1-indexed daily warm-up quota ramp matching Track A1 (`autonomy-controller.ts`):
 * - Days 1..4   => min(10, maxDailyCap)
 * - Days 5..8   => min(16, maxDailyCap)
 * - Days 9..12  => min(24, maxDailyCap)
 * - Days 13..16 => min(32, maxDailyCap)
 * - Day >= 17   => maxDailyCap (default 40)
 */
export function computeDailyWarmupQuota({ warmupStartedAt, nowIso, maxDailyCap } = {}) {
  const parsedCap = Number.parseInt(String(maxDailyCap ?? 40), 10);
  const cap = Number.isFinite(parsedCap) && parsedCap >= 1 ? parsedCap : 40;

  const nowMs = nowIso && Number.isFinite(Date.parse(nowIso)) ? Date.parse(nowIso) : Date.now();
  const startMs =
    warmupStartedAt && Number.isFinite(Date.parse(warmupStartedAt))
      ? Date.parse(warmupStartedAt)
      : Number.NaN;

  const dayNumber = Number.isFinite(startMs)
    ? Math.max(1, Math.floor((nowMs - startMs) / 86_400_000) + 1)
    : 1;

  if (dayNumber <= 4) return Math.min(10, cap);
  if (dayNumber <= 8) return Math.min(16, cap);
  if (dayNumber <= 12) return Math.min(24, cap);
  if (dayNumber <= 16) return Math.min(32, cap);
  return cap;
}

export function resolveUnsubscribeSecret(env = {}) {
  return (
    String(env?.RESEND_WEBHOOK_SECRET ?? "").trim() ||
    String(env?.GTM_ADMIN_TOKEN ?? "").trim() ||
    String(env?.DPP_MAGIC_LINK_SECRET ?? "").trim() ||
    DEFAULT_GTM_UNSUB_HMAC_SECRET
  );
}

export async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await globalThis.crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function buildSignedUnsubscribeUrl({ baseOrigin, domain, email, secret }) {
  const normalizedDomain = normalizeDomainSlug(domain);
  if (!normalizedDomain) {
    throw new Error(`INVALID_DOMAIN: Cannot sign unsubscribe URL for "${String(domain)}".`);
  }
  const normalizedEmail = String(email ?? "").trim().toLowerCase();
  const cleanOrigin = String(baseOrigin || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "");
  const payload = `gtm-unsub:v1:${normalizedDomain}:${normalizedEmail}`;
  const sigHex = await hmacSha256Hex(secret, payload);
  return `${cleanOrigin}/api/public/unsubscribe?domain=${encodeURIComponent(
    normalizedDomain
  )}&email=${encodeURIComponent(normalizedEmail)}&sig=${sigHex}`;
}

export function buildRfc8058Headers(unsubscribeUrl) {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

function getUtcDayBounds(nowIso) {
  const d = new Date(nowIso);
  const startMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
  const endMs = startMs + 86_400_000;
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

function resolveVerticalWeight(subVertical, autonomyState) {
  const vertical = String(subVertical ?? "").trim().toUpperCase();
  if (vertical === "EBIKE") {
    return Number(autonomyState?.weight_ebike ?? 100);
  }
  if (vertical === "BALCONY_STORAGE") {
    return Number(autonomyState?.weight_balcony_storage ?? 100);
  }
  if (vertical === "PORTABLE_POWER") {
    return Number(autonomyState?.weight_portable_power ?? 100);
  }
  return 100;
}

export function stripStandardUtmFromText(text) {
  return String(text ?? "").replace(URL_GLOBAL_RE, (matchedUrl) => {
    try {
      const parsed = new URL(matchedUrl);
      for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
        parsed.searchParams.delete(k);
      }
      return parsed.toString();
    } catch {
      return matchedUrl;
    }
  });
}

export function ensureStandardOutreachUtmInText(text, options = {}) {
  const cohortBucket =
    options.cohortBucket === "digital_30" || options.cohortTrack === "PURE_DIGITAL_30"
      ? "digital_30"
      : "battery_70";
  const defaultHook =
    options.stepType === "WARM_NUDGE_DELAYED"
      ? "warm_nudge"
      : options.stepType === "FOLLOWUP_GEO_AND_DPP_UPGRADE"
        ? "followup_geo_dpp"
        : options.stepType === "TRANSIT_UPGRADE_D3"
          ? "transit_d3"
          : options.stepType === "TRANSIT_UPGRADE_D14"
            ? "transit_d14"
            : options.stepType === "TRANSIT_UPGRADE_D25"
              ? "transit_d25"
              : "cny_print";
  const hookId =
    String(options.hookId || defaultHook)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_") || "cny_print";

  return String(text ?? "").replace(URL_GLOBAL_RE, (matchedUrl) => {
    try {
      const parsed = new URL(matchedUrl);
      const inferredHook = parsed.searchParams.get("h") || hookId;
      const inferredCohort =
        parsed.searchParams.get("cohort") === "pure_digital" ? "digital_30" : cohortBucket;
      parsed.searchParams.set("utm_source", "siteready_outreach");
      parsed.searchParams.set("utm_medium", "email");
      parsed.searchParams.set("utm_campaign", `eu_v4_${inferredCohort}`);
      parsed.searchParams.set("utm_content", String(inferredHook).toLowerCase());
      return parsed.toString();
    } catch {
      return matchedUrl;
    }
  });
}

function validatePlaintextBodySafety(job) {
  const body = String(job.text_body ?? "");
  if (!body.trim()) {
    return { ok: false, reason: "empty_text_body" };
  }
  if (HTML_TAG_RE.test(body) || MARKDOWN_LINK_RE.test(body)) {
    return { ok: false, reason: "html_or_markdown_detected" };
  }
  const urls = body.match(URL_GLOBAL_RE) ?? [];
  if (urls.length !== 1) {
    return { ok: false, reason: `invalid_url_count:${urls.length}` };
  }
  const netBody = stripStandardUtmFromText(body);
  const netCodePointLen = Array.from(netBody).length;
  if (
    job.step_type === "INITIAL_CNY_AUDIT" &&
    (netBody.length >= 180 || netCodePointLen >= 180 || body.length >= 320)
  ) {
    return { ok: false, reason: "initial_cny_audit_exceeds_180_chars" };
  }
  if (
    job.step_type === "WARM_NUDGE_DELAYED" &&
    (netBody.length >= 140 || netCodePointLen >= 140 || body.length >= 280)
  ) {
    return { ok: false, reason: "warm_nudge_exceeds_140_chars" };
  }
  if (
    job.step_type === "FOLLOWUP_GEO_AND_DPP_UPGRADE" &&
    (netBody.length >= 220 || netCodePointLen >= 220 || body.length >= 360)
  ) {
    return { ok: false, reason: "followup_geo_dpp_exceeds_220_chars" };
  }
  return { ok: true, reason: null };
}

function shouldSkipForPaidStatus(outreachStatus, stepType) {
  const status = String(outreachStatus ?? "").trim().toUpperCase();
  if (status === "PAID_ANNUAL") {
    return true;
  }
  if (status === "PAID_79" && PRESALE_STEPS.has(stepType)) {
    return true;
  }
  return false;
}

async function verifyScorecardLive200({
  domain,
  prodBaseUrl,
  scorecardFetchFn,
  dryRun,
  auditLiveVerifiedHint,
}) {
  const cleanDomain = normalizeDomainSlug(domain);
  if (!cleanDomain) {
    return { ok: false, status: 0, reason: "invalid_domain" };
  }

  const entCheck = checkEnterpriseDenylistSync(cleanDomain);
  if (entCheck.blocked) {
    return { ok: false, status: 0, reason: "enterprise_denylisted" };
  }

  const scorecardUrl = `${prodBaseUrl}/scorecard/eu-audit/${encodeURIComponent(cleanDomain)}`;

  if (dryRun) {
    if (auditLiveVerifiedHint === 0 || auditLiveVerifiedHint === false) {
      return { ok: false, status: 404, url: scorecardUrl, reason: "dry_run_unverified_lead" };
    }
    return { ok: true, status: 200, url: scorecardUrl, reason: null };
  }

  if (typeof scorecardFetchFn !== "function") {
    return { ok: false, status: 0, url: scorecardUrl, reason: "missing_scorecard_fetch" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await scorecardFetchFn(scorecardUrl, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": DISPATCHER_PROBE_USER_AGENT,
        "X-SiteReady-Preflight": "1",
      },
      signal: controller.signal,
    });

    const html = typeof res.text === "function" ? await res.text() : "";
    if (detectCloudflareWafChallenge(res, html)) {
      return {
        ok: false,
        status: res.status,
        url: scorecardUrl,
        reason: `scorecard_waf_challenged_http_${res.status}`,
        error_body: sanitizeHttpErrorBody(html, 240),
      };
    }

    if (res.status !== 200) {
      return {
        ok: false,
        status: res.status,
        url: scorecardUrl,
        reason: `scorecard_http_${res.status}`,
        error_body: sanitizeHttpErrorBody(html, 240),
      };
    }

    if (html && LIVE_AUDIT_OUT_OF_SCOPE_RE.test(html)) {
      return {
        ok: false,
        status: 200,
        url: scorecardUrl,
        reason: "scorecard_enterprise_out_of_scope",
      };
    }

    return { ok: true, status: 200, url: scorecardUrl, reason: null };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      url: scorecardUrl,
      reason: err?.name === "AbortError" ? "scorecard_timeout" : "scorecard_network_error",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Deterministic in-memory fixture backend used ONLY when CLI `--dry-run` is executed
 * standalone without a local `db` adapter or injected HTTP telemetry mock.
 */
function createStandaloneDryRunBackend(nowIso, prodBaseUrl) {
  const autonomyState = {
    singleton_id: 1,
    system_paused: 0,
    pause_reason: null,
    warmup_started_at: nowIso,
    sent_rolling_50: 2,
    bounced_rolling_50: 0,
    complaints_total: 0,
    weight_ebike: 100,
    weight_balcony_storage: 100,
    weight_portable_power: 100,
  };

  const leads = new Map([
    [
      "solarbalkon-direkt.de",
      {
        domain: "solarbalkon-direkt.de",
        entity_region: "CN_HK",
        sub_vertical: "BALCONY_STORAGE",
        outreach_status: "READY",
        audit_live_verified: 1,
      },
    ],
    [
      "rheinvolt-ebike.de",
      {
        domain: "rheinvolt-ebike.de",
        entity_region: "CN_HK",
        sub_vertical: "EBIKE",
        outreach_status: "READY",
        audit_live_verified: 1,
      },
    ],
  ]);

  const queue = [
    {
      queue_id: "dryrun_q_solarbalkon_1",
      domain: "solarbalkon-direkt.de",
      recipient_email: "product@solarbalkon-direkt.de",
      step_type: "INITIAL_CNY_AUDIT",
      subject:
        "[solarbalkon-direkt.de] SB-2560LFP 2/6春节印厂前 EU Battery QR (3处BFSG缺陷) CMYK K100 锁版",
      text_body: `3处BFSG缺陷;2/6春节印厂前$79锁2/18自有域CMYK K100 QR ${prodBaseUrl}/scorecard/eu-audit/solarbalkon-direkt.de?domain=solarbalkon-direkt.de&sku=SB-2560LFP&lock_mode=pre_cny&utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_battery_70&utm_content=cny_print`,
      scheduled_for: nowIso,
      status: "QUEUED",
    },
    {
      queue_id: "dryrun_q_rheinvolt_1",
      domain: "rheinvolt-ebike.de",
      recipient_email: "b2b@rheinvolt-ebike.de",
      step_type: "INITIAL_CNY_AUDIT",
      subject:
        "[rheinvolt-ebike.de] RV-540WH 2/6春节印厂前 EU Battery QR (4处BFSG缺陷) CMYK K100 锁版",
      text_body: `RV-540WH:4处BFSG缺陷;2/6春节印厂前$79锁2/18自有域CMYK K100QR ${prodBaseUrl}/scorecard/eu-audit/rheinvolt-ebike.de?domain=rheinvolt-ebike.de&sku=RV-540WH&lock_mode=pre_cny&utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_battery_70&utm_content=cny_print`,
      scheduled_for: nowIso,
      status: "QUEUED",
    },
  ];

  return {
    mode: "dry_run_fixture",
    async loadSnapshot() {
      return {
        autonomyState,
        sentTodayCount: 0,
        dueJobs: queue
          .filter((q) => q.status === "QUEUED" && q.scheduled_for <= nowIso)
          .map((q) => ({
            ...q,
            ...(leads.get(q.domain) ?? {}),
          })),
      };
    },
    async inspectLiveJobState(job) {
      const lead = leads.get(job.domain) ?? null;
      return {
        systemPaused: Number(autonomyState.system_paused) === 1,
        pauseReason: autonomyState.pause_reason,
        entityRegion: lead?.entity_region ?? job.entity_region ?? "CN_HK",
        subVertical: lead?.sub_vertical ?? job.sub_vertical ?? "EBIKE",
        outreachStatus: lead?.outreach_status ?? job.outreach_status ?? "READY",
        auditLiveVerified: lead?.audit_live_verified ?? 1,
        suppressed: Boolean(job.suppressed),
      };
    },
    async recordOutcome({ job, outcome, providerMsgId, sentAt }) {
      const target = queue.find((q) => q.queue_id === job.queue_id);
      if (target) {
        target.status = outcome;
        if (outcome === "SENT") {
          target.sent_at = sentAt;
          target.provider_msg_id = providerMsgId;
        }
      }
    },
  };
}

function createDbBackend(db, nowIso, env) {
  return {
    mode: "db",
    async loadSnapshot() {
      await db
        .prepare(
          `INSERT OR IGNORE INTO gtm_autonomy_state (
            singleton_id, system_paused, pause_reason, warmup_started_at,
            sent_rolling_50, bounced_rolling_50, complaints_total,
            weight_ebike, weight_balcony_storage, weight_portable_power, updated_at
          ) VALUES (1, 0, NULL, ?, 0, 0, 0, 100, 100, 100, ?)`
        )
        .bind(env?.GTM_WARMUP_START_ISO ?? null, nowIso)
        .run();

      const autonomyState = await db
        .prepare("SELECT * FROM gtm_autonomy_state WHERE singleton_id = 1")
        .first();

      const { startIso, endIso } = getUtcDayBounds(nowIso);
      const sentTodayRow = await db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM gtm_send_queue WHERE status = 'SENT' AND sent_at >= ? AND sent_at < ?"
        )
        .bind(startIso, endIso)
        .first();

      const dueResult = await db
        .prepare(
          `SELECT
             q.queue_id,
             q.domain,
             q.recipient_email,
             q.step_type,
             q.subject,
             q.text_body,
             q.scheduled_for,
             q.status,
             l.entity_region,
             l.sub_vertical,
             l.flagship_sku,
             l.wcag_critical_count,
             l.outreach_status,
             l.audit_live_verified,
             l.audit_snapshot_json
           FROM gtm_send_queue q
           LEFT JOIN gtm_leads l ON l.domain = q.domain
           WHERE q.status = 'QUEUED' AND q.scheduled_for <= ?
           ORDER BY q.scheduled_for ASC, q.queue_id ASC`
        )
        .bind(nowIso)
        .all();

      const rawDueJobs = dueResult?.results ?? [];
      const attrByDomain = new Map();
      const litRiskByDomain = new Map();

      if (rawDueJobs.length > 0) {
        try {
          const attrRes = await db
            .prepare(
              "SELECT domain, priority_score, importer_check_count, tool_self_check_count FROM lead_channel_attribution"
            )
            .all();
          for (const row of attrRes?.results ?? []) {
            if (row?.domain) {
              attrByDomain.set(String(row.domain).toLowerCase(), row);
            }
          }
        } catch {
          // Non-fatal on isolated Round-3 test DBs without migration 0008
        }

        try {
          const litRes = await db
            .prepare(
              "SELECT domain, bfsg_sec14_annex3_missing_fields_json, untagged_pdf_urls_json, reflow_320px_overflow, cookie_modal_focus_trap, vde_4105_plug_play_risk_claims_json FROM storefront_litigation_audits"
            )
            .all();
          const countArr = (s) => {
            if (typeof s !== "string" || !s.trim()) return 0;
            try {
              const p = JSON.parse(s);
              return Array.isArray(p) ? p.length : 0;
            } catch {
              return 0;
            }
          };
          for (const row of litRes?.results ?? []) {
            if (row?.domain) {
              const total =
                countArr(row.bfsg_sec14_annex3_missing_fields_json) +
                countArr(row.untagged_pdf_urls_json) +
                (Number(row.reflow_320px_overflow ?? 0) > 0 ? 1 : 0) +
                (Number(row.cookie_modal_focus_trap ?? 0) > 0 ? 1 : 0) +
                countArr(row.vde_4105_plug_play_risk_claims_json);
              litRiskByDomain.set(String(row.domain).toLowerCase(), total);
            }
          }
        } catch {
          // Non-fatal on isolated Round-3 test DBs without migration 0007
        }
      }

      const enrichedDueJobs = rawDueJobs.map((job) => {
        const dKey = String(job.domain ?? "").toLowerCase();
        const attr = attrByDomain.get(dKey);
        const litCount = litRiskByDomain.get(dKey) ?? Number(job.litigation_risk_count ?? 0);
        const importerChecks = Number(attr?.importer_check_count ?? job.importer_check_count ?? 0);
        const toolChecks = Number(attr?.tool_self_check_count ?? job.tool_self_check_count ?? 0);
        const storedPriority = Number(attr?.priority_score ?? job.priority_score ?? 0);
        const computedSignalScore =
          (importerChecks > 0 ? 50 + Math.min(20, (importerChecks - 1) * 10) : 0) +
          (toolChecks > 0 ? 35 : 0) +
          (litCount >= 3 ? 25 : 0);
        return {
          ...job,
          priority_score: Math.max(storedPriority, computedSignalScore),
        };
      });

      return {
        autonomyState: autonomyState ?? {
          singleton_id: 1,
          system_paused: 0,
          pause_reason: null,
          warmup_started_at: env?.GTM_WARMUP_START_ISO ?? null,
          weight_ebike: 100,
          weight_balcony_storage: 100,
          weight_portable_power: 100,
        },
        sentTodayCount: Number(sentTodayRow?.cnt ?? 0),
        dueJobs: enrichedDueJobs,
      };
    },

    async inspectLiveJobState(job) {
      const stateRow = await db
        .prepare("SELECT system_paused, pause_reason FROM gtm_autonomy_state WHERE singleton_id = 1")
        .first();

      const leadRow = await db
        .prepare(
          "SELECT entity_region, sub_vertical, outreach_status, audit_live_verified, mx_valid FROM gtm_leads WHERE domain = ?"
        )
        .bind(job.domain)
        .first();

      const normalizedDomain = normalizeDomainSlug(job.domain) ?? String(job.domain).toLowerCase();
      const normalizedEmail = String(job.recipient_email ?? "").trim().toLowerCase();
      const emailDomain = normalizedEmail.includes("@")
        ? normalizedEmail.slice(normalizedEmail.lastIndexOf("@") + 1)
        : normalizedDomain;

      const supRow = await db
        .prepare(
          "SELECT reason FROM gtm_suppressions WHERE email_or_domain IN (?, ?, ?) LIMIT 1"
        )
        .bind(normalizedDomain, normalizedEmail, emailDomain)
        .first();

      const priorBounceRow = await db
        .prepare(
          "SELECT queue_id FROM gtm_send_queue WHERE status = 'FAILED_BOUNCE' AND (domain = ? OR LOWER(recipient_email) = ?) LIMIT 1"
        )
        .bind(normalizedDomain, normalizedEmail)
        .first()
        .catch(() => null);

      return {
        systemPaused: Number(stateRow?.system_paused ?? 0) === 1,
        pauseReason: stateRow?.pause_reason ?? null,
        hasLeadRow: Boolean(leadRow),
        mxValid:
          leadRow?.mx_valid !== undefined && leadRow?.mx_valid !== null
            ? Number(leadRow.mx_valid)
            : 1,
        priorBounce: Boolean(priorBounceRow?.queue_id),
        entityRegion: leadRow?.entity_region ?? job.entity_region ?? "CN_HK",
        subVertical: leadRow?.sub_vertical ?? job.sub_vertical ?? null,
        outreachStatus: leadRow?.outreach_status ?? job.outreach_status ?? "NEW",
        auditLiveVerified:
          leadRow?.audit_live_verified !== undefined
            ? Number(leadRow.audit_live_verified)
            : job.audit_live_verified,
        suppressed: Boolean(job.suppressed) || Boolean(supRow),
      };
    },

    async recordOutcome({ job, outcome, providerMsgId, sentAt }) {
      if (outcome === "SENT") {
        await db
          .prepare(
            "UPDATE gtm_send_queue SET status = 'SENT', sent_at = ?, provider_msg_id = ? WHERE queue_id = ?"
          )
          .bind(sentAt, providerMsgId, job.queue_id)
          .run();

        await db
          .prepare(
            `UPDATE gtm_autonomy_state
             SET warmup_started_at = COALESCE(warmup_started_at, ?),
                 sent_rolling_50 = CASE
                   WHEN COALESCE(sent_rolling_50, 0) >= 50 THEN 50
                   ELSE COALESCE(sent_rolling_50, 0) + 1
                 END,
                 updated_at = ?
             WHERE singleton_id = 1`
          )
          .bind(sentAt, sentAt)
          .run();

        if (job.step_type === "INITIAL_CNY_AUDIT") {
          await db
            .prepare(
              "UPDATE gtm_leads SET outreach_status = 'SENT', updated_at = ? WHERE domain = ? AND outreach_status IN ('NEW', 'READY')"
            )
            .bind(sentAt, job.domain)
            .run();
        }
      } else {
        await db
          .prepare("UPDATE gtm_send_queue SET status = ? WHERE queue_id = ?")
          .bind(outcome, job.queue_id)
          .run();
      }
    },
  };
}

function createHttpTelemetryBackend({ prodBaseUrl, gtmAdminToken, telemetryFetchFn, nowIso }) {
  if (!gtmAdminToken) {
    throw new Error(
      "MISSING_GTM_ADMIN_TOKEN: GTM_ADMIN_TOKEN is required for remote HTTP telemetry dispatch."
    );
  }
  if (typeof telemetryFetchFn !== "function") {
    throw new Error("MISSING_FETCH_FN: No fetch implementation available for HTTP telemetry mode.");
  }

  let cachedSuppressions = new Set();
  let cachedState = null;

  return {
    mode: "http",
    async loadSnapshot() {
      const url = `${prodBaseUrl}/api/internal/gtm-telemetry?include_queue=1&now=${encodeURIComponent(
        nowIso
      )}`;
      const res = await telemetryFetchFn(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${gtmAdminToken}`,
          Accept: "application/json",
          "User-Agent": DISPATCHER_PROBE_USER_AGENT,
          "X-SiteReady-Preflight": "1",
        },
      });
      if (!res.ok) {
        const rawErr = typeof res.text === "function" ? await res.text().catch(() => "") : "";
        const wafTag = detectCloudflareWafChallenge(res, rawErr) ? " [CLOUDFLARE_WAF_CHALLENGE]" : "";
        const errMsg = `TELEMETRY_FETCH_FAILED: GET ${url} returned HTTP ${res.status}${wafTag}: ${sanitizeHttpErrorBody(rawErr)}`;
        appendCiStepSummary(`### ❌ GTM Auto-Dispatcher Telemetry Error\n- \`${errMsg}\``);
        throw new Error(errMsg);
      }
      const payload = await res.json();
      const autonomyState = payload.autonomy_state ??
        payload.autonomyState ?? {
          singleton_id: 1,
          system_paused: 0,
          pause_reason: null,
          warmup_started_at: null,
          weight_ebike: 100,
          weight_balcony_storage: 100,
          weight_portable_power: 100,
        };
      cachedState = autonomyState;

      const supList = Array.isArray(payload.suppressions) ? payload.suppressions : [];
      cachedSuppressions = new Set(
        supList.map((item) =>
          typeof item === "string"
            ? item.trim().toLowerCase()
            : String(item?.email_or_domain ?? "")
                .trim()
                .toLowerCase()
        )
      );

      const rawQueue =
        payload.due_queue ?? payload.queue ?? payload.due_jobs ?? payload.jobs ?? [];
      const dueJobs = Array.isArray(rawQueue)
        ? rawQueue.filter(
            (q) =>
              (!q.status || q.status === "QUEUED") &&
              (!q.scheduled_for || String(q.scheduled_for) <= nowIso)
          )
        : [];

      const sentTodayCount = Number(
        payload.sent_today_count ??
          payload.sentTodayCount ??
          payload.queue_summary?.sent_today ??
          0
      );

      return {
        autonomyState,
        sentTodayCount,
        explicitDailyQuota:
          typeof (payload.daily_quota ?? payload.dailyQuota) === "number"
            ? Number(payload.daily_quota ?? payload.dailyQuota)
            : null,
        dueJobs,
      };
    },

    async inspectLiveJobState(job) {
      const normDomain = normalizeDomainSlug(job.domain) ?? String(job.domain).toLowerCase();
      const normEmail = String(job.recipient_email ?? "").trim().toLowerCase();
      const emailDomain = normEmail.includes("@")
        ? normEmail.slice(normEmail.lastIndexOf("@") + 1)
        : normDomain;
      const isSup =
        Boolean(job.suppressed) ||
        cachedSuppressions.has(normDomain) ||
        cachedSuppressions.has(normEmail) ||
        cachedSuppressions.has(emailDomain);

      return {
        systemPaused: Number(cachedState?.system_paused ?? 0) === 1,
        pauseReason: cachedState?.pause_reason ?? null,
        entityRegion: job.entity_region ?? "CN_HK",
        subVertical: job.sub_vertical ?? null,
        outreachStatus: job.outreach_status ?? "READY",
        auditLiveVerified: job.audit_live_verified ?? 1,
        suppressed: isSup,
      };
    },

    async recordOutcome({ job, outcome, providerMsgId, sentAt }) {
      const url = `${prodBaseUrl}/api/internal/gtm-telemetry`;
      const res = await telemetryFetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gtmAdminToken}`,
          "Content-Type": "application/json",
          "User-Agent": DISPATCHER_PROBE_USER_AGENT,
        },
        body: JSON.stringify({
          action: "ack_dispatch",
          queue_id: job.queue_id,
          outcome,
          provider_msg_id: providerMsgId ?? null,
          sent_at: sentAt ?? null,
        }),
      });
      if (!res.ok) {
        throw new Error(
          `TELEMETRY_ACK_FAILED: POST ${url} (queue_id=${job.queue_id}) returned HTTP ${res.status}.`
        );
      }
    },
  };
}

/**
 * Executes a single self-throttling autonomous drip dispatch pass.
 */
export async function runAutoDispatcher(options = {}) {
  const env = options.env ?? process.env ?? {};
  const dryRun = Boolean(options.dryRun);
  const nowIso =
    typeof options.nowIso === "string" && options.nowIso.trim()
      ? new Date(options.nowIso).toISOString()
      : typeof options.now === "string" && options.now.trim()
        ? new Date(options.now).toISOString()
        : new Date().toISOString();

  const prodBaseUrl = String(
    options.prodBaseUrl ?? env.PROD_BASE_URL ?? env.APP_URL ?? DEFAULT_PROD_BASE_URL
  ).replace(/\/+$/, "");

  const rawFromCandidate =
    options.fromEmail !== undefined
      ? options.fromEmail
      : options.outreachFromEmail !== undefined
        ? options.outreachFromEmail
        : env.OUTREACH_FROM_EMAIL !== undefined
          ? env.OUTREACH_FROM_EMAIL
          : process.env.OUTREACH_FROM_EMAIL;

  let resolvedFromInput;
  if (rawFromCandidate !== undefined && String(rawFromCandidate).trim() !== "") {
    resolvedFromInput = String(rawFromCandidate).trim();
  } else if (dryRun) {
    resolvedFromInput = DEFAULT_DRY_RUN_FROM_EMAIL;
  } else {
    throw new Error(
      "MISSING_OUTREACH_FROM_EMAIL: OUTREACH_FROM_EMAIL must be configured for live dispatch."
    );
  }

  // Always validate sender (even in --dry-run!) so agiscorecard.com is unconditionally rejected
  const validatedSender = assertSafeOutreachFromEmail(resolvedFromInput);

  const resendApiKey =
    options.resendApiKey !== undefined
      ? String(options.resendApiKey ?? "").trim()
      : String(env.RESEND_API_KEY ?? "").trim();

  const gtmAdminToken = String(options.gtmAdminToken ?? env.GTM_ADMIN_TOKEN ?? "").trim();
  const unsubscribeSecret =
    String(options.unsubscribeSecret ?? "").trim() || resolveUnsubscribeSecret(env);

  const randomFn = typeof options.randomFn === "function" ? options.randomFn : Math.random;
  const sleepFn =
    typeof options.sleepFn === "function"
      ? options.sleepFn
      : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const logger = typeof options.logger === "function" ? options.logger : () => {};

  const useDryRunSimulation = dryRun || !resendApiKey;

  if (!useDryRunSimulation && process.env.VITEST && typeof options.fetchFn !== "function") {
    throw new Error(
      "UNSAFE_TEST_LIVE_DISPATCH_BLOCKED: Vitest must pass a mocked fetchFn or dryRun: true."
    );
  }

  const resendFetchFn = options.fetchFn ?? globalThis.fetch;
  const scorecardFetchFn =
    options.scorecardFetchFn ??
    (dryRun ? null : typeof options.fetchFn === "function" ? options.fetchFn : globalThis.fetch);
  const telemetryFetchFn = options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch;

  let backend;
  if (options.db) {
    backend = createDbBackend(options.db, nowIso, env);
  } else if (
    options.mode === "http" ||
    (!dryRun && Boolean(gtmAdminToken)) ||
    (dryRun && Boolean(gtmAdminToken) && typeof (options.telemetryFetchFn ?? options.fetchFn) === "function")
  ) {
    backend = createHttpTelemetryBackend({
      prodBaseUrl,
      gtmAdminToken,
      telemetryFetchFn,
      nowIso,
    });
  } else if (dryRun) {
    backend = createStandaloneDryRunBackend(nowIso, prodBaseUrl);
  } else {
    throw new Error(
      "MISSING_DISPATCH_BACKEND: Provide either options.db or GTM_ADMIN_TOKEN for remote HTTP telemetry mode."
    );
  }

  const snapshot = await backend.loadSnapshot();
  const autonomyState = snapshot.autonomyState ?? {};

  // Guard 1: Global pause / circuit-breaker check
  if (Number(autonomyState.system_paused ?? 0) === 1 || autonomyState.system_paused === true) {
    return {
      ok: true,
      dryRun,
      simulatedSend: useDryRunSimulation,
      backendMode: backend.mode,
      fromEmail: validatedSender.formattedFrom,
      nowIso,
      paused: true,
      pauseReason: autonomyState.pause_reason ?? "system_paused",
      dailyQuota: 0,
      sentTodayCount: snapshot.sentTodayCount ?? 0,
      remainingQuota: 0,
      sentCount: 0,
      skippedAlreadyPaidCount: 0,
      skippedUnsubCount: 0,
      blockedNegativeIcpCount: 0,
      blockedDeEuCount: 0,
      blockedLive200Count: 0,
      failedCount: 0,
      dispatched: [],
      skipped: [],
    };
  }

  // Guard 1b: Optional 09:00–18:00 UTC+8 (01:00–10:15 UTC) working-hours window guard
  const enforceWorkingWindow =
    options.enforceWorkingWindow === true ||
    String(env.GTM_ENFORCE_WORKING_WINDOW ?? process.env.GTM_ENFORCE_WORKING_WINDOW ?? "")
      .trim()
      .toLowerCase() === "true";

  // Guard 2: Compute daily warm-up quota and remaining daily capacity
  const maxDailyCap =
    options.maxDailyCap ?? env.GTM_MAX_DAILY_CAP ?? process.env.GTM_MAX_DAILY_CAP ?? 40;
  const rawOverrideQuota =
    options.overrideDailyQuota ??
    env.GTM_OVERRIDE_DAILY_QUOTA ??
    process.env.GTM_OVERRIDE_DAILY_QUOTA ??
    "";
  const parsedOverrideQuota = Number.parseInt(String(rawOverrideQuota).trim(), 10);
  const explicitOverrideQuota =
    Number.isFinite(parsedOverrideQuota) && parsedOverrideQuota >= 1
      ? Math.min(50, parsedOverrideQuota)
      : null;

  const computedDailyQuota =
    explicitOverrideQuota !== null
      ? explicitOverrideQuota
      : typeof snapshot.explicitDailyQuota === "number"
        ? snapshot.explicitDailyQuota
        : computeDailyWarmupQuota({
            warmupStartedAt: autonomyState.warmup_started_at ?? env.GTM_WARMUP_START_ISO ?? null,
            nowIso,
            maxDailyCap,
          });

  const sentTodayCount = Number(snapshot.sentTodayCount ?? 0);
  const remainingQuota = Math.max(0, computedDailyQuota - sentTodayCount);

  if (enforceWorkingWindow) {
    const parsedNowMs = Date.parse(nowIso);
    const utc8Date = new Date(
      (Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now()) + 8 * 3600_000
    );
    const utc8Minutes = utc8Date.getUTCHours() * 60 + utc8Date.getUTCMinutes();
    // 08:00 UTC+8 (480m) .. 18:15 UTC+8 (1095m, allowing 15m CI runner start jitter for the 18:00 UTC+8 cron)
    if (utc8Minutes < 8 * 60 || utc8Minutes > 18 * 60 + 15) {
      return {
        ok: true,
        dryRun,
        simulatedSend: useDryRunSimulation,
        backendMode: backend.mode,
        fromEmail: validatedSender.formattedFrom,
        nowIso,
        paused: false,
        pauseReason: null,
        outsideWorkingWindow: true,
        windowGuardReason: "outside_0800_1800_utc8",
        dailyQuota: computedDailyQuota,
        sentTodayCount,
        remainingQuota,
        sentCount: 0,
        skippedAlreadyPaidCount: 0,
        skippedUnsubCount: 0,
        blockedNegativeIcpCount: 0,
        blockedDeEuCount: 0,
        blockedLive200Count: 0,
        failedCount: 0,
        dispatched: [],
        skipped: [],
      };
    }
  }

  const explicitLimit =
    options.limit !== undefined && options.limit !== null
      ? Math.max(0, Number.parseInt(String(options.limit), 10) || 0)
      : null;
  const sendBudget =
    explicitLimit !== null ? Math.min(remainingQuota, explicitLimit) : remainingQuota;

  if (sendBudget <= 0) {
    return {
      ok: true,
      dryRun,
      simulatedSend: useDryRunSimulation,
      backendMode: backend.mode,
      fromEmail: validatedSender.formattedFrom,
      nowIso,
      paused: false,
      pauseReason: null,
      dailyQuota: computedDailyQuota,
      sentTodayCount,
      remainingQuota,
      sentCount: 0,
      skippedAlreadyPaidCount: 0,
      skippedUnsubCount: 0,
      blockedNegativeIcpCount: 0,
      blockedDeEuCount: 0,
      blockedLive200Count: 0,
      failedCount: 0,
      dispatched: [],
      skipped: [],
    };
  }

  // Guard 3: Sort due QUEUED jobs by Round-10 intent/litigation priority_score DESC, then sub-vertical weight DESC, then scheduled_for ASC
  const sortedDueJobs = [...(snapshot.dueJobs ?? [])]
    .map((job) => ({
      ...job,
      _intentPriorityScore: Number(job.priority_score ?? 0),
      _priorityWeight: resolveVerticalWeight(job.sub_vertical, autonomyState),
    }))
    .sort((a, b) => {
      if (b._intentPriorityScore !== a._intentPriorityScore) {
        return b._intentPriorityScore - a._intentPriorityScore;
      }
      if (b._priorityWeight !== a._priorityWeight) {
        return b._priorityWeight - a._priorityWeight;
      }
      const schedCmp = String(a.scheduled_for ?? "").localeCompare(String(b.scheduled_for ?? ""));
      if (schedCmp !== 0) return schedCmp;
      return String(a.queue_id ?? "").localeCompare(String(b.queue_id ?? ""));
    });

  let sentCount = 0;
  let skippedAlreadyPaidCount = 0;
  let skippedUnsubCount = 0;
  let blockedNegativeIcpCount = 0;
  let blockedDeEuCount = 0;
  let blockedLive200Count = 0;
  let failedCount = 0;
  const dispatched = [];
  const skipped = [];

  for (const job of sortedDueJobs) {
    if (sentCount >= sendBudget) {
      break;
    }

    // Guard 4: Re-verify live state immediately before every send
    const live = await backend.inspectLiveJobState(job);
    if (live.systemPaused) {
      return {
        ok: true,
        dryRun,
        simulatedSend: useDryRunSimulation,
        backendMode: backend.mode,
        fromEmail: validatedSender.formattedFrom,
        nowIso,
        paused: true,
        pauseReason: live.pauseReason ?? "system_paused_mid_batch",
        dailyQuota: computedDailyQuota,
        sentTodayCount: sentTodayCount + sentCount,
        remainingQuota: Math.max(0, remainingQuota - sentCount),
        sentCount,
        skippedAlreadyPaidCount,
        skippedUnsubCount,
        blockedNegativeIcpCount,
        blockedDeEuCount,
        blockedLive200Count,
        failedCount,
        dispatched,
        skipped,
      };
    }

    // 4a. Negative ICP Enterprise check
    const domainIcp = checkEnterpriseDenylistSync(job.domain);
    const recipientEmailStr = String(job.recipient_email ?? "").trim().toLowerCase();
    const recipientEmailDomain = recipientEmailStr.includes("@")
      ? recipientEmailStr.slice(recipientEmailStr.lastIndexOf("@") + 1)
      : "";
    const emailIcp = recipientEmailDomain
      ? checkEnterpriseDenylistSync(recipientEmailDomain)
      : { blocked: false };

    if (domainIcp.blocked || emailIcp.blocked) {
      blockedNegativeIcpCount += 1;
      skippedUnsubCount += 1;
      await backend.recordOutcome({
        job,
        outcome: "SKIPPED_UNSUB",
        providerMsgId: null,
        sentAt: null,
      });
      skipped.push({
        queue_id: job.queue_id,
        domain: job.domain,
        step_type: job.step_type,
        outcome: "SKIPPED_UNSUB",
        reason: "negative_icp_enterprise_blocked",
      });
      continue;
    }

    // 4b. German UWG § 7 DE_EU cold outreach block
    const entityRegion = String(live.entityRegion ?? "CN_HK").trim().toUpperCase();
    if (entityRegion === "DE_EU") {
      blockedDeEuCount += 1;
      skippedUnsubCount += 1;
      await backend.recordOutcome({
        job,
        outcome: "SKIPPED_UNSUB",
        providerMsgId: null,
        sentAt: null,
      });
      skipped.push({
        queue_id: job.queue_id,
        domain: job.domain,
        step_type: job.step_type,
        outcome: "SKIPPED_UNSUB",
        reason: "uwg_de_eu_blocked",
      });
      continue;
    }

    // 4c. Suppression check
    if (live.suppressed) {
      skippedUnsubCount += 1;
      await backend.recordOutcome({
        job,
        outcome: "SKIPPED_UNSUB",
        providerMsgId: null,
        sentAt: null,
      });
      skipped.push({
        queue_id: job.queue_id,
        domain: job.domain,
        step_type: job.step_type,
        outcome: "SKIPPED_UNSUB",
        reason: "suppressed",
      });
      continue;
    }

    // 4c2. Bounce-hygiene check: non-routable local-parts, prior hard bounce, or unverified MX on live sends
    const recipientLocalPart = recipientEmailStr.includes("@")
      ? recipientEmailStr.slice(0, recipientEmailStr.indexOf("@"))
      : "";
    const isNonRoutableTrap =
      /^(?:no-?reply|do-?not-?reply|postmaster|mailer-daemon|bounces?|abuse)$/.test(
        recipientLocalPart
      );
    const isPriorBounce = Boolean(live.priorBounce);
    const isLiveInvalidMx = !useDryRunSimulation && Boolean(live.hasLeadRow) && live.mxValid === 0;
    if (isNonRoutableTrap || isPriorBounce || isLiveInvalidMx) {
      const bounceBlockReason = isNonRoutableTrap
        ? "non_routable_bounce_trap_local_part"
        : isPriorBounce
          ? "prior_hard_bounce_on_domain_or_email"
          : "mx_invalid_blocked_live_send";
      skippedUnsubCount += 1;
      await backend.recordOutcome({
        job,
        outcome: "SKIPPED_UNSUB",
        providerMsgId: null,
        sentAt: null,
      });
      skipped.push({
        queue_id: job.queue_id,
        domain: job.domain,
        step_type: job.step_type,
        outcome: "SKIPPED_UNSUB",
        reason: bounceBlockReason,
      });
      continue;
    }

    // 4d. Paid status auto-cancellation check
    if (shouldSkipForPaidStatus(live.outreachStatus, job.step_type)) {
      skippedAlreadyPaidCount += 1;
      await backend.recordOutcome({
        job,
        outcome: "SKIPPED_ALREADY_PAID",
        providerMsgId: null,
        sentAt: null,
      });
      skipped.push({
        queue_id: job.queue_id,
        domain: job.domain,
        step_type: job.step_type,
        outcome: "SKIPPED_ALREADY_PAID",
        reason: `already_${String(live.outreachStatus).toLowerCase()}`,
      });
      continue;
    }

    // 4e. Plain-text & single-link copy hygiene verification
    const bodyCheck = validatePlaintextBodySafety(job);
    if (!bodyCheck.ok) {
      failedCount += 1;
      skipped.push({
        queue_id: job.queue_id,
        domain: job.domain,
        step_type: job.step_type,
        outcome: "BLOCKED_COPY_INVARIANT",
        reason: bodyCheck.reason,
      });
      continue;
    }

    // 4f. Live-200 Scorecard verification for INITIAL_CNY_AUDIT
    if (job.step_type === "INITIAL_CNY_AUDIT") {
      const live200 = await verifyScorecardLive200({
        domain: job.domain,
        prodBaseUrl,
        scorecardFetchFn,
        dryRun,
        auditLiveVerifiedHint: live.auditLiveVerified,
      });
      if (!live200.ok) {
        blockedLive200Count += 1;
        skipped.push({
          queue_id: job.queue_id,
          domain: job.domain,
          step_type: job.step_type,
          outcome: "DEFERRED_SCORE_NOT_200",
          reason: live200.reason,
        });
        continue;
      }
    }

    // Guard 5: Build signed RFC 8058 One-Click Unsubscribe headers & dispatch with jitter
    const unsubscribeUrl = await buildSignedUnsubscribeUrl({
      baseOrigin: prodBaseUrl,
      domain: job.domain,
      email: recipientEmailStr,
      secret: unsubscribeSecret,
    });
    const rfc8058Headers = buildRfc8058Headers(unsubscribeUrl);

    if (sentCount > 0) {
      let delayMs = 0;
      if (typeof options.jitterMs === "number") {
        delayMs = Math.max(0, options.jitterMs);
      } else if (!useDryRunSimulation) {
        const minMs = Math.max(0, Number(options.jitterMinMs ?? 1200));
        const maxMs = Math.max(minMs, Number(options.jitterMaxMs ?? 3800));
        delayMs = minMs + Math.floor(randomFn() * (maxMs - minMs + 1));
      }
      if (delayMs > 0) {
        await sleepFn(delayMs);
      }
    }

    const sentAt = nowIso;
    let providerMsgId;

    if (useDryRunSimulation) {
      providerMsgId = `dryrun_msg_${job.queue_id}`;
      logger({
        mode: "dry_run",
        queue_id: job.queue_id,
        domain: job.domain,
        step_type: job.step_type,
        to: recipientEmailStr,
        from: validatedSender.formattedFrom,
        provider_msg_id: providerMsgId,
        headers: rfc8058Headers,
      });
    } else {
      let resendBodyPayload;
      if (PRESALE_STEPS.has(job.step_type)) {
        const llmsProbeFetchFn = options.llmsProbeFetchFn ?? resendFetchFn;
        const llmsProbe = await probeDomainLlmsTxtStatus(job.domain, {
          fetchFn: llmsProbeFetchFn,
          timeoutMs: options.llmsProbeTimeoutMs ?? 4000,
          job,
          dryRun: useDryRunSimulation,
        });
        const visualEmail = buildPenaltyFirstVisualEmail({
          job,
          prodBaseUrl,
          unsubscribeUrl,
          llmsProbe,
        });
        resendBodyPayload = formatResendEmailPayload({
          from: validatedSender.formattedFrom,
          to: recipientEmailStr,
          subject: visualEmail.subject,
          text: visualEmail.text,
          html: visualEmail.html,
          headers: rfc8058Headers,
        });
      } else {
        const normalizedTextBody = ensureStandardOutreachUtmInText(job.text_body, {
          stepType: job.step_type,
          cohortBucket: job.cohort_bucket,
          cohortTrack: job.cohort_track,
          hookId: job.hook_angle,
        });
        resendBodyPayload = formatResendEmailPayload({
          from: validatedSender.formattedFrom,
          to: recipientEmailStr,
          subject: job.subject,
          text: normalizedTextBody,
          headers: rfc8058Headers,
        });
      }

      const resendRes = await resendFetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(resendBodyPayload),
      });

      if (!resendRes.ok) {
        const rawErrText =
          typeof resendRes.text === "function" ? await resendRes.text().catch(() => "") : "";
        const sanitizedErrBody = sanitizeHttpErrorBody(rawErrText, 360);
        failedCount += 1;
        skipped.push({
          queue_id: job.queue_id,
          domain: job.domain,
          step_type: job.step_type,
          outcome: "RESEND_HTTP_ERROR",
          reason: `resend_http_${resendRes.status}`,
          error_body: sanitizedErrBody,
        });
        continue;
      }

      let resendPayload = {};
      try {
        resendPayload = await resendRes.json();
      } catch {
        resendPayload = {};
      }
      providerMsgId = String(resendPayload?.id || `resend_msg_${job.queue_id}`);
    }

    await backend.recordOutcome({
      job,
      outcome: "SENT",
      providerMsgId,
      sentAt,
    });

    sentCount += 1;
    dispatched.push({
      queue_id: job.queue_id,
      domain: job.domain,
      recipient_email: recipientEmailStr,
      step_type: job.step_type,
      sub_vertical: live.subVertical ?? job.sub_vertical ?? null,
      priority_weight: job._priorityWeight,
      provider_msg_id: providerMsgId,
      sent_at: sentAt,
      unsubscribe_url: unsubscribeUrl,
      headers: rfc8058Headers,
    });
  }

  const httpErrors = skipped.filter(
    (s) => s.outcome === "RESEND_HTTP_ERROR" || String(s.reason ?? "").includes("waf_challenged")
  );
  if (httpErrors.length > 0) {
    const lines = httpErrors
      .slice(0, 8)
      .map(
        (e) =>
          `- \`${e.domain}\` (\`${e.step_type}\` / \`${e.reason}\`): ${e.error_body ?? "(no body)"}`
      )
      .join("\n");
    appendCiStepSummary(
      `### ⚠️ GTM Auto-Dispatcher HTTP / WAF Errors (${httpErrors.length})\n- Sender: \`${validatedSender.formattedFrom}\`\n${lines}`
    );
    await notifyTelegramDispatchFailure({
      env,
      telegramFetchFn: options.telegramFetchFn,
      summaryText: `[GTM DISPATCH ALERT] ${httpErrors.length} send/preflight error(s) on ${validatedSender.domain}:\n${lines}`,
    });
  }

  return {
    ok: true,
    dryRun,
    simulatedSend: useDryRunSimulation,
    backendMode: backend.mode,
    fromEmail: validatedSender.formattedFrom,
    senderDomainVerifiedSitereadyEu: validatedSender.isVerifiedSitereadyEuDomain,
    nowIso,
    paused: false,
    pauseReason: null,
    dailyQuota: computedDailyQuota,
    sentTodayCount: sentTodayCount + sentCount,
    remainingQuota: Math.max(0, remainingQuota - sentCount),
    sentCount,
    skippedCount: skipped.length,
    skippedAlreadyPaidCount,
    skippedUnsubCount,
    blockedNegativeIcpCount,
    blockedDeEuCount,
    blockedLive200Count,
    failedCount,
    httpErrors,
    dispatched,
    skipped,
  };
}

export function parseAutoDispatcherCliArgs(argv = process.argv.slice(2)) {
  const parsed = {
    dryRun: false,
    nowIso: undefined,
    limit: undefined,
    outPath: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      parsed.dryRun = true;
    } else if (arg === "--now" && argv[i + 1]) {
      parsed.nowIso = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--now=")) {
      parsed.nowIso = arg.slice("--now=".length);
    } else if (arg === "--limit" && argv[i + 1]) {
      parsed.limit = Number.parseInt(argv[i + 1], 10);
      i += 1;
    } else if (arg.startsWith("--limit=")) {
      parsed.limit = Number.parseInt(arg.slice("--limit=".length), 10);
    } else if (arg === "--out" && argv[i + 1]) {
      parsed.outPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--out=")) {
      parsed.outPath = arg.slice("--out=".length);
    }
  }

  return parsed;
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  (async () => {
    try {
      const cliArgs = parseAutoDispatcherCliArgs();
      const result = await runAutoDispatcher({
        dryRun: cliArgs.dryRun,
        nowIso: cliArgs.nowIso,
        limit: cliArgs.limit,
      });

      if (cliArgs.outPath) {
        fs.mkdirSync(path.dirname(path.resolve(cliArgs.outPath)), { recursive: true });
        fs.writeFileSync(path.resolve(cliArgs.outPath), JSON.stringify(result, null, 2), "utf8");
      }

      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[auto-dispatcher] FATAL: ${message}\n`);
      process.exit(1);
    }
  })();
}
