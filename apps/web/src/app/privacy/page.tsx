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
  {
    name: "__Host-fleet_account",
    purpose:
      "Optional host-only HttpOnly session token set only if you choose to sign in via the shared BPJ free account service. Excluded from analytics; does not subscribe you to marketing or grant paid access.",
    duration: "30 days",
  },
  {
    name: "__Host-fleet_flow",
    purpose:
      "Short-lived host-only PKCE state verifier used only while completing a sign-in redirect.",
    duration: "15 minutes",
  },
] as const;

export default function PrivacyPage() {
  const supportEmail = process.env.SUPPORT_EMAIL?.trim() || "support@agiscorecard.com";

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

      <main className="flex-1 mx-auto max-w-3xl w-full px-6 py-12 space-y-8 text-slate-300 text-sm leading-relaxed">
        <header className="space-y-2 border-b border-slate-800 pb-6">
          <h1 className="text-3xl font-bold text-white">Privacy Policy</h1>
          <p className="text-xs text-slate-400">Effective Date: April 14, 2026 &middot; Last Updated: April 14, 2026</p>
        </header>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">1. Zero-Database, Stateless Architecture</h2>
          <p>
            SiteReady AI is designed with privacy-by-default. We operate <strong className="text-white">no user database</strong>,
            no user accounts, and no analytics trackers. When you audit a public URL, our stateless edge worker fetches
            only the publicly accessible HTML, <code className="text-indigo-300">robots.txt</code>, and{" "}
            <code className="text-indigo-300">llms.txt</code> responses, scores them in memory, and returns the report to
            your browser. We do not store scanned page contents.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">2. Information We Process</h2>
          <ul className="list-disc pl-6 space-y-2">
            <li>
              <strong className="text-white">Submitted Target URLs:</strong> Temporarily processed in memory to run
              readiness and WCAG 2.2 pattern checks.
            </li>
            <li>
              <strong className="text-white">Payment &amp; Billing Data:</strong> All payments are handled by{" "}
              <strong className="text-white">Creem</strong> (our Merchant of Record). SiteReady AI never receives,
              processes, or stores your credit card number, bank details, or billing address. Creem provides us only with
              order/license verification tokens and checkout metadata required to unlock your report.
            </li>
            <li>
              <strong className="text-white">Operational Logs:</strong> Our hosting infrastructure (Cloudflare) may
              retain transient, anonymized request logs for DDoS mitigation, rate limiting, and error diagnostics.
            </li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">3. Strictly Necessary Cookies</h2>
          <p>
            We do not use advertising, tracking, or third-party analytics cookies. We set only strictly necessary,
            HttpOnly, HMAC-SHA256 signed cookies when you complete a purchase or activate a license:
          </p>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/80 text-slate-300">
                <tr>
                  <th className="px-4 py-2.5">Cookie Name</th>
                  <th className="px-4 py-2.5">Purpose</th>
                  <th className="px-4 py-2.5">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {COOKIES.map((cookie) => (
                  <tr key={cookie.name}>
                    <td className="px-4 py-2.5 font-mono text-indigo-300">{cookie.name}</td>
                    <td className="px-4 py-2.5">{cookie.purpose}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{cookie.duration}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">4. Data Retention &amp; Your Rights</h2>
          <p>
            Because SiteReady AI does not store personal profiles or scan histories, there is no personal account data to
            export or delete on our servers. You may clear the strictly necessary unlock/license cookies at any time
            from your browser settings. For billing records held by our Merchant of Record, please refer to Creem&apos;s
            privacy policy or your order receipt.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">5. Third-Party Services</h2>
          <ul className="list-disc pl-6 space-y-1.5">
            <li>
              <strong className="text-white">Creem (creem.io):</strong> Merchant of Record for payment processing, tax
              handling, and license management.
            </li>
            <li>
              <strong className="text-white">Cloudflare:</strong> Edge compute, DNS, and security protection.
            </li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">6. Contact</h2>
          <p>
            {supportEmail ? (
              <>
                For privacy questions, contact us at{" "}
                <a href={`mailto:${supportEmail}`} className="text-indigo-400 underline">
                  {supportEmail}
                </a>
                .
              </>
            ) : (
              <>
                For privacy or billing data inquiries, please use the support contact provided in your Creem order
                receipt.
              </>
            )}
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-800/80 py-6 text-center text-xs text-slate-500">
        <div className="mx-auto max-w-4xl px-6 flex flex-wrap items-center justify-between gap-4">
          <span>&copy; {new Date().getFullYear()} SiteReady AI</span>
          <div className="flex items-center gap-4">
            <Link href="/terms" className="hover:text-slate-300">
              Terms &amp; Refund Policy
            </Link>
            <Link href="/pricing" className="hover:text-slate-300">
              Pricing
            </Link>
            <Link href="/" className="hover:text-slate-300">
              Home
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
