import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetConversionDedupeForTests,
  isAutomatedBrowser,
  planConversionParams,
  sanitizeConversionParams,
  trackConversion,
} from "@/lib/analytics";

function installBrowser({ webdriver = false, gtag }: { webdriver?: boolean; gtag?: unknown }) {
  vi.stubGlobal("window", { gtag });
  vi.stubGlobal("navigator", { webdriver });
}

describe("conversion analytics hooks", () => {
  beforeEach(() => __resetConversionDedupeForTests());
  afterEach(() => vi.unstubAllGlobals());

  it("is a silent no-op during SSR (no window)", () => {
    expect(typeof window).toBe("undefined");
    expect(trackConversion("scan_submit", { source: "form" })).toBe(false);
  });

  it("is a no-op when gtag is not installed", () => {
    installBrowser({});
    expect(trackConversion("scan_submit", { source: "form" })).toBe(false);
  });

  it("ignores automated (navigator.webdriver) browsers", () => {
    const gtag = vi.fn();
    installBrowser({ webdriver: true, gtag });
    expect(isAutomatedBrowser({ webdriver: true })).toBe(true);
    expect(trackConversion("scan_submit", { source: "form" })).toBe(false);
    expect(gtag).not.toHaveBeenCalled();
  });

  it("sends begin_checkout with $9.90 / $29 / $99 tier params to window.gtag", () => {
    const gtag = vi.fn();
    installBrowser({ gtag });
    for (const [tier, value, label] of [
      ["starter", 9.9, "$9.90"],
      ["pro", 29, "$29"],
      ["agency", 99, "$99"],
    ] as const) {
      expect(trackConversion("begin_checkout", { ...planConversionParams(tier), source: "pricing" })).toBe(true);
      expect(gtag).toHaveBeenLastCalledWith("event", "begin_checkout", {
        tier,
        value,
        currency: "USD",
        price_label: label,
        item_id: `siteready_${tier}`,
        item_name: expect.any(String),
        source: "pricing",
      });
    }
    expect(gtag).toHaveBeenCalledTimes(3);
  });

  it("never forwards URLs, domains, license keys, emails or unknown keys", () => {
    const clean = sanitizeConversionParams({
      source: "https://example.com/page",
      method: "example.com",
      tier: "ABCDE-FGHIJ-KLMNO-PQRST",
      item_name: "user@example.com",
      url: "https://example.com",
      license_key: "KEY",
      error_count: 3,
      activated_now: true,
      value: Number.NaN,
    });
    expect(clean).toEqual({ error_count: 3, activated_now: true });
  });

  it("dedupes unlock_complete per dedupeKey and survives a throwing gtag", () => {
    const gtag = vi.fn();
    installBrowser({ gtag });
    expect(trackConversion("unlock_complete", { method: "checkout" }, { dedupeKey: "ch_1" })).toBe(true);
    expect(trackConversion("unlock_complete", { method: "checkout" }, { dedupeKey: "ch_1" })).toBe(false);
    expect(gtag).toHaveBeenCalledTimes(1);

    installBrowser({
      gtag: () => {
        throw new Error("blocked by extension");
      },
    });
    expect(trackConversion("scan_preview_ready", { total_checks: 10 })).toBe(false);
  });

  it("returns empty params for unknown tiers", () => {
    expect(planConversionParams("enterprise")).toEqual({});
    expect(planConversionParams(null)).toEqual({});
  });

  it("blocks preview/localhost hosts, HeadlessChrome/Playwright/Puppeteer/PhantomJS UAs, ?ci_audit=1, and analytics_opt_out=1", async () => {
    const {
      buildSiteReadyGa4Dimensions,
      isAllowedProductionAnalyticsHost,
      shouldEnableSiteReadyAnalytics,
    } = await import("@/lib/telemetry/siteready-analytics");
    const { shouldEnableFleetGa4 } = await import("@/components/FleetGa4Bridge");

    for (const badHost of ["localhost", "127.0.0.1", "siteready.pages.dev", "preview.workers.dev"]) {
      expect(isAllowedProductionAnalyticsHost(badHost)).toBe(false);
      expect(shouldEnableSiteReadyAnalytics({ pathname: "/", hostname: badHost })).toBe(false);
      expect(
        shouldEnableFleetGa4({ pathname: "/", hostname: badHost, search: "", storedChoice: null })
      ).toBe(false);
    }

    expect(isAllowedProductionAnalyticsHost("siteready.agiscorecard.com")).toBe(true);
    expect(
      shouldEnableSiteReadyAnalytics({
        pathname: "/pricing",
        hostname: "siteready.agiscorecard.com",
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Chrome/131.0.0.0 Safari/537.36",
      })
    ).toBe(true);

    for (const ua of ["HeadlessChrome/131", "Playwright/1.50", "Puppeteer/23", "PhantomJS/2.1"]) {
      expect(
        shouldEnableSiteReadyAnalytics({
          pathname: "/",
          hostname: "siteready.agiscorecard.com",
          userAgent: ua,
        })
      ).toBe(false);
      expect(isAutomatedBrowser({ webdriver: false, userAgent: ua })).toBe(true);
    }

    expect(
      shouldEnableSiteReadyAnalytics({
        pathname: "/",
        hostname: "siteready.agiscorecard.com",
        search: "?ci_audit=1",
      })
    ).toBe(false);
    expect(
      shouldEnableSiteReadyAnalytics({
        pathname: "/",
        hostname: "siteready.agiscorecard.com",
        optOutFlag: "1",
      })
    ).toBe(false);

    expect(buildSiteReadyGa4Dimensions({ pathname: "/eu-battery" }).content_group).toBe(
      "siteready_eu_battery"
    );
    expect(buildSiteReadyGa4Dimensions({ pathname: "/" }).content_group).toBe(
      "siteready_audit_hub"
    );
  });

  it("persists normalized hero scan URL and broadcasts to PricingPlans subscribers without cookies or localStorage", async () => {
    const {
      __resetScannedUrlStoreForTests,
      getPersistedScannedUrl,
      persistScannedUrl,
      subscribeScannedUrl,
    } = await import("@/lib/scanned-url-store");

    __resetScannedUrlStoreForTests();
    const listeners = new Map<string, Set<(e: Event) => void>>();
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { pathname: "/", search: "?utm_source=bpj&utm_medium=prescan", hash: "" },
      history: { state: null, replaceState },
      addEventListener: (type: string, fn: (e: Event) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: Event) => void) => {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent: (event: Event) => {
        listeners.get(event.type)?.forEach((fn) => fn(event));
        return true;
      },
    });

    const received: string[] = [];
    const unsubscribe = subscribeScannedUrl((u) => received.push(u));

    const persisted = persistScannedUrl("myshop.de/products");
    expect(persisted).toBe("https://myshop.de/products");
    expect(getPersistedScannedUrl()).toBe("https://myshop.de/products");
    expect(received).toEqual(["https://myshop.de/products"]);
    expect(replaceState).toHaveBeenCalledWith(
      null,
      "",
      "/?utm_source=bpj&utm_medium=prescan&url=https%3A%2F%2Fmyshop.de%2Fproducts"
    );

    unsubscribe();
    __resetScannedUrlStoreForTests();
  });
});
