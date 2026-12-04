import Link from "next/link";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Code2,
  FileCode2,
  Shield,
  Sparkles,
  Terminal,
} from "lucide-react";
import benchmarkSnapshot from "@/data/benchmark-snapshot.json";
import { AuditScannerWidget } from "@/components/AuditScannerWidget";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { getSiteOrigin } from "@/lib/site-config";

const PRICE_LABEL = process.env.NEXT_PUBLIC_REPORT_PRICE_LABEL || "$19 one-time";

export default function HomePage() {
  const siteOrigin = getSiteOrigin();
  const featuredBenchmarks = benchmarkSnapshot.entries.slice(0, 6);

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebApplication",
        name: "SiteReady AI",
        url: siteOrigin,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "All",
        description:
          "100% stateless llms.txt (Nov 2026 llmstxt.org v2.1) generator and automated WCAG 2.2 AA DOM auditor (~35% automated rule coverage; not legal advice).",
        offers: {
          "@type": "Offer",
          price: "19.00",
          priceCurrency: "USD",
          category: "One-time Fix-Pack Unlock",
        },
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "What makes a Nov 2026 llmstxt.org v2.1 llms.txt file compliant?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "A Nov 2026 v2.1 llms.txt document includes a single # Title, a > Summary blockquote, a Base URL: origin declaration, and verified same-origin relative links grouped under descriptive ## headings — never using the deprecated ## Optional section and escaping [, ], (, ), and # against Markdown injection.",
            },
          },
          {
            "@type": "Question",
            name: "How much of WCAG 2.2 AA can automated DOM scanning verify?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Deterministic DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA criteria (such as html-lang, img-alt, heading-hierarchy, form-labels, landmark-roles, and link-text). They are an essential engineering baseline, not legal advice or a substitute for manual assistive technology testing.",
            },
          },
          {
            "@type": "Question",
            name: "Does SiteReady AI store my HTML or website data in a database?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "No. SiteReady AI is 100% stateless with zero databases. Every scan executes transiently in memory through an SSRF-guarded fetcher (6s timeout, 1.5MB HTML cap) and paid report unlocks use cryptographically signed HttpOnly cookies.",
            },
          },
        ],
      },
    ],
  };

  return (
    <div className="min-h-screen flex flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-12 space-y-16">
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
            <code className="text-indigo-300">llms.txt</code> preview, run 6 deterministic WCAG 2.2
            AA DOM checks, and get a ready-to-paste Cursor / Claude Code fix pack in seconds.
          </p>
        </section>

        <section aria-label="Interactive Site Scanner">
          <AuditScannerWidget />
        </section>

        {/* Live Ground-Truth Benchmarks Social Proof */}
        <section className="space-y-6" aria-labelledby="live-benchmarks-heading">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h2 id="live-benchmarks-heading" className="text-2xl font-bold text-white">
                Live Web AI-Readiness &amp; Accessibility Scorecards
              </h2>
              <p className="text-sm text-slate-400 mt-1">
                Verified ground-truth scans across {benchmarkSnapshot.summary.totalAudited} public
                web properties — only {benchmarkSnapshot.summary.nativeLlmsTxtCount}/
                {benchmarkSnapshot.summary.totalAudited} currently serve a native{" "}
                <code className="text-indigo-300">/llms.txt</code>.
              </p>
            </div>
            <Link
              href="/benchmarks"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-300 hover:text-indigo-200 transition"
            >
              Explore Full Benchmark Index
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {featuredBenchmarks.map((entry) => (
              <Link
                key={entry.domain}
                href={`/check/${encodeURIComponent(entry.domain)}`}
                className="p-5 rounded-2xl bg-slate-900/60 hover:bg-slate-900 border border-slate-800 hover:border-indigo-500/40 transition space-y-3 group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white group-hover:text-indigo-300 transition truncate">
                    {entry.domain}
                  </span>
                  <span
                    className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${
                      entry.passedChecks === entry.totalChecks && entry.errors === 0
                        ? "bg-emerald-500/15 text-emerald-300"
                        : entry.errors <= 2
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    WCAG {entry.passedChecks}/{entry.totalChecks}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{entry.verifiedLinks} verified links</span>
                  <span>
                    Native llms.txt:{" "}
                    <strong className={entry.hasNativeLlmsTxt ? "text-emerald-300" : "text-slate-300"}>
                      {entry.hasNativeLlmsTxt ? "Yes" : "Missing"}
                    </strong>
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>

        {/* Free Preview vs $19 Fix-Pack Value Comparison */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6" aria-labelledby="value-pack-heading">
          <div className="p-7 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
            <h2 id="value-pack-heading" className="text-xl font-bold text-white flex items-center gap-2">
              <Shield className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              Free Instant Preview (Zero Signup)
            </h2>
            <ul className="space-y-2.5 text-sm text-slate-300">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>SSRF-guarded live HTML fetch (6s timeout, 1.5MB cap, zero DB storage)</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>6 deterministic WCAG 2.2 AA DOM rule summaries + sample findings</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Truncated Nov 2026 v2.1 llms.txt preview + embeddable README SVG badge</span>
              </li>
            </ul>
          </div>

          <div className="p-7 rounded-2xl bg-indigo-950/35 border border-indigo-500/35 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Code2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
                SiteReady AI Fix-Pack
              </h2>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-500/30">
                {PRICE_LABEL}
              </span>
            </div>
            <ul className="space-y-2.5 text-sm text-slate-200">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Complete sanitized Nov 2026 v2.1 llms.txt ready for /public/llms.txt</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Full list of automated WCAG 2.2 AA DOM issues with exact HTML snippets</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>One-click Cursor / Claude Code / Windsurf auto-remediation prompt</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Exportable Markdown &amp; JSON engineering reports + 7-day refund policy</span>
              </li>
            </ul>
          </div>
        </section>

        {/* Developer Ecosystem & SEO Hub */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-5" aria-label="Developer Tools">
          <Link
            href="/llms-txt-generator"
            className="p-6 rounded-2xl bg-slate-900/60 hover:bg-slate-900 border border-slate-800 transition space-y-2"
          >
            <FileCode2 className="h-6 w-6 text-indigo-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-white">Nov 2026 llms.txt v2.1 Generator</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Generate injection-safe, relative-path llms.txt files without deprecated{" "}
              <code>## Optional</code> sections.
            </p>
          </Link>

          <Link
            href="/wcag-checker"
            className="p-6 rounded-2xl bg-slate-900/60 hover:bg-slate-900 border border-slate-800 transition space-y-2"
          >
            <Bot className="h-6 w-6 text-emerald-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-white">Automated WCAG 2.2 AA Checker</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Inspect html-lang, img-alt, heading hierarchy, form labels, landmarks, and link text
              with honest ~35% rule coverage boundaries.
            </p>
          </Link>

          <Link
            href="/mcp"
            className="p-6 rounded-2xl bg-slate-900/60 hover:bg-slate-900 border border-slate-800 transition space-y-2"
          >
            <Terminal className="h-6 w-6 text-amber-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-white">MCP Server for Cursor &amp; Claude</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Run <code>audit_site</code> and <code>generate_llms_txt</code> directly inside your AI
              coding IDE via Model Context Protocol.
            </p>
          </Link>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
