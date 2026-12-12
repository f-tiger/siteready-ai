import fs from "node:fs";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GET as getStorefrontKitRoute,
  POST as postStorefrontKitRoute,
} from "@/app/api/dpp/storefront-kit/route";
import { type DppCloudflareEnv, sha256Hex } from "@/lib/dpp/runtime";
import {
  MAX_ACTIVATION_QUICKSTART_CHARS,
  build48hActivationQuickstartEmail,
  computeLeadQueuePriorityScore,
  evaluate48hPaid79ActivationWatchdog,
  rankDueSendQueueByPriority,
} from "@/lib/gtm/queue-priority-and-activation";
import {
  validateStorefrontOutboundUrl,
  verifyMerchantStorefrontEmbedHealth,
} from "@/lib/integrations/embed-health-verifier";
import { compileShopifyLiquidBlock } from "@/lib/integrations/shopify-liquid-compiler";
import {
  MAX_WOOCOMMERCE_ZIP_BYTES,
  buildWooCommerceComplianceZip,
} from "@/lib/integrations/woocommerce-zip-builder";
import {
  ToolToAuditBridgeCard,
  buildMicrotoolToAuditBridgePayload,
  recordMicrotoolSelfCheckIntent,
} from "@/lib/seo/tool-to-audit-bridge";
import {
  clearDppTestEnv,
  installSqlBackedDppTestEnv,
} from "./helpers/dpp-sql-env";

const REPO_ROOT = path.resolve(__dirname, "..");

const OWNED_STAGE1_SOURCE_FILES = [
  "apps/web/src/lib/integrations/shopify-liquid-compiler.ts",
  "apps/web/src/lib/integrations/woocommerce-zip-builder.ts",
  "apps/web/src/lib/integrations/embed-health-verifier.ts",
  "apps/web/src/app/api/dpp/storefront-kit/route.ts",
  "apps/web/src/lib/gtm/queue-priority-and-activation.ts",
  "apps/web/src/lib/seo/tool-to-audit-bridge.ts",
] as const;

