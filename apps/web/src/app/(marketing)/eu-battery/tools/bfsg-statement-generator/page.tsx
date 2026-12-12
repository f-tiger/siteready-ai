import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertOctagon,
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  FileText,
  Lock,
  QrCode,
  ShieldCheck,
} from "lucide-react";
import {
  type SiteAuditReport,
  WCAG_AUTOMATED_DISCLAIMER,
  generateAccessibilityStatements,
} from "@siteready/core-audit";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import {
  buildSeoJsonLdGraph,
  serializeJsonLdSafe,
} from "@/lib/seo/jsonld-graph";
import {
  getMicroToolDefinition,
  validateZeroNegativeIcpInText,
} from "@/lib/seo/seed-clusters";
import {
  ToolToAuditBridgeCard,
  recordMicrotoolSelfCheckIntent,
} from "@/lib/seo/tool-to-audit-bridge";
import { appendVerifiableCitationToCopiedOutput } from "@/lib/seo/verifiable-citation-snippet";
import { getSiteOrigin, normalizeDomainSlug } from "@/lib/site-config";

export const dynamic = "force-dynamic";

type RouteSearchParams = Promise<Record<string, string | string[] | undefined>>;

export function generateMetadata(): Metadata {
  const origin = getSiteOrigin();
  const tool = getMicroToolDefinition("bfsg-statement-generator");
  const canonical = `${origin}${tool.path}`;

  return {
    title: `${tool.title} | SiteReady AI`,
    description: tool.citation_capsule_80w,
    alternates: {
      canonical,
    },
    openGraph: {
      title: tool.title,
      description: tool.citation_capsule_80w,
      url: canonical,
      type: "website",
    },
  };
}

function pickParam(
  params: Record<string, string | string[] | undefined>,
  key: string
): string {
  const val = params[key];
  if (Array.isArray(val)) return (val[0] ?? "").trim();
  return typeof val === "string" ? val.trim() : "";
}

