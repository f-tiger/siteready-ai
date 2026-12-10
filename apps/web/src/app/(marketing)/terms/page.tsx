import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { PRICING_PLANS } from "@/lib/pricing";

export const metadata: Metadata = {
  title: "Terms of Service & Refund Policy — SiteReady AI",
  description:
    "Terms of Service for SiteReady AI: one-time $9.90 / $29 / $99 plans sold through Creem as Merchant of Record, license terms, 7-day no-questions-asked refund policy, and WCAG automated check disclaimer.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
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
            <span className="font-semibold text-white">Terms of Service</span>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto max-w-3xl w-full px-6 py-12 space-y-8 text-slate-300 text-sm leading-relaxed">
        <header className="space-y-2 border-b border-slate-800 pb-6">
          <h1 className="text-3xl font-bold text-white">Terms of Service &amp; Refund Policy</h1>
          <p className="text-xs text-slate-400">Effective Date: April 14, 2026 &middot; Last Updated: December 8, 2026</p>
        </header>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">1. Service Description</h2>
          <p>
            SiteReady AI provides automated static and edge-runtime website readiness audits, including{" "}
            <code className="text-indigo-300">llms.txt</code> readiness checks, WCAG 2.2 accessibility pattern checks,
            and structured AI agent readiness reports. SiteReady AI operates on a stateless, zero-database architecture:
            we do not store your website source code, HTML payloads, or personal browsing history.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">2. Pricing &amp; Payment (Merchant of Record)</h2>
          <p>
            SiteReady AI offers three one-time payment plans with no recurring subscriptions or hidden fees:
          </p>
          <ul className="list-disc pl-6 space-y-1 text-slate-300">
            {PRICING_PLANS.map((plan) => (
              <li key={plan.tier}>
                <strong className="text-white">{plan.name}</strong> ({plan.priceLabel} one-time): {plan.tagline}
              </li>
            ))}
          </ul>
          <p>
            All payments, invoicing, sales tax/VAT collection, and payment disputes are processed by{" "}
            <strong className="text-white">Creem</strong> acting as our Merchant of Record. By completing a purchase,
            you also agree to Creem&apos;s checkout terms and privacy policy.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">3. License Grant &amp; Restrictions</h2>
          <p>
            Upon successful payment, SiteReady AI grants you a non-exclusive, non-transferable license to
            use the generated <code className="text-indigo-300">llms.txt</code> files, audit findings, and remediation
            reports for the domain(s) covered by your plan:
          </p>
          <ul className="list-disc pl-6 space-y-1 text-slate-300">
            <li>
              <strong className="text-white">Starter Snapshot ($9.90):</strong> Single-domain audit and 48-hour post-fix
              re-scan window locked strictly to the 1 URL submitted at checkout.
            </li>
            <li>
              <strong className="text-white">Indie Pro License ($29):</strong> License key covering up to 5 activated
              domains with unlimited post-deploy re-scans and live Verified SVG badge.
            </li>
            <li>
              <strong className="text-white">Agency License ($99):</strong> License key covering up to 25 activated
              domains with unlimited post-deploy re-scans, client Markdown exports, and IDE MCP integration.
            </li>
          </ul>
          <p>
            You may not resell, redistribute, or offer raw access to SiteReady AI&apos;s audit engine as a competing
            automated SaaS service without prior written consent.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">4. Automated Accessibility Disclaimer</h2>
          <p className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 text-amber-200/90">
            {WCAG_AUTOMATED_DISCLAIMER}
          </p>
          <p>
            Our WCAG 2.2 checks evaluate static HTML patterns only and do not constitute formal legal certification of
            ADA, Section 508, European Accessibility Act (EAA), or WCAG 2.2 AA/AAA compliance. Always conduct manual
            testing with assistive technologies (e.g., screen readers, keyboard navigation) and consult qualified
            accessibility specialists for legal compliance sign-off.
          </p>
        </section>

        <section className="space-y-3" id="refund-policy">
          <h2 className="text-lg font-semibold text-white">5. 7-Day No-Questions-Asked Refund Policy</h2>
          <p>
            We stand behind SiteReady AI. If you are unsatisfied with your purchase for any reason within{" "}
            <strong className="text-white">7 calendar days</strong> of the original transaction date, you are eligible
            for a full, 100% refund—no questions asked.
          </p>
          <p>
            To request a refund, please use the refund link in your Creem receipt email or contact{" "}
            {supportEmail ? (
              <>
                us at{" "}
                <a href={`mailto:${supportEmail}`} className="text-indigo-400 underline">
                  {supportEmail}
                </a>{" "}
                or{" "}
              </>
            ) : null}
            Creem support directly with your order/transaction ID. Refunds are typically processed back to your original
            payment method within 5–10 business days depending on your card issuer.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">6. Acceptable Use</h2>
          <p>
            You agree not to use SiteReady AI to scan, probe, or overload third-party websites without authorization,
            bypass rate limits, or submit malicious URLs targeting private/internal networks (SSRF).
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">7. Limitation of Liability</h2>
          <p>
            TO THE MAXIMUM EXTENT PERMITTED BY LAW, SITEREADY AI AND ITS OPERATORS PROVIDE THE SERVICE &ldquo;AS IS&rdquo;
            WITHOUT WARRANTIES OF ANY KIND. IN NO EVENT SHALL OUR AGGREGATE LIABILITY EXCEED THE AMOUNT YOU PAID FOR THE
            APPLICABLE ONE-TIME LICENSE IN THE TWELVE (12) MONTHS PRECEDING THE CLAIM.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">8. Changes to These Terms</h2>
          <p>
            We may update these Terms of Service from time to time. Material changes will be reflected by updating the
            &ldquo;Effective Date&rdquo; above.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-white">9. Contact</h2>
          <p>
            {supportEmail ? (
              <>
                For support, licensing, or refund inquiries, contact us at{" "}
                <a href={`mailto:${supportEmail}`} className="text-indigo-400 underline">
                  {supportEmail}
                </a>{" "}
                or via your Creem order receipt.
              </>
            ) : (
              <>
                For billing, licensing, or refund inquiries, please use the support link in your Creem order receipt or
                contact Creem support directly with your order/transaction ID.
              </>
            )}
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-800/80 py-6 text-center text-xs text-slate-500">
        <div className="mx-auto max-w-4xl px-6 flex flex-wrap items-center justify-between gap-4">
          <span>&copy; {new Date().getFullYear()} SiteReady AI</span>
          <div className="flex items-center gap-4">
            <Link href="/privacy" className="hover:text-slate-300">
              Privacy Policy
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
