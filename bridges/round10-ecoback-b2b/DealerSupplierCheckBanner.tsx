import * as React from "react";

/**
 * EcoBack DE — B2B Callout Banner für Solarteure, E-Bike-Händler & Importeure
 *
 * Architectural & Regulatory Invariants:
 * 1. 100% Pure TypeScript React SSR & Hydration component (zero Node built-ins, zero tracking cookies,
 *    zero external marketplace or third-party retailer links).
 * 2. WCAG 2.2 AA High-Contrast Markup:
 *    - Primary body text `#0F172A` on `#F0FDF4` (>= 14.8:1 contrast ratio).
 *    - Accent badge `#065F46` on `#DCFCE7` (>= 7.1:1 contrast ratio).
 *    - Primary CTA button `#FFFFFF` on `#065F46` (>= 7.34:1 contrast ratio) with >= 44px touch target.
 * 3. Direct UTM Attribution to SiteReady AI German Art. 41 Supplier BOM Workbench.
 */

export const DEALER_SUPPLIER_CHECK_HEADLINE_DE =
  "Für Solarteure, E-Bike-Händler & Importeure: Art. 41 EU-Batteriepass Lieferanten-BOM-Check (1–10 Marken kostenlos prüfen)" as const;

export const DEALER_SUPPLIER_CHECK_UTM_URL =
  "https://siteready.agiscorecard.com/de/lieferanten-batteriepass-check?utm_source=getecoback&utm_medium=b2b_banner&utm_campaign=art41_bom_check" as const;

export interface DealerSupplierCheckBannerProps {
  id?: string;
  compact?: boolean;
  className?: string;
}

export function DealerSupplierCheckBanner({
  id = "ecoback-b2b-art41-supplier-check",
  compact = false,
  className,
}: DealerSupplierCheckBannerProps = {}): React.ReactElement {
  const headingId = `${id}-heading`;

  return (
    <aside
      id={id}
      lang="de"
      aria-labelledby={headingId}
      className={className}
      style={{
        backgroundColor: "#F0FDF4",
        border: "2px solid #065F46",
        borderRadius: "16px",
        padding: compact ? "16px 18px" : "22px 24px",
        color: "#0F172A",
        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
        lineHeight: 1.5,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: compact ? "10px" : "14px",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignSelf: "flex-start",
            alignItems: "center",
            gap: "6px",
            backgroundColor: "#DCFCE7",
            color: "#065F46",
            border: "1px solid #065F46",
            borderRadius: "9999px",
            padding: "4px 12px",
            fontSize: "0.75rem",
            fontWeight: 700,
            letterSpacing: "0.02em",
          }}
        >
          <span>EU-Batterieverordnung (EU) 2023/1542 · Pflicht ab 18.02.2027</span>
        </div>

        <h2
          id={headingId}
          style={{
            margin: 0,
            fontSize: compact ? "1.05rem" : "1.2rem",
            fontWeight: 800,
            color: "#0F172A",
            lineHeight: 1.35,
          }}
        >
          {DEALER_SUPPLIER_CHECK_HEADLINE_DE}
        </h2>

        {!compact && (
          <p
            style={{
              margin: 0,
              fontSize: "0.925rem",
              color: "#1E293B",
            }}
          >
            Vermeiden Sie Zollstopps, Verkaufsverbote und §&nbsp;14-BFSG-Abmahnrisiken bei
            Heimspeichern (&gt;2&nbsp;kWh) und LMT-E-Bike-Akkus: Prüfen Sie Ihre Lieferanten-Stückliste
            vor Bestellfreigabe ohne Login und ohne serverseitigen E-Mail-Versand (§&nbsp;7 UWG-konform).
          </p>
        )}

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            marginTop: "2px",
          }}
        >
          <a
            href={DEALER_SUPPLIER_CHECK_UTM_URL}
            rel="noopener"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              minHeight: "44px",
              padding: "10px 18px",
              borderRadius: "10px",
              backgroundColor: "#065F46",
              color: "#FFFFFF",
              fontWeight: 700,
              fontSize: "0.9rem",
              textDecoration: "none",
            }}
          >
            Lieferanten-BOM jetzt kostenlos auf Art. 41 prüfen →
          </a>

          <span
            style={{
              fontSize: "0.78rem",
              color: "#334155",
            }}
          >
            Inkl. dreisprachiger PO-Anforderungsvorlage (DE / EN / ZH) &amp; PDF-Bestellzusatz
          </span>
        </div>
      </div>
    </aside>
  );
}

export default DealerSupplierCheckBanner;
