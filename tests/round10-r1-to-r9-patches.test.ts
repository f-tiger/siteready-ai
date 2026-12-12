import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodePdfEmbeddedText } from "@/app/(marketing)/workspace/pdf-compiler";
import { GET as getPreGtinRoute } from "@/app/(dpp)/p/[brand]/[sku]/route";
import { PDFDocument } from "@/lib/dpp/cmyk-vector";
import {
  UPGRADE_ONLY_SKUS,
  authorizeNetUpgradeCheckoutFromTokenOrDb,
  mintOneClickUpgradeToken,
  normalizeUpgradeSkuAlias,
  persistUpgradeNonceForDomain,
  verifyOneClickUpgradeTokenSignature,
} from "@/lib/billing/one-click-upgrade-token";
import { computeGs1Mod10CheckDigit } from "@/lib/dpp/gs1";
import {
  bindGtin14ToShortlinkAlias,
  buildItColleagueDnsCnameTicket,
  buildPrintHousePreflightSheetHtml,
  generatePrintHousePreflightPdfBytes,
  normalizeShortlinkSlug,
  resolvePreGtinShortlink,
  upsertPreGtinShortlinkAlias,
} from "@/lib/dpp/pre-gtin-resolver";
import {
  type DppCloudflareEnv,
  createInMemoryDppEnv,
  sha256Hex,
} from "@/lib/dpp/runtime";
import {
  EDGE_INSTANT_LITE_TIMEOUT_MS,
  EdgeInstantLiteSecurityError,
  MAX_EDGE_INSTANT_LITE_HTML_BYTES,
  runEdgeInstantLiteAudit,
} from "@/lib/seo/edge-instant-lite-auditor";
import { SqliteD1Adapter, clearDppTestEnv } from "./helpers/dpp-sql-env";

const MIGRATION_FILES = [
  "0001_eu_dpp.sql",
  "0002_gtm_telemetry.sql",
  "0005_compounding_flywheel.sql",
  "0007_round9_litigation_and_agent_feed.sql",
  "0008_round10_coo_omnibus_and_r1_r9_patches.sql",
] as const;

function createSeededRound10TestEnv(): {
  env: DppCloudflareEnv;
  adapter: SqliteD1Adapter;
} {
  const migrationsDir = path.resolve(__dirname, "../apps/web/migrations");
  const combinedSql = MIGRATION_FILES.map((file) =>
    fs.readFileSync(path.join(migrationsDir, file), "utf8")
  ).join("\n;\n");

  const adapter = new SqliteD1Adapter(combinedSql);
  const env = createInMemoryDppEnv({
    DB_EU: adapter,
    DPP_MAGIC_LINK_SECRET: "round10-test-hmac-secret-eu-weur-2026",
    CREEM_WEBHOOK_SECRET: "round10-test-creem-webhook-secret",
  });
  globalThis.__DPP_TEST_ENV__ = env;
  return { env, adapter };
}

function makeValidGtin14(prefix13: string): string {
  return `${prefix13}${computeGs1Mod10CheckDigit(prefix13)}`;
}

const VALID_RHEINVOLT_GTIN14 = makeValidGtin14("0401234551200");

