import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { E2E_API_KEY_SENTINEL, E2E_BASE_URL, E2E_WEBHOOK_SECRET } from "./global-setup";

/**
 * End-to-end: real Next.js server (mock Creem, real url-guard + real outbound
 * audit of a public site). Requires outbound HTTPS to E2E_TARGET_URL.
 */
const TARGET_URL = process.env.E2E_TARGET_URL ?? "https://example.com/";

async function post(path: string, body: unknown, cookie?: string) {
  const res = await fetch(`${E2E_BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  return { res, data: (await res.json()) as Record<string, any> };
}

function cookiesOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

function checkoutIdFrom(checkoutUrl: string): string {
  const id = new URL(checkoutUrl).searchParams.get("checkout_id");
  if (!id) throw new Error(`checkout_id missing from ${checkoutUrl}`);
  return id;
}

describe("E2E: public pages, pricing & MoR compliance", () => {
  it.each([
    ["/", ["$9.90", "$29", "$99", "Merchant of Record", "35%", "support@agiscorecard.com"]],
    ["/pricing", ["$9.90", "$29", "$99", "Compare plans", "not legal advice"]],
    ["/terms", ["Merchant of Record", "7-Day No-Questions-Asked Refund", "35%", "$99", "support@agiscorecard.com"]],
    ["/privacy", ["siteready_license", "siteready_unlock", "Merchant of Record", "Zero-Database", "support@agiscorecard.com"]],
    ["/unlock", ["license"]],
  ])("GET %s renders with required copy", async (path, needles) => {
    const res = await fetch(`${E2E_BASE_URL}${path}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    for (const needle of needles) expect(html).toContain(needle);
    expect(html).not.toContain(E2E_API_KEY_SENTINEL);
    expect(html).not.toContain("@gmail.com");
  });

  it("sitemap lists /pricing and robots keeps transactional pages out", async () => {
    expect(await (await fetch(`${E2E_BASE_URL}/sitemap.xml`)).text()).toContain("/pricing");
    const robots = await (await fetch(`${E2E_BASE_URL}/robots.txt`)).text();
    expect(robots).toContain("Disallow: /unlock");
  });

  it("preserves canonical metadata on /?url= + utm_* deep links and renders sister ecosystem links", async () => {
    const res = await fetch(
      `${E2E_BASE_URL}/?url=baipiaoji.com&utm_source=baipiaoji&utm_medium=inline_form&utm_campaign=fleet`
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    const canonicalTags = html.match(/<link rel="canonical"[^>]+>/g);
    expect(canonicalTags).toEqual([`<link rel="canonical" href="${E2E_BASE_URL}"/>`]);
    expect(html).toContain("https://agiscorecard.com/?utm_source=siteready&amp;utm_medium=ecosystem_nav");
    expect(html).toContain("https://baipiaoji.com/en/coding-access/?utm_source=siteready&amp;utm_medium=ecosystem_nav");
    expect(html).not.toContain('data-testid="builder-toolkit-strip"');

    // Verify auto-scan backend audit endpoint succeeds with normalized scheme-less input -> https://
    const normalizedTarget = TARGET_URL.replace(/\/$/, "");
    const { res: auditRes, data: auditData } = await post("/api/audit", { url: normalizedTarget });
    expect(auditRes.status).toBe(200);
    expect(auditData.preview.wcagPreview.totalChecks).toBe(6);
  });
});

