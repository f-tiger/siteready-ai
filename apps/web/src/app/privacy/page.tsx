import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "Privacy Policy — SiteReady AI",
  description:
    "Privacy Policy for SiteReady AI — 100% stateless architecture with zero database persistence, Creem Merchant of Record payments, and strictly necessary cookies only.",
  alternates: { canonical: "/privacy" },
};

const COOKIES = [
  {
    name: "siteready_unlock",
    purpose:
      "HMAC-SHA256 signed proof that a report was unlocked (checkout ID or license instance + target URL), so you can reload and re-download it.",
    duration: "24 hours",
  },
  {
    name: "siteready_license",
    purpose:
      "HMAC-SHA256 signed record of your own license key and which domains it has activated, so re-scans validate instead of consuming new activations. Only set when you use a Pro/Agency license.",
    duration: "30 days",
  },
] as const;

export default function PrivacyPage() {
  const supportEmail = process.env.SUPPORT_EMAIL?.trim();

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
            generated <code className="text-indigo-300">llms.txt</code> files, WCAG audit reports,
            license keys, or customer records in any persistent database.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">2. Data We Process</h2>
          <ul className="list-disc pl-5 space-y-2 text-sm leading-relaxed">
            <li>
              <strong>Website URLs</strong> you submit, processed in memory to run the audit. For
              paid checkouts the target URL and plan are attached to the Creem checkout as metadata
              so your report can be unlocked after payment.
            </li>
            <li>
              <strong>License keys</strong> you enter (Pro/Agency) are forwarded to Creem&rsquo;s
              license API to activate or validate a domain, and kept only in your own browser&rsquo;s
              signed HttpOnly cookie.
            </li>
            <li>
              <strong>Checkout IDs</strong> returned by Creem, used once to verify payment
              server-side.
            </li>
          </ul>
        </section>

        <section className="space-y-3 p-5 rounded-2xl bg-slate-900/60 border border-slate-800">
          <h2 className="text-xl font-semibold text-white">
            3. Payment Processing (Creem, Merchant of Record)
          </h2>
          <p className="text-sm leading-relaxed">
            All purchases are processed exclusively by <strong>Creem</strong> as Merchant of
            Record. Payment details, billing addresses, tax information, invoices and customer
            email addresses are collected and governed by Creem&rsquo;s privacy policy, and Creem
            acts as an independent controller for that data. SiteReady AI never receives or stores
            your card details. Our server authenticates to Creem with a secret API key that is
            never exposed to your browser.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">4. Strictly Necessary Cookies</h2>
          <p className="text-sm leading-relaxed">
            We set only first-party, <code className="text-indigo-300">HttpOnly</code>,{" "}
            <code className="text-indigo-300">SameSite=Lax</code> cookies that are strictly
            necessary to deliver what you purchased. We do not use advertising trackers or
            cross-site analytics cookies.
          </p>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/80 text-slate-300">
                <tr>
                  <th scope="col" className="text-left px-4 py-2 font-medium">Cookie</th>
                  <th scope="col" className="text-left px-4 py-2 font-medium">Purpose</th>
                  <th scope="col" className="text-left px-4 py-2 font-medium">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {COOKIES.map((c) => (
                  <tr key={c.name}>
                    <td className="px-4 py-2 font-mono text-indigo-300">{c.name}</td>
                    <td className="px-4 py-2">{c.purpose}</td>
                    <td className="px-4 py-2 whitespace-nowrap">{c.duration}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">5. Server Logs &amp; Retention</h2>
          <p className="text-sm leading-relaxed">
            Standard edge/hosting infrastructure logs (such as request timestamps, HTTP status
            codes, and verified Creem webhook event IDs, product and checkout identifiers) may be
            retained briefly by our hosting provider (Cloudflare) for security, abuse prevention,
            and webhook auditability. Nothing else is retained by SiteReady AI.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">6. Your Rights</h2>
          <p className="text-sm leading-relaxed">
            Because SiteReady AI keeps no customer database, there is no account or profile to
            access or delete on our side; you can remove our cookies at any time by clearing them
            in your browser. Requests concerning payment, billing or customer data (access,
            correction, deletion) should be directed to Creem, which holds that data as Merchant of
            Record
            {supportEmail ? (
              <>
                {" "}
                — or contact us at{" "}
                <a href={`mailto:${supportEmail}`} className="underline text-indigo-300">
                  {supportEmail}
                </a>{" "}
                and we will help route your request
              </>
            ) : null}
            .
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-800/80 py-6 text-center text-xs text-slate-500">
        <div className="flex items-center justify-center gap-4">
          <Link href="/" className="hover:text-slate-300">
            Home
          </Link>
          <span>·</span>
          <Link href="/pricing" className="hover:text-slate-300">
            Pricing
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
