import type { Metadata } from "next";
import Link from "next/link";
import {
  Award,
  BatteryCharging,
  CalendarClock,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Printer,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { DPP_SKU_CATALOG } from "@/lib/billing/dpp-creem-handler";
import { getSiteOrigin } from "@/lib/site-config";
import { EuBatteryCheckoutForm } from "./EuBatteryCheckoutForm";

export const metadata: Metadata = {
  title:
    "EU Battery Digital Product Passport (2027-02-18) — $79 Pre-Shipment CMYK K100 QR Lock",
  description:
    "Built for agile SMB & Mid-Market EU-exporting E-bike, >2kWh balcony storage, and portable power brands. Lock your GS1 Digital Link & 0 0 0 1 setcmykcolor carton QR for $79 before ocean freight, then credit 100% toward $420/yr Single or $1,420/yr Pro.",
  alternates: { canonical: "/eu-battery" },
};

const EU_DPP_FAQ = [
  {
    q: "Why do SMB E-bike and balcony storage exporters need a QR lock before 2027-02-18?",
    a: "Under Regulation (EU) 2023/1542 (Art. 77 & Annex VI/XIII), ALL LMT / E-bike batteries have ZERO 2 kWh exemption (100% mandatory Digital Battery Passport by 2027-02-18 regardless of Wh/kWh capacity), alongside industrial and balcony storage systems >2kWh. Because carton die-lines, laser etching, and Shenzhen-to-Rotterdam/Hamburg ocean freight lock months ahead, SiteReady lets you lock your permanent CMYK K100 QR today while automatically filtering out deferred Carbon Footprint & Recycled Content fields per the Nov 2026 EU v4 Battery Passport Guideline so you only complete mandatory Tier-1 datasheet fields.",
  },
  {
    q: "How does the $79 Pre-Shipment CMYK K100 QR Lock credit work?",
    a: "Pay $79 once (LOCK_79) to reserve your canonical GS1 Digital Link (/01/{gtin14}/21/{serial} or /10/{batch} — or Pre-GTIN /p/{brand}/{sku}), bind your BYOC CNAME (id.yourbrand.de), and download pure-black 0 0 0 1 setcmykcolor EPS & PDF print-house vectors immediately. During ocean transit, complete only the mandatory Tier-1 Annex XIII datasheet fields (deferred carbon & recycled-content metrics are auto-filtered per the Nov 2026 EU v4 guideline) and credit 100% of your $79 Lock to pay only $420/yr (instead of $499/yr) for Single or $1,420/yr (instead of $1,499/yr) for Pro.",
  },
  {
    q: "What happens if we want to self-host our 10-year GS1 links later?",
    a: "Zero lock-in by design. Point your own subdomain (e.g. id.yourbrand.de) via BYOC CNAME from day one, and export a standalone, zero-dependency Cloudflare Worker + JSON snapshot .zip Escape Hatch anytime so your printed QR codes always stay under your domain control.",
  },
  {
    q: "Is SiteReady AI our statutory EU Economic Operator under Art. 77?",
    a: "No. SiteReady AI operates strictly as a technical compliance compiler and Western Europe (weur D1 / eu R2) edge mirror. The manufacturer, importer, or authorized EU representative placing the battery on the market remains the statutory Economic Operator responsible for Annex XIII data accuracy and 10-year retention.",
  },
  {
    q: "What is the EcoBack DE channel perk included in Pro ($1,499/yr or $1,420/yr upgrade)?",
    a: "Published, operator-confirmed Pro models are syndicated via our verified public feed into getecoback.com's German solar & Balkonkraftwerk-Speicher payback calculators with an 'EU-DPP Datenblatt Verifiziert' badge, plus eligibility for German YouTube Shorts (Anzeige) product spotlights.",
  },
] as const;

export default function EuBatteryLandingPage() {
  const origin = getSiteOrigin();
  const skus = Object.values(DPP_SKU_CATALOG);

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "SiteReady AI — EU Battery Digital Product Passport Compiler",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Cloudflare Workers (EU weur / eu Jurisdiction)",
        description:
          "GS1 Digital Link Battery Passport compiler (Regulation (EU) 2023/1542 Annex VI & XIII, Nov 2026 EU v4 Guideline Tier-1 scope), CMYK K100 vector QR generator, VIES repairer gate, and BYOC self-custody Escape Hatch for SMB EU battery exporters.",
        offers: skus.map((item) => ({
          "@type": "Offer",
          sku: item.sku,
          name: item.label,
          price: item.priceUsd.toFixed(2),
          priceCurrency: "USD",
          url: `${origin}/eu-battery`,
          availability: "https://schema.org/InStock",
        })),
      },
      {
        "@type": "FAQPage",
        mainEntity: EU_DPP_FAQ.map((item) => ({
          "@type": "Question",
          name: item.q,
          acceptedAnswer: { "@type": "Answer", text: item.a },
        })),
      },
    ],
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-12 space-y-16">
        {/* Hero: 2027-02-18 Cutoff & $79 Pre-Shipment Lock */}
        <section aria-labelledby="eu-dpp-hero-heading" className="space-y-6">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-amber-400/40 bg-amber-950/50 px-3.5 py-1.5 text-xs font-semibold text-amber-200">
            <CalendarClock className="h-4 w-4 text-amber-300" aria-hidden="true" />
            <span>
              Statutory Cutoff: <strong>2027-02-18</strong> · LMT E-Bikes Have{" "}
              <strong>ZERO 2 kWh Exemption (100% Mandatory)</strong> · Nov 2026 EU v4 Tier-1 Scope
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 space-y-5">
              <h1
                id="eu-dpp-hero-heading"
                className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-tight"
              >
                Print Your EU Battery Passport QR Before Lab PDFs Finish.
              </h1>
              <p className="text-base sm:text-lg text-slate-200 leading-relaxed">
                Purpose-built for agile <strong>SMB &amp; Mid-Market D2C brands and OEMs</strong>{" "}
                shipping <strong>LMT E-bikes (zero 2 kWh exemption — 100% mandatory)</strong>,{" "}
                <strong>&gt;2kWh Balkonkraftwerk / home storage</strong>, and{" "}
                <strong>portable power stations (Art. 13(6) QR)</strong> into Germany &amp; the EU on
                Shopify, WooCommerce, or Shoplazza.
              </p>

              <ul className="space-y-3 text-sm text-slate-200">
                <li className="flex items-start gap-2.5">
                  <Printer className="h-5 w-5 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong>$79 Pre-Shipment CMYK K100 QR Lock:</strong> Reserve your GS1 GTIN-14
                    (or Pre-GTIN <code>/p/brand/sku</code>) route and hand your print house pure-black{" "}
                    <code className="text-indigo-200">0 0 0 1 setcmykcolor</code> EPS &amp; PDF
                    vectors before ocean freight departs — zero 4-color rich-black blur on cardboard
                    or laser plates.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Sparkles className="h-5 w-5 text-indigo-300 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong>Nov 2026 EU v4 Guideline Auto-Filter + 100% $79 Credit:</strong>{" "}
                    SiteReady automatically filters out deferred Carbon Footprint &amp; Recycled
                    Content fields whose EU implementing acts are still pending — you only complete
                    mandatory Tier-1 datasheet fields and pay the net difference:{" "}
                    <strong className="text-emerald-300">$420/yr</strong> (Single) or{" "}
                    <strong className="text-emerald-300">$1,420/yr</strong> (Pro).
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Globe className="h-5 w-5 text-sky-300 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong>BYOC Custom CNAME + Offline Worker .zip Escape Hatch:</strong> Encode{" "}
                    <code className="text-indigo-200">id.yourbrand.de</code> on physical batteries
                    and export a standalone Cloudflare Worker bundle anytime for sovereign
                    self-custody.
                  </span>
                </li>
              </ul>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href="#dpp-checkout"
                  className="min-h-11 inline-flex items-center justify-center rounded-xl bg-indigo-500 hover:bg-indigo-400 text-slate-950 font-bold text-sm px-5 py-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
                >
                  Lock Your GTIN &amp; CMYK QR — $79
                </a>
                <a
                  href="#upgrade-ladder"
                  className="min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-700 hover:border-slate-500 text-slate-100 font-semibold text-sm px-5 py-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  Compare 5-SKU Upgrade Ladder
                </a>
              </div>
            </div>

            {/* Pre-Shipment to Post-Lab Timeline Card */}
            <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-5">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-4">
                <div className="flex items-center gap-2">
                  <BatteryCharging className="h-5 w-5 text-emerald-300" aria-hidden="true" />
                  <h2 className="text-base font-bold text-white">
                    Two-Stage Freight Workflow
                  </h2>
                </div>
                <span className="text-xs font-mono px-2.5 py-1 rounded-md bg-slate-950 border border-slate-800 text-slate-200">
                  GS1 /01/GTIN/21/SN
                </span>
              </div>

              <ol className="space-y-4 text-sm">
                <li className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-200">Stage 1 · Pre-Shipment ($79)</span>
                    <span className="text-xs font-mono text-slate-300">T-120 Days</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Bind <code>id.yourbrand.de</code>, validate GS1 Mod-10 check digits, and print
                    ISO/IEC 18004 CMYK K100 QR artwork while status renders clean{" "}
                    <code>LOCKED_PRE_SHIPMENT</code> placeholders (zero fabricated numbers).
                  </p>
                </li>
                <li className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-200">
                      Stage 2 · Tier-1 Sign-Off ($420 or $1,420/yr)
                    </span>
                    <span className="text-xs font-mono text-emerald-200">100% $79 Credited</span>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    Upload TÜV / CE / UN38.3 PDFs in the Trilingual (ZH/EN/DE) Workspace — deferred
                    Carbon Footprint &amp; Recycled Content fields are auto-filtered per the{" "}
                    <strong>Nov 2026 EU v4 Guideline</strong> so you confirm only mandatory Tier-1
                    Annex XIII fields and flip the printed QR live before EU customs entry.
                  </p>
                </li>
              </ol>
            </div>
          </div>
        </section>

        {/* 5-SKU Deterministic Upgrade Ladder */}
        <section id="upgrade-ladder" aria-labelledby="ladder-heading" className="space-y-6">
          <div className="text-center max-w-3xl mx-auto space-y-2">
            <h2 id="ladder-heading" className="text-2xl sm:text-3xl font-bold text-white">
              Transparent 5-SKU Creem Pricing &amp; 100% Credit Upgrade Ladder
            </h2>
            <p className="text-sm sm:text-base text-slate-300">
              No enterprise sales calls. Start at $79 today and never double-pay when upgrading to
              annual EU edge hosting.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Column 1: $79 Lock */}
            <article className="rounded-2xl border border-amber-400/40 bg-slate-900/70 p-6 flex flex-col justify-between space-y-6">
              <div className="space-y-3">
                <span className="inline-block text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200">
                  Step 1 · Before Carton Print
                </span>
                <h3 className="text-xl font-bold text-white">Pre-Shipment QR Lock</h3>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-white">$79</span>
                  <span className="text-xs text-slate-300">one-time · 100% creditable</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  SKU: <code className="text-slate-200">LOCK_79</code> — Lock your GS1 Digital Link
                  URI and print plates immediately.
                </p>
                <ul className="space-y-2 text-xs text-slate-200 pt-2">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>BYOC custom CNAME binding (<code>id.yourbrand.de</code>)</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>GS1 GTIN-14 Mod-10 route reservation in EU D1 (<code>weur</code>)</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      CMYK K100 (<code>0 0 0 1 setcmykcolor</code>) EPS + PDF + SVG print pack
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Cookie-free pre-shipment status page for customs inspection</span>
                  </li>
                </ul>
              </div>
              <a
                href="#dpp-checkout"
                className="min-h-11 inline-flex items-center justify-center rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs px-4 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
              >
                Reserve GTIN &amp; Print Pack — $79
              </a>
            </article>

            {/* Column 2: Single ($499 / $420 Net Upgrade) */}
            <article className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 flex flex-col justify-between space-y-6">
              <div className="space-y-3">
                <span className="inline-block text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-800 text-slate-200">
                  1 Flagship Battery Line
                </span>
                <h3 className="text-xl font-bold text-white">Single Battery Passport</h3>
                <div className="space-y-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold text-emerald-300">$420</span>
                    <span className="text-xs text-slate-200">/ yr with $79 Lock Key</span>
                  </div>
                  <p className="text-xs text-slate-300">
                    or <strong>$499 / yr</strong> direct (<code className="text-slate-200">SINGLE_499</code>{" "}
                    / <code className="text-slate-200">SINGLE_UPGRADE_420</code>)
                  </p>
                </div>
                <ul className="space-y-2 text-xs text-slate-200 pt-2">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>1 published battery model (unlimited serials / batch lots)</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Annex XIII 3-Tier RBAC + EU VIES VAT Repairer Gate</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Gemini Trilingual (ZH/EN/DE) PDF extraction workspace</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Standalone Cloudflare Worker <code>.zip</code> Self-Custody Escape Hatch</span>
                  </li>
                </ul>
              </div>
              <a
                href="#dpp-checkout"
                className="min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-700 hover:border-slate-500 text-white font-semibold text-xs px-4 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                Activate Single ($420 Upgrade / $499)
              </a>
            </article>

            {/* Column 3: Pro ($1,499 / $1,420 Net Upgrade + EcoBack DE) */}
            <article className="rounded-2xl border border-indigo-400 bg-indigo-950/30 p-6 flex flex-col justify-between space-y-6 ring-1 ring-indigo-400/50">
              <div className="space-y-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-indigo-500/25 border border-indigo-400/50 text-indigo-100">
                  <Award className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                  <span>Up to 25 SKUs + EcoBack DE Perk</span>
                </span>
                <h3 className="text-xl font-bold text-white">Multi-SKU Pro + EcoBack DE</h3>
                <div className="space-y-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold text-emerald-300">$1,420</span>
                    <span className="text-xs text-slate-200">/ yr with $79 Lock Key</span>
                  </div>
                  <p className="text-xs text-slate-300">
                    or <strong>$1,499 / yr</strong> direct (<code className="text-slate-200">PRO_1499</code>{" "}
                    / <code className="text-slate-200">PRO_UPGRADE_1420</code>)
                  </p>
                </div>
                <ul className="space-y-2 text-xs text-slate-200 pt-2">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Everything in Single for up to 25 battery SKU lines</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      <strong>EcoBack DE Payback Calculator Badge:</strong>{" "}
                      <code>&quot;EU-DPP Datenblatt Verifiziert&quot;</code> listing on{" "}
                      <code>getecoback.com</code>
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      <strong>German YouTube Shorts Spotlight:</strong> Compliant{" "}
                      <code>Anzeige</code> feature for verified D2C storage &amp; E-bike models
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Timestamped Dynamic EAA / BFSG Storefront SVG Badge</span>
                  </li>
                </ul>
              </div>
              <a
                href="#dpp-checkout"
                className="min-h-11 inline-flex items-center justify-center rounded-xl bg-indigo-500 hover:bg-indigo-400 text-slate-950 font-bold text-xs px-4 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
              >
                Activate Multi-SKU Pro ($1,420 Upgrade / $1,499)
              </a>
            </article>
          </div>
        </section>

        {/* Sovereignty + EcoBack DE Channel Perk Split Cards */}
        <section
          aria-labelledby="architecture-guarantees-heading"
          className="grid grid-cols-1 md:grid-cols-2 gap-6"
        >
          <h2 id="architecture-guarantees-heading" className="sr-only">
            Self-Custody Architecture and EcoBack DE Distribution Perk
          </h2>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
            <div className="flex items-center gap-2.5 text-sky-300 font-semibold text-sm">
              <Download className="h-5 w-5" aria-hidden="true" />
              <h3>BYOC CNAME + Self-Custody Worker .zip Escape Hatch</h3>
            </div>
            <p className="text-sm text-slate-200 leading-relaxed">
              Physical battery casings stay in circulation for a decade. Never print a third-party
              SaaS domain on your hardware: bind{" "}
              <code className="text-indigo-200">id.yourbrand.de</code> via CNAME, store records in
              Western Europe (Cloudflare D1 <code>weur</code> + R2 <code>eu</code>), and download a
              complete standalone Cloudflare Worker <code>.zip</code> mirror whenever you want
              100% offline self-custody.
            </p>
          </div>

          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-6 space-y-3">
            <div className="flex items-center gap-2.5 text-emerald-300 font-semibold text-sm">
              <Award className="h-5 w-5" aria-hidden="true" />
              <h3>Turn Compliance Into German D2C Demand (EcoBack DE Perk)</h3>
            </div>
            <p className="text-sm text-slate-200 leading-relaxed">
              Pro tenants with <code>PUBLISHED</code>, operator-confirmed datasheets automatically
              appear in our public{" "}
              <a
                href="/api/public/verified-dpp-feed"
                className="underline text-emerald-200 hover:text-white"
              >
                Verified DPP Syndication Feed
              </a>
              , powering the{" "}
              <strong>&quot;EU-DPP Datenblatt Verifiziert&quot;</strong> trust badge inside{" "}
              <a
                href="https://getecoback.com/?utm_source=siteready&utm_medium=eu_battery_landing"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 underline text-emerald-200 hover:text-white"
              >
                <span>EcoBack DE German Amortisation Calculators</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>{" "}
              and disclosed German YouTube Shorts (<code>Anzeige</code>) spotlights.
            </p>
          </div>
        </section>

        {/* Interactive Checkout Section */}
        <section id="dpp-checkout" aria-labelledby="checkout-section-heading" className="space-y-4">
          <h2 id="checkout-section-heading" className="text-2xl sm:text-3xl font-bold text-white">
            Start Pre-Shipment Lock or Redeem Your $79 Upgrade Credit
          </h2>
          <EuBatteryCheckoutForm />
        </section>

        {/* Internal SEO Authority Hub: Free Interactive Pre-Checks & Importer Tools */}
        <section
          id="free-compliance-tools"
          aria-labelledby="free-tools-heading"
          className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/50 p-6 sm:p-8"
        >
          <div className="space-y-1.5">
            <h2 id="free-tools-heading" className="text-2xl font-bold text-white">
              Free EU Battery Passport, German § 14 BFSG &amp; Importer Pre-Check Tools
            </h2>
            <p className="text-sm text-slate-300">
              Verify your GTIN-14 check digit, print-house CMYK K100 QR sizing, German{" "}
              <em>Barrierefreiheitsstärkungsgesetz</em> (BFSG) storefront readiness, and supplier
              compliance before locking your carton die-line.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            <Link
              href="/eu-battery-passport-qr-generator"
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 hover:border-indigo-400/60 transition space-y-1.5"
            >
              <span className="font-bold text-indigo-300 block">
                CMYK K100 Battery QR Generator →
              </span>
              <span className="text-xs text-slate-300 block leading-relaxed">
                Preview pure-black <code>0 0 0 1 setcmykcolor</code> GS1 Digital Link QR geometry
                (&ge;12 mm) for cartons and laser plates.
              </span>
            </Link>
            <Link
              href="/eu-battery/tools/gs1-battery-qr-checker"
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 hover:border-indigo-400/60 transition space-y-1.5"
            >
              <span className="font-bold text-indigo-300 block">
                GS1 GTIN-14 &amp; Digital Link Checker →
              </span>
              <span className="text-xs text-slate-300 block leading-relaxed">
                Validate Mod-10 check digits and <code>/01/GTIN/21/SN</code> or{" "}
                <code>/10/BATCH</code> syntax under Art. 77.
              </span>
            </Link>
            <Link
              href="/de/lieferanten-batteriepass-check"
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 hover:border-emerald-400/60 transition space-y-1.5"
            >
              <span className="font-bold text-emerald-300 block">
                DE Händler &amp; Importeur Lieferanten-Check →
              </span>
              <span className="text-xs text-slate-300 block leading-relaxed">
                Für deutsche E-Bike- &amp; Speicher-Händler: OEM-Lieferanten vor dem 18.02.2027 auf
                EU-Batteriepass- &amp; BFSG-Pflichten prüfen.
              </span>
            </Link>
            <Link
              href="/bfsg-accessibility-checker"
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 hover:border-indigo-400/60 transition space-y-1.5"
            >
              <span className="font-bold text-indigo-300 block">
                German BFSG &amp; WCAG 2.2 AA Storefront Checker →
              </span>
              <span className="text-xs text-slate-300 block leading-relaxed">
                Scan Shopify, WooCommerce, or Shoplazza D2C storefronts for machine-testable WCAG
                2.2 AA &amp; § 14 BFSG gaps.
              </span>
            </Link>
            <Link
              href="/eu-battery/tools/bfsg-statement-generator"
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 hover:border-indigo-400/60 transition space-y-1.5"
            >
              <span className="font-bold text-indigo-300 block">
                Free § 14 BFSG Statement Generator (DE/EN) →
              </span>
              <span className="text-xs text-slate-300 block leading-relaxed">
                Compile a bilingual German &amp; English accessibility statement draft with market
                surveillance authority references.
              </span>
            </Link>
            <Link
              href="/ai-agent-readiness-checker"
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 hover:border-sky-400/60 transition space-y-1.5"
            >
              <span className="font-bold text-sky-300 block">
                AI Agent &amp; llms.txt v2.1 Readiness Checker →
              </span>
              <span className="text-xs text-slate-300 block leading-relaxed">
                Audit whether European B2B procurement agents can parse your technical battery and
                storefront specs.
              </span>
            </Link>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 pt-2 border-t border-slate-800/80 text-xs text-slate-300">
            <span className="font-semibold text-slate-200">Deep-Dive Implementation Guides:</span>
            <Link
              href="/eu-battery/guides/de/lmt-ebike-battery-passport-2027"
              className="underline hover:text-white"
            >
              LMT E-Bike Battery Passport 2027 (DE)
            </Link>
            <Link
              href="/eu-battery/guides/de/balcony-storage-over-2kwh-dpp-checklist"
              className="underline hover:text-white"
            >
              &gt;2kWh Balcony Storage DPP Checklist (DE)
            </Link>
            <Link
              href="/eu-battery/guides/de/shopify-woocommerce-bfsg-warning-letter-defense"
              className="underline hover:text-white"
            >
              Shopify/WooCommerce BFSG Abmahnung Defense (DE)
            </Link>
            <Link
              href="/eu-battery/guides/en/eu-battery-dpp-cost-comparison-matrix"
              className="underline hover:text-white"
            >
              EU Battery DPP Cost Matrix (EN)
            </Link>
          </div>
        </section>

        {/* FAQ */}
        <section aria-labelledby="eu-dpp-faq-heading" className="max-w-4xl mx-auto space-y-4">
          <h2 id="eu-dpp-faq-heading" className="text-2xl font-bold text-white text-center">
            EU Battery Regulation (EU) 2023/1542 — Frequently Asked Questions
          </h2>
          <div className="space-y-3">
            {EU_DPP_FAQ.map((item) => (
              <details
                key={item.q}
                className="group rounded-2xl border border-slate-800 bg-slate-900/60 p-5"
              >
                <summary className="cursor-pointer font-semibold text-white list-none flex items-center justify-between gap-4">
                  <span>{item.q}</span>
                  <span
                    className="text-slate-300 group-open:rotate-45 transition text-lg leading-none"
                    aria-hidden="true"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm text-slate-200 leading-relaxed">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* Explicit Economic Operator ToS Liability Scope & WCAG Coverage Disclaimer */}
        <section
          aria-labelledby="liability-scope-heading"
          className="max-w-4xl mx-auto rounded-2xl border border-amber-500/30 bg-amber-950/30 p-6 text-xs text-amber-100 space-y-3 leading-relaxed"
        >
          <h2
            id="liability-scope-heading"
            className="text-sm font-bold text-amber-200 flex items-center gap-2"
          >
            <ShieldCheck className="h-4 w-4 text-amber-300 shrink-0" aria-hidden="true" />
            <span>
              Statutory Economic Operator Liability Boundary &amp; Automated Audit Coverage Notice
            </span>
          </h2>
          <p>
            <strong>Regulation (EU) 2023/1542 Scope:</strong> SiteReady AI operates strictly as a
            software compliance compiler, CMYK vector generator, and Western Europe edge mirror
            supporting Customer BYOC CNAME routing and standalone Cloudflare Worker{" "}
            <code>.zip</code> Escape Hatch exports. SiteReady AI is <strong>not</strong> the
            statutory EU Economic Operator, importer, authorized representative, Notified Body, or
            10-year legal custodian under Art. 77 of Regulation (EU) 2023/1542. All Annex VI and
            Annex XIII metric values require explicit Economic Operator sign-off before{" "}
            <code>PUBLISHED</code> transition; unverified lab values remain <code>null</code> with
            an explicit <code>missing_reason</code>.
          </p>
          <p>{WCAG_AUTOMATED_DISCLAIMER}</p>
          <p>
            Payments are processed exclusively by Creem as Merchant of Record. Review our{" "}
            <Link href="/terms" className="underline text-white hover:text-amber-200">
              Terms &amp; Refund Policy
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="underline text-white hover:text-amber-200">
              Privacy Policy
            </Link>
            . Statutory customer passport routes under <code>/01/*</code> run on an isolated
            cookie-free, analytics-free layout per our documented customer-document privacy rule.
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
