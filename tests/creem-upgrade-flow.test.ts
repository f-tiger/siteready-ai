import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EuBatteryLandingPage from "@/app/(marketing)/eu-battery/page";
import { POST as postDppCheckout } from "@/app/api/dpp/checkout/route";

const webRequire = createRequire(path.resolve(__dirname, "../apps/web/package.json"));
const React = webRequire("react") as typeof import("react");
const ReactDomServer = webRequire("react-dom/server") as typeof import("react-dom/server");
import {
  GET as getVerifiedDppFeed,
  OPTIONS as optionsVerifiedDppFeed,
} from "@/app/api/public/verified-dpp-feed/route";
import { GET as getDynamicEaaBadge } from "@/app/api/scorecard/badge/[domain]/route";
import {
  DPP_SKU_CATALOG,
  type DppKvLicenseRecord,
  createDppCreemCheckoutSession,
  getDppProductIdMap,
  handleDppCreemWebhook,
  isDppCreemProductId,
  resolveDppSkuFromProductId,
} from "@/lib/billing/dpp-creem-handler";
import {
  type DppCloudflareEnv,
  type DppTenantRow,
  sha256Hex,
} from "@/lib/dpp/runtime";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

describe("EU Battery DPP 5-SKU Creem Upgrade State Machine, Dynamic Badge & Verified Feed", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      CREEM_API_KEY: "creem_test_unit_secret_do_not_leak",
      CREEM_TEST_MODE: "true",
      CREEM_MOCK_MODE: "true",
      CREEM_WEBHOOK_SECRET: "whsec_unit_test_secret",
      NODE_ENV: "test",
    });
  });

  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("maps all 5 deterministic EU Battery DPP Creem SKUs and distinguishes core SiteReady SKUs", () => {
    const defaultMap = getDppProductIdMap({});
    expect(defaultMap).toEqual({
      LOCK_79: "prod_dpp_lock_79",
      SINGLE_499: "prod_dpp_single_499",
      SINGLE_UPGRADE_420: "prod_dpp_single_upgrade_420",
      PRO_1499: "prod_dpp_pro_1499",
      PRO_UPGRADE_1420: "prod_dpp_pro_upgrade_1420",
    });

    expect(DPP_SKU_CATALOG.LOCK_79.priceUsd).toBe(79);
    expect(DPP_SKU_CATALOG.SINGLE_499.priceUsd).toBe(499);
    expect(DPP_SKU_CATALOG.SINGLE_UPGRADE_420.priceUsd).toBe(420);
    expect(DPP_SKU_CATALOG.PRO_1499.priceUsd).toBe(1499);
    expect(DPP_SKU_CATALOG.PRO_UPGRADE_1420.priceUsd).toBe(1420);

    for (const [sku, prodId] of Object.entries(defaultMap)) {
      expect(isDppCreemProductId(prodId, {})).toBe(true);
      expect(resolveDppSkuFromProductId(prodId, {})).toBe(sku);
    }

    // Custom environment overrides
    const customEnv = {
      CREEM_SKU_LOCK_79: "prod_live_lock79",
      CREEM_SKU_PRO_UPGRADE_1420: "prod_live_proup1420",
    };
    expect(resolveDppSkuFromProductId("prod_live_lock79", customEnv)).toBe("LOCK_79");
    expect(resolveDppSkuFromProductId("prod_live_proup1420", customEnv)).toBe(
      "PRO_UPGRADE_1420"
    );

    // Core SiteReady SKUs ($9.90 / $29 / $99) must NOT collide with DPP SKUs
    expect(isDppCreemProductId("prod_3dXQfjWEMWa7gpydvXAO0y", {})).toBe(false);
    expect(resolveDppSkuFromProductId("prod_4i7fUimuVh5lmovhEzztFy", {})).toBeNull();
    expect(isDppCreemProductId(null, {})).toBe(false);
  });

  it("creates $79 LOCK_79 checkout (mock & x-api-key live/test modes) and provisions DB_EU + KV_LICENSES on webhook", async () => {
    // 0. Rejects malformed GS1 Modulo-10 check digit (04260000000017 expects check digit 1)
    const badGtinRes = await postDppCheckout(
      new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "LOCK_79",
          gtin: "04260000000017",
        }),
      })
    );
    expect(badGtinRes.status).toBe(400);

    // 1. Route handler in deterministic mock mode with valid GS1 Mod-10 GTIN-14 (04260000000011)
    const mockReq = new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "LOCK_79",
        euOperatorName: "RheinVolt Mobility GmbH",
        euOperatorImpressumUrl: "https://rheinvolt.de/impressum",
        customHostname: "id.rheinvolt.de",
        gtin: "04260000000011",
      }),
    });

    const mockRes = await postDppCheckout(mockReq);
    expect(mockRes.status).toBe(200);
    const mockBody = (await mockRes.json()) as {
      checkoutId: string;
      checkoutUrl: string;
      sku: string;
      mode: string;
      metadata: Record<string, string>;
    };
    expect(mockBody.mode).toBe("mock");
    expect(mockBody.sku).toBe("LOCK_79");
    expect(mockBody.checkoutId).toMatch(/^mock_dpp_ch_/);
    expect(mockBody.metadata.gtin14).toBe("04260000000011");
    expect(mockBody.metadata.custom_hostname).toBe("id.rheinvolt.de");
    expect(JSON.stringify(mockBody)).not.toContain("creem_test_unit_secret_do_not_leak");

    // 2. Real Creem HTTP API mode via injectable fetchFn verifying x-api-key authentication
    let capturedUrl = "";
    let capturedApiKey = "";
    const fakeCreemFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedApiKey = headers.get("x-api-key") ?? "";
      return new Response(
        JSON.stringify({
          id: "ch_test_lock79_001",
          checkout_url: "https://test.creem.io/checkout/ch_test_lock79_001",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const apiSession = await createDppCreemCheckoutSession(
      {
        sku: "LOCK_79",
        euOperatorName: "RheinVolt Mobility GmbH",
        euOperatorImpressumUrl: "https://rheinvolt.de/impressum",
        customHostname: "id.rheinvolt.de",
      },
      { ...env, CREEM_MOCK_MODE: "false", CREEM_TEST_MODE: "true" },
      { fetchFn: fakeCreemFetch }
    );
    expect(capturedUrl).toBe("https://test-api.creem.io/v1/checkouts");
    expect(capturedApiKey).toBe("creem_test_unit_secret_do_not_leak");
    expect(apiSession.checkoutUrl).toBe("https://test.creem.io/checkout/ch_test_lock79_001");

    // 3. Provision tenant via checkout.completed webhook
    const rawLockKey = "LOCK79-RHEINVOLT-2027-KEY1";
    const expectedHash = await sha256Hex(rawLockKey);

    const webhookRes = await handleDppCreemWebhook({
      id: "evt_lock79_001",
      eventType: "checkout.completed",
      object: {
        id: "ch_test_lock79_001",
        product: "prod_dpp_lock_79",
        license_keys: [{ id: "lk_1", key: rawLockKey, product_id: "prod_dpp_lock_79" }],
        metadata: {
          dpp_sku: "LOCK_79",
          eu_operator_name: "RheinVolt Mobility GmbH",
          eu_operator_impressum_url: "https://rheinvolt.de/impressum",
          custom_hostname: "id.rheinvolt.de",
          gtin14: "04260000000011",
        },
      },
    });

    expect(webhookRes.handled).toBe(true);
    expect(webhookRes.ok).toBe(true);
    expect(webhookRes.targetTier).toBe("LOCK_79");
    expect(webhookRes.licenseKeyHash).toBe(expectedHash);

    const dbRow = await env.DB_EU.prepare(
      "SELECT * FROM dpp_tenants WHERE license_key_hash = ?"
    )
      .bind(expectedHash)
      .first<DppTenantRow>();
    expect(dbRow).not.toBeNull();
    expect(dbRow?.tier).toBe("LOCK_79");
    expect(dbRow?.upgrade_credit_used).toBe(0);
    expect(dbRow?.custom_hostname).toBe("id.rheinvolt.de");

    const kvRaw = await env.KV_LICENSES.get(`license:${expectedHash}`);
    expect(kvRaw).not.toBeNull();
    const kvRecord = JSON.parse(kvRaw!) as DppKvLicenseRecord;
    expect(kvRecord.tier).toBe("LOCK_79");
    expect(kvRecord.upgrade_credit_used).toBe(false);
    expect(kvRecord.reserved_gtin14).toBe("04260000000011");
  });

  it("rejects $420 and $1,420 upgrade checkouts without a valid, unredeemed $79 LOCK_79 license key", async () => {
    // 1. Missing licenseKey -> 403
    const missingKeyRes = await postDppCheckout(
      new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku: "SINGLE_UPGRADE_420" }),
      })
    );
    expect(missingKeyRes.status).toBe(403);

    // 2. Unknown / forged licenseKey -> 403
    const invalidKeyRes = await postDppCheckout(
      new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "PRO_UPGRADE_1420",
          licenseKey: "FORGED-LOCK79-DOES-NOT-EXIST",
        }),
      })
    );
    expect(invalidKeyRes.status).toBe(403);

    // 3. Direct SINGLE_499 holder trying to buy a $79-holder upgrade SKU -> 403
    const directSingleKey = "SINGLE499-DIRECT-KEY";
    await handleDppCreemWebhook({
      id: "evt_direct_single_01",
      eventType: "checkout.completed",
      object: {
        id: "ch_single_01",
        product: "prod_dpp_single_499",
        license_keys: [{ key: directSingleKey }],
        metadata: {
          eu_operator_name: "Direct Bike GmbH",
          eu_operator_impressum_url: "https://directbike.de/impressum",
        },
      },
    });

    const wrongTierRes = await postDppCheckout(
      new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "PRO_UPGRADE_1420",
          licenseKey: directSingleKey,
        }),
      })
    );
    expect(wrongTierRes.status).toBe(403);
  });

  it("redeems $79 -> $420 (SINGLE_UPGRADE_420) atomically and blocks any second double-spend attempt", async () => {
    const lockKey = "LOCK79-SINGLE-PATH-KEY";
    const lockHash = await sha256Hex(lockKey);

    await handleDppCreemWebhook({
      id: "evt_lock_for_420",
      eventType: "checkout.completed",
      object: {
        id: "ch_lock_for_420",
        product: "prod_dpp_lock_79",
        license_keys: [{ key: lockKey }],
        metadata: {
          eu_operator_name: "AlpenSpeicher GmbH",
          eu_operator_impressum_url: "https://alpenspeicher.de/impressum",
          custom_hostname: "id.alpenspeicher.de",
        },
      },
    });

    // 1. Create $420 upgrade checkout supplying valid $79 licenseKey
    const checkoutRes = await postDppCheckout(
      new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "SINGLE_UPGRADE_420",
          licenseKey: lockKey,
        }),
      })
    );
    expect(checkoutRes.status).toBe(200);
    const checkoutBody = (await checkoutRes.json()) as {
      sku: string;
      priceUsd: number;
      metadata: Record<string, string>;
    };
    expect(checkoutBody.sku).toBe("SINGLE_UPGRADE_420");
    expect(checkoutBody.priceUsd).toBe(420);
    expect(checkoutBody.metadata.parent_license_hash).toBe(lockHash);
    expect(checkoutBody.metadata.eu_operator_name).toBe("AlpenSpeicher GmbH");

    // 2. Webhook completes atomic upgrade (0 -> 1)
    const upgradeWebhook = await handleDppCreemWebhook({
      id: "evt_upgrade_420_ok",
      eventType: "checkout.completed",
      object: {
        id: "ch_upgrade_420_ok",
        product: "prod_dpp_single_upgrade_420",
        metadata: checkoutBody.metadata,
      },
    });
    expect(upgradeWebhook.ok).toBe(true);
    expect(upgradeWebhook.status).toBe(200);
    expect(upgradeWebhook.upgradeRedeemed).toBe(true);
    expect(upgradeWebhook.targetTier).toBe("SINGLE_499");

    const updatedRow = await env.DB_EU.prepare(
      "SELECT tier, upgrade_credit_used FROM dpp_tenants WHERE license_key_hash = ?"
    )
      .bind(lockHash)
      .first<{ tier: string; upgrade_credit_used: number }>();
    expect(updatedRow).toEqual({ tier: "SINGLE_499", upgrade_credit_used: 1 });

    const kvAfter = JSON.parse(
      (await env.KV_LICENSES.get(`license:${lockHash}`))!
    ) as DppKvLicenseRecord;
    expect(kvAfter.tier).toBe("SINGLE_499");
    expect(kvAfter.upgrade_credit_used).toBe(true);
    expect(kvAfter.max_models_quota).toBe(1);

    // 3. Second checkout attempt with the SAME $79 license key MUST be rejected (HTTP 409)
    const doubleSpendCheckout = await postDppCheckout(
      new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "PRO_UPGRADE_1420",
          licenseKey: lockKey,
        }),
      })
    );
    expect(doubleSpendCheckout.status).toBe(409);

    // 4. Concurrent / replayed webhook with the same parent_license_hash MUST also fail atomically (changes === 0)
    const replayWebhook = await handleDppCreemWebhook({
      id: "evt_upgrade_replay_attack",
      eventType: "checkout.completed",
      object: {
        id: "ch_upgrade_replay",
        product: "prod_dpp_pro_upgrade_1420",
        metadata: {
          dpp_sku: "PRO_UPGRADE_1420",
          parent_license_hash: lockHash,
        },
      },
    });
    expect(replayWebhook.ok).toBe(false);
    expect(replayWebhook.status).toBe(409);
    expect(replayWebhook.upgradeRedeemed).toBe(false);

    // Confirm tier was NOT illicitly escalated to PRO_1499
    const finalRow = await env.DB_EU.prepare(
      "SELECT tier, upgrade_credit_used FROM dpp_tenants WHERE license_key_hash = ?"
    )
      .bind(lockHash)
      .first<{ tier: string; upgrade_credit_used: number }>();
    expect(finalRow).toEqual({ tier: "SINGLE_499", upgrade_credit_used: 1 });
  });

  it("redeems $79 -> $1,420 (PRO_UPGRADE_1420) and fires GA4 Measurement Protocol + Telegram notifications", async () => {
    const lockKey = "LOCK79-PRO-PATH-KEY";
    const lockHash = await sha256Hex(lockKey);

    const lockProvision = await handleDppCreemWebhook({
      id: "evt_lock_for_1420",
      eventType: "checkout.completed",
      object: {
        id: "ch_lock_for_1420",
        product: "prod_dpp_lock_79",
        license_keys: [{ key: lockKey }],
        metadata: {
          eu_operator_name: "NordBalkon Solar GmbH",
          eu_operator_impressum_url: "https://nordbalkon.de/impressum",
        },
      },
    });
    expect(lockProvision.ok).toBe(true);

    // Seed a pre-shipment model on this tenant so audit log chaining is also verified against SQLite FK
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "mdl_nord_1",
        lockProvision.tenantId!,
        "04260000000028",
        "ITEM_DPP",
        JSON.stringify({ brand_name: "NordBalkon", model_name: "Speicher 5kWh" }),
        0,
        "LOCKED_PRE_SHIPMENT"
      )
      .run();

    const outboundCalls: Array<{ url: string; body: string }> = [];
    const telemetryFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      outboundCalls.push({
        url,
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (url.includes("google-analytics.com/mp/collect")) {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const checkoutSession = await createDppCreemCheckoutSession({
      sku: "PRO_UPGRADE_1420",
      licenseKey: lockKey,
    });
    expect(checkoutSession.priceUsd).toBe(1420);
    expect(checkoutSession.metadata.parent_license_hash).toBe(lockHash);

    const proUpgradeRes = await handleDppCreemWebhook(
      {
        id: "evt_pro_upgrade_1420",
        eventType: "checkout.completed",
        object: {
          id: "ch_pro_upgrade_1420",
          order: { id: "ord_pro_1420", amount_paid: 142000, currency: "USD" },
          product: { id: "prod_dpp_pro_upgrade_1420" },
          metadata: checkoutSession.metadata,
        },
      },
      {
        ...env,
        GA4_MEASUREMENT_ID: "G-FZXLMBB5QB",
        GA4_API_SECRET: "ga4_mp_test_secret",
        TELEGRAM_BOT_TOKEN: "123456:TEST_BOT_TOKEN",
        TELEGRAM_CHAT_ID: "-100987654321",
      },
      { fetchFn: telemetryFetch }
    );

    expect(proUpgradeRes.ok).toBe(true);
    expect(proUpgradeRes.targetTier).toBe("PRO_1499");
    expect(proUpgradeRes.upgradeRedeemed).toBe(true);
    expect(proUpgradeRes.ga4Sent).toBe(true);
    expect(proUpgradeRes.telegramSent).toBe(true);

    // Verify GA4 Measurement Protocol payload to G-FZXLMBB5QB
    const ga4Call = outboundCalls.find((c) => c.url.includes("google-analytics.com/mp/collect"));
    expect(ga4Call).toBeDefined();
    expect(ga4Call!.url).toContain("measurement_id=G-FZXLMBB5QB");
    const ga4Json = JSON.parse(ga4Call!.body) as {
      events: Array<{ name: string; params: Record<string, unknown> }>;
    };
    expect(ga4Json.events[0]?.name).toBe("dpp_purchase");
    expect(ga4Json.events[0]?.params.value).toBe(1420);
    expect(ga4Json.events[0]?.params.currency).toBe("USD");
    expect(ga4Json.events[0]?.params.dpp_sku).toBe("PRO_UPGRADE_1420");
    expect(ga4Json.events[0]?.params.target_tier).toBe("PRO_1499");
    expect(ga4Json.events[0]?.params.property_label).toBe("OPC 真实变现雷达（agiscorecard）");
    expect(ga4Call!.body).not.toContain(lockKey);

    // Verify Telegram alert payload
    const tgCall = outboundCalls.find((c) => c.url.includes("api.telegram.org/bot"));
    expect(tgCall).toBeDefined();
    expect(tgCall!.body).toContain("PRO_UPGRADE_1420");
    expect(tgCall!.body).toContain("$79 Credit Redeemed");
    expect(tgCall!.body).not.toContain(lockKey);

    // Verify SQLite tenant row + model audit log entry
    const dbRow = await env.DB_EU.prepare(
      "SELECT tier, upgrade_credit_used FROM dpp_tenants WHERE license_key_hash = ?"
    )
      .bind(lockHash)
      .first<{ tier: string; upgrade_credit_used: number }>();
    expect(dbRow).toEqual({ tier: "PRO_1499", upgrade_credit_used: 1 });

    const auditLog = await env.DB_EU.prepare(
      "SELECT action FROM dpp_audit_logs WHERE model_id = ?"
    )
      .bind("mdl_nord_1")
      .first<{ action: string }>();
    expect(auditLog?.action).toBe("CREEM_UPGRADE_PRO_UPGRADE_1420");
  });

  it("renders timestamped dynamic EAA SVG/JSON badge and flips to amber warning when weekly scan hash drifts", async () => {
    const domain = "bergstrom-ebikes.de";

    // Seed verified baseline where latest_weekly_hash matches baseline_hash
    await env.KV_LICENSES.put(
      `badge_scan:${domain}`,
      JSON.stringify({
        baseline_hash: "sha256:baseline_v1_clean",
        latest_weekly_hash: "sha256:baseline_v1_clean",
        verified_date: "2026-12-10",
      })
    );

    const verifiedSvgRes = await getDynamicEaaBadge(
      new Request(`https://siteready.agiscorecard.com/api/scorecard/badge/${domain}`),
      { params: Promise.resolve({ domain }) }
    );
    expect(verifiedSvgRes.status).toBe(200);
    expect(verifiedSvgRes.headers.get("content-type")).toContain("image/svg+xml");
    const verifiedSvg = await verifiedSvgRes.text();
    expect(verifiedSvg).toContain('role="img"');
    expect(verifiedSvg).toContain("<title>");
    expect(verifiedSvg).toContain("WCAG 2.2 AA Automated Baseline · Verified 2026-12-10");
    expect(verifiedSvg).toContain("#059669");

    // Weekly cron detects DOM structure regression -> latest_weekly_hash changes
    await env.KV_LICENSES.put(
      `badge_scan:${domain}`,
      JSON.stringify({
        baseline_hash: "sha256:baseline_v1_clean",
        latest_weekly_hash: "sha256:regressed_modal_v2",
        verified_date: "2026-12-10",
      })
    );

    const driftedSvgRes = await getDynamicEaaBadge(
      new Request(`https://siteready.agiscorecard.com/api/scorecard/badge/${domain}`),
      { params: Promise.resolve({ domain }) }
    );
    const driftedSvg = await driftedSvgRes.text();
    expect(driftedSvg).toContain("Structure Changed · Re-scan Pending");
    expect(driftedSvg).toContain("#d97706"); // amber warning

    const driftedJsonRes = await getDynamicEaaBadge(
      new Request(
        `https://siteready.agiscorecard.com/api/scorecard/badge/${domain}?format=json`
      ),
      { params: Promise.resolve({ domain }) }
    );
    const driftedJson = (await driftedJsonRes.json()) as {
      state: string;
      badge_text: string;
      hash_matches: boolean;
    };
    expect(driftedJson.state).toBe("structure_changed");
    expect(driftedJson.badge_text).toBe("Structure Changed · Re-scan Pending");
    expect(driftedJson.hash_matches).toBe(false);

    // Invalid localhost domain rejected with 400
    const invalidDomainRes = await getDynamicEaaBadge(
      new Request(
        "https://siteready.agiscorecard.com/api/scorecard/badge/localhost?format=json"
      ),
      { params: Promise.resolve({ domain: "localhost" }) }
    );
    expect(invalidDomainRes.status).toBe(400);
  });

  it("serves verified-dpp-feed with ONLY PUBLISHED + operator_confirmed + PRO_1499 models, s-maxage=3600, and CORS", async () => {
    const now = "2026-12-10T12:00:00.000Z";

    // Seed 3 tenants across PRO_1499, SINGLE_499, and LOCK_79
    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "tnt_pro_verified",
        await sha256Hex("pro-key-1"),
        "PRO_1499",
        "id.sonnenbalkon-smb.de",
        "SonnenBalkon Speicher GmbH",
        "https://sonnenbalkon-smb.de/impressum",
        1,
        now
      )
      .run();

    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "tnt_single_verified",
        await sha256Hex("single-key-1"),
        "SINGLE_499",
        null,
        "SingleBike GmbH",
        "https://singlebike.de/impressum",
        0,
        now
      )
      .run();

    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "tnt_lock_draft",
        await sha256Hex("lock-key-1"),
        "LOCK_79",
        null,
        "DraftPower GmbH",
        "https://draftpower.de/impressum",
        0,
        now
      )
      .run();

    const makePublicPayload = (brand: string, model: string, storeUtm?: string) =>
      JSON.stringify({
        brand_name: brand,
        model_name: model,
        de_store_utm_url: storeUtm ?? null,
        public_fields: {
          energy_capacity_kwh: { value: 5.12, operator_confirmed: true },
          expected_cycle_life: {
            value: { cycles: 6000, reference_test: "IEC 62619", capacity_retention_pct: 80 },
            operator_confirmed: true,
          },
          chemistry: { value: "LiFePO4 (LFP)", operator_confirmed: true },
        },
      });

    // Model 1: PRO_1499 + PUBLISHED + operator_confirmed = 1 -> MUST BE INCLUDED
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "mdl_pro_pub_confirmed",
        "tnt_pro_verified",
        "04260000000011",
        "ITEM_DPP",
        makePublicPayload(
          "SonnenBalkon",
          "BalkonSpeicher 5120 Pro",
          "https://sonnenbalkon-smb.de/products/5120-pro?utm_source=getecoback&utm_medium=calculator"
        ),
        1,
        "PUBLISHED",
        now
      )
      .run();

    await env.DB_EU.prepare(
      "INSERT INTO dpp_units (unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "unt_pro_1",
        "mdl_pro_pub_confirmed",
        "04260000000011",
        "SERIAL",
        "SB2027-0001",
        "ORIGINAL",
        now
      )
      .run();

    // Model 2: PRO_1499 + LOCKED_PRE_SHIPMENT + operator_confirmed = 1 -> MUST BE EXCLUDED
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "mdl_pro_locked",
        "tnt_pro_verified",
        "04260000000028",
        "ITEM_DPP",
        makePublicPayload("SonnenBalkon", "Locked Draft 3kWh"),
        1,
        "LOCKED_PRE_SHIPMENT",
        now
      )
      .run();

    // Model 3: PRO_1499 + PUBLISHED + operator_confirmed = 0 -> MUST BE EXCLUDED
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "mdl_pro_unconfirmed",
        "tnt_pro_verified",
        "04260000000035",
        "ITEM_DPP",
        makePublicPayload("SonnenBalkon", "Unconfirmed 10kWh"),
        0,
        "PUBLISHED",
        now
      )
      .run();

    // Model 4: SINGLE_499 + PUBLISHED + operator_confirmed = 1 -> MUST BE EXCLUDED (not PRO_1499)
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "mdl_single_pub",
        "tnt_single_verified",
        "04260000000042",
        "ITEM_DPP",
        makePublicPayload("SingleBike", "CityPedelec 720Wh"),
        1,
        "PUBLISHED",
        now
      )
      .run();

    // Model 5: LOCK_79 + LOCKED_PRE_SHIPMENT -> MUST BE EXCLUDED
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        "mdl_lock_only",
        "tnt_lock_draft",
        "04260000000059",
        "BATCH_QR",
        makePublicPayload("DraftPower", "MiniPack 500"),
        0,
        "LOCKED_PRE_SHIPMENT",
        now
      )
      .run();

    // Verify CORS preflight
    const preflightRes = await optionsVerifiedDppFeed(
      new Request("https://siteready.agiscorecard.com/api/public/verified-dpp-feed", {
        method: "OPTIONS",
        headers: { Origin: "https://getecoback.com" },
      })
    );
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get("access-control-allow-origin")).toBe(
      "https://getecoback.com"
    );

    // Verify GET feed response
    const feedRes = await getVerifiedDppFeed(
      new Request("https://siteready.agiscorecard.com/api/public/verified-dpp-feed", {
        headers: { Origin: "https://getecoback.com" },
      })
    );
    expect(feedRes.status).toBe(200);
    expect(feedRes.headers.get("cache-control")).toBe(
      "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
    );
    expect(feedRes.headers.get("access-control-allow-origin")).toBe(
      "https://getecoback.com"
    );

    const feedBody = (await feedRes.json()) as {
      version: string;
      generated_at: string;
      items: Array<{
        brand: string;
        model: string;
        gtin14: string;
        capacity_kwh: number;
        cycle_life: number;
        chemistry: string;
        dpp_public_url: string;
        de_store_utm_url: string;
      }>;
    };

    expect(feedBody.version).toBe("1.0");
    expect(feedBody.items).toHaveLength(1);
    expect(feedBody.items[0]).toEqual({
      brand: "SonnenBalkon",
      model: "BalkonSpeicher 5120 Pro",
      gtin14: "04260000000011",
      capacity_kwh: 5.12,
      cycle_life: 6000,
      chemistry: "LiFePO4 (LFP)",
      dpp_public_url: "https://id.sonnenbalkon-smb.de/01/04260000000011/21/SB2027-0001",
      de_store_utm_url:
        "https://sonnenbalkon-smb.de/products/5120-pro?utm_source=getecoback&utm_medium=calculator",
    });
  });

  it("renders the /eu-battery SMB conversion landing page with all statutory, pricing, self-custody, and liability disclosures", () => {
    const html = ReactDomServer.renderToStaticMarkup(React.createElement(EuBatteryLandingPage));
    expect(html).toContain("2027-02-18");
    expect(html).toContain("0 0 0 1 setcmykcolor");
    expect(html).toContain("$79");
    expect(html).toContain("$420");
    expect(html).toContain("$1,420");
    expect(html).toContain("id.yourbrand.de");
    expect(html).toContain(".zip");
    expect(html).toContain("Economic Operator");
    expect(html).toContain("35%");
    expect(html).toContain("EU-DPP Datenblatt Verifiziert");
    expect(html).toContain("Anzeige");
  });

  it("provisions direct PRO_1499 purchases, handles subscription.paid renewals, and blocks upgrade redemption after refund.created", async () => {
    // 1. Direct PRO_1499 purchase + subscription.paid renewal
    const directProKey = "PRO1499-DIRECT-ANNUAL-KEY";
    const directProHash = await sha256Hex(directProKey);

    const directProRes = await handleDppCreemWebhook({
      id: "evt_direct_pro_1499",
      eventType: "checkout.completed",
      object: {
        id: "ch_direct_pro_1499",
        product: "prod_dpp_pro_1499",
        license_keys: [{ key: directProKey }],
        metadata: {
          dpp_sku: "PRO_1499",
          eu_operator_name: "HanseVolt Energy GmbH",
          eu_operator_impressum_url: "https://hansevolt.de/impressum",
        },
      },
    });
    expect(directProRes.ok).toBe(true);
    expect(directProRes.targetTier).toBe("PRO_1499");

    const renewalRes = await handleDppCreemWebhook({
      id: "evt_sub_paid_pro",
      eventType: "subscription.paid",
      object: {
        id: "sub_pro_1499",
        product: "prod_dpp_pro_1499",
        license_keys: [{ key: directProKey }],
      },
    });
    expect(renewalRes.ok).toBe(true);
    const proKv = JSON.parse(
      (await env.KV_LICENSES.get(`license:${directProHash}`))!
    ) as DppKvLicenseRecord;
    expect(proKv.tier).toBe("PRO_1499");
    expect(proKv.max_models_quota).toBe(25);
    expect(proKv.includes_ecoback_de_perk).toBe(true);

    // 2. Refunded LOCK_79 license key must be blocked from upgrading
    const refundedLockKey = "LOCK79-REFUNDED-KEY";
    await handleDppCreemWebhook({
      id: "evt_lock_to_refund",
      eventType: "checkout.completed",
      object: {
        id: "ch_lock_to_refund",
        product: "prod_dpp_lock_79",
        license_keys: [{ key: refundedLockKey }],
      },
    });

    await handleDppCreemWebhook({
      id: "evt_lock_refunded",
      eventType: "refund.created",
      object: {
        id: "ref_lock_01",
        product: "prod_dpp_lock_79",
        license_keys: [{ key: refundedLockKey }],
      },
    });

    const upgradeAfterRefund = await postDppCheckout(
      new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "SINGLE_UPGRADE_420",
          licenseKey: refundedLockKey,
        }),
      })
    );
    expect(upgradeAfterRefund.status).toBe(403);
  });
});
