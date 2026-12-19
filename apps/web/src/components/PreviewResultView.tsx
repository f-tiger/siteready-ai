"use client";

import { useEffect, useState } from "react";
import { planConversionParams, trackConversion } from "@/lib/analytics";
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCode2,
  Lock,
  Share2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { TruncatedAuditPreview } from "@/lib/preview";
import { buildLockedStatementSummary } from "@/lib/accessibility-statement";
import { buildBadgeEmbedSnippets, buildViralShareLinks } from "@/lib/badge";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";
import { appendUtmParams, extractUtmParams, type UtmParams } from "@/lib/deep-link";
import { BuilderToolkitStrip } from "./BuilderToolkitStrip";

const PRICE_LABEL = process.env.NEXT_PUBLIC_REPORT_PRICE_LABEL || "$9.90 one-time";

export function PreviewResultView({
  preview,
  siteOrigin = DEFAULT_SITE_ORIGIN,
  utmParams,
  showBuilderToolkit = true,
}: {
  preview: TruncatedAuditPreview;
  siteOrigin?: string;
  utmParams?: UtmParams;
  showBuilderToolkit?: boolean;
}) {
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [promoCode, setPromoCode] = useState("");
  const [localUtm, setLocalUtm] = useState<UtmParams>(utmParams ?? {});

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const code = (params.get("promo") || params.get("coupon") || "").trim().toUpperCase();
    if (/^[A-Z0-9_-]{2,32}$/.test(code)) {
      setPromoCode(code);
    }
    setLocalUtm(utmParams && Object.keys(utmParams).length > 0 ? utmParams : extractUtmParams(params));
  }, [utmParams]);

  const badge = buildBadgeEmbedSnippets(preview.url, siteOrigin);
  const share = buildViralShareLinks({
    targetUrl: preview.url,
    passedChecks: preview.wcagPreview.passedChecks,
    totalChecks: preview.wcagPreview.totalChecks,
    linkCount: preview.llmsTxtPreview.linkCount,
    siteOrigin,
  });

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 2200);
    } catch {
      // Ignore clipboard failures on non-HTTPS contexts
    }
  }

  async function handleUnlockCheckout() {
    setCheckoutError(null);
    setCheckoutLoading(true);
    trackConversion("begin_checkout", {
      ...planConversionParams("starter"),
      source: "preview",
      ...localUtm,
    });

    try {
      const payload: { url: string; discountCode?: string } = { url: preview.url };
      if (promoCode.trim()) {
        payload.discountCode = promoCode.trim().toUpperCase();
      }
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.checkoutUrl) {
        setCheckoutError(data.error || "Unable to start Creem checkout.");
        return;
      }
      window.location.href = data.checkoutUrl;
    } catch {
      setCheckoutError("Network error while starting checkout.");
    } finally {
      setCheckoutLoading(false);
    }
  }

  const totalFindings =
    preview.wcagPreview.issueCounts.errors + preview.wcagPreview.issueCounts.warnings;
  let displayHost = preview.url;
  try {
    displayHost = new URL(preview.url).hostname.replace(/^www\./i, "");
  } catch {
    displayHost = preview.url;
  }
  const statementSummary = buildLockedStatementSummary(preview);
  const pricingHref = appendUtmParams(
    `/pricing?url=${encodeURIComponent(preview.url)}${promoCode ? `&promo=${encodeURIComponent(promoCode)}` : ""}`,
    localUtm
  );

  return (
    <section className="space-y-6" aria-label="Audit Preview Results">
      {checkoutError && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm"
        >
          {checkoutError}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800">
          <p className="text-xs uppercase tracking-wider text-slate-400">
            Automated WCAG Checks Passed
          </p>
          <p className="mt-2 text-3xl font-bold text-white">
            {preview.wcagPreview.passedChecks} / {preview.wcagPreview.totalChecks}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {preview.wcagPreview.issueCounts.errors} errors ·{" "}
            {preview.wcagPreview.issueCounts.warnings} warnings
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800">
          <p className="text-xs uppercase tracking-wider text-slate-400">
            Verified Same-Origin Links
          </p>
          <p className="mt-2 text-3xl font-bold text-white">{preview.llmsTxtPreview.linkCount}</p>
          <p className="mt-1 text-xs text-slate-400">
            Across {preview.llmsTxtPreview.sections.length} descriptive sections
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-indigo-950/45 border border-indigo-500/35 flex flex-col justify-between">
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-wider text-indigo-300 font-semibold flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              SiteReady Fix-Pack
            </p>
            <ul className="text-xs text-slate-200 space-y-1">
              <li>✓ Complete production-ready llms.txt (v2.1)</li>
              <li>✓ All {totalFindings} DOM findings + exact code snippets</li>
              <li>✓ DE/EN BFSG § 14 &amp; EAA Statement (.html + .md)</li>
              <li>✓ Ready-to-paste Cursor / Claude Code fix prompt</li>
            </ul>
          </div>
          <div className="mt-4 space-y-1.5">
            {promoCode && (
              <p className="text-[11px] text-center font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg py-1 px-2">
                Promo code applied at checkout: <code>{promoCode}</code>
              </p>
            )}
            <button
              type="button"
              onClick={handleUnlockCheckout}
              disabled={checkoutLoading}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-sm font-semibold transition cursor-pointer shadow-md shadow-indigo-950/50"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              {checkoutLoading ? "Redirecting to Creem..." : `Unlock Full Report (${PRICE_LABEL})`}
            </button>
            <p className="text-[11px] text-center text-slate-400">
              Instant unlock · No subscription · 7-day refund guarantee
            </p>
            <p className="text-[11px] text-center">
              <a
                href={pricingHref}
                className="text-indigo-300 hover:text-indigo-200 underline underline-offset-2"
              >
                Managing more sites? Pro $29 (5 domains) · Agency $99 (25 domains)
              </a>
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              <FileCode2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              llms.txt Preview (Nov 2026 v2.1)
            </h2>
            <span className="text-xs text-slate-400 truncate max-w-[180px]">
              {preview.llmsTxtPreview.baseUrl}
            </span>
          </div>
          <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 overflow-x-auto whitespace-pre-wrap font-mono">
            {preview.llmsTxtPreview.truncatedContent}
          </pre>
        </div>

        <div className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            WCAG 2.2 AA Automated Findings
          </h2>

          {preview.wcagPreview.sampleIssues.length === 0 ? (
            <p className="text-sm text-emerald-300">
              No errors or warnings detected across the 6 automated DOM checks.
            </p>
          ) : (
            <ul className="space-y-3">
              {preview.wcagPreview.sampleIssues.map((issue, idx) => (
                <li
                  key={`${issue.ruleId}-${idx}`}
                  className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-white">{issue.wcagCriterion}</span>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                        issue.severity === "error"
                          ? "bg-rose-500/15 text-rose-300"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {issue.severity}
                    </span>
                  </div>
                  <p className="text-slate-300 text-xs">{issue.message}</p>
                </li>
              ))}
            </ul>
          )}

          {preview.wcagPreview.hiddenIssueCount > 0 && (
            <p className="text-xs text-indigo-300">
              + {preview.wcagPreview.hiddenIssueCount} additional findings + exact DOM snippets and
              AI auto-fix prompt available in the unlocked Fix-Pack.
            </p>
          )}

          <div
            data-testid="findings-direct-unlock"
            className="pt-3 border-t border-slate-800 space-y-2"
          >
            <button
              type="button"
              onClick={handleUnlockCheckout}
              disabled={checkoutLoading}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-sm font-bold transition cursor-pointer shadow-md"
            >
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {checkoutLoading
                  ? "Opening Creem checkout..."
                  : `Unlock Full Fix Pack for ${displayHost} — $9.90`}
              </span>
            </button>
            <p className="text-[11px] text-center text-slate-400">
              Zero re-entry: pre-bound to <span className="text-slate-200 font-medium">{displayHost}</span> · Direct Creem checkout · 7-day refund guarantee
            </p>
          </div>
        </div>
      </div>

      {/* Statutory EU EAA / German BFSG § 14 Bilingual Accessibility Statement Locked Preview */}
      <div className="p-6 rounded-2xl bg-indigo-950/30 border border-indigo-500/30 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0" aria-hidden="true" />
              EU EAA &amp; German BFSG § 14 Bilingual Accessibility Statement (EN 301 549 v4.1.1)
            </h2>
            <p className="text-xs text-slate-300">
              Protect against German <strong>BFSG § 14</strong> missing-statement compliance risk:
              unlock to instantly download ready-to-publish{" "}
              <strong>Deutsch (Barrierefreiheitserklärung)</strong> &amp;{" "}
              <strong>English (EAA Statement)</strong> standalone <code>.html</code> and{" "}
              <code>.md</code> pages pre-filled with {statementSummary.domain}&apos;s live DOM audit
              results, ~35% methodology scope disclosure, and MLBF Magdeburg enforcement details.
            </p>
          </div>
          <button
            type="button"
            onClick={handleUnlockCheckout}
            disabled={checkoutLoading}
            className="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-semibold transition cursor-pointer"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            {checkoutLoading
              ? "Redirecting..."
              : `Unlock DE/EN HTML & Markdown (${PRICE_LABEL})`}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-indigo-300">
                Deutsch · barrierefreiheitserklaerung.html / .md
              </span>
              <span className="inline-flex items-center gap-1 text-slate-400">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Locked Preview
              </span>
            </div>
            <pre className="text-[11px] text-slate-300 whitespace-pre-wrap font-mono leading-relaxed">
              {statementSummary.deSnippet}
            </pre>
          </div>

          <div className="p-4 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-emerald-300">
                English · accessibility-statement.html / .md
              </span>
              <span className="inline-flex items-center gap-1 text-slate-400">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Locked Preview
              </span>
            </div>
            <pre className="text-[11px] text-slate-300 whitespace-pre-wrap font-mono leading-relaxed">
              {statementSummary.enSnippet}
            </pre>
          </div>
        </div>
      </div>

      {/* Viral Growth Loop: Public Scorecard Share + Live README Badge */}
      <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Share2 className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            Share Public Scorecard for {badge.domain}
          </h2>
          <p className="text-xs text-slate-400">
            Send a live, stateless audit link to your engineering team or share your AI-readiness
            scorecard publicly:
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => copyText("scorecard", share.scorecardUrl)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium cursor-pointer transition"
            >
              {copiedField === "scorecard" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copiedField === "scorecard" ? "Scorecard Link Copied" : "Copy Scorecard URL"}
            </button>
            <a
              href={share.xUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition"
            >
              Share on X
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={share.hackerNewsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition"
            >
              Discuss on HN
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={share.linkedInUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition"
            >
              Share on LinkedIn
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={share.redditUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition"
            >
              Post to Reddit
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Award className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              Embed Live README / Footer Badge
            </h2>
            <img
              src={`/api/badge?url=${encodeURIComponent(`https://${badge.domain}`)}`}
              alt={`SiteReady AI live audit badge for ${badge.domain}`}
              className="h-5"
            />
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 overflow-x-auto whitespace-nowrap">
              {badge.markdown}
            </code>
            <button
              type="button"
              onClick={() => copyText("badge", badge.markdown)}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/30 text-indigo-200 text-xs font-medium cursor-pointer transition"
            >
              {copiedField === "badge" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copiedField === "badge" ? "Copied" : "Copy Badge"}
            </button>
          </div>
        </div>
      </div>

      <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p>{preview.wcagPreview.disclaimer}</p>
      </div>

      {showBuilderToolkit && <BuilderToolkitStrip />}
    </section>
  );
}
