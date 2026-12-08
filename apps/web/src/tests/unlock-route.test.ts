import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyRouteEnv, cookieHeaderFrom, jsonRequest } from "./helpers/route-harness";

vi.mock("@siteready/core-audit", async () =>
  (await import("./helpers/route-harness")).coreAuditMockFactory()
);

import { POST } from "../app/api/unlock/route";
import { createCreemCheckout } from "../lib/creem";

async function mockCheckoutId(params: Parameters<typeof createCreemCheckout>[0] = {}) {
  const checkout = await createCreemCheckout(params);
  return checkout.id;
}

describe("POST /api/unlock (checkout + signed cookie unlock)", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = applyRouteEnv();
  });
  afterEach(() => restore());

  it("returns 401 without checkoutId or a valid unlock cookie", async () => {
    expect((await POST(jsonRequest("/api/unlock", {}))).status).toBe(401);
    const tampered = await POST(
      jsonRequest("/api/unlock", {}, { cookie: "siteready_unlock=eyJmYWtlIjp0cnVlfQ.deadbeef" })
    );
    expect(tampered.status).toBe(401);
  });

  it("unlocks a completed Starter checkout, sets an HttpOnly 48h cookie, and re-unlocks from the cookie alone", async () => {
    const checkoutId = await mockCheckoutId({ tier: "starter", targetUrl: "https://example.com/" });
    const res = await POST(jsonRequest("/api/unlock", { checkoutId }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({ unlocked: true, checkoutId, tier: "starter" });
    expect(data.report.url).toBe("https://example.com/");
    expect(data.report.htmlByteLength).toBe(1234); // proves the network-free stub, not a live fetch
    expect(data.licenseKeys).toBeUndefined();

    const setCookie = res.headers.getSetCookie().join("\n");
    expect(setCookie).toMatch(/siteready_unlock=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/Max-Age=17280\d|Max-Age=17279\d/);

    const again = await POST(jsonRequest("/api/unlock", {}, { cookie: cookieHeaderFrom(res) }));
    expect(again.status).toBe(200);
    expect((await again.json()).report.url).toBe("https://example.com/");
  });

  it("returns 403 starter_window_expired when a $9.90 Starter checkout is replayed after 48 hours", async () => {
    restore();
    restore = applyRouteEnv({
      CREEM_MOCK_MODE: "false",
      CREEM_API_KEY: "creem_test_key",
      CREEM_PRODUCT_ID_STARTER: "prod_3dXQfjWEMWa7gpydvXAO0y",
    });
    const threeDaysAgo = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "ch_old_starter",
          status: "completed",
          created_at: threeDaysAgo,
          product: { id: "prod_3dXQfjWEMWa7gpydvXAO0y" },
          metadata: { tier: "starter", targetUrl: "https://example.com/" },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const res = await POST(jsonRequest("/api/unlock", { checkoutId: "ch_old_starter" }));
      expect(res.status).toBe(403);
      const err = await res.json();
      expect(err.code).toBe("starter_window_expired");
      expect(err.error).toContain("48-hour");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns the Creem-issued license key for URL-less Pro purchases without running an audit", async () => {
    const checkoutId = await mockCheckoutId({ tier: "pro", requestId: "req_unlock_pro" });
    const res = await POST(jsonRequest("/api/unlock", { checkoutId }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({ unlocked: true, tier: "pro", report: null, next: "/unlock" });
    expect(data.licenseKeys).toHaveLength(1);
    expect(data.licenseKeys[0]).toMatch(/^MOCKP-/);
    expect(res.headers.getSetCookie()).toHaveLength(0);
  });

  it("unlocks the purchase URL for Agency checkouts and also returns the license key", async () => {
    const checkoutId = await mockCheckoutId({ tier: "agency", targetUrl: "https://example.org/" });
    const data = await (await POST(jsonRequest("/api/unlock", { checkoutId }))).json();
    expect(data.tier).toBe("agency");
    expect(data.report.url).toBe("https://example.org/");
    expect(data.licenseKeys[0]).toMatch(/^MOCKA-/);
  });

  it("rejects checkouts for products that are not SiteReady plans (403) and forged IDs (404)", async () => {
    const foreign = await mockCheckoutId({ productId: "prod_someone_else", targetUrl: "https://example.com/" });
    expect((await POST(jsonRequest("/api/unlock", { checkoutId: foreign }))).status).toBe(403);
    expect((await POST(jsonRequest("/api/unlock", { checkoutId: "mock_ch_forged.abc" }))).status).toBe(404);
  });

  it("returns 402 for checkouts Creem reports as not completed (live mode, stubbed fetch)", async () => {
    restore();
    restore = applyRouteEnv({ CREEM_MOCK_MODE: "false", CREEM_API_KEY: "creem_test_key" });
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://test-api.creem.io/v1/checkouts?checkout_id=ch_pending");
      expect((init?.headers as Record<string, string>)["x-api-key"]).toBe("creem_test_key");
      return new Response(JSON.stringify({ id: "ch_pending", status: "pending" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const res = await POST(jsonRequest("/api/unlock", { checkoutId: "ch_pending" }));
      expect(res.status).toBe(402);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
