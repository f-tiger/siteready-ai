import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CREEM_PROD_BASE_URL,
  CREEM_TEST_BASE_URL,
  createCreemCheckout,
  getCreemBaseUrl,
  retrieveCreemCheckout,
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
      "https://siteready.example/report?checkout_id={checkout_id}"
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
    expect(verifyCreemWebhookSignature(rawBody, validSig, "wrong_secret")).toBe(false);
  });
});
