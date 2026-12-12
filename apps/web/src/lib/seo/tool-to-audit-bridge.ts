import React from "react";
import type { D1DatabaseLike } from "@/lib/dpp/runtime";
import type { LeadChannelAttributionRow } from "@/lib/gtm/queue-priority-and-activation";
import {
  BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
  WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
  checkMcpNegativeIcpInput,
} from "@/lib/seo/mcp-html-landing";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

/**
 * Round-10 Plan B Micro-Tool -> Personalized Storefront Audit & `$79 / $1,499` Conversion Bridge
 *
 * Designed for `gs1-battery-qr-checker` and `bfsg-statement-generator`:
 * 1. `recordMicrotoolSelfCheckIntent`: Validates SMB domain, blocks Negative ICP giants,
 *    and upserts `lead_channel_attribution` (`first_touch_channel = COALESCE(existing, 'PLAN_B_MICROTOOL')`,
 *    `last_touch_channel = 'PLAN_B_MICROTOOL'`, `tool_self_check_count += 1`, `priority_score += 35`).
 * 2. `buildMicrotoolToAuditBridgePayload`: Produces `/scorecard/eu-audit/<domain>?ref=free_microtool&tool=<toolSource>`
 *    with AI Shopping Agent (ChatGPT / Perplexity / Shopify UCP) structured battery spec-visibility copy.
 * 3. `ToolToAuditBridgeCard`: Server-compatible React component built strictly via `React.createElement`
 *    (zero raw JSX syntax in `.ts`) ready to drop into micro-tool pages.
 */

export const PLAN_B_MICROTOOL_SOURCES = [
  "gs1-battery-qr-checker",
  "bfsg-statement-generator",
] as const;

export type PlanBMicrotoolSource = (typeof PLAN_B_MICROTOOL_SOURCES)[number];

export const MICROTOOL_SELF_CHECK_PRIORITY_DELTA = 35;

export interface RecordMicrotoolSelfCheckParams {
  domain: string;
  toolSlug: PlanBMicrotoolSource | string;
  nowIso?: string;
}

export type RecordMicrotoolSelfCheckResult =
  | {
      ok: true;
      recorded: true;
      code: "RECORDED";
      domain: string;
      tool_slug: string;
      attribution: LeadChannelAttributionRow;
    }
  | {
      ok: false;
      recorded: false;
      code: "NEGATIVE_ICP_EXCLUDED" | "INVALID_DOMAIN" | "INVALID_TOOL_SLUG";
      domain: string | null;
      tool_slug: string;
      reason: string;
    };

