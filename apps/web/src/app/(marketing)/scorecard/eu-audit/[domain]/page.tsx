import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCode2,
  Lock,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  COO_HOOK_KEYS,
  CTA_79_MICROCOPY_IDS,
  type CooHookKey,
  type Cta79MicrocopyId,
  DEFAULT_GTM_OPS_CONFIG,
  GTM_OPS_CONFIG_KV_KEY,
  getGtmOpsConfigSnapshot,
} from "@/lib/gtm/ops-mutation-bounds";
import {
  type EdgeInstantLiteAuditSnapshot,
  type LeadAttributionChannel,
  runEdgeInstantLiteAudit,
} from "@/lib/seo/edge-instant-lite-auditor";
import { getSiteOrigin, normalizeDomainSlug } from "@/lib/site-config";
import { GtmScorecardActionsAndBeacon } from "./GtmScorecardActionsAndBeacon";
import {
  type SyncedGtmLeadAuditRow,
  applySyncedGtmAuditSnapshot,
  buildThreeCutSmbDiagnostic,
  checkEnterpriseScopeSync,
} from "./eu-audit-model";

export const dynamic = "force-dynamic";

type RouteParams = Promise<{ domain: string }>;
type RouteSearchParams = Promise<Record<string, string | string[] | undefined>>;

async function isDomainPubliclyOptedOut(domain: string): Promise<boolean> {
  if (!domain) return false;
  try {
    const env = await resolveDppEnv();
    const row = await env.DB_EU.prepare(
      "SELECT domain FROM gtm_public_optouts WHERE domain = ? LIMIT 1"
    )
      .bind(domain)
      .first<{ domain: string }>()
      .catch(() => null);
    return Boolean(row?.domain);
  } catch {
    return false;
  }
}

export async function generateMetadata({
  params,
}: {
  params: RouteParams;
}): Promise<Metadata> {
  const { domain: rawDomain } = await params;
  const enterpriseCheck = checkEnterpriseScopeSync(rawDomain);
  if (enterpriseCheck.outOfScope) {
    return {
      title: "Enterprise Out-of-Scope — Agile SMB & Mid-Market EU DPP Focus",
      description:
        "SiteReady AI serves agile SMB and Mid-Market EU-exporting D2C brands and OEMs. Tier-1 listed and unicorn enterprises are excluded from public diagnostic audits.",
      robots: { index: false, follow: false },
    };
  }

  const domain = normalizeDomainSlug(rawDomain) || "Ungültige Domain";
  const optedOut = normalizeDomainSlug(rawDomain)
    ? await isDomainPubliclyOptedOut(domain)
    : false;
  const canonicalPath = `/scorecard/eu-audit/${encodeURIComponent(domain)}`;

  return {
    title: `${domain} — 3-Cut EU Battery DPP (VO 2023/1542), BFSG & llms.txt Diagnose`,
    description: `Technische 3-Cut Compliance-Vorschau für ${domain}: BFSG / WCAG 2.2 AA Storefront-Check, VO (EU) 2023/1542 Batteriepass-Lückenanalyse & llms.txt v2.1 KI-Sichtbarkeit.`,
    alternates: {
      canonical: `${getSiteOrigin()}${canonicalPath}`,
    },
    ...(optedOut ? { robots: { index: false, follow: false } } : {}),
  };
}

