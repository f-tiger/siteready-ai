"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  Globe,
  Lock,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { TruncatedAuditPreview } from "@/lib/preview";

const PRICE_LABEL = process.env.NEXT_PUBLIC_REPORT_PRICE_LABEL || "$19 one-time";

export default function HomePage() {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<TruncatedAuditPreview | null>(null);

  async function handleAuditSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPreview(null);
    setLoading(true);

    try {
      const res = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to audit URL.");
        return;
      }
      setPreview(data.preview as TruncatedAuditPreview);
    } catch {
      setError("Network error while running audit.");
    } finally {
      setLoading(false);
    }
  }

  async function handleUnlockCheckout() {
    if (!preview) return;
    setError(null);
    setCheckoutLoading(true);

    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: preview.url }),
      });
      const data = await res.json();
      if (!res.ok || !data.checkoutUrl) {
        setError(data.error || "Unable to start Creem checkout.");
        return;
      }
      window.location.href = data.checkoutUrl;
    } catch {
      setError("Network error while starting checkout.");
    } finally {
      setCheckoutLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-slate-800/80 bg-slate-950/80 backdrop-blur">
        <div className="mx-auto max-w-5xl px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-indigo-400" aria-hidden="true" />
            <span className="font-semibold tracking-tight text-lg text-white">
              SiteReady AI
            </span>
          </div>
          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-slate-300">
            100% Stateless · Zero Database
          </span>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-12 space-y-10">
        <section className="text-center space-y-4 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-xs font-medium">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Nov 2026 llmstxt.org v2.1 + WCAG 2.2 AA Automated DOM Audit
          </div>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-white">
            Make your site ready for AI agents and accessibility checks
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Enter any public URL to generate a sanitized{" "}
            <code className="text-indigo-300">llms.txt</code> preview and run deterministic
            WCAG 2.2 AA DOM checks in seconds.
          </p>
        </section>

        <section className="max-w-2xl mx-auto">
          <form
            onSubmit={handleAuditSubmit}
            className="flex flex-col sm:flex-row gap-3 p-2 rounded-2xl bg-slate-900/80 border border-slate-800 shadow-lg"
          >
            <label htmlFor="target-url" className="sr-only">
              Website URL to audit
            </label>
            <div className="relative flex-1">
              <Globe
                className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                id="target-url"
                type="url"
                required
                placeholder="https://example.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="px-6 py-3 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
            >
              {loading ? "Scanning..." : "Run Free Preview"}
            </button>
          </form>

          {error && (
            <div
              role="alert"
              className="mt-4 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-2.5"
            >
              <XCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </section>

        {preview && (
          <section className="space-y-6" aria-label="Free Audit Preview">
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
                <p className="mt-2 text-3xl font-bold text-white">
                  {preview.llmsTxtPreview.linkCount}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Across {preview.llmsTxtPreview.sections.length} descriptive sections
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-indigo-950/40 border border-indigo-500/30 flex flex-col justify-between">
                <div>
                  <p className="text-xs uppercase tracking-wider text-indigo-300">
                    Full Report &amp; Downloads
                  </p>
                  <p className="mt-1 text-sm text-slate-300">
                    Unlock complete <code className="text-indigo-200">llms.txt</code> and all{" "}
                    {preview.wcagPreview.issueCounts.errors +
                      preview.wcagPreview.issueCounts.warnings}{" "}
                    WCAG findings.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleUnlockCheckout}
                  disabled={checkoutLoading}
                  className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-sm font-semibold transition cursor-pointer"
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  {checkoutLoading ? "Redirecting to Creem..." : `Unlock Full Report (${PRICE_LABEL})`}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                    <FileCode2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
                    llms.txt Preview (v2.1)
                  </h2>
                  <span className="text-xs text-slate-400">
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
                    + {preview.wcagPreview.hiddenIssueCount} additional findings available in the
                    unlocked report.
                  </p>
                )}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs flex items-start gap-2.5">
              <AlertTriangle
                className="h-4 w-4 text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p>{preview.wcagPreview.disclaimer}</p>
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-slate-800/80 py-6 text-center text-xs text-slate-500">
        <div className="mx-auto max-w-5xl px-6 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>SiteReady AI · Stateless TypeScript Monorepo · Payments powered by Creem</span>
          <nav aria-label="Legal" className="flex items-center gap-4">
            <Link href="/terms" className="hover:text-slate-300 transition">
              Terms &amp; Refund Policy
            </Link>
            <Link href="/privacy" className="hover:text-slate-300 transition">
              Privacy Policy
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
