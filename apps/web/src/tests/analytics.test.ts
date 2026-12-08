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
});
