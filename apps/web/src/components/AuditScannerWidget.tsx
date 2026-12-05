"use client";

import { useCallback, useEffect, useState } from "react";
import { Globe, XCircle } from "lucide-react";
import type { TruncatedAuditPreview } from "@/lib/preview";
import { SAMPLE_SCAN_DOMAINS } from "@/lib/site-config";
import { PreviewResultView } from "./PreviewResultView";
import { trackConversion } from "@/lib/analytics";

type ScanSource = "form" | "sample" | "query";

export function AuditScannerWidget({
  defaultUrl = "",
  buttonLabel = "Run Free Preview",
}: {
  defaultUrl?: string;
  buttonLabel?: string;
}) {
  const [url, setUrl] = useState(defaultUrl);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<TruncatedAuditPreview | null>(null);

  const executeScan = useCallback(async (targetUrl: string, source: ScanSource = "form") => {
    setError(null);
    setPreview(null);
    setLoading(true);
    trackConversion("scan_submit", { source });

    try {
      const res = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: targetUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to audit URL.");
        return;
      }
      const nextPreview = data.preview as TruncatedAuditPreview;
      setPreview(nextPreview);
      trackConversion("scan_preview_ready", {
        source,
        passed_checks: nextPreview.wcagPreview?.passedChecks,
        total_checks: nextPreview.wcagPreview?.totalChecks,
        error_count: nextPreview.wcagPreview?.issueCounts?.errors,
        warning_count: nextPreview.wcagPreview?.issueCounts?.warnings,
      });
    } catch {
      setError("Network error while running audit.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const queryUrl = params.get("url")?.trim();
    if (queryUrl) {
      setUrl(queryUrl);
      void executeScan(queryUrl, "query");
    }
  }, [executeScan]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void executeScan(url, "form");
  }

  function handleQuickSample(domain: string) {
    const fullUrl = `https://${domain}`;
    setUrl(fullUrl);
    void executeScan(fullUrl, "sample");
  }

  return (
    <div className="space-y-8">
      <div className="max-w-2xl mx-auto space-y-3">
        <form
          onSubmit={handleSubmit}
          className="flex flex-col sm:flex-row gap-3 p-2 rounded-2xl bg-slate-900/80 border border-slate-800 shadow-lg"
        >
          <label htmlFor="target-url" className="sr-only">
            Website URL to audit
          </label>
          <div className="relative flex-1">
            <Globe
              className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              id="target-url"
              type="url"
              required
              placeholder="https://example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-3 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
          >
            {loading ? "Scanning..." : buttonLabel}
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-400">
          <span>Try instant live scan:</span>
          {SAMPLE_SCAN_DOMAINS.map((domain) => (
            <button
              key={domain}
              type="button"
              disabled={loading}
              onClick={() => handleQuickSample(domain)}
              className="px-2.5 py-1 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition cursor-pointer disabled:opacity-50"
            >
              {domain}
            </button>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm flex items-start gap-2.5"
          >
            <XCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {preview && <PreviewResultView preview={preview} />}
    </div>
  );
}
