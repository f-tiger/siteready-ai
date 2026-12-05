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

  it("returns 500 when CREEM_WEBHOOK_SECRET is not configured (never accepts unsigned events)", async () => {
    const saved = process.env.CREEM_WEBHOOK_SECRET;
    delete process.env.CREEM_WEBHOOK_SECRET;
    try {
      const req = new Request("http://localhost:3000/api/webhooks/creem", {
        method: "POST",
        headers: { "content-type": "application/json", "creem-signature": validSig },
        body: payload,
      });
      expect((await POST(req)).status).toBe(500);
    } finally {
      process.env.CREEM_WEBHOOK_SECRET = saved;
    }
  });

  it("still enforces HMAC in non-production mock mode (no bypass)", async () => {
    process.env.CREEM_WEBHOOK_SECRET = secret;
    process.env.CREEM_MOCK_MODE = "true";
    process.env.CREEM_TEST_MODE = "true";
    try {
      const req = new Request("http://localhost:3000/api/webhooks/creem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      });
      expect((await POST(req)).status).toBe(401);
    } finally {
      delete process.env.CREEM_MOCK_MODE;
      delete process.env.CREEM_TEST_MODE;
    }
  });

  it("rejects payloads larger than 256 KiB with 413 before verification", async () => {
    process.env.CREEM_WEBHOOK_SECRET = secret;
    const big = JSON.stringify({ id: "evt_big", eventType: "checkout.completed", pad: "x".repeat(300 * 1024) });
    const req = new Request("http://localhost:3000/api/webhooks/creem", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "creem-signature": crypto.createHmac("sha256", secret).update(big).digest("hex"),
      },
      body: big,
    });
    expect((await POST(req)).status).toBe(413);
  });

  it("returns 400 for correctly signed but malformed or incomplete events", async () => {
    process.env.CREEM_WEBHOOK_SECRET = secret;
    for (const body of ["not json", JSON.stringify({ id: "evt_no_type" }), JSON.stringify({ eventType: "checkout.completed" })]) {
      const req = new Request("http://localhost:3000/api/webhooks/creem", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "creem-signature": crypto.createHmac("sha256", secret).update(body).digest("hex"),
        },
        body,
      });
      expect((await POST(req)).status).toBe(400);
    }
  });

  it("acknowledges signed refund/dispute and unknown events with 200", async () => {
    process.env.CREEM_WEBHOOK_SECRET = secret;
    for (const eventType of ["refund.created", "dispute.created", "subscription.active"]) {
      const body = JSON.stringify({ id: `evt_${eventType}`, eventType, object: { id: "obj_1", product: { id: "prod_x" } } });
      const req = new Request("http://localhost:3000/api/webhooks/creem", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "creem-signature": crypto.createHmac("sha256", secret).update(body).digest("hex"),
        },
        body,
      });
      const res = await POST(req);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true, eventId: `evt_${eventType}` });
    }
  });
});
