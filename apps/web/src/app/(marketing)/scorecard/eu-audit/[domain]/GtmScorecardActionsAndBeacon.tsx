"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Download,
  ExternalLink,
  FileArchive,
  QrCode,
} from "lucide-react";
import type { GtmIntentEventType } from "@/lib/gtm/human-intent-guard";
import type { CooHookKey, Cta79MicrocopyId } from "@/lib/gtm/ops-mutation-bounds";
import { emitSiteReadyClientFunnelEvent } from "@/lib/telemetry/siteready-analytics";

export interface GtmScorecardActionsAndBeaconProps {
  domain: string;
  lock79Href: string;
  modelSku: string;
  ctaMicrocopyId?: Cta79MicrocopyId;
  stickyHook?: CooHookKey | null;
}

const CTA_79_MICROCOPY_VARIANTS: Record<
  Cta79MicrocopyId,
  { badge: string; heading: string; leadCopy: string }
> = {
  V1_CNY_LOCK_NO_GTIN: {
    badge: "V1 · Pre-Shipment Print-House Lock (No 14-Digit GTIN Needed Today)",
    heading:
      "Karton- & Typenschild-Druck vor CNY-Werksschluss sichern — ohne auf Labor-PDFs zu warten",
    leadCopy:
      "im LOCKED_PRE_SHIPMENT-Modus (GTIN optional nachreichbar) inkl. CMYK K100 Vektor-EPS (0 0 0 1 setcmykcolor) & PDF-Druckbogen. Die $79 werden zu 100 % auf Ihr späteres $499 / $1.499 Jahres-Release angerechnet.",
  },
  V2_IMPORTER_GDPR_ZERO_COOKIE: {
    badge: "V2 · German Importer & Dealer GDPR Zero-Cookie Proof (EU-WEUR)",
    heading:
      "Deutscher Importeur- & Händler-Nachweis (Zero-Cookie DSGVO + EU-WEUR Datenresidenz) sofort sichern",
    leadCopy:
      "inkl. teilbarem EN/DE Importer-Readiness-Sheet (0 Tracking-Cookies auf /01/*, GS1 Modulo-10 Check) sowie CMYK K100 Vektor-EPS (0 0 0 1 setcmykcolor) & PDF-Druckbogen (GTIN optional; $79 zu 100 % anrechenbar).",
  },
  V3_ECOBACK_DE_CHANNEL_PERK: {
    badge: "V3 · EU-DPP QR Lock + getecoback.com German Buyer Showcase Perk",
    heading:
      "$79 CMYK K100 QR-Layout sichern & getecoback.com Deutscher Amortisations-Kanal vorbereiten",
    leadCopy:
      "unter Ihrer eigenen CNAME-Domain inkl. CMYK K100 Vektor-EPS (0 0 0 1 setcmykcolor) & PDF-Druckbogen (GTIN optional). Die $79 werden zu 100 % auf das Pro-Upgrade ($1.420 netto inkl. getecoback.com Siegel) angerechnet.",
  },
};

/**
 * Cookie-free human-intent telemetry beacon & conversion proof bar for `/scorecard/eu-audit/[domain]`:
 * - Zero cookies (`document.cookie` untouched), zero `localStorage`, zero PII.
 * - Filters automated headless sandboxes client-side and sends raw interaction proof
 *   (`webdriver`, `viewport_width`, `pointer_moves`, `scroll_pct`, `explicit_click`)
 *   for server-side verification in `POST /api/scorecard/intent-ping`.
 * - Provides 1-click zero-email-gate Sample CMYK K100 Preflight download (`0 0 0 1 setcmykcolor`),
 *   Escape Hatch `.zip` architecture inspection, and pre-filled `$79` `pre_cny` checkout CTA
 *   with WorldFirst / PingPong / Airwallex corporate virtual card & instant HK/EU Commercial Invoice copy.
 */