function sanitizeToolSourceSlug(raw: string): string | null {
  const cleaned = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Validates SMB domain, unconditionally blocks Negative ICP enterprise giants,
 * and upserts `lead_channel_attribution` with Plan B self-check intent (+35 priority).
 */
export async function recordMicrotoolSelfCheckIntent(
  db: D1DatabaseLike,
  params: RecordMicrotoolSelfCheckParams
): Promise<RecordMicrotoolSelfCheckResult> {
  const safeToolSlug = sanitizeToolSourceSlug(params.toolSlug);
  if (!safeToolSlug) {
    return {
      ok: false,
      recorded: false,
      code: "INVALID_TOOL_SLUG",
      domain: null,
      tool_slug: String(params.toolSlug ?? ""),
      reason: "Micro-tool slug must be a non-empty identifier.",
    };
  }

  const rawDomain = (params.domain ?? "").trim();
  if (!rawDomain) {
    return {
      ok: false,
      recorded: false,
      code: "INVALID_DOMAIN",
      domain: null,
      tool_slug: safeToolSlug,
      reason: "A valid public SMB storefront domain is required.",
    };
  }

  const icpPrecheck = checkMcpNegativeIcpInput(rawDomain);
  if (icpPrecheck.excluded) {
    return {
      ok: false,
      recorded: false,
      code: "NEGATIVE_ICP_EXCLUDED",
      domain: null,
      tool_slug: safeToolSlug,
      reason:
        icpPrecheck.reason ??
        "Enterprise domain excluded under SiteReady AI Negative ICP Mandate.",
    };
  }

  const normalizedDomain = normalizeDomainSlug(rawDomain);
  if (!normalizedDomain) {
    return {
      ok: false,
      recorded: false,
      code: "INVALID_DOMAIN",
      domain: null,
      tool_slug: safeToolSlug,
      reason: "Malformed storefront domain; enter a public domain such as store-example.de.",
    };
  }

  const normalizedIcpCheck = checkMcpNegativeIcpInput(normalizedDomain);
  if (normalizedIcpCheck.excluded) {
    return {
      ok: false,
      recorded: false,
      code: "NEGATIVE_ICP_EXCLUDED",
      domain: null,
      tool_slug: safeToolSlug,
      reason:
        normalizedIcpCheck.reason ??
        "Enterprise domain excluded under SiteReady AI Negative ICP Mandate.",
    };
  }

  const nowIso = params.nowIso ?? new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO lead_channel_attribution (
        domain,
        first_touch_channel,
        last_touch_channel,
        priority_score,
        importer_check_count,
        tool_self_check_count,
        paid_79_activated_at,
        onboarding_48h_nudged,
        updated_at
      ) VALUES (?, 'PLAN_B_MICROTOOL', 'PLAN_B_MICROTOOL', ?, 0, 1, NULL, 0, ?)
      ON CONFLICT(domain) DO UPDATE SET
        first_touch_channel = COALESCE(lead_channel_attribution.first_touch_channel, 'PLAN_B_MICROTOOL'),
        last_touch_channel = 'PLAN_B_MICROTOOL',
        tool_self_check_count = COALESCE(lead_channel_attribution.tool_self_check_count, 0) + 1,
        priority_score = COALESCE(lead_channel_attribution.priority_score, 0) + ?,
        updated_at = excluded.updated_at`
    )
    .bind(
      normalizedDomain,
      MICROTOOL_SELF_CHECK_PRIORITY_DELTA,
      nowIso,
      MICROTOOL_SELF_CHECK_PRIORITY_DELTA
    )
    .run();

  const row = await db
    .prepare("SELECT * FROM lead_channel_attribution WHERE domain = ? LIMIT 1")
    .bind(normalizedDomain)
    .first<LeadChannelAttributionRow>();

  const persisted: LeadChannelAttributionRow = row ?? {
    domain: normalizedDomain,
    first_touch_channel: "PLAN_B_MICROTOOL",
    last_touch_channel: "PLAN_B_MICROTOOL",
    priority_score: MICROTOOL_SELF_CHECK_PRIORITY_DELTA,
    importer_check_count: 0,
    tool_self_check_count: 1,
    edge_lite_snapshot_json: null,
    paid_79_activated_at: null,
    onboarding_48h_nudged: 0,
    upgrade_nonce: null,
    updated_at: nowIso,
  };

  return {
    ok: true,
    recorded: true,
    code: "RECORDED",
    domain: normalizedDomain,
    tool_slug: safeToolSlug,
    attribution: persisted,
  };
}

export interface BuildMicrotoolToAuditBridgeParams {
  domain?: string | null;
  toolSource: PlanBMicrotoolSource | string;
  locale?: "en" | "de";
  siteOrigin?: string;
}

export interface MicrotoolToAuditBridgePayload {
  toolSource: string;
  locale: "en" | "de";
  normalizedDomain: string | null;
  isNegativeIcpExcluded: boolean;
  negativeIcpReason: string | null;
  auditPath: string | null;
  auditUrl: string | null;
  lock79WorkspacePath: string | null;
  pro1499WorkspacePath: string | null;
  headline: string;
  subheadline: string;
  aiShoppingAgentTeaser: string;
  ctaLabel: string;
  lock79OfferBadge: string;
  pro1499OfferBadge: string;
  legalDisclaimer: string;
}

/**
 * Builds the personalized `/scorecard/eu-audit/<domain>?ref=free_microtool&tool=<toolSource>`
 * conversion bridge payload with AI Shopping Agent (ChatGPT / Perplexity / UCP) visibility framing.
 */
export function buildMicrotoolToAuditBridgePayload(
  params: BuildMicrotoolToAuditBridgeParams
): MicrotoolToAuditBridgePayload {
  const locale = params.locale === "de" ? "de" : "en";
  const toolSource =
    sanitizeToolSourceSlug(params.toolSource) ?? "gs1-battery-qr-checker";
  const origin = (params.siteOrigin?.trim() || DEFAULT_SITE_ORIGIN).replace(
    /\/+$/,
    ""
  );
  const rawDomain = (params.domain ?? "").trim();

  if (rawDomain.length > 0) {
    const icpCheck = checkMcpNegativeIcpInput(rawDomain);
    if (icpCheck.excluded) {
      return {
        toolSource,
        locale,
        normalizedDomain: null,
        isNegativeIcpExcluded: true,
        negativeIcpReason:
          icpCheck.reason ??
          "Enterprise domain excluded under SiteReady AI Negative ICP Mandate.",
        auditPath: null,
        auditUrl: null,
        lock79WorkspacePath: null,
        pro1499WorkspacePath: null,
        headline:
          locale === "de"
            ? "Nur für unabhängige KMU- & D2C-Marken verfügbar"
            : "Exclusively Built for Independent SMB & Mid-Market D2C Brands",
        subheadline:
          locale === "de"
            ? "Börsennotierte Großkonzerne und Tier-1-Enterprise-Hersteller liegen außerhalb unseres KMU-Fokus."
            : "Tier-1 listed enterprises are excluded under our SMB-focused scope mandate.",
        aiShoppingAgentTeaser:
          locale === "de"
            ? "Geben Sie eine unabhängige Shopify-, WooCommerce- oder .de/.eu-Markendomain ein."
            : "Enter an independent Shopify, WooCommerce, or .de/.eu D2C storefront domain.",
        ctaLabel:
          locale === "de" ? "KMU-Domain prüfen" : "Check an SMB Storefront",
        lock79OfferBadge: "$79 Pre-Shipment CMYK K100 QR Lock (100% credited)",
        pro1499OfferBadge:
          "$1,499/yr Multi-SKU Pro + Agentic Catalog Syndication",
        legalDisclaimer: `${WCAG_COVERAGE_AND_LEGAL_DISCLAIMER} ${BYOC_LIABILITY_BOUNDARY_DISCLOSURE}`,
      };
    }
  }

  const normalizedDomain = rawDomain ? normalizeDomainSlug(rawDomain) : null;
  const encodedTool = encodeURIComponent(toolSource);

  const auditPath = normalizedDomain
    ? `/scorecard/eu-audit/${encodeURIComponent(normalizedDomain)}?ref=free_microtool&tool=${encodedTool}`
    : `/scorecard/eu-audit?ref=free_microtool&tool=${encodedTool}`;

  const auditUrl = `${origin}${auditPath}`;

  const domainQuery = normalizedDomain
    ? `&domain=${encodeURIComponent(normalizedDomain)}`
    : "";
  const lock79WorkspacePath = `/workspace?sku=LOCK_79${domainQuery}&ref=free_microtool&tool=${encodedTool}`;
  const pro1499WorkspacePath = `/workspace?sku=PRO_1499${domainQuery}&ref=free_microtool&tool=${encodedTool}`;

  const targetLabel = normalizedDomain ?? (locale === "de" ? "Ihren Shop" : "your storefront");

  const isGs1Tool = toolSource === "gs1-battery-qr-checker";

  const headline =
    locale === "de"
      ? `Vollständiger EU-Batteriepass & §14-BFSG-Audit für ${targetLabel}`
      : `Run Your Personalized EU Battery DPP & §14 BFSG Storefront Audit for ${targetLabel}`;

  const subheadline = isGs1Tool
    ? locale === "de"
      ? "Ihr GS1-QR-Syntaxcheck ist Schritt 1 — prüfen Sie jetzt Live-BFSG-Barrieren, ungetaggte PDF-Handbücher und permanente /p/<brand>/<sku>-Druckrouten ohne DNS-Aufwand."
      : "Your GS1 QR syntax check is step 1 — now verify live §14 BFSG gaps, untagged PDF manuals, and permanent /p/<brand>/<sku> CMYK K100 print routes with zero IT DNS setup."
    : locale === "de"
      ? "Eine statische Erklärung allein schützt nicht vor Abmahnungen, wenn Live-DOM, Cookie-Fokusfallen und Batterie-Produktdaten auf Ihrer Domain abweichen."
      : "A static statement alone breaks down if live DOM barriers, untagged PDFs, or missing Regulation (EU) 2023/1542 battery disclosures remain on your product pages.";

  const aiShoppingAgentTeaser =
    locale === "de"
      ? "KI-Kaufagenten (ChatGPT Shopping, Perplexity & Shopify UCP) filtern E-Bikes und Balkonkraftwerke nach maschinenlesbaren Spezifikationen (rated_energy_kwh, LiFePO4-Chemie, VDE-AR-N 4105 & verifizierter EU-DPP-URI) — unstrukturierte PDF-Datenblätter werden übersprungen."
      : "AI Shopping Agents (ChatGPT Shopping, Perplexity & Shopify UCP) rank EU e-bikes and >2kWh storage by structured machine-verifiable specs (rated_energy_kwh, cell chemistry, VDE-AR-N 4105 & EU Battery DPP URI) — skipping storefronts trapped in unstructured PDFs.";

  const ctaLabel = normalizedDomain
    ? locale === "de"
      ? `Live-Audit für ${normalizedDomain} öffnen`
      : `Open Personalized Storefront Audit for ${normalizedDomain}`
    : locale === "de"
      ? "Kostenlosen Storefront-Audit starten"
      : "Launch Personalized EU Storefront Audit";

  return {
    toolSource,
    locale,
    normalizedDomain,
    isNegativeIcpExcluded: false,
    negativeIcpReason: null,
    auditPath,
    auditUrl,
    lock79WorkspacePath,
    pro1499WorkspacePath,
    headline,
    subheadline,
    aiShoppingAgentTeaser,
    ctaLabel,
    lock79OfferBadge:
      locale === "de"
        ? "$79 Pre-Shipment CMYK K100 QR-Lock (100 % anrechenbar, kein DNS nötig)"
        : "$79 Pre-Shipment CMYK K100 QR Lock (100% credited · CNAME optional)",
    pro1499OfferBadge:
      locale === "de"
        ? "$1.499/Jahr Multi-SKU Pro (25 Linien + Agentic Catalog + 60s Drop-In Block)"
        : "$1,499/yr Multi-SKU Pro (25 SKU lines + Agentic Catalog + 60s Store Block)",
    legalDisclaimer: `${WCAG_COVERAGE_AND_LEGAL_DISCLAIMER} ${BYOC_LIABILITY_BOUNDARY_DISCLOSURE}`,
  };
}

export interface ToolToAuditBridgeCardProps {
  domain?: string | null;
  toolSource: PlanBMicrotoolSource | string;
  locale?: "en" | "de";
  siteOrigin?: string;
  className?: string;
}

/**
 * Server-compatible React UI component compiled strictly via `React.createElement`
 * (zero raw JSX in `.ts`) for direct inclusion inside Plan B micro-tool pages.
 */
export function ToolToAuditBridgeCard(
  props: ToolToAuditBridgeCardProps
): React.ReactElement {
  const payload = buildMicrotoolToAuditBridgePayload({
    domain: props.domain,
    toolSource: props.toolSource,
    locale: props.locale,
    siteOrigin: props.siteOrigin,
  });

  const outerClassName = [
    "rounded-xl border border-emerald-800/30 bg-white p-6 text-slate-900 shadow-sm",
    props.className ?? "",
  ]
    .join(" ")
    .trim();

  if (payload.isNegativeIcpExcluded) {
    return React.createElement(
      "aside",
      {
        className: outerClassName,
        "aria-label": payload.headline,
        "data-bridge-status": "negative-icp-excluded",
      },
      React.createElement(
        "h2",
        { className: "text-lg font-bold text-slate-900" },
        payload.headline
      ),
      React.createElement(
        "p",
        { className: "mt-2 text-sm text-slate-700" },
        payload.negativeIcpReason ?? payload.subheadline
      )
    );
  }

  return React.createElement(
    "aside",
    {
      className: outerClassName,
      "aria-label": payload.headline,
      "data-bridge-tool": payload.toolSource,
      "data-bridge-domain": payload.normalizedDomain ?? "",
    },
    React.createElement(
      "div",
      {
        className:
          "inline-flex items-center rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-900 border border-emerald-700/30",
      },
      payload.locale === "de"
        ? "Nächster Schritt: Live-Shop & KI-Agenten-Sichtbarkeit"
        : "Next Step: Live Storefront & AI Agent Spec Visibility"
    ),
    React.createElement(
      "h2",
      { className: "mt-3 text-xl font-bold text-slate-900" },
      payload.headline
    ),
    React.createElement(
      "p",
      { className: "mt-2 text-sm leading-relaxed text-slate-700" },
      payload.subheadline
    ),
    React.createElement(
      "div",
      {
        className:
          "mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-800",
      },
      React.createElement(
        "strong",
        { className: "font-semibold text-slate-900" },
        "ChatGPT / Perplexity / UCP Agentic Feed: "
      ),
      payload.aiShoppingAgentTeaser
    ),
    React.createElement(
      "div",
      { className: "mt-5 flex flex-wrap items-center gap-3" },
      React.createElement(
        "a",
        {
          href: payload.auditPath ?? "/scorecard/eu-audit",
          className:
            "inline-flex min-h-[44px] items-center justify-center rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white underline-offset-2 hover:bg-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700",
        },
        payload.ctaLabel
      ),
      payload.lock79WorkspacePath
        ? React.createElement(
            "a",
            {
              href: payload.lock79WorkspacePath,
              className:
                "inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-400 bg-white px-4 py-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700",
            },
            payload.lock79OfferBadge
          )
        : null,
      payload.pro1499WorkspacePath
        ? React.createElement(
            "a",
            {
              href: payload.pro1499WorkspacePath,
              className:
                "inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700",
            },
            payload.pro1499OfferBadge
          )
        : null
    ),
    React.createElement(
      "p",
      { className: "mt-4 text-[11px] leading-relaxed text-slate-600" },
      payload.legalDisclaimer
    )
  );
}
