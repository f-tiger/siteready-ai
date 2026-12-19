"use client";

import { useEffect, useId, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  ShieldAlert,
  Zap,
} from "lucide-react";
import { planConversionParams, trackConversion } from "@/lib/analytics";
import { normalizeClientScanUrl } from "@/lib/deep-link";
import {
  getPersistedScannedUrl,
  persistScannedUrl,
} from "@/lib/scanned-url-store";
import {
  buildSiteReadyGa4Dimensions,
  emitSiteReadyClientFunnelEvent,
} from "@/lib/telemetry/siteready-analytics";

type SelectableSku =
  | "LOCK_79"
  | "SINGLE_UPGRADE_420"
  | "SINGLE_499"
  | "PRO_UPGRADE_1420"
  | "PRO_1499";

interface SkuOption {
  sku: SelectableSku;
  title: string;
  priceUsd: number;
  priceDisplay: string;
  badge?: string;
  requiresLock79Key: boolean;
  description: string;
}

const SKU_OPTIONS: readonly SkuOption[] = [
  {
    sku: "LOCK_79",
    title: "Pre-Shipment CMYK K100 QR Lock",
    priceUsd: 79,
    priceDisplay: "$79 one-time",
    badge: "Most Popular Pre-Freight",
    requiresLock79Key: false,
    description:
      "Reserve GS1 GTIN-14 route, bind BYOC CNAME (id.yourbrand.de), and export 0 0 0 1 setcmykcolor EPS/PDF carton vectors before ocean freight. 100% credited later.",
  },
  {
    sku: "SINGLE_UPGRADE_420",
    title: "Single Line Net Upgrade ($79 Credited)",
    priceUsd: 420,
    priceDisplay: "$420 / yr",
    badge: "Save $79 with Lock Key",
    requiresLock79Key: true,
    description:
      "Redeem your unredeemed $79 LOCK_79 license key when lab reports arrive to unlock full Annex XIII 3-Tier RBAC publishing for 1 battery line.",
  },
  {
    sku: "SINGLE_499",
    title: "Standard Single Battery Line",
    priceUsd: 499,
    priceDisplay: "$499 / yr",
    requiresLock79Key: false,
    description:
      "Direct annual activation for 1 battery SKU line with GS1 Digital Link, VIES repairer gate, and standalone Cloudflare Worker .zip Escape Hatch.",
  },
  {
    sku: "PRO_UPGRADE_1420",
    title: "Multi-SKU Pro Net Upgrade ($79 Credited)",
    priceUsd: 1420,
    priceDisplay: "$1,420 / yr",
    badge: "EcoBack DE + $79 Credit",
    requiresLock79Key: true,
    description:
      "Redeem your $79 LOCK_79 license key to unlock up to 25 battery SKUs plus EcoBack DE payback calculator & YouTube Shorts (Anzeige) syndication.",
  },
  {
    sku: "PRO_1499",
    title: "Flagship Multi-SKU Pro + EcoBack DE",
    priceUsd: 1499,
    priceDisplay: "$1,499 / yr",
    badge: "Includes EcoBack DE Channel Perk",
    requiresLock79Key: false,
    description:
      "Direct annual activation for up to 25 battery SKU lines, BYOC custom hostname, and verified syndication into getecoback.com German calculators.",
  },
] as const;

export interface StarterTripwireCheckoutParams {
  rawTargetUrl: string;
  email?: string;
  fetchFn?: typeof fetch;
  onNavigate?: (checkoutUrl: string) => void;
}

export type StarterTripwireCheckoutResult =
  | {
      ok: true;
      checkoutUrl: string;
      normalizedUrl: string;
      auditedDomain: string;
    }
  | {
      ok: false;
      code: "MISSING_URL" | "INVALID_URL" | "CHECKOUT_HTTP_ERROR" | "NETWORK_ERROR";
      error: string;
    };

/**
 * Validates the target storefront URL via `normalizeClientScanUrl` (SSRF & scheme pre-filter),
 * emits sanitized cookieless conversion telemetry (`tier: "starter"`, `$9.90`),
 * and posts `{ tier: "starter", url }` to `/api/checkout`.
 */
