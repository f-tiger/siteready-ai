import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CheckCircle2, FileCode2, QrCode, ShieldCheck } from "lucide-react";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { getSiteOrigin } from "@/lib/site-config";

export const metadata: Metadata = {
  title:
    "EU Battery Passport QR Code Generator (GS1 Digital Link) — Regulation (EU) 2023/1542",
  description:
    "Compile ISO/IEC 18004 GS1 Digital Link QR vectors (CMYK K100 EPS/PDF), cookie-free /01/GTIN Digital Product Passport pages, BYOC CNAME routing, and standalone Worker Escape Hatch ZIPs for e-bikes, >2kWh balcony storage & portable power.",
  alternates: {
    canonical: `${getSiteOrigin()}/eu-battery-passport-qr-generator`,
  },
  openGraph: {
    title: "EU Battery Passport GS1 Digital Link QR Generator — SiteReady AI",
    description:
      "Pre-CNY carton print-lock ($79) and annual EU Battery Digital Product Passport compiler ($499 Single / $1,499 Multi-Model) for Regulation (EU) 2023/1542.",
    url: `${getSiteOrigin()}/eu-battery-passport-qr-generator`,
    type: "website",
  },
};

const BATTERY_DPP_CAPABILITIES = [
  {
    title: "1. GS1 Digital Link URI & Pure CMYK K100 Vector Print Pack",
    detail:
      "Generates ISO/IEC 18004 QR matrices (/01/{GTIN}/10/{Batch} and /01/{GTIN}/21/{Serial}) in pure ASCII PostScript EPS (0 0 0 1 setcmykcolor) and PDF vector print packs ready for pre-CNY packaging artwork.",
  },
  {
    title: "2. Cookie-Free, Zero-Tracker Statutory /01/* Compliance Layout",
    detail:
      "Statutory customer-scanned battery passport routes render under an isolated layout with zero Set-Cookie headers, zero analytics trackers, zero external Google Fonts, and 4-language EU support (EN, DE, FR, NL).",
  },
  {
    title: "3. Honest Null-Safe Lab Metrics (Zero Fabricated Carbon Data)",
    detail:
      "Strictly enforces Regulation (EU) 2023/1542 truthfulness: unverified carbon footprint or recycled cobalt/lithium shares remain null with explicit missing_reason disclosures until certified lab reports are uploaded.",
  },
  {
    title: "4. Customer BYOC CNAME + Self-Custody Worker .zip Escape Hatch",
    detail:
      "Route QR scans through your own subdomain (e.g. id.yourbrand.de) and export a standalone Cloudflare Worker .zip Escape Hatch at any time. SiteReady AI operates strictly as a technical compliance compiler and edge mirror, not as the statutory 10-year EU Economic Operator.",
  },
] as const;

