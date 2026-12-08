import { describe, expect, it } from "vitest";
import {
  PRICING_PLANS,
  getConfiguredProductIds,
  getPlan,
  getProductIdForTier,
  isPlanTier,
  resolveTierFromProductId,
} from "../lib/pricing";

describe("pricing catalog ($9.90 / $29 / $99)", () => {
  it("exposes exactly three one-time tiers at $9.90, $29 and $99", () => {
    expect(PRICING_PLANS.map((p) => [p.tier, p.priceUsd, p.billing])).toEqual([
      ["starter", 9.9, "one-time"],
      ["pro", 29, "one-time"],
      ["agency", 99, "one-time"],
    ]);
    expect(PRICING_PLANS.filter((p) => p.highlighted).map((p) => p.tier)).toEqual(["pro"]);
  });

  it("only licensed tiers cover multiple domains", () => {
    expect(getPlan("starter")).toMatchObject({ licensed: false, domains: 1 });
    expect(getPlan("pro")).toMatchObject({ licensed: true, domains: 5 });
    expect(getPlan("agency")).toMatchObject({ licensed: true, domains: 25 });
  });

  it("advertised Agency per-domain price is arithmetically true", () => {
    const agency = getPlan("agency");
    const perDomain = (agency.priceUsd / agency.domains).toFixed(2);
    expect(agency.features.some((f) => f.includes(`$${perDomain}`))).toBe(true);
  });

  it("validates tier names", () => {
    expect(isPlanTier("pro")).toBe(true);
    expect(isPlanTier("enterprise")).toBe(false);
    expect(isPlanTier(undefined)).toBe(false);
  });

  it("resolves product IDs from server-side env with CREEM_PRODUCT_ID as Starter fallback", () => {
    const env = {
      CREEM_PRODUCT_ID: "prod_legacy990",
      CREEM_PRODUCT_ID_PRO: "prod_pro29",
      CREEM_PRODUCT_ID_AGENCY: " prod_agency99 ",
    };
    expect(getProductIdForTier("starter", env)).toBe("prod_legacy990");
    expect(getProductIdForTier("pro", env)).toBe("prod_pro29");
    expect(getProductIdForTier("agency", env)).toBe("prod_agency99");
    expect(getProductIdForTier("starter", { ...env, CREEM_PRODUCT_ID_STARTER: "prod_new990" })).toBe(
      "prod_new990"
    );
    expect(getProductIdForTier("pro", {})).toBeNull();
  });

  it("reverse-maps active and legacy product IDs to tiers", () => {
    const env = { CREEM_PRODUCT_ID: "prod_a", CREEM_PRODUCT_ID_PRO: "prod_b" };
    expect(resolveTierFromProductId("prod_a", env)).toBe("starter");
    expect(resolveTierFromProductId("prod_b", env)).toBe("pro");
    expect(resolveTierFromProductId("prod_1FtJuHnYj2bvv0hqKiw0Au", env)).toBe("pro");
    expect(resolveTierFromProductId("prod_unknown", env)).toBeNull();
    expect(resolveTierFromProductId(undefined, env)).toBeNull();
    expect(getConfiguredProductIds(env)).toEqual(
      expect.arrayContaining(["prod_a", "prod_b", "prod_1FtJuHnYj2bvv0hqKiw0Au"])
    );
    expect(getConfiguredProductIds({})).toEqual([]);
  });
});
