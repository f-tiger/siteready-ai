import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, BarChart3, ExternalLink, Rss } from "lucide-react";
import benchmarkSnapshot from "@/data/benchmark-snapshot.json";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";

export const metadata: Metadata = {
  title: "Live Web AI-Readiness (llms.txt v2.1) & WCAG 2.2 AA Benchmarks",
  description:
    "Public, ground-truth benchmark index tracking native /llms.txt adoption and automated WCAG 2.2 AA DOM checks across reference web and developer documentation sites.",
  alternates: {
    canonical: "/benchmarks",
  },
};

export default function BenchmarksPage() {
  const { summary, entries, generatedAt, disclaimer } = benchmarkSnapshot;
  const pctMissingLlms = summary.totalAudited
    ? Math.round(
        ((summary.totalAudited - summary.nativeLlmsTxtCount) / summary.totalAudited) * 100
      )
    : 0;

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-12 space-y-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-xs font-medium">
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              Auto-Updated Ground-Truth Index
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold text-white">
              Web AI-Readiness &amp; Automated WCAG 2.2 AA Index
            </h1>
            <p className="text-sm text-slate-400">
              Last automated ground-truth scan: {new Date(generatedAt).toUTCString()}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <a
              href="/feed.xml"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-medium transition"
            >
              <Rss className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              Subscribe via RSS
            </a>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold transition"
            >
              Test Your Website
            </Link>
          </div>
        </div>

        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4" aria-label="Benchmark Summary">
          <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800">
            <p className="text-xs uppercase tracking-wider text-slate-400">
              Passed All 6 Automated WCAG Checks
            </p>
            <p className="mt-2 text-3xl font-bold text-white">
              {summary.perfectWcagCount} / {summary.totalAudited}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {summary.totalErrors} total DOM errors · {summary.totalWarnings} warnings
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800">
            <p className="text-xs uppercase tracking-wider text-slate-400">
              Serving Native /llms.txt
            </p>
            <p className="mt-2 text-3xl font-bold text-white">
              {summary.nativeLlmsTxtCount} / {summary.totalAudited}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {pctMissingLlms}% of reference sites still lack /llms.txt
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-indigo-950/35 border border-indigo-500/30">
            <p className="text-xs uppercase tracking-wider text-indigo-300">
              Methodology &amp; Integrity
            </p>
            <p className="mt-2 text-sm text-slate-200 leading-relaxed">
              Every row is produced by executing <code>@siteready/core-audit</code> against the live
              origin with zero fabricated scores.
            </p>
          </div>
        </section>

        <section
          className="rounded-2xl bg-slate-900/60 border border-slate-800 overflow-hidden"
          aria-labelledby="leaderboard-heading"
        >
          <div className="px-6 py-4 border-b border-slate-800">
            <h2 id="leaderboard-heading" className="text-lg font-semibold text-white">
              Public Domain Scorecards ({entries.length} Sites)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/70 text-xs uppercase text-slate-400 border-b border-slate-800">
                <tr>
                  <th scope="col" className="px-6 py-3.5">
                    Domain
                  </th>
                  <th scope="col" className="px-6 py-3.5">
                    WCAG 2.2 DOM Passed
                  </th>
                  <th scope="col" className="px-6 py-3.5">
                    Errors / Warnings
                  </th>
                  <th scope="col" className="px-6 py-3.5">
                    Verified Links
                  </th>
                  <th scope="col" className="px-6 py-3.5">
                    Native /llms.txt
                  </th>
                  <th scope="col" className="px-6 py-3.5">
                    Live Report
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {entries.map((entry) => (
                  <tr key={entry.domain} className="hover:bg-slate-900/90 transition">
                    <td className="px-6 py-4 font-medium text-white">{entry.domain}</td>
                    <td className="px-6 py-4">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          entry.passedChecks === entry.totalChecks && entry.errors === 0
                            ? "bg-emerald-500/15 text-emerald-300"
                            : entry.errors <= 2
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        {entry.passedChecks} / {entry.totalChecks}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-300 text-xs">
                      {entry.errors} errors · {entry.warnings} warnings
                    </td>
                    <td className="px-6 py-4 text-slate-300">{entry.verifiedLinks}</td>
                    <td className="px-6 py-4">
                      {entry.hasNativeLlmsTxt ? (
                        <span className="text-xs text-emerald-300 font-medium">
                          {entry.hasDeprecatedOptional ? "Present (legacy Optional)" : "Present"}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">Missing</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <Link
                        href={`/check/${encodeURIComponent(entry.domain)}`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-300 hover:text-indigo-200 transition"
                      >
                        View {entry.domain} Scorecard
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p>{disclaimer}</p>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
