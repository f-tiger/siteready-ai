import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyRouteEnv, jsonRequest } from "./helpers/route-harness";

vi.mock("@siteready/core-audit", async () =>
  (await import("./helpers/route-harness")).coreAuditMockFactory()
);

import { POST } from "../app/api/checkout/route";

describe("POST /api/checkout (3-tier Creem checkout)", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = applyRouteEnv();
  });
  afterEach(() => restore());

  it("rejects invalid JSON, unknown tiers and malformed promo codes with 400", async () => {
    expect((await POST(jsonRequest("/api/checkout", "{not json"))).status).toBe(400);
    expect((await POST(jsonRequest("/api/checkout", { tier: "enterprise", url: "https://example.com" }))).status).toBe(400);
    expect(
      (await POST(jsonRequest("/api/checkout", { url: "https://example.com", discountCode: "bad code!" }))).status
    ).toBe(400);
  });

  it("requires a URL for the $9.90 Starter tier", async () => {
    const res = await POST(jsonRequest("/api/checkout", { tier: "starter" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/URL is required/);
  });

  it("blocks SSRF targets through url-guard before any checkout is created", async () => {
    for (const url of ["http://localhost:8080", "http://127.0.0.1/admin", "http://169.254.169.254/latest", "file:///etc/passwd"]) {
      const res = await POST(jsonRequest("/api/checkout", { tier: "starter", url }));
      expect(res.status).toBe(400);
      expect((await res.json()).checkoutUrl).toBeUndefined();
    }
  });

  it("returns 503 when a plan's Creem product ID is not configured", async () => {
    restore();
    restore = applyRouteEnv({ CREEM_PRODUCT_ID_PRO: undefined });
    const res = await POST(jsonRequest("/api/checkout", { tier: "pro" }));
    expect(res.status).toBe(503);
  });

  it("creates a Starter checkout redirecting to /report (mock mode)", async () => {
    const res = await POST(jsonRequest("/api/checkout", { url: "https://example.com" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({ tier: "starter", mode: "mock" });
    expect(data.checkoutUrl).toMatch(/^http:\/\/localhost:3000\/report\?checkout_id=mock_ch_/);
  });

  it("creates URL-less Pro/Agency checkouts redirecting to /unlock, and with URL to /report", async () => {
    const pro = await (await POST(jsonRequest("/api/checkout", { tier: "pro" }))).json();
    expect(pro.checkoutUrl).toMatch(/^http:\/\/localhost:3000\/unlock\?checkout_id=mock_ch_/);

    const agency = await (
      await POST(jsonRequest("/api/checkout", { tier: "agency", url: "https://example.com", discountCode: "launch20" }))
    ).json();
    expect(agency.tier).toBe("agency");
    expect(agency.checkoutUrl).toMatch(/\/report\?checkout_id=mock_ch_/);
  });

  it("never leaks CREEM_API_KEY in responses (live-mode error path)", async () => {
    restore();
    restore = applyRouteEnv({ CREEM_MOCK_MODE: "false", CREEM_API_KEY: "creem_super_secret_key" });
    const fetchSpy = vi.fn(async () => new Response("upstream down", { status: 500 }));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const res = await POST(jsonRequest("/api/checkout", { url: "https://example.com" }));
      expect(res.status).toBe(502);
      const text = await res.text();
      expect(text).not.toContain("creem_super_secret_key");
      expect(fetchSpy).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
