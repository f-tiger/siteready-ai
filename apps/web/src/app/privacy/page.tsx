import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "Privacy Policy — SiteReady AI",
  description:
    "Privacy Policy for SiteReady AI — 100% stateless architecture with zero database persistence.",
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-slate-800/80 bg-slate-950/80 backdrop-blur">
        <div className="mx-auto max-w-4xl px-6 py-4 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-slate-300 hover:text-white text-sm">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to SiteReady AI
          </Link>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-indigo-400" aria-hidden="true" />
            <span className="font-semibold text-white">Privacy Policy</span>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-4xl px-6 py-12 space-y-8 text-slate-300">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold text-white">Privacy Policy</h1>
          <p className="text-sm text-slate-400">Last updated: December 2026</p>
        </header>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">
            1. 100% Stateless, Zero-Database Architecture
          </h2>
          <p className="text-sm leading-relaxed">
            SiteReady AI operates without a database. When you submit a public URL for auditing,
            the page HTML is fetched transiently (subject to a 6-second timeout and 1.5MB size cap),
            analyzed in memory, and returned directly to your browser. We do not store scanned HTML,
            generated <code className="text-indigo-300">llms.txt</code> files, or WCAG audit reports
            in any persistent database.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">2. Payment Processing (Creem)</h2>
          <p className="text-sm leading-relaxed">
            Paid report unlocks are processed exclusively by <strong>Creem</strong> as Merchant of
            Record. Payment details, billing addresses, tax invoices, and customer email addresses
            are collected and governed by Creem&rsquo;s privacy policy. SiteReady AI never receives
            or stores your credit card details.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">3. Strictly Necessary Cookies</h2>
          <p className="text-sm leading-relaxed">
            After a verified Creem checkout completes, SiteReady AI sets a single{" "}
            <code className="text-indigo-300">HttpOnly</code>, HMAC-SHA256 signed stateless cookie (
            <code className="text-indigo-300">siteready_unlock</code>) valid for 24 hours so you
            can reload and download your unlocked report without creating an account. We do not use
            third-party advertising trackers or cross-site analytics cookies.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">4. Server Logs</h2>
          <p className="text-sm leading-relaxed">
            Standard edge/hosting infrastructure logs (such as request timestamps, HTTP status
            codes, and verified Creem webhook event IDs) may be retained briefly by our hosting
            provider for security, abuse prevention, and webhook auditability.
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-800/80 py-6 text-center text-xs text-slate-500">
        <div className="flex items-center justify-center gap-4">
          <Link href="/" className="hover:text-slate-300">
            Home
          </Link>
          <span>·</span>
          <Link href="/terms" className="hover:text-slate-300">
            Terms
          </Link>
          <span>·</span>
          <Link href="/privacy" className="text-slate-300">
            Privacy
          </Link>
        </div>
      </footer>
    </div>
  );
}
