import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { PRICING_PLANS } from "@/lib/pricing";

export const metadata: Metadata = {
  title: "Terms of Service & Refund Policy — SiteReady AI",
  description:
    "Terms of Service for SiteReady AI: one-time $19 / $49 / $149 plans sold through Creem as Merchant of Record, license terms, 7-day no-questions-asked refund policy, and WCAG automated check disclaimer.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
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
            <span className="font-semibold text-white">Terms of Service</span>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-4xl px-6 py-12 space-y-8 text-slate-300">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold text-white">Terms of Service</h1>
          <p className="text-sm text-slate-400">Last updated: December 2026</p>
        </header>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">1. Service Overview</h2>
          <p className="text-sm leading-relaxed">
            SiteReady AI provides a stateless, on-demand web utility that generates{" "}
            <code className="text-indigo-300">llms.txt</code> files (Nov 2026{" "}
            <code className="text-indigo-300">llmstxt.org</code> v2.1 specification) and executes
            automated DOM checks against publicly accessible web pages. A free preview is available
            without an account; paid plans unlock the complete report (&ldquo;Fix-Pack&rdquo;).
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">2. Plans &amp; Pricing</h2>
          <p className="text-sm leading-relaxed">
            All plans are <strong>one-time payments in USD</strong> with no subscription or
            automatic renewal. Applicable sales tax or VAT is calculated and added by Creem at
            checkout based on your location.
          </p>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/80 text-slate-300">
                <tr>
                  <th scope="col" className="text-left px-4 py-2 font-medium">Plan</th>
                  <th scope="col" className="text-left px-4 py-2 font-medium">Price</th>
                  <th scope="col" className="text-left px-4 py-2 font-medium">Coverage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {PRICING_PLANS.map((plan) => (
                  <tr key={plan.tier}>
                    <td className="px-4 py-2 text-white">{plan.name}</td>
                    <td className="px-4 py-2">{plan.priceLabel} one-time</td>
                    <td className="px-4 py-2">
                      {plan.licensed
                        ? `License key, up to ${plan.domains} domain activations`
                        : "1 website (the URL submitted at checkout)"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-3 p-5 rounded-2xl bg-slate-900/60 border border-slate-800">
          <h2 className="text-xl font-semibold text-white">3. Merchant of Record (Creem)</h2>
          <p className="text-sm leading-relaxed">
            Our order process is conducted by our online reseller and{" "}
            <strong>Merchant of Record, Creem</strong>. Creem processes your payment, collects and
            remits applicable taxes, issues your invoice/receipt, and handles payment-related
            customer service and returns. Your charge will appear on your statement under
            Creem&rsquo;s descriptor. Creem&rsquo;s own terms of sale apply to the payment
            transaction; these Terms govern your use of the SiteReady AI service.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">4. Delivery &amp; License Terms</h2>
          <ul className="list-disc pl-5 space-y-2 text-sm leading-relaxed">
            <li>
              <strong>Digital delivery.</strong> Access is granted immediately after Creem confirms
              payment. No physical goods are shipped.
            </li>
            <li>
              <strong>Starter Fix-Pack.</strong> Unlocks the full report for the single URL
              submitted at checkout. A signed browser session lets you reload and re-download it for
              24 hours; please download the exports (llms.txt, Markdown, JSON) you wish to keep, as
              SiteReady AI stores no reports.
            </li>
            <li>
              <strong>Pro &amp; Agency licenses.</strong> Creem issues a license key shown on the
              purchase success page and in your Creem receipt email. Each distinct domain you audit
              uses one activation (<code>www.</code> and the apex domain count as one). Activation
              limits are enforced by Creem. Re-scanning an already-activated domain is unlimited.
            </li>
            <li>
              Licenses are for your own sites or sites you are authorized to audit on behalf of
              clients. License keys may not be resold, shared publicly, or transferred.
            </li>
          </ul>
        </section>

        <section className="space-y-3 p-5 rounded-2xl bg-indigo-950/30 border border-indigo-500/30">
          <h2 className="text-xl font-semibold text-white">
            5. 7-Day No-Questions-Asked Refund Policy
          </h2>
          <p className="text-sm leading-relaxed">
            All paid plans are processed by <strong>Creem</strong> as our Merchant of Record. If
            you are not satisfied with your SiteReady AI purchase for any reason, you are entitled
            to a <strong>full refund within 7 calendar days of purchase</strong>, no questions
            asked. To request a refund, reply to your Creem purchase receipt or contact Creem
            support with your Creem order ID
            {supportEmail ? (
              <>
                {" "}
                (or email us at{" "}
                <a href={`mailto:${supportEmail}`} className="underline text-indigo-300">
                  {supportEmail}
                </a>
                )
              </>
            ) : null}
            . We may disable the license key associated with a refunded order.
          </p>
        </section>

        <section className="space-y-3 p-5 rounded-2xl bg-amber-500/10 border border-amber-500/20">
          <h2 className="text-xl font-semibold text-amber-200">
            6. Automated Accessibility Checks &amp; Non-Legal-Advice Disclaimer
          </h2>
          <p className="text-sm leading-relaxed text-amber-100/90">{WCAG_AUTOMATED_DISCLAIMER}</p>
          <p className="text-sm leading-relaxed text-amber-100/90">
            SiteReady AI does not guarantee ADA, Section 508, EAA, or WCAG 2.2 AA legal compliance.
            You are solely responsible for conducting manual testing with assistive technologies
            and consulting qualified legal counsel for compliance determinations.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">7. Acceptable Use</h2>
          <p className="text-sm leading-relaxed">
            You agree to submit only publicly reachable HTTP(S) URLs that you own or have
            authorization to inspect. Attempts to probe internal networks, private IP ranges, or
            non-HTTP(S) schemes are automatically blocked and prohibited. Automated abuse of the
            free preview or license endpoints may be rate-limited or blocked.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">8. Limitation of Liability</h2>
          <p className="text-sm leading-relaxed">
            SiteReady AI is provided &ldquo;as is&rdquo; without warranties of any kind. To the
            maximum extent permitted by law, our total liability for any claim arising out of or
            relating to the service is limited to the amount you paid for the applicable plan.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">9. Contact</h2>
          <p className="text-sm leading-relaxed">
            {supportEmail ? (
              <>
                Questions about these Terms:{" "}
                <a href={`mailto:${supportEmail}`} className="underline text-indigo-300">
                  {supportEmail}
                </a>
                . Billing, invoices and refunds are handled by Creem via your purchase receipt.
              </>
            ) : (
              <>
                Billing, invoices and refunds are handled by Creem: reply to your purchase receipt
                or use Creem&rsquo;s customer support with your order ID.
              </>
            )}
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
          <Link href="/terms" className="text-slate-300">
            Terms
          </Link>
          <span>·</span>
          <Link href="/privacy" className="hover:text-slate-300">
            Privacy
          </Link>
        </div>
      </footer>
    </div>
  );
}
