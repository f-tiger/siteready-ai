import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Bot, CheckCircle2, FileCode2, ShieldCheck, Terminal } from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { AuditScannerWidget } from "@/components/AuditScannerWidget";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { getSiteOrigin } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "AI-Agent Readiness Checker — Test ChatGPT, Perplexity, Claude & llms.txt Readiness",
  description:
    "Free SiteReady AI (by AGI Scorecard) website AI-agent readiness checker: test whether ChatGPT, Perplexity, Claude, and MCP coding agents can crawl your site, validate Nov 2026 llms.txt v2.1, and run WCAG 2.2 AA DOM checks.",
  alternates: {
    canonical: `${getSiteOrigin()}/ai-agent-readiness-checker`,
  },
  openGraph: {
    title: "SiteReady AI — Website AI-Agent Readiness Checker & Scorecard",
    description:
      "Check your site's AI-agent readiness in seconds: Nov 2026 llmstxt.org v2.1 manifest, WCAG 2.2 AA DOM audit (~35% automated rule coverage), and Cursor/Claude Code Fix-Pack.",
    url: `${getSiteOrigin()}/ai-agent-readiness-checker`,
    type: "website",
  },
};

const READINESS_PILLARS = [
  {
    title: "1. AI Crawler & llms.txt v2.1 Discoverability",
    detail:
      "Checks whether your domain publishes a clean Nov 2026 llmstxt.org v2.1 manifest (# Title, > Summary, Base URL:, verified same-origin relative links, zero deprecated ## Optional sections, and Markdown-injection escaping).",
  },
  {
    title: "2. Deterministic Semantic HTML & WCAG 2.2 AA DOM Structure",
    detail:
      "AI agents and screen readers rely on the same semantic DOM tree. SiteReady AI evaluates 6 deterministic rules (html-lang, img-alt, heading-hierarchy, form-labels, landmark-roles, link-text) covering ~35% of machine-testable WCAG 2.2 AA criteria.",
  },
  {
    title: "3. Keyless Model Context Protocol (MCP) & IDE Fix-Packs",
    detail:
      "Connect io.github.f-tiger/siteready-ai directly in Claude Code, Cursor, or Windsurf via https://siteready.agiscorecard.com/api/mcp to verify fixes inside your CI/CD loop.",
  },
  {
    title: "4. EU Digital & Hardware Compliance Readiness (BFSG & Battery DPP)",
    detail:
      "For EU-exporting D2C storefronts, extends beyond generic AI readiness with German § 14 BFSG accessibility statement pre-checks and Regulation (EU) 2023/1542 GS1 Digital Link Battery Passport verification.",
  },
] as const;

