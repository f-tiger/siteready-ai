import crypto from "node:crypto";
import { type PlanTier, getPlan, getProductIdForTier, isPlanTier } from "./pricing";

export const CREEM_TEST_BASE_URL = "https://test-api.creem.io";
export const CREEM_PROD_BASE_URL = "https://api.creem.io";

export interface CreemEnv {
  CREEM_API_KEY?: string;
  CREEM_TEST_MODE?: string;
  CREEM_MOCK_MODE?: string;
  CREEM_PRODUCT_ID?: string;
  CREEM_WEBHOOK_SECRET?: string;
  APP_URL?: string;
  NODE_ENV?: string;
  [key: string]: string | undefined;
}

export function getCreemBaseUrl(env: CreemEnv = process.env): string {
  return env.CREEM_TEST_MODE === "true" ? CREEM_TEST_BASE_URL : CREEM_PROD_BASE_URL;
}

/**
 * Non-production mock mode. Simulates Creem checkout + license APIs locally with
 * HMAC-signed, self-describing IDs (still zero server state).
 *
 * Triple-guarded — ALL must hold, otherwise the real Creem API is used:
 *   1. CREEM_MOCK_MODE === "true"
 *   2. CREEM_TEST_MODE === "true"   (never mock against production api.creem.io)
 *   3. NODE_ENV !== "production"    (Next.js inlines "production" into every deployed build)
 */
export function isCreemMockMode(env: CreemEnv = process.env): boolean {
  if (env.CREEM_MOCK_MODE?.trim() !== "true") return false;
  if (env.CREEM_TEST_MODE?.trim() !== "true") return false;
  const nodeEnv = env.NODE_ENV ?? process.env.NODE_ENV;
  return nodeEnv !== "production";
}

export function getCreemMode(env: CreemEnv = process.env): "mock" | "test" | "live" {
  if (isCreemMockMode(env)) return "mock";
  return env.CREEM_TEST_MODE === "true" ? "test" : "live";
}

/** Error carrying the upstream (or simulated) Creem HTTP status. */
export class CreemApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "CreemApiError";
  }
}

export interface CreemLicenseInstance {
  id: string;
  mode?: string;
  object?: string;
  name: string;
  status: string;
  created_at?: string;
}

export interface CreemLicense {
  id: string;
  mode?: string;
  object?: string;
  product_id?: string;
  status: "active" | "inactive" | "expired" | "disabled" | string;
  key: string;
  activation?: number;
  activation_limit?: number | null;
  expires_at?: string | null;
  created_at?: string;
  instance?: CreemLicenseInstance | null;
}

export interface CreemCheckoutResponse {
  id: string;
  mode?: "test" | "prod" | "mock" | string;
  object?: string;
  status: string;
  checkout_url?: string;
  created_at?: string;
  order?: { created_at?: string };
  product?: string | { id: string; name?: string };
  request_id?: string;
  metadata?: Record<string, string>;
  license_keys?: CreemLicense[];
}

function getAppUrl(env: CreemEnv): string {
  return (env.APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, "");
}

function requireApiKey(env: CreemEnv): string {
  const apiKey = env.CREEM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Server misconfiguration: CREEM_API_KEY is not set.");
  }
  return apiKey;
}

async function readCreemError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const parsed = JSON.parse(text) as { message?: unknown; error?: unknown };
    const msg = Array.isArray(parsed.message) ? parsed.message.join(", ") : parsed.message;
    if (typeof msg === "string" && msg) return msg.slice(0, 300);
    if (typeof parsed.error === "string") return parsed.error.slice(0, 300);
  } catch {
    // non-JSON body
  }
  return text.slice(0, 300);
}

// ---------------------------------------------------------------------------
// Mock-mode primitives (non-production only)
// ---------------------------------------------------------------------------

const MOCK_FALLBACK_SECRET = "siteready-local-mock-secret";

function getMockSecret(env: CreemEnv): string {
  return (
    env.UNLOCK_TOKEN_SECRET?.trim() || env.CREEM_WEBHOOK_SECRET?.trim() || MOCK_FALLBACK_SECRET
  );
}

function mockSign(data: string, env: CreemEnv): string {
  return crypto.createHmac("sha256", getMockSecret(env)).update(`creem-mock.${data}`).digest("hex");
}

interface MockCheckoutPayload {
  p: string; // product id
  t: PlanTier;
  u: string | null; // target URL
  r: string; // request id
  iat: number;
}

function encodeMockCheckoutId(payload: MockCheckoutPayload, env: CreemEnv): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `mock_ch_${encoded}.${mockSign(encoded, env)}`;
}

