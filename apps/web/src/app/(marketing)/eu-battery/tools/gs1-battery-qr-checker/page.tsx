import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  Download,
  Lock,
  Printer,
  QrCode,
  Ruler,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { encode } from "uqr";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import {
  MIN_PHYSICAL_QR_MM,
  QUIET_ZONE_MODULES,
} from "@/lib/dpp/cmyk-vector";
import {
  type Gs1IdentifierType,
  buildGs1DigitalLinkPath,
  buildGs1DigitalLinkUrl,
  computeGs1Mod10CheckDigit,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import { buildGs1QrVerifiableCitation } from "@/lib/seo/verifiable-citation-snippet";
import {
  buildSeoJsonLdGraph,
  serializeJsonLdSafe,
} from "@/lib/seo/jsonld-graph";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import { getMicroToolDefinition } from "@/lib/seo/seed-clusters";
import {
  ToolToAuditBridgeCard,
  recordMicrotoolSelfCheckIntent,
} from "@/lib/seo/tool-to-audit-bridge";
import { getSiteOrigin } from "@/lib/site-config";

export const dynamic = "force-dynamic";

type RouteSearchParams = Promise<Record<string, string | string[] | undefined>>;

export function generateMetadata(): Metadata {
  const origin = getSiteOrigin();
  const tool = getMicroToolDefinition("gs1-battery-qr-checker");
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

function renderInlineQrSvg(gs1Url: string): {
  svgCells: Array<{ x: number; y: number }>;
  totalModules: number;
} {
  const qr = encode(gs1Url, {
    ecc: "Q",
    border: QUIET_ZONE_MODULES,
  });
  const cells: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.data[y]?.[x]) {
        cells.push({ x, y });
      }
    }
  }
  return {
    svgCells: cells,
    totalModules: qr.size,
  };
}

