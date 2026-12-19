"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Globe, XCircle } from "lucide-react";
import type { TruncatedAuditPreview } from "@/lib/preview";
import { SAMPLE_SCAN_DOMAINS } from "@/lib/site-config";
import { PreviewResultView } from "./PreviewResultView";
import { notifyScanCompleted } from "./BuilderToolkitStrip";
import { trackConversion } from "@/lib/analytics";
import {
  buildPreservedQueryString,
  extractUtmParams,
  normalizeClientScanUrl,
  type UtmParams,
} from "@/lib/deep-link";
import { persistScannedUrl } from "@/lib/scanned-url-store";

export type ScanSource = "form" | "sample" | "query";

export interface DeepLinkAutoScanHandlers {
  hasAutoScannedRef: { current: boolean };
  search: string;
  pathname?: string;
  replaceUrlState?: (nextUrlWithSearch: string) => void;
  onUtmParsed: (utm: UtmParams) => void;
  onPrefillUrl: (normalizedUrl: string) => void;
  onValidationError: (message: string) => void;
  onTriggerScan: (normalizedUrl: string, source: ScanSource, utm: UtmParams) => void;
}

/**
 * Deterministic single-fire controller for `?url=` deep-link auto-scans.
 * Guarded by `hasAutoScannedRef` so React StrictMode double-effect runs,
 * history `popstate` transitions, and manual input edits never double-fire.
 */
export function runInitialDeepLinkAutoScan({
  hasAutoScannedRef,
  search,
  pathname = "/",
  replaceUrlState,
  onUtmParsed,
  onPrefillUrl,
  onValidationError,
  onTriggerScan,
}: DeepLinkAutoScanHandlers): void {
  if (hasAutoScannedRef.current) return;
  hasAutoScannedRef.current = true;

  const params = new URLSearchParams(search);
  const utm = extractUtmParams(params);
  onUtmParsed(utm);

  const rawQueryUrl = params.get("url");
  if (rawQueryUrl === null || rawQueryUrl.trim() === "") {
    return;
  }

  const check = normalizeClientScanUrl(rawQueryUrl);
  if (!check.ok) {
    onValidationError(check.error);
    return;
  }

  onPrefillUrl(check.normalizedUrl);

  if (replaceUrlState && rawQueryUrl.trim() !== check.normalizedUrl) {
    const nextSearch = buildPreservedQueryString(search, check.normalizedUrl);
    replaceUrlState(`${pathname}${nextSearch}`);
  }

  onTriggerScan(check.normalizedUrl, "query", utm);
}

export function AuditScannerWidget({
  defaultUrl = "",
  buttonLabel = "Run Free Preview",
  showInlineBuilderToolkit = true,
}: {
  defaultUrl?: string;
  buttonLabel?: string;
  showInlineBuilderToolkit?: boolean;
}) {
  const [url, setUrl] = useState(defaultUrl);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<TruncatedAuditPreview | null>(null);
  const [utmParams, setUtmParams] = useState<UtmParams>({});
  const hasAutoScannedRef = useRef(false);
  const utmRef = useRef<UtmParams>({});

  const executeScan = useCallback(
    async (targetUrl: string, source: ScanSource = "form", utmOverride?: UtmParams) => {
      const utm = utmOverride ?? utmRef.current;
      persistScannedUrl(targetUrl);
      setError(null);
      setPreview(null);
      setLoading(true);
      trackConversion("scan_submit", { source, ...utm });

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
        if (nextPreview?.url) {
          persistScannedUrl(nextPreview.url);
        }
        setPreview(nextPreview);
        notifyScanCompleted();
        trackConversion("scan_preview_ready", {
          source,
          ...utm,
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
    },
    []
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    runInitialDeepLinkAutoScan({
      hasAutoScannedRef,
      search: window.location.search,
      pathname: window.location.pathname,
      replaceUrlState: (nextUrlWithSearch) => {
        try {
          window.history.replaceState(window.history.state, "", nextUrlWithSearch);
        } catch {
          // Ignore History API restrictions in sandboxed frames
        }
      },
      onUtmParsed: (utm) => {
        utmRef.current = utm;
        setUtmParams(utm);
      },
      onPrefillUrl: (normalizedUrl) => {
        setUrl(normalizedUrl);
        persistScannedUrl(normalizedUrl);
      },
      onValidationError: (message) => {
        setError(message);
      },
      onTriggerScan: (normalizedUrl, source, utm) => {
        void executeScan(normalizedUrl, source, utm);
      },
    });
  }, [executeScan]);

  function handleUrlBlur() {
    const trimmed = url.trim();
    if (!trimmed) return;
    const check = normalizeClientScanUrl(trimmed);
    if (check.ok) {
      if (check.normalizedUrl !== url) setUrl(check.normalizedUrl);
      persistScannedUrl(check.normalizedUrl);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const check = normalizeClientScanUrl(url);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    if (check.normalizedUrl !== url) {
      setUrl(check.normalizedUrl);
    }
    persistScannedUrl(check.normalizedUrl);
    void executeScan(check.normalizedUrl, "form");
  }

  function handleQuickSample(domain: string) {
    const fullUrl = `https://${domain}`;
    setUrl(fullUrl);
    persistScannedUrl(fullUrl);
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
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              placeholder="yourdomain.com (auto-adds https://)"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onBlur={handleUrlBlur}
              className="w-full min-h-[48px] pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-base text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="min-h-[48px] px-6 py-3 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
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
              className="min-h-[44px] px-3.5 py-2 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition cursor-pointer disabled:opacity-50"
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

      {preview && (
        <PreviewResultView
          preview={preview}
          utmParams={utmParams}
          showBuilderToolkit={showInlineBuilderToolkit}
        />
      )}
    </div>
  );
}
