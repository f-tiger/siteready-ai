import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldCheck, XCircle } from "lucide-react";
import { UrlGuardError, runSiteAudit } from "@siteready/core-audit";
import { createTruncatedPreview } from "@/lib/preview";
import { getSiteOrigin, normalizeDomainSlug } from "@/lib/site-config";
import { PreviewResultView } from "@/components/PreviewResultView";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";

export const dynamic = "force-dynamic";

type RouteParams = Promise<{ domain: string }>;

export async function generateMetadata({
  params,
}: {
  params: RouteParams;
}): Promise<Metadata> {
  const { domain: rawDomain } = await params;
  const domain = normalizeDomainSlug(rawDomain) || "Invalid Domain";
  const canonicalPath = `/check/${encodeURIComponent(domain)}`;

  return {
    title: `${domain} — llms.txt v2.1 & WCAG 2.2 AA Audit Scorecard`,
    description: `Live stateless AI-readiness (Nov 2026 llmstxt.org v2.1 llms.txt) and automated WCAG 2.2 AA DOM accessibility scorecard for ${domain}.`,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      title: `${domain} — SiteReady AI Audit Scorecard`,
      description: `Check ${domain}'s Nov 2026 v2.1 llms.txt preview and 6 automated WCAG 2.2 AA DOM accessibility checks on SiteReady AI.`,
      url: `${getSiteOrigin()}${canonicalPath}`,
    },
  };
}

export default async function DomainScorecardPage({ params }: { params: RouteParams }) {
  const { domain: rawDomain } = await params;
  const domain = normalizeDomainSlug(rawDomain);
  const siteOrigin = getSiteOrigin();

  if (!domain) {
    return (
      <div className="min-h-screen flex flex-col">
        <SiteHeader />
        <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-12 space-y-6">
          <div
            role="alert"
            className="p-6 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 flex items-start gap-3"
          >
            <XCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-2">
              <h1 className="text-xl font-bold text-white">Invalid Domain Identifier</h1>
              <p className="text-sm">
                Please provide a valid public domain name (for example,{" "}
                <code>siteready.agiscorecard.com/check/example.com</code>).
              </p>
              <Link href="/" className="inline-flex items-center gap-1.5 text-indigo-300 underline text-sm">
                Return to Free Scanner
              </Link>
            </div>
          </div>
        </main>
        <SiteFooter />
      </div>
    );
  }

  let preview = null;
  let scanError: string | null = null;

  try {
    const report = await runSiteAudit(`https://${domain}`);
    preview = createTruncatedPreview(report);
  } catch (err) {
    scanError =
      err instanceof UrlGuardError
        ? err.message
        : `Unable to complete live stateless scan for https://${domain}.`;
  }

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-10 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-indigo-300">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Live Stateless Public Scorecard
            </div>
            <h1 className="text-3xl font-bold text-white break-all">{domain}</h1>
            <p className="text-xs text-slate-400">
              Audited live in memory via SSRF-guarded fetch · Zero database persistence
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-sm font-medium transition self-start"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Audit Another Website
          </Link>
        </div>

        {scanError && (
          <div
            role="alert"
            className="p-6 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 flex items-start gap-3"
          >
            <XCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="font-semibold text-white">Live Outbound Scan Failed</h2>
              <p className="text-sm">{scanError}</p>
            </div>
          </div>
        )}

        {preview && <PreviewResultView preview={preview} siteOrigin={siteOrigin} />}
      </main>

      <SiteFooter />
    </div>
  );
}
