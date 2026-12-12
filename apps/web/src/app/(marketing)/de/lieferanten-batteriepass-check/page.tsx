import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  FileDown,
  Mail,
  MessageSquareText,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  type BuyerDispatchedDemandPack,
  DE_IMPORTER_ART41_CITATION_CAPSULE,
  DE_IMPORTER_ART41_FAQS,
  type ImporterSupplierDppStatus,
  MAX_IMPORTER_SUPPLIERS_PER_BATCH,
  buildImporterBuyerDemandPack,
  classifyImporterSupplierEntry,
  resolveSmbSupplierDppStatusInDb,
} from "@/lib/gtm/importer-demand-generator";
import { serializeJsonLdSafe } from "@/lib/seo/jsonld-graph";
import { getSiteOrigin } from "@/lib/site-config";

export const dynamic = "force-dynamic";

type RouteSearchParams = Promise<Record<string, string | string[] | undefined>>;

export function generateMetadata(): Metadata {
  const origin = getSiteOrigin();
  const canonical = `${origin}/de/lieferanten-batteriepass-check`;

  return {
    title:
      "Art. 41 EU-Batteriepass Lieferanten-BOM-Check für Solarteure, E-Bike-Händler & Importeure | SiteReady AI",
    description: DE_IMPORTER_ART41_CITATION_CAPSULE,
    alternates: {
      canonical,
      languages: {
        de: canonical,
        "x-default": canonical,
      },
    },
    openGraph: {
      title:
        "Art. 41 EU-Batteriepass Lieferanten-BOM-Check (1–10 Marken kostenlos prüfen)",
      description: DE_IMPORTER_ART41_CITATION_CAPSULE,
      url: canonical,
      locale: "de_DE",
      type: "website",
    },
  };
}

function pickParam(
  params: Record<string, string | string[] | undefined>,
  key: string
): string {
  const raw = params[key];
  if (Array.isArray(raw)) return (raw[0] ?? "").trim();
  return typeof raw === "string" ? raw.trim() : "";
}

function buildDeImporterJsonLd(origin: string, pageUrl: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: "SiteReady AI",
        url: origin,
        description:
          "Technischer BYOC-Compliance-Compiler (Cloudflare EU-West weur) für EU-Batterieverordnung (EU) 2023/1542, GS1 CMYK K100 Druckvektoren und § 14 BFSG / WCAG 2.2 AA.",
      },
      {
        "@type": "WebApplication",
        "@id": `${pageUrl}#webapp`,
        name: "Art. 41 EU-Batteriepass Lieferanten-BOM-Check (1–10 Marken)",
        url: pageUrl,
        inLanguage: "de",
        applicationCategory: "BusinessApplication",
        operatingSystem: "All (Cloudflare Workers SSR Workbench)",
        provider: { "@id": `${origin}/#organization` },
        description: DE_IMPORTER_ART41_CITATION_CAPSULE,
        featureList: [
          "Batch-Prüfung von 1 bis 10 Batterie-, E-Bike- (LMT) und Heimspeicher-Lieferanten (>2 kWh)",
          "Art. 41 EU-Batterieverordnung (EU) 2023/1542 Vorab-Haftungsprüfung zum Stichtag 18.02.2027",
          "Käufergesteuertes PO-Anforderungs-Paket (DE/EN/ZH mailto:, WeChat/WhatsApp-Vorlage, 1-Seiten PDF Purchase Order Rider)",
          "Kein serverseitiger E-Mail-Versand (§ 7 UWG-konform)",
        ],
        offers: {
          "@type": "Offer",
          price: "0.00",
          priceCurrency: "EUR",
          availability: "https://schema.org/InStock",
        },
      },
      {
        "@type": "FAQPage",
        "@id": `${pageUrl}#faq`,
        inLanguage: "de",
        mainEntity: DE_IMPORTER_ART41_FAQS.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };
}

interface SsrEvaluatedRow {
  input: string;
  domain: string;
  sku: string | null;
  status: ImporterSupplierDppStatus;
  badgeText: string;
  detailDe: string;
  demandPack: BuyerDispatchedDemandPack | null;
}

