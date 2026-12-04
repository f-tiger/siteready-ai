import crypto from "node:crypto";

export const CREEM_TEST_BASE_URL = "https://test-api.creem.io";
export const CREEM_PROD_BASE_URL = "https://api.creem.io";

export interface CreemEnv {
  CREEM_API_KEY?: string;
  CREEM_TEST_MODE?: string;
  CREEM_PRODUCT_ID?: string;
  CREEM_WEBHOOK_SECRET?: string;
  APP_URL?: string;
  [key: string]: string | undefined;
}

export function getCreemBaseUrl(env: CreemEnv = process.env): string {
  return env.CREEM_TEST_MODE === "true" ? CREEM_TEST_BASE_URL : CREEM_PROD_BASE_URL;
}

export interface CreemCheckoutResponse {
  id: string;
  mode?: "test" | "prod" | string;
  object?: string;
  status: string;
  checkout_url?: string;
  product?: string | { id: string; name?: string };
  request_id?: string;
  metadata?: Record<string, string>;
}

/**
 * Creates a Creem Checkout session strictly server-side using x-api-key.
 */
export async function createCreemCheckout(params: {
  targetUrl: string;
  requestId?: string;
  customerEmail?: string;
  discountCode?: string;
  env?: CreemEnv;
  fetchFn?: typeof fetch;
}): Promise<CreemCheckoutResponse> {
  const env = params.env ?? process.env;
  const fetchFn = params.fetchFn ?? globalThis.fetch;

  const apiKey = env.CREEM_API_KEY?.trim();
  const productId = env.CREEM_PRODUCT_ID?.trim();
  const appUrl = (env.APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, "");

  if (!apiKey) {
    throw new Error("Server misconfiguration: CREEM_API_KEY is not set.");
  }
  if (!productId) {
    throw new Error("Server misconfiguration: CREEM_PRODUCT_ID is not set.");
  }

  const baseUrl = getCreemBaseUrl(env);
  const requestId = params.requestId ?? `sr_${crypto.randomUUID()}`;
  const successUrl = `${appUrl}/report?checkout_id={checkout_id}`;

  const body: Record<string, unknown> = {
    product_id: productId,
    request_id: requestId,
    success_url: successUrl,
    metadata: {
      targetUrl: params.targetUrl,
    },
  };

  if (params.customerEmail) {
    body.customer = { email: params.customerEmail };
  }

  if (params.discountCode?.trim()) {
    body.discount_code = params.discountCode.trim().toUpperCase();
  }

  const response = await fetchFn(`${baseUrl}/v1/checkouts`, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Creem checkout creation failed (HTTP ${response.status}): ${errText}`);
  }

  return (await response.json()) as CreemCheckoutResponse;
}

/**
 * Retrieves an existing Creem Checkout session server-side via GET /v1/checkouts?checkout_id=...
 */
export async function retrieveCreemCheckout(params: {
  checkoutId: string;
  env?: CreemEnv;
  fetchFn?: typeof fetch;
}): Promise<CreemCheckoutResponse> {
  const env = params.env ?? process.env;
  const fetchFn = params.fetchFn ?? globalThis.fetch;

  const apiKey = env.CREEM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Server misconfiguration: CREEM_API_KEY is not set.");
  }

  const baseUrl = getCreemBaseUrl(env);
  const url = `${baseUrl}/v1/checkouts?checkout_id=${encodeURIComponent(params.checkoutId)}`;

  const response = await fetchFn(url, {
    method: "GET",
    headers: {
      "x-api-key": apiKey,
    },
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Creem checkout retrieval failed (HTTP ${response.status}): ${errText}`);
  }

  return (await response.json()) as CreemCheckoutResponse;
}

/**
 * Verifies a Creem webhook request using HMAC-SHA256 on the raw request body
 * against the creem-signature header with timing-safe comparison.
 */
export function verifyCreemWebhookSignature(
  rawBody: string,
  signature: string | null | undefined,
  secret: string | undefined
): boolean {
  if (!signature || !secret) return false;
  const trimmedSig = signature.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(trimmedSig)) return false;

  const computed = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  if (trimmedSig.length !== computed.length) return false;

  return crypto.timingSafeEqual(Buffer.from(computed, "hex"), Buffer.from(trimmedSig, "hex"));
}
