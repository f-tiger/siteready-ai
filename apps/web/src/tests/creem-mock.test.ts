import { describe, expect, it } from "vitest";
import {
  CreemApiError,
  activateCreemLicense,
  buildMockLicenseKey,
  createCreemCheckout,
  getCreemMode,
  isCreemMockMode,
  retrieveCreemCheckout,
  validateCreemLicense,
} from "../lib/creem";

const MOCK_ENV = {
  CREEM_MOCK_MODE: "true",
  CREEM_TEST_MODE: "true",
  NODE_ENV: "development",
  CREEM_PRODUCT_ID: "prod_starter",
  CREEM_PRODUCT_ID_PRO: "prod_pro",
  CREEM_PRODUCT_ID_AGENCY: "prod_agency",
  CREEM_WEBHOOK_SECRET: "whsec_mock_test",
  APP_URL: "http://localhost:3000",
};

const failFetch: typeof fetch = async () => {
  throw new Error("Network must not be used in mock mode");
};

describe("Creem non-production mock mode guards", () => {
  it("activates only when CREEM_MOCK_MODE, CREEM_TEST_MODE are true and NODE_ENV is not production", () => {
    expect(isCreemMockMode(MOCK_ENV)).toBe(true);
    expect(getCreemMode(MOCK_ENV)).toBe("mock");
    expect(isCreemMockMode({ ...MOCK_ENV, NODE_ENV: "production" })).toBe(false);
    expect(isCreemMockMode({ ...MOCK_ENV, CREEM_TEST_MODE: "false" })).toBe(false);
    expect(isCreemMockMode({ ...MOCK_ENV, CREEM_MOCK_MODE: "false" })).toBe(false);
    expect(isCreemMockMode({ ...MOCK_ENV, CREEM_MOCK_MODE: undefined })).toBe(false);
    expect(getCreemMode({ CREEM_TEST_MODE: "true" })).toBe("test");
    expect(getCreemMode({ CREEM_TEST_MODE: "false" })).toBe("live");
  });

  it("falls back to the REAL Creem API (x-api-key) when NODE_ENV=production even if mock is requested", async () => {
    let calledUrl = "";
    let apiKeyHeader = "";
    const fetchFn: typeof fetch = async (input, init) => {
      calledUrl = String(input);
      apiKeyHeader = (init?.headers as Record<string, string>)["x-api-key"];
      return new Response(
        JSON.stringify({ id: "ch_real", status: "pending", checkout_url: "https://checkout.creem.io/ch_real" }),
        { status: 200 }
      );
    };
    const res = await createCreemCheckout({
      targetUrl: "https://example.com/",
      env: { ...MOCK_ENV, NODE_ENV: "production", CREEM_API_KEY: "creem_test_key" },
      fetchFn,
    });
    expect(calledUrl).toBe("https://test-api.creem.io/v1/checkouts");
    expect(apiKeyHeader).toBe("creem_test_key");
    expect(res.id).toBe("ch_real");
  });
});

