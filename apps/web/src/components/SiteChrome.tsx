import Link from "next/link";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { HEADER_VERSION } from "@/lib/fleet-account";
import { FleetAnalyticsToggle } from "./FleetGa4Bridge";

export const ECOSYSTEM_NAV_LINKS = [
  {
    name: "AGI Scorecard",
    descriptor: "Empirical AI Benchmarks & 2027 Tracker",
    href: "https://agiscorecard.com/?utm_source=siteready&utm_medium=ecosystem_nav",
  },
  {
    name: "BPJ Quota Hub",
    descriptor: "Verified Cursor, Claude Code & LLM API Free Tiers",
    href: "https://baipiaoji.com/en/coding-access/?utm_source=siteready&utm_medium=ecosystem_nav",
  },
] as const;

export function SiteHeader({ privatePage = false }: { privatePage?: boolean } = {}) {
  return (
    <header className="border-b border-slate-800/80 bg-slate-950/85 backdrop-blur sticky top-0 z-30">
      <div
        {...(!privatePage ? { "data-fleet-header": HEADER_VERSION } : {})}
        className="mx-auto max-w-6xl px-6 py-4 flex flex-wrap items-center justify-between gap-4"
      >
        <Link href="/" className="flex items-center gap-2.5 group">
          <ShieldCheck
            className="h-6 w-6 text-indigo-400 group-hover:text-indigo-300 transition"
            aria-hidden="true"
          />
          <span className="font-semibold tracking-tight text-lg text-white">SiteReady AI</span>
          <span className="hidden sm:inline-block text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-300">
            Zero-DB Edge
          </span>
        </Link>

        <nav aria-label="Primary Navigation" className="flex flex-wrap items-center gap-4 sm:gap-5 text-sm">
          <Link href="/eu-battery" className="text-emerald-300 hover:text-white font-medium transition">
            EU Battery DPP
          </Link>
          <Link href="/bfsg-accessibility-checker" className="text-slate-300 hover:text-white transition">
            BFSG Checker
          </Link>
          <Link href="/ai-agent-readiness-checker" className="text-slate-300 hover:text-white transition">
            AI Readiness
          </Link>
          <Link href="/llms-txt-generator" className="text-slate-300 hover:text-white transition">
            llms.txt Generator
          </Link>
          <Link href="/wcag-checker" className="text-slate-300 hover:text-white transition">
            WCAG 2.2 Checker
          </Link>
          <Link href="/benchmarks" className="text-slate-300 hover:text-white transition">
            Live Benchmarks
          </Link>
          <Link href="/pricing" className="text-slate-300 hover:text-white transition">
            Pricing
          </Link>
          <span
            aria-hidden="true"
            className="hidden lg:inline-block h-4 w-px bg-slate-800"
          />
          {ECOSYSTEM_NAV_LINKS.map((item) => (
            <a
              key={item.name}
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              title={`${item.name} — ${item.descriptor}`}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 transition"
            >
              <span>{item.name}</span>
              <ExternalLink className="h-3 w-3 text-slate-500" aria-hidden="true" />
            </a>
          ))}
          <Link
            href="/#audit-form"
            className="px-3 py-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 hover:bg-indigo-500/25 transition font-medium"
          >
            Run Free Audit
          </Link>
          {!privatePage && (
            <span className="fleet-account-entry inline-flex">
              <a
                data-fleet-account-entry=""
                href="/auth/account?next=%2F&lang=en"
                target="_blank"
                rel="nofollow noopener noreferrer"
                title="Opens in a new tab"
                aria-label="Free account, Opens in a new tab"
                className="max-w-[160px] truncate px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:border-slate-500 hover:text-white transition text-xs font-medium"
              >
                Free account
              </a>
            </span>
          )}
        </nav>
      </div>
      {!privatePage && <script defer src="/auth/nav.js" />}
    </header>
  );
}