function decodeMockCheckoutId(id: string, env: CreemEnv): MockCheckoutPayload | null {
  if (!id.startsWith("mock_ch_")) return null;
  const [encoded, sig] = id.slice("mock_ch_".length).split(".");
  if (!encoded || !sig || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const expected = mockSign(encoded, env);
  if (!crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(sig, "hex"))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as MockCheckoutPayload;
    if (typeof parsed.p !== "string" || !isPlanTier(parsed.t)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Mock license key: MOCK{P|A|D}-XXXXX-XXXXX-XXXXX-XXXXX (P=pro, A=agency, D=disabled). */
const MOCK_LICENSE_KEY_RE = /^MOCK([PAD])-([0-9A-F]{5})-([0-9A-F]{5})-([0-9A-F]{5})-([0-9A-F]{5})$/;

export function buildMockLicenseKey(tier: "pro" | "agency", seed: string, env: CreemEnv): string {
  const hex = mockSign(`license.${seed}`, env).toUpperCase();
  const prefix = tier === "pro" ? "MOCKP" : "MOCKA";
  return [prefix, hex.slice(0, 5), hex.slice(5, 10), hex.slice(10, 15), hex.slice(15, 20)].join("-");
}

function mockLicenseFor(key: string, env: CreemEnv, instance: CreemLicenseInstance | null): CreemLicense {
  const match = MOCK_LICENSE_KEY_RE.exec(key);
  if (!match) {
    throw new CreemApiError("License key not found.", 404);
  }
  const kind = match[1];
  const tier: PlanTier = kind === "A" ? "agency" : "pro";
  const plan = getPlan(tier);
  return {
    id: `lk_mock_${match[2]}${match[3]}`,
    mode: "mock",
    object: "license",
    product_id: getProductIdForTier(tier, env) ?? `prod_mock_${tier}`,
    status: kind === "D" ? "disabled" : "active",
    key,
    activation: instance ? 1 : 0,
    activation_limit: plan.domains,
    expires_at: null,
    created_at: new Date(0).toISOString(),
    instance,
  };
}

function mockInstance(name: string): CreemLicenseInstance {
  return {
    id: `mock_inst_${Buffer.from(name, "utf8").toString("base64url")}`,
    mode: "mock",
    object: "license-instance",
    name,
    status: "active",
    created_at: new Date(0).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Checkouts
// ---------------------------------------------------------------------------

/**
 * Creates a Creem Checkout session strictly server-side using x-api-key.
 */
export async function createCreemCheckout(params: {
  targetUrl?: string;
  tier?: PlanTier;
  productId?: string;
  successPath?: string;
  requestId?: string;
  customerEmail?: string;
  discountCode?: string;
  env?: CreemEnv;
  fetchFn?: typeof fetch;
}): Promise<CreemCheckoutResponse> {
  const env = params.env ?? process.env;
  const fetchFn = params.fetchFn ?? globalThis.fetch;
  const tier: PlanTier = params.tier ?? "starter";

  const productId = params.productId?.trim() || getProductIdForTier(tier, env);
  const appUrl = getAppUrl(env);
  const mock = isCreemMockMode(env);

  if (!productId) {
    throw new Error(
      tier === "starter"
        ? "Server misconfiguration: CREEM_PRODUCT_ID is not set."
        : `Server misconfiguration: product ID for the ${tier} plan is not set.`
    );
  }

  const requestId = params.requestId ?? `sr_${crypto.randomUUID()}`;
  const successPath = params.successPath ?? "/report";
  const successUrl = `${appUrl}${successPath}`;

  if (mock) {
    const nowMs = Date.now();
    const id = encodeMockCheckoutId(
      { p: productId, t: tier, u: params.targetUrl ?? null, r: requestId, iat: nowMs },
      env
    );
    return {
      id,
      mode: "mock",
      object: "checkout",
      status: "pending",
      created_at: new Date(nowMs).toISOString(),
      product: productId,
      request_id: requestId,
      // Mock "hosted checkout" completes instantly by redirecting to success_url.
      checkout_url: `${successUrl}?checkout_id=${encodeURIComponent(id)}`,
      metadata: { tier, ...(params.targetUrl ? { targetUrl: params.targetUrl } : {}) },
    };
  }

  const apiKey = requireApiKey(env);
  const baseUrl = getCreemBaseUrl(env);

  const metadata: Record<string, string> = { tier };
  if (params.targetUrl) metadata.targetUrl = params.targetUrl;

  const body: Record<string, unknown> = {
    product_id: productId,
    request_id: requestId,
    success_url: successUrl,
    metadata,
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
    const errText = await readCreemError(response);
    throw new CreemApiError(
      `Creem checkout creation failed (HTTP ${response.status}): ${errText}`,
      response.status
    );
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

  if (isCreemMockMode(env)) {
    const decoded = decodeMockCheckoutId(params.checkoutId, env);
    if (!decoded) {
      throw new CreemApiError("Creem checkout retrieval failed (HTTP 404): Checkout not found.", 404);
    }
    const plan = getPlan(decoded.t);
    return {
      id: params.checkoutId,
      mode: "mock",
      object: "checkout",
      status: "completed",
      created_at: new Date(decoded.iat).toISOString(),
      product: { id: decoded.p, name: plan.name },
      request_id: decoded.r,
      metadata: { tier: decoded.t, ...(decoded.u ? { targetUrl: decoded.u } : {}) },
      ...(plan.licensed
        ? {
            license_keys: [
              {
                ...mockLicenseFor(
                  buildMockLicenseKey(decoded.t as "pro" | "agency", decoded.r, env),
                  env,
                  null
                ),
                status: "inactive",
              },
            ],
          }
        : {}),
    };
  }

  const apiKey = requireApiKey(env);
  const baseUrl = getCreemBaseUrl(env);
  const url = `${baseUrl}/v1/checkouts?checkout_id=${encodeURIComponent(params.checkoutId)}`;

  const response = await fetchFn(url, {
    method: "GET",
    headers: {
      "x-api-key": apiKey,
    },
  });

  if (!response.ok) {
    const errText = await readCreemError(response);
    throw new CreemApiError(
      `Creem checkout retrieval failed (HTTP ${response.status}): ${errText}`,
      response.status
    );
  }

  return (await response.json()) as CreemCheckoutResponse;
}

// ---------------------------------------------------------------------------
// Licenses (Pro / Agency tiers) — Creem holds activation state, we hold none.
// ---------------------------------------------------------------------------

async function postLicense(
  path: "activate" | "validate",
  body: Record<string, string>,
  env: CreemEnv,
  fetchFn: typeof fetch
): Promise<CreemLicense> {
  const apiKey = requireApiKey(env);
  const response = await fetchFn(`${getCreemBaseUrl(env)}/v1/licenses/${path}`, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await readCreemError(response);
    throw new CreemApiError(
      `Creem license ${path} failed (HTTP ${response.status}): ${errText}`,
      response.status
    );
  }
  return (await response.json()) as CreemLicense;
}

/** POST /v1/licenses/activate — one activation (instance) per audited domain. */
export async function activateCreemLicense(params: {
  licenseKey: string;
  instanceName: string;
  env?: CreemEnv;
  fetchFn?: typeof fetch;
}): Promise<CreemLicense> {
  const env = params.env ?? process.env;
  if (isCreemMockMode(env)) {
    return mockLicenseFor(params.licenseKey, env, mockInstance(params.instanceName));
  }
  return postLicense(
    "activate",
    { key: params.licenseKey, instance_name: params.instanceName },
    env,
    params.fetchFn ?? globalThis.fetch
  );
}

/** POST /v1/licenses/validate — re-check an existing domain activation. */
export async function validateCreemLicense(params: {
  licenseKey: string;
  instanceId: string;
  env?: CreemEnv;
  fetchFn?: typeof fetch;
}): Promise<CreemLicense> {
  const env = params.env ?? process.env;
  if (isCreemMockMode(env)) {
    if (!params.instanceId.startsWith("mock_inst_")) {
      throw new CreemApiError("License instance not found.", 404);
    }
    const name = Buffer.from(params.instanceId.slice("mock_inst_".length), "base64url").toString(
      "utf8"
    );
    return mockLicenseFor(params.licenseKey, env, mockInstance(name));
  }
  return postLicense(
    "validate",
    { key: params.licenseKey, instance_id: params.instanceId },
    env,
    params.fetchFn ?? globalThis.fetch
  );
}

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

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

  const keys:Array<string|Buffer>=[secret];if(secret.startsWith('whsec_')){const s=secret.slice(6);if(s){keys.push(s);const b=Buffer.from(s,'base64');if(b.length)keys.push(b);const u=Buffer.from(s,'base64url');if(u.length)keys.push(u);}}const sb=Buffer.from(trimmedSig,'hex');return keys.some((k)=>{const cp=crypto.createHmac('sha256',k).update(rawBody).digest('hex');return trimmedSig.length===cp.length&&crypto.timingSafeEqual(Buffer.from(cp,'hex'),sb);});}

/** Computes the creem-signature value for a raw body (used by tests & the local mock webhook script). */
export function signCreemWebhookPayload(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}
