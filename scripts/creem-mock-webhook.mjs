#!/usr/bin/env node
/**
 * Sends a correctly HMAC-SHA256-signed sample Creem webhook to a local (non-production)
 * SiteReady AI server — useful together with CREEM_MOCK_MODE=true.
 *
 *   CREEM_WEBHOOK_SECRET=whsec_xxx node scripts/creem-mock-webhook.mjs [eventType] [baseUrl]
 *
 * Refuses to target anything other than localhost / 127.0.0.1.
 */
import crypto from "node:crypto";

const eventType = process.argv[2] ?? "checkout.completed";
const baseUrl = (process.argv[3] ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const secret = process.env.CREEM_WEBHOOK_SECRET?.trim();

if (!secret) {
  console.error("CREEM_WEBHOOK_SECRET must be set (it is read from the environment, never printed).");
  process.exit(1);
}

const { hostname } = new URL(baseUrl);
if (!["localhost", "127.0.0.1"].includes(hostname)) {
  console.error(`Refusing to send mock webhooks to non-local host: ${hostname}`);
  process.exit(1);
}

const body = JSON.stringify({
  id: `evt_mock_${crypto.randomUUID()}`,
  eventType,
  created_at: Date.now(),
  object: {
    id: `mock_ch_local_${Date.now()}`,
    object: "checkout",
    status: "completed",
    mode: "test",
    product: { id: process.env.CREEM_PRODUCT_ID ?? "prod_mock_starter" },
    metadata: { tier: "starter", targetUrl: "https://example.com/" },
  },
});

const signature = crypto.createHmac("sha256", secret).update(body).digest("hex");
const res = await fetch(`${baseUrl}/api/webhooks/creem`, {
  method: "POST",
  headers: { "content-type": "application/json", "creem-signature": signature },
  body,
});

console.log(`POST ${baseUrl}/api/webhooks/creem -> HTTP ${res.status}`);
console.log(await res.text());
process.exit(res.ok ? 0 : 1);