describe("Creem mock checkout round-trip (stateless signed IDs)", () => {
  it("creates a starter checkout whose URL redirects straight to success_url, then retrieves it as completed", async () => {
    const created = await createCreemCheckout({
      tier: "starter",
      targetUrl: "https://example.com/",
      env: MOCK_ENV,
      fetchFn: failFetch,
    });
    expect(created.id.startsWith("mock_ch_")).toBe(true);
    expect(created.checkout_url).toBe(
      `http://localhost:3000/report?checkout_id=${encodeURIComponent(created.id)}`
    );

    const retrieved = await retrieveCreemCheckout({
      checkoutId: created.id,
      env: MOCK_ENV,
      fetchFn: failFetch,
    });
    expect(retrieved.status).toBe("completed");
    expect(retrieved.product).toMatchObject({ id: "prod_starter" });
    expect(retrieved.metadata).toEqual({ tier: "starter", targetUrl: "https://example.com/" });
    expect(retrieved.license_keys).toBeUndefined();
  });

  it("issues a deterministic mock license key for Pro checkouts and routes URL-less buys to /unlock", async () => {
    const created = await createCreemCheckout({
      tier: "pro",
      successPath: "/unlock",
      requestId: "req_pro_1",
      env: MOCK_ENV,
      fetchFn: failFetch,
    });
    expect(created.checkout_url?.startsWith("http://localhost:3000/unlock?checkout_id=mock_ch_")).toBe(true);

    const retrieved = await retrieveCreemCheckout({ checkoutId: created.id, env: MOCK_ENV });
    expect(retrieved.product).toMatchObject({ id: "prod_pro" });
    expect(retrieved.metadata).toEqual({ tier: "pro" });
    expect(retrieved.license_keys).toHaveLength(1);
    expect(retrieved.license_keys?.[0]).toMatchObject({
      key: buildMockLicenseKey("pro", "req_pro_1", MOCK_ENV),
      status: "inactive",
      activation_limit: 5,
      product_id: "prod_pro",
    });
    expect(retrieved.license_keys?.[0].key).toMatch(/^MOCKP-[0-9A-F]{5}(-[0-9A-F]{5}){3}$/);
  });

  it("rejects tampered or foreign mock checkout IDs with a 404 CreemApiError", async () => {
    const created = await createCreemCheckout({
      targetUrl: "https://example.com/",
      env: MOCK_ENV,
    });
    const [encoded, sig] = created.id.slice("mock_ch_".length).split(".");
    const forged = Buffer.from(
      JSON.stringify({ p: "prod_starter", t: "agency", u: "https://evil.example/", r: "x", iat: 1 })
    ).toString("base64url");

    for (const badId of [
      `mock_ch_${forged}.${sig}`,
      `mock_ch_${encoded}.${"0".repeat(64)}`,
      "ch_real_looking_id",
      "mock_ch_garbage",
    ]) {
      await expect(retrieveCreemCheckout({ checkoutId: badId, env: MOCK_ENV })).rejects.toMatchObject({
        name: "CreemApiError",
        status: 404,
      });
    }

    // Signed with a different secret => invalid
    await expect(
      retrieveCreemCheckout({
        checkoutId: created.id,
        env: { ...MOCK_ENV, CREEM_WEBHOOK_SECRET: "another_secret" },
      })
    ).rejects.toBeInstanceOf(CreemApiError);
  });
});

describe("Creem mock license activate / validate", () => {
  const proKey = buildMockLicenseKey("pro", "seed", MOCK_ENV);
  const agencyKey = buildMockLicenseKey("agency", "seed", MOCK_ENV);

  it("activates a domain instance and validates it later by instance ID", async () => {
    const activated = await activateCreemLicense({
      licenseKey: proKey,
      instanceName: "example.com",
      env: MOCK_ENV,
      fetchFn: failFetch,
    });
    expect(activated).toMatchObject({
      status: "active",
      activation_limit: 5,
      product_id: "prod_pro",
      instance: { name: "example.com", status: "active" },
    });

    const validated = await validateCreemLicense({
      licenseKey: proKey,
      instanceId: activated.instance!.id,
      env: MOCK_ENV,
      fetchFn: failFetch,
    });
    expect(validated.instance?.name).toBe("example.com");
  });

  it("maps agency keys to a 25-activation limit and disabled keys to status=disabled", async () => {
    const agency = await activateCreemLicense({ licenseKey: agencyKey, instanceName: "a.com", env: MOCK_ENV });
    expect(agency).toMatchObject({ activation_limit: 25, product_id: "prod_agency" });

    const disabledKey = proKey.replace(/^MOCKP/, "MOCKD");
    const disabled = await activateCreemLicense({ licenseKey: disabledKey, instanceName: "a.com", env: MOCK_ENV });
    expect(disabled.status).toBe("disabled");
  });

  it("rejects unknown keys and malformed instance IDs with 404", async () => {
    await expect(
      activateCreemLicense({ licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY", instanceName: "a.com", env: MOCK_ENV })
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      validateCreemLicense({ licenseKey: proKey, instanceId: "inst_real", env: MOCK_ENV })
    ).rejects.toMatchObject({ status: 404 });
  });
});