export async function executeStarterTripwireCheckout(
  params: StarterTripwireCheckoutParams
): Promise<StarterTripwireCheckoutResult> {
  const trimmed = params.rawTargetUrl.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: "MISSING_URL",
      error:
        "Enter your storefront domain (e.g. yourbrand.de) to unlock your $9.90 Single-SKU CMYK K100 QR + BFSG Quick-Fix Pack.",
    };
  }

  const normalized = normalizeClientScanUrl(trimmed);
  if (!normalized.ok) {
    return {
      ok: false,
      code: "INVALID_URL",
      error: normalized.error,
    };
  }

  let auditedDomain = "";
  try {
    auditedDomain = new URL(normalized.normalizedUrl).hostname.toLowerCase();
  } catch {
    auditedDomain = "";
  }

  persistScannedUrl(normalized.normalizedUrl);

  trackConversion("begin_checkout", {
    ...planConversionParams("starter"),
    source: "eu_battery_tripwire",
  });
  emitSiteReadyClientFunnelEvent({
    event: "sr_checkout_started",
    auditedDomain: auditedDomain || null,
    tierUsd: 9.9,
    skuCode: "starter",
    explicitClick: true,
  });

  const payload: { tier: "starter"; url: string; email?: string } = {
    tier: "starter",
    url: normalized.normalizedUrl,
  };
  const cleanEmail = (params.email ?? "").trim();
  if (cleanEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    payload.email = cleanEmail;
  }

  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  try {
    const res = await fetchImpl("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      checkoutUrl?: string;
      error?: string;
    };
    if (!res.ok || !data.checkoutUrl) {
      return {
        ok: false,
        code: "CHECKOUT_HTTP_ERROR",
        error:
          data.error ??
          `Unable to initialize $9.90 Starter checkout (HTTP ${res.status}).`,
      };
    }

    if (params.onNavigate) {
      params.onNavigate(data.checkoutUrl);
    } else if (typeof window !== "undefined") {
      window.location.assign(data.checkoutUrl);
    }

    return {
      ok: true,
      checkoutUrl: data.checkoutUrl,
      normalizedUrl: normalized.normalizedUrl,
      auditedDomain,
    };
  } catch {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      error: "Network error while contacting /api/checkout. Please try again.",
    };
  }
}

