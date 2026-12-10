import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Minus, ShieldCheck } from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { PricingPlans } from "@/components/PricingPlans";
import { PRICING_PLANS } from "@/lib/pricing";
import { getSiteOrigin } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Pricing — SiteReady AI llms.txt & WCAG 2.2 Fix-Pack ($9.90 / $29 / $99)",
  description:
    "One-time pricing for SiteReady AI: $9.90 Starter Snapshot (1 site, 48h fix window), $29 Indie Pro license (5 domains, unlimited re-scans), $99 Agency license (25 domains). Creem Merchant of Record checkout, 7-day refund.",
  alternates: { canonical: "/pricing" },
};

const FAQ = [
  {
    q: "Is this a subscription?",
    a: "No. All three plans are one-time payments processed by Creem, our Merchant of Record. There is nothing to cancel.",
  },
  {
    q: "How do Pro and Agency licenses work?",
    a: "After checkout Creem issues a license key (shown on the success page and emailed to you). Enter it on /unlock with any website URL: each new domain uses one activation, and re-scanning an already-activated domain is unlimited. www and the apex domain share one activation.",
  },
  {
    q: "Do you store my site data or reports?",
    a: "No. SiteReady AI is 100% stateless with zero databases. Pages are fetched transiently (6s timeout, 1.5MB cap) through an SSRF guard and analyzed in memory. Unlocks use HMAC-signed HttpOnly cookies.",
  },
  {
    q: "Will this make my site legally WCAG / ADA compliant?",
    a: "No tool can guarantee that. Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and are not legal advice. Use the Fix-Pack as an engineering baseline alongside manual assistive-technology testing.",
  },
  {
    q: "What if I'm not happy?",
    a: "Every plan carries a 7-day no-questions-asked refund. Reply to your Creem receipt or request it through Creem with your order ID.",
  },
] as const;

const COMPARISON: Array<{ label: string; values: [boolean | string, boolean | string, boolean | string] }> = [
  { label: "Domains covered", values: ["1", "Up to 5", "Up to 25"] },
  { label: "Complete Nov 2026 v2.1 llms.txt", values: [true, true, true] },
  { label: "All automated WCAG 2.2 AA DOM findings + snippets", values: [true, true, true] },
  { label: "Cursor / Claude Code / Windsurf fix prompt", values: [true, true, true] },
  { label: "Markdown + JSON exports", values: [true, true, true] },
  { label: "Unlimited re-scans of activated domains", values: [false, true, true] },
  { label: "License key (activate domains anytime)", values: [false, true, true] },
];

function Cell({ value }: { value: boolean | string }) {
  if (typeof value === "string") return <span className="text-slate-200">{value}</span>;
  return value ? (
    <CheckCircle2 className="h-4 w-4 text-emerald-400 mx-auto" aria-label="Included" />
  ) : (
    <Minus className="h-4 w-4 text-slate-600 mx-auto" aria-label="Not included" />
  );
}

export default function PricingPage() {
  const origin = getSiteOrigin();
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Product",
        name: "SiteReady AI Fix-Pack",
        description:
          "llms.txt (Nov 2026 llmstxt.org v2.1) generator and automated WCAG 2.2 AA DOM audit Fix-Pack (~35% automated rule coverage; not legal advice).",
        brand: { "@type": "Brand", name: "SiteReady AI" },
        offers: PRICING_PLANS.map((plan) => ({
          "@type": "Offer",
          name: plan.name,
          price: plan.priceUsd.toFixed(2),
          priceCurrency: "USD",
          url: `${origin}/pricing`,
          availability: "https://schema.org/InStock",
        })),
      },
      {
        "@type": "FAQPage",
        mainEntity: FAQ.map((item) => ({
          "@type": "Question",
          name: item.q,
          acceptedAnswer: { "@type": "Answer", text: item.a },
        })),
      },
    ],
  };

  return (
    <div className="min-h-screen flex flex-col">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-12 space-y-16">
        <section className="text-center space-y-4 max-w-3xl mx-auto">
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-white">
            Ship an AI-ready, more accessible site today
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Start with a free preview. Pay once to unlock the complete{" "}
            <code className="text-indigo-300">llms.txt</code>, every automated WCAG 2.2 AA finding,
            and a paste-ready AI fix prompt. No subscription, no account.
          </p>
        </section>

        <section aria-label="Plans">
          <PricingPlans headingLevel="h2" />
        </section>

        <section aria-labelledby="compare-heading" className="space-y-4">
          <h2 id="compare-heading" className="text-2xl font-bold text-white text-center">
            Compare plans
          </h2>
          <div className="overflow-x-auto rounded-2xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/80 text-slate-300">
                <tr>
                  <th scope="col" className="text-left px-4 py-3 font-medium">
                    Feature
                  </th>
                  {PRICING_PLANS.map((plan) => (
                    <th key={plan.tier} scope="col" className="px-4 py-3 font-semibold text-white text-center">
                      {plan.name}
                      <span className="block text-xs font-normal text-slate-400">{plan.priceLabel} one-time</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {COMPARISON.map((row) => (
                  <tr key={row.label} className="bg-slate-950/40">
                    <th scope="row" className="text-left px-4 py-3 font-normal text-slate-300">
                      {row.label}
                    </th>
                    {row.values.map((v, i) => (
                      <td key={i} className="px-4 py-3 text-center">
                        <Cell value={v} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="faq-heading" className="max-w-3xl mx-auto space-y-4">
          <h2 id="faq-heading" className="text-2xl font-bold text-white text-center">
            Frequently asked questions
          </h2>
          <div className="space-y-3">
            {FAQ.map((item) => (
              <details
                key={item.q}
                className="group p-5 rounded-2xl bg-slate-900/60 border border-slate-800"
              >
                <summary className="cursor-pointer font-semibold text-white list-none flex justify-between gap-4">
                  {item.q}
                  <span className="text-slate-500 group-open:rotate-45 transition" aria-hidden="true">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm text-slate-300 leading-relaxed">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="max-w-3xl mx-auto p-5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-100/90 text-xs space-y-2">
          <p className="flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{WCAG_AUTOMATED_DISCLAIMER}</span>
          </p>
          <p>
            Payments are processed by Creem as Merchant of Record. See our{" "}
            <Link href="/terms" className="underline">
              Terms &amp; Refund Policy
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="underline">
              Privacy Policy
            </Link>
            . Already have a license?{" "}
            <Link href="/unlock" className="underline">
              Unlock here
            </Link>
            .
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
