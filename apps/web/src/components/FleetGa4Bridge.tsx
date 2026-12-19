"use client";

/**
 * FleetGa4Bridge — Legacy `agiscorecard.com` Fallback & Stream Isolation Guard
 *
 * Telemetry Governance (`GEMINI.md` §1 & `AGENTS.md`):
 * 1. `(marketing)` routes on `siteready.agiscorecard.com` report via dedicated cookieless
 *    Consent Mode v2 stream `G-PJXS6PG6EG` (`SiteReadyAnalytics`, registered in
 *    `agi-site/tools/fleet-analytics/registry.json`). On the dedicated SiteReady host,
 *    `FleetGa4Bridge` sets `window["ga-disable-G-FZXLMBB5QB"] = true` and exits immediately
 *    to prevent double-counting, while preserving `G-FZXLMBB5QB` fallback reporting on
 *    legacy `agiscorecard.com` / `www.agiscorecard.com`.
 * 2. Statutory GS1 Digital Link customer compliance documents under `/(dpp)/01/*` and
 *    `/(dpp)/p/*` (`apps/web/src/app/(dpp)/layout.tsx`) render outside `(marketing)` in a
 *    100% zero-cookie, zero-GA4, and zero-external-fonts root layout (and `/01` + `/p`
 *    prefixes are additionally hard-blocked in `PRIVATE_PATH_PREFIXES`).
 */

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { isKnownBotOrCrawlerUserAgent } from "@/lib/seo/ai-referrer-tracker";
import {
  COOKIELESS_CONSENT_DEFAULTS,
  buildSiteReadyGa4Dimensions,
  installCookielessGtagQueue,
  isAllowedProductionAnalyticsHost,
  resolveActiveGa4StreamForHost,
  resolveSiteReadyGaId,
} from "@/lib/telemetry/siteready-analytics";

export const FLEET_GA4_ID = "G-FZXLMBB5QB";
export const FLEET_GA4_CHOICE_KEY = "fleet_ga4_choice_v1";

/**
 * Ephemeral in-memory opt-out flag so zero `document.cookie`, `localStorage`,
 * `sessionStorage`, or `indexedDB` writes ever occur under EU TDDDG § 25.
 */
let ephemeralFleetOptOutChoice: "denied" | "granted" | null = null;

export function isEphemeralAnalyticsOptedOut(): boolean {
  return ephemeralFleetOptOutChoice === "denied";
}

const PRIVATE_PATH_PREFIXES = [
  "/01",
  "/p",
  "/auth",
  "/api",
  "/report",
  "/unlock",
  "/checkout",
  "/packs-thanks",
  "/delivery",
  "/account",
] as const;

const PROBE_QUERY_KEYS = [
  "internal",
  "qa",
  "__qa",
  "ci",
  "__ci",
  "ci_audit",
  "__probe",
  "dnt",
] as const;
const BOT_OR_PROBE_UA_RE =
  /SiteReadyInternalProbe|FleetAnalyticsProbe|agi-site-fleet-heartbeat|Googlebot|Bingbot|Chrome-Lighthouse|HeadlessChrome|Playwright|Puppeteer|PhantomJS|Selenium|WebDriver/i;

export function isPrivateAnalyticsPath(pathname: string | null | undefined): boolean {
  if (!pathname) return true;
  const lower = pathname.toLowerCase();
  return PRIVATE_PATH_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`) || lower.startsWith(`${prefix}.`)
  );
}

export function shouldEnableFleetGa4(params: {
  pathname: string | null | undefined;
  hostname?: string | null;
  search: string;
  storedChoice: string | null;
  optOutFlag?: string | null;
  webdriver?: boolean;
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
  userAgent?: string;
}): boolean {
  if (isPrivateAnalyticsPath(params.pathname)) return false;
  if (
    params.hostname !== undefined &&
    params.hostname !== null &&
    !isAllowedProductionAnalyticsHost(params.hostname)
  ) {
    return false;
  }
  if (params.storedChoice === "denied" || params.optOutFlag === "1") return false;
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
    for (const k of PROBE_QUERY_KEYS) {
      if (k === "internal") {
        const v = (q.get("internal") ?? "").trim().toLowerCase();
        if (q.has("internal") && v !== "0" && v !== "false") return false;
      } else if (q.has(k)) {
        return false;
      }
    }
    if (q.get("utm_source") === "verify") return false;
  } catch {
    return false;
  }
  return true;
}

export function FleetGa4Bridge() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const win = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      __srConsentInitialized?: boolean;
      [key: string]: unknown;
    };

    // Physical stream isolation: when dedicated SiteReady stream (e.g. G-PJXS6PG6EG) is configured
    // on SiteReady business routes, ONLY SiteReadyAnalytics loads G-PJXS6PG6EG — never load G-FZXLMBB5QB.
    const streamRoute = resolveActiveGa4StreamForHost({
      hostname: window.location.hostname,
    });
    if (streamRoute.owner === "siteready_dedicated") {
      win[`ga-disable-${FLEET_GA4_ID}`] = true;
      return;
    }

    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
    let optOutFlag: string | null = null;
    try {
      optOutFlag = window.localStorage?.getItem("analytics_opt_out") ?? null;
    } catch {
      optOutFlag = null;
    }

    const allowed = shouldEnableFleetGa4({
      pathname,
      hostname: window.location.hostname,
      search: window.location.search,
      storedChoice: ephemeralFleetOptOutChoice,
      optOutFlag,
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
    const gtag = installCookielessGtagQueue(win);

    if (!win.__srConsentInitialized) {
      gtag("consent", "default", { ...COOKIELESS_CONSENT_DEFAULTS });
      gtag("js", new Date());
      win.__srConsentInitialized = true;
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
    const dims = buildSiteReadyGa4Dimensions({
      pathname,
      search: window.location.search,
      referer: document.referrer,
      hostname: window.location.hostname,
    });

    gtag("config", FLEET_GA4_ID, {
      anonymize_ip: true,
      client_storage: "none",
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: cleanPageUrl,
      page_path: pathname || "/",
      ...dims,
    });
  }, [pathname]);

  return null;
}

export function FleetAnalyticsToggle() {
  const [optedOut, setOptedOut] = useState(
    () => ephemeralFleetOptOutChoice === "denied"
  );

  function toggle() {
    const nextDenied = !optedOut;
    setOptedOut(nextDenied);
    ephemeralFleetOptOutChoice = nextDenied ? "denied" : "granted";
    const win = window as unknown as Record<string, unknown>;
    const { measurementId } = resolveSiteReadyGaId();
    win[`ga-disable-${FLEET_GA4_ID}`] = nextDenied;
    win[`ga-disable-${measurementId}`] = nextDenied;
    if (nextDenied) {
      delete win.gtag;
      document.getElementById("fleet-ga4-loader")?.remove();
      document.getElementById("siteready-ga4-loader")?.remove();
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      data-analytics-toggle=""
      className="inline-flex items-center min-h-[44px] py-2 text-xs text-slate-400 hover:text-slate-200 transition underline underline-offset-2 cursor-pointer"
    >
      {optedOut ? "Analytics: Off (enable)" : "Analytics: On (opt out)"}
    </button>
  );
}