export function EuBatteryCheckoutForm({
  defaultDomain = "",
}: {
  defaultDomain?: string;
}) {
  const formIdPrefix = useId();
  const [selectedSku, setSelectedSku] = useState<SelectableSku>("LOCK_79");
  const [licenseKey, setLicenseKey] = useState("");
  const [euOperatorName, setEuOperatorName] = useState("");
  const [euOperatorImpressumUrl, setEuOperatorImpressumUrl] = useState("");
  const [customHostname, setCustomHostname] = useState("");
  const [gtin, setGtin] = useState("");
  const [email, setEmail] = useState("");
  const [referralDomain, setReferralDomain] = useState(defaultDomain);
  const [tripwireUrl, setTripwireUrl] = useState(defaultDomain);
  const [tripwireSubmitting, setTripwireSubmitting] = useState(false);
  const [tripwireError, setTripwireError] = useState<string | null>(null);
  const [lockMode, setLockMode] = useState<"" | "pre_cny">("");
  const [modelSku, setModelSku] = useState("");
  const [tosAccepted, setTosAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const domainParam = params.get("domain")?.trim();
    const urlParam = params.get("url")?.trim();
    if (domainParam) {
      setReferralDomain(domainParam);
      if (!customHostname && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domainParam)) {
        setCustomHostname(`id.${domainParam.toLowerCase().replace(/^www\./, "")}`);
      }
    }
    const seedTripwire =
      urlParam || domainParam || defaultDomain.trim() || getPersistedScannedUrl();
    if (seedTripwire) {
      const check = normalizeClientScanUrl(seedTripwire);
      setTripwireUrl(check.ok ? check.normalizedUrl : seedTripwire);
    }
    const lockModeParam = params.get("lock_mode")?.trim();
    if (lockModeParam === "pre_cny") {
      setLockMode("pre_cny");
    }
    const skuParam = params.get("sku")?.trim() ?? "";
    if (skuParam && SKU_OPTIONS.some((o) => o.sku === skuParam)) {
      setSelectedSku(skuParam as SelectableSku);
    } else if (skuParam) {
      setModelSku(skuParam.slice(0, 120));
    }
    if (params.get("checkout") === "success") {
      setCheckoutNotice(
        "Creem checkout completed. Check your email receipt for your EU Battery DPP license key and workspace activation link."
      );
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const activeOption =
    SKU_OPTIONS.find((item) => item.sku === selectedSku) ?? SKU_OPTIONS[0];

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);

    if (!tosAccepted) {
      setErrorMessage(
        "Please confirm the EU Economic Operator liability boundary before proceeding to Creem checkout."
      );
      return;
    }

    if (activeOption.requiresLock79Key && !licenseKey.trim()) {
      setErrorMessage(
        `A valid, unredeemed $79 LOCK_79 license key is required for ${activeOption.sku}.`
      );
      return;
    }

    setSubmitting(true);
    trackConversion("begin_checkout", {
      source: "eu_battery_dpp",
      value: activeOption.priceUsd,
      currency: "USD",
    });
    emitSiteReadyClientFunnelEvent({
      event: "sr_checkout_started",
      auditedDomain: referralDomain.trim() || null,
      tierUsd: activeOption.priceUsd,
      skuCode: selectedSku,
      explicitClick: true,
    });

    try {
      const payload: Record<string, string> = {
        sku: selectedSku,
      };
      if (licenseKey.trim()) payload.licenseKey = licenseKey.trim();
      if (euOperatorName.trim()) payload.euOperatorName = euOperatorName.trim();
      if (euOperatorImpressumUrl.trim()) {
        payload.euOperatorImpressumUrl = euOperatorImpressumUrl.trim();
      }
      if (customHostname.trim()) payload.customHostname = customHostname.trim();
      if (gtin.trim()) payload.gtin = gtin.trim();
      if (email.trim()) payload.email = email.trim();
      if (referralDomain.trim()) {
        payload.domain = referralDomain.trim();
        payload.lead_domain = referralDomain.trim();
      }
      if (selectedSku === "LOCK_79" && lockMode === "pre_cny") {
        payload.lock_mode = "pre_cny";
      }
      if (modelSku.trim()) {
        payload.model_sku = modelSku.trim();
      }
      if (typeof window !== "undefined") {
        const dims = buildSiteReadyGa4Dimensions({
          pathname: window.location.pathname,
          search: window.location.search,
          referer: typeof document !== "undefined" ? document.referrer : "",
          hostname: window.location.hostname,
          auditedDomain: referralDomain.trim() || undefined,
        });
        payload.cohort_bucket = dims.cohort_bucket;
        payload.channel_origin = dims.channel_origin;
        payload.landing_path = `${window.location.pathname}${window.location.search}`.slice(0, 512);
        const q = new URLSearchParams(window.location.search);
        for (const utmKey of ["utm_source", "utm_medium", "utm_campaign", "utm_content"] as const) {
          const val = q.get(utmKey)?.trim();
          if (val) payload[utmKey] = val.slice(0, 96);
        }
      }

      const res = await fetch("/api/dpp/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as {
        checkoutUrl?: string;
        error?: string;
      };

      if (!res.ok || !data.checkoutUrl) {
        setErrorMessage(
          data.error ?? `Checkout failed (HTTP ${res.status}). Please verify your inputs.`
        );
        setSubmitting(false);
        return;
      }

      window.location.assign(data.checkoutUrl);
    } catch {
      setErrorMessage("Network error while contacting /api/dpp/checkout. Please try again.");
      setSubmitting(false);
    }
  }

  const sampleBundleHref = referralDomain.trim()
    ? `/api/scorecard/sample-cmyk?domain=${encodeURIComponent(referralDomain.trim())}&format=pdf`
    : "/api/scorecard/sample-cmyk?format=pdf";

  async function handleStarterTripwireClick() {
    setTripwireError(null);
    const fallbackFromCname = customHostname.trim().replace(/^id\./i, "");
    const candidateTarget =
      tripwireUrl.trim() ||
      referralDomain.trim() ||
      getPersistedScannedUrl().trim() ||
      euOperatorImpressumUrl.trim() ||
      fallbackFromCname;

    setTripwireSubmitting(true);
    const outcome = await executeStarterTripwireCheckout({
      rawTargetUrl: candidateTarget,
      email,
    });
    if (!outcome.ok) {
      setTripwireError(outcome.error);
      setTripwireSubmitting(false);
      if (
        (outcome.code === "MISSING_URL" || outcome.code === "INVALID_URL") &&
        typeof document !== "undefined"
      ) {
        document.getElementById(`${formIdPrefix}-tripwire-url`)?.focus();
      }
      return;
    }
    setTripwireUrl(outcome.normalizedUrl);
  }

  return (
    <div className="min-w-0 max-w-full rounded-2xl border border-slate-800 bg-slate-900/80 p-5 sm:p-8 shadow-xl space-y-6">
      {checkoutNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-emerald-500/40 bg-emerald-950/60 p-4 text-sm text-emerald-100 flex items-start gap-3"
        >
          <CheckCircle2 className="h-5 w-5 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{checkoutNotice}</span>
        </div>
      )}

      <div className="space-y-4">
        <div className="space-y-1">
          <h3 className="text-xl font-bold text-white">
            Configure Your EU Battery DPP Plan &amp; Creem Checkout
          </h3>
          <p className="text-sm text-slate-300">
            First-time buyer? Test a single SKU immediately with the{" "}
            <strong>$9.90 Print-Ready QR + BFSG Quick-Fix Pack</strong> (100% credited toward $79 or
            $499), or start directly with the <strong>$79 Pre-Shipment QR Lock</strong> / $499
            Single / $1,499 Pro. Already hold a $79 Lock key? Redeem it below for an automatic 100%
            credit ($420/yr Single or $1,420/yr Pro).
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">
          {/* Free Sample Bundle Download & Pre-Checkout Proof Strip */}
          <div
            data-testid="eu-battery-free-sample-strip"
            className="min-w-0 rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-4 flex flex-col justify-between gap-3 text-xs"
          >
            <div className="space-y-1">
              <span className="inline-block rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
                Free Pre-Checkout Proof · Zero Sign-Up
              </span>
              <p className="text-sm font-semibold text-emerald-100">
                Inspect Live GS1 Digital Link &amp; CMYK K100 Deliverables First
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                Download a real <code>0 0 0 1 setcmykcolor</code> print-house PDF preflight sheet or
                open a live cookie-free statutory EU Battery Passport sample.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">
              <a
                href={sampleBundleHref}
                onClick={() =>
                  emitSiteReadyClientFunnelEvent({
                    event: "sr_audit_engaged",
                    auditedDomain: referralDomain.trim() || null,
                    explicitClick: true,
                  })
                }
                className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-900/50 hover:bg-emerald-800/60 px-3 py-2 font-semibold text-emerald-100 transition text-center"
              >
                <Download className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                <span>Free Sample CMYK QR Bundle (PDF)</span>
              </a>
              <a
                href="/eu-battery/tools/gs1-battery-qr-checker"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 inline-flex items-center justify-center rounded-lg border border-emerald-400/30 bg-slate-900/80 hover:bg-slate-800 px-3 py-2 font-semibold text-emerald-100 transition text-center"
              >
                Preview GS1 QR &amp; CMYK Check &rarr;
              </a>
              <a
                href="/01/04260000000011/21/RV2027001"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900/80 hover:border-slate-500 px-3 py-2 font-semibold text-slate-100 transition text-center"
              >
                Live Statutory DPP Sample &rarr;
              </a>
            </div>
          </div>

          {/* $9.90 Single-SKU Print-Ready CMYK K100 QR + BFSG Quick-Fix Pack (starter) Impulse Tripwire */}
          <div
            data-testid="starter-tripwire-card"
            data-tripwire-tier="starter"
            className="min-w-0 rounded-xl border border-amber-400/45 bg-amber-950/25 p-4 flex flex-col justify-between gap-3"
          >
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 border border-amber-300/40 px-2.5 py-0.5 text-[11px] font-semibold text-amber-100">
                  <Zap className="h-3.5 w-3.5 text-amber-300 shrink-0" aria-hidden="true" />
                  <span>$9.90 Impulse Starter · 100% Credited</span>
                </span>
                <span className="text-sm font-extrabold text-amber-200">$9.90 one-time</span>
              </div>
              <h4 className="text-sm sm:text-base font-bold text-white leading-snug">
                $9.90 Single-SKU Print-Ready CMYK K100 QR + BFSG Quick-Fix Pack
              </h4>
              <p className="text-xs text-slate-200 leading-relaxed">
                Instant single-storefront BFSG / WCAG 2.2 AA DOM Fix Pack +{" "}
                <code>llms.txt</code> v2.1 + Single-SKU CMYK K100 QR preflight.{" "}
                <strong className="text-amber-200">
                  100% of $9.90 is credited toward your $79 Early-Bird Lock or $499 Single-Line
                  Passport.
                </strong>
              </p>
            </div>

            <div className="space-y-2">
              <div className="space-y-1">
                <label
                  htmlFor={`${formIdPrefix}-tripwire-url`}
                  className="block text-xs font-medium text-slate-200"
                >
                  Storefront Domain / URL for $9.90 Quick-Fix Pack
                </label>
                <input
                  id={`${formIdPrefix}-tripwire-url`}
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={tripwireUrl}
                  onChange={(e) => {
                    setTripwireUrl(e.target.value);
                    if (tripwireError) setTripwireError(null);
                  }}
                  onBlur={() => {
                    const raw = tripwireUrl.trim();
                    if (!raw) return;
                    const check = normalizeClientScanUrl(raw);
                    if (check.ok) {
                      setTripwireUrl(check.normalizedUrl);
                    }
                  }}
                  placeholder="yourbrand.de (auto-adds https://)"
                  className="w-full min-w-0 min-h-11 rounded-lg border border-amber-400/40 bg-slate-950 px-3 py-2 text-base text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                />
              </div>

              {tripwireError && (
                <p role="alert" className="text-xs text-rose-200 leading-snug">
                  {tripwireError}
                </p>
              )}

              <button
                type="button"
                data-testid="starter-tripwire-cta"
                data-checkout-tier="starter"
                disabled={tripwireSubmitting || submitting}
                onClick={handleStarterTripwireClick}
                className="w-full min-h-11 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 font-bold text-xs sm:text-sm px-4 py-2.5 transition inline-flex items-center justify-center gap-2 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
              >
                <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {tripwireSubmitting
                    ? "Starting $9.90 Starter Checkout..."
                    : "Unlock $9.90 Single-SKU QR + BFSG Pack (100% Credited)"}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-slate-200">
            1. Choose Your 5-SKU Upgrade Ladder Tier
          </legend>
          <div className="grid grid-cols-1 gap-3">
            {SKU_OPTIONS.map((opt) => {
              const checked = selectedSku === opt.sku;
              const radioId = `${formIdPrefix}-sku-${opt.sku}`;
              return (
                <label
                  key={opt.sku}
                  htmlFor={radioId}
                  className={`cursor-pointer rounded-xl border p-4 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    checked
                      ? "border-indigo-400 bg-indigo-950/50 ring-1 ring-indigo-400"
                      : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      id={radioId}
                      type="radio"
                      name="dpp_sku"
                      value={opt.sku}
                      checked={checked}
                      onChange={() => {
                        setSelectedSku(opt.sku);
                        setErrorMessage(null);
                        emitSiteReadyClientFunnelEvent({
                          event: "sr_pricing_cta_clicked",
                          auditedDomain: referralDomain.trim() || null,
                          tierUsd: opt.priceUsd,
                          skuCode: opt.sku,
                          explicitClick: true,
                        });
                      }}
                      className="mt-1 h-4 w-4 accent-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                    />
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">{opt.title}</span>
                        {opt.badge && (
                          <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/40 text-indigo-200">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">{opt.description}</p>
                    </div>
                  </div>
                  <div className="text-left sm:text-right shrink-0 pl-7 sm:pl-0">
                    <span className="text-lg font-bold text-white">{opt.priceDisplay}</span>
                  </div>
                </label>
              );
            })}
          </div>
        </fieldset>

        {activeOption.requiresLock79Key && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-950/40 p-4 space-y-3">
            <label
              htmlFor={`${formIdPrefix}-license-key`}
              className="flex items-center gap-2 text-sm font-semibold text-amber-100"
            >
              <KeyRound className="h-4 w-4 text-amber-300" aria-hidden="true" />
              <span>$79 LOCK_79 License Key (Required for Net Upgrade Credit)</span>
            </label>
            <input
              id={`${formIdPrefix}-license-key`}
              type="text"
              required
              aria-required="true"
              value={licenseKey}
              onChange={(e) => setLicenseKey(e.target.value)}
              placeholder="e.g. LOCK79-XXXX-XXXX-XXXX"
              className="w-full min-h-11 rounded-lg border border-amber-400/40 bg-slate-950 px-3.5 py-2.5 text-base text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            />
            <p className="text-xs text-amber-200">
              Verified server-side via SHA-256 against Western Europe D1 &amp; KV. Each $79 credit
              can only be redeemed once.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-amber-400/20">
              <span className="text-xs text-amber-100 font-medium">
                Don&apos;t have a $79 Lock Key yet?
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedSku("LOCK_79");
                  setErrorMessage(null);
                }}
                className="min-h-11 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-slate-950 font-bold text-xs px-3 py-2 transition"
              >
                Start with $79 Lock (100% credited later)
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedSku(
                    selectedSku === "PRO_UPGRADE_1420" ? "PRO_1499" : "SINGLE_499"
                  );
                  setErrorMessage(null);
                }}
                className="min-h-11 rounded-lg border border-amber-300/40 bg-slate-950/70 hover:bg-slate-900 text-amber-100 font-semibold text-xs px-3 py-2 transition"
              >
                {selectedSku === "PRO_UPGRADE_1420"
                  ? "Or buy $1,499/yr Pro directly"
                  : "Or buy $499/yr Single directly"}
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor={`${formIdPrefix}-operator`}
              className="block text-xs font-medium text-slate-200"
            >
              EU Economic Operator / Importer Name
            </label>
            <input
              id={`${formIdPrefix}-operator`}
              type="text"
              value={euOperatorName}
              onChange={(e) => setEuOperatorName(e.target.value)}
              placeholder="e.g. RheinVolt Mobility GmbH"
              className="w-full min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-base text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${formIdPrefix}-impressum`}
              className="block text-xs font-medium text-slate-200"
            >
              EU Operator Impressum / Legal Contact URL
            </label>
            <input
              id={`${formIdPrefix}-impressum`}
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={euOperatorImpressumUrl}
              onChange={(e) => setEuOperatorImpressumUrl(e.target.value)}
              onBlur={() => {
                const raw = euOperatorImpressumUrl.trim();
                if (raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw) && raw.includes(".")) {
                  setEuOperatorImpressumUrl(`https://${raw}`);
                }
              }}
              placeholder="yourbrand.de/impressum (auto-adds https://)"
              className="w-full min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-base text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${formIdPrefix}-cname`}
              className="block text-xs font-medium text-slate-200"
            >
              BYOC Custom CNAME Hostname (Optional)
            </label>
            <input
              id={`${formIdPrefix}-cname`}
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={customHostname}
              onChange={(e) => setCustomHostname(e.target.value)}
              placeholder="id.yourbrand.de"
              className="w-full min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-base text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${formIdPrefix}-gtin`}
              className="block text-xs font-medium text-slate-200"
            >
              GS1 GTIN-13 / GTIN-14 to Reserve (Optional)
            </label>
            <input
              id={`${formIdPrefix}-gtin`}
              type="text"
              inputMode="numeric"
              value={gtin}
              onChange={(e) => setGtin(e.target.value)}
              placeholder="04260000000011"
              className="w-full min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-base text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${formIdPrefix}-email`}
            className="block text-xs font-medium text-slate-200"
          >
            Work Email for License Key &amp; Creem VAT Receipt (Optional)
          </label>
          <input
            id={`${formIdPrefix}-email`}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="compliance@yourbrand.de"
            className="w-full min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-base text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          />
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
          <label
            htmlFor={`${formIdPrefix}-tos`}
            className="flex items-start gap-3 cursor-pointer text-xs text-slate-200 leading-relaxed"
          >
            <input
              id={`${formIdPrefix}-tos`}
              type="checkbox"
              checked={tosAccepted}
              onChange={(e) => setTosAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            />
            <span>
              I understand that <strong>SiteReady AI</strong> acts strictly as a technical
              compliance compiler and Western Europe edge mirror (with BYOC CNAME + downloadable
              Cloudflare Worker <code>.zip</code> self-custody export), and{" "}
              <strong>not</strong> as the statutory Regulation (EU) 2023/1542 Art. 77 Economic
              Operator or 10-year legal custodian.
            </span>
          </label>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-4 text-sm text-rose-100 flex items-start gap-3"
          >
            <ShieldAlert className="h-5 w-5 text-rose-300 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full min-h-12 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-60 text-slate-950 font-bold text-sm px-6 py-3.5 transition inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
        >
          <Lock className="h-4 w-4" aria-hidden="true" />
          <span>
            {submitting
              ? "Initializing Secure Creem Checkout..."
              : `Continue to Creem Checkout — ${activeOption.priceDisplay}`}
          </span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