export default async function Gs1BatteryQrCheckerPage({
  searchParams,
}: {
  searchParams?: RouteSearchParams;
}) {
  const resolved = searchParams ? await searchParams : {};
  const origin = getSiteOrigin();
  const tool = getMicroToolDefinition("gs1-battery-qr-checker");
  const pageUrl = `${origin}${tool.path}`;

  const rawGtin = pickParam(resolved, "gtin");
  const rawDomain = pickParam(resolved, "domain");
  if (rawDomain) {
    try {
      const env = await resolveDppEnv();
      await recordMicrotoolSelfCheckIntent(env.DB_EU, {
        domain: rawDomain,
        toolSlug: "gs1-battery-qr-checker",
      });
    } catch {
      // Non-blocking when DB_EU binding is unavailable in static test renders
    }
  }
  const rawMode = pickParam(resolved, "mode").toUpperCase();
  const mode: "ITEM_DPP" | "BATCH_QR" =
    rawMode === "BATCH_QR" ? "BATCH_QR" : "ITEM_DPP";
  const identifierType: Gs1IdentifierType = mode === "BATCH_QR" ? "BATCH" : "SERIAL";

  const defaultIdentifier = mode === "BATCH_QR" ? "LOT-2027-A1" : "SN-2027-001";
  const rawIdInput = pickParam(resolved, "id");
  const effectiveIdentifier = rawIdInput || defaultIdentifier;

  const rawSizeMm = pickParam(resolved, "size_mm");
  const parsedSizeMm = rawSizeMm ? Number(rawSizeMm) : 16;
  const sizeMm =
    Number.isFinite(parsedSizeMm) && parsedSizeMm > 0 ? parsedSizeMm : 16;

  const rawInkMode = pickParam(resolved, "ink_mode").toUpperCase();
  const inkMode: "CMYK_K100" | "RGB_RICH_BLACK" =
    rawInkMode === "RGB_RICH_BLACK" ? "RGB_RICH_BLACK" : "CMYK_K100";

  const DEFAULT_INSTANT_DEMO_GTIN = "06291041500213";
  const hasSubmittedCheck = rawGtin.length > 0;
  const effectiveGtin = hasSubmittedCheck ? rawGtin : DEFAULT_INSTANT_DEMO_GTIN;
  const gtinResult = validateAndNormalizeGtin(effectiveGtin);
  const idResult = validateGs1Identifier(effectiveIdentifier, { alreadyDecoded: true });

  let correctedGtin14Suggestion: string | null = null;
  if (
    gtinResult &&
    !gtinResult.valid &&
    /^\d+$/.test(effectiveGtin) &&
    [8, 12, 13, 14].includes(effectiveGtin.length)
  ) {
    const padded = effectiveGtin.padStart(14, "0");
    const prefix13 = padded.slice(0, 13);
    if (prefix13 !== "0000000000000") {
      const expected = computeGs1Mod10CheckDigit(prefix13);
      correctedGtin14Suggestion = `${prefix13}${expected}`;
    }
  }

  let canonicalPath: string | null = null;
  let canonicalFullUrl: string | null = null;
  let qrPreview: { svgCells: Array<{ x: number; y: number }>; totalModules: number } | null =
    null;

  if (gtinResult?.valid && gtinResult.gtin14 && idResult?.valid) {
    canonicalPath = buildGs1DigitalLinkPath({
      gtin: gtinResult.gtin14,
      identifierType,
      identifierValue: effectiveIdentifier,
    });
    canonicalFullUrl = buildGs1DigitalLinkUrl({
      origin,
      gtin: gtinResult.gtin14,
      identifierType,
      identifierValue: effectiveIdentifier,
    });
    qrPreview = renderInlineQrSvg(canonicalFullUrl);
  }

  const sizePasses = sizeMm >= MIN_PHYSICAL_QR_MM;
  const inkPasses = inkMode === "CMYK_K100";

  const gs1Citation =
    gtinResult?.valid && gtinResult.gtin14
      ? buildGs1QrVerifiableCitation({
          origin,
          gtin14: gtinResult.gtin14,
          regulatoryMode: mode,
          verifiedDateIso: tool.updatedAt.slice(0, 10),
        })
      : null;

  const funnelGtinParam = hasSubmittedCheck
    ? (gtinResult?.gtin14 ?? (correctedGtin14Suggestion || rawGtin))
    : "";
  const lockCheckoutHref = funnelGtinParam
    ? `/eu-battery?gtin=${encodeURIComponent(funnelGtinParam)}&lock_mode=pre_cny`
    : "/eu-battery?lock_mode=pre_cny";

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
          <span className="text-indigo-300 font-medium">GS1 Battery QR &amp; CMYK Checker</span>
        </nav>

        {/* Hero */}
        <header className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-emerald-400/35 bg-emerald-950/45 px-3.5 py-1 text-xs font-semibold text-emerald-200">
            <QrCode className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
            <span>
              Free Zero-Login SSR Compliance Micro-Tool · Regulation (EU) 2023/1542 Art. 13(6) &amp; Art. 77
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
          aria-labelledby="qr-citation-capsule-heading"
          className="rounded-2xl border border-indigo-500/40 bg-indigo-950/30 p-6 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
            <BookOpenCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            <span>Statutory Citation Capsule · GS1 Digital Link &amp; ISO/IEC 18004 Pre-Press</span>
          </div>
          <h2 id="qr-citation-capsule-heading" className="text-lg font-semibold text-white">
            2027-02-18 EU Battery QR Verification Standard
          </h2>
          <p className="text-sm sm:text-base text-slate-100 leading-relaxed">
            {tool.citation_capsule_80w}
          </p>
        </section>

        {/* Pure SSR GET Validator Form */}
        <section
          aria-labelledby="gs1-checker-form-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="gs1-checker-form-heading" className="text-xl font-bold text-white">
              Validate GTIN Modulo-10 Check Digit &amp; Carton Print Specs
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">Quick SSR Presets:</span>
              <Link
                href="/eu-battery/tools/gs1-battery-qr-checker?gtin=06291041500213&mode=ITEM_DPP&id=SN-2027-001&size_mm=16"
                className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-200 hover:border-emerald-400 transition"
              >
                Valid Art. 77 Serial DPP
              </Link>
              <Link
                href="/eu-battery/tools/gs1-battery-qr-checker?gtin=06291041500213&mode=BATCH_QR&id=LOT-2027-Q1&size_mm=15"
                className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-200 hover:border-indigo-400 transition"
              >
                Valid Art. 13(6) Batch QR
              </Link>
              <Link
                href="/eu-battery/tools/gs1-battery-qr-checker?gtin=06291041500219&mode=ITEM_DPP&id=SN-2027-001&size_mm=9&ink_mode=RGB_RICH_BLACK"
                className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-amber-200 hover:border-amber-400 transition"
              >
                Test Bad Check Digit &amp; 9mm RGB
              </Link>
            </div>
          </div>

          <form
            method="GET"
            action="/eu-battery/tools/gs1-battery-qr-checker"
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="gs1-gtin-input"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                GTIN-8 / 12 / 13 / 14
              </label>
              <input
                id="gs1-gtin-input"
                name="gtin"
                type="text"
                inputMode="numeric"
                defaultValue={rawGtin || "06291041500213"}
                placeholder="e.g. 06291041500213"
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white font-mono focus:border-indigo-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="gs1-mode-select"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                EU Regulatory Mode
              </label>
              <select
                id="gs1-mode-select"
                name="mode"
                defaultValue={mode}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
              >
                <option value="ITEM_DPP">ITEM_DPP — Art. 77 (/21/serial: LMT &amp; &gt;2kWh)</option>
                <option value="BATCH_QR">BATCH_QR — Art. 13(6) (/10/batch: &lt;=2kWh Portable)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="gs1-id-input"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                {mode === "BATCH_QR" ? "GS1 AI(10) Batch / Lot" : "GS1 AI(21) Serial Number"}
              </label>
              <input
                id="gs1-id-input"
                name="id"
                type="text"
                defaultValue={effectiveIdentifier}
                placeholder={defaultIdentifier}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white font-mono focus:border-indigo-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="gs1-size-input"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                Carton Print Edge (mm)
              </label>
              <input
                id="gs1-size-input"
                name="size_mm"
                type="number"
                min={5}
                max={120}
                step="0.5"
                defaultValue={String(sizeMm)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white font-mono focus:border-indigo-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label
                htmlFor="gs1-ink-select"
                className="block text-xs font-semibold uppercase tracking-wider text-slate-200"
              >
                Pre-Press Plate Separation Mode
              </label>
              <select
                id="gs1-ink-select"
                name="ink_mode"
                defaultValue={inkMode}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
              >
                <option value="CMYK_K100">
                  Pure Single-Plate CMYK K100 (0 0 0 1 setcmykcolor — Recommended)
                </option>
                <option value="RGB_RICH_BLACK">
                  sRGB / 4-Color Rich Black (C75 M68 Y67 K90 — Test Flexo Smudge Warning)
                </option>
              </select>
            </div>

            <div className="md:col-span-2 flex items-end">
              <button
                type="submit"
                className="w-full rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 transition cursor-pointer"
              >
                Run Deterministic GS1 &amp; CMYK Pre-Press Audit
              </button>
            </div>
          </form>

          {/* SSR Diagnostic Output */}
          {gtinResult && idResult && (
            <div
              data-gs1-preview-mode={hasSubmittedCheck ? "submitted" : "instant_demo"}
              data-gs1-check-result={
                gtinResult.valid && idResult.valid && sizePasses && inkPasses ? "PASS" : "FAIL"
              }
              className="mt-6 rounded-2xl border border-slate-700 bg-slate-950/90 p-6 space-y-6"
            >
              {!hasSubmittedCheck && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-3.5 py-2 text-xs text-emerald-200">
                  Instant Live Sample Preview (<code>{DEFAULT_INSTANT_DEMO_GTIN}</code> · 16mm · CMYK K100) — enter your own battery GTIN above and click Run Audit to verify your SKU.
                </div>
              )}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-8 space-y-4">
                  {/* 1. GTIN Modulo-10 Check */}
                  <div
                    className={`rounded-xl border p-4 space-y-2 ${
                      gtinResult.valid
                        ? "border-emerald-500/40 bg-emerald-950/25"
                        : "border-rose-500/50 bg-rose-950/30"
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-sm">
                      {gtinResult.valid ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                          <span className="text-emerald-200">
                            PASS — Valid GS1 Modulo-10 Check Digit ({gtinResult.inputLength}-digit input normalized to GTIN-14)
                          </span>
                        </>
                      ) : (
                        <>
                          <XCircle className="h-4 w-4 text-rose-400" aria-hidden="true" />
                          <span className="text-rose-200">
                            FAIL — GS1 Modulo-10 Check-Digit / Format Error
                          </span>
                        </>
                      )}
                    </div>

                    {gtinResult.valid && gtinResult.gtin14 ? (
                      <div className="text-xs sm:text-sm text-slate-200 space-y-1 font-mono">
                        <p>
                          Canonical GTIN-14 (AI 01):{" "}
                          <strong className="text-white">{gtinResult.gtin14}</strong> (Check Digit:{" "}
                          {gtinResult.actualCheckDigit})
                        </p>
                        {canonicalPath && (
                          <p>
                            GS1 Digital Link Path:{" "}
                            <strong className="text-emerald-300">{canonicalPath}</strong>
                          </p>
                        )}
                        {canonicalFullUrl && (
                          <p className="break-all">
                            Edge / BYOC Target:{" "}
                            <span className="text-indigo-300">{canonicalFullUrl}</span>
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs sm:text-sm text-rose-100 space-y-2">
                        <p>{gtinResult.error}</p>
                        {gtinResult.expectedCheckDigit !== null &&
                          gtinResult.actualCheckDigit !== null && (
                            <p className="font-mono">
                              Expected Modulo-10 Check Digit:{" "}
                              <strong className="text-emerald-300">
                                {gtinResult.expectedCheckDigit}
                              </strong>{" "}
                              | Actual Last Digit:{" "}
                              <strong className="text-rose-300">
                                {gtinResult.actualCheckDigit}
                              </strong>
                            </p>
                          )}
                        {correctedGtin14Suggestion && (
                          <p>
                            Suggested Corrected GTIN-14:{" "}
                            <Link
                              href={`/eu-battery/tools/gs1-battery-qr-checker?gtin=${correctedGtin14Suggestion}&mode=${mode}&id=${encodeURIComponent(effectiveIdentifier)}&size_mm=${sizeMm}`}
                              className="font-mono font-semibold text-emerald-300 underline hover:text-emerald-200"
                            >
                              {correctedGtin14Suggestion} (Click to validate)
                            </Link>
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 2. AI(21)/AI(10) Identifier Validation */}
                  {!idResult.valid && (
                    <div className="rounded-xl border border-rose-500/50 bg-rose-950/30 p-4 text-xs sm:text-sm text-rose-100">
                      <strong>GS1 AI({mode === "BATCH_QR" ? "10" : "21"}) Identifier Error:</strong>{" "}
                      {idResult.error}
                    </div>
                  )}

                  {/* 3. Physical Carton Dimension & Quiet Zone Audit */}
                  <div
                    className={`rounded-xl border p-4 space-y-1.5 ${
                      sizePasses
                        ? "border-emerald-500/35 bg-emerald-950/15"
                        : "border-amber-500/50 bg-amber-950/30"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      {sizePasses ? (
                        <>
                          <Ruler className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                          <span className="text-emerald-200">
                            PASS — Physical Carton Size {sizeMm}mm x {sizeMm}mm (&gt;= {MIN_PHYSICAL_QR_MM}mm x {MIN_PHYSICAL_QR_MM}mm + {QUIET_ZONE_MODULES}-module quiet zone)
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
                          <span className="text-amber-200">
                            DIMENSION WARNING — {sizeMm}mm x {sizeMm}mm is below the {MIN_PHYSICAL_QR_MM}mm x {MIN_PHYSICAL_QR_MM}mm minimum legibility threshold
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      ISO/IEC 18004 &amp; ISO/IEC 15415 require at least{" "}
                      <strong>12mm x 12mm</strong> (15mm–22mm recommended on corrugated UN3480 Kraft
                      cartons) plus an unobstructed <strong>4-module quiet zone</strong> around all
                      four edges so ink dot-gain never bridges dense GS1 URI modules.
                    </p>
                  </div>

                  {/* 4. Pure CMYK K100 vs RGB Rich-Black Plate Separation Audit */}
                  <div
                    className={`rounded-xl border p-4 space-y-1.5 ${
                      inkPasses
                        ? "border-emerald-500/35 bg-emerald-950/15"
                        : "border-amber-500/50 bg-amber-950/30"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      {inkPasses ? (
                        <>
                          <Printer className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                          <span className="text-emerald-200">
                            PASS — Pure Single-Plate CMYK K100 (`0 0 0 1 setcmykcolor` / C0 M0 Y0 K100)
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
                          <span className="text-amber-200">
                            PRE-PRESS SMUDGE WARNING — RGB Rich-Black (C75 M68 Y67 K90) Detected
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Never send sRGB PNG QRs to flexographic or offset carton printers: 4-plate
                      rich-black misregistration smudges quiet zones in Rotterdam/Hamburg customs
                      scans. Always hand print houses raw ASCII PostScript EPS/PDF vectors using{" "}
                      <code>0 0 0 1 setcmykcolor</code>.
                    </p>
                  </div>

                  {/* 5. Copyable Verifiable Technical Reference (Google Link-Spam Safe) */}
                  {gs1Citation?.ok && (
                    <div
                      data-verifiable-citation="gs1-battery-qr-checker"
                      className="rounded-xl border border-indigo-500/35 bg-indigo-950/20 p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-indigo-200">
                        <span>Copyable Pre-Press Verification Note (Markdown &amp; HTML Comment)</span>
                        <span className="text-slate-400 font-mono">{gs1Citation.verifiedDateIso}</span>
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs font-mono text-slate-200">
                        {`${gs1Citation.markdown}\n${gs1Citation.htmlComment}`}
                      </pre>
                    </div>
                  )}
                </div>

                {/* Live Pure-TS Inline SVG Preview + Direct $79 Lock Funnel */}
                <div className="lg:col-span-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col items-center text-center space-y-3">
                  {qrPreview && canonicalPath ? (
                    <>
                      <div className="rounded-lg bg-white p-2 shadow">
                        <svg
                          role="img"
                          aria-label={`GS1 Digital Link QR Preview for ${canonicalPath} with 4-module quiet zone`}
                          viewBox={`0 0 ${qrPreview.totalModules} ${qrPreview.totalModules}`}
                          className="h-40 w-40"
                          shapeRendering="crispEdges"
                        >
                          <rect
                            width={qrPreview.totalModules}
                            height={qrPreview.totalModules}
                            fill="#ffffff"
                          />
                          {qrPreview.svgCells.map((cell) => (
                            <rect
                              key={`${cell.x}-${cell.y}`}
                              x={cell.x}
                              y={cell.y}
                              width={1}
                              height={1}
                              fill="#000000"
                            />
                          ))}
                        </svg>
                      </div>
                      <p className="text-[11px] font-mono text-slate-300 break-all">
                        {canonicalPath}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Screen SVG preview · Lock for $79 to export production{" "}
                        <code>0 0 0 1 setcmykcolor</code> EPS &amp; PDF vectors.
                      </p>
                    </>
                  ) : (
                    <div className="py-8 px-3 text-xs text-slate-400 space-y-2">
                      <QrCode className="h-10 w-10 text-slate-600 mx-auto" aria-hidden="true" />
                      <p>Fix the GS1 check-digit error to render the live ISO/IEC 18004 matrix.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Conversion Funnel: $79 Pre-CNY CMYK QR Lock & Free Sample CMYK Specimen */}
        <section
          aria-labelledby="qr-lock-funnel-heading"
          className="rounded-2xl border border-emerald-500/40 bg-gradient-to-br from-emerald-950/40 via-slate-900 to-indigo-950/40 p-6 sm:p-8 space-y-5"
        >
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              Factory Carton &amp; Laser Cutoff Ready
            </p>
            <h2 id="qr-lock-funnel-heading" className="text-2xl font-bold text-white">
              Export Production `0 0 0 1 setcmykcolor` EPS &amp; PDF Vectors + BYOC CNAME for $79
            </h2>
            <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
              Lock your validated GTIN-14 route under your own subdomain (`id.yourbrand.de`) today
              so packaging factories can print cartons before lab carbon-footprint PDFs arrive. 100%
              of your $79 `LOCK_79` payment credits toward Single ($420/yr net) or Pro ($1,420/yr
              net).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <Link
              href={lockCheckoutHref}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition shadow-md"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>Lock $79 Pre-CNY CMYK K100 QR (100% Credited)</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>

            <a
              href="/api/scorecard/sample-cmyk"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3 text-sm font-medium text-slate-100 hover:border-indigo-400 hover:text-white transition"
            >
              <Download className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <span>Download Sample CMYK K100 Preflight Proof</span>
            </a>

            <Link
              href="/eu-battery/tools/bfsg-statement-generator"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3 text-sm font-medium text-slate-100 hover:border-indigo-400 hover:text-white transition"
            >
              <ShieldCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <span>Free German BFSG § 14 Statement Generator</span>
            </Link>
          </div>
        </section>

        <ToolToAuditBridgeCard
          domain={rawDomain || undefined}
          toolSource="gs1-battery-qr-checker"
          locale="en"
          siteOrigin={origin}
        />

        {/* Semantic Specification Table */}
        <section aria-labelledby="qr-spec-matrix-heading" className="space-y-4">
          <h2 id="qr-spec-matrix-heading" className="text-xl sm:text-2xl font-bold text-white">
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
                  <tr key={`qr-row-${idx}`} className="hover:bg-slate-900/80">
                    {row.map((cell, cIdx) => (
                      <td
                        key={`qr-cell-${idx}-${cIdx}`}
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
        <section aria-labelledby="qr-tool-faq-heading" className="space-y-4">
          <h2 id="qr-tool-faq-heading" className="text-xl sm:text-2xl font-bold text-white">
            GS1 Modulo-10 &amp; CMYK Pre-Press FAQs
          </h2>
          <div className="space-y-3">
            {tool.faqs.map((faq, idx) => (
              <details
                key={`qr-faq-${idx}`}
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
