import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  FileCode2,
  Shield,
  Sparkles,
  Terminal,
} from "lucide-react";
import benchmarkSnapshot from "@/data/benchmark-snapshot.json";
import { AuditScannerWidget } from "@/components/AuditScannerWidget";
import { PostScanBuilderToolkitGate } from "@/components/BuilderToolkitStrip";
import { PricingPlans } from "@/components/PricingPlans";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { PRICING_PLANS } from "@/lib/pricing";
import { getSiteOrigin } from "@/lib/site-config";

export const metadata: Metadata = {
  title:
    "SiteReady AI (by AGI Scorecard) — Check Your Site's AI-Agent, llms.txt v2.1 & WCAG 2.2 Readiness",
  description:
    "Official SiteReady AI scanner on siteready.agiscorecard.com: check whether ChatGPT, Perplexity, Claude & coding agents can parse your site, generate Nov 2026 v2.1 llms.txt, and audit WCAG 2.2 AA DOM compliance.",
  alternates: {
    canonical: getSiteOrigin(),
  },
};

export default function HomePage() {
  const siteOrigin = getSiteOrigin();
  const featuredBenchmarks = benchmarkSnapshot.entries.slice(0, 6);

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "https://agiscorecard.com/#organization",
        name: "AGI Scorecard",
        url: "https://agiscorecard.com",
        sameAs: [
          "https://agiscorecard.com/ai-tools",
          "https://github.com/f-tiger/siteready-ai",
        ],
      },
      {
        "@type": "WebSite",
        "@id": `${siteOrigin}/#website`,
        name: "SiteReady AI",
        alternateName: [
          "SiteReady",
          "SiteReady AI by AGI Scorecard",
          "SiteReady AGI Scorecard",
          "AGI Scorecard SiteReady",
        ],
        url: siteOrigin,
        publisher: {
          "@id": "https://agiscorecard.com/#organization",
        },
        inLanguage: "en",
      },
      {
        "@type": "WebApplication",
        "@id": `${siteOrigin}/#webapp`,
        name: "SiteReady AI",
        alternateName: "SiteReady AI — Website AI-Agent Readiness & WCAG 2.2 AA Scorecard",
        url: siteOrigin,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "All",
        isPartOf: {
          "@id": "https://agiscorecard.com/#organization",
        },
        sameAs: [
          "https://github.com/f-tiger/siteready-ai",
          "https://glama.ai/mcp/servers/f-tiger/siteready-ai",
          "https://agiscorecard.com/ai-tools",
        ],
        description:
          "Official AGI Scorecard website AI-agent readiness checker, 100% stateless llms.txt (Nov 2026 llmstxt.org v2.1) generator, automated WCAG 2.2 AA DOM auditor (~35% automated rule coverage; not legal advice), and EU Battery Passport GS1 DPP compiler.",
        offers: PRICING_PLANS.map((plan) => ({
          "@type": "Offer",
          name: plan.name,
          price: plan.priceUsd.toFixed(2),
          priceCurrency: "USD",
          category: "One-time purchase",
          url: `${siteOrigin}/pricing`,
        })),
      },
      {
        "@type": "FAQPage",
        "@id": `${siteOrigin}/#faq`,
        mainEntity: [
          {
            "@type": "Question",
            name: "What is SiteReady AI by AGI Scorecard (siteready.agiscorecard.com)?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "SiteReady AI (siteready.agiscorecard.com) is AGI Scorecard's official stateless website AI-agent readiness and compliance engine. It checks whether AI search and coding agents (ChatGPT, Perplexity, Claude, Cursor) can reliably index your domain, compiles Nov 2026 llmstxt.org v2.1 llms.txt manifests, audits deterministic WCAG 2.2 AA / German BFSG DOM rules, and exposes a keyless Streamable-HTTP MCP server (io.github.f-tiger/siteready-ai).",
            },
          },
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
              text: "No. Core AI-readiness and WCAG 2.2 AA DOM scans execute 100% statelessly in memory on Cloudflare Workers through an SSRF-guarded fetcher (6s timeout, 1.5MB HTML cap) with zero database storage of your scanned HTML.",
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
            SiteReady AI by AGI Scorecard · llms.txt v2.1 + WCAG 2.2 AA + MCP Readiness
          </div>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-white">
            SiteReady AI — Check Your Site&apos;s AI-Agent, llms.txt &amp; WCAG 2.2 Readiness
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Verify whether ChatGPT, Perplexity, Claude, and coding agents can parse your public URL:
            generate a sanitized Nov 2026 <code className="text-indigo-300">llms.txt</code> v2.1
            preview, run 6 deterministic WCAG 2.2 AA DOM checks, and export a Cursor / Claude Code
            fix pack in seconds.
          </p>
          <div
            role="navigation"
            aria-label="Choose your compliance track"
            className="pt-2 flex flex-wrap items-center justify-center gap-3"
          >
            <a
              href="#audit-form"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-full bg-indigo-500/20 border border-indigo-400/60 text-indigo-100 hover:bg-indigo-500/30 text-sm font-semibold transition"
            >
              <span>AI &amp; WCAG Dev Pack ($9.90+)</span>
            </a>
            <Link
              href="/eu-battery"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-full bg-emerald-500/15 border border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/25 text-sm font-semibold transition"
            >
              <span>EU Battery DPP &amp; DE BFSG ($79+)</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section id="audit-form" className="scroll-mt-24" aria-label="Interactive Site Scanner">
          <AuditScannerWidget showInlineBuilderToolkit={false} />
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

        {/* Free Preview + $9.90 / $29 / $99 Plans */}
        <section id="pricing" className="space-y-8 scroll-mt-20" aria-labelledby="pricing-heading">
          <div className="text-center space-y-2 max-w-2xl mx-auto">
            <h2 id="pricing-heading" className="text-2xl sm:text-3xl font-bold text-white">
              Free preview. Pay once to fix everything.
            </h2>
            <p className="text-sm text-slate-400">
              Every scan starts free. Unlock the full Fix-Pack for one site, or grab a license and
              cover your whole portfolio.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
            <p className="text-sm font-semibold text-white flex items-center gap-2">
              <Shield className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              Free Instant Preview — $0
            </p>
            <p className="text-xs text-slate-300 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              SSRF-guarded fetch (6s timeout, 1.5MB cap, zero DB)
            </p>
            <p className="text-xs text-slate-300 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              6 WCAG 2.2 AA DOM rule summaries + sample findings
            </p>
            <p className="text-xs text-slate-300 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              Truncated llms.txt preview + README badge
            </p>
          </div>

          <PricingPlans />

          <p className="text-center text-sm">
            <Link
              href="/pricing"
              className="inline-flex items-center gap-1.5 font-medium text-indigo-300 hover:text-indigo-200"
            >
              Compare plans &amp; FAQ
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </p>
        </section>

        {/* Post-Scan Builder Next-Step Strip (strictly BELOW primary Fix-Pack CTA & Pricing cards) */}
        <PostScanBuilderToolkitGate />

        {/* Developer Ecosystem & SEO Hub */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5" aria-label="Developer Tools">
          <Link
            href="/ai-agent-readiness-checker"
            className="p-6 rounded-2xl bg-slate-900/60 hover:bg-slate-900 border border-slate-800 transition space-y-2"
          >
            <Sparkles className="h-6 w-6 text-sky-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-white">AI-Agent Readiness Checker</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Test whether ChatGPT, Perplexity, Claude, and MCP coding agents can discover and cite
              your site without crawler blocks.
            </p>
          </Link>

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
              Run <code>audit_site_readiness</code> and <code>preview_llms_txt</code> inside your AI
              coding IDE via Official MCP Registry <code>io.github.f-tiger/siteready-ai</code>.
            </p>
          </Link>
        </section>

        <section
          aria-labelledby="eu-dpp-bfsg-hub-heading"
          className="mt-12 rounded-2xl border border-emerald-500/30 bg-slate-900/70 p-6 sm:p-8 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="eu-dpp-bfsg-hub-heading" className="text-xl font-bold text-white">
                EU Battery Passport (Regulation 2023/1542) &amp; German § 14 BFSG Suite
              </h2>
              <p className="text-sm text-slate-300 mt-1">
                Direct entry points to pre-press GS1 QR validators, German Art. 41 supplier BOM checks, and WCAG 2.2 / BFSG tools.
              </p>
            </div>
            <Link
              href="/eu-battery"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition"
            >
              Open EU Battery Hub ($79 Pre-Lock / $499 Live)
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
            <Link href="/eu-battery" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-emerald-400 transition">
              <div className="font-semibold text-white">EU Battery DPP Pricing &amp; Live Host</div>
              <div className="text-xs text-slate-400 mt-1">GS1 Digital Link /01/ passport + BYOC / Cloudflare Worker export</div>
            </Link>
            <Link href="/eu-battery-passport-qr-generator" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-emerald-400 transition">
              <div className="font-semibold text-white">EU Battery Passport QR Generator</div>
              <div className="text-xs text-slate-400 mt-1">Create Annex XIII GTIN-14 GS1 Digital Link labels &amp; CMYK K100 EPS</div>
            </Link>
            <Link href="/eu-battery/tools/gs1-battery-qr-checker" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-emerald-400 transition">
              <div className="font-semibold text-white">GS1 Battery QR &amp; CMYK Checker</div>
              <div className="text-xs text-slate-400 mt-1">Free Modulo-10 check digit, &gt;=12mm print &amp; K100 pre-press validation</div>
            </Link>
            <Link href="/bfsg-accessibility-checker" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-indigo-400 transition">
              <div className="font-semibold text-white">German § 14 BFSG Accessibility Checker</div>
              <div className="text-xs text-slate-400 mt-1">Audit e-commerce storefronts against EAA &amp; WCAG 2.2 AA rules</div>
            </Link>
            <Link href="/eu-battery/tools/bfsg-statement-generator" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-indigo-400 transition">
              <div className="font-semibold text-white">§ 14 BFSG Barrierefreiheitserklärung</div>
              <div className="text-xs text-slate-400 mt-1">Free bilingual DE/EN statutory accessibility declaration builder</div>
            </Link>
            <Link href="/de/lieferanten-batteriepass-check" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-emerald-400 transition">
              <div className="font-semibold text-white">DE Art. 41 Lieferanten-Batteriepass Check</div>
              <div className="text-xs text-slate-400 mt-1">German importer BOM readiness check for LMT &amp; &gt;2kWh batteries</div>
            </Link>
            <Link href="/eu-battery/guides/de/lmt-ebike-battery-passport-2027" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-slate-600 transition">
              <div className="font-semibold text-white">DE Guide: LMT E-Bike Batteriepass 2027</div>
              <div className="text-xs text-slate-400 mt-1">Annex XIII mandatory fields &amp; 2027-02-18 customs readiness</div>
            </Link>
            <Link href="/eu-battery/guides/de/balcony-storage-over-2kwh-dpp-checklist" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-slate-600 transition">
              <div className="font-semibold text-white">DE Guide: Heimspeicher &gt;2kWh DPP Checkliste</div>
              <div className="text-xs text-slate-400 mt-1">Stationary residential storage passport &amp; QR carrier obligations</div>
            </Link>
            <Link href="/eu-battery/guides/de/shopify-woocommerce-bfsg-warning-letter-defense" className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 hover:border-slate-600 transition">
              <div className="font-semibold text-white">DE Guide: Shop § 14 BFSG Abmahnschutz</div>
              <div className="text-xs text-slate-400 mt-1">Remediation priorities for German Shopify &amp; WooCommerce D2C</div>
            </Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
