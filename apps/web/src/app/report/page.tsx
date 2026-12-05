"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, KeyRound, ShieldCheck, XCircle } from "lucide-react";
import type { SiteAuditReport } from "@siteready/core-audit";
import { SiteFooter } from "@/components/SiteChrome";
import { FullReportView } from "@/components/FullReportView";
import { planConversionParams, trackConversion } from "@/lib/analytics";

function ReportContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const checkoutId = searchParams.getAll("checkout_id").find((v) => v && v !== "{checkout_id}") ?? null;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<SiteAuditReport | null>(null);
  const [licenseKeys, setLicenseKeys] = useState<string[]>([]);

  useEffect(() => {
    let active = true;

    async function unlock() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/unlock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(checkoutId ? { checkoutId } : {}),
        });
        const data = await res.json();
        if (!active) return;

        if (res.ok && !data.report && data.next === "/unlock" && checkoutId) {
          router.replace(`/unlock?checkout_id=${encodeURIComponent(checkoutId)}`);
          return;
        }
        if (!res.ok || !data.report) {
          setError(data.error || "Unable to verify checkout and unlock report.");
          return;
        }
        setReport(data.report as SiteAuditReport);
        if (Array.isArray(data.licenseKeys)) setLicenseKeys(data.licenseKeys as string[]);
        if (checkoutId) {
          trackConversion(
            "unlock_complete",
            { ...planConversionParams(data.tier), method: "checkout" },
            { dedupeKey: checkoutId }
          );
        }
      } catch {
        if (active) setError("Network error while verifying checkout.");
      } finally {
        if (active) setLoading(false);
      }
    }

    unlock();
    return () => {
      active = false;
    };
  }, [checkoutId, router]);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-slate-800/80 bg-slate-950/80 backdrop-blur">
        <div className="mx-auto max-w-5xl px-6 py-4 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-slate-300 hover:text-white text-sm">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            New Audit
          </Link>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-indigo-400" aria-hidden="true" />
            <span className="font-semibold text-white">Unlocked Full Fix-Pack</span>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-10 space-y-8">
        {loading && (
          <div className="p-8 rounded-2xl bg-slate-900/70 border border-slate-800 text-center text-slate-300">
            Verifying Creem checkout status and generating full Fix-Pack...
          </div>
        )}

        {error && !loading && (
          <div
            role="alert"
            className="p-6 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 flex items-start gap-3"
          >
            <XCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h1 className="font-semibold text-white">Report Locked</h1>
              <p className="text-sm">{error}</p>
              <p className="text-sm">
                Have a Pro or Agency license key?{" "}
                <Link href="/unlock" className="underline text-white">
                  Unlock with your license
                </Link>
                .
              </p>
            </div>
          </div>
        )}

        {licenseKeys.length > 0 && !loading && (
          <section
            aria-label="Your license key"
            className="p-5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-2"
          >
            <h2 className="text-sm font-semibold text-emerald-200 flex items-center gap-2">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              Your license key (also emailed by Creem)
            </h2>
            {licenseKeys.map((key) => (
              <code
                key={key}
                className="block p-3 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white font-mono break-all"
              >
                {key}
              </code>
            ))}
            <p className="text-xs text-emerald-100/80">
              Audit your other domains anytime at{" "}
              <Link href="/unlock" className="underline">
                /unlock
              </Link>
              . Each new domain uses one license activation.
            </p>
          </section>
        )}

        {report && !loading && <FullReportView report={report} />}
      </main>

      <SiteFooter />
    </div>
  );
}

export default function ReportPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center text-slate-400">
          Loading unlocked report...
        </div>
      }
    >
      <ReportContent />
    </Suspense>
  );
}
