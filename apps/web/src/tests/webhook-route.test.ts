import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { POST } from "../app/api/webhooks/creem/route";

describe("POST /api/webhooks/creem route", () => {
  const secret = "whsec_route_test_secret";
  const payload = JSON.stringify({
    id: "evt_route_001",
    eventType: "checkout.completed",
    object: {
      id: "ch_route_001",
      status: "completed",
      metadata: { targetUrl: "https://example.com" },
    },
  });

  const validSig = crypto.createHmac("sha256", secret).update(payload).digest("hex");

  it("returns 401 when creem-signature header is missing or invalid", async () => {
    process.env.CREEM_WEBHOOK_SECRET = secret;

    const invalidCases: Array<{ headers: Record<string, string>; body: string }> = [
      { headers: {}, body: payload },
      { headers: { "creem-signature": "deadbeef" }, body: payload },
      { headers: { "creem-signature": "0".repeat(64) }, body: payload },
      { headers: { "creem-signature": validSig }, body: `${payload} ` },
    ];

    for (const c of invalidCases) {
      const req = new Request("http://localhost:3000/api/webhooks/creem", {
        method: "POST",
        headers: { "content-type": "application/json", ...c.headers },
        body: c.body,
      });
      const res = await POST(req);
      expect(res.status).toBe(401);
    }
  });

  it("returns 200 when creem-signature matches HMAC-SHA256 of raw body", async () => {
    process.env.CREEM_WEBHOOK_SECRET = secret;

    const req = new Request("http://localhost:3000/api/webhooks/creem", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "creem-signature": validSig,
      },
      body: payload,
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ received: true, eventId: "evt_route_001" });
  });
});