describe("Round-10 Track 3 — Plan D Storefront Drop-In Kits & Revenue Multipliers", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
    });
  });

  afterEach(() => {
    clearDppTestEnv();
  });

  describe("(a) Cloudflare Workers Edge Pure-JS Bundle Safety", () => {
    it("enforces zero node:*, native binaries, Shopify OAuth SDKs, or core-audit barrel imports across all 6 source files", () => {
      const forbiddenImportPatterns: ReadonlyArray<{ label: string; re: RegExp }> = [
        { label: "node:* built-in import", re: /from\s+["']node:/ },
        { label: "require(node:*)", re: /require\(\s*["']node:/ },
        { label: "playwright", re: /\bplaywright\b/i },
        { label: "puppeteer", re: /\bpuppeteer\b/i },
        { label: "sharp", re: /from\s+["']sharp["']/ },
        { label: "node-canvas", re: /\bnode-canvas\b|from\s+["']canvas["']/ },
        { label: "archiver / pdfkit", re: /from\s+["'](?:archiver|pdfkit)["']/ },
        { label: "Shopify OAuth / Billing SDK", re: /@shopify\/shopify-api|@shopify\/shopify-app/ },
        { label: "@siteready/core-audit barrel", re: /@siteready\/core-audit/ },
      ];

      for (const relPath of OWNED_STAGE1_SOURCE_FILES) {
        const absPath = path.join(REPO_ROOT, relPath);
        expect(fs.existsSync(absPath), `Missing file: ${relPath}`).toBe(true);
        const source = fs.readFileSync(absPath, "utf8");
        for (const rule of forbiddenImportPatterns) {
          expect(
            rule.re.test(source),
            `Forbidden ${rule.label} detected in ${relPath}`
          ).toBe(false);
        }
      }

      // Verify tool-to-audit-bridge.ts is pure .ts using React.createElement with zero raw JSX tags
      const bridgeSource = fs.readFileSync(
        path.join(REPO_ROOT, "apps/web/src/lib/seo/tool-to-audit-bridge.ts"),
        "utf8"
      );
      expect(bridgeSource).toContain("React.createElement");
      expect(/<(?:aside|div|h2|p|strong|a)\b/.test(bridgeSource)).toBe(false);
    });
  });

  describe("(b) Paid-Gated /api/dpp/storefront-kit (Shopify Liquid & <8KB WooCommerce .zip)", () => {
    const validLock79Key = "lic_r10_lock79_balkonkraft_secret";
    const validPro1499Key = "lic_r10_pro1499_alpenrad_secret";
    const revokedKey = "lic_r10_revoked_merchant_secret";

    beforeEach(async () => {
      const lock79Hash = await sha256Hex(validLock79Key);
      const pro1499Hash = await sha256Hex(validPro1499Key);
      const revokedHash = await sha256Hex(revokedKey);

      await env.DB_EU.prepare(
        `INSERT INTO dpp_tenants (
          tenant_id, license_key_hash, tier, custom_hostname,
          eu_operator_name, eu_operator_impressum_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          "ten_balkonkraft_79",
          lock79Hash,
          "LOCK_79",
          null,
          "BalkonKraft Nord GmbH",
          "https://balkonkraft-nord.de/impressum",
          "2026-12-10T08:00:00.000Z"
        )
        .run();

      await env.DB_EU.prepare(
        `INSERT INTO dpp_shortlink_aliases (
          alias_id, tenant_id, brand_slug, sku_slug, gtin14_bound,
          hosted_fallback_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, 1, ?, ?)`
      )
        .bind(
          "alias_bk_2048",
          "ten_balkonkraft_79",
          "balkonkraft-nord",
          "bk-2048-lfp",
          "2026-12-10T08:05:00.000Z",
          "2026-12-10T08:05:00.000Z"
        )
        .run();

      await env.DB_EU.prepare(
        `INSERT INTO dpp_tenants (
          tenant_id, license_key_hash, tier, custom_hostname,
          eu_operator_name, eu_operator_impressum_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          "ten_alpenrad_pro",
          pro1499Hash,
          "PRO_1499",
          "dpp.alpenrad-ebikes.de",
          "AlpenRad E-Bikes GmbH",
          "https://alpenrad-ebikes.de/impressum",
          "2026-12-09T09:00:00.000Z"
        )
        .run();

      // Valid GS1 Modulo-10 GTIN-14: 04260000123451 (check digit: 4)
      await env.DB_EU.prepare(
        `INSERT INTO dpp_models (
          model_id, tenant_id, gtin14, regulatory_mode, public_json,
          operator_confirmed, status, updated_at
        ) VALUES (?, ?, ?, 'ITEM_DPP', ?, 1, 'PUBLISHED', ?)`
      )
        .bind(
          "mdl_alpenrad_720",
          "ten_alpenrad_pro",
          "04260000123451",
          JSON.stringify({
            brand_name: "AlpenRad E-Bikes",
            model_name: "AlpenRad TrailPack 720Wh",
            public_fields: {
              battery_chemistry: { value: "LiFePO4" },
              rated_energy_kwh: { value: 0.72 },
            },
          }),
          "2026-12-09T09:30:00.000Z"
        )
        .run();

      await env.DB_EU.prepare(
        `INSERT INTO dpp_tenants (
          tenant_id, license_key_hash, tier, custom_hostname,
          eu_operator_name, eu_operator_impressum_url, created_at
        ) VALUES (?, ?, 'SINGLE_499', NULL, 'Revoked Bike Co', 'https://revoked-bikes.de/impressum', ?)`
      )
        .bind("ten_revoked", revokedHash, "2026-12-01T00:00:00.000Z")
        .run();
      await env.KV_LICENSES.put(
        `license:${revokedHash}`,
        JSON.stringify({ status: "revoked", active: false })
      );
    });

    it("rejects missing, unrecognized, revoked, and Negative ICP enterprise callers with 401/403", async () => {
      // 1. Missing license -> 401
      const noAuthRes = await getStorefrontKitRoute(
        new Request("https://siteready.agiscorecard.com/api/dpp/storefront-kit?format=shopify")
      );
      expect(noAuthRes.status).toBe(401);

      // 2. Unrecognized license -> 401
      const badKeyRes = await getStorefrontKitRoute(
        new Request("https://siteready.agiscorecard.com/api/dpp/storefront-kit?format=shopify", {
          headers: { Authorization: "Bearer lic_unknown_fake_key" },
        })
      );
      expect(badKeyRes.status).toBe(401);

      // 3. Revoked license in KV_LICENSES -> 403
      const revokedRes = await getStorefrontKitRoute(
        new Request("https://siteready.agiscorecard.com/api/dpp/storefront-kit?format=shopify", {
          headers: { Authorization: `Bearer ${revokedKey}` },
        })
      );
      expect(revokedRes.status).toBe(403);

      // 4. Paid license attempting Negative ICP giant domains / aliases / tickers -> 403
      for (const giantTarget of [
        "ecoflow.com",
        "de.anker.com",
        "sigenergy.com",
        "store-思格.de",
        "bosch-ebike.com",
      ]) {
        const giantRes = await getStorefrontKitRoute(
          new Request(
            `https://siteready.agiscorecard.com/api/dpp/storefront-kit?format=shopify&domain=${encodeURIComponent(giantTarget)}`,
            {
              headers: { Authorization: `Bearer ${validLock79Key}` },
            }
          )
        );
        expect(giantRes.status, `Expected 403 for ${giantTarget}`).toBe(403);
      }

      // Direct compiler Negative ICP guard also throws 403 StorefrontKitError
      expect(() =>
        compileShopifyLiquidBlock({
          tenantId: "ten_giant",
          domain: "sunsharetek.com",
          brandName: "Sunshare",
        })
      ).toThrow(/Negative ICP/i);

      expect(() =>
        buildWooCommerceComplianceZip({
          tenantId: "ten_ticker",
          domain: "clean-smb-battery.de",
          brandName: "Listed Giant (NASDAQ: TSLA)",
        })
      ).toThrow(/Negative ICP/i);
    });

    it("serves WCAG-clean siteready-eu-dpp-block.liquid for $79 pre-GTIN (/p/) and Pro (/01/) tenants and stamps D1 activation", async () => {
      // $79 LOCK_79 pre-GTIN buyer -> permanent /p/balkonkraft-nord/bk-2048-lfp shortlink
      const lock79Res = await getStorefrontKitRoute(
        new Request("https://siteready.agiscorecard.com/api/dpp/storefront-kit?format=shopify", {
          headers: { Authorization: `Bearer ${validLock79Key}` },
        })
      );
      expect(lock79Res.status).toBe(200);
      expect(lock79Res.headers.get("content-disposition")).toContain(
        'filename="siteready-eu-dpp-block.liquid"'
      );
      const liquid79 = await lock79Res.text();

      expect(liquid79).toContain("/p/balkonkraft-nord/bk-2048-lfp");
      expect(liquid79).toContain(
        'href="https://siteready.agiscorecard.com/api/public/agent-catalog/balkonkraft-nord.de"'
      );
      expect(liquid79).toContain('rel="alternate" type="application/json"');
      expect(liquid79).toContain("Barrierefreiheitserklärung (§14 BFSG)");
      expect(liquid79).toContain(
        "https://siteready.agiscorecard.com/eu-battery?ref=storefront_badge&amp;src=balkonkraft-nord.de"
      );
      expect(liquid79).toContain('rel="noopener"');
      expect(liquid79.toLowerCase()).not.toContain("100% government certified");
      expect(liquid79).not.toMatch(/document\.cookie|setcookie/i);
      expect(liquid79).not.toMatch(/<script\b[^>]*\bsrc=/i);

      // Extract & parse {% schema %} JSON
      const schemaMatch = /\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/.exec(
        liquid79
      );
      expect(schemaMatch?.[1]).toBeTruthy();
      const parsedSchema = JSON.parse(schemaMatch![1]!);
      expect(parsedSchema.presets[0].name).toContain("EU Battery DPP");

      // Extract & parse Schema.org/Product JSON-LD
      const jsonLdMatch =
        /<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/.exec(
          liquid79
        );
      expect(jsonLdMatch?.[1]).toBeTruthy();
      const parsedLd = JSON.parse(jsonLdMatch![1]!);
      expect(parsedLd["@type"]).toBe("Product");
      expect(Array.isArray(parsedLd.additionalProperty)).toBe(true);

      // Verify D1 storefront_plugin_installs & paid_79_activated_at stamped
      const installRow = await env.DB_EU.prepare(
        "SELECT * FROM storefront_plugin_installs WHERE tenant_id = ?"
      )
        .bind("ten_balkonkraft_79")
        .first<{
          domain: string;
          platform: string;
          downloaded_at: string;
          live_verified_at: string | null;
        }>();
      expect(installRow?.domain).toBe("balkonkraft-nord.de");
      expect(installRow?.platform).toBe("SHOPIFY_LIQUID");
      expect(Boolean(installRow?.downloaded_at)).toBe(true);

      const attrRow = await env.DB_EU.prepare(
        "SELECT paid_79_activated_at FROM lead_channel_attribution WHERE domain = ?"
      )
        .bind("balkonkraft-nord.de")
        .first<{ paid_79_activated_at: string | null }>();
      expect(Boolean(attrRow?.paid_79_activated_at)).toBe(true);

      // PRO_1499 tenant with bound GTIN-14 -> /01/04260000123451 on custom hostname
      const proRes = await getStorefrontKitRoute(
        new Request(
          "https://siteready.agiscorecard.com/api/dpp/storefront-kit?format=shopify&bundle=json",
          {
            headers: { Authorization: `Bearer ${validPro1499Key}` },
          }
        )
      );
      expect(proRes.status).toBe(200);
      const proJson = (await proRes.json()) as {
        ok: boolean;
        dppUrl: string;
        dppRouteMode: string;
        liquidSource: string;
      };
      expect(proJson.ok).toBe(true);
      expect(proJson.dppRouteMode).toBe("GS1_GTIN14");
      expect(proJson.dppUrl).toBe(
        "https://dpp.alpenrad-ebikes.de/01/04260000123451"
      );
      expect(proJson.liquidSource).toContain("LiFePO4");
    });

    it("serves < 8KB installable siteready-eu-compliance.zip via ?format=woocommerce & ?license_key= with strict WP escaping", async () => {
      const wooRes = await getStorefrontKitRoute(
        new Request(
          `https://siteready.agiscorecard.com/api/dpp/storefront-kit?format=woocommerce&license_key=${encodeURIComponent(validPro1499Key)}`
        )
      );
      expect(wooRes.status).toBe(200);
      expect(wooRes.headers.get("content-type")).toBe("application/zip");
      expect(wooRes.headers.get("content-disposition")).toContain(
        'filename="siteready-eu-compliance.zip"'
      );

      const zipBuf = new Uint8Array(await wooRes.arrayBuffer());
      expect(zipBuf.byteLength).toBeGreaterThan(200);
      expect(zipBuf.byteLength).toBeLessThan(MAX_WOOCOMMERCE_ZIP_BYTES); // < 8192 bytes

      const entries = unzipSync(zipBuf);
      const entryNames = Object.keys(entries).sort();
      expect(entryNames).toEqual([
        "siteready-eu-compliance/readme.txt",
        "siteready-eu-compliance/siteready-eu-compliance.php",
      ]);

      const phpCode = strFromU8(
        entries["siteready-eu-compliance/siteready-eu-compliance.php"]!
      );
      expect(phpCode).toContain("if ( ! defined( 'ABSPATH' ) )");
      expect(phpCode).toContain("esc_url(");
      expect(phpCode).toContain("esc_html(");
      expect(phpCode).toContain("esc_attr(");
      expect(phpCode).toContain("wp_json_encode(");
      expect(phpCode).toContain("woocommerce_product_meta_end");
      expect(phpCode).toContain("wp_head");
      expect(phpCode).toContain("wp_footer");
      expect(phpCode).toContain("/01/04260000123451");
      expect(phpCode).toContain("ref=storefront_badge&src=alpenrad-ebikes.de");
      expect(phpCode.toLowerCase()).not.toContain("setcookie");

      const installRow = await env.DB_EU.prepare(
        "SELECT platform FROM storefront_plugin_installs WHERE tenant_id = ?"
      )
        .bind("ten_alpenrad_pro")
        .first<{ platform: string }>();
      expect(installRow?.platform).toBe("WOOCOMMERCE_ZIP");
    });
  });

  describe("(c) Live Storefront Embed Health Verifier & SSRF Guard", () => {
    it("blocks SSRF private/loopback/link-local/metadata IPs, non-HTTP schemes, Negative ICP domains, and malicious 302 redirects", async () => {
      for (const blockedTarget of [
        "http://localhost:3000/product",
        "http://127.0.0.1:8080/",
        "http://10.0.0.42/",
        "http://172.16.10.5/",
        "http://192.168.1.100/",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]/",
        "http://[fe80::1]/",
        "file:///etc/passwd",
        "ftp://balkonkraft-nord.de/pub",
        "https://ecoflow.com/de",
      ]) {
        const check = validateStorefrontOutboundUrl(blockedTarget);
        expect(check.ok, `Expected SSRF/ICP block on ${blockedTarget}`).toBe(
          false
        );
      }

      // Direct IP passed as domain is blocked before any network call
      let fetchCalled = false;
      const ssrfDirect = await verifyMerchantStorefrontEmbedHealth(env, {
        tenantId: "ten_ssrf_test",
        domain: "169.254.169.254",
        targetPath: "/latest/meta-data/",
        fetchFn: async () => {
          fetchCalled = true;
          return new Response("secret");
        },
      });
      expect(ssrfDirect.ok).toBe(false);
      expect(ssrfDirect.code).toBe("SSRF_BLOCKED_IP");
      expect(fetchCalled).toBe(false);

      // Public domain that 302 redirects to cloud metadata IP is blocked mid-flight
      const redirectHopBlocked = await verifyMerchantStorefrontEmbedHealth(
        env,
        {
          tenantId: "ten_ssrf_redirect",
          domain: "rhein-solar-smb.de",
          targetPath: "/products/speicher-2kwh",
          fetchFn: async () =>
            new Response(null, {
              status: 302,
              headers: {
                Location: "http://169.254.169.254/latest/meta-data/iam",
              },
            }),
        }
      );
      expect(redirectHopBlocked.ok).toBe(false);
      expect(redirectHopBlocked.code).toBe("SSRF_BLOCKED_IP");
    });

    it("verifies live DOM markers via verifyMerchantStorefrontEmbedHealth and POST /api/dpp/storefront-kit and stamps D1", async () => {
      const licenseKey = "lic_r10_embed_verify_key";
      const licenseHash = await sha256Hex(licenseKey);
      await env.DB_EU.prepare(
        `INSERT INTO dpp_tenants (
          tenant_id, license_key_hash, tier, custom_hostname,
          eu_operator_name, eu_operator_impressum_url, created_at
        ) VALUES (?, ?, 'LOCK_79', NULL, 'Elbe Speicher GmbH', 'https://elbe-speicher.de/impressum', ?)`
      )
        .bind("ten_elbe_79", licenseHash, "2026-12-10T10:00:00.000Z")
        .run();

      const liveHtml = `<!doctype html>
        <html lang="de">
          <head>
            <link rel="alternate" type="application/json" href="https://siteready.agiscorecard.com/api/public/agent-catalog/elbe-speicher.de" />
          </head>
          <body>
            <main>
              <a href="https://siteready.agiscorecard.com/p/elbe-speicher/es-2560-lfp" rel="noopener">
                Digitalen EU-Batteriepass öffnen
              </a>
              <a href="https://siteready.agiscorecard.com/eu-battery?ref=storefront_badge&amp;src=elbe-speicher.de" rel="noopener">
                SiteReady AI Technical Compliance Preflight
              </a>
            </main>
            <footer>
              <a href="/pages/barrierefreiheitserklaerung">Barrierefreiheitserklärung (§14 BFSG)</a>
            </footer>
          </body>
        </html>`;

      const verifiedTs = "2026-12-12T09:45:00.000Z";
      const result = await verifyMerchantStorefrontEmbedHealth(env, {
        tenantId: "ten_elbe_79",
        domain: "elbe-speicher.de",
        targetPath: "/products/es-2560",
        nowIso: verifiedTs,
        fetchFn: async () =>
          new Response(liveHtml, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      });

      expect(result.ok).toBe(true);
      expect(result.verified).toBe(true);
      expect(result.dpp_link_found).toBe(true);
      expect(result.agent_catalog_link_found).toBe(true);
      expect(result.bfsg_link_found).toBe(true);
      expect(result.peer_badge_link_found).toBe(true);
      expect(result.live_verified_at).toBe(verifiedTs);
      expect(result.paid_79_activated_at).toBe(verifiedTs);

      // Verify D1 persistence
      const installRow = await env.DB_EU.prepare(
        "SELECT live_verified_at FROM storefront_plugin_installs WHERE tenant_id = ?"
      )
        .bind("ten_elbe_79")
        .first<{ live_verified_at: string | null }>();
      expect(installRow?.live_verified_at).toBe(verifiedTs);

      const attrRow = await env.DB_EU.prepare(
        "SELECT paid_79_activated_at FROM lead_channel_attribution WHERE domain = ?"
      )
        .bind("elbe-speicher.de")
        .first<{ paid_79_activated_at: string | null }>();
      expect(attrRow?.paid_79_activated_at).toBe(verifiedTs);

      // Also verify POST /api/dpp/storefront-kit rejects SSRF target cleanly with HTTP 400
      const postSsrfRes = await postStorefrontKitRoute(
        new Request("https://siteready.agiscorecard.com/api/dpp/storefront-kit", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${licenseKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: "verify_live",
            domain: "127.0.0.1",
          }),
        })
      );
      expect(postSsrfRes.status).toBe(400);
    });
  });

  describe("(d) Smart Outbound Queue Priority Scorer & 48h Post-$79 Activation Watchdog", () => {
    it("orders PLAN_C (+50..+70) > PLAN_B (+35) > R9 Litigation >=3 (+25) > raw FIFO while excluding DE_EU & Negative ICP", () => {
      // Formula spot checks
      expect(
        computeLeadQueuePriorityScore({
          domain: "multi-importer-hit.hk",
          importer_check_count: 3, // +50 + 20 = +70
          sub_vertical: "PORTABLE_POWER",
        }).priority_score
      ).toBe(70);

      expect(
        computeLeadQueuePriorityScore({
          domain: "importer-cap-check.hk",
          importer_check_count: 6, // capped at +50 + 20 = +70
          sub_vertical: "BALCONY_STORAGE", // +15 => 85
        }).priority_score
      ).toBe(85);

      const jobs = [
        {
          queue_id: "q_cold_second",
          domain: "cold-portable-b.cn",
          recipient_email: "export@cold-portable-b.cn",
          step_type: "INITIAL_CNY_AUDIT",
          scheduled_for: "2026-12-12T08:10:00.000Z",
          entity_region: "CN_HK",
          sub_vertical: "PORTABLE_POWER",
        },
        {
          queue_id: "q_cold_first",
          domain: "cold-portable-a.cn",
          recipient_email: "export@cold-portable-a.cn",
          step_type: "INITIAL_CNY_AUDIT",
          scheduled_for: "2026-12-12T08:00:00.000Z",
          entity_region: "CN_HK",
          sub_vertical: "PORTABLE_POWER",
        },
        {
          queue_id: "q_uwg_german",
          domain: "munich-ebike-smb.de",
          recipient_email: "info@munich-ebike-smb.de",
          step_type: "INITIAL_CNY_AUDIT",
          scheduled_for: "2026-12-12T07:00:00.000Z",
          entity_region: "DE_EU",
          sub_vertical: "EBIKE",
        },
        {
          queue_id: "q_giant_blocked",
          domain: "ecoflow.com",
          recipient_email: "sales@ecoflow.com",
          step_type: "INITIAL_CNY_AUDIT",
          scheduled_for: "2026-12-12T06:00:00.000Z",
          entity_region: "CN_HK",
          sub_vertical: "BALCONY_STORAGE",
        },
        {
          queue_id: "q_r9_litigation",
          domain: "shenzhen-pack-r9.com",
          recipient_email: "eu@shenzhen-pack-r9.com",
          step_type: "INITIAL_CNY_AUDIT",
          scheduled_for: "2026-12-12T08:30:00.000Z",
          entity_region: "CN_HK",
          sub_vertical: "PORTABLE_POWER",
          litigation_audit: {
            bfsg_sec14_annex3_missing_fields_json: '["market_surveillance_authority"]',
            untagged_pdf_urls_json: '["https://shenzhen-pack-r9.com/manual.pdf"]',
            cookie_modal_focus_trap: 1,
            reflow_320px_overflow: 0,
            vde_4105_plug_play_risk_claims_json: "[]",
          },
        },
        {
          queue_id: "q_plan_b_microtool",
          domain: "microtool-checked-oem.com",
          recipient_email: "compliance@microtool-checked-oem.com",
          step_type: "INITIAL_CNY_AUDIT",
          scheduled_for: "2026-12-12T08:45:00.000Z",
          entity_region: "CN_HK",
          sub_vertical: "PORTABLE_POWER",
        },
        {
          queue_id: "q_plan_c_importer",
          domain: "dealer-demanded-oem.com",
          recipient_email: "founder@dealer-demanded-oem.com",
          step_type: "INITIAL_CNY_AUDIT",
          scheduled_for: "2026-12-12T08:55:00.000Z",
          entity_region: "CN_HK",
          sub_vertical: "PORTABLE_POWER",
        },
      ];

      const attributionByDomain = {
        "dealer-demanded-oem.com": {
          importer_check_count: 1, // +50
          tool_self_check_count: 0,
        },
        "microtool-checked-oem.com": {
          importer_check_count: 0,
          tool_self_check_count: 1, // +35
        },
        "munich-ebike-smb.de": {
          importer_check_count: 3, // Even with +70 +15, DE_EU must NEVER enter cold outreach!
          tool_self_check_count: 2,
        },
      };

      const ranked = rankDueSendQueueByPriority(jobs, attributionByDomain);

      expect(ranked.map((j) => j.domain)).toEqual([
        "dealer-demanded-oem.com", // 50
        "microtool-checked-oem.com", // 35
        "shenzhen-pack-r9.com", // 25 (3 R9 litigation findings)
        "cold-portable-a.cn", // 0 (earlier scheduled_for FIFO)
        "cold-portable-b.cn", // 0 (later scheduled_for FIFO)
      ]);
      expect(ranked[0]?.priority_score).toBe(50);
      expect(ranked[1]?.priority_score).toBe(35);
      expect(ranked[2]?.priority_score).toBe(25);
      expect(ranked[3]?.priority_score).toBe(0);
      expect(ranked.some((j) => j.domain === "munich-ebike-smb.de")).toBe(false);
      expect(ranked.some((j) => j.domain === "ecoflow.com")).toBe(false);
    });

    it("enforces < 220-char single-link quickstart email and idempotent 48h post-$79 watchdog (onboarding_48h_nudged = 1, zero duplicate sends)", async () => {
      const quickstart = build48hActivationQuickstartEmail({
        domain: "rhein-balkon-power.de",
        brandName: "Rhein Balkon Power",
        flagshipSku: "RBP-2048-PRO",
      });
      expect(quickstart.charCount).toBeLessThan(MAX_ACTIVATION_QUICKSTART_CHARS);
      expect(quickstart.textBody.length).toBeLessThan(220);
      expect(quickstart.textBody).toContain("/p/");
      expect(quickstart.textBody).toContain("CMYK K100");
      expect(quickstart.textBody).toMatch(/DNS|CNAME/i);
      expect(quickstart.textBody).toMatch(/Shopify\/Woo/i);
      const urlMatches = quickstart.textBody.match(/https?:\/\/\S+/g) ?? [];
      expect(urlMatches).toHaveLength(1);

      const nowIso = "2026-12-12T10:00:00.000Z";

      // 1. Eligible >=48h unactivated PAID_79 buyer (paid 52h ago)
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, entity_region, sub_vertical, contact_email, flagship_sku,
          outreach_channel, outreach_status, created_at, updated_at
        ) VALUES (?, ?, 'CN_HK', 'BALCONY_STORAGE', ?, 'SV-2048', 'EMAIL_AND_LINKEDIN', 'PAID_79', ?, ?)`
      )
        .bind(
          "solarvolt-oem.com",
          "SolarVolt OEM",
          "ops@solarvolt-oem.com",
          "2026-12-09T00:00:00.000Z",
          "2026-12-10T06:00:00.000Z" // 52h before nowIso
        )
        .run();

      // 2. Under-48h PAID_79 buyer (paid 12h ago -> must NOT nudge yet)
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, entity_region, sub_vertical, contact_email, flagship_sku,
          outreach_channel, outreach_status, created_at, updated_at
        ) VALUES (?, ?, 'CN_HK', 'EBIKE', ?, 'fresh-720', 'EMAIL_AND_LINKEDIN', 'PAID_79', ?, ?)`
      )
        .bind(
          "fresh-ebike-oem.com",
          "Fresh E-Bike OEM",
          "ops@fresh-ebike-oem.com",
          "2026-12-11T22:00:00.000Z",
          "2026-12-11T22:00:00.000Z"
        )
        .run();

      // 3. Already-activated >=48h PAID_79 buyer -> must NOT nudge
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, entity_region, sub_vertical, contact_email,
          outreach_channel, outreach_status, created_at, updated_at
        ) VALUES (?, 'Active OEM', 'CN_HK', 'BALCONY_STORAGE', 'ops@active-oem.com', 'EMAIL_AND_LINKEDIN', 'PAID_79', ?, ?)`
      )
        .bind(
          "active-oem.com",
          "2026-12-08T00:00:00.000Z",
          "2026-12-09T00:00:00.000Z"
        )
        .run();
      await env.DB_EU.prepare(
        `INSERT INTO lead_channel_attribution (
          domain, first_touch_channel, last_touch_channel, priority_score,
          paid_79_activated_at, onboarding_48h_nudged, updated_at
        ) VALUES ('active-oem.com', 'PLAN_A_OUTBOUND', 'PLAN_A_OUTBOUND', 15, '2026-12-09T03:00:00.000Z', 0, '2026-12-09T03:00:00.000Z')`
      ).run();

      // 4. Upgraded PAID_ANNUAL buyer -> must NOT nudge
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, entity_region, sub_vertical, contact_email,
          outreach_channel, outreach_status, created_at, updated_at
        ) VALUES ('annual-pro-oem.com', 'Annual Pro OEM', 'CN_HK', 'BALCONY_STORAGE', 'ops@annual-pro-oem.com', 'EMAIL_AND_LINKEDIN', 'PAID_ANNUAL', '2026-12-05T00:00:00.000Z', '2026-12-08T00:00:00.000Z')`
      ).run();

      const sentMessages: Array<{ to: string; domain: string; text: string }> = [];

      const firstRun = await evaluate48hPaid79ActivationWatchdog(env.DB_EU, {
        nowIso,
        sendEmailFn: async (msg) => {
          sentMessages.push({ to: msg.to, domain: msg.domain, text: msg.text });
          return { ok: true, messageId: "msg_48h_001" };
        },
      });

      expect(firstRun.nudged_count).toBe(1);
      expect(firstRun.skipped_under_48h).toBe(1);
      expect(firstRun.skipped_already_activated).toBe(1);
      expect(firstRun.skipped_upgraded_annual).toBe(1);
      expect(sentMessages).toHaveLength(1);
      expect(sentMessages[0]?.domain).toBe("solarvolt-oem.com");
      expect(sentMessages[0]!.text.length).toBeLessThan(220);

      const nudgedAttr = await env.DB_EU.prepare(
        "SELECT onboarding_48h_nudged FROM lead_channel_attribution WHERE domain = ?"
      )
        .bind("solarvolt-oem.com")
        .first<{ onboarding_48h_nudged: number }>();
      expect(nudgedAttr?.onboarding_48h_nudged).toBe(1);

      // Second run -> strictly idempotent, ZERO duplicate sends
      const secondRun = await evaluate48hPaid79ActivationWatchdog(env.DB_EU, {
        nowIso: "2026-12-12T11:00:00.000Z",
        sendEmailFn: async (msg) => {
          sentMessages.push({ to: msg.to, domain: msg.domain, text: msg.text });
          return { ok: true, messageId: "msg_duplicate_bug" };
        },
      });
      expect(secondRun.nudged_count).toBe(0);
      expect(secondRun.skipped_already_nudged).toBe(1);
      expect(sentMessages).toHaveLength(1);
    });
  });

  describe("(e) Plan B Micro-Tool -> Personalized Storefront Audit & Conversion Bridge", () => {
    it("upserts lead_channel_attribution (+35 priority, preserves first_touch_channel) and blocks Negative ICP giants", async () => {
      // 1. First self-check via gs1-battery-qr-checker
      const first = await recordMicrotoolSelfCheckIntent(env.DB_EU, {
        domain: "https://NordRad-Mobility.de/products/city-500",
        toolSlug: "gs1-battery-qr-checker",
        nowIso: "2026-12-12T09:00:00.000Z",
      });
      expect(first.ok).toBe(true);
      if (first.ok) {
        expect(first.domain).toBe("nordrad-mobility.de");
        expect(first.attribution.first_touch_channel).toBe("PLAN_B_MICROTOOL");
        expect(first.attribution.last_touch_channel).toBe("PLAN_B_MICROTOOL");
        expect(first.attribution.tool_self_check_count).toBe(1);
        expect(first.attribution.priority_score).toBe(35);
      }

      // 2. Seed an existing PLAN_C_IMPORTER row and verify Plan B check preserves first_touch_channel = PLAN_C_IMPORTER
      await env.DB_EU.prepare(
        `INSERT INTO lead_channel_attribution (
          domain, first_touch_channel, last_touch_channel, priority_score,
          importer_check_count, tool_self_check_count, updated_at
        ) VALUES ('hansapower-storage.de', 'PLAN_C_IMPORTER', 'PLAN_C_IMPORTER', 50, 1, 0, '2026-12-11T12:00:00.000Z')`
      ).run();

      const second = await recordMicrotoolSelfCheckIntent(env.DB_EU, {
        domain: "hansapower-storage.de",
        toolSlug: "bfsg-statement-generator",
        nowIso: "2026-12-12T09:15:00.000Z",
      });
      expect(second.ok).toBe(true);
      if (second.ok) {
        expect(second.attribution.first_touch_channel).toBe("PLAN_C_IMPORTER");
        expect(second.attribution.last_touch_channel).toBe("PLAN_B_MICROTOOL");
        expect(second.attribution.importer_check_count).toBe(1);
        expect(second.attribution.tool_self_check_count).toBe(1);
        expect(second.attribution.priority_score).toBe(85); // 50 + 35
      }

      // 3. Negative ICP giants are unconditionally rejected with zero DB rows written
      for (const blockedGiant of [
        "ecoflow.com",
        "eu.jackery.com",
        "sigenergy.com",
        "思格新能源.com",
        "specialized.com",
      ]) {
        const res = await recordMicrotoolSelfCheckIntent(env.DB_EU, {
          domain: blockedGiant,
          toolSlug: "gs1-battery-qr-checker",
        });
        expect(res.ok, `Expected rejection for ${blockedGiant}`).toBe(false);
        if (!res.ok) {
          expect(res.code).toBe("NEGATIVE_ICP_EXCLUDED");
        }
      }

      const giantCount = await env.DB_EU.prepare(
        "SELECT COUNT(*) AS cnt FROM lead_channel_attribution WHERE domain LIKE '%ecoflow%' OR domain LIKE '%jackery%' OR domain LIKE '%sigenergy%' OR domain LIKE '%specialized%'"
      ).first<{ cnt: number }>();
      expect(Number(giantCount?.cnt ?? 0)).toBe(0);
    });

    it("builds personalized /scorecard/eu-audit/<domain> payload & renders ToolToAuditBridgeCard via React.createElement", () => {
      const payload = buildMicrotoolToAuditBridgePayload({
        domain: "nordrad-mobility.de",
        toolSource: "gs1-battery-qr-checker",
        locale: "en",
      });
      expect(payload.isNegativeIcpExcluded).toBe(false);
      expect(payload.auditPath).toBe(
        "/scorecard/eu-audit/nordrad-mobility.de?ref=free_microtool&tool=gs1-battery-qr-checker"
      );
      expect(payload.aiShoppingAgentTeaser).toMatch(/ChatGPT|Perplexity|UCP/);

      const html = renderToStaticMarkup(
        ToolToAuditBridgeCard({
          domain: "nordrad-mobility.de",
          toolSource: "bfsg-statement-generator",
          locale: "de",
        })
      );
      expect(html).toContain(
        'href="/scorecard/eu-audit/nordrad-mobility.de?ref=free_microtool&amp;tool=bfsg-statement-generator"'
      );
      expect(html).toContain("ChatGPT");
      expect(html).toContain("$79");
      expect(html).toContain("$1.499");

      // Giant domain renders honest SMB scope exclusion card with zero audit link
      const giantHtml = renderToStaticMarkup(
        ToolToAuditBridgeCard({
          domain: "anker.com",
          toolSource: "gs1-battery-qr-checker",
        })
      );
      expect(giantHtml).toContain('data-bridge-status="negative-icp-excluded"');
      expect(giantHtml).not.toContain("/scorecard/eu-audit/anker.com");
    });
  });
});