function sanitizeInlineEntityText(raw: string): string {
  return raw.replace(/[<>"'`\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
}

function buildUnscannedTemplateReport(domain: string, dateIso: string): SiteAuditReport {
  const targetOrigin = `https://${domain}`;
  return {
    url: targetOrigin,
    origin: targetOrigin,
    auditedAt: dateIso,
    htmlByteLength: 0,
    llmsTxt: {
      specVersion: "2.1-nov-2026",
      title: domain,
      summary: "Statutory BFSG § 14 / EN 301 549 template baseline (live DOM scan pending).",
      baseUrl: targetOrigin,
      sections: [],
      linkCount: 0,
      content: "",
    },
    wcag: {
      standard: "WCAG 2.2 AA (Automated DOM Subset)",
      checksRun: [
        "html-lang",
        "img-alt",
        "heading-hierarchy",
        "form-labels",
        "landmark-roles",
        "link-text",
      ],
      passedChecks: 0,
      totalChecks: 6,
      ruleSummaries: [],
      issueCounts: {
        errors: 0,
        warnings: 1,
      },
      issues: [
        {
          ruleId: "form-labels",
          wcagCriterion: "WCAG 2.2 AA 2.4.11 / 2.5.8 / 1.4.3 / 4.1.2 Pre-Publication Audit",
          severity: "warning",
          message:
            "Baseline statutory statement draft compiled without fabricating live DOM scan scores; run a live WCAG 2.2 AA DOM check and manual keyboard/screen-reader review before publishing final conformance claims.",
        },
      ],
      disclaimer: WCAG_AUTOMATED_DISCLAIMER,
    },
  };
}

export default async function BfsgStatementGeneratorPage({
  searchParams,
}: {
  searchParams?: RouteSearchParams;
}) {
  const resolved = searchParams ? await searchParams : {};
  const origin = getSiteOrigin();
  const tool = getMicroToolDefinition("bfsg-statement-generator");
  const pageUrl = `${origin}${tool.path}`;

  const rawBrand = pickParam(resolved, "brand");
  const rawDomain = pickParam(resolved, "domain");
  const rawEmail = pickParam(resolved, "email");
  const rawCountry = (pickParam(resolved, "country") || "DE").toUpperCase().slice(0, 8);

  const hasUserQuery = Boolean(rawBrand || rawDomain || rawEmail);

  // Enforce GEMINI.md §4 Negative ICP Mandate across domain, brand, and email inputs
  const domainIcp = rawDomain ? checkGtmNegativeIcp(rawDomain) : { outOfScope: false, reason: null };
  const brandIcp = rawBrand ? checkGtmNegativeIcp(rawBrand) : { outOfScope: false, reason: null };
  const emailHost = rawEmail.includes("@") ? rawEmail.split("@").pop() ?? "" : "";
  const emailIcp = emailHost ? checkGtmNegativeIcp(emailHost) : { outOfScope: false, reason: null };
  const textIcp = validateZeroNegativeIcpInText(`${rawBrand} ${rawDomain} ${rawEmail}`);

  const isNegativeIcpBlocked =
    domainIcp.outOfScope || brandIcp.outOfScope || emailIcp.outOfScope || !textIcp.clean;
  const negativeIcpReason =
    domainIcp.reason ||
    brandIcp.reason ||
    emailIcp.reason ||
    (!textIcp.clean
      ? `Enterprise token (${textIcp.violations.join(", ")}) is excluded under SiteReady AI's dedicated SMB & Mid-Market Mandate.`
      : null);

  const fallbackDomain = "alpenrad-manufaktur.de";
  const normalizedDomain = rawDomain ? normalizeDomainSlug(rawDomain) : fallbackDomain;
  const domainError =
    rawDomain && !normalizedDomain && !isNegativeIcpBlocked
      ? "Please enter a valid public storefront hostname (e.g. alpenrad-manufaktur.de)."
      : null;

  const cleanBrand =
    sanitizeInlineEntityText(rawBrand) || "AlpenRad Manufaktur GmbH";
  const effectiveDomain = normalizedDomain ?? fallbackDomain;
  const cleanEmail =
    sanitizeInlineEntityText(rawEmail) || `barrierefreiheit@${effectiveDomain}`;
  const cleanCountry = sanitizeInlineEntityText(rawCountry) || "DE";

  const canRenderStatement = !isNegativeIcpBlocked && !domainError;

  if (rawDomain && canRenderStatement && normalizedDomain) {
    try {
      const env = await resolveDppEnv();
      await recordMicrotoolSelfCheckIntent(env.DB_EU, {
        domain: normalizedDomain,
        toolSlug: "bfsg-statement-generator",
      });
    } catch {
      // Non-blocking when DB_EU binding is unavailable in static test renders
    }
  }

  let generatedDeMarkdown = "";
  let generatedEnMarkdown = "";

  if (canRenderStatement) {
    const baseStatements = generateAccessibilityStatements(
      buildUnscannedTemplateReport(effectiveDomain, "2026-12-11T00:00:00.000Z")
    );

    const providerDescriptor = `${cleanBrand} (${cleanCountry})`;
    const rawDeMarkdown = baseStatements.de.markdown
      .replace(/`\[Unternehmensname \/ Diensteanbieter eintragen\]`/g, providerDescriptor)
      .replace(/`\[Unternehmensname und Anschrift eintragen\]`/g, providerDescriptor)
      .replace(new RegExp(`barrierefreiheit@${effectiveDomain.replace(/\./g, "\\\\.")}`, "g"), cleanEmail);

    const rawEnMarkdown = baseStatements.en.markdown
      .replace(/`\[Insert Legal Entity \/ Service Provider Name\]`/g, providerDescriptor)
      .replace(/`\[Insert Company Name & Postal Address\]`/g, providerDescriptor)
      .replace(new RegExp(`accessibility@${effectiveDomain.replace(/\./g, "\\\\.")}`, "g"), cleanEmail);

    generatedDeMarkdown = appendVerifiableCitationToCopiedOutput(rawDeMarkdown, {
      toolId: "bfsg-statement-generator",
      origin,
      subjectDomainOrBrand: effectiveDomain,
      locale: "de",
      verifiedDateIso: tool.updatedAt.slice(0, 10),
      format: "markdown",
    });

    generatedEnMarkdown = appendVerifiableCitationToCopiedOutput(rawEnMarkdown, {
      toolId: "bfsg-statement-generator",
      origin,
      subjectDomainOrBrand: effectiveDomain,
      locale: "en",
      verifiedDateIso: tool.updatedAt.slice(0, 10),
      format: "markdown",
    });
  }

  const jsonLdGraph = buildSeoJsonLdGraph({
    origin,
    pageUrl,
    headline: tool.title,
    description: tool.citation_capsule_80w,
    locale: "en",
    dateModified: tool.updatedAt.slice(0, 10),
    aboutTopics: tool.aboutTopics,
    faqs: tool.faqs,
  });

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLdSafe(jsonLdGraph) }}
      />
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-10 space-y-12">
        {/* Breadcrumb */}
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
          <span className="text-indigo-300 font-medium">BFSG § 14 Statement Generator</span>
        </nav>

        {/* Hero */}
        <header className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-indigo-400/35 bg-indigo-950/45 px-3.5 py-1 text-xs font-semibold text-indigo-200">
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
            <span>
              Free Zero-Login SSR Micro-Tool · German BFSG § 14 / Anlage 3, EN 301 549 v4.1.1 &amp; WCAG 2.2 AA
            </span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
            {tool.title}
          </h1>
          <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-4xl">
            {tool.subtitle}
          </p>
        </header>

        {/* Top 80-Word Statutory Citation Capsule */}
        <section
          data-citation-capsule="true"
          aria-labelledby="bfsg-citation-capsule-heading"
          className="rounded-2xl border border-indigo-500/40 bg-indigo-950/30 p-6 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
            <BookOpenCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            <span>Statutory Citation Capsule · Barrierefreiheitsstärkungsgesetz (BFSG)</span>
          </div>
          <h2 id="bfsg-citation-capsule-heading" className="text-lg font-semibold text-white">
            German B2C Storefront § 14 BFSG &amp; WCAG 2.2 AA Disclosure Mandate
          </h2>
          <p className="text-sm sm:text-base text-slate-100 leading-relaxed">
            {tool.citation_capsule_80w}
          </p>
        </section>

        {/* Pure SSR GET Generator Form */}
        <section
          aria-labelledby="bfsg-generator-form-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="bfsg-generator-form-heading" className="text-xl font-bold text-white">
              Compile Bilingual (DE / EN) Barrierefreiheitserklärung Preview
            </h2>
            <Link
              href="/eu-battery/tools/bfsg-statement-generator?brand=AlpenRad+Manufaktur+GmbH&domain=alpenrad-manufaktur.de&email=barrierefreiheit%40alpenrad-manufaktur.de&country=DE"
              className="rounded-md border border-slate-700 bg-slate-950 px-3 py-1 text-xs text-slate-200 hover:border-indigo-400 transition"
            >
              Load Sample German SMB Storefront
            </Link>
          </div>

          <form
            method="GET"
            action="/eu-battery/tools/bfsg-statement-generator"
            className="grid grid-cols-1 md:grid-cols-2 gap-4"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="bfsg-brand-input"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                Legal Entity / Brand Name
              </label>
              <input
                id="bfsg-brand-input"
                name="brand"
                type="text"
                defaultValue={isNegativeIcpBlocked ? rawBrand : cleanBrand}
                placeholder="e.g. AlpenRad Manufaktur GmbH"
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bfsg-domain-input"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                SMB Storefront Domain
              </label>
              <input
                id="bfsg-domain-input"
                name="domain"
                type="text"
                defaultValue={rawDomain || fallbackDomain}
                placeholder="e.g. alpenrad-manufaktur.de"
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white font-mono focus:border-indigo-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bfsg-email-input"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                Accessibility Feedback Email
              </label>
              <input
                id="bfsg-email-input"
                name="email"
                type="email"
                defaultValue={isNegativeIcpBlocked ? rawEmail : cleanEmail}
                placeholder="barrierefreiheit@yourbrand.de"
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white font-mono focus:border-indigo-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bfsg-country-select"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                Target EU Market Jurisdiction
              </label>
              <select
                id="bfsg-country-select"
                name="country"
                defaultValue={cleanCountry}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
              >
                <option value="DE">Germany (DE — BFSG § 14 &amp; MLBF Magdeburg)</option>
                <option value="AT">Austria (AT — BaFG &amp; EAA Directive 2019/882)</option>
                <option value="NL">Netherlands (NL — EAA Directive 2019/882)</option>
                <option value="EU">Cross-Border CN/HK/US Exporter Selling Into DE/EU</option>
              </select>
            </div>

            <div className="md:col-span-2 pt-1">
              <button
                type="submit"
                className="w-full rounded-xl bg-indigo-500 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-400 transition cursor-pointer"
              >
                Generate Bilingual German (§ 14 BFSG) &amp; English (EAA) Statement
              </button>
            </div>
          </form>

          {/* Negative ICP Enterprise Exclusion Block */}
          {isNegativeIcpBlocked && (
            <div
              role="alert"
              data-negative-icp-blocked="true"
              className="rounded-2xl border border-rose-500/60 bg-rose-950/35 p-6 space-y-2.5"
            >
              <div className="flex items-center gap-2 text-rose-200 font-bold text-base">
                <AlertOctagon className="h-5 w-5 text-rose-400 shrink-0" aria-hidden="true" />
                <span>Out of Scope — Tier-1 Listed / Enterprise Exclusion Policy</span>
              </div>
              <p className="text-sm text-rose-100 leading-relaxed">
                {negativeIcpReason} SiteReady AI builds compliance compilers exclusively for agile{" "}
                <strong>SMB &amp; Mid-Market EU-exporting D2C brands and OEMs</strong> (Shopify,
                WooCommerce, Shoplazza, and independent `.de`/`.eu` storefronts). No statement was
                generated for this enterprise target.
              </p>
            </div>
          )}

          {/* Malformed Domain Error */}
          {domainError && (
            <div
              role="alert"
              className="rounded-xl border border-amber-500/50 bg-amber-950/30 p-4 text-sm text-amber-100"
            >
              {domainError}
            </div>
          )}

          {/* Live Bilingual German + English Statement Preview */}
          {canRenderStatement && (
            <div
              data-bfsg-statement-preview="true"
              className="space-y-6 pt-2"
            >
              <div className="rounded-xl border border-amber-400/35 bg-amber-950/25 p-4 text-xs sm:text-sm text-amber-100 leading-relaxed space-y-1">
                <p className="font-semibold">
                  Important Methodology &amp; ~35% Coverage Disclaimer (Non-Legal-Advice Notice):
                </p>
                <p>{WCAG_AUTOMATED_DISCLAIMER}</p>
                <p className="text-xs text-amber-200/90">
                  {hasUserQuery
                    ? `Compiled for ${cleanBrand} (${effectiveDomain}) — Run a live DOM scan at /wcag-checker and complete manual keyboard/screen-reader verification before publishing.`
                    : `Showing live sample preview for ${cleanBrand} (${effectiveDomain}) — Enter your own SMB brand and domain above to customize.`}
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* German Barrierefreiheitserklärung */}
                <article
                  lang="de"
                  aria-labelledby="de-statement-heading"
                  className="rounded-2xl border border-slate-700 bg-slate-950/90 p-5 space-y-3 flex flex-col"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <h3
                      id="de-statement-heading"
                      className="text-sm font-bold text-emerald-300 flex items-center gap-2"
                    >
                      <FileText className="h-4 w-4" aria-hidden="true" />
                      <span>Deutsch — Barrierefreiheitserklärung (§ 14 BFSG / Anlage 3)</span>
                    </h3>
                    <span className="text-[11px] font-mono text-slate-400">
                      /pages/barrierefreiheit
                    </span>
                  </div>
                  <pre className="text-xs text-slate-200 font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto max-h-[460px] overflow-y-auto">
                    {generatedDeMarkdown}
                  </pre>
                </article>

                {/* English EAA Statement */}
                <article
                  lang="en"
                  aria-labelledby="en-statement-heading"
                  className="rounded-2xl border border-slate-700 bg-slate-950/90 p-5 space-y-3 flex flex-col"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <h3
                      id="en-statement-heading"
                      className="text-sm font-bold text-indigo-300 flex items-center gap-2"
                    >
                      <FileText className="h-4 w-4" aria-hidden="true" />
                      <span>English — EAA Directive (EU) 2019/882 &amp; EN 301 549 Statement</span>
                    </h3>
                    <span className="text-[11px] font-mono text-slate-400">
                      /pages/accessibility
                    </span>
                  </div>
                  <pre className="text-xs text-slate-200 font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto max-h-[460px] overflow-y-auto">
                    {generatedEnMarkdown}
                  </pre>
                </article>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/wcag-checker"
                  className="inline-flex items-center gap-2 rounded-xl border border-indigo-400/50 bg-indigo-500/15 px-4 py-2.5 text-xs sm:text-sm font-semibold text-indigo-200 hover:bg-indigo-500/25 transition"
                >
                  <CheckCircle2 className="h-4 w-4 text-indigo-300" aria-hidden="true" />
                  <span>Run Live WCAG 2.2 AA DOM Audit on {effectiveDomain}</span>
                </Link>
                <Link
                  href="/eu-battery/guides/de/shopify-woocommerce-bfsg-warning-letter-defense"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-200 hover:border-slate-500 transition"
                >
                  <span>Read German BFSG Abmahnung Defense Playbook (DE)</span>
                </Link>
              </div>
            </div>
          )}
        </section>

        {/* Conversion Funnel: $79 Pre-CNY Lock & $499 / $1,499 Plans */}
        <section
          aria-labelledby="bfsg-upgrade-funnel-heading"
          className="rounded-2xl border border-emerald-500/40 bg-gradient-to-br from-emerald-950/40 via-slate-900 to-indigo-950/40 p-6 sm:p-8 space-y-5"
        >
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              Complete German Storefront + Physical 2027 Battery Readiness
            </p>
            <h2 id="bfsg-upgrade-funnel-heading" className="text-2xl font-bold text-white">
              Shipping E-Bikes, Balcony Storage or Power Stations to Germany?
            </h2>
            <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
              Pair native WCAG 2.2 AA storefront fixes with your statutory 2027-02-18 EU Battery
              Passport. Reserve your BYOC GS1 Digital Link &amp; `0 0 0 1 setcmykcolor` CMYK K100
              carton vectors for <strong>$79</strong> (`LOCK_79`), credited 100% toward{" "}
              <strong>$499/yr Single ($420/yr net)</strong> or{" "}
              <strong>$1,499/yr Pro ($1,420/yr net + EcoBack DE calculator syndication)</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/eu-battery?lock_mode=pre_cny"
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition shadow-md"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>Lock $79 Pre-CNY CMYK K100 Carton QR</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>

            <Link
              href="/eu-battery"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3 text-sm font-medium text-slate-100 hover:border-indigo-400 hover:text-white transition"
            >
              <span>Compare $499 Single &amp; $1,499 Pro Annual Plans</span>
            </Link>

            <Link
              href="/eu-battery/tools/gs1-battery-qr-checker"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3 text-sm font-medium text-slate-100 hover:border-indigo-400 hover:text-white transition"
            >
              <QrCode className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <span>Free GS1 Battery QR &amp; CMYK Checker</span>
            </Link>
          </div>
        </section>

        <ToolToAuditBridgeCard
          domain={rawDomain || effectiveDomain}
          toolSource="bfsg-statement-generator"
          locale="de"
          siteOrigin={origin}
        />

        {/* Semantic Conformance Mapping Table */}
        <section aria-labelledby="bfsg-mapping-table-heading" className="space-y-4">
          <h2 id="bfsg-mapping-table-heading" className="text-xl sm:text-2xl font-bold text-white">
            {tool.structured_table.caption}
          </h2>
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
            <table
              aria-label={tool.structured_table.ariaLabel}
              className="w-full border-collapse text-left text-sm"
            >
              <caption className="sr-only">{tool.structured_table.caption}</caption>
              <thead className="border-b border-slate-800 bg-slate-900/95 text-xs uppercase tracking-wider text-slate-200">
                <tr>
                  {tool.structured_table.columns.map((col) => (
                    <th key={col} scope="col" className="px-4 py-3.5 font-semibold">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-slate-200">
                {tool.structured_table.rows.map((row, idx) => (
                  <tr key={`bfsg-row-${idx}`} className="hover:bg-slate-900/80">
                    {row.map((cell, cIdx) => (
                      <td
                        key={`bfsg-cell-${idx}-${cIdx}`}
                        className={`px-4 py-3.5 align-top leading-relaxed ${
                          cIdx === 0 ? "font-semibold text-white whitespace-nowrap" : ""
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

        {/* FAQs */}
        <section aria-labelledby="bfsg-tool-faq-heading" className="space-y-4">
          <h2 id="bfsg-tool-faq-heading" className="text-xl sm:text-2xl font-bold text-white">
            German BFSG § 14 &amp; WCAG 2.2 AA FAQs
          </h2>
          <div className="space-y-3">
            {tool.faqs.map((faq, idx) => (
              <details
                key={`bfsg-faq-${idx}`}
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

        {/* Mandatory Liability & Coverage Disclaimer */}
        <aside
          aria-label="Compliance Scope and Liability Boundary"
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-300 leading-relaxed"
        >
          {tool.liabilityAndWcagNotice}
        </aside>
      </main>

      <SiteFooter />
    </div>
  );
}