export function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-slate-800/80 bg-slate-950 text-slate-400 text-sm">
      <div className="mx-auto max-w-6xl px-6 py-10 space-y-6">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-200 font-medium">
              <ShieldCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
              <span>SiteReady AI (by AGI Scorecard)</span>
            </div>
            <p className="text-xs text-slate-500">
              Deterministic readiness &amp; compliance audits for AI agents, llms.txt v2.1, WCAG 2.2
              accessibility, and EU Battery DPP.
            </p>
            <p className="text-xs text-slate-500">
              &copy; {year} SiteReady AI · Official AGI Scorecard Sub-Platform. All rights reserved.
            </p>
          </div>

          <nav aria-label="Footer Navigation" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            <Link href="/ai-agent-readiness-checker" className="hover:text-slate-200 transition">
              AI-Agent Readiness Checker
            </Link>
            <Link href="/llms-txt-generator" className="hover:text-slate-200 transition">
              llms.txt Generator
            </Link>
            <Link href="/wcag-checker" className="hover:text-slate-200 transition">
              WCAG 2.2 Checker
            </Link>
            <Link href="/eu-battery" className="hover:text-slate-200 transition">
              EU Battery DPP
            </Link>
            <Link href="/eu-battery-passport-qr-generator" className="hover:text-slate-200 transition">
              Battery QR Generator
            </Link>
            <Link href="/bfsg-accessibility-checker" className="hover:text-slate-200 transition">
              BFSG Checker
            </Link>
            <Link href="/benchmarks" className="hover:text-slate-200 transition">
              Live Benchmarks
            </Link>
            <Link href="/pricing" className="hover:text-slate-200 transition">
              Pricing
            </Link>
            <a href="/llms.txt" className="hover:text-slate-200 transition">
              llms.txt
            </a>
            <a href="/feed.xml" className="hover:text-slate-200 transition">
              feed.xml
            </a>
            <Link href="/terms" className="hover:text-slate-200 transition">
              Terms &amp; Refund Policy
            </Link>
            <Link href="/privacy" className="hover:text-slate-200 transition">
              Privacy Policy
            </Link>
            <a href="mailto:support@agiscorecard.com" className="hover:text-slate-200 transition">
              Support: support@agiscorecard.com
            </a>
            <FleetAnalyticsToggle />
          </nav>
        </div>

        <nav
          aria-label="EU Battery DPP and BFSG Compliance Guides"
          className="pt-5 border-t border-slate-900 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400"
        >
          <span className="text-[11px] uppercase tracking-wider text-emerald-400/90 font-medium">
            EU Tools &amp; DE Guides
          </span>
          <Link href="/eu-battery/tools/gs1-battery-qr-checker" className="hover:text-slate-200 transition">
            GS1 Battery QR Checker
          </Link>
          <Link href="/eu-battery/tools/bfsg-statement-generator" className="hover:text-slate-200 transition">
            BFSG Statement Generator
          </Link>
          <Link href="/de/lieferanten-batteriepass-check" className="hover:text-slate-200 transition">
            DE Lieferanten Batteriepass-Check
          </Link>
          <Link href="/eu-battery/guides/de/lmt-ebike-battery-passport-2027" className="hover:text-slate-200 transition">
            LMT E-Bike Batteriepass 2027
          </Link>
          <Link href="/eu-battery/guides/de/balcony-storage-over-2kwh-dpp-checklist" className="hover:text-slate-200 transition">
            Balkonkraftwerk &gt;2kWh DPP
          </Link>
          <Link href="/eu-battery/guides/de/shopify-woocommerce-bfsg-warning-letter-defense" className="hover:text-slate-200 transition">
            BFSG Abmahn-Abwehr (Shopify/Woo)
          </Link>
        </nav>

        <nav
          aria-label="Sister Products Ecosystem"
          className="pt-5 border-t border-slate-900 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-400"
        >
          <span className="text-[11px] uppercase tracking-wider text-slate-500 font-medium">
            Ecosystem
          </span>
          {ECOSYSTEM_NAV_LINKS.map((item) => (
            <a
              key={item.name}
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 hover:text-slate-200 transition"
            >
              <strong className="font-medium text-slate-300">{item.name}</strong>
              <span className="text-slate-500">— {item.descriptor}</span>
              <ExternalLink className="h-3 w-3 text-slate-500 shrink-0" aria-hidden="true" />
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}