describe("Round 10 Stage 1 (track-r10-1) — Pre-GTIN Shortlink Alias, 1-Click Transit Upgrade Token & Edge Instant Lite Auditor", () => {
  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("(a) enforces 100% Pure-JS Cloudflare Workers Edge bundle safety across all 4 owned apps/web/src files", () => {
    const ownedFiles = [
      "../apps/web/src/lib/dpp/pre-gtin-resolver.ts",
      "../apps/web/src/app/(dpp)/p/[brand]/[sku]/route.ts",
      "../apps/web/src/lib/billing/one-click-upgrade-token.ts",
      "../apps/web/src/lib/seo/edge-instant-lite-auditor.ts",
    ];

    for (const rel of ownedFiles) {
      const absPath = path.resolve(__dirname, rel);
      const src = fs.readFileSync(absPath, "utf8");

      expect(src, `${rel} must not import node:*`).not.toMatch(
        /from\s+["']node:/
      );
      expect(src, `${rel} must not require node:*`).not.toMatch(
        /require\(\s*["']node:/
      );
      expect(
        src,
        `${rel} must not barrel-import @siteready/core-audit`
      ).not.toMatch(/from\s+["']@siteready\/core-audit/);
      expect(
        src,
        `${rel} must contain zero headless browser or native C++ image/PDF packages`
      ).not.toMatch(
        /\b(?:playwright|puppeteer|sharp|node-canvas|canvas|archiver|pdfkit)\b/i
      );
    }
  });

  it("(b) serves zero-cookie GDPR-clean trilingual DE/EN/FR HTTP 200 pre-GTIN passport card, flips instantly to HTTP 307 /01/<gtin14> redirect on GTIN binding, and compiles CMYK K100 (>=16mm quiet zone, >=3mm bleed) preflight + IT CNAME ticket", async () => {
    const { env } = createSeededRound10TestEnv();

    expect(normalizeShortlinkSlug("RheinVolt")).toBe("rheinvolt");
    expect(normalizeShortlinkSlug("RV-5120 Pro")).toBe("rv-5120-pro");

    // Seed SMB LOCK_79 tenant in DB_EU
    const rawLicense = "sr_lock79_rheinvolt_secret_key";
    const licenseHash = await sha256Hex(rawLicense);
    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
       ) VALUES (?, ?, 'LOCK_79', ?, ?, ?, 0, ?)`
    )
      .bind(
        "ten_rheinvolt_79",
        licenseHash,
        "id.rheinvolt-speicher.de",
        "RheinVolt Speicher GmbH",
        "https://rheinvolt-speicher.de/impressum",
        "2026-12-12T08:00:00.000Z"
      )
      .run();

    // 1. Unknown shortlink alias -> HTTP 404 with zero Set-Cookie
    const missingRes = await getPreGtinRoute(
      new Request("https://siteready.agiscorecard.com/p/rheinvolt/unknown-sku"),
      { params: Promise.resolve({ brand: "rheinvolt", sku: "unknown-sku" }) }
    );
    expect(missingRes.status).toBe(404);
    expect(missingRes.headers.get("set-cookie")).toBeNull();
    expect(missingRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    // 2. Negative ICP enterprise giant -> HTTP 403 with zero Set-Cookie & rejected on upsert
    await expect(
      upsertPreGtinShortlinkAlias(env.DB_EU, {
        tenantId: "ten_giant",
        brandSlug: "ecoflow",
        skuSlug: "delta-pro-3",
      })
    ).rejects.toMatchObject({ status: 403, code: "NEGATIVE_ICP_EXCLUDED" });

    const giantRes = await getPreGtinRoute(
      new Request("https://siteready.agiscorecard.com/p/ankersolix/c1000x"),
      { params: Promise.resolve({ brand: "ankersolix", sku: "c1000x" }) }
    );
    expect(giantRes.status).toBe(403);
    expect(giantRes.headers.get("set-cookie")).toBeNull();
    expect(giantRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    // 3. Upsert Pre-GTIN shortlink alias (gtin14_bound = NULL)
    const createdAlias = await upsertPreGtinShortlinkAlias(env.DB_EU, {
      tenantId: "ten_rheinvolt_79",
      brandSlug: "RheinVolt",
      skuSlug: "RV-5120 Pro",
      cnameHost: "id.rheinvolt-speicher.de",
      hostedFallbackActive: 1,
      nowIso: "2026-12-12T08:05:00.000Z",
    });
    expect(createdAlias.brand_slug).toBe("rheinvolt");
    expect(createdAlias.sku_slug).toBe("rv-5120-pro");
    expect(createdAlias.gtin14_bound).toBeNull();

    // 4. Before GTIN binding -> HTTP 200 trilingual (DE / EN / FR) Pre-Shipment card, zero cookies/GA4/Google Fonts
    const preGtinRes = await getPreGtinRoute(
      new Request(
        "https://siteready.agiscorecard.com/p/rheinvolt/rv-5120-pro"
      ),
      {
        params: Promise.resolve({
          brand: "rheinvolt",
          sku: "rv-5120-pro",
        }),
      }
    );
    expect(preGtinRes.status).toBe(200);
    expect(preGtinRes.headers.get("set-cookie")).toBeNull();
    expect(preGtinRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(preGtinRes.headers.get("content-security-policy")).toContain(
      "default-src 'self'"
    );

    const html = await preGtinRes.text();
    expect(html).toContain('lang="de"');
    expect(html).toContain('lang="en"');
    expect(html).toContain('lang="fr"');
    expect(html).toContain("Vorversand-Modellidentifikation");
    expect(html).toContain("Pre-Shipment Model Identification");
    expect(html).toContain("Passeport d’identification du modèle avant expédition");
    expect(html).toContain('"@type":"Product"');
    expect(html).toContain("NOT as the statutory 10-year EU Economic Operator");
    expect(html).not.toMatch(/googletagmanager|G-FZXLMBB5QB|fonts\.googleapis\.com|fonts\.gstatic\.com/i);

    // Cross-tenant custom Host header must return 404 without leaking tenant data
    const wrongHostRes = await getPreGtinRoute(
      new Request("https://id.other-brand.de/p/rheinvolt/rv-5120-pro", {
        headers: { host: "id.other-brand.de" },
      }),
      {
        params: Promise.resolve({
          brand: "rheinvolt",
          sku: "rv-5120-pro",
        }),
      }
    );
    expect(wrongHostRes.status).toBe(404);
    expect(wrongHostRes.headers.get("set-cookie")).toBeNull();

    // 5. Reject invalid Mod-10 check digit when binding GTIN
    const badCheckDigit =
      VALID_RHEINVOLT_GTIN14.slice(0, 13) +
      String((Number(VALID_RHEINVOLT_GTIN14[13]) + 1) % 10);
    await expect(
      bindGtin14ToShortlinkAlias(env.DB_EU, {
        brandSlug: "rheinvolt",
        skuSlug: "rv-5120-pro",
        gtin14: badCheckDigit,
      })
    ).rejects.toMatchObject({ status: 400, code: "INVALID_GTIN14" });

    // 6. Bind valid 14-digit GS1 GTIN + default batch -> instant HTTP 307 redirect to /01/<gtin14>/10/<batch>
    const boundAlias = await bindGtin14ToShortlinkAlias(env.DB_EU, {
      brandSlug: "rheinvolt",
      skuSlug: "rv-5120-pro",
      gtin14: VALID_RHEINVOLT_GTIN14,
      batchOrSerialDefault: "10:LOT-2026-CNY",
    });
    expect(boundAlias.gtin14_bound).toBe(VALID_RHEINVOLT_GTIN14);

    const defaultRedirectRes = await getPreGtinRoute(
      new Request(
        "https://id.rheinvolt-speicher.de/p/rheinvolt/rv-5120-pro",
        { headers: { host: "id.rheinvolt-speicher.de" } }
      ),
      {
        params: Promise.resolve({
          brand: "rheinvolt",
          sku: "rv-5120-pro",
        }),
      }
    );
    expect(defaultRedirectRes.status).toBe(307);
    expect(defaultRedirectRes.headers.get("set-cookie")).toBeNull();
    expect(defaultRedirectRes.headers.get("cache-control")).toBe(
      "public, max-age=300, s-maxage=3600"
    );
    expect(defaultRedirectRes.headers.get("location")).toBe(
      `/01/${VALID_RHEINVOLT_GTIN14}/10/LOT-2026-CNY`
    );

    // Explicit ?batch= & preserved safe query param (?lang=de)
    const batchQueryRes = await getPreGtinRoute(
      new Request(
        "https://id.rheinvolt-speicher.de/p/rheinvolt/rv-5120-pro?batch=BATCH-EU-04&lang=de",
        { headers: { host: "id.rheinvolt-speicher.de" } }
      ),
      {
        params: Promise.resolve({
          brand: "rheinvolt",
          sku: "rv-5120-pro",
        }),
      }
    );
    expect(batchQueryRes.status).toBe(307);
    expect(batchQueryRes.headers.get("location")).toBe(
      `/01/${VALID_RHEINVOLT_GTIN14}/10/BATCH-EU-04?lang=de`
    );

    // Explicit ?serial= overrides default batch into AI(21) /21/<serial>
    const serialQueryRes = await getPreGtinRoute(
      new Request(
        "https://id.rheinvolt-speicher.de/p/rheinvolt/rv-5120-pro?serial=SN-RV-00981",
        { headers: { host: "id.rheinvolt-speicher.de" } }
      ),
      {
        params: Promise.resolve({
          brand: "rheinvolt",
          sku: "rv-5120-pro",
        }),
      }
    );
    expect(serialQueryRes.status).toBe(307);
    expect(serialQueryRes.headers.get("location")).toBe(
      `/01/${VALID_RHEINVOLT_GTIN14}/21/SN-RV-00981`
    );

    // Subpath /21/<serial> resolution helper check
    const subpathResolved = await resolvePreGtinShortlink(env.DB_EU, {
      brandSlug: "rheinvolt",
      skuSlug: "rv-5120-pro",
      subpathSuffix: "21/SN-SUB-42",
    });
    expect(subpathResolved.kind).toBe("REDIRECT_GS1_DIGITAL_LINK");
    if (subpathResolved.kind === "REDIRECT_GS1_DIGITAL_LINK") {
      expect(subpathResolved.redirectPath).toBe(
        `/01/${VALID_RHEINVOLT_GTIN14}/21/SN-SUB-42`
      );
    }

    // 7. Print-House Preflight Sheet (>=3mm bleed, >=16mm quiet zone, CMYK 0 0 0 1 K100) & 1-line IT CNAME ticket
    const ticket = buildItColleagueDnsCnameTicket({
      cnameHost: "id.rheinvolt-speicher.de",
      targetHost: "dpp-edge.siteready.agiscorecard.com",
    });
    expect(ticket).not.toContain("\n");
    expect(ticket).toContain(
      "CNAME id.rheinvolt-speicher.de -> dpp-edge.siteready.agiscorecard.com"
    );
    expect(ticket.toLowerCase()).toContain("hosted fallback active immediately");

    const preflightHtml = buildPrintHousePreflightSheetHtml({
      brandSlug: "rheinvolt",
      skuSlug: "rv-5120-pro",
      cnameHost: "id.rheinvolt-speicher.de",
    });
    expect(preflightHtml).toContain("&gt;= 3mm");
    expect(preflightHtml).toContain("&gt;= 16mm");
    expect(preflightHtml).toContain("DeviceCMYK (0 0 0 1)");
    expect(preflightHtml).toContain("0 0 0 1 setcmykcolor");
    expect(preflightHtml).toContain("K100");

    const pdfBytes = await generatePrintHousePreflightPdfBytes({
      brandSlug: "rheinvolt",
      skuSlug: "rv-5120-pro",
      cnameHost: "id.rheinvolt-speicher.de",
    });
    const pdfAscii = new TextDecoder("latin1").decode(pdfBytes);
    expect(pdfAscii.startsWith("%PDF-")).toBe(true);

    const loadedDoc = await PDFDocument.load(pdfBytes);
    expect(loadedDoc.getPageCount()).toBe(1);

    const inflatedStreams: string[] = [];
    const streamRe = /stream\r?\n/g;
    let streamMatch: RegExpExecArray | null;
    while ((streamMatch = streamRe.exec(pdfAscii)) !== null) {
      const start = streamMatch.index + streamMatch[0].length;
      const end = pdfAscii.indexOf("endstream", start);
      let sliceEnd = end;
      if (pdfAscii[sliceEnd - 1] === "\n") sliceEnd--;
      if (pdfAscii[sliceEnd - 1] === "\r") sliceEnd--;
      try {
        inflatedStreams.push(
          zlib.inflateSync(pdfBytes.subarray(start, sliceEnd)).toString("latin1")
        );
      } catch {
        // Ignore non-zlib stream blocks
      }
    }
    const pdfContentStream = inflatedStreams.join("\n");
    expect(pdfContentStream).toContain("0 0 0 0 k");
    expect(pdfContentStream).toContain("0 0 0 1 k");
    expect(pdfContentStream).not.toMatch(
      /\b\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+rg\b/i
    );

    const decodedText = decodePdfEmbeddedText(pdfBytes);
    expect(decodedText).toContain(">= 3mm");
    expect(decodedText).toContain(">= 16mm");
    expect(decodedText).toContain("DeviceCMYK (0 0 0 1)");
  });

  it("(c) verifies HMAC-SHA256 1-click ocean-transit upgrade tokens against DB_EU while hard-rejecting tampered/expired/unpaid-domain requests (HTTP 403) and double-redemptions (HTTP 409)", async () => {
    const { env } = createSeededRound10TestEnv();
    const baseNowMs = Date.parse("2026-12-12T10:00:00.000Z");

    expect(UPGRADE_ONLY_SKUS).toEqual([
      "SINGLE_UPGRADE_420",
      "STD_UPGRADE_420",
      "PRO_UPGRADE_1420",
    ]);
    expect(normalizeUpgradeSkuAlias("STD_UPGRADE_420")).toBe(
      "SINGLE_UPGRADE_420"
    );
    expect(normalizeUpgradeSkuAlias("CREEM_SKU_STD_UPGRADE_420")).toBe(
      "SINGLE_UPGRADE_420"
    );
    expect(normalizeUpgradeSkuAlias("CREEM_SKU_PRO_UPGRADE_1420")).toBe(
      "PRO_UPGRADE_1420"
    );
    expect(normalizeUpgradeSkuAlias("LOCK_79")).toBeNull();

    // Seed verified PAID_79 / LOCK_79 SMB tenant + lead + nonce
    const rawKey = "sr_lock79_alpenstrom_secret";
    const keyHash = await sha256Hex(rawKey);
    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
       ) VALUES (?, ?, 'LOCK_79', ?, ?, ?, 0, ?)`
    )
      .bind(
        "ten_alpenstrom_79",
        keyHash,
        "id.alpenstrom-balkon.de",
        "AlpenStrom Speichertechnik GmbH",
        "https://alpenstrom-balkon.de/impressum",
        "2026-12-01T09:00:00.000Z"
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
         domain, brand_name, entity_region, sub_vertical, outreach_channel, outreach_status
       ) VALUES (?, ?, 'DE_EU', 'BALCONY_STORAGE', 'LINKEDIN_ONLY', 'PAID_79')`
    )
      .bind("alpenstrom-balkon.de", "AlpenStrom")
      .run();

    await persistUpgradeNonceForDomain(env.DB_EU, {
      domain: "alpenstrom-balkon.de",
      nonce: "nonce_transit_d14_abc123",
      channel: "PLAN_A_OUTBOUND",
      nowIso: "2026-12-01T09:00:00.000Z",
    });

    const validToken = await mintOneClickUpgradeToken(
      {
        domain: "alpenstrom-balkon.de",
        tenant_id: "ten_alpenstrom_79",
        nonce: "nonce_transit_d14_abc123",
        nowMs: baseNowMs,
      },
      env
    );

    const sigVerified = await verifyOneClickUpgradeTokenSignature(validToken, {
      env,
      nowMs: baseNowMs + 14 * 86_400_000, // Day 14 of ocean transit
    });
    expect(sigVerified.valid).toBe(true);

    // 1. Valid 1-tap mobile upgrade resolution (zero raw licenseKey required!)
    const authorized = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
      sku: "STD_UPGRADE_420",
      upgradeToken: validToken,
      nowMs: baseNowMs + 14 * 86_400_000,
    });
    expect(authorized.authorized).toBe(true);
    expect(authorized.status).toBe(200);
    if (authorized.authorized) {
      expect(authorized.canonicalSku).toBe("SINGLE_UPGRADE_420");
      expect(authorized.tenantId).toBe("ten_alpenstrom_79");
      expect(authorized.licenseKeyHash).toBe(keyHash);
      expect(authorized.domain).toBe("alpenstrom-balkon.de");
      expect(authorized.euOperatorName).toBe("AlpenStrom Speichertechnik GmbH");
      expect(authorized.euOperatorImpressumUrl).toBe(
        "https://alpenstrom-balkon.de/impressum"
      );
      expect(authorized.customHostname).toBe("id.alpenstrom-balkon.de");
    }

    // 2. Tampered signature -> HTTP 403
    const [payloadB64, sigHex] = validToken.split(".");
    const flippedSig =
      (sigHex![0] === "a" ? "b" : "a") + sigHex!.slice(1);
    const tamperedRes = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
      sku: "PRO_UPGRADE_1420",
      upgradeToken: `${payloadB64}.${flippedSig}`,
      nowMs: baseNowMs,
    });
    expect(tamperedRes.authorized).toBe(false);
    expect(tamperedRes.status).toBe(403);
    if (!tamperedRes.authorized) {
      expect(tamperedRes.code).toBe("INVALID_UPGRADE_TOKEN_SIGNATURE");
    }

    // 3. Expired token (Day 35 > 30-day ocean transit TTL) -> HTTP 403
    const expiredRes = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
      sku: "SINGLE_UPGRADE_420",
      upgradeToken: validToken,
      nowMs: baseNowMs + 35 * 86_400_000,
    });
    expect(expiredRes.authorized).toBe(false);
    expect(expiredRes.status).toBe(403);
    if (!expiredRes.authorized) {
      expect(expiredRes.code).toBe("UPGRADE_TOKEN_EXPIRED");
    }

    // 4. Unpaid domain attempts to buy $420 / $1,420 directly or via forged tenant_id -> HTTP 403
    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
         domain, brand_name, entity_region, sub_vertical, outreach_channel, outreach_status
       ) VALUES (?, ?, 'DE_EU', 'EBIKE', 'LINKEDIN_ONLY', 'WARM_VISITED')`
    )
      .bind("unpaid-velo.de", "UnpaidVelo")
      .run();

    const unpaidDirect = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
      sku: "SINGLE_UPGRADE_420",
      domain: "unpaid-velo.de",
      nowMs: baseNowMs,
    });
    expect(unpaidDirect.authorized).toBe(false);
    expect(unpaidDirect.status).toBe(403);

    const unpaidToken = await mintOneClickUpgradeToken(
      {
        domain: "unpaid-velo.de",
        tenant_id: "ten_nonexistent_unpaid",
        nonce: "nonce_unpaid_1",
        nowMs: baseNowMs,
      },
      env
    );
    const unpaidTokenRes = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
      sku: "PRO_UPGRADE_1420",
      upgradeToken: unpaidToken,
      nowMs: baseNowMs,
    });
    expect(unpaidTokenRes.authorized).toBe(false);
    expect(unpaidTokenRes.status).toBe(403);

    // 4b. Stale / mismatched upgrade_nonce while tenant is still unredeemed -> HTTP 403
    const staleNonceToken = await mintOneClickUpgradeToken(
      {
        domain: "alpenstrom-balkon.de",
        tenant_id: "ten_alpenstrom_79",
        nonce: "stale_nonce_from_old_link",
        nowMs: baseNowMs,
      },
      env
    );
    const staleNonceRes = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
      sku: "SINGLE_UPGRADE_420",
      upgradeToken: staleNonceToken,
      nowMs: baseNowMs,
    });
    expect(staleNonceRes.authorized).toBe(false);
    expect(staleNonceRes.status).toBe(403);
    if (!staleNonceRes.authorized) {
      expect(staleNonceRes.code).toBe("UPGRADE_NONCE_MISMATCH");
    }

    // 4c. Raw licenseKey path also succeeds while unredeemed
    const rawKeyAuth = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
      sku: "CREEM_SKU_PRO_UPGRADE_1420",
      licenseKey: rawKey,
      nowMs: baseNowMs,
    });
    expect(rawKeyAuth.authorized).toBe(true);
    expect(rawKeyAuth.status).toBe(200);

    // 5. Double-redemption after credit is consumed -> HTTP 409
    await env.DB_EU.prepare(
      "UPDATE dpp_tenants SET upgrade_credit_used = 1, tier = 'PRO_1499' WHERE tenant_id = ?"
    )
      .bind("ten_alpenstrom_79")
      .run();

    const replayRes = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
      sku: "PRO_UPGRADE_1420",
      upgradeToken: validToken,
      nowMs: baseNowMs + 15 * 86_400_000,
    });
    expect(replayRes.authorized).toBe(false);
    expect(replayRes.status).toBe(409);
    if (!replayRes.authorized) {
      expect(replayRes.code).toBe("UPGRADE_CREDIT_ALREADY_REDEEMED");
    }
  });

  it("(d) enforces <5ms Negative ICP giant abort, strict SSRF private-IP/redirect block, live HTML BFSG/PDF/VDE-4105/AI-visibility detection, 512KB stream cap, D1 first_touch_channel-safe caching, and 2.2s timeout graceful fallback", async () => {
    const { env } = createSeededRound10TestEnv();
    expect(EDGE_INSTANT_LITE_TIMEOUT_MS).toBe(2_200);
    expect(MAX_EDGE_INSTANT_LITE_HTML_BYTES).toBe(512 * 1024);

    // 1. Immediate <5ms Negative ICP giant block (zero network calls, zero D1 writes)
    const neverCalledFetch = vi.fn<typeof fetch>();
    for (const giant of [
      "de.ecoflow.com",
      "ankersolix.com",
      "https://eu.sigenergy.com/products",
      "sunsharetek.com",
    ]) {
      const t0 = performance.now();
      await expect(
        runEdgeInstantLiteAudit(giant, {
          db: env.DB_EU,
          fetchFn: neverCalledFetch,
        })
      ).rejects.toMatchObject({
        name: "EdgeInstantLiteSecurityError",
        code: "NEGATIVE_ICP_EXCLUDED",
        status: 403,
      });
      expect(performance.now() - t0).toBeLessThan(25);
    }
    expect(neverCalledFetch).not.toHaveBeenCalled();

    // 2. Strict SSRF block (private IPv4/IPv6 CIDRs, localhost, .local, .internal, credentials, non-http schemes, redirect to private IP)
    const ssrfTargets = [
      "http://localhost:3000/health",
      "https://printer.local/status",
      "http://metadata.internal/token",
      "http://127.0.0.1:8080/admin",
      "http://10.24.1.9/",
      "http://172.20.0.4/",
      "http://192.168.178.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://100.64.12.8/",
      "http://[::1]:8000/",
      "http://[fd12:3456:789a::1]/",
      "http://[fe80::1]/",
      "http://[::ffff:127.0.0.1]/",
      "file:///etc/passwd",
      "ftp://rheinvolt-speicher.de/manual.pdf",
      "https://admin:hunter2@rheinvolt-speicher.de/",
    ];

    for (const badUrl of ssrfTargets) {
      await expect(
        runEdgeInstantLiteAudit(badUrl, {
          db: env.DB_EU,
          fetchFn: neverCalledFetch,
        })
      ).rejects.toBeInstanceOf(EdgeInstantLiteSecurityError);
    }
    expect(neverCalledFetch).not.toHaveBeenCalled();

    // Redirect hop from public SMB domain to 169.254.169.254 cloud metadata IP must also be blocked!
    const ssrfRedirectFetch = vi.fn<typeof fetch>(async () => {
      return new Response(null, {
        status: 302,
        headers: {
          location: "http://169.254.169.254/latest/meta-data/iam",
        },
      });
    });
    await expect(
      runEdgeInstantLiteAudit("https://evil-redirect-shop.de", {
        db: env.DB_EU,
        fetchFn: ssrfRedirectFetch,
      })
    ).rejects.toMatchObject({
      code: "SSRF_BLOCKED",
    });

    // 3. Seed existing `lead_channel_attribution` row with `first_touch_channel = 'PLAN_A_OUTBOUND'`
    await env.DB_EU.prepare(
      `INSERT INTO lead_channel_attribution (
         domain, first_touch_channel, last_touch_channel, priority_score, updated_at
       ) VALUES (?, 'PLAN_A_OUTBOUND', 'PLAN_A_OUTBOUND', 10, ?)`
    )
      .bind("rheinvolt-speicher.de", "2026-12-10T00:00:00.000Z")
      .run();

    // 4. Live HTML detection of all 4 compliance/AI visibility gaps + 512KB stream capping
    const trailingPadding = "<!-- pad -->".repeat(50_000); // > 600 KB total response stream
    const smbHtml = `<!DOCTYPE html>
      <html lang="de">
        <head><title>RheinVolt Balkonkraftwerk Speicher 5.12kWh</title></head>
        <body>
          <main>
            <h1>RheinVolt RV-5120 Balkonspeicher — 1.600 W Ausgangsleistung</h1>
            <p>1200 Wp Solarleistung! Steckerfertig &amp; Plug &amp; Play in 5 Minuten angeschlossen — komplett ohne Elektriker einfach in die Steckdose!</p>
            <a href="/downloads/RV-5120-Datenblatt.pdf">Technisches Datenblatt (PDF)</a>
            <a href="https://cdn.rheinvolt-speicher.de/manuals/bedienungsanleitung.pdf?v=2">Handbuch</a>
          </main>
          <footer><a href="/impressum">Impressum</a> | <a href="/datenschutz">Datenschutz</a></footer>
          ${trailingPadding}
        </body>
      </html>`;

    let liveNetworkHits = 0;
    const liveSmbFetch = vi.fn<typeof fetch>(async (input) => {
      liveNetworkHits++;
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.endsWith("/llms.txt")) {
        return new Response("Not Found", {
          status: 404,
          headers: { "content-type": "text/plain" },
        });
      }
      const encoded = new TextEncoder().encode(smbHtml);
      const stream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          // Emit in 64KB chunks to exercise streaming 512KB cap
          const step = 64 * 1024;
          for (let i = 0; i < encoded.byteLength; i += step) {
            ctrl.enqueue(
              encoded.subarray(i, Math.min(i + step, encoded.byteLength))
            );
          }
          ctrl.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    });

    const liveResult = await runEdgeInstantLiteAudit(
      "https://rheinvolt-speicher.de",
      {
        db: env.DB_EU,
        fetchFn: liveSmbFetch,
        channel: "PLAN_B_MICROTOOL",
        nowIso: "2026-12-12T10:30:00.000Z",
      }
    );

    expect(liveResult.fetch_status).toBe("LIVE_HTML");
    expect(liveResult.domain).toBe("rheinvolt-speicher.de");
    expect(liveResult.html_bytes_inspected).toBe(MAX_EDGE_INSTANT_LITE_HTML_BYTES);
    expect(liveResult.truncated_at_512kb).toBe(true);
    expect(liveResult.bfsg_sec14_missing_signals).toEqual(
      expect.arrayContaining([
        "MISSING_BARRIEREFREIHEITSERKLAERUNG_LINK",
        "MISSING_BFSG_SEC14_STATUTORY_REFERENCE",
        "MISSING_MLBF_MARKTUEBERWACHUNGSBEHOERDE",
      ])
    );
    expect(liveResult.linked_pdf_urls).toEqual([
      "https://rheinvolt-speicher.de/downloads/RV-5120-Datenblatt.pdf",
      "https://cdn.rheinvolt-speicher.de/manuals/bedienungsanleitung.pdf?v=2",
    ]);
    expect(liveResult.vde_4105_risk_claims.length).toBeGreaterThan(0);
    expect(liveResult.vde_4105_risk_claims[0]).toContain("1600W");
    expect(liveResult.vde_4105_risk_claims[0]).toContain("Plug & Play");
    expect(liveResult.ai_shopping_visibility_gap).toMatchObject({
      llms_txt_present: false,
      product_jsonld_present: false,
      gtin_or_offer_present: false,
    });

    // Verify D1 persistence & that `first_touch_channel` was NOT overwritten!
    const storedAttr = await env.DB_EU.prepare(
      `SELECT first_touch_channel, last_touch_channel, tool_self_check_count, edge_lite_snapshot_json
       FROM lead_channel_attribution WHERE domain = ?`
    )
      .bind("rheinvolt-speicher.de")
      .first<{
        first_touch_channel: string;
        last_touch_channel: string;
        tool_self_check_count: number;
        edge_lite_snapshot_json: string;
      }>();

    expect(storedAttr?.first_touch_channel).toBe("PLAN_A_OUTBOUND");
    expect(storedAttr?.last_touch_channel).toBe("PLAN_B_MICROTOOL");
    expect(storedAttr?.tool_self_check_count).toBe(1);
    expect(JSON.parse(storedAttr!.edge_lite_snapshot_json).fetch_status).toBe(
      "LIVE_HTML"
    );

    // Subsequent call without forceRefresh serves CACHED_D1 with zero network hits
    const hitsBeforeCacheCall = liveNetworkHits;
    const cachedResult = await runEdgeInstantLiteAudit(
      "rheinvolt-speicher.de",
      {
        db: env.DB_EU,
        fetchFn: liveSmbFetch,
      }
    );
    expect(cachedResult.fetch_status).toBe("CACHED_D1");
    expect(liveNetworkHits).toBe(hitsBeforeCacheCall);

    // 5. 2.2s AbortController timeout -> graceful TIMEOUT_BASELINE_FALLBACK (never throws or 404s)
    const hangingFetch = vi.fn<typeof fetch>((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortErr = new Error("The operation was aborted.");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });
    });

    const fallbackResult = await runEdgeInstantLiteAudit(
      "https://nordrad-ebikes.de",
      {
        db: env.DB_EU,
        fetchFn: hangingFetch,
        timeoutMs: 120,
        channel: "PLAN_C_IMPORTER",
      }
    );
    expect(fallbackResult.fetch_status).toBe("TIMEOUT_BASELINE_FALLBACK");
    expect(fallbackResult.domain).toBe("nordrad-ebikes.de");
    expect(fallbackResult.fallback_reason).toContain("origin_timeout_120ms");

    const fallbackStored = await env.DB_EU.prepare(
      "SELECT first_touch_channel, importer_check_count, edge_lite_snapshot_json FROM lead_channel_attribution WHERE domain = ?"
    )
      .bind("nordrad-ebikes.de")
      .first<{
        first_touch_channel: string;
        importer_check_count: number;
        edge_lite_snapshot_json: string;
      }>();
    expect(fallbackStored?.first_touch_channel).toBe("PLAN_C_IMPORTER");
    expect(fallbackStored?.importer_check_count).toBe(1);
    expect(
      JSON.parse(fallbackStored!.edge_lite_snapshot_json).fetch_status
    ).toBe("TIMEOUT_BASELINE_FALLBACK");

    // 6. Compliant SMB storefront passes BFSG, VDE-4105, and AI Shopping (/llms.txt + Product JSON-LD) checks cleanly
    const compliantFetch = vi.fn<typeof fetch>(async (input) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.endsWith("/llms.txt")) {
        return new Response(
          "# SpreeRad Manufaktur\n> German LMT E-Bike Storefront\nBase URL: https://spreerad-manufaktur.de\n",
          { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } }
        );
      }
      return new Response(
        `<!DOCTYPE html><html lang="de"><head>
          <script type="application/ld+json">${JSON.stringify({
            "@context": "https://schema.org",
            "@type": "Product",
            name: "SpreeRad Urban 720Wh",
            gtin14: VALID_RHEINVOLT_GTIN14,
            offers: { "@type": "Offer", price: "2499.00", priceCurrency: "EUR" },
          })}</script>
        </head><body>
          <h1>SpreeRad Urban 720Wh</h1>
          <footer>
            <a href="/barrierefreiheitserklaerung">Barrierefreiheitserklärung (§ 14 BFSG / EN 301 549)</a>
            <p>Barriere melden: barrierefreiheit@spreerad-manufaktur.de — Zuständige Marktüberwachungsbehörde: MLBF Magdeburg.</p>
          </footer>
        </body></html>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
      );
    });

    const compliantResult = await runEdgeInstantLiteAudit(
      "spreerad-manufaktur.de",
      { db: env.DB_EU, fetchFn: compliantFetch }
    );
    expect(compliantResult.fetch_status).toBe("LIVE_HTML");
    expect(compliantResult.bfsg_sec14_missing_signals).toEqual([]);
    expect(compliantResult.linked_pdf_urls).toEqual([]);
    expect(compliantResult.vde_4105_risk_claims).toEqual([]);
    expect(compliantResult.ai_shopping_visibility_gap).toMatchObject({
      llms_txt_present: true,
      product_jsonld_present: true,
      gtin_or_offer_present: true,
    });

    // 7. Public stock exchange ticker in HTML triggers Negative ICP abort without caching
    const listedFetch = vi.fn<typeof fetch>(async () => {
      return new Response(
        "<html><body><footer>Investor Relations · Listed on NASDAQ: ENRG</footer></body></html>",
        { status: 200, headers: { "content-type": "text/html" } }
      );
    });
    await expect(
      runEdgeInstantLiteAudit("listed-energy-corp.de", {
        db: env.DB_EU,
        fetchFn: listedFetch,
      })
    ).rejects.toMatchObject({
      code: "NEGATIVE_ICP_EXCLUDED",
      status: 403,
    });

    // Verify <5ms elapsedMs directly on EdgeInstantLiteSecurityError
    try {
      await runEdgeInstantLiteAudit("de.ecoflow.com", {
        fetchFn: neverCalledFetch,
      });
      expect.unreachable("Should have thrown EdgeInstantLiteSecurityError");
    } catch (err) {
      expect(err).toBeInstanceOf(EdgeInstantLiteSecurityError);
      expect((err as EdgeInstantLiteSecurityError).elapsedMs).toBeLessThan(5);
    }
  });
});