export default function AiAgentReadinessCheckerPage() {
  const siteOrigin = getSiteOrigin();
  const pageUrl = `${siteOrigin}/ai-agent-readiness-checker`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "SiteReady AI",
            item: siteOrigin,
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "AI-Agent Readiness Checker",
            item: pageUrl,
          },
        ],
      },
      {
        "@type": "SoftwareApplication",
        name: "SiteReady AI — Website AI-Agent Readiness Checker",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "All",
        url: pageUrl,
        isPartOf: {
          "@type": "Organization",
          name: "AGI Scorecard",
          url: "https://agiscorecard.com",
        },
        description:
          "Stateless website AI-agent readiness checker evaluating Nov 2026 llms.txt v2.1 discoverability and 6 deterministic WCAG 2.2 AA semantic DOM criteria (~35% automated coverage; not legal advice).",
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
          description: "Free live AI-agent readiness & WCAG 2.2 AA DOM preview scan",
        },
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "How do I check if my website is ready for AI agents like ChatGPT, Perplexity, and Claude?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Enter your public URL into SiteReady AI (siteready.agiscorecard.com). Within 6 seconds, the stateless Cloudflare Edge scanner inspects your live HTML DOM, verifies or generates a Nov 2026 llmstxt.org v2.1 llms.txt manifest, and checks 6 semantic WCAG 2.2 AA DOM signals that govern how LLM retrieval agents parse headings, links, forms, and landmarks.",
            },
          },
          {
            "@type": "Question",
            name: "How is SiteReady AI (by AGI Scorecard) different from generic AI readiness score tools?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "SiteReady AI runs 100% statelessly in memory (zero HTML database retention, SSRF-guarded), strictly enforces the Nov 2026 llmstxt.org v2.1 specification with prompt-injection sanitization, discloses honest ~35% automated WCAG 2.2 AA DOM rule boundaries, and ships an official remote Streamable-HTTP MCP server (io.github.f-tiger/siteready-ai) plus EU BFSG and Battery Passport (GS1 DPP) tooling.",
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

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-12 space-y-14">
        <section className="space-y-4 text-center max-w-3xl mx-auto">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
            SiteReady AI · Official AGI Scorecard Web Readiness Engine
          </p>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
            Website AI-Agent Readiness Checker &amp; Scorecard
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Check whether ChatGPT, Perplexity, Claude, and coding agents can read, cite, and
            navigate your website — with an instant Nov 2026{" "}
            <code className="text-indigo-300">llms.txt</code> v2.1 preview and deterministic WCAG
            2.2 AA semantic DOM audit.
          </p>
        </section>

        <section id="readiness-scanner" aria-label="AI-Agent Readiness URL Scanner">
          <AuditScannerWidget />
        </section>

        <section className="space-y-6" aria-labelledby="pillars-heading">
          <h2 id="pillars-heading" className="text-2xl font-bold text-white">
            What SiteReady AI Verifies on Every Public URL
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {READINESS_PILLARS.map((item) => (
              <article
                key={item.title}
                className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-2"
              >
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>{item.title}</span>
                </h3>
                <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">{item.detail}</p>
              </article>
            ))}
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">{WCAG_AUTOMATED_DISCLAIMER}</p>
        </section>

        <section
          className="rounded-2xl bg-slate-900/50 border border-slate-800 p-6 sm:p-8 space-y-5"
          aria-labelledby="related-tools-heading"
        >
          <h2 id="related-tools-heading" className="text-xl font-bold text-white">
            Explore Specialized SiteReady AI Compliance &amp; GEO Tools
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
            <Link
              href="/llms-txt-generator"
              className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/40 transition space-y-1.5"
            >
              <FileCode2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              <div className="font-semibold text-white">llms.txt v2.1 Generator</div>
              <p className="text-xs text-slate-400">
                Compile injection-sanitized Nov 2026 llmstxt.org v2.1 manifests.
              </p>
            </Link>

            <Link
              href="/wcag-checker"
              className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-emerald-500/40 transition space-y-1.5"
            >
              <Bot className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              <div className="font-semibold text-white">WCAG 2.2 AA DOM Checker</div>
              <p className="text-xs text-slate-400">
                Audit 6 deterministic accessibility rules with Fix-Pack output.
              </p>
            </Link>

            <Link
              href="/eu-battery"
              className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/40 transition space-y-1.5"
            >
              <ShieldCheck className="h-5 w-5 text-sky-400" aria-hidden="true" />
              <div className="font-semibold text-white">EU Battery Passport DPP</div>
              <p className="text-xs text-slate-400">
                GS1 Digital Link QR, CMYK K100 print vector &amp; German BFSG tools.
              </p>
            </Link>

            <Link
              href="/mcp"
              className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-amber-500/40 transition space-y-1.5"
            >
              <Terminal className="h-5 w-5 text-amber-400" aria-hidden="true" />
              <div className="font-semibold text-white">Remote MCP Server</div>
              <p className="text-xs text-slate-400">
                Zero-install Streamable-HTTP MCP for Claude Code &amp; Cursor.
              </p>
            </Link>
          </div>
          <div>
            <Link
              href="/benchmarks"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-300 hover:text-indigo-200"
            >
              View live web AI-readiness &amp; WCAG 2.2 benchmarks
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section
          className="rounded-2xl bg-slate-900/50 border border-slate-800 p-6 sm:p-8 space-y-4"
          aria-labelledby="github-action-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="github-action-heading" className="text-xl font-bold text-white">
              Automate Checks in GitHub Actions (Zero Registration)
            </h2>
            <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
              MIT · SSRF-Guarded
            </span>
          </div>
          <p className="text-sm text-slate-400">
            Drop{" "}
            <code className="text-indigo-300">f-tiger/siteready-ai@v1</code> into any workflow to
            verify live <code className="text-indigo-300">/llms.txt</code> v2.1 manifests, 6
            deterministic WCAG 2.2 AA DOM checks (~35% automated coverage), and optional EU Battery
            DPP GS1 Digital Links on every deploy.
          </p>
          <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 overflow-x-auto leading-relaxed">
{`- name: SiteReady AI Readiness & Compliance Audit
  uses: f-tiger/siteready-ai@v1
  with:
    url: https://your-store.example
    require_llms_txt: "true"
    fail_on_wcag_errors: "true"`}
          </pre>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
