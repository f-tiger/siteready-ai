import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CheckCircle2, FileText, ShieldAlert } from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { AuditScannerWidget } from "@/components/AuditScannerWidget";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { getSiteOrigin } from "@/lib/site-config";

export const metadata: Metadata = {
  title:
    "German BFSG & EU Accessibility Act (EAA) WCAG 2.2 AA Storefront Checker",
  description:
    "Run instant deterministic WCAG 2.2 AA HTML DOM pre-checks (~35% automated rule coverage; not legal advice) and generate § 14 BFSG Barrierefreiheitserklärung drafts for Shopify, WooCommerce, and EU D2C storefronts.",
  alternates: {
    canonical: `${getSiteOrigin()}/bfsg-accessibility-checker`,
  },
  openGraph: {
    title: "German BFSG & EAA WCAG 2.2 AA Storefront Checker — SiteReady AI",
    description:
      "Automated DOM baseline audit + German § 14 BFSG accessibility statement generator + Cursor/Claude Code remediation Fix-Pack.",
    url: `${getSiteOrigin()}/bfsg-accessibility-checker`,
    type: "website",
  },
};

const BFSG_CHECKS = [
  {
    title: "1. Deterministic WCAG 2.2 AA HTML DOM Baseline (6 Core Rules)",
    detail:
      "Audits html-lang (3.1.1), img-alt (1.1.1), heading-hierarchy (1.3.1 / 2.4.6), form-labels (1.3.1 / 3.3.2), landmark-roles (1.3.1 / 2.4.1), and link-text (2.4.4) transiently in memory with zero database storage.",
  },
  {
    title: "2. German § 14 BFSG / Anlage 3 Barrierefreiheitserklärung Drafts",
    detail:
      "Pair your automated DOM scan with our German § 14 BFSG Accessibility Statement Generator including competent market surveillance authority (MLBF Magdeburg) contact blocks.",
  },
  {
    title: "3. AI Coding Agent Fix-Pack (Cursor, Claude Code & Windsurf)",
    detail:
      "Export exact DOM selector findings and copy-pasteable engineering remediation prompts to fix Shopify Liquid, WooCommerce PHP, or Next.js storefront templates fast.",
  },
  {
    title: "4. Honest ~35% Automated Coverage Boundary",
    detail:
      "Transparently separates deterministic machine-testable HTML checks (~35% of WCAG 2.2 AA) from manual keyboard-trap, screen-reader (NVDA/VoiceOver), and cognitive flow testing.",
  },
] as const;

export default function BfsgAccessibilityCheckerPage() {
  const siteOrigin = getSiteOrigin();
  const pageUrl = `${siteOrigin}/bfsg-accessibility-checker`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "SiteReady AI", item: siteOrigin },
          {
            "@type": "ListItem",
            position: 2,
            name: "German BFSG & EAA WCAG 2.2 Checker",
            item: pageUrl,
          },
        ],
      },
      {
        "@type": "SoftwareApplication",
        name: "SiteReady AI — German BFSG & EAA WCAG 2.2 AA Storefront Checker",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "All",
        url: pageUrl,
        description:
          "Stateless WCAG 2.2 AA DOM pre-checker (~35% automated rule coverage; not legal advice) and German § 14 BFSG accessibility statement workflow for EU e-commerce storefronts.",
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
          description: "Free automated WCAG 2.2 AA DOM preview scan",
        },
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "What storefronts must comply with the German BFSG (Barrierefreiheitsstärkungsgesetz)?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "The German BFSG (implementing the European Accessibility Act, Directive (EU) 2019/882) applies to B2C e-commerce storefronts selling to consumers in Germany unless the merchant qualifies under the microenterprise exemption (<10 employees and <= EUR 2M annual turnover). Automated DOM scans cover ~35% of machine-testable WCAG 2.2 AA rules and are an engineering baseline, not legal advice.",
            },
          },
          {
            "@type": "Question",
            name: "Can I generate a German § 14 BFSG Barrierefreiheitserklärung draft after scanning?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Yes. After running the DOM baseline scan below, open the free § 14 BFSG Accessibility Statement Generator (/eu-battery/tools/bfsg-statement-generator) to compile a structured German/English statement referencing MLBF.",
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

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-12 space-y-12">
        <section className="space-y-4 text-center max-w-3xl mx-auto">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
            German BFSG &amp; EU EAA Storefront Readiness · WCAG 2.2 AA Baseline
          </p>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
            German BFSG &amp; WCAG 2.2 AA Storefront Accessibility Checker
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Scan any Shopify, WooCommerce, or custom EU D2C storefront for deterministic WCAG 2.2
            AA HTML DOM barriers — and pair your engineering fixes with a structured § 14 BFSG{" "}
            <span className="text-slate-200">Barrierefreiheitserklärung</span>.
          </p>
        </section>

        <section id="bfsg-scanner" aria-label="BFSG & WCAG 2.2 AA URL Scanner">
          <AuditScannerWidget />
        </section>

        <section className="space-y-6" aria-labelledby="bfsg-scope-heading">
          <h2 id="bfsg-scope-heading" className="text-2xl font-bold text-white">
            Engineering-First BFSG &amp; EAA Storefront Pre-Checks
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {BFSG_CHECKS.map((item) => (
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

        <section className="rounded-2xl bg-slate-900/50 border border-slate-800 p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <FileText className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              <span>Need a German § 14 BFSG Barrierefreiheitserklärung Draft?</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-400">
              Generate a truthful German/English BFSG statement with MLBF authority details or
              explore our D2C warning-letter defense guide.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <Link
              href="/eu-battery/tools/bfsg-statement-generator"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 text-white text-xs sm:text-sm font-semibold hover:bg-indigo-400 transition"
            >
              Open BFSG Statement Generator
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/eu-battery/guides/de/shopify-woocommerce-bfsg-warning-letter-defense"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-950 border border-slate-700 text-slate-200 text-xs sm:text-sm font-medium hover:border-slate-500 transition"
            >
              <ShieldAlert className="h-4 w-4 text-amber-400" aria-hidden="true" />
              BFSG Abmahnung Guide (DE)
            </Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