function EnterpriseOutOfScopeNotice({
  rawDomain,
  reason,
}: {
  rawDomain: string;
  reason: string;
}) {
  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <SiteHeader />
      <main className="flex-1 mx-auto w-full max-w-4xl px-6 py-14 space-y-8">
        <section
          aria-labelledby="enterprise-exclusion-heading"
          className="rounded-2xl border border-amber-500/40 bg-slate-900/90 p-8 space-y-5"
        >
          <div className="inline-flex items-center gap-2 rounded-full bg-amber-500/15 border border-amber-400/30 px-3.5 py-1 text-xs font-semibold text-amber-200">
            <ShieldAlert className="h-4 w-4 text-amber-300" aria-hidden="true" />
            Negative ICP Governance · Zero Enterprise Scan Executed
          </div>

          <h1
            id="enterprise-exclusion-heading"
            className="text-2xl sm:text-3xl font-bold text-white tracking-tight"
          >
            Enterprise Out-of-Scope — SiteReady AI serves agile SMB &amp; Mid-Market EU exporters
          </h1>

          <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
            Die angefragte Zieladresse (<code className="text-amber-200">{rawDomain}</code>) wurde
            vor jedem Netzwerkzugriff deterministisch abgelehnt. SiteReady AI führt keine Audits
            für börsennotierte Großkonzerne, Tier-1-Unicorns oder Enterprise-Plattformen durch.
          </p>

          <p className="text-xs text-slate-300 bg-slate-950/80 border border-slate-800 rounded-xl p-4">
            <strong className="text-white">Ausschlussgrund:</strong> {reason}
          </p>

          <div className="pt-2 flex flex-wrap items-center gap-4">
            <Link
              href="/pricing"
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-slate-950 font-semibold px-5 py-2.5 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300"
            >
              SMB &amp; D2C Tarife ansehen
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-100 font-medium px-5 py-2.5 text-sm transition"
            >
              Zurück zum kostenlosen SMB-Scanner
            </Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

const STICKY_HOOK_HERO_COPY: Record<
  CooHookKey,
  { pill: string; headline: string; body: string }
> = {
  cny_print: {
    pill: "Pre-CNY Print-House Lock · VO (EU) 2023/1542 Stichtag 18.02.2027",
    headline:
      "Karton- & Typenschild-Druckfenster vor CNY-Werksschluss sichern (ohne 14-stellige GTIN heute)",
    body: "Reservieren Sie Ihre unveränderliche eigene GS1 Digital Link CNAME-Route inkl. DeviceCMYK K100 Vektor-EPS (0 0 0 1 setcmykcolor) vor der Druckabgabe — Labor- & CO2-PDFs können während der Seefracht nachgereicht werden.",
  },
  bfsg_risk: {
    pill: "Akuter Doppel-Befund · Deutsches BFSG (WCAG 2.2 AA), Overlay-Ersatz & EU-Batterie-QR",
    headline:
      "Ineffektive $490–$1.490/Jahr Overlay-Widgets ablösen & BFSG / EU-Batterie-Compliance nativ schließen",
    body: "Unten sehen Sie den Safe-Harbor BFSG / WCAG 2.2 AA Storefront-Befund, die Overlay-Widget-Prüfung (accessiBe / UserWay / EqualWeb) sowie fehlende VO (EU) 2023/1542 Pflichtfelder — sichern Sie Ihre Cookie-freie EU-WEUR GS1-Route unter eigener Domain.",
  },
  ecoback_de: {
    pill: "Deutscher Käufer-Kanal · getecoback.com Stromtarif-Rechner & EU-DPP Feed",
    headline:
      "Verifiziertes EU-DPP Datenblatt als objektiver Vertrauensanker im deutschen Amortisationsrechner",
    body: "Reservieren Sie heute Ihr $79 CMYK K100 QR-Layout (100 % anrechenbar) und aktivieren Sie mit dem Pro-Release das Siegel „EU-DPP Datenblatt Verifiziert“ direkt in der deutschen Amortisationsvorschau auf getecoback.com.",
  },
};

function resolveStickyHookParam(
  query: Record<string, string | string[] | undefined> | undefined
): CooHookKey | null {
  const raw = query?.h ?? query?.hook;
  const candidate = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  if (candidate && (COO_HOOK_KEYS as readonly string[]).includes(candidate)) {
    return candidate as CooHookKey;
  }
  return null;
}

interface StorefrontLitigationAuditEdgeRow {
  domain: string;
  bfsg_sec14_annex3_missing_fields_json: string;
  untagged_pdf_urls_json: string;
  reflow_320px_overflow: number;
  cookie_modal_focus_trap: number;
  vde_4105_plug_play_risk_claims_json: string;
  evidence_sha256: string;
  audited_at: string;
}

interface ParsedLitigationEvidenceSummary {
  missingBfsgClauses: string[];
  untaggedPdfUrls: string[];
  reflow320pxOverflow: boolean;
  cookieModalFocusTrap: boolean;
  vde4105RiskClaims: Array<{ summary?: string; matched_power?: string; matched_claim?: string }>;
  evidenceSha256: string;
  auditedAt: string;
}

function parseLitigationEvidenceSummary(
  litigationRow: StorefrontLitigationAuditEdgeRow | null,
  syncedSnapshotJson: string | null | undefined
): ParsedLitigationEvidenceSummary | null {
  const safeParseArray = <T,>(raw: unknown): T[] => {
    if (Array.isArray(raw)) return raw as T[];
    if (typeof raw === "string" && raw.trim()) {
      try {
        const p = JSON.parse(raw);
        return Array.isArray(p) ? (p as T[]) : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  if (litigationRow && litigationRow.evidence_sha256) {
    return {
      missingBfsgClauses: safeParseArray<string>(
        litigationRow.bfsg_sec14_annex3_missing_fields_json
      ),
      untaggedPdfUrls: safeParseArray<string>(litigationRow.untagged_pdf_urls_json),
      reflow320pxOverflow: Boolean(litigationRow.reflow_320px_overflow),
      cookieModalFocusTrap: Boolean(litigationRow.cookie_modal_focus_trap),
      vde4105RiskClaims: safeParseArray(litigationRow.vde_4105_plug_play_risk_claims_json),
      evidenceSha256: litigationRow.evidence_sha256,
      auditedAt: litigationRow.audited_at,
    };
  }

  if (typeof syncedSnapshotJson === "string" && syncedSnapshotJson.trim().length > 2) {
    try {
      const snap = JSON.parse(syncedSnapshotJson) as Record<string, unknown>;
      const embedded = (snap.german_litigation_audit ?? snap.storefront_litigation_audit) as
        | Record<string, unknown>
        | undefined;
      if (embedded && typeof embedded === "object" && typeof embedded.evidence_sha256 === "string") {
        return {
          missingBfsgClauses: safeParseArray<string>(
            embedded.bfsg_sec14_annex3_missing_fields ??
              embedded.bfsg_sec14_annex3_missing_fields_json
          ),
          untaggedPdfUrls: safeParseArray<string>(
            embedded.untagged_pdf_urls ?? embedded.untagged_pdf_urls_json
          ),
          reflow320pxOverflow: Boolean(embedded.reflow_320px_overflow),
          cookieModalFocusTrap: Boolean(embedded.cookie_modal_focus_trap),
          vde4105RiskClaims: safeParseArray(
            embedded.vde_4105_plug_play_risk_claims ??
              embedded.vde_4105_plug_play_risk_claims_json
          ),
          evidenceSha256: embedded.evidence_sha256,
          auditedAt:
            typeof embedded.audited_at === "string" ? embedded.audited_at : new Date().toISOString(),
        };
      }
    } catch {
      // ignore malformed snapshot
    }
  }

  return null;
}

async function loadScorecardEdgeContext(domain: string): Promise<{
  syncedGtmRow: SyncedGtmLeadAuditRow | null;
  litigationRow: StorefrontLitigationAuditEdgeRow | null;
  ctaMicrocopyId: Cta79MicrocopyId;
  optedOut: boolean;
}> {
  let syncedGtmRow: SyncedGtmLeadAuditRow | null = null;
  let litigationRow: StorefrontLitigationAuditEdgeRow | null = null;
  let ctaMicrocopyId: Cta79MicrocopyId = DEFAULT_GTM_OPS_CONFIG.cta_79_microcopy_id;
  let optedOut = false;

  try {
    const env = await resolveDppEnv();
    const [leadRow, optoutRow, litRow, cachedConfigJson] = await Promise.all([
      env.DB_EU.prepare(
        "SELECT domain, brand_name, flagship_sku, sub_vertical, wcag_critical_count, audit_snapshot_json FROM gtm_leads WHERE domain = ?"
      )
        .bind(domain)
        .first<SyncedGtmLeadAuditRow>()
        .catch(() => null),
      env.DB_EU.prepare(
        "SELECT domain FROM gtm_public_optouts WHERE domain = ? LIMIT 1"
      )
        .bind(domain)
        .first<{ domain: string }>()
        .catch(() => null),
      env.DB_EU.prepare(
        "SELECT * FROM storefront_litigation_audits WHERE domain = ? LIMIT 1"
      )
        .bind(domain)
        .first<StorefrontLitigationAuditEdgeRow>()
        .catch(() => null),
      env.KV_LICENSES.get(GTM_OPS_CONFIG_KV_KEY).catch(() => null),
    ]);

    syncedGtmRow = leadRow ?? null;
    litigationRow = litRow ?? null;
    optedOut = Boolean(optoutRow?.domain);

    if (cachedConfigJson) {
      try {
        const parsed = JSON.parse(cachedConfigJson) as { cta_79_microcopy_id?: unknown };
        if (
          typeof parsed?.cta_79_microcopy_id === "string" &&
          (CTA_79_MICROCOPY_IDS as readonly string[]).includes(parsed.cta_79_microcopy_id)
        ) {
          ctaMicrocopyId = parsed.cta_79_microcopy_id as Cta79MicrocopyId;
          return { syncedGtmRow, litigationRow, ctaMicrocopyId, optedOut };
        }
      } catch {
        // fall back to D1 snapshot
      }
    }

    const dbConfig = await getGtmOpsConfigSnapshot(env.DB_EU).catch(() => null);
    if (dbConfig?.cta_79_microcopy_id) {
      ctaMicrocopyId = dbConfig.cta_79_microcopy_id;
    }
  } catch {
    // Graceful fallback when bindings are unavailable
  }

  return { syncedGtmRow, litigationRow, ctaMicrocopyId, optedOut };
}

export default async function EuSmbAuditScorecardPage({
  params,
  searchParams,
}: {
  params: RouteParams;
  searchParams?: RouteSearchParams;
}) {
  const { domain: rawDomain } = await params;

  // 1. Immediate <1ms synchronous Enterprise Denylist check BEFORE any outbound scan!
  const syncEnterpriseCheck = checkEnterpriseScopeSync(rawDomain);
  if (syncEnterpriseCheck.outOfScope) {
    return (
      <EnterpriseOutOfScopeNotice
        rawDomain={rawDomain}
        reason={
          syncEnterpriseCheck.reason ??
          "Excluded Tier-1 enterprise brand under SiteReady AI Negative ICP Mandate."
        }
      />
    );
  }

  const domain = normalizeDomainSlug(rawDomain);
  if (!domain) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
        <SiteHeader />
        <main className="flex-1 mx-auto w-full max-w-4xl px-6 py-12">
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-6 flex items-start gap-3 text-rose-100"
          >
            <XCircle className="h-5 w-5 text-rose-300 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-2">
              <h1 className="text-xl font-bold text-white">Ungültige Domain-Kennung</h1>
              <p className="text-sm text-rose-100">
                Bitte geben Sie eine gültige öffentliche SMB-Shop-Domain an (z. B.{" "}
                <code>rhein-pedelec-manufaktur.de</code>).
              </p>
              <Link href="/" className="inline-block text-sm text-indigo-300 underline">
                Zurück zur Startseite
              </Link>
            </div>
          </div>
        </main>
        <SiteFooter />
      </div>
    );
  }

  const [edgeCtx, resolvedQuery] = await Promise.all([
    loadScorecardEdgeContext(domain),
    searchParams ? searchParams.catch(() => undefined) : Promise.resolve(undefined),
  ]);
  const { syncedGtmRow, litigationRow, ctaMicrocopyId, optedOut } = edgeCtx;
  let litigationEvidence = parseLitigationEvidenceSummary(
    litigationRow,
    syncedGtmRow?.audit_snapshot_json
  );
  const stickyHook = resolveStickyHookParam(resolvedQuery);
  const stickyHeroCopy = stickyHook ? STICKY_HOOK_HERO_COPY[stickyHook] : null;

  const rawRefParam = resolvedQuery?.ref;
  const referralRef = (Array.isArray(rawRefParam) ? rawRefParam[0] : rawRefParam)
    ?.trim()
    .toLowerCase();
  const referralChannel: LeadAttributionChannel | null =
    referralRef === "eu_importer_mandate"
      ? "PLAN_C_IMPORTER"
      : referralRef === "storefront_badge"
        ? "PLAN_D_ECOSYSTEM"
        : referralRef === "free_microtool"
          ? "PLAN_B_MICROTOOL"
          : null;

  const hasSyncedSnapshot = Boolean(
    typeof syncedGtmRow?.audit_snapshot_json === "string" &&
      syncedGtmRow.audit_snapshot_json.trim().length > 2
  );

  let edgeLiteSnapshot: EdgeInstantLiteAuditSnapshot | null = null;
  if (!litigationEvidence || referralChannel) {
    try {
      const env = await resolveDppEnv();
      edgeLiteSnapshot = await runEdgeInstantLiteAudit(domain, {
        db: env.DB_EU,
        channel: referralChannel ?? "PLAN_A_OUTBOUND",
      });
      if (!litigationEvidence && edgeLiteSnapshot) {
        litigationEvidence = {
          missingBfsgClauses: edgeLiteSnapshot.bfsg_sec14_missing_signals,
          untaggedPdfUrls: edgeLiteSnapshot.linked_pdf_urls,
          reflow320pxOverflow: false,
          cookieModalFocusTrap: false,
          vde4105RiskClaims: edgeLiteSnapshot.vde_4105_risk_claims.map((claim) => ({
            summary: claim,
          })),
          evidenceSha256: `edge-lite-${edgeLiteSnapshot.fetch_status.toLowerCase()}`,
          auditedAt: edgeLiteSnapshot.audited_at,
        };
      }
    } catch {
      // Non-blocking fallback when offline or unbound
    }
  }

  const { enterpriseBlocked, diagnostic: baseDiagnostic } = await buildThreeCutSmbDiagnostic(
    domain,
    { skipLiveFetch: hasSyncedSnapshot }
  );

  if (enterpriseBlocked?.outOfScope || !baseDiagnostic) {
    return (
      <EnterpriseOutOfScopeNotice
        rawDomain={domain}
        reason={
          enterpriseBlocked?.reason ??
          "Publicly listed or multinational enterprise detected during HTML pre-flight."
        }
      />
    );
  }

  const querySkuRaw = resolvedQuery?.sku;
  const querySkuOverride = Array.isArray(querySkuRaw) ? querySkuRaw[0] : querySkuRaw;
  const diagnostic = applySyncedGtmAuditSnapshot(
    baseDiagnostic,
    syncedGtmRow,
    querySkuOverride
  );
  const hookAppendedHref = stickyHook
    ? `${diagnostic.lock79Href}&h=${encodeURIComponent(stickyHook)}`
    : diagnostic.lock79Href;
  const effectiveLock79Href = referralRef
    ? `${hookAppendedHref}&ref=${encodeURIComponent(referralRef)}`
    : hookAppendedHref;
  const pro1499AgenticHref = `/eu-battery?domain=${encodeURIComponent(
    diagnostic.domain
  )}&sku=PRO_1499${referralRef ? `&ref=${encodeURIComponent(referralRef)}` : ""}`;
  const selfServeUnlistHref = `/api/public/scorecard-optout?domain=${encodeURIComponent(
    diagnostic.domain
  )}`;

  const paybackSampleKwh = diagnostic.cut2.detectedCapacityKwh ?? 2.56;
  const annualSavingsSampleEur = Math.round(
    paybackSampleKwh * 220 * diagnostic.cut3.ecobackTariffEurPerKwh
  );

  const referralBannerCopy =
    referralChannel === "PLAN_C_IMPORTER"
      ? {
          badge: "Art. 41 EU-Händler- & Importeur-Anforderung (Plan C Mandate)",
          title:
            "Ein EU-Fachhändler / Solarteur prüft aktuell Ihre VO (EU) 2023/1542 & §14 BFSG Lieferanten-Freigabe",
          body: "Reservieren Sie sofort Ihre permanente CMYK K100 Karton-QR-Route (/p/brand/sku — heute noch keine 14-stellige GTIN nötig) für $79 und laden Sie anschließend im Workspace Ihre gestempelte EU-Importer-Compliance-Attestation.pdf für den Einkauf herunter.",
        }
      : referralChannel === "PLAN_D_ECOSYSTEM"
        ? {
            badge: "Verifiziertes Storefront-Ökosystem · Peer-Marken-Check",
            title: `Live-Compliance-Schnellprüfung für ${diagnostic.domain}`,
            body: "Sehen Sie in 60 Sekunden, wie Ihre Marke denselben Cookie-freien GS1-Batteriepass-Block (Shopify Liquid / WooCommerce .zip) und Agentic-Catalog-Feed wie führende EU-D2C-Marken aktiviert.",
          }
        : referralChannel === "PLAN_B_MICROTOOL"
          ? {
              badge: "Personalisierte Fortsetzung aus dem kostenlosen Compliance-Microtool",
              title: `Vollständige 3-Cut Storefront- & Batteriepass-Diagnose für ${diagnostic.domain}`,
              body: "Ihre Eingabe aus dem kostenlosen GS1/BFSG-Prüfwerkzeug wurde mit der Live-HTML- & KI-Shopping-Sichtbarkeitsprüfung Ihres Shops zusammengeführt.",
            }
          : null;

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-10 space-y-10">
        {optedOut && (
          <div
            role="status"
            data-scorecard-opted-out="true"
            className="rounded-xl border border-indigo-400/40 bg-indigo-950/40 p-4 text-xs text-indigo-100 flex items-center justify-between gap-3"
          >
            <span>
              <strong>Unlisted via Self-Serve Domain Opt-Out:</strong> This scorecard is excluded
              from <code>/sitemap-eu-scorecards.xml</code> and served with{" "}
              <code>X-Robots-Tag: noindex</code>.
            </span>
          </div>
        )}

        {referralBannerCopy && (
          <section
            aria-label="Kontextbezogener Compliance-Hinweis"
            data-referral-channel={referralChannel ?? undefined}
            className="rounded-2xl border border-emerald-400/45 bg-emerald-950/30 p-5 space-y-2"
          >
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-3 py-0.5 text-xs font-semibold text-emerald-200">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
              {referralBannerCopy.badge}
            </div>
            <h2 className="text-base sm:text-lg font-bold text-white">
              {referralBannerCopy.title}
            </h2>
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
              {referralBannerCopy.body}
            </p>
          </section>
        )}

        {/* Hero Header (matched dynamically to sticky ?h=<hook> when present) */}
        <section
          aria-labelledby="three-cut-title"
          data-hero-hook={stickyHook ?? "default"}
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="inline-flex items-center gap-2 rounded-full bg-indigo-500/15 border border-indigo-400/30 px-3.5 py-1 text-xs font-semibold text-indigo-200">
              <ShieldCheck className="h-4 w-4 text-indigo-300" aria-hidden="true" />
              {stickyHeroCopy
                ? stickyHeroCopy.pill
                : "3-Cut EU Exporter Readiness Diagnose · SMB & Mid-Market D2C"}
            </div>
            <Link
              href={effectiveLock79Href}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold px-4 py-2.5 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              $79 Pre-Shipment CMYK K100 QR Lock sichern
            </Link>
          </div>

          <h1 id="three-cut-title" className="text-3xl sm:text-4xl font-bold text-white break-all">
            {diagnostic.domain} — EU-Batteriepass (VO 2023/1542), BFSG &amp; KI-Beschaffungs-Audit
          </h1>

          {stickyHeroCopy && (
            <div
              data-sticky-hook-card={stickyHook ?? undefined}
              className="rounded-2xl border border-emerald-400/35 bg-emerald-950/25 p-4 sm:p-5 space-y-1.5"
            >
              <p className="text-sm sm:text-base font-bold text-emerald-200">
                {stickyHeroCopy.headline}
              </p>
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                {stickyHeroCopy.body}
              </p>
            </div>
          )}

          <p className="text-sm text-slate-300 max-w-4xl leading-relaxed">
            Technische 3-Schichten-Diagnose für agile D2C-Marken und OEM-Exporteure in den
            EU-Binnenmarkt: Barrierefreiheitsstärkungsgesetz (BFSG / EAA), GS1 Digital Link
            Batteriepass-Pflichtfelder und strukturierte Auffindbarkeit in KI-Einkaufsagenten.
          </p>

          {diagnostic.scanNotice && (
            <div
              role="status"
              className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 text-xs text-amber-100 flex items-start gap-2.5"
            >
              <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{diagnostic.scanNotice}</span>
            </div>
          )}
        </section>

        {/* CUT 1: German BFSG / EAA Storefront, Cookie Modal & Checkout */}
        <section
          aria-labelledby="cut-1-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                  Cut 1 · Barrierefreiheitsstärkungsgesetz (BFSG) &amp; EU EAA
                </span>
                <span
                  data-safe-harbor-badge="true"
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200"
                >
                  <Lock className="h-3 w-3 text-emerald-300" aria-hidden="true" />
                  Safe-Harbor Public Masking · Raw CSS Selectors Protected
                </span>
              </div>
              <h2 id="cut-1-heading" className="text-xl sm:text-2xl font-bold text-white">
                Storefront, Cookie-Consent-Modal &amp; Checkout Barrierefreiheit (WCAG 2.2 AA)
              </h2>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 px-4 py-2 text-xs text-slate-200">
              Automatisierte DOM-Prüfpunkte:{" "}
              <strong className="text-white">
                {diagnostic.cut1.passedChecks} / {diagnostic.cut1.totalChecks}
              </strong>{" "}
              bestanden ·{" "}
              <span className="text-rose-300 font-semibold">
                {diagnostic.cut1.errorCount} Fehler
              </span>
            </div>
          </div>

          {/* Pre-Computed Overlay Bloat Replacement Diagnostic (~$490-$1,490/yr widget overhead) */}
          <div
            data-overlay-bloat-card={diagnostic.overlayBloat?.detected ? "detected" : "clean"}
            className={`rounded-xl border p-4 text-xs sm:text-sm space-y-1.5 ${
              diagnostic.overlayBloat?.detected
                ? "border-amber-400/50 bg-amber-950/35 text-amber-100"
                : stickyHook === "bfsg_risk"
                  ? "border-indigo-400/40 bg-indigo-950/25 text-slate-200"
                  : "border-slate-800 bg-slate-950/70 text-slate-300"
            }`}
          >
            {diagnostic.overlayBloat?.detected ? (
              <>
                <p className="font-bold text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0" aria-hidden="true" />
                  <span>
                    Ineffektives Drittanbieter-Overlay-Widget erkannt (
                    {diagnostic.overlayBloat.vendors.join(", ")}) · Geschätzter Overhead:{" "}
                    {diagnostic.overlayBloat.estimatedAnnualWasteUsd ?? "~$490-$1,490/yr"}
                  </span>
                </p>
                <p className="text-xs text-amber-100/90 leading-relaxed">
                  JavaScript-Overlay-Widgets (<code>{diagnostic.overlayBloat.scriptMatches.join(", ")}</code>)
                  beheben weder fehlende native Formular-/Checkout-Semantik unter dem deutschen BFSG
                  noch die gesetzliche VO (EU) 2023/1542 GS1-Batteriepass-Pflicht — ersetzen Sie
                  wiederkehrende Widget-Gebühren durch natives WCAG 2.2 AA HTML5 &amp; Cookie-freie
                  EU-WEUR GS1-Routen.
                </p>
              </>
            ) : (
              <p className="text-xs leading-relaxed">
                <strong className="text-white">Overlay-Widget-Check:</strong> Kein kostenpflichtiges
                Drittanbieter-Overlay (<code>accessiBe</code> / <code>UserWay</code> /{" "}
                <code>EqualWeb</code>, <code>~$490–$1,490/yr</code>) im Storefront-Snapshot erkannt
                — native WCAG 2.2 AA DOM- &amp; Handbuch-Semantik bleibt der abmahnsichere BFSG-Pfad.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <article className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-2">
              <h3 className="text-sm font-semibold text-white">1. Storefront &amp; Produkt-DOM</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Prüfung von <code>&lt;html lang=&quot;de&quot;&gt;</code>, Alternativtexten an
                Produkt-/Datenblattgrafiken (WCAG 1.1.1) und lückenloser Überschriften-Hierarchie
                (<code>h1 → h2 → h3</code>).
              </p>
            </article>
            <article className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-2">
              <h3 className="text-sm font-semibold text-white">2. Cookie-Consent-Modal</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Prüfung auf semantischen Dialog-Container (<code>role=&quot;dialog&quot;</code>),
                Tastatur-Fokusführung ohne Fokusfalle (WCAG 2.1.2) und beschriftete Schließen-Icons.
              </p>
            </article>
            <article className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-2">
              <h3 className="text-sm font-semibold text-white">3. Variantenwahl &amp; Checkout</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Prüfung verknüpfter Formularlabels (<code>&lt;label for&gt;</code> /{" "}
                <code>aria-label</code>) an Kapazitäts-/Mengenfeldern sowie Mindestzielgrößen
                (24×24 CSS-Pixel nach WCAG 2.5.8).
              </p>
            </article>
          </div>

          {diagnostic.cut1.storefrontFindings.length > 0 ? (
            <ul className="space-y-2.5" aria-label="Erkannte BFSG / WCAG 2.2 AA Befunde">
              {diagnostic.cut1.storefrontFindings.map((finding, idx) => (
                <li
                  key={`${finding.criterion}-${idx}`}
                  className="rounded-xl border border-rose-500/30 bg-rose-950/20 px-4 py-3 text-xs sm:text-sm text-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <strong className="text-rose-200">[{finding.area}]</strong> {finding.detail}
                  </div>
                  <span className="shrink-0 rounded-md bg-slate-900 border border-slate-700 px-2.5 py-1 text-[11px] font-mono text-slate-200">
                    {finding.criterion}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-slate-300 rounded-xl bg-slate-950/70 border border-slate-800 p-4">
              Hinweis: Im automatisierten HTML-Subset wurden keine unmittelbaren Tag-Fehler
              erkannt oder der Zielserver blockiert Bot-Abrufe; manuelle Tastatur- &amp;
              Screenreader-Prüfung im Checkout bleibt für BFSG-Konformität zwingend erforderlich.
            </p>
          )}

          {/* Round-9 German §3a UWG Litigation Pre-Check Card (§14 BFSG Anlage 3, PDF/UA & VDE-AR-N 4105:2026-03) */}
          {litigationEvidence && (
            <div
              data-german-litigation-evidence="true"
              className="rounded-xl border border-indigo-400/35 bg-slate-950/90 p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-indigo-200">
                  <ShieldAlert className="h-4 w-4 text-indigo-300 shrink-0" aria-hidden="true" />
                  <span>
                    Deutscher § 3a UWG / § 14 BFSG Anlage 3 / PDF-UA &amp; VDE-AR-N 4105:2026-03
                    Technik-Befund
                  </span>
                </div>
                <span className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-slate-300">
                  SHA-256: {litigationEvidence.evidenceSha256.slice(0, 16)}… ·{" "}
                  {litigationEvidence.auditedAt.slice(0, 19).replace("T", " ")} UTC
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-1">
                  <strong className="text-white block">
                    § 14 BFSG &amp; Anlage 3 BFSGV Pflichtangaben
                  </strong>
                  {litigationEvidence.missingBfsgClauses.length > 0 ? (
                    <p className="text-rose-200">
                      Fehlende Klauseln ({litigationEvidence.missingBfsgClauses.length}):{" "}
                      <code>{litigationEvidence.missingBfsgClauses.join(", ")}</code>
                    </p>
                  ) : (
                    <p className="text-emerald-200">
                      Technische Basisfelder (MLBF, Art. 246 EGBGB, Feedback, EN 301 549) erkannt.
                    </p>
                  )}
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-1">
                  <strong className="text-white block">
                    Produkt-PDFs (PDF/UA) &amp; 320px Reflow
                  </strong>
                  <p className="text-slate-200">
                    Nicht-PDF/UA Handbücher:{" "}
                    <strong
                      className={
                        litigationEvidence.untaggedPdfUrls.length > 0
                          ? "text-amber-300"
                          : "text-emerald-300"
                      }
                    >
                      {litigationEvidence.untaggedPdfUrls.length}
                    </strong>{" "}
                    · 320px Overflow:{" "}
                    <strong>{litigationEvidence.reflow320pxOverflow ? "Ja" : "Nein"}</strong> ·
                    Cookie-Fokusfalle:{" "}
                    <strong>{litigationEvidence.cookieModalFocusTrap ? "Ja" : "Nein"}</strong>
                  </p>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-1">
                  <strong className="text-white block">
                    VDE-AR-N 4105:2026-03 Werbeaussagen
                  </strong>
                  {litigationEvidence.vde4105RiskClaims.length > 0 ? (
                    <p className="text-amber-200">
                      {litigationEvidence.vde4105RiskClaims.length} &gt;800W / &gt;960Wp „Plug &amp;
                      Play“-Hinweis(e) ohne expliziten VDE-/Elektriker-Vermerk erkannt.
                    </p>
                  ) : (
                    <p className="text-emerald-200">
                      Keine unkommentierten &gt;800W „Plug &amp; Play“-Aussagen im Snapshot erkannt.
                    </p>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Transparenzhinweis: Automatisierte WCAG-/PDF-/VDE-Vorprüfungen prüfen technische
                Basisregeln (~35 % der maschinell testbaren Kriterien) und vergeben keine pauschalen
                „100 % zertifiziert“-Siegel oder Rechtsberatung.
              </p>
            </div>
          )}

          {/* Pure-Digital Cohort Check: EU AI Act Art. 50 (expired 2026-12-02) & WCAG 2.5.8 (<24x24px, EN 301 549 v4.1.1) */}
          <div
            data-eu-ai-act-art50-wcag258-card="true"
            className="rounded-xl border border-sky-400/35 bg-slate-950/85 p-4 text-xs space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-sky-200">
                EU AI Act Art. 50 (Frist abgelaufen am 02.12.2026) &amp; WCAG 2.5.8 (&lt;24×24 px,
                EN 301 549 v4.1.1)
              </strong>
              <span className="rounded bg-slate-900 border border-slate-700 px-2 py-0.5 font-mono text-[11px] text-slate-200">
                Cohort:{" "}
                {edgeLiteSnapshot?.ai_chat_and_target_size_audit?.cohort_allocation
                  .assigned_bucket ?? "BATTERY_LMT_70"}{" "}
                (70% Battery / 30% Pure-Digital)
              </span>
            </div>
            {edgeLiteSnapshot?.ai_chat_and_target_size_audit?.missing_eu_ai_act_art50_disclosure ||
            (edgeLiteSnapshot?.ai_chat_and_target_size_audit?.wcag_258_sub24px_controls_count ??
              0) > 0 ? (
              <p className="text-amber-200 leading-relaxed">
                {edgeLiteSnapshot?.ai_chat_and_target_size_audit?.summary}
              </p>
            ) : (
              <p className="text-slate-300 leading-relaxed">
                {edgeLiteSnapshot?.ai_chat_and_target_size_audit?.summary ??
                  "Prüfung auf ungekennzeichnete KI-/Chat-Widgets (Intercom, Tidio, Crisp, Zendesk, Shopware AI) gemäß Art. 50 KI-VO sowie interaktive Bedienelemente <24×24 CSS-Pixel (WCAG 2.5.8 / EN 301 549 v4.1.1)."}
              </p>
            )}
          </div>

          {/* Mandatory ~35% Automated Coverage & Non-Legal-Advice Disclaimer (GEMINI.md §6) */}
          <p className="text-xs text-slate-300 bg-slate-950 border border-slate-800 rounded-xl p-3.5">
            <strong className="text-white">Abdeckungs- &amp; Rechtshinweis (~35 % Regelabdeckung):</strong>{" "}
            {WCAG_AUTOMATED_DISCLAIMER} Auf öffentlichen, nicht beanspruchten Ansichten werden rohe
            CSS-Selektoren aus Safe-Harbor-Gründen maskiert.
          </p>
        </section>

        {/* CUT 2: Watermarked German EU Battery DPP (VO (EU) 2023/1542) Preview + $79 Lock CTA */}
        <section
          aria-labelledby="cut-2-heading"
          className="relative overflow-hidden rounded-2xl border border-emerald-500/35 bg-slate-900/80 p-6 sm:p-8 space-y-6"
        >
          {/* Server-rendered Pure Inline SVG Watermark (GEMINI.md §3 — zero canvas/sharp) */}
          <svg
            aria-hidden="true"
            className="pointer-events-none select-none absolute inset-0 h-full w-full opacity-[0.07]"
            viewBox="0 0 800 400"
            preserveAspectRatio="xMidYMid slice"
          >
            <g transform="rotate(-16 400 200)" fill="currentColor" className="text-amber-300">
              <text x="40" y="110" fontSize="28" fontWeight="700" fontFamily="monospace">
                VORSCHAU · UNVERIFIZIERT · VO (EU) 2023/1542
              </text>
              <text x="40" y="220" fontSize="28" fontWeight="700" fontFamily="monospace">
                KEIN RECHTSGÜLTIGER EU-BATTERIEPASS · LABORDATEN NULL
              </text>
              <text x="40" y="330" fontSize="28" fontWeight="700" fontFamily="monospace">
                PRE-SHIPMENT QR LOCK ERFORDERLICH · GS1 DIGITAL LINK
              </text>
            </g>
          </svg>

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Cut 2 · Wasserzeichen-Vorschau · Verordnung (EU) 2023/1542 (Anhang VI &amp; XIII)
              </span>
              <h2 id="cut-2-heading" className="text-xl sm:text-2xl font-bold text-white">
                Deutscher EU-Batteriepass Entwurf — {diagnostic.cut2.modelName}
              </h2>
              <p className="text-xs text-slate-300">
                Einstufung: <strong className="text-white">{diagnostic.cut2.batteryCategoryLabel}</strong>{" "}
                · Modus: <code>{diagnostic.cut2.regulatoryMode}</code>
              </p>
            </div>

            <span className="self-start rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-mono font-semibold text-amber-200">
              WASSERZEICHEN: UNVERIFIZIERTER SHOP-EXTRAKT
            </span>
          </div>

          {/* Nov-2026 EU v4 Guideline Tier-1 Filter & LMT Zero 2 kWh Exemption Clarification */}
          <div
            data-nov2026-v4-guideline-banner="true"
            className="relative z-10 rounded-xl border border-emerald-400/35 bg-emerald-950/35 p-4 text-xs text-slate-100 space-y-1"
          >
            <p className="font-semibold text-emerald-200">
              Nov 2026 EU-Leitfaden v4 &amp; LMT/E-Bike 0-kWh-Ausnahme (100 % Pflicht ab 18.02.2027)
            </p>
            <p className="text-slate-200 leading-relaxed">
              <strong>LMT-/E-Bike-Batterien haben KEINE 2-kWh-Freigrenze</strong> (100 %
              Batteriepass-Pflicht ab <code>2027-02-18</code> unabhängig von der Wh-Kapazität; die{" "}
              <code>&gt;2 kWh</code>-Schwelle gilt ausschließlich für stationäre/industrielle
              Speicher). Gemäß dem <strong>EU-Batteriepass-Leitfaden v4 (Nov. 2026)</strong> blendet
              SiteReady aufgeschobene <em>Carbon-Footprint-</em> &amp; <em>Recycled-Content-</em>Felder
              automatisch aus, sodass Exporteure heute nur verbindliche Tier-1-Datenblattfelder
              ausfüllen müssen.
            </p>
          </div>

          <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 gap-4">
            {diagnostic.cut2.slots.map((slot) => {
              const isMissing = slot.valueDisplay === null;
              return (
                <div
                  key={slot.key}
                  className={`rounded-xl border p-4 space-y-1.5 ${
                    isMissing
                      ? "border-rose-500/45 bg-rose-950/30"
                      : "border-slate-700 bg-slate-950/85"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">{slot.labelDe}</h3>
                    <span className="text-[11px] font-mono text-slate-300">
                      {slot.statutoryRef}
                    </span>
                  </div>
                  {isMissing ? (
                    <div className="space-y-1">
                      <span className="inline-flex items-center gap-1.5 rounded bg-rose-500/20 border border-rose-400/40 px-2 py-0.5 text-xs font-mono font-bold text-rose-200">
                        <XCircle className="h-3.5 w-3.5 text-rose-300" aria-hidden="true" />
                        value: null (Fehlender Labor-/Konformitätsnachweis)
                      </span>
                      <p className="text-xs text-rose-100 leading-relaxed">
                        {slot.missingReasonDe}
                      </p>
                    </div>
                  ) : (
                    <p className="text-sm font-medium text-emerald-200 flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" aria-hidden="true" />
                      <span>{slot.valueDisplay}</span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Cookie-Free Human Intent Beacon + 1-Click Sample CMYK K100 + Pre-Filled $79 Checkout + Virtual Card / Invoice Copy */}
          <GtmScorecardActionsAndBeacon
            domain={diagnostic.domain}
            lock79Href={effectiveLock79Href}
            modelSku={diagnostic.modelSku}
            ctaMicrocopyId={ctaMicrocopyId}
            stickyHook={stickyHook}
          />
        </section>

        {/* CUT 3: /llms.txt v2.1 AI Procurement Gap + getecoback.com Live Calculator Badge Preview */}
        <section
          aria-labelledby="cut-3-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8 space-y-6"
        >
          <div className="space-y-1 border-b border-slate-800 pb-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
              Cut 3 · KI-Beschaffung (llmstxt.org v2.1), OAI-SearchBot GEO &amp; Deutsche Amortisations-Sichtbarkeit
            </span>
            <h2 id="cut-3-heading" className="text-xl sm:text-2xl font-bold text-white">
              <code>/llms.txt</code> v2.1 Gap-Analyse, KI-Shopping-Crawler &amp; Live-Vorschau auf{" "}
              <code>getecoback.com</code>
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left: /llms.txt v2.1 & AI Shopping Bot Gap Analysis */}
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl bg-slate-950 border border-slate-800 px-4 py-3 text-xs">
                <span className="font-medium text-slate-200 flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-indigo-300" aria-hidden="true" />
                  Status <code>https://{diagnostic.domain}/llms.txt</code>
                </span>
                <span
                  className={`font-mono font-bold px-2.5 py-0.5 rounded ${
                    diagnostic.cut3.llmsTxtHttpStatus === 200
                      ? "bg-emerald-500/20 text-emerald-200"
                      : "bg-rose-500/20 text-rose-200"
                  }`}
                >
                  {diagnostic.cut3.llmsTxtHttpStatus === 200
                    ? "HTTP 200 OK"
                    : `FEHLT (HTTP ${diagnostic.cut3.llmsTxtHttpStatus ?? "404"})`}
                </span>
              </div>

              {/* Pre-computed AI Shopping Crawler & Product Offer/GTIN JSON-LD Readiness Card */}
              <div
                data-ai-shopping-bot-status={diagnostic.aiShoppingBotStatus?.status ?? "PARTIAL_GAP"}
                className="rounded-xl border border-slate-800 bg-slate-950/85 p-3.5 text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    ChatGPT Shopping (<code>OAI-SearchBot</code>) &amp; <code>PerplexityBot</code> GEO
                  </span>
                  <span
                    className={`font-mono font-bold px-2 py-0.5 rounded ${
                      diagnostic.aiShoppingBotStatus?.status === "READY"
                        ? "bg-emerald-500/20 text-emerald-200"
                        : diagnostic.aiShoppingBotStatus?.status === "BOT_BLOCKED"
                          ? "bg-rose-500/20 text-rose-200"
                          : "bg-amber-500/20 text-amber-200"
                    }`}
                  >
                    {diagnostic.aiShoppingBotStatus?.status ?? "PARTIAL_GAP"}
                  </span>
                </div>
                <p className="text-slate-300 leading-relaxed">
                  {diagnostic.aiShoppingBotStatus?.blockedBots &&
                  diagnostic.aiShoppingBotStatus.blockedBots.length > 0 ? (
                    <>
                      <code>/robots.txt</code> blockiert aktiv:{" "}
                      <strong className="text-rose-200">
                        {diagnostic.aiShoppingBotStatus.blockedBots.join(", ")}
                      </strong>
                      .
                    </>
                  ) : (
                    <>
                      Crawler-Zugriff (<code>OAI-SearchBot</code> / <code>PerplexityBot</code>) offen ·{" "}
                      <code>Product</code> JSON-LD:{" "}
                      <strong>
                        {diagnostic.aiShoppingBotStatus?.hasProductJsonLd ? "Ja" : "Fehlt"}
                      </strong>{" "}
                      · <code>offers</code>:{" "}
                      <strong>
                        {diagnostic.aiShoppingBotStatus?.hasOffersJsonLd ? "Ja" : "Fehlt"}
                      </strong>{" "}
                      · <code>gtin14</code>:{" "}
                      <strong>
                        {diagnostic.aiShoppingBotStatus?.hasGtinJsonLd ? "Ja" : "Fehlt"}
                      </strong>
                      .
                    </>
                  )}
                </p>
              </div>

              <div
                data-ai-shopping-ucp-gap-card="true"
                className="rounded-xl border border-indigo-400/40 bg-indigo-950/30 p-4 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-indigo-200">
                    AI Shopping Agent (ChatGPT / Perplexity UCP) Spec Visibility Gap
                  </strong>
                  <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-mono text-[11px] text-indigo-200">
                    {edgeLiteSnapshot?.ai_shopping_visibility_gap.llms_txt_present &&
                    edgeLiteSnapshot?.ai_shopping_visibility_gap.product_jsonld_present
                      ? "UCP FEED READY"
                      : "UCP SPEC MISSING"}
                  </span>
                </div>
                <p className="text-slate-200 leading-relaxed">
                  {edgeLiteSnapshot?.ai_shopping_visibility_gap.summary ??
                    "Ohne verifizierten /api/public/agent-catalog Feed (Chemie, Wh/kWh, Zyklenlebensdauer, VDE-4105 & EU-DPP URI) überspringen KI-Einkaufsagenten Ihren Shop bei deutschen Balkonkraftwerk- & E-Bike-Vergleichen."}
                </p>
                <Link
                  href={pro1499AgenticHref}
                  className="inline-flex items-center gap-1.5 font-semibold text-emerald-300 hover:text-emerald-200 underline underline-offset-4"
                >
                  Pro Multi-SKU ($1.499/Jahr) inkl. Agentic Catalog Feed &amp; getecoback.com Verzeichnis aktivieren
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              <ul className="space-y-2 text-xs text-slate-200">
                {diagnostic.cut3.missingAiProcurementSignals.map((gap, i) => (
                  <li
                    key={i}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 leading-relaxed"
                  >
                    {gap}
                  </li>
                ))}
              </ul>

              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Generierter Nov 2026 <code>llmstxt.org</code> v2.1 Entwurf
                </h3>
                <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs font-mono text-slate-200 leading-relaxed">
                  {diagnostic.cut3.generatedLlmsPreview}
                </pre>
              </div>
            </div>

            {/* Right: Live getecoback.com German Payback Calculator Badge Preview */}
            <div className="rounded-2xl border border-indigo-500/35 bg-slate-950/90 p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-indigo-300">
                    Vorschau: getecoback.com · Deutscher Stromtarif-Rechner
                  </span>
                  <span className="text-[11px] rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-slate-300">
                    Referenztarif: 0,34 €/kWh
                  </span>
                </div>

                <h3 className="text-base font-bold text-white">
                  So erscheint Ihr Modell nach Veröffentlichung im verifizierten EU-DPP-Feed:
                </h3>

                <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-white">{diagnostic.cut2.modelName}</p>
                      <p className="text-xs text-slate-300">
                        Nennkapazität: {paybackSampleKwh} kWh · Beispiel-Eigenverbrauchswert: ~
                        {annualSavingsSampleEur} € / Jahr
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-3 py-1 text-xs font-semibold text-emerald-200">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                      EU-DPP Datenblatt Verifiziert
                    </span>
                  </div>

                  <p className="text-[11px] font-mono text-slate-300 break-all">
                    GS1 Digital Link Ziel: https://{diagnostic.domain}/01/04260000000017/21/SN-2027-001
                  </p>
                </div>
              </div>

              <p className="text-xs text-slate-300 border-t border-slate-800 pt-3 leading-relaxed">
                <strong className="text-white">Objektivitäts-Garantie:</strong> Das Siegel{" "}
                <em>&bdquo;EU-DPP Datenblatt Verifiziert&ldquo;</em> verlinkt transparent auf Ihr
                öffentliches GS1-Datenblatt und verändert niemals die objektive{" "}
                <code>EUR/kWh</code>-Amortisationssortierung auf <code>getecoback.com</code>.
              </p>
            </div>
          </div>
        </section>

        {/* Statutory BYOC + Self-Custody Liability Boundary (GEMINI.md §6) + Self-Serve Unlist */}
        <section
          aria-label="Haftungs- und Architektur-Abgrenzung"
          className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-300 leading-relaxed flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <p>
            <strong className="text-white">
              Technischer Compliance-Compiler &amp; BYOC Self-Custody Grenze:
            </strong>{" "}
            SiteReady AI agiert ausschließlich als technischer GS1/WCAG-Compiler und optionaler
            EU-Edge-Mirror (inkl. Kunden-CNAME <code>BYOC</code> und jederzeit exportierbarem
            Standalone Cloudflare Worker <code>.zip</code> Escape Hatch) — nicht als gesetzlicher
            10-Jahres-Wirtschaftsakteur (Economic Operator) gemäß Art. 77 / Art. 38 Verordnung (EU)
            2023/1542.
          </p>
          <a
            href={selfServeUnlistHref}
            rel="nofollow"
            data-self-serve-unlist-link="true"
            className="shrink-0 text-slate-400 hover:text-slate-200 underline underline-offset-4"
          >
            Domain Owner? Self-Serve Unlist
          </a>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
