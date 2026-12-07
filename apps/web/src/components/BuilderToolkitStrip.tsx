"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Wrench } from "lucide-react";

export const SCAN_COMPLETE_EVENT = "siteready:scan-complete";

export const BUILDER_TOOLKIT_CARDS = [
  {
    id: "bpj-en",
    badge: "AI Coding Quotas · EN",
    text: "Shipping with Cursor, Claude Code, or LLM APIs? Compare verified free tiers & relay caps on BPJ →",
    href: "https://baipiaoji.com/en/coding-access/?utm_source=siteready&utm_medium=post_scan",
    lang: undefined,
  },
  {
    id: "bpj-zh",
    badge: "AI 编程额度核实 · 中文",
    text: "中文开发者入口：查核实过的 AI 编程额度与 API 防爆表计算器（白嫖计）→",
    href: "https://baipiaoji.com/?utm_source=siteready&utm_medium=post_scan_zh",
    lang: "zh-CN",
  },
] as const;

let lastCompletedOnPage = false;

export function notifyScanCompleted(): void {
  lastCompletedOnPage = true;
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new Event(SCAN_COMPLETE_EVENT));
  }
}

export function __resetScanCompletedForTests(): void {
  lastCompletedOnPage = false;
}

/**
 * Compact two-column post-scan "Builder Toolkit" return bridge for developers
 * remediating their stack. Always rendered BELOW primary Creem Fix-Pack Unlock
 * CTAs and Pricing cards so checkout conversion is never cannibalized.
 */
export function BuilderToolkitStrip() {
  return (
    <section
      aria-label="Builder Toolkit"
      data-testid="builder-toolkit-strip"
      className="p-5 rounded-2xl bg-slate-900/45 border border-slate-800/80 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
          <Wrench className="h-4 w-4 text-indigo-400" aria-hidden="true" />
          Builder Toolkit
        </h2>
        <span className="text-xs text-slate-400">
          Verified AI coding quotas &amp; API cost guardrails while fixing your stack
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {BUILDER_TOOLKIT_CARDS.map((card) => (
          <a
            key={card.id}
            href={card.href}
            lang={card.lang}
            target="_blank"
            rel="noopener noreferrer"
            className="group p-4 rounded-xl bg-slate-950/75 hover:bg-slate-900 border border-slate-800/90 hover:border-indigo-500/40 transition flex flex-col justify-between gap-2"
          >
            <span className="inline-flex items-center justify-between gap-2 text-[11px] font-medium text-indigo-300/90">
              <span>{card.badge}</span>
              <ExternalLink
                className="h-3.5 w-3.5 text-slate-500 group-hover:text-indigo-300 transition shrink-0"
                aria-hidden="true"
              />
            </span>
            <span className="text-xs sm:text-sm font-medium text-slate-200 group-hover:text-white leading-relaxed transition">
              {card.text}
            </span>
          </a>
        ))}
      </div>
    </section>
  );
}

/**
 * Homepage gate placed strictly BELOW `#pricing` (`<PricingPlans />`) so the
 * Builder Toolkit strip only appears after a visitor completes a scan and never
 * interrupts Fix-Pack or multi-domain license checkout.
 */
export function PostScanBuilderToolkitGate() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (lastCompletedOnPage) {
      setVisible(true);
    }
    const onComplete = () => setVisible(true);
    window.addEventListener(SCAN_COMPLETE_EVENT, onComplete);
    return () => {
      window.removeEventListener(SCAN_COMPLETE_EVENT, onComplete);
    };
  }, []);

  if (!visible) return null;
  return <BuilderToolkitStrip />;
}