export function GtmScorecardActionsAndBeacon({
  domain,
  lock79Href,
  modelSku,
  ctaMicrocopyId = "V1_CNY_LOCK_NO_GTIN",
  stickyHook = null,
}: GtmScorecardActionsAndBeaconProps) {
  const [escapeHatchOpen, setEscapeHatchOpen] = useState(false);
  const activeVariant =
    CTA_79_MICROCOPY_VARIANTS[ctaMicrocopyId] ??
    CTA_79_MICROCOPY_VARIANTS.V1_CNY_LOCK_NO_GTIN;

  const pointerMovesRef = useRef(0);
  const maxScrollPctRef = useRef(0);
  const dwellElapsedRef = useRef(false);
  const sentEventsRef = useRef<Set<GtmIntentEventType>>(new Set());

  const fireIntentPing = useCallback(
    (eventType: GtmIntentEventType, explicitClick: boolean) => {
      if (typeof window === "undefined" || typeof navigator === "undefined") return;
      if (sentEventsRef.current.has(eventType)) return;

      const isWebdriver = Boolean(navigator.webdriver);
      const viewportWidth = window.innerWidth || 0;
      const pointerMoves = pointerMovesRef.current;
      const scrollPct = maxScrollPctRef.current;

      if (isWebdriver || viewportWidth <= 300) {
        return;
      }
      if (
        eventType === "HUMAN_DWELL_20S" &&
        pointerMoves < 3 &&
        scrollPct < 15
      ) {
        return;
      }

      sentEventsRef.current.add(eventType);

      if (eventType === "CHECKOUT_79_CLICK") {
        emitSiteReadyClientFunnelEvent({
          event: "sr_pricing_cta_clicked",
          auditedDomain: domain,
          tierUsd: 79,
          skuCode: "LOCK_79",
          pointerMoves,
          scrollPct,
          explicitClick: true,
        });
      } else {
        emitSiteReadyClientFunnelEvent({
          event: "sr_audit_engaged",
          auditedDomain: domain,
          engagementTrigger: eventType.toLowerCase(),
          pointerMoves,
          scrollPct,
          explicitClick,
        });
      }

      const payload = JSON.stringify({
        domain,
        event_type: eventType,
        webdriver: isWebdriver,
        viewport_width: viewportWidth,
        pointer_moves: pointerMoves,
        scroll_pct: scrollPct,
        explicit_click: explicitClick,
      });

      try {
        void fetch("/api/scorecard/intent-ping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          keepalive: true,
          credentials: "omit",
        }).catch(() => {
          // Non-blocking telemetry
        });
      } catch {
        // Non-blocking telemetry
      }
    },
    [domain]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const maybeFlushDwell = () => {
      if (!dwellElapsedRef.current) return;
      if (pointerMovesRef.current >= 3 || maxScrollPctRef.current >= 15) {
        fireIntentPing("HUMAN_DWELL_20S", false);
      }
    };

    const handlePointerMove = () => {
      pointerMovesRef.current = Math.min(pointerMovesRef.current + 1, 500);
      maybeFlushDwell();
    };

    const handleScroll = () => {
      const docEl = document.documentElement;
      const scrollable = Math.max(docEl.scrollHeight - window.innerHeight, 1);
      const pct = Math.min(
        100,
        Math.max(0, Math.round((window.scrollY / scrollable) * 100))
      );
      if (pct > maxScrollPctRef.current) {
        maxScrollPctRef.current = pct;
      }
      maybeFlushDwell();
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("scroll", handleScroll, { passive: true });

    const dwellTimer = window.setTimeout(() => {
      dwellElapsedRef.current = true;
      maybeFlushDwell();
    }, 20_000);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("scroll", handleScroll);
      window.clearTimeout(dwellTimer);
    };
  }, [fireIntentPing]);

  const samplePdfHref = `/api/scorecard/sample-cmyk?domain=${encodeURIComponent(domain)}&format=pdf`;
  const sampleEpsHref = `/api/scorecard/sample-cmyk?domain=${encodeURIComponent(domain)}&format=eps`;
  const demoDppHref = "/01/06291041500213/21/DEMO01";

  const handleToggleEscapeHatch = () => {
    const next = !escapeHatchOpen;
    setEscapeHatchOpen(next);
    if (next) {
      fireIntentPing("ESCAPE_HATCH_EXPAND", true);
    }
  };

  return (
    <div
      data-cta-microcopy-id={ctaMicrocopyId}
      data-sticky-hook={stickyHook ?? undefined}
      className="relative z-10 rounded-2xl border border-emerald-400/40 bg-slate-950/95 p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5 max-w-2xl">
          <span className="inline-block rounded-md bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-emerald-200">
            {activeVariant.badge}
          </span>
          <h3 className="text-base sm:text-lg font-bold text-white">
            {activeVariant.heading}
          </h3>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            Reservieren Sie Ihre unveränderliche GS1 Digital Link Route für{" "}
            <strong className="text-white">{modelSku}</strong>{" "}
            <span>{activeVariant.leadCopy}</span>
          </p>
        </div>

        <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-stretch sm:items-center gap-3 shrink-0">
          <a
            href={samplePdfHref}
            onClick={() => fireIntentPing("SAMPLE_CMYK_DOWNLOAD", true)}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-100 font-semibold px-4 py-3 text-xs sm:text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
          >
            <Download className="h-4 w-4 text-indigo-300 shrink-0" aria-hidden="true" />
            <span>1-Click Sample CMYK K100 Preflight (PDF)</span>
          </a>

          <Link
            href={lock79Href}
            onClick={() => fireIntentPing("CHECKOUT_79_CLICK", true)}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold px-5 py-3 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-200"
          >
            <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>$79 Pre-Shipment CMYK K100 QR Lock</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Exporter Virtual Card & Instant HK/EU Commercial Invoice Micro-Copy + Secondary Proof Links */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-t border-slate-800 pt-4 text-xs text-slate-300">
        <p className="flex items-start sm:items-center gap-2 leading-relaxed">
          <CreditCard className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
          <span>
            <strong className="text-white">Cross-Border Checkout Ready:</strong> Supports{" "}
            <strong className="text-emerald-200">
              WorldFirst, PingPong &amp; Airwallex corporate virtual cards
            </strong>{" "}
            (Visa / Mastercard) with{" "}
            <strong className="text-emerald-200">
              instant HK / EU Commercial Invoice
            </strong>{" "}
            generation &amp; zero email gate on pre-press CMYK samples.
          </span>
        </p>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <a
            href={sampleEpsHref}
            onClick={() => fireIntentPing("SAMPLE_CMYK_DOWNLOAD", true)}
            className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 underline underline-offset-4"
          >
            <span>Raw K100 .EPS Specimen</span>
          </a>

          <Link
            href={demoDppHref}
            onClick={() => fireIntentPing("PREVIEW_DPP_CLICK", true)}
            className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 underline underline-offset-4"
          >
            <span>Live Cookie-Free GS1 Demo</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>

          <button
            type="button"
            aria-expanded={escapeHatchOpen}
            aria-controls="escape-hatch-spec-panel"
            onClick={handleToggleEscapeHatch}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-slate-200 font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
          >
            <FileArchive className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            <span>Offline Worker .ZIP Escape Hatch</span>
            {escapeHatchOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {escapeHatchOpen && (
        <div
          id="escape-hatch-spec-panel"
          className="rounded-xl border border-slate-800 bg-slate-900/90 p-4 text-xs text-slate-200 space-y-2 leading-relaxed"
        >
          <p className="font-semibold text-white">
            Zero-Lock-In BYOC CNAME + Self-Custody Cloudflare Worker <code>.zip</code> Escape Hatch:
          </p>
          <p>
            Point <code>id.{domain}</code> via CNAME from day one. At any point during the 10-year
            statutory EU battery lifecycle, export a zero-dependency standalone{" "}
            <code>worker.js</code> + WCAG 2.2 AA HTML + GS1 <code>application/ld+json</code> +{" "}
            <code>/llms.txt</code> archive deployable directly to your own Cloudflare account in one
            command — ensuring physical battery QR codes printed before shipment never break.
          </p>
        </div>
      )}

      {/* 1-Line Boutique Agency / Multi-Brand Studio Note */}
      <p
        data-agency-multibrand-note="true"
        className="border-t border-slate-800/80 pt-3 text-[11px] sm:text-xs text-slate-300 leading-relaxed"
      >
        <strong className="text-indigo-200">Boutique Agency / Multi-Brand Studio?</strong> Manage up
        to 25 EU battery SKU lines &amp; dedicated client CNAME hostnames under the{" "}
        <Link
          href={`/eu-battery?domain=${encodeURIComponent(domain)}&tier=pro_1420`}
          className="text-emerald-300 hover:text-emerald-200 font-semibold underline underline-offset-4"
        >
          $1,420 Pro Multi-SKU BYOC Tier
        </Link>{" "}
        ($1,499/yr minus $79 QR Lock credit, incl. <code>getecoback.com</code> German directory
        verification).
      </p>
    </div>
  );
}