export default function EuBatteryPassportQrGeneratorPage() {
  const siteOrigin = getSiteOrigin();
  const pageUrl = `${siteOrigin}/eu-battery-passport-qr-generator`;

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
            name: "EU Battery Passport Workspace",
            item: `${siteOrigin}/eu-battery`,
          },
          {
            "@type": "ListItem",
            position: 3,
            name: "EU Battery Passport QR Code Generator",
            item: pageUrl,
          },
        ],
      },
      {
        "@type": "SoftwareApplication",
        name: "SiteReady AI — EU Battery Passport GS1 Digital Link QR Generator",
        applicationCategory: "BusinessApplication",
        operatingSystem: "All",
        url: pageUrl,
        description:
          "Technical compliance compiler for Regulation (EU) 2023/1542 Battery Digital Product Passports: GS1 Digital Link QR CMYK K100 print vectors, cookie-free /01/GTIN views, VIES repairer access, and BYOC Worker Escape Hatch export.",
        offers: [
          {
            "@type": "Offer",
            name: "Pre-CNY Carton Print-Lock",
            price: "79.00",
            priceCurrency: "USD",
            url: `${siteOrigin}/eu-battery`,
          },
          {
            "@type": "Offer",
            name: "Single Flagship Battery DPP Annual Compiler",
            price: "499.00",
            priceCurrency: "USD",
            url: `${siteOrigin}/eu-battery`,
          },
          {
            "@type": "Offer",
            name: "Multi-Model Pro Lineup (Up to 12 Models)",
            price: "1499.00",
            priceCurrency: "USD",
            url: `${siteOrigin}/eu-battery`,
          },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "When does the EU Battery Passport QR code become mandatory under Regulation (EU) 2023/1542?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Under Regulation (EU) 2023/1542 Art. 13(6) and Art. 77, QR code marking and Digital Product Passport readiness apply from 18 February 2027 for Light Means of Transport (LMT e-bike/e-scooter) batteries and industrial/home energy storage batteries over 2 kWh.",
            },
          },
          {
            "@type": "Question",
            name: "Can I lock the GS1 Digital Link QR artwork before my final lab carbon report is finished?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Yes. Using BYOC subdomain routing (e.g. id.yourbrand.de) or Pre-CNY Print-Lock ($79, 100% credited toward annual $499/$1,499 plans), your carton and battery label QR vector remains static while technical dossier fields are updated dynamically on Western Europe Cloudflare D1/R2 bindings.",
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
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
            Regulation (EU) 2023/1542 · Feb 18, 2027 Enforcement Readiness
          </p>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
            EU Battery Passport QR Code &amp; GS1 Digital Link Compiler
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Built for agile D2C e-bike, &gt;2kWh balcony/home storage, and portable power brands
            exporting to Germany and the EU: compile CMYK K100 print-ready GS1 QR vectors,
            cookie-free <code>/01/GTIN</code> passport pages, and self-custody Escape Hatch bundles.
          </p>
          <form
            method="GET"
            action="/eu-battery/tools/gs1-battery-qr-checker"
            className="max-w-3xl mx-auto rounded-2xl border border-emerald-500/35 bg-slate-900/75 p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-12 gap-3 text-left"
          >
            <input type="hidden" name="mode" value="ITEM_DPP" />
            <input type="hidden" name="id" value="SN-2027-001" />
            <input type="hidden" name="size_mm" value="16" />
            <input type="hidden" name="ink_mode" value="CMYK_K100" />
            <div className="sm:col-span-5">
              <label htmlFor="qr-gen-gtin" className="block text-[11px] font-semibold uppercase tracking-wider text-slate-300 mb-1">
                Battery GTIN (8 / 12 / 13 / 14)
              </label>
              <input
                id="qr-gen-gtin"
                name="gtin"
                type="text"
                inputMode="numeric"
                defaultValue="06291041500213"
                placeholder="e.g. 06291041500213"
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono focus:border-emerald-400 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-4">
              <label htmlFor="qr-gen-domain" className="block text-[11px] font-semibold uppercase tracking-wider text-slate-300 mb-1">
                Brand Domain (Optional)
              </label>
              <input
                id="qr-gen-domain"
                name="domain"
                type="text"
                placeholder="e.g. your-brand.de"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-3 flex items-end">
              <button
                type="submit"
                className="w-full rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition cursor-pointer"
              >
                Preview GS1 QR →
              </button>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
            <Link
              href="/eu-battery/tools/gs1-battery-qr-checker"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 transition"
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              Run Free GS1 Battery QR Pre-Check
            </Link>
            <Link
              href="/eu-battery"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white font-medium text-sm hover:border-indigo-400 transition"
            >
              Open EU Battery DPP Pricing &amp; Lock ($79 / $499)
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section className="space-y-6" aria-labelledby="dpp-features-heading">
          <h2 id="dpp-features-heading" className="text-2xl font-bold text-white">
            Production-Grade EU Battery DPP Architecture for SMB Exporters
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {BATTERY_DPP_CAPABILITIES.map((item) => (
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
        </section>

        <section
          className="rounded-2xl bg-slate-900/50 border border-slate-800 p-6 sm:p-8 space-y-4"
          aria-labelledby="dpp-guides-heading"
        >
          <h2 id="dpp-guides-heading" className="text-xl font-bold text-white">
            Related German &amp; EU Compliance Checkers
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <Link
              href="/de/lieferanten-batteriepass-check"
              className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-emerald-500/40 transition space-y-1"
            >
              <ShieldCheck className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              <div className="font-semibold text-white">Lieferanten Batteriepass Check (DE)</div>
              <p className="text-xs text-slate-400">
                Art. 41 EU Importer &amp; Dealer supplier DPP readiness verification.
              </p>
            </Link>
            <Link
              href="/bfsg-accessibility-checker"
              className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-indigo-500/40 transition space-y-1"
            >
              <FileCode2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              <div className="font-semibold text-white">German BFSG Storefront Checker</div>
              <p className="text-xs text-slate-400">
                Audit Shopify &amp; WooCommerce D2C storefronts for § 14 BFSG / WCAG 2.2 AA.
              </p>
            </Link>
            <Link
              href="/eu-battery/guides/de/lmt-ebike-battery-passport-2027"
              className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/40 transition space-y-1"
            >
              <QrCode className="h-5 w-5 text-sky-400" aria-hidden="true" />
              <div className="font-semibold text-white">LMT E-Bike Batteriepass 2027 Guide</div>
              <p className="text-xs text-slate-400">
                Annex XIII field matrix for LMT &amp; &gt;2kWh home energy storage SKUs.
              </p>
            </Link>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Technical boundary notice: SiteReady AI provides technical compilation, CMYK vector
            generation, BYOC CNAME routing, and standalone Cloudflare Worker Escape Hatch exports.
            The brand manufacturer or EU importer remains the statutory Economic Operator under
            Regulation (EU) 2023/1542. Not legal advice.
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