describe("E2E: $9.90 Starter checkout → unlock (mock Creem, real audit)", () => {
  it("rejects SSRF targets at checkout", async () => {
    for (const url of ["http://127.0.0.1:3123/", "http://localhost/", "http://169.254.169.254/latest/meta-data"]) {
      const { res } = await post("/api/checkout", { tier: "starter", url });
      expect(res.status).toBe(400);
    }
  });

  it("completes checkout, unlocks the full report, and re-unlocks from the signed cookie", async () => {
    const { res: cRes, data: checkout } = await post("/api/checkout", { tier: "starter", url: TARGET_URL });
    expect(cRes.status).toBe(200);
    expect(checkout.mode).toBe("mock");
    expect(checkout.checkoutUrl).toMatch(new RegExp(`^${E2E_BASE_URL}/report\\?checkout_id=mock_ch_`));
    expect(JSON.stringify(checkout)).not.toContain(E2E_API_KEY_SENTINEL);

    const checkoutId = checkoutIdFrom(checkout.checkoutUrl);
    const { res: uRes, data: unlocked } = await post("/api/unlock", { checkoutId });
    expect(uRes.status).toBe(200);
    expect(unlocked.tier).toBe("starter");
    expect(unlocked.report.url).toBe(new URL(TARGET_URL).toString());
    expect(unlocked.report.llmsTxt.content).toMatch(/^# /);
    expect(unlocked.report.llmsTxt.content).toContain("Base URL:");
    expect(unlocked.report.llmsTxt.content).not.toContain("## Optional");
    expect(unlocked.report.wcag.totalChecks).toBe(6);
    expect(unlocked.report.wcag.disclaimer).toMatch(/35%/);

    const cookie = cookiesOf(uRes);
    expect(cookie).toContain("siteready_unlock=");
    const { res: again } = await post("/api/unlock", {}, cookie);
    expect(again.status).toBe(200);

    const { res: locked } = await post("/api/unlock", {});
    expect(locked.status).toBe(401);
  });

  it("rejects forged checkout IDs", async () => {
    const { res } = await post("/api/unlock", { checkoutId: "mock_ch_eyJwIjoieCJ9.0000" });
    expect(res.status).toBe(404);
  });
});

describe("E2E: $29 Pro license purchase → /unlock/license", () => {
  it("buys Pro without a URL, receives the license key, activates a domain, then re-validates via cookie", async () => {
    const { data: checkout } = await post("/api/checkout", { tier: "pro" });
    expect(checkout.checkoutUrl).toMatch(new RegExp(`^${E2E_BASE_URL}/unlock\\?checkout_id=mock_ch_`));

    const { res: kRes, data: keys } = await post("/api/unlock", { checkoutId: checkoutIdFrom(checkout.checkoutUrl) });
    expect(kRes.status).toBe(200);
    expect(keys).toMatchObject({ tier: "pro", report: null, next: "/unlock" });
    const licenseKey: string = keys.licenseKeys[0];
    expect(licenseKey).toMatch(/^MOCKP-/);

    const { res: aRes, data: activated } = await post("/api/unlock/license", { licenseKey, url: TARGET_URL });
    expect(aRes.status).toBe(200);
    expect(activated).toMatchObject({ tier: "pro", activatedNow: true, activationLimit: 5 });
    expect(activated.report.wcag.totalChecks).toBe(6);

    const { res: vRes, data: validated } = await post(
      "/api/unlock/license",
      { url: TARGET_URL },
      cookiesOf(aRes)
    );
    expect(vRes.status).toBe(200);
    expect(validated.activatedNow).toBe(false);
    expect(validated.instanceId).toBe(activated.instanceId);
  });

  it("blocks SSRF on the license route and rejects unknown keys", async () => {
    const blocked = await post("/api/unlock/license", {
      licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY",
      url: "http://10.0.0.1/",
    });
    expect(blocked.res.status).toBe(400);

    const unknown = await post("/api/unlock/license", {
      licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY",
      url: TARGET_URL,
    });
    expect(unknown.res.status).toBe(404);
  });
});

describe("E2E: Creem webhook HMAC-SHA256", () => {
  const body = JSON.stringify({
    id: "evt_e2e_1",
    eventType: "checkout.completed",
    object: { id: "ch_e2e", status: "completed", product: { id: "prod_e2e_pro" }, metadata: { tier: "pro" } },
  });

  it("accepts a correctly signed event", async () => {
    const res = await fetch(`${E2E_BASE_URL}/api/webhooks/creem`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "creem-signature": crypto.createHmac("sha256", E2E_WEBHOOK_SECRET).update(body).digest("hex"),
      },
      body,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, eventId: "evt_e2e_1" });
  });

  it("rejects unsigned and wrongly signed events even in mock mode", async () => {
    for (const sig of [undefined, crypto.createHmac("sha256", "wrong").update(body).digest("hex")]) {
      const res = await fetch(`${E2E_BASE_URL}/api/webhooks/creem`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(sig ? { "creem-signature": sig } : {}) },
        body,
      });
      expect(res.status).toBe(401);
    }
  });
});
