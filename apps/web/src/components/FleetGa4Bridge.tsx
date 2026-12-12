"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { isKnownBotOrCrawlerUserAgent } from "@/lib/seo/ai-referrer-tracker";

export const FLEET_GA4_ID = "G-FZXLMBB5QB";
export const FLEET_GA4_CHOICE_KEY = "fleet_ga4_choice_v1";

const PRIVATE_PATH_PREFIXES = [
  "/auth",
  "/api",
  "/report",
  "/unlock",
  "/checkout",
  "/packs-thanks",
  "/delivery",
  "/account",
] as const;

const PROBE_QUERY_KEYS = ["qa", "__qa", "ci", "__ci", "__probe", "dnt"] as const;
const BOT_OR_PROBE_UA_RE =
  /FleetAnalyticsProbe|agi-site-fleet-heartbeat|Googlebot|Bingbot|Chrome-Lighthouse|HeadlessChrome|Playwright/i;

export function isPrivateAnalyticsPath(pathname: string | null | undefined): boolean {
  if (!pathname) return true;
  const lower = pathname.toLowerCase();
  return PRIVATE_PATH_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`) || lower.startsWith(`${prefix}.`)
  );
}

export function shouldEnableFleetGa4(params: {
  pathname: string | null | undefined;
  search: string;
  storedChoice: string | null;
  webdriver?: boolean;
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
  userAgent?: string;
}): boolean {
  if (isPrivateAnalyticsPath(params.pathname)) return false;
  if (params.storedChoice === "denied") return false;
  if (params.webdriver === true) return false;
  if (params.doNotTrack === "1") return false;
  if (params.globalPrivacyControl === true) return false;
  if (
    params.userAgent &&
    (BOT_OR_PROBE_UA_RE.test(params.userAgent) ||
      isKnownBotOrCrawlerUserAgent(params.userAgent))
  ) {
    return false;
  }

  try {
    const q = new URLSearchParams(params.search);
    if (PROBE_QUERY_KEYS.some((k) => q.has(k))) return false;
    if (q.get("utm_source") === "verify") return false;
  } catch {
    return false;
  }
  return true;
}

function clearGaCookies() {
  if (typeof document === "undefined") return;
  const names = document.cookie
    .split(";")
    .map((c) => c.trim().split("=")[0])
    .filter((name) => name === "_ga" || name.startsWith("_ga_"));
  for (const name of names) {
    document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`;
  }
}

export function FleetGa4Bridge() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const win = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      [key: string]: unknown;
    };
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };

    let storedChoice: string | null = null;
    try {
      storedChoice = window.localStorage.getItem(FLEET_GA4_CHOICE_KEY);
    } catch {
      storedChoice = null;
    }

    const allowed = shouldEnableFleetGa4({
      pathname,
      search: window.location.search,
      storedChoice,
      webdriver: nav.webdriver,
      doNotTrack: nav.doNotTrack,
      globalPrivacyControl: nav.globalPrivacyControl,
      userAgent: nav.userAgent,
    });

    if (!allowed) {
      win[`ga-disable-${FLEET_GA4_ID}`] = true;
      return;
    }

    win[`ga-disable-${FLEET_GA4_ID}`] = false;
    win.dataLayer = win.dataLayer || [];
    if (typeof win.gtag !== "function") {
      win.gtag = function gtag(...args: unknown[]) {
        win.dataLayer?.push(args);
      };
      win.gtag("js", new Date());
    }

    const scriptId = "fleet-ga4-loader";
    if (!document.getElementById(scriptId)) {
      const s = document.createElement("script");
      s.id = scriptId;
      s.async = true;
      s.src = `https://www.googletagmanager.com/gtag/js?id=${FLEET_GA4_ID}`;
      document.head.appendChild(s);
    }

    const cleanPageUrl = `${window.location.origin}${pathname || "/"}`;
    win.gtag("config", FLEET_GA4_ID, {
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: cleanPageUrl,
      page_path: pathname || "/",
    });
  }, [pathname]);

  return null;
}

export function FleetAnalyticsToggle() {
  const [optedOut, setOptedOut] = useState(false);

  useEffect(() => {
    try {
      setOptedOut(window.localStorage.getItem(FLEET_GA4_CHOICE_KEY) === "denied");
    } catch {
      setOptedOut(false);
    }
  }, []);

  function toggle() {
    const nextDenied = !optedOut;
    setOptedOut(nextDenied);
    try {
      window.localStorage.setItem(FLEET_GA4_CHOICE_KEY, nextDenied ? "denied" : "granted");
    } catch {
      // ignore storage errors
    }
    const win = window as unknown as Record<string, unknown>;
    win[`ga-disable-${FLEET_GA4_ID}`] = nextDenied;
    if (nextDenied) {
      delete win.gtag;
      document.getElementById("fleet-ga4-loader")?.remove();
      clearGaCookies();
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      data-analytics-toggle=""
      className="text-xs text-slate-400 hover:text-slate-200 transition underline underline-offset-2 cursor-pointer"
    >
      {optedOut ? "Analytics: Off (enable)" : "Analytics: On (opt out)"}
    </button>
  );
}
