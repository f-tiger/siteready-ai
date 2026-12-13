import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  BPJ_AUTO_PRODUCT_IDS,
  handleBpjCreemBridgePost,
} from "@/app/api/internal/bpj-creem-verify/handler";
import { handleCreemWebhookPost } from "@/app/api/webhooks/creem/handler";

describe("BaiPiaoJi Autonomous Creem Bridge & Webhook Delegation", () => {
  it("rejects unauthorized bridge calls and verifies paid BPJ checkouts via Creem API", async () => {
    const env = {
      BPJ_AUTO_FULFILL_SECRET: "unit_test_bpj_secret_1234567890",
      CREEM_API_KEY: "creem_live_unit_test_placeholder",
    };

    const unauth = await handleBpjCreemBridgePost(
      new Request("https://siteready.agiscorecard.com/api/internal/bpj-creem-verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "verify_checkout", checkout_id: "ch_test_1" }),
      }),
      { env }
    );
    expect(unauth.status).toBe(401);

    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({
          id: "ch_bpj_live_001",
          status: "completed",
          product: { id: BPJ_AUTO_PRODUCT_IDS.fasttrack29 },
          order: {
            id: "ord_bpj_001",
            transaction: "tran_bpj_001",
            amount_paid: 2900,
            currency: "USD",
            status: "paid",
          },
          customer: { email: "founder@coolai.dev" },
          custom_fields: [
            { key: "toolName", text: { value: "CoolAI Studio" } },
            { key: "toolUrl", text: { value: "https://coolai.dev" } },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const okRes = await handleBpjCreemBridgePost(
      new Request("https://siteready.agiscorecard.com/api/internal/bpj-creem-verify", {
        method: "POST",
        headers: {
          authorization: "Bearer unit_test_bpj_secret_1234567890",
          "content-type": "application/json",
        },
        body: JSON.stringify({ action: "verify_checkout", checkout_id: "ch_bpj_live_001" }),
      }),
      { env, fetchFn: mockFetch }
    );
    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as {
      ok: boolean;
      paid: boolean;
      checkout: { tier: string; order_id: string; customer_email: string };
    };
    expect(json.ok).toBe(true);
    expect(json.paid).toBe(true);
    expect(json.checkout.tier).toBe("fasttrack29");
    expect(json.checkout.order_id).toBe("ord_bpj_001");
    expect(json.checkout.customer_email).toBe("founder@coolai.dev");
    expect(calls[0]).toContain("https://api.creem.io/v1/checkouts?checkout_id=ch_bpj_live_001");
  });

  it("forwards verified BPJ checkout.completed webhook to baipiaoji.com without polluting SiteReady GA4", async () => {
    const webhookSecret = "whsec_unit_test_bpj_001";
    const payload = JSON.stringify({
      id: "evt_bpj_home79_001",
      eventType: "checkout.completed",
      object: {
        id: "ch_home79_001",
        status: "completed",
        product: { id: BPJ_AUTO_PRODUCT_IDS.homepage79 },
        order: { id: "ord_home79_001", amount_paid: 7900, currency: "USD", status: "paid" },
        customer: { email: "maker@aivideo.app" },
        custom_fields: [
          { key: "toolName", text: { value: "AIVideo Studio" } },
          { key: "toolUrl", text: { value: "https://aivideo.app" } },
        ],
      },
    });
    const sig = crypto.createHmac("sha256", webhookSecret).update(payload).digest("hex");

    const forwarded: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      forwarded.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const res = await handleCreemWebhookPost(
      new Request("https://siteready.agiscorecard.com/api/webhooks/creem", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "creem-signature": sig,
        },
        body: payload,
      }),
      {
        env: {
          CREEM_WEBHOOK_SECRET: webhookSecret,
          BPJ_AUTO_FULFILL_SECRET: "unit_test_bpj_secret_1234567890",
          NEXT_PUBLIC_SITEREADY_GA_ID: "G-PJXS6PG6EG",
          GA4_MP_API_SECRET: "should_not_fire_for_bpj",
        } as never,
        fetchFn: mockFetch,
      }
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { routedTo: string; forwarded: boolean };
    expect(json.routedTo).toBe("baipiaoji_auto_fulfill");
    expect(json.forwarded).toBe(true);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0].url).toBe("https://baipiaoji.com/api/vendor-auto-fulfill");
    expect(forwarded[0].body.tier).toBe("homepage79");
    expect(forwarded[0].body.action).toBe("fulfill");
  });
});
