import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUTE_TEST_ENV, applyRouteEnv, cookieHeaderFrom, jsonRequest } from "./helpers/route-harness";

vi.mock("@siteready/core-audit", async () =>
  (await import("./helpers/route-harness")).coreAuditMockFactory()
);

import { DELETE, POST } from "../app/api/unlock/license/route";
import { buildMockLicenseKey } from "../lib/creem";
import { toLicenseDomain } from "../lib/license";

const PRO_KEY = buildMockLicenseKey("pro", "license-suite", ROUTE_TEST_ENV);
const AGENCY_KEY = buildMockLicenseKey("agency", "license-suite", ROUTE_TEST_ENV);

describe("toLicenseDomain", () => {
  it("normalizes case and folds www. into the apex domain", () => {
    expect(toLicenseDomain(new URL("https://WWW.Example.com/path"))).toBe("example.com");
    expect(toLicenseDomain(new URL("https://docs.example.com"))).toBe("docs.example.com");
  });
});

describe("POST /api/unlock/license (Pro / Agency, mock mode)", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = applyRouteEnv();
  });
  afterEach(() => restore());

  it("requires a license key or an existing license session", async () => {
    const res = await POST(jsonRequest("/api/unlock/license", { url: "https://example.com" }));
    expect(res.status).toBe(401);
  });

  it("rejects malformed keys with 400", async () => {
    const res = await POST(
      jsonRequest("/api/unlock/license", { url: "https://example.com", licenseKey: "short" })
    );
    expect(res.status).toBe(400);
  });

  it("runs the SSRF guard BEFORE touching the license (blocked URL => 400, not 404)", async () => {
    const res = await POST(
      jsonRequest("/api/unlock/license", {
        url: "http://192.168.1.1/router",
        licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY", // unknown key would 404 if activation ran
      })
    );
    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toHaveLength(0);
  });

  it("returns 404 for unknown keys and 403 for disabled keys", async () => {
    const unknown = await POST(
      jsonRequest("/api/unlock/license", { url: "https://example.com", licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY" })
    );
    expect(unknown.status).toBe(404);

    const disabled = await POST(
      jsonRequest("/api/unlock/license", { url: "https://example.com", licenseKey: PRO_KEY.replace(/^MOCKP/, "MOCKD") })
    );
    expect(disabled.status).toBe(403);
  });

  it("activates a new domain, sets signed HttpOnly license + unlock cookies, then validates on re-scan", async () => {
    const first = await POST(
      jsonRequest("/api/unlock/license", { url: "https://www.example.com/", licenseKey: PRO_KEY.toLowerCase() })
    );
    expect(first.status).toBe(200);
    const data = await first.json();
    expect(data).toMatchObject({
      unlocked: true,
      mode: "mock",
      tier: "pro",
      domain: "example.com",
      activatedNow: true,
      activationLimit: 5,
    });
    expect(data.report.url).toBe("https://www.example.com/");
    expect(data.report.htmlByteLength).toBe(1234); // network-free stub

    const setCookies = first.headers.getSetCookie();
    const licenseCookie = setCookies.find((c) => c.startsWith("siteready_license="));
    expect(licenseCookie).toMatch(/HttpOnly/i);
    expect(licenseCookie).toMatch(/Max-Age=2592000/);
    expect(setCookies.some((c) => c.startsWith("siteready_unlock="))).toBe(true);

    // Re-scan the same site (apex) with only the cookie: must VALIDATE, not activate again.
    const second = await POST(
      jsonRequest("/api/unlock/license", { url: "https://example.com/pricing" }, { cookie: cookieHeaderFrom(first) })
    );
    expect(second.status).toBe(200);
    const again = await second.json();
    expect(again).toMatchObject({ domain: "example.com", activatedNow: false, instanceId: data.instanceId });

    // A different domain on the same session activates a new instance.
    const third = await POST(
      jsonRequest("/api/unlock/license", { url: "https://example.org/" }, { cookie: cookieHeaderFrom(second) })
    );
    expect((await third.json()).activatedNow).toBe(true);
  });

  it("maps agency keys to the agency tier", async () => {
    const data = await (
      await POST(jsonRequest("/api/unlock/license", { url: "https://example.net", licenseKey: AGENCY_KEY }))
    ).json();
    expect(data).toMatchObject({ tier: "agency", activationLimit: 25 });
  });

  it("DELETE clears the license session cookie", async () => {
    const res = await DELETE();
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith("siteready_license="));
    expect(cookie).toMatch(/Max-Age=0/);
  });
});

describe("POST /api/unlock/license (live Creem API contract, stubbed fetch)", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = applyRouteEnv({ CREEM_MOCK_MODE: "false", CREEM_API_KEY: "creem_test_key" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    restore();
  });

  function stubLicense(body: Record<string, unknown>, status = 200) {
    const spy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status })
    );
    vi.stubGlobal("fetch", spy);
    return spy;
  }

  const KEY = "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY";

  it("activates via test-api.creem.io with x-api-key and instance_name = domain", async () => {
    const spy = stubLicense({
      id: "lic_1",
      status: "active",
      key: KEY,
      product_id: "prod_pro",
      activation: 2,
      activation_limit: 5,
      instance: { id: "inst_abc", name: "example.com", status: "active" },
    });
    const res = await POST(jsonRequest("/api/unlock/license", { url: "https://example.com", licenseKey: KEY }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ tier: "pro", activation: 2, activationLimit: 5, instanceId: "inst_abc" });

    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toBe("https://test-api.creem.io/v1/licenses/activate");
    expect((init?.headers as Record<string, string>)["x-api-key"]).toBe("creem_test_key");
    expect(JSON.parse(String(init?.body))).toEqual({ key: KEY, instance_name: "example.com" });
  });

  it("rejects keys issued for unrelated products (403)", async () => {
    stubLicense({
      id: "lic_2",
      status: "active",
      key: KEY,
      product_id: "prod_unrelated_ebook",
      instance: { id: "inst_x", name: "example.com", status: "active" },
    });
    const res = await POST(jsonRequest("/api/unlock/license", { url: "https://example.com", licenseKey: KEY }));
    expect(res.status).toBe(403);
  });

  it("rejects an instance that belongs to another domain (403)", async () => {
    stubLicense({
      id: "lic_3",
      status: "active",
      key: KEY,
      product_id: "prod_pro",
      instance: { id: "inst_y", name: "other-site.com", status: "active" },
    });
    const res = await POST(
      jsonRequest("/api/unlock/license", { url: "https://example.com", licenseKey: KEY, instanceId: "inst_y" })
    );
    expect(res.status).toBe(403);
  });

  it("maps Creem activation-limit errors to 403 and not-found to 404", async () => {
    stubLicense({ message: "Activation limit reached" }, 403);
    expect(
      (await POST(jsonRequest("/api/unlock/license", { url: "https://example.com", licenseKey: KEY }))).status
    ).toBe(403);

    stubLicense({ message: "License not found" }, 404);
    expect(
      (await POST(jsonRequest("/api/unlock/license", { url: "https://example.com", licenseKey: KEY }))).status
    ).toBe(404);
  });
});
