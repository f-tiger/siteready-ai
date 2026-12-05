import Link from "next/link";
import { ShieldCheck } from "lucide-react";

export function SiteHeader() {
  return (
    <header className="border-b border-slate-800/80 bg-slate-950/85 backdrop-blur sticky top-0 z-30">
      <div className="mx-auto max-w-6xl px-6 py-4 flex flex-wrap items-center justify-between gap-4">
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

        <nav aria-label="Primary Navigation" className="flex flex-wrap items-center gap-4 sm:gap-6 text-sm">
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
          <Link
            href="/#audit-form"
            className="px-3 py-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 hover:bg-indigo-500/25 transition font-medium"
          >
            Run Free Audit
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-slate-800/80 bg-slate-950 text-slate-400 text-sm">
      <div className="mx-auto max-w-6xl px-6 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-slate-200 font-medium">
            <ShieldCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            <span>SiteReady AI</span>
          </div>
          <p className="text-xs text-slate-500">
            Deterministic readiness &amp; compliance audits for AI agents and WCAG 2.2 accessibility.
          </p>
          <p className="text-xs text-slate-500">
            &copy; {year} SiteReady AI. All rights reserved.
          </p>
        </div>

        <nav aria-label="Footer Navigation" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <Link href="/llms-txt-generator" className="hover:text-slate-200 transition">
            llms.txt Generator
          </Link>
          <Link href="/wcag-checker" className="hover:text-slate-200 transition">
            WCAG 2.2 Checker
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
          <a href="mailto:thomasedisonfault@gmail.com" className="hover:text-slate-200 transition">
            Support: thomasedisonfault@gmail.com
          </a>
        </nav>
      </div>
    </footer>
  );
}
