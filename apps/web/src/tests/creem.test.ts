import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CREEM_PROD_BASE_URL,
  CREEM_TEST_BASE_URL,
  createCreemCheckout,
  getCreemBaseUrl,
  activateCreemLicense,
  retrieveCreemCheckout,
  signCreemWebhookPayload,
  validateCreemLicense,
  verifyCreemWebhookSignature,
} from "../lib/creem";

describe("Creem stateless server-side client & webhook verifier", () => {
  it("selects test-api.creem.io when CREEM_TEST_MODE=true and api.creem.io otherwise", () => {
    expect(getCreemBaseUrl({ CREEM_TEST_MODE: "true" })).toBe(CREEM_TEST_BASE_URL);
    expect(getCreemBaseUrl({ CREEM_TEST_MODE: "false" })).toBe(CREEM_PROD_BASE_URL);
    expect(getCreemBaseUrl({})).toBe(CREEM_PROD_BASE_URL);
  });

  it("sends x-api-key header to test-api.creem.io/v1/checkouts when creating checkout", async () => {
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          id: "ch_test_123",
          status: "pending",
          checkout_url: "https://checkout.creem.io/ch_test_123",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const res = await createCreemCheckout({
      targetUrl: "https://example.com",
      requestId: "req_abc",
      discountCode: "launch20",
      env: {
        CREEM_API_KEY: "creem_test_secret_key",
        CREEM_TEST_MODE: "true",
        CREEM_PRODUCT_ID: "prod_123",
        APP_URL: "https://siteready.example",
      },
      fetchFn: mockFetch,
    });

    expect(capturedUrl).toBe("https://test-api.creem.io/v1/checkouts");
    expect(capturedHeaders["x-api-key"]).toBe("creem_test_secret_key");
    expect(capturedBody.product_id).toBe("prod_123");
    expect(capturedBody.request_id).toBe("req_abc");
    expect(capturedBody.discount_code).toBe("LAUNCH20");
    expect(capturedBody.success_url).toBe(
      "https://siteready.example/report"
    );
    expect(res.checkout_url).toBe("https://checkout.creem.io/ch_test_123");
  });

  it("retrieves checkout via GET /v1/checkouts?checkout_id=... with x-api-key", async () => {
    let capturedUrl = "";
    const mockFetch: typeof fetch = async (input) => {
      capturedUrl = String(input);
      return new Response(
        JSON.stringify({
          id: "ch_test_123",
          status: "completed",
          metadata: { targetUrl: "https://example.com" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const checkout = await retrieveCreemCheckout({
      checkoutId: "ch_test_123",
      env: { CREEM_API_KEY: "creem_test_key", CREEM_TEST_MODE: "true" },
      fetchFn: mockFetch,
    });

    expect(capturedUrl).toBe("https://test-api.creem.io/v1/checkouts?checkout_id=ch_test_123");
    expect(checkout.status).toBe("completed");
  });

  it("verifies HMAC-SHA256 creem-signature and rejects tampered or invalid signatures", () => {
    const secret = "whsec_test_123456";
    const rawBody = JSON.stringify({
      id: "evt_123",
      eventType: "checkout.completed",
      object: { id: "ch_test_123", status: "completed" },
    });

    const validSig = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

    expect(verifyCreemWebhookSignature(rawBody, validSig, secret)).toBe(true);
    expect(verifyCreemWebhookSignature(`${rawBody} `, validSig, secret)).toBe(false);
    expect(verifyCreemWebhookSignature(rawBody, "deadbeef", secret)).toBe(false);
    expect(verifyCreemWebhookSignature(rawBody, "not-hex-zzz", secret)).toBe(false);
    expect(verifyCreemWebhookSignature(rawBody, null, secret)).toBe(false);
    expect(verifyCreemWebhookSignature(rawBody, validSig, "wrong_secret")).toBe(false);const ss=secret.slice(6);expect(verifyCreemWebhookSignature(rawBody,crypto.createHmac("sha256",ss).update(rawBody).digest("hex"),secret)).toBe(true);expect(verifyCreemWebhookSignature(rawBody,crypto.createHmac("sha256",Buffer.from(ss,"base64")).update(rawBody).digest("hex"),secret)).toBe(true);
  });

  it("calls POST /v1/licenses/activate and /validate with x-api-key against the selected base URL", async () => {
    const calls: Array<{ url: string; key: string; body: Record<string, string> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        key: (init?.headers as Record<string, string>)["x-api-key"],
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return new Response(
        JSON.stringify({
          id: "lic_1",
          status: "active",
          key: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY",
          activation: 1,
          activation_limit: 5,
          instance: { id: "inst_1", name: "example.com", status: "active" },
        }),
        { status: 200 }
      );
    };

    await activateCreemLicense({
      licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY",
      instanceName: "example.com",
      env: { CREEM_API_KEY: "creem_live_key", CREEM_TEST_MODE: "false" },
      fetchFn: mockFetch,
    });
    await validateCreemLicense({
      licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY",
      instanceId: "inst_1",
      env: { CREEM_API_KEY: "creem_test_key", CREEM_TEST_MODE: "true" },
      fetchFn: mockFetch,
    });

    expect(calls).toEqual([
      {
        url: "https://api.creem.io/v1/licenses/activate",
        key: "creem_live_key",
        body: { key: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY", instance_name: "example.com" },
      },
      {
        url: "https://test-api.creem.io/v1/licenses/validate",
        key: "creem_test_key",
        body: { key: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY", instance_id: "inst_1" },
      },
    ]);
  });

  it("surfaces upstream Creem HTTP status and message on license errors", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: "Activation limit reached" }), { status: 403 });
    await expect(
      activateCreemLicense({
        licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY",
        instanceName: "example.com",
        env: { CREEM_API_KEY: "k", CREEM_TEST_MODE: "true" },
        fetchFn: mockFetch,
      })
    ).rejects.toMatchObject({ name: "CreemApiError", status: 403, message: expect.stringContaining("Activation limit reached") });
  });

  it("tags checkouts with tier metadata and honors explicit productId / successPath", async () => {
    let body: Record<string, unknown> = {};
    const mockFetch: typeof fetch = async (_input, init) => {
      body = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ id: "ch_1", status: "pending", checkout_url: "https://x" }), {
        status: 200,
      });
    };
    await createCreemCheckout({
      tier: "agency",
      productId: "prod_agency149",
      successPath: "/unlock",
      env: { CREEM_API_KEY: "k", CREEM_TEST_MODE: "true", APP_URL: "https://siteready.example/" },
      fetchFn: mockFetch,
    });
    expect(body.product_id).toBe("prod_agency149");
    expect(body.success_url).toBe("https://siteready.example/unlock");
    expect(body.metadata).toEqual({ tier: "agency" });
  });

  it("signCreemWebhookPayload produces a signature accepted by the verifier", () => {
    const raw = JSON.stringify({ id: "evt_x", eventType: "checkout.completed" });
    expect(verifyCreemWebhookSignature(raw, signCreemWebhookPayload(raw, "s3cret"), "s3cret")).toBe(true);
  });
});
