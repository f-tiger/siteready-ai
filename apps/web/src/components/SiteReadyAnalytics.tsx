"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import {
  COOKIELESS_CONSENT_DEFAULTS,
  buildCookielessGa4ConfigParams,
  buildSiteReadyGa4Dimensions,
  emitSiteReadyClientFunnelEvent,
  isLegacyAgiScorecardHost,
  resolveSiteReadyGaId,
  shouldEnableSiteReadyAnalytics,
} from "@/lib/telemetry/siteready-analytics";
import { isEphemeralAnalyticsOptedOut } from "./FleetGa4Bridge";

const AUDIT_SURFACE_PATH_RE =
  /^\/(?:scorecard\/eu-audit\/[^/]+|eu-battery(?:\/|$)|de\/lieferanten-batteriepass-check(?:\/|$))/i;

/**
 * SiteReadyAnalytics — Isolated Cookieless GA4 Data Stream & First-Party Funnel Beacon
 *
 * 1. Supports `NEXT_PUBLIC_SITEREADY_GA_ID` for physical GA4 property/stream isolation
 *    (falling back safely to `G-FZXLMBB5QB` with `app_surface: "siteready"` + `page_hostname`
 *    when unset). Never loads `NEXT_PUBLIC_SITEREADY_GA_ID` on non-SiteReady legacy AGI Scorecard
 *    pages (`agiscorecard.com` / `www.agiscorecard.com`).
 * 2. Enforces EU TDDDG § 25 cookieless Consent Mode v2 (`analytics_storage: "denied"`,
 *    `ad_storage: "denied"`, `ad_user_data: "denied"`, `ad_personalization: "denied"`,
 *    `client_storage: "none"`). Never reads or writes `document.cookie`, `localStorage`,
 *    `sessionStorage`, or `indexedDB`.
 * 3. Automatically skips `?internal=1`, `navigator.webdriver === true`, DNT/GPC, and bots/probes.
 * 4. Emits first-party `sr_audit_viewed` and 10-second engaged `sr_audit_engaged` beacons on
 *    audit & EU Battery compliance surfaces.
 */
export function SiteReadyAnalytics() {
  const pathname = usePathname();
  const pointerMovesRef = useRef(0);
  const maxScrollPctRef = useRef(0);

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const search = window.location.search || "";
    const referer = document.referrer || "";
    const hostname = window.location.hostname || "siteready.agiscorecard.com";
    const origin = window.location.origin || "https://siteready.agiscorecard.com";
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };

    const { measurementId, isDedicatedStream } = resolveSiteReadyGaId();
    const win = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      __srConsentInitialized?: boolean;
      [key: string]: unknown;
    };

    if (isLegacyAgiScorecardHost(hostname) || isEphemeralAnalyticsOptedOut()) {
      if (isDedicatedStream) {
        win[`ga-disable-${measurementId}`] = true;
      }
      return;
    }

    const allowed = shouldEnableSiteReadyAnalytics({
      pathname,
      search,
      webdriver: nav.webdriver,
      doNotTrack: nav.doNotTrack,
      globalPrivacyControl: nav.globalPrivacyControl,
      userAgent: nav.userAgent,
    });

    if (!allowed) {
      win[`ga-disable-${measurementId}`] = true;
      return;
    }

    win[`ga-disable-${measurementId}`] = false;
    win.dataLayer = win.dataLayer || [];
    if (typeof win.gtag !== "function") {
      win.gtag = function gtag(...args: unknown[]) {
        win.dataLayer?.push(args);
      };
    }

    if (!win.__srConsentInitialized) {
      win.gtag("consent", "default", { ...COOKIELESS_CONSENT_DEFAULTS });
      win.gtag("js", new Date());
      win.__srConsentInitialized = true;
    }

    if (isDedicatedStream) {
      const scriptId = "siteready-ga4-loader";
      if (!document.getElementById(scriptId)) {
        const s = document.createElement("script");
        s.id = scriptId;
        s.async = true;
        s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(
          measurementId
        )}`;
        document.head.appendChild(s);
      }

      const configParams = buildCookielessGa4ConfigParams({
        pathname,
        search,
        referer,
        origin,
        hostname,
        sendPageView: false,
      });
      win.gtag("config", measurementId, configParams);

      const dims = buildSiteReadyGa4Dimensions({
        pathname,
        search,
        referer,
        hostname,
      });
      win.gtag("event", "page_view", {
        send_to: measurementId,
        page_location: `${origin}${pathname || "/"}`,
        page_path: pathname || "/",
        ...dims,
      });
    }
  }, [pathname]);

  // First-party cookieless `sr_audit_viewed` + 10s active interaction `sr_audit_engaged` on audit surfaces
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const safePath = pathname || "/";
    if (!AUDIT_SURFACE_PATH_RE.test(safePath)) return;

    pointerMovesRef.current = 0;
    maxScrollPctRef.current = 0;
    let tenSecElapsed = false;

    emitSiteReadyClientFunnelEvent({
      event: "sr_audit_viewed",
      dedupeKey: `sr_audit_viewed:${safePath}:${window.location.search}`,
    });

    const maybeFlushEngaged = (trigger: string) => {
      if (pointerMovesRef.current >= 2 || maxScrollPctRef.current >= 10) {
        emitSiteReadyClientFunnelEvent({
          event: "sr_audit_engaged",
          engagementTrigger: trigger,
          pointerMoves: pointerMovesRef.current,
          scrollPct: maxScrollPctRef.current,
          dedupeKey: `sr_audit_engaged:${safePath}`,
        });
      }
    };

    const onPointerMove = () => {
      pointerMovesRef.current = Math.min(pointerMovesRef.current + 1, 500);
      if (tenSecElapsed) {
        maybeFlushEngaged("engaged_10s");
      }
    };

    const onScroll = () => {
      const docEl = document.documentElement;
      const scrollable = Math.max(docEl.scrollHeight - window.innerHeight, 1);
      const pct = Math.min(
        100,
        Math.max(0, Math.round((window.scrollY / scrollable) * 100))
      );
      if (pct > maxScrollPctRef.current) {
        maxScrollPctRef.current = pct;
      }
      if (tenSecElapsed) {
        maybeFlushEngaged("engaged_10s");
      }
    };

    const onToggleDetails = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target && target.tagName === "DETAILS" && (target as HTMLDetailsElement).open) {
        emitSiteReadyClientFunnelEvent({
          event: "sr_audit_engaged",
          engagementTrigger: "details_expand",
          pointerMoves: pointerMovesRef.current,
          scrollPct: maxScrollPctRef.current,
          explicitClick: true,
          dedupeKey: `sr_audit_engaged:${safePath}`,
        });
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("toggle", onToggleDetails, true);

    const timer = window.setTimeout(() => {
      tenSecElapsed = true;
      maybeFlushEngaged("engaged_10s");
    }, 10_000);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("toggle", onToggleDetails, true);
      window.clearTimeout(timer);
    };
  }, [pathname]);

  return null;
}
