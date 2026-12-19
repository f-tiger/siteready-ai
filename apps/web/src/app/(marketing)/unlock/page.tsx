"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, Globe, KeyRound, XCircle } from "lucide-react";
import type { SiteAuditReport } from "@siteready/core-audit";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { FullReportView } from "@/components/FullReportView";
import { planConversionParams, trackConversion } from "@/lib/analytics";

interface LicenseUnlockResult {
  domain: string;
  activatedNow: boolean;
  activation: number | null;
  activationLimit: number | null;
  report: SiteAuditReport;
}

function UnlockContent() {
  const searchParams = useSearchParams();
  const checkoutId = searchParams.getAll("checkout_id").find((v) => v && v !== "{checkout_id}") ?? null;

  const [licenseKey, setLicenseKey] = useState("");
  const [url, setUrl] = useState(searchParams.get("url") ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [purchaseNotice, setPurchaseNotice] = useState<string | null>(null);
  const [result, setResult] = useState<LicenseUnlockResult | null>(null);

  // After a Pro/Agency purchase without a first URL, fetch the Creem-issued key.
  useEffect(() => {
    if (!checkoutId) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/unlock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ checkoutId }),
        });
        const data = await res.json();
        if (!active) return;
        if (res.ok && Array.isArray(data.licenseKeys) && data.licenseKeys.length > 0) {
          setLicenseKey(String(data.licenseKeys[0]));
          setPurchaseNotice(
            "Payment confirmed by Creem. Your license key is filled in below (Creem also emailed it to you)."
          );
        } else if (res.ok) {
          setPurchaseNotice(
            "Payment confirmed by Creem. Your license key is in your Creem receipt email."
          );
        } else {
          setError(data.error || "Unable to verify this checkout.");
        }
      } catch {
        if (active) setError("Network error while verifying checkout.");
      }
    })();
    return () => {
      active = false;
    };
  }, [checkoutId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const payload: { url: string; licenseKey?: string } = { url };
      if (licenseKey.trim()) payload.licenseKey = licenseKey.trim();
      const res = await fetch("/api/unlock/license", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.report) {
        setError(data.error || "Unable to unlock with this license.");
        return;
      }
      setResult(data as LicenseUnlockResult);
      trackConversion("unlock_complete", {
        ...planConversionParams(data.tier),
        method: "license",
        activated_now: Boolean(data.activatedNow),
      });
    } catch {
      setError("Network error while verifying license.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader privatePage />

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-10 space-y-8">
        <header className="space-y-2 text-center max-w-2xl mx-auto">
          <h1 className="text-3xl font-bold text-white flex items-center justify-center gap-2">
            <KeyRound className="h-7 w-7 text-indigo-400" aria-hidden="true" />
            Unlock with your Pro or Agency License
          </h1>
          <p className="text-sm text-slate-400">
            Each new domain uses one activation of your Creem license key. Re-scanning a domain
            you&apos;ve already activated is free and unlimited.
          </p>
        </header>

        {purchaseNotice && (
          <div
            role="status"
            className="max-w-2xl mx-auto p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-sm flex items-start gap-2.5"
          >
            <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{purchaseNotice}</span>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="max-w-2xl mx-auto p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4"
        >
          <div className="space-y-1.5">
            <label htmlFor="license-key" className="text-sm font-medium text-slate-200">
              License key
            </label>
            <input
              id="license-key"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="ABCDE-FGHIJ-KLMNO-PQRST-UVWXY"
              value={licenseKey}
              onChange={(e) => setLicenseKey(e.target.value)}
              className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-xs text-slate-500">
              Leave blank to reuse the license already remembered by this browser (HttpOnly
              cookie).
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="license-url" className="text-sm font-medium text-slate-200">
              Website URL to audit
            </label>
            <div className="relative">
              <Globe
                className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                id="license-url"
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                placeholder="client-site.com (auto-adds https://)"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onBlur={() => {
                  const raw = url.trim();
                  if (raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw) && raw.includes(".")) {
                    setUrl(`https://${raw}`);
                  }
                }}
                className="w-full min-h-[48px] pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-base text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[48px] px-6 py-3 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
          >
            {loading ? "Verifying license & scanning..." : "Unlock Full Fix-Pack"}
          </button>

          <p className="text-xs text-center text-slate-500">
            No license yet?{" "}
            <Link href="/pricing" className="underline text-slate-300">
              Compare plans
            </Link>
          </p>
        </form>

        {error && (
          <div
            role="alert"
            className="max-w-2xl mx-auto p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-2.5"
          >
            <XCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <>
            <div
              role="status"
              className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-100 text-sm"
            >
              <strong>{result.domain}</strong>{" "}
              {result.activatedNow ? "activated on your license" : "verified on your license"}
              {result.activation !== null && result.activationLimit !== null
                ? ` · ${result.activation}/${result.activationLimit} activations used`
                : ""}
              .
            </div>
            <FullReportView report={result.report} />
          </>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}

export default function UnlockPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center text-slate-400">
          Loading license unlock...
        </div>
      }
    >
      <UnlockContent />
    </Suspense>
  );
}