export default async function DeLieferantenBatteriepassCheckPage({
  searchParams,
}: {
  searchParams?: RouteSearchParams;
}) {
  const resolved = searchParams ? await searchParams : {};
  const origin = getSiteOrigin();
  const pageUrl = `${origin}/de/lieferanten-batteriepass-check`;

  const rawSuppliersText = pickParam(resolved, "suppliers");
  const rawCountry = pickParam(resolved, "importer_country").toUpperCase();
  const importerCountry = ["DE", "AT", "NL", "FR", "IT", "PL"].includes(rawCountry)
    ? rawCountry
    : "DE";

  const rawLines = rawSuppliersText
    ? rawSuppliersText
        .split(/[\r\n]+/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, MAX_IMPORTER_SUPPLIERS_PER_BATCH)
    : [];

  const evaluatedRows: SsrEvaluatedRow[] = [];
  if (rawLines.length > 0) {
    const env = await resolveDppEnv();
    for (const line of rawLines) {
      const classified = classifyImporterSupplierEntry(line);
      if (!classified.ok) {
        continue;
      }
      if (classified.isBlockedGiant) {
        evaluatedRows.push({
          input: line,
          domain: classified.supplierDomain,
          sku: classified.queriedBrandOrSku,
          status: "GIANT_INFO_ONLY",
          badgeText: "GIANT_INFO_ONLY · Enterprise-Hersteller",
          detailDe:
            "Großkonzern / börsennotierter Tier-1-Hersteller mit eigenem Konzern-Compliance-Portal. Kein KMU-Anforderungs-Paket nötig.",
          demandPack: null,
        });
        continue;
      }

      const dbStatus = await resolveSmbSupplierDppStatusInDb(
        env.DB_EU,
        classified.supplierDomain,
        origin
      );
      if (dbStatus.dppStatus === "VERIFIED_ACTIVE") {
        evaluatedRows.push({
          input: line,
          domain: classified.supplierDomain,
          sku: classified.queriedBrandOrSku,
          status: "VERIFIED_ACTIVE",
          badgeText: "VERIFIED_ACTIVE · Anhang XIII & § 14 BFSG aktiv",
          detailDe:
            "Veröffentlichter digitaler EU-Batteriepass in EU-West (weur) bestätigt.",
          demandPack: null,
        });
      } else if (dbStatus.dppStatus === "LOCKED_PRE_SHIPMENT") {
        evaluatedRows.push({
          input: line,
          domain: classified.supplierDomain,
          sku: classified.queriedBrandOrSku,
          status: "LOCKED_PRE_SHIPMENT",
          badgeText: "LOCKED_PRE_SHIPMENT · Stufe 1 QR reserviert",
          detailDe:
            "Permanente Pre-Shipment-GS1/QR-URI reserviert; Anhang-XIII-Daten müssen vor EU-Zolleinfuhr ergänzt werden.",
          demandPack: null,
        });
      } else {
        evaluatedRows.push({
          input: line,
          domain: classified.supplierDomain,
          sku: classified.queriedBrandOrSku,
          status: "MISSING_HIGH_RISK",
          badgeText: "MISSING_HIGH_RISK · Kein EU-Batteriepass erfasst",
          detailDe:
            "Hohes Art.-41-Vertriebs- & Zollrisiko ab 18.02.2027. Nutzen Sie das untenstehende PO-Anforderungs-Paket vor Container-Freigabe.",
          demandPack: buildImporterBuyerDemandPack({
            supplierDomain: classified.supplierDomain,
            queriedSku: classified.queriedBrandOrSku,
            importerCountry,
            baseOrigin: origin,
          }),
        });
      }
    }
  }

  const previewDemandPack: BuyerDispatchedDemandPack =
    evaluatedRows.find((r) => r.demandPack !== null)?.demandPack ??
    buildImporterBuyerDemandPack({
      supplierDomain: "muster-solarspeicher.de",
      queriedSku: "Heimspeicher LFP-5120Wh (2027 Container PO)",
      importerCountry,
      baseOrigin: origin,
    });

  const relativeRiderHref = `/api/public/importer-check?rider_pdf=1&domain=${encodeURIComponent(
    previewDemandPack.supplier_domain
  )}${
    previewDemandPack.queried_sku
      ? `&sku=${encodeURIComponent(previewDemandPack.queried_sku)}`
      : ""
  }&importer_country=${encodeURIComponent(importerCountry)}`;

  const jsonLdGraph = buildDeImporterJsonLd(origin, pageUrl);

  return (
    <div lang="de" className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLdSafe(jsonLdGraph) }}
      />
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-10 space-y-12">
        {/* Breadcrumb */}
        <nav
          aria-label="Brotkrumen-Navigation"
          className="flex flex-wrap items-center gap-2 text-xs text-slate-200"
        >
          <Link href="/" className="hover:text-white underline-offset-4 hover:underline">
            SiteReady AI
          </Link>
          <span aria-hidden="true" className="text-slate-400">
            /
          </span>
          <Link
            href="/eu-battery"
            className="hover:text-white underline-offset-4 hover:underline"
          >
            EU-Batteriepass 2027
          </Link>
          <span aria-hidden="true" className="text-slate-400">
            /
          </span>
          <span className="text-emerald-300 font-semibold">
            Art. 41 Lieferanten-BOM-Check (DE)
          </span>
        </nav>

        {/* Hero */}
        <header className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-950/60 px-3.5 py-1 text-xs font-semibold text-emerald-200">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
            <span>
              Kostenlose B2B-Einkaufsprüfung · Verordnung (EU) 2023/1542 Art. 41, Art. 13 Abs. 6 &amp; Art. 77
            </span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
            Art. 41 EU-Batteriepass Lieferanten-BOM-Check für Solarteure, E-Bike-Händler &amp; Importeure
          </h1>
          <p className="text-base sm:text-lg text-slate-200 leading-relaxed max-w-4xl">
            Prüfen Sie vor Unterzeichnung Ihrer 2027er Container-Bestellungen (Purchase Orders) in einem Schritt
            1 bis 10 Batterie-, LMT-E-Bike- und Heimspeicher-Marken (&gt;2 kWh) auf verifizierte GS1-QR-Kennzeichnung
            und digitale Batteriepass-Bereitschaft — ohne Registrierung und ohne serverseitigen E-Mail-Versand.
          </p>
        </header>

        {/* Statutory 80-Word German GEO Citation Capsule */}
        <section
          data-citation-capsule="true"
          aria-labelledby="art41-citation-capsule-heading"
          className="rounded-2xl border border-indigo-400/45 bg-indigo-950/40 p-6 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-200">
            <BookOpenCheck className="h-4 w-4 text-indigo-300" aria-hidden="true" />
            <span>Gesetzliche Kurzreferenz · EU-Batterieverordnung (EU) 2023/1542 Art. 41</span>
          </div>
          <h2 id="art41-citation-capsule-heading" className="text-lg font-semibold text-white">
            Händler- und Importeur-Prüfpflicht zum Stichtag 18.02.2027
          </h2>
          <p
            data-geo-citation-capsule="de-importer-art41"
            className="text-sm sm:text-base text-slate-100 leading-relaxed"
          >
            {DE_IMPORTER_ART41_CITATION_CAPSULE}
          </p>
        </section>

        {/* Interactive Batch 1-10 Supplier BOM Form */}
        <section
          aria-labelledby="bom-batch-form-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8 space-y-6"
        >
          <div className="space-y-1.5">
            <h2 id="bom-batch-form-heading" className="text-xl font-bold text-white flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5 text-emerald-300" aria-hidden="true" />
              <span>1–10 Lieferanten-Domains oder SKUs als Stückliste (BOM) prüfen</span>
            </h2>
            <p className="text-sm text-slate-200">
              Geben Sie bis zu 10 Lieferanten-Domains oder Modellzeilen ein (eine Zeile pro Hersteller, z.&nbsp;B.{" "}
              <code className="text-emerald-200 font-mono">alpenspeicher-manufaktur.de | LFP-5120Wh</code>).
              API-Endpunkt für automatisierte ERP-/Einkaufs-Checks:{" "}
              <code className="text-indigo-200 font-mono">POST /api/public/importer-check</code>.
            </p>
          </div>

          <form
            method="GET"
            action="/de/lieferanten-batteriepass-check"
            data-api-endpoint="/api/public/importer-check"
            className="space-y-5"
          >
            <div className="space-y-2">
              <label
                htmlFor="importer-bom-suppliers"
                className="block text-sm font-semibold text-white"
              >
                Lieferanten-Domains / Batterie-SKUs (1 bis 10 Einträge, zeilenweise)
              </label>
              <textarea
                id="importer-bom-suppliers"
                name="suppliers"
                rows={5}
                required
                defaultValue={
                  rawSuppliersText ||
                  "muster-solarspeicher.de | BalkonSpeicher LFP 2.56kWh\nrheinvolt-ebike.de | LMT Rahmenakku 720Wh"
                }
                placeholder="muster-solarspeicher.de | Heimspeicher 5.12kWh"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white font-mono focus:border-emerald-400 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div className="space-y-2">
                <label
                  htmlFor="importer-bom-country"
                  className="block text-sm font-semibold text-white"
                >
                  EU-Zielland des Händlers / Importeurs
                </label>
                <select
                  id="importer-bom-country"
                  name="importer_country"
                  defaultValue={importerCountry}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-400 focus:outline-none"
                >
                  <option value="DE">Deutschland (DE — inkl. § 14 BFSG)</option>
                  <option value="AT">Österreich (AT)</option>
                  <option value="NL">Niederlande (NL)</option>
                  <option value="FR">Frankreich (FR)</option>
                  <option value="IT">Italien (IT)</option>
                  <option value="PL">Polen (PL)</option>
                </select>
              </div>

              <div>
                <button
                  type="submit"
                  className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold px-5 py-2.5 text-sm transition focus:outline-none focus:ring-2 focus:ring-emerald-300"
                >
                  1–10 Lieferanten auf Art. 41 EU-Batteriepass prüfen
                </button>
              </div>
            </div>
          </form>

          {evaluatedRows.length > 0 && (
            <div className="space-y-3 pt-4 border-t border-slate-800">
              <h3 className="text-base font-semibold text-white">
                Prüfergebnis Ihrer Lieferanten-Stückliste ({evaluatedRows.length}{" "}
                {evaluatedRows.length === 1 ? "Eintrag" : "Einträge"})
              </h3>
              <ul className="space-y-3">
                {evaluatedRows.map((row) => (
                  <li
                    key={`${row.domain}-${row.input}`}
                    className="rounded-xl border border-slate-700 bg-slate-950 p-4 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-white">
                        {row.domain}
                        {row.sku ? ` (${row.sku})` : ""}
                      </span>
                      <span
                        className={
                          row.status === "VERIFIED_ACTIVE"
                            ? "inline-flex items-center gap-1.5 rounded-full bg-emerald-950 border border-emerald-400/50 px-3 py-0.5 text-xs font-semibold text-emerald-200"
                            : row.status === "LOCKED_PRE_SHIPMENT"
                              ? "inline-flex items-center gap-1.5 rounded-full bg-amber-950 border border-amber-400/50 px-3 py-0.5 text-xs font-semibold text-amber-200"
                              : row.status === "GIANT_INFO_ONLY"
                                ? "inline-flex items-center gap-1.5 rounded-full bg-slate-800 border border-slate-600 px-3 py-0.5 text-xs font-semibold text-slate-200"
                                : "inline-flex items-center gap-1.5 rounded-full bg-rose-950 border border-rose-400/50 px-3 py-0.5 text-xs font-semibold text-rose-200"
                        }
                      >
                        {row.status === "VERIFIED_ACTIVE" ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : row.status === "MISSING_HIGH_RISK" ? (
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{row.badgeText}</span>
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-200">{row.detailDe}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Instant Buyer-Dispatched Demand Pack Preview (Zero Server Email Relay) */}
        <section
          aria-labelledby="demand-pack-preview-heading"
          className="rounded-2xl border border-amber-400/40 bg-slate-900/80 p-6 sm:p-8 space-y-6"
        >
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-200">
              <ShieldAlert className="h-4 w-4 text-amber-300" aria-hidden="true" />
              <span>Käufergesteuertes PO-Anforderungs-Paket (§ 7 UWG-konform · Kein Server-E-Mail-Relay)</span>
            </div>
            <h2 id="demand-pack-preview-heading" className="text-xl font-bold text-white">
              Sofort-Vorlage für unvorbereitete Lieferanten ({previewDemandPack.supplier_domain})
            </h2>
            <p className="text-sm text-slate-200">
              Fordern Sie Ihren OEM- oder D2C-Lieferanten vor Bestellfreigabe direkt über Ihr eigenes Postfach,
              WeChat/WhatsApp oder per PDF-Bestellzusatz (Purchase Order Compliance Rider) zur EU-Batteriepass-Nachbesserung auf.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <a
              href={previewDemandPack.mailto_uri}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-400/50 bg-indigo-950/60 hover:bg-indigo-900/70 px-4 py-3 text-sm font-semibold text-white transition"
            >
              <Mail className="h-4 w-4 text-indigo-300" aria-hidden="true" />
              <span>Dreisprachige Lieferanten-E-Mail (DE / EN / 中文) öffnen</span>
            </a>

            <a
              href={relativeRiderHref}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-950/60 hover:bg-emerald-900/70 px-4 py-3 text-sm font-semibold text-white transition"
            >
              <FileDown className="h-4 w-4 text-emerald-300" aria-hidden="true" />
              <span>1-Seiten PO Compliance Rider PDF herunterladen</span>
            </a>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="demand-pack-messaging-copy"
              className="flex items-center gap-2 text-sm font-semibold text-white"
            >
              <MessageSquareText className="h-4 w-4 text-emerald-300" aria-hidden="true" />
              <span>Kopierbare WeChat- / WhatsApp-Nachricht für Werk &amp; Export-Sales (DE / EN / 简体中文)</span>
            </label>
            <textarea
              id="demand-pack-messaging-copy"
              readOnly
              rows={6}
              defaultValue={previewDemandPack.wechat_whatsapp_text}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-xs sm:text-sm text-slate-100 font-mono focus:border-indigo-400 focus:outline-none"
            />
          </div>
        </section>

        {/* Statutory Art. 41 Verification Matrix Table */}
        <section aria-labelledby="art41-matrix-heading" className="space-y-4">
          <h2 id="art41-matrix-heading" className="text-xl font-bold text-white">
            Art. 41 EU-Batterieverordnung Prüfmatrix für Händler &amp; Solarteure
          </h2>
          <div className="overflow-x-auto rounded-2xl border border-slate-800">
            <table
              aria-label="Art. 41 EU-Batterieverordnung Pflichtenmatrix für Händler und Importeure"
              className="w-full text-left text-sm border-collapse"
            >
              <caption className="sr-only">
                Übersicht der gesetzlichen Prüfkriterien nach Verordnung (EU) 2023/1542 und § 14 BFSG ab 18.02.2027
              </caption>
              <thead className="bg-slate-900 text-slate-100">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold border-b border-slate-800">
                    Rechtsnorm
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold border-b border-slate-800">
                    Betroffene Batteriekategorie
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold border-b border-slate-800">
                    Händler-Prüfpunkt vor Marktbereitstellung
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 bg-slate-950 text-slate-200">
                <tr>
                  <td className="px-4 py-3 font-semibold text-white">Art. 13 Abs. 6 &amp; Anhang VI</td>
                  <td className="px-4 py-3">Alle Batteriekategorien</td>
                  <td className="px-4 py-3">
                    Optisch kontraststarker ISO/IEC-18004- / GS1-QR-Code (mind. 12&nbsp;×&nbsp;12&nbsp;mm, CMYK K100)
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-semibold text-white">Art. 77 &amp; Anhang XIII</td>
                  <td className="px-4 py-3">LMT-E-Bike-Akkus &amp; Heimspeicher &gt;2&nbsp;kWh</td>
                  <td className="px-4 py-3">
                    Öffentlicher digitaler Batteriepass + VIES-geschützter Reparaturzugang in EU-Jurisdiktion
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-semibold text-white">Art. 41 Abs. 1–3</td>
                  <td className="px-4 py-3">Vertreiber, Solarteure &amp; Fachhändler</td>
                  <td className="px-4 py-3">
                    Bereitstellungsverbot bei fehlender Kennzeichnung oder nicht abrufbarem Batteriepass ab 18.02.2027
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-semibold text-white">§ 14 BFSG / WCAG 2.2 AA</td>
                  <td className="px-4 py-3">B2C-Produktseiten &amp; QR-Zielseiten (DE)</td>
                  <td className="px-4 py-3">
                    Cookie-freier Direktabruf ohne Tracking-Zwang + deutsche Barrierefreiheitserklärung
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* German FAQ Section */}
        <section aria-labelledby="art41-faq-heading" className="space-y-4">
          <h2 id="art41-faq-heading" className="text-xl font-bold text-white">
            Häufige Fragen (FAQ) zur Händler-Prüfpflicht nach Art. 41 EU-Batterieverordnung
          </h2>
          <div className="space-y-4">
            {DE_IMPORTER_ART41_FAQS.map((faq) => (
              <article
                key={faq.question}
                className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 space-y-2"
              >
                <h3 className="text-base font-semibold text-white">{faq.question}</h3>
                <p className="text-sm text-slate-200 leading-relaxed">{faq.answer}</p>
              </article>
            ))}
          </div>
        </section>

        {/* Mandatory Legal & Coverage Disclaimer (GEMINI.md §6) */}
        <section
          aria-labelledby="art41-disclaimer-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 space-y-2 text-xs text-slate-300"
        >
          <h2 id="art41-disclaimer-heading" className="text-sm font-semibold text-white">
            Rechtlicher Hinweis &amp; Technischer Prüfumfang
          </h2>
          <p>
            Hinweis: Automatisierte DOM-Prüfungen decken ca. 35&nbsp;% der maschinell prüfbaren WCAG-2.2-AA-Regeln ab
            und stellen keine Rechtsberatung dar. SiteReady AI agiert ausschließlich als technischer
            BYOC-Compliance-Compiler und EU-Edge-Spiegel (inkl. CNAME-Routing und Self-Custody Worker-Export), nicht
            als gesetzlicher 10-Jahres-EU-Wirtschaftsakteur gemäß Verordnung (EU) 2023/1542.
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
