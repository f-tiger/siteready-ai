"use client";

import { useEffect, useState } from "react";
import { Check, Globe, Lock, Sparkles } from "lucide-react";
import { PRICING_PLANS, type PlanTier } from "@/lib/pricing";
import { planConversionParams, trackConversion } from "@/lib/analytics";
import { extractUtmParams, normalizeClientScanUrl, type UtmParams } from "@/lib/deep-link";
import {
  getPersistedScannedUrl,
  persistScannedUrl,
  subscribeScannedUrl,
} from "@/lib/scanned-url-store";

/**
 * Three-tier ($9.90 / $29 / $99) Creem checkout grid.
 * Starter requires a URL (single-site unlock); Pro / Agency can buy first and
 * activate domains later with their license key.
 * Automatically syncs the Hero scanner URL so users never have to re-type it.
 */
export function PricingPlans({
  defaultUrl = "",
  showUrlField = true,
  headingLevel = "h3",
}: {
  defaultUrl?: string;
  showUrlField?: boolean;
  headingLevel?: "h2" | "h3";
}) {
  const [url, setUrl] = useState(defaultUrl);
  const [autoBoundFromScan, setAutoBoundFromScan] = useState(false);
  const [promoCode, setPromoCode] = useState("");
  const [utmParams, setUtmParams] = useState<UtmParams>({});
  const [loadingTier, setLoadingTier] = useState<PlanTier | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = (params.get("promo") || params.get("coupon") || "").trim().toUpperCase();
    if (/^[A-Z0-9_-]{2,32}$/.test(code)) setPromoCode(code);
    setUtmParams(extractUtmParams(params));
    const initial = defaultUrl || getPersistedScannedUrl();
    if (initial) {
      const normalized = normalizeClientScanUrl(initial);
      if (normalized.ok) {
        setUrl(normalized.normalizedUrl);
        if (!defaultUrl) setAutoBoundFromScan(true);
      }
    }
    return subscribeScannedUrl((nextUrl) => {
      setUrl(nextUrl);
      setAutoBoundFromScan(true);
      setError(null);
    });
  }, [defaultUrl]);

  function handleUrlBlur() {
    const trimmed = url.trim();
    if (!trimmed) return;
    const check = normalizeClientScanUrl(trimmed);
    if (check.ok) {
      if (check.normalizedUrl !== url) setUrl(check.normalizedUrl);
      persistScannedUrl(check.normalizedUrl);
    }
  }

  async function startCheckout(tier: PlanTier) {
    setError(null);
    const rawTrimmed = (url.trim() || getPersistedScannedUrl()).trim();
    if (tier === "starter" && !rawTrimmed) {
      setError("Enter the website URL you want to unlock for the $9.90 Starter Snapshot.");
      document.getElementById("pricing-url")?.focus();
      return;
    }

    let checkoutTargetUrl: string | undefined;
    if (rawTrimmed) {
      const check = normalizeClientScanUrl(rawTrimmed);
      if (!check.ok) {
        setError(check.error);
        document.getElementById("pricing-url")?.focus();
        return;
      }
      checkoutTargetUrl = check.normalizedUrl;
      if (checkoutTargetUrl !== url) {
        setUrl(checkoutTargetUrl);
      }
      persistScannedUrl(checkoutTargetUrl);
    }

    setLoadingTier(tier);
    trackConversion("begin_checkout", {
      ...planConversionParams(tier),
      source: "pricing",
      ...utmParams,
    });
    try {
      const payload: { tier: PlanTier; url?: string; discountCode?: string } = { tier };
      if (checkoutTargetUrl) payload.url = checkoutTargetUrl;
      if (promoCode) payload.discountCode = promoCode;
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.checkoutUrl) {
        setError(data.error || "Unable to start Creem checkout.");
        return;
      }
      window.location.href = data.checkoutUrl;
    } catch {
      setError("Network error while starting checkout.");
    } finally {
      setLoadingTier(null);
    }
  }

  const Heading = headingLevel;

  return (
    <div className="space-y-6">
      {showUrlField && (
        <div className="max-w-xl mx-auto space-y-1.5">
          <label htmlFor="pricing-url" className="block text-sm font-medium text-slate-200 text-center">
            Website to unlock{" "}
            <span className="text-slate-500 font-normal">
              (auto-synced from your scan · optional for Pro &amp; Agency)
            </span>
          </label>
          <div className="relative">
            <Globe
              className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              id="pricing-url"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="yourdomain.com (auto-adds https://)"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setAutoBoundFromScan(false);
              }}
              onBlur={handleUrlBlur}
              className="w-full min-h-[48px] pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-base text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          {autoBoundFromScan && url && (
            <p className="text-xs text-center text-emerald-300">
              ✓ Auto-bound from your hero scan ({url}) — click any plan for 1-click Creem checkout.
            </p>
          )}
          {promoCode && (
            <p className="text-xs text-center text-emerald-300">
              Promo code applied at checkout: <code>{promoCode}</code>
            </p>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="max-w-xl mx-auto p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm text-center"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        {PRICING_PLANS.map((plan) => (
          <div
            key={plan.tier}
            data-tier={plan.tier}
            className={`relative p-6 rounded-2xl border flex flex-col gap-5 ${
              plan.highlighted
                ? "bg-indigo-950/40 border-indigo-500/60 shadow-lg shadow-indigo-950/40 md:-translate-y-2"
                : "bg-slate-900/60 border-slate-800"
            }`}
          >
            {plan.highlighted && (
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-indigo-500 text-white text-[11px] font-semibold uppercase tracking-wide">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                Most popular
              </span>
            )}
            <div className="space-y-1">
              <Heading className="text-lg font-bold text-white">{plan.name}</Heading>
              <p className="text-xs text-slate-400">{plan.tagline}</p>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-4xl font-extrabold text-white">{plan.priceLabel}</span>
              <span className="text-sm text-slate-400">one-time</span>
            </div>
            <p className="text-xs font-medium text-indigo-200">
              {plan.domains === 1 ? "1 website" : `Up to ${plan.domains} domains`} · no subscription
            </p>
            <ul className="space-y-2 text-sm text-slate-200 flex-1">
              {plan.features.map((feature) => (
                <li key={feature} className="flex items-start gap-2">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => startCheckout(plan.tier)}
              disabled={loadingTier !== null}
              className={`w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold transition cursor-pointer disabled:opacity-50 ${
                plan.highlighted
                  ? "bg-indigo-500 hover:bg-indigo-400 text-white"
                  : "bg-slate-800 hover:bg-slate-700 text-white"
              }`}
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              {loadingTier === plan.tier ? "Redirecting to Creem..." : plan.ctaLabel}
            </button>
          </div>
        ))}
      </div>

      <p className="text-xs text-center text-slate-500 max-w-2xl mx-auto">
        Secure checkout by Creem, our Merchant of Record (handles payment, sales tax &amp; VAT,
        and invoicing). One-time payments, 7-day no-questions-asked refund. Automated DOM checks
        cover ~35% of machine-testable WCAG 2.2 AA rules and are not legal advice.
      </p>
    </div>
  );
}
