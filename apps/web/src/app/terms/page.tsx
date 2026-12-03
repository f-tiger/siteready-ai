import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";

export const metadata: Metadata = {
  title: "Terms of Service — SiteReady AI",
  description:
    "Terms of Service, 7-day no-questions-asked refund policy, and WCAG automated check disclaimer for SiteReady AI.",
};

export default function TermsPage() {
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
            automated DOM checks against publicly accessible web pages.
          </p>
        </section>

        <section className="space-y-3 p-5 rounded-2xl bg-indigo-950/30 border border-indigo-500/30">
          <h2 className="text-xl font-semibold text-white">
            2. 7-Day No-Questions-Asked Refund Policy
          </h2>
          <p className="text-sm leading-relaxed">
            All paid report unlocks are processed by <strong>Creem</strong> as our Merchant of
            Record. If you are not satisfied with your unlocked SiteReady AI report for any reason,
            you are entitled to a <strong>full refund within 7 calendar days of purchase</strong>,
            no questions asked. To request a refund, reply to your Creem purchase receipt or
            contact support with your Creem order ID.
          </p>
        </section>

        <section className="space-y-3 p-5 rounded-2xl bg-amber-500/10 border border-amber-500/20">
          <h2 className="text-xl font-semibold text-amber-200">
            3. Automated Accessibility Checks &amp; Non-Legal-Advice Disclaimer
          </h2>
          <p className="text-sm leading-relaxed text-amber-100/90">{WCAG_AUTOMATED_DISCLAIMER}</p>
          <p className="text-sm leading-relaxed text-amber-100/90">
            SiteReady AI does not guarantee ADA, Section 508, EAA, or WCAG 2.2 AA legal compliance.
            You are solely responsible for conducting manual testing with assistive technologies
            and consulting qualified legal counsel for compliance determinations.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">4. Acceptable Use</h2>
          <p className="text-sm leading-relaxed">
            You agree to submit only publicly reachable HTTP(S) URLs that you own or have
            authorization to inspect. Attempts to probe internal networks, private IP ranges, or
            non-HTTP(S) schemes are automatically blocked and prohibited.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-white">5. Limitation of Liability</h2>
          <p className="text-sm leading-relaxed">
            SiteReady AI is provided &ldquo;as is&rdquo; without warranties of any kind. To the
            maximum extent permitted by law, our total liability for any claim arising out of or
            relating to the service is limited to the amount you paid for the applicable report.
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-800/80 py-6 text-center text-xs text-slate-500">
        <div className="flex items-center justify-center gap-4">
          <Link href="/" className="hover:text-slate-300">
            Home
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
