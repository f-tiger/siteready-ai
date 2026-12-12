import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  FileCode2,
  Globe,
  Layers,
  Lock,
  QrCode,
  ShieldCheck,
} from "lucide-react";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import {
  buildSeoJsonLdGraph,
  mapSeoLocaleToBcp47,
  serializeJsonLdSafe,
} from "@/lib/seo/jsonld-graph";
import {
  type SeoGuideLocale,
  buildReciprocalHreflangAlternates,
  getSeedGuideByLocaleAndSlug,
  listAllSeedGuides,
  renderGuideAsMarkdown,
} from "@/lib/seo/seed-clusters";
import { getSiteOrigin } from "@/lib/site-config";

type RouteParams = Promise<{ locale: string; slug: string }>;
type RouteSearchParams = Promise<Record<string, string | string[] | undefined>>;

export function generateStaticParams(): Array<{ locale: string; slug: string }> {
  return listAllSeedGuides().map((guide) => ({
    locale: guide.locale,
    slug: guide.slug,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: RouteParams;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const guide = getSeedGuideByLocaleAndSlug(locale, slug);
  if (!guide) {
    return {
      title: "Guide Not Found — SiteReady AI",
    };
  }

  const origin = getSiteOrigin();
  const alternates = buildReciprocalHreflangAlternates(guide.slug, guide.locale, origin);

  return {
    title: `${guide.title} | SiteReady AI`,
    description: guide.citation_capsule_80w,
    alternates: {
      canonical: alternates.canonical,
      languages: alternates.languages,
    },
    openGraph: {
      title: guide.title,
      description: guide.citation_capsule_80w,
      url: alternates.canonical,
      type: "article",
      locale: mapSeoLocaleToBcp47(guide.locale),
    },
  };
}

const LOCALE_UI_COPY: Readonly<
  Record<
    SeoGuideLocale,
    {
      capsuleBadge: string;
      capsuleHeading: string;
      markdownLinkLabel: string;
      checklistHeading: string;
      faqHeading: string;
      ctaEyebrow: string;
      ctaHeading: string;
      pricingSummary: string;
      otherGuidesHeading: string;
    }
  >
> = {
  en: {
    capsuleBadge: "Statutory Citation Capsule · Regulation (EU) 2023/1542 & BFSG",
    capsuleHeading: "Executive Compliance Summary",
    markdownLinkLabel: "AI / Agent Markdown View (?format=md)",
    checklistHeading: "Actionable Engineering Checklist",
    faqHeading: "Statutory & Engineering FAQs",
    ctaEyebrow: "2027-02-18 Pre-Shipment Carton Cutoff",
    ctaHeading: "Freeze Your Factory CMYK K100 QR for $79 — Credit 100% Toward Annual Hosting",
    pricingSummary:
      "$79 LOCK_79 one-time -> $420/yr net Single ($499 list) or $1,420/yr net Pro ($1,499 list, up to 15 SKUs + EcoBack DE calculator syndication) · BYOC CNAME + Worker .zip Escape Hatch.",
    otherGuidesHeading: "Explore All SMB EU Battery & BFSG Playbooks",
  },
  de: {
    capsuleBadge: "Gesetzliche Kurzreferenz · VO (EU) 2023/1542 & BFSG",
    capsuleHeading: "Kompakte Compliance-Zusammenfassung",
    markdownLinkLabel: "KI- / Agenten-Markdown-Ansicht (?format=md)",
    checklistHeading: "Technische Umsetzungs-Checkliste",
    faqHeading: "Häufig gestellte Fragen (Recht & Technik)",
    ctaEyebrow: "Stichtag 2027-02-18 · Druckvorstufe & Seefracht-Vorlauf",
    ctaHeading: "CMYK-K100-Karton-QR jetzt für $79 sichern — 100 % Anrechnung auf den Jahresplan",
    pricingSummary:
      "$79 LOCK_79 einmalig -> $420/Jahr netto Single ($499 Liste) oder $1.420/Jahr netto Pro ($1.499 Liste, bis 15 Modelllinien + getecoback.com Rechner-Feed) · Eigene BYOC-Domain + Worker-.zip-Escape-Hatch.",
    otherGuidesHeading: "Weitere EU-Batteriepass & BFSG Praxisleitfäden",
  },
  zh: {
    capsuleBadge: "法定核心摘要胶囊 · 欧盟 (EU) 2023/1542 & 德国 BFSG",
    capsuleHeading: "80 词权威合规速览（支持 AI 检索直引）",
    markdownLinkLabel: "AI 智能体纯 Markdown 视图 (?format=md)",
    checklistHeading: "工程落地执行清单",
    faqHeading: "高频法规与印前技术问答 (FAQ)",
    ctaEyebrow: "2027-02-18 欧盟强制节点 · 节前彩盒印前窗口",
    ctaHeading: "$79 提前锁定印刷厂直用 CMYK K100 矢量二维码 — 100% 全额抵扣年度套餐",
    pricingSummary:
      "$79 LOCK_79 一次性锁码 -> 补差价 $420/年升级 Single（原价 $499）或 $1,420/年升级 Pro（原价 $1,499，含 15 条产品线 + 德国 getecoback.com 回本计算器导流） · 支持 BYOC 自有域名 + Worker .zip 逃生舱。",
    otherGuidesHeading: "浏览同系列出海欧盟电池与独立站合规手册",
  },
};

export default async function EuBatteryProgrammaticGuidePage({
  params,
  searchParams,
}: {
  params: RouteParams;
  searchParams?: RouteSearchParams;
}) {
  const { locale, slug } = await params;
  const guide = getSeedGuideByLocaleAndSlug(locale, slug);
  if (!guide) {
    notFound();
  }

  const resolvedSearch = searchParams ? await searchParams : {};
  const rawFormat = Array.isArray(resolvedSearch.format)
    ? resolvedSearch.format[0]
    : resolvedSearch.format;
  const showInlineMarkdownMirror = rawFormat === "md";

  const origin = getSiteOrigin();
  const bcp47 = mapSeoLocaleToBcp47(guide.locale);
  const alternates = buildReciprocalHreflangAlternates(guide.slug, guide.locale, origin);
  const copy = LOCALE_UI_COPY[guide.locale];

  const jsonLdGraph = buildSeoJsonLdGraph({
    origin,
    pageUrl: alternates.canonical,
    headline: guide.title,
    description: guide.citation_capsule_80w,
    locale: guide.locale,
    dateModified: guide.updatedAt.slice(0, 10),
    aboutTopics: guide.aboutTopics,
    faqs: guide.faqs,
  });

  const siblingGuidesInSameLocale = listAllSeedGuides().filter(
    (item) => item.locale === guide.locale && item.slug !== guide.slug
  );

  const markdownPath = `/eu-battery/guides/${guide.locale}/${guide.slug}?format=md`;

  return (
    <div lang={bcp47} className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLdSafe(jsonLdGraph) }}
      />
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-10 space-y-12">
        {/* Top Bar: Breadcrumb + Reciprocal Language Switcher + Markdown Agent Link */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            <Link href="/" className="hover:text-white underline-offset-4 hover:underline">
              SiteReady AI
            </Link>
            <span aria-hidden="true" className="text-slate-600">
              /
            </span>
            <Link href="/eu-battery" className="hover:text-white underline-offset-4 hover:underline">
              EU Battery DPP (2027)
            </Link>
            <span aria-hidden="true" className="text-slate-600">
              /
            </span>
            <span className="text-indigo-300 font-medium">{guide.cluster}</span>
          </nav>

          <div className="flex flex-wrap items-center gap-3">
            <nav
              aria-label="Language Editions (hreflang)"
              data-reciprocal-hreflang="true"
              data-x-default={alternates.languages["x-default"]}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/90 p-1 text-xs"
            >
              <Globe className="h-3.5 w-3.5 text-slate-400 ml-1.5" aria-hidden="true" />
              <a
                href={alternates.languages.de}
                rel="alternate"
                hrefLang="de"
                aria-current={guide.locale === "de" ? "page" : undefined}
                className={`px-2.5 py-1 rounded-md font-medium transition ${
                  guide.locale === "de"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-300 hover:text-white hover:bg-slate-800"
                }`}
              >
                Deutsch
              </a>
              <a
                href={alternates.languages.en}
                rel="alternate"
                hrefLang="en"
                aria-current={guide.locale === "en" ? "page" : undefined}
                className={`px-2.5 py-1 rounded-md font-medium transition ${
                  guide.locale === "en"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-300 hover:text-white hover:bg-slate-800"
                }`}
              >
                English
              </a>
              <a
                href={alternates.languages["zh-CN"]}
                rel="alternate"
                hrefLang="zh-CN"
                aria-current={guide.locale === "zh" ? "page" : undefined}
                className={`px-2.5 py-1 rounded-md font-medium transition ${
                  guide.locale === "zh"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-300 hover:text-white hover:bg-slate-800"
                }`}
              >
                中文
              </a>
            </nav>

            <a
              href={markdownPath}
              type="text/markdown"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-400 hover:text-white transition"
            >
              <FileCode2 className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              <span>{copy.markdownLinkLabel}</span>
            </a>
          </div>
        </div>

        {/* Hero Heading */}
        <header className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-amber-400/35 bg-amber-950/45 px-3.5 py-1 text-xs font-semibold text-amber-200">
            <Layers className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            <span>{guide.regulatoryScope}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
            {guide.title}
          </h1>
          <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-4xl">
            {guide.subtitle}
          </p>
        </header>

        {/* Highlighted 80-Word Statutory Citation Capsule */}
        <section
          data-citation-capsule="true"
          aria-labelledby="citation-capsule-heading"
          className="rounded-2xl border border-indigo-500/40 bg-indigo-950/30 p-6 sm:p-7 space-y-3 shadow-lg shadow-indigo-950/20"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
              <BookOpenCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <span>{copy.capsuleBadge}</span>
            </span>
            <span className="text-xs text-slate-300 font-mono">
              Canonical: { `/eu-battery/guides/${guide.locale}/${guide.slug}` }
            </span>
          </div>
          <h2 id="citation-capsule-heading" className="text-lg font-semibold text-white">
            {copy.capsuleHeading}
          </h2>
          <p className="text-sm sm:text-base text-slate-100 leading-relaxed font-normal">
            {guide.citation_capsule_80w}
          </p>
        </section>

        {/* Optional Inline Markdown Agent Mirror when ?format=md is rendered directly in React SSR */}
        {showInlineMarkdownMirror && (
          <section
            data-markdown-preview="true"
            aria-label="Structured UTF-8 Markdown Payload"
            className="rounded-xl border border-slate-700 bg-slate-900/90 p-5 overflow-x-auto"
          >
            <pre className="text-xs text-slate-200 font-mono whitespace-pre-wrap">
              {renderGuideAsMarkdown(guide, origin)}
            </pre>
          </section>
        )}

        {/* Semantic Engineering & Statutory Parameter Table */}
        <section aria-labelledby="structured-spec-table-heading" className="space-y-4">
          <h2 id="structured-spec-table-heading" className="text-xl sm:text-2xl font-bold text-white">
            {guide.structured_table.caption}
          </h2>
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
            <table
              aria-label={guide.structured_table.ariaLabel}
              className="w-full border-collapse text-left text-sm"
            >
              <caption className="sr-only">{guide.structured_table.caption}</caption>
              <thead className="border-b border-slate-800 bg-slate-900/95 text-xs uppercase tracking-wider text-slate-200">
                <tr>
                  {guide.structured_table.columns.map((col) => (
                    <th key={col} scope="col" className="px-4 py-3.5 font-semibold">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-slate-200">
                {guide.structured_table.rows.map((row, idx) => (
                  <tr key={`${guide.dbSlug}-row-${idx}`} className="hover:bg-slate-900/80">
                    {row.map((cell, cellIdx) => (
                      <td
                        key={`${guide.dbSlug}-cell-${idx}-${cellIdx}`}
                        className={`px-4 py-3.5 align-top leading-relaxed ${
                          cellIdx === 0 ? "font-semibold text-white whitespace-nowrap" : ""
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Engineering Body Sections & Actionable Checklists */}
        <div className="space-y-10">
          {guide.sections.map((section, secIdx) => (
            <section
              key={`${guide.dbSlug}-sec-${secIdx}`}
              aria-labelledby={`guide-section-${secIdx}`}
              className="rounded-2xl border border-slate-800/90 bg-slate-900/40 p-6 sm:p-8 space-y-5"
            >
              <h2
                id={`guide-section-${secIdx}`}
                className="text-xl sm:text-2xl font-bold text-white leading-snug"
              >
                {section.heading}
              </h2>
              <div className="space-y-4 text-slate-200 leading-relaxed text-base">
                {section.paragraphs.map((para, pIdx) => (
                  <p key={`${guide.dbSlug}-sec-${secIdx}-p-${pIdx}`}>{para}</p>
                ))}
              </div>

              <div className="pt-2 space-y-3">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
                  {copy.checklistHeading}
                </h3>
                <ul className="space-y-2.5">
                  {section.checklist.map((item, cIdx) => (
                    <li
                      key={`${guide.dbSlug}-sec-${secIdx}-c-${cIdx}`}
                      className="flex items-start gap-2.5 text-sm text-slate-200 leading-relaxed"
                    >
                      <CheckCircle2
                        className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ))}
        </div>

        {/* High-Conversion $79 Pre-CNY CMYK QR Lock + $499 / $1,499 Upgrade CTA Block */}
        <section
          aria-labelledby="guide-conversion-cta-heading"
          className="rounded-2xl border border-emerald-500/40 bg-gradient-to-br from-emerald-950/40 via-slate-900 to-indigo-950/40 p-6 sm:p-8 space-y-6"
        >
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              {copy.ctaEyebrow}
            </p>
            <h2 id="guide-conversion-cta-heading" className="text-2xl font-bold text-white">
              {copy.ctaHeading}
            </h2>
            <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
              {guide.cta.upgradeNote}
            </p>
            <p className="text-xs text-slate-300 font-mono pt-1">{copy.pricingSummary}</p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <Link
              href={guide.cta.lockHref}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition shadow-md"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>{guide.cta.lockLabel}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>

            <Link
              href={guide.cta.qrToolHref}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3 text-sm font-medium text-slate-100 hover:border-indigo-400 hover:text-white transition"
            >
              <QrCode className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <span>{guide.cta.qrToolLabel}</span>
            </Link>

            <Link
              href={guide.cta.bfsgToolHref}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3 text-sm font-medium text-slate-100 hover:border-indigo-400 hover:text-white transition"
            >
              <ShieldCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <span>{guide.cta.bfsgToolLabel}</span>
            </Link>
          </div>
        </section>

        {/* Statutory & Technical FAQs */}
        <section aria-labelledby="guide-faq-heading" className="space-y-4">
          <h2 id="guide-faq-heading" className="text-xl sm:text-2xl font-bold text-white">
            {copy.faqHeading}
          </h2>
          <div className="space-y-3">
            {guide.faqs.map((faq, idx) => (
              <details
                key={`${guide.dbSlug}-faq-${idx}`}
                open
                className="rounded-xl border border-slate-800 bg-slate-900/50 p-5"
              >
                <summary className="cursor-pointer font-semibold text-white text-base">
                  {faq.question}
                </summary>
                <p className="mt-3 text-sm sm:text-base text-slate-200 leading-relaxed">
                  {faq.answer}
                </p>
              </details>
            ))}
          </div>
        </section>

        {/* Cross-Cluster Internal Navigation */}
        <nav
          aria-labelledby="related-guides-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/30 p-6 space-y-4"
        >
          <h2 id="related-guides-heading" className="text-lg font-semibold text-white">
            {copy.otherGuidesHeading}
          </h2>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {siblingGuidesInSameLocale.map((sibling) => (
              <li key={sibling.dbSlug}>
                <Link
                  href={`/eu-battery/guides/${sibling.locale}/${sibling.slug}`}
                  className="block rounded-xl border border-slate-800 bg-slate-950/70 p-4 hover:border-indigo-500/60 transition space-y-1"
                >
                  <span className="text-[11px] font-mono uppercase text-indigo-300">
                    {sibling.cluster}
                  </span>
                  <p className="text-sm font-semibold text-white leading-snug">{sibling.title}</p>
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Mandatory ~35% WCAG Coverage Disclaimer & BYOC Liability Boundary */}
        <aside
          aria-label="Compliance Scope and Liability Boundary"
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-300 leading-relaxed"
        >
          {guide.liabilityAndWcagNotice}
        </aside>
      </main>

      <SiteFooter />
    </div>
  );
}
