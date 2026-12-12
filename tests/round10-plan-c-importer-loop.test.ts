import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import * as React from "react";
import { auditWcagHtml } from "@siteready/core-audit";
import axe from "axe-core";
import { JSDOM } from "jsdom";
import { PDFDocument } from "pdf-lib";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeLieferantenBatteriepassCheckPage, {
  generateMetadata as generateDeImporterMetadata,
} from "@/app/(marketing)/de/lieferanten-batteriepass-check/page";
import {
  GET as getImporterAttestation,
  POST as postImporterAttestation,
} from "@/app/api/dpp/importer-attestation/route";
import { handlePublicImporterCheckPost } from "@/app/api/public/importer-check/handler";
import {
  GET as getPublicImporterCheck,
  POST as postPublicImporterCheck,
} from "@/app/api/public/importer-check/route";
import {
  ATTESTATION_STAMP_ANNUAL_VERIFIED,
  ATTESTATION_STAMP_LOCK_79,
  ATTESTATION_SUBSTAMP_STAGE_2_ACTIVE,
} from "@/lib/dpp/importer-attestation-pdf";
import { type DppCloudflareEnv, sha256Hex } from "@/lib/dpp/runtime";
import {
  DE_IMPORTER_ART41_CITATION_CAPSULE,
  runSelfContainedEdgeLiteHtmlCheck,
} from "@/lib/gtm/importer-demand-generator";
import {
  DEALER_SUPPLIER_CHECK_HEADLINE_DE,
  DEALER_SUPPLIER_CHECK_UTM_URL,
  DealerSupplierCheckBanner,
} from "../bridges/round10-ecoback-b2b/DealerSupplierCheckBanner";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const SITEREADY_ROOT = path.resolve(__dirname, "..");
const BRIDGE_DIR = path.join(SITEREADY_ROOT, "bridges/round10-ecoback-b2b");
const BRIDGE_BANNER_PATH = path.join(BRIDGE_DIR, "DealerSupplierCheckBanner.tsx");
const BRIDGE_PY_PATH = path.join(BRIDGE_DIR, "b2b_dealer_hook_rotator.py");
const BRIDGE_MANIFEST_PATH = path.join(BRIDGE_DIR, "manifest.json");

const SIBLING_AGI_SITE_ROOT = path.resolve(SITEREADY_ROOT, "../agi-site");
const UPSTREAM_BANNER_PATH = path.join(
  SIBLING_AGI_SITE_ROOT,
  "sites/getecoback/components/DealerSupplierCheckBanner.tsx"
);
const UPSTREAM_PY_PATH = path.join(
  SIBLING_AGI_SITE_ROOT,
  "ecoback_shorts/b2b_dealer_hook_rotator.py"
);

function sha256FileBytes(absPath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(absPath)).digest("hex");
}

function decodePdfAllSearchableText(pdfBytes: Uint8Array): string {
  const utf8Raw = new TextDecoder("utf-8", { fatal: false }).decode(pdfBytes);
  const latin1Raw = new TextDecoder("latin1").decode(pdfBytes);
  const chunks: string[] = [utf8Raw, latin1Raw];

  const streamRe = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(latin1Raw)) !== null) {
    const start = match.index + match[0].length;
    const end = latin1Raw.indexOf("endstream", start);
    if (end < 0) break;
    let sliceEnd = end;
    if (latin1Raw[sliceEnd - 1] === "\n") sliceEnd--;
    if (latin1Raw[sliceEnd - 1] === "\r") sliceEnd--;
    try {
      const inflated = zlib.inflateSync(pdfBytes.subarray(start, sliceEnd)).toString("latin1");
      chunks.push(inflated);
      // Decode pdf-lib hex string literals <48656C6C6F> inside content streams
      const hexMatches = inflated.match(/<[0-9A-Fa-f]{4,}>/g) ?? [];
      for (const hexToken of hexMatches) {
        const cleanHex = hexToken.slice(1, -1);
        if (cleanHex.length % 2 === 0) {
          chunks.push(Buffer.from(cleanHex, "hex").toString("latin1"));
        }
      }
    } catch {
      // Non-FlateDecode stream (e.g. uncompressed XMP XML stream already in utf8Raw)
    }
  }
  return chunks.join("\n");
}

async function runAxeWcag22AaInJsdom(html: string, pageUrl: string) {
  const dom = new JSDOM(html, {
    pretendToBeVisual: true,
    runScripts: "outside-only",
    url: pageUrl,
  });
  try {
    dom.window.eval(axe.source);
    const axeInWindow = (
      dom.window as unknown as {
        axe: {
          run: (
            ctx: Document,
            opts: Record<string, unknown>
          ) => Promise<{
            violations: Array<{ id: string; impact?: string; help: string }>;
          }>;
        };
      }
    ).axe;
    const results = await axeInWindow.run(dom.window.document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
      },
      rules: {
        // JSDOM does not implement Canvas 2D pixel rendering for Tailwind CSS classes
        "color-contrast": { enabled: false },
      },
    });
    return results.violations;
  } finally {
    dom.window.close();
  }
}

describe("Round-10 Track R10-2 (Plan C): EU Importer & Dealer Procurement Demand Loop", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    env = installSqlBackedDppTestEnv();
  });

  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("enforces 100% pure-JS Cloudflare Workers Edge safety, zero Amazon affiliate links, and SHA-256 bridge parity", () => {
    const ownedWebFiles = [
      "apps/web/src/lib/gtm/importer-demand-generator.ts",
      "apps/web/src/lib/dpp/importer-attestation-pdf.ts",
      "apps/web/src/app/(marketing)/de/lieferanten-batteriepass-check/page.tsx",
      "apps/web/src/app/api/public/importer-check/route.ts",
      "apps/web/src/app/api/dpp/importer-attestation/route.ts",
    ];

    for (const rel of ownedWebFiles) {
      const src = fs.readFileSync(path.join(SITEREADY_ROOT, rel), "utf8");
      expect(src, `${rel} must have zero node:* imports`).not.toMatch(/from\s+["']node:/);
      expect(src, `${rel} must have zero node:* requires`).not.toMatch(/require\(\s*["']node:/);
      expect(src, `${rel} must have zero @siteready/core-audit imports`).not.toMatch(
        /@siteready\/core-audit/
      );
      expect(src, `${rel} must have zero native/headless binaries`).not.toMatch(
        /(?:from|require\()\s*["'](?:@axe-core\/)?(?:playwright|puppeteer|sharp|canvas|node-canvas|pdfkit|archiver)["']/
      );
    }

    expect(fs.existsSync(BRIDGE_MANIFEST_PATH)).toBe(true);
    expect(fs.existsSync(BRIDGE_BANNER_PATH)).toBe(true);
    expect(fs.existsSync(BRIDGE_PY_PATH)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(BRIDGE_MANIFEST_PATH, "utf8")) as {
      schema_version: string;
      surfaces: Array<{
        id: string;
        upstream_path: string;
        mirror_path: string;
        sha256: string;
      }>;
    };
    expect(manifest.schema_version).toBe("round10-ecoback-b2b.v1");
    expect(manifest.surfaces).toHaveLength(2);

    const bannerMirrorSha = sha256FileBytes(BRIDGE_BANNER_PATH);
    const pyMirrorSha = sha256FileBytes(BRIDGE_PY_PATH);
    expect(
      manifest.surfaces.find((s) => s.mirror_path === "DealerSupplierCheckBanner.tsx")?.sha256
    ).toBe(bannerMirrorSha);
    expect(
      manifest.surfaces.find((s) => s.mirror_path === "b2b_dealer_hook_rotator.py")?.sha256
    ).toBe(pyMirrorSha);

    if (fs.existsSync(UPSTREAM_BANNER_PATH)) {
      expect(sha256FileBytes(UPSTREAM_BANNER_PATH)).toBe(bannerMirrorSha);
    }
    if (fs.existsSync(UPSTREAM_PY_PATH)) {
      expect(sha256FileBytes(UPSTREAM_PY_PATH)).toBe(pyMirrorSha);
    }

    // EcoBack check_storage_veto.py invariant: zero amazon.de, amzn.to, or tag=
    const bannerSrc = fs.readFileSync(BRIDGE_BANNER_PATH, "utf8");
    const pySrc = fs.readFileSync(BRIDGE_PY_PATH, "utf8");
    for (const [name, content] of [
      ["DealerSupplierCheckBanner.tsx", bannerSrc],
      ["b2b_dealer_hook_rotator.py", pySrc],
    ] as const) {
      expect(content, `${name} must have zero Amazon affiliate strings`).not.toMatch(
        /amazon\.de|amzn\.to|tag=/i
      );
    }
  });

  it("evaluates mixed batch 1-10 supplier BOM checks: GIANT_INFO_ONLY isolation, VERIFIED_ACTIVE ($1,499), LOCKED_PRE_SHIPMENT ($79), and MISSING_HIGH_RISK (+50 PLAN_C_IMPORTER attribution & zero server email)", async () => {
    const nowIso = "2026-12-12T09:30:00.000Z";
    const proKeyHash = await sha256Hex("lic_pro_alpenspeicher_1499");
    const lockKeyHash = await sha256Hex("lic_lock_nordrad_79");

    // 1. Seed a paid $1,499 PRO_1499 SMB tenant + PUBLISHED model
    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
       ) VALUES (?, ?, 'PRO_1499', ?, ?, ?, 0, ?)`
    )
      .bind(
        "tnt_alpenspeicher_pro",
        proKeyHash,
        "id.alpenspeicher-manufaktur.de",
        "AlpenSpeicher Manufaktur GmbH",
        "https://alpenspeicher-manufaktur.de/impressum",
        nowIso
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (
         model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status, updated_at
       ) VALUES (?, ?, ?, 'ITEM_DPP', ?, '{}', '{}', 1, 'PUBLISHED', ?)`
    )
      .bind(
        "mdl_alpenspeicher_5120",
        "tnt_alpenspeicher_pro",
        "06291041500213",
        JSON.stringify({
          brand_name: "AlpenSpeicher Manufaktur",
          de_store_utm_url: "https://alpenspeicher-manufaktur.de/speicher-5120",
        }),
        nowIso
      )
      .run();

    // 2. Seed a paid $79 LOCK_79 SMB tenant + pre-shipment shortlink alias
    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
       ) VALUES (?, ?, 'LOCK_79', NULL, ?, ?, 0, ?)`
    )
      .bind(
        "tnt_nordrad_lock79",
        lockKeyHash,
        "NordRad E-Mobility GmbH",
        "https://nordrad-ebikes.de/impressum",
        nowIso
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_shortlink_aliases (
         alias_id, tenant_id, brand_slug, sku_slug, gtin14_bound, cname_host, hosted_fallback_active, created_at, updated_at
       ) VALUES (?, ?, 'nordrad', 'city-720wh', NULL, 'dpp.nordrad-ebikes.de', 1, ?, ?)`
    )
      .bind("als_nordrad_1", "tnt_nordrad_lock79", nowIso, nowIso)
      .run();

    // 3. Seed an existing PLAN_A_OUTBOUND attribution row for a second unpaid SMB to verify COALESCE & +50 boost
    await env.DB_EU.prepare(
      `INSERT INTO lead_channel_attribution (
         domain, first_touch_channel, last_touch_channel, priority_score, importer_check_count, tool_self_check_count, updated_at
       ) VALUES (?, 'PLAN_A_OUTBOUND', 'PLAN_A_OUTBOUND', 15, 0, 0, ?)`
    )
      .bind("bavaria-lfp-energy.de", nowIso)
      .run();

    // Spy on global fetch to prove ZERO server-side email calls (no Resend/SMTP/webhook relay)
    const outboundUrlsCalled: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        const target = typeof input === "string" ? input : input.toString();
        outboundUrlsCalled.push(target);
        return new Response(
          `<!DOCTYPE html><html lang="de"><head><title>Unpaid SMB</title></head><body><img src="/bat.jpg"><a href="/spec.pdf">Datasheet</a></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      });

    const injectedLiteAuditCalls: string[] = [];
    const customLiteAuditFn = async (domain: string) => {
      injectedLiteAuditCalls.push(domain);
      return runSelfContainedEdgeLiteHtmlCheck(domain, {
        fetchFn: fetchSpy as unknown as typeof fetch,
      });
    };

    const req = new Request("https://siteready.agiscorecard.com/api/public/importer-check", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "198.51.100.42",
      },
      body: JSON.stringify({
        importer_country: "DE",
        trigger_demand_pack: true,
        suppliers: [
          "ecoflow.com",
          "https://de.ecoflow.com/products/stream-ultra",
          "ankersolix.com",
          "思格 Sigenergy SigenStor",
          "alpenspeicher-manufaktur.de | AlpenVolt 5.12kWh",
          "nordrad-ebikes.de | CityAkku 720Wh",
          "rheinvolt-solar.de | BalkonSpeicher 2.56kWh",
          "bavaria-lfp-energy.de | HeimSpeicher 10kWh",
        ],
      }),
    });

    const res = await handlePublicImporterCheckPost(req, {
      liteAuditFn: customLiteAuditFn,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Zero-Server-Email-Relay")).toBe("true");

    const payload = (await res.json()) as {
      ok: boolean;
      zero_server_email_relay: boolean;
      counts: Record<string, number>;
      results: Array<{
        supplier_domain: string;
        is_blocked_giant: boolean;
        dpp_status: string;
        demand_pack: {
          dispatch_mode: string;
          server_email_dispatched: boolean;
          audit_url: string;
          po_rider_pdf_url: string;
          mailto_uri: string;
          mailto_body: string;
          wechat_whatsapp_text: string;
        } | null;
      }>;
    };

    expect(payload.ok).toBe(true);
    expect(payload.zero_server_email_relay).toBe(true);
    expect(payload.counts).toEqual({
      total: 8,
      verified_active: 1,
      locked_pre_shipment: 1,
      missing_high_risk: 2,
      giant_info_only: 4,
    });

    // Zero server-side email API calls!
    expect(
      outboundUrlsCalled.some((u) => /resend\.com|sendgrid|mailgun|postmark|smtp/i.test(u))
    ).toBe(false);
    // Lite audit ran ONLY for unpaid SMBs (never for giants or already-verified paid SMBs)
    expect(injectedLiteAuditCalls.sort()).toEqual([
      "bavaria-lfp-energy.de",
      "rheinvolt-solar.de",
    ]);

    // Verify per-row statuses
    const byDomain = new Map(payload.results.map((r) => [r.supplier_domain, r]));
    expect(byDomain.get("ecoflow.com")?.dpp_status).toBe("GIANT_INFO_ONLY");
    expect(byDomain.get("ecoflow.com")?.is_blocked_giant).toBe(true);
    expect(byDomain.get("ecoflow.com")?.demand_pack).toBeNull();

    expect(byDomain.get("de.ecoflow.com")?.dpp_status).toBe("GIANT_INFO_ONLY");
    expect(byDomain.get("ankersolix.com")?.dpp_status).toBe("GIANT_INFO_ONLY");
    expect(byDomain.get("sigenergy.com")?.dpp_status).toBe("GIANT_INFO_ONLY");

    expect(byDomain.get("alpenspeicher-manufaktur.de")?.dpp_status).toBe("VERIFIED_ACTIVE");
    expect(byDomain.get("alpenspeicher-manufaktur.de")?.demand_pack).toBeNull();

    expect(byDomain.get("nordrad-ebikes.de")?.dpp_status).toBe("LOCKED_PRE_SHIPMENT");
    expect(byDomain.get("nordrad-ebikes.de")?.demand_pack).toBeNull();

    const unpaidRhein = byDomain.get("rheinvolt-solar.de");
    expect(unpaidRhein?.dpp_status).toBe("MISSING_HIGH_RISK");
    expect(unpaidRhein?.demand_pack).not.toBeNull();
    expect(unpaidRhein?.demand_pack?.dispatch_mode).toBe("BUYER_CLIENT_ONLY");
    expect(unpaidRhein?.demand_pack?.server_email_dispatched).toBe(false);
    expect(unpaidRhein?.demand_pack?.audit_url).toBe(
      "https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-solar.de?ref=eu_importer_mandate"
    );
    expect(unpaidRhein?.demand_pack?.mailto_uri.startsWith("mailto:?subject=")).toBe(true);
    expect(unpaidRhein?.demand_pack?.mailto_body).toContain("Art. 41");
    expect(unpaidRhein?.demand_pack?.mailto_body).toContain("Article 41");
    expect(unpaidRhein?.demand_pack?.mailto_body).toContain("第41条");
    expect(unpaidRhein?.demand_pack?.wechat_whatsapp_text).toContain(
      "https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-solar.de?ref=eu_importer_mandate"
    );

    // Verify DB_EU state: giants recorded in importer_supplier_checks with is_blocked_giant=1,
    // ZERO giant rows in gtm_leads or lead_channel_attribution!
    const giantChecks = await env.DB_EU.prepare(
      `SELECT supplier_domain, is_blocked_giant, dpp_status, demand_pack_triggered
       FROM importer_supplier_checks WHERE is_blocked_giant = 1`
    ).all<{
      supplier_domain: string;
      is_blocked_giant: number;
      dpp_status: string;
      demand_pack_triggered: number;
    }>();
    expect(giantChecks.results).toHaveLength(4);
    for (const gRow of giantChecks.results) {
      expect(gRow.dpp_status).toBe("GIANT_INFO_ONLY");
      expect(gRow.demand_pack_triggered).toBe(0);
    }

    const allLeads = await env.DB_EU.prepare(`SELECT domain FROM gtm_leads`).all<{
      domain: string;
    }>();
    expect(allLeads.results).toHaveLength(0);

    const allAttributions = await env.DB_EU.prepare(
      `SELECT domain, first_touch_channel, last_touch_channel, priority_score, importer_check_count, edge_lite_snapshot_json
       FROM lead_channel_attribution ORDER BY domain ASC`
    ).all<{
      domain: string;
      first_touch_channel: string;
      last_touch_channel: string;
      priority_score: number;
      importer_check_count: number;
      edge_lite_snapshot_json: string | null;
    }>();

    // Strictly ONLY the 2 unpaid SMBs appear in lead_channel_attribution (0 giants!)
    expect(allAttributions.results.map((r) => r.domain)).toEqual([
      "bavaria-lfp-energy.de",
      "rheinvolt-solar.de",
    ]);

    const bavariaAttr = allAttributions.results[0]!;
    expect(bavariaAttr.first_touch_channel).toBe("PLAN_A_OUTBOUND");
    expect(bavariaAttr.last_touch_channel).toBe("PLAN_C_IMPORTER");
    expect(bavariaAttr.importer_check_count).toBe(1);
    expect(bavariaAttr.priority_score).toBe(65); // 15 + 50
    expect(bavariaAttr.edge_lite_snapshot_json).toContain('"pdf_link_count":1');

    const rheinAttr = allAttributions.results[1]!;
    expect(rheinAttr.first_touch_channel).toBe("PLAN_C_IMPORTER");
    expect(rheinAttr.last_touch_channel).toBe("PLAN_C_IMPORTER");
    expect(rheinAttr.importer_check_count).toBe(1);
    expect(rheinAttr.priority_score).toBe(50);
    expect(rheinAttr.edge_lite_snapshot_json).toContain('"missing_img_alt_count":1');
  });

  it("rejects >10 supplier items (400), blocks SSRF targets (400), enforces KV rate-limit (429), and streams valid 1-page PO Compliance Rider PDF (%PDF-1.7)", async () => {
    // 1. >10 items -> HTTP 400
    const elevenSuppliers = Array.from({ length: 11 }, (_, i) => `smb-battery-${i + 1}.de`);
    const overLimitRes = await postPublicImporterCheck(
      new Request("https://siteready.agiscorecard.com/api/public/importer-check", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.55" },
        body: JSON.stringify({ suppliers: elevenSuppliers }),
      })
    );
    expect(overLimitRes.status).toBe(400);

    // 2. SSRF loopback / metadata IP -> HTTP 400
    for (const ssrfEntry of [
      "http://127.0.0.1/admin",
      "localhost",
      "http://169.254.169.254/latest/meta-data",
      "file:///etc/passwd",
    ]) {
      const ssrfRes = await postPublicImporterCheck(
        new Request("https://siteready.agiscorecard.com/api/public/importer-check", {
          method: "POST",
          headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.56" },
          body: JSON.stringify({ suppliers: [ssrfEntry] }),
        })
      );
      expect(ssrfRes.status).toBe(400);
    }

    // 3. Valid 1-page PO Compliance Rider PDF download via GET ?rider_pdf=1&domain=...
    const riderRes = await getPublicImporterCheck(
      new Request(
        "https://siteready.agiscorecard.com/api/public/importer-check?rider_pdf=1&domain=rheinvolt-solar.de&sku=LFP-5120Wh&importer_country=DE",
        {
          method: "GET",
          headers: { "cf-connecting-ip": "198.51.100.57" },
        }
      )
    );
    expect(riderRes.status).toBe(200);
    expect(riderRes.headers.get("Content-Type")).toBe("application/pdf");
    expect(riderRes.headers.get("Content-Disposition")).toContain(
      "Purchase-Order-EU-Battery-Compliance-Rider.pdf"
    );

    const riderBytes = new Uint8Array(await riderRes.arrayBuffer());
    expect(new TextDecoder("latin1").decode(riderBytes.subarray(0, 8))).toContain("%PDF-1.7");
    const parsedRiderDoc = await PDFDocument.load(riderBytes);
    expect(parsedRiderDoc.getPageCount()).toBe(1);
    const riderText = decodePdfAllSearchableText(riderBytes);
    expect(riderText).toContain("rheinvolt-solar.de");
    expect(riderText).toContain("Art. 41");
    expect(riderText).toContain("Art. 13(6)");
    expect(riderText).toContain("Art. 77");
    expect(riderText).toContain("BFSG");
    expect(riderText).toContain(
      "https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-solar.de?ref=eu_importer_mandate"
    );

    // Negative ICP giant blocked on PO Rider PDF download (403)
    const giantRiderRes = await getPublicImporterCheck(
      new Request(
        "https://siteready.agiscorecard.com/api/public/importer-check?rider_pdf=1&domain=ecoflow.com",
        { headers: { "cf-connecting-ip": "198.51.100.57" } }
      )
    );
    expect(giantRiderRes.status).toBe(403);

    // 4. KV Rate Limit: 20 allowed requests/hour from an IP, 21st returns HTTP 429
    const rateLimitedIp = "203.0.113.99";
    const dummyLiteAudit = async (domain: string) => ({
      domain,
      scanned_at: "2026-12-12T09:35:00.000Z",
      reachable: false,
      http_status: null,
      timeout_ms: 2200,
      has_gs1_dpp_link: false,
      has_bfsg_statement_link: false,
      has_html_lang: false,
      has_jsonld_schema: false,
      pdf_link_count: 0,
      missing_img_alt_count: 0,
    });

    for (let i = 0; i < 20; i++) {
      const okBatch = await handlePublicImporterCheckPost(
        new Request("https://siteready.agiscorecard.com/api/public/importer-check", {
          method: "POST",
          headers: { "Content-Type": "application/json", "cf-connecting-ip": rateLimitedIp },
          body: JSON.stringify({ suppliers: ["ecoflow.com"] }),
        }),
        { liteAuditFn: dummyLiteAudit }
      );
      expect(okBatch.status).toBe(200);
    }

    const blocked429 = await handlePublicImporterCheckPost(
      new Request("https://siteready.agiscorecard.com/api/public/importer-check", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": rateLimitedIp },
        body: JSON.stringify({ suppliers: ["ecoflow.com"] }),
      }),
      { liteAuditFn: dummyLiteAudit }
    );
    expect(blocked429.status).toBe(429);
    expect(blocked429.headers.get("Retry-After")).not.toBeNull();
  });

  it("streams tamper-evident SHA-256 /api/dpp/importer-attestation PDFs with anti-misrepresentation tier stamps (LOCK_79 vs PRO_1499) and blocks unpaid/giant callers", async () => {
    const nowIso = "2026-12-12T09:40:00.000Z";
    const lockRawKey = "sr_live_lock79_sonnenhang_key";
    const proRawKey = "sr_live_pro1499_alpenspeicher_key";
    const giantRawKey = "sr_live_giant_ecoflow_key";

    const lockHash = await sha256Hex(lockRawKey);
    const proHash = await sha256Hex(proRawKey);
    const giantHash = await sha256Hex(giantRawKey);

    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
       ) VALUES (?, ?, 'LOCK_79', NULL, ?, ?, 0, ?)`
    )
      .bind(
        "tnt_lock79_smb",
        lockHash,
        "HanseVolt Speicher GmbH",
        "https://hansevolt-speicher.de/impressum",
        nowIso
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
       ) VALUES (?, ?, 'PRO_1499', ?, ?, ?, 0, ?)`
    )
      .bind(
        "tnt_pro1499_smb",
        proHash,
        "id.alpenspeicher-manufaktur.de",
        "AlpenSpeicher Manufaktur GmbH",
        "https://alpenspeicher-manufaktur.de/impressum",
        nowIso
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (
         model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status, updated_at
       ) VALUES (?, ?, ?, 'ITEM_DPP', '{}', '{}', '{}', 1, 'PUBLISHED', ?)`
    )
      .bind("mdl_pro1499_1", "tnt_pro1499_smb", "06291041500213", nowIso)
      .run();

    // Seed an accidental giant tenant row to verify defense-in-depth 403 block
    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (
         tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
       ) VALUES (?, ?, 'PRO_1499', 'id.ecoflow.com', 'EcoFlow Europe', 'https://ecoflow.com/impressum', 0, ?)`
    )
      .bind("tnt_blocked_giant", giantHash, nowIso)
      .run();

    // 1. Missing credentials -> 401
    const unauthRes = await getImporterAttestation(
      new Request("https://siteready.agiscorecard.com/api/dpp/importer-attestation")
    );
    expect(unauthRes.status).toBe(401);

    // 2. Unpaid / unknown license or unpaid tenant_id -> 403
    const unpaidRes = await getImporterAttestation(
      new Request(
        "https://siteready.agiscorecard.com/api/dpp/importer-attestation?license_key=unpaid_fake_key"
      )
    );
    expect(unpaidRes.status).toBe(403);

    const unpaidTenantRes = await getImporterAttestation(
      new Request(
        "https://siteready.agiscorecard.com/api/dpp/importer-attestation?tenant_id=tnt_unpaid_missing"
      )
    );
    expect(unpaidTenantRes.status).toBe(403);

    // 3. Negative ICP giant -> 403
    const giantAttestRes = await getImporterAttestation(
      new Request("https://siteready.agiscorecard.com/api/dpp/importer-attestation", {
        headers: { Authorization: `Bearer ${giantRawKey}` },
      })
    );
    expect(giantAttestRes.status).toBe(403);

    // 4. Stage 1 LOCK_79 ($79) -> STAGE 1 stamp, NEVER FULL ANNEX XIII VERIFIED
    const lockRes = await getImporterAttestation(
      new Request(
        `https://siteready.agiscorecard.com/api/dpp/importer-attestation?license_key=${encodeURIComponent(
          lockRawKey
        )}&issuedAtIso=2026-12-12T10:00:00.000Z`
      )
    );
    expect(lockRes.status).toBe(200);
    expect(lockRes.headers.get("Content-Type")).toBe("application/pdf");
    const lockShaHeader = lockRes.headers.get("X-Attestation-Sha256") ?? "";
    expect(lockShaHeader).toMatch(/^[a-f0-9]{64}$/);

    const lockBytes = new Uint8Array(await lockRes.arrayBuffer());
    const lockPdf = await PDFDocument.load(lockBytes);
    expect(lockPdf.getPageCount()).toBe(1);
    const lockText = decodePdfAllSearchableText(lockBytes);
    expect(lockText).toContain(ATTESTATION_STAMP_LOCK_79);
    expect(lockText).not.toContain(ATTESTATION_STAMP_ANNUAL_VERIFIED);
    expect(lockText).toContain(lockShaHeader);
    expect(lockText).toContain("BYOC");

    // 5. Stage 2 PRO_1499 ($1,499) with HK/EU commercial taxId, vatId & legalEntityName -> FULL ANNEX XIII & §14 BFSG VERIFIED
    const proRes = await postImporterAttestation(
      new Request("https://siteready.agiscorecard.com/api/dpp/importer-attestation", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${proRawKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          legalEntityName: "AlpenSpeicher Export & Industrial Holdings Ltd.",
          vatId: "DE319884421",
          taxId: "HK-BR-77412098",
          issuedAtIso: "2026-12-12T10:05:00.000Z",
        }),
      })
    );
    expect(proRes.status).toBe(200);
    const proShaHeader = proRes.headers.get("X-Attestation-Sha256") ?? "";
    expect(proShaHeader).toMatch(/^[a-f0-9]{64}$/);
    expect(proShaHeader).not.toBe(lockShaHeader);

    const proBytes = new Uint8Array(await proRes.arrayBuffer());
    const proPdf = await PDFDocument.load(proBytes);
    expect(proPdf.getPageCount()).toBe(1);
    const proText = decodePdfAllSearchableText(proBytes);
    expect(proText).toContain(ATTESTATION_STAMP_ANNUAL_VERIFIED);
    expect(proText).toContain(ATTESTATION_SUBSTAMP_STAGE_2_ACTIVE);
    expect(proText).not.toContain(ATTESTATION_STAMP_LOCK_79);
    expect(proText).toContain("AlpenSpeicher Export & Industrial Holdings Ltd.");
    expect(proText).toContain("DE319884421");
    expect(proText).toContain("HK-BR-77412098");
    expect(proText).toContain(proShaHeader);
    expect(proText).toContain("35%");

    // Determinism check: identical inputs & timestamp produce identical X-Attestation-Sha256
    const proResRepeat = await postImporterAttestation(
      new Request("https://siteready.agiscorecard.com/api/dpp/importer-attestation", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${proRawKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          legalEntityName: "AlpenSpeicher Export & Industrial Holdings Ltd.",
          vatId: "DE319884421",
          taxId: "HK-BR-77412098",
          issuedAtIso: "2026-12-12T10:05:00.000Z",
        }),
      })
    );
    expect(proResRepeat.headers.get("X-Attestation-Sha256")).toBe(proShaHeader);
  });

  it("renders /de/lieferanten-batteriepass-check SSR workbench, EcoBack DealerSupplierCheckBanner, and Python b2b_dealer_hook_rotator with 0 WCAG violations", async () => {
    // 1. Metadata & SSR render of /de/lieferanten-batteriepass-check
    const meta = generateDeImporterMetadata();
    expect(meta.alternates?.canonical).toBe(
      "https://siteready.agiscorecard.com/de/lieferanten-batteriepass-check"
    );

    const pageEl = await DeLieferantenBatteriepassCheckPage({
      searchParams: Promise.resolve({}),
    });
    const bodyMarkup = renderToStaticMarkup(pageEl);
    const fullHtml = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${String(
      meta.title
    )}</title></head><body>${bodyMarkup}</body></html>`;

    const dom = new JSDOM(fullHtml);
    const doc = dom.window.document;

    // Semantic <main> and single <h1>
    expect(doc.querySelectorAll("main")).toHaveLength(1);
    expect(doc.querySelectorAll("h1")).toHaveLength(1);

    // Exact ~80-word (65-95 words) German GEO Citation Capsule
    const capsuleEl = doc.querySelector('[data-geo-citation-capsule="de-importer-art41"]');
    expect(capsuleEl).not.toBeNull();
    const capsuleText = (capsuleEl?.textContent ?? "").trim();
    expect(capsuleText).toBe(DE_IMPORTER_ART41_CITATION_CAPSULE);
    const wordCount = capsuleText.split(/\s+/).filter(Boolean).length;
    expect(wordCount).toBeGreaterThanOrEqual(65);
    expect(wordCount).toBeLessThanOrEqual(95);
    expect(capsuleText).toContain("18.02.2027");
    expect(capsuleText).toContain("Artikel 41");
    expect(capsuleText).toContain("Art. 13 Abs. 6");
    expect(capsuleText).toContain("Art. 77");
    expect(capsuleText).toContain(">2kWh");
    expect(capsuleText).toContain("§14 BFSG");

    // Valid German FAQPage + WebApplication JSON-LD
    const jsonLdEl = doc.querySelector('script[type="application/ld+json"]');
    expect(jsonLdEl).not.toBeNull();
    const parsedJsonLd = JSON.parse(jsonLdEl?.textContent ?? "{}") as {
      "@context": string;
      "@graph": Array<Record<string, unknown>>;
    };
    expect(parsedJsonLd["@context"]).toBe("https://schema.org");
    const graphTypes = parsedJsonLd["@graph"].map((node) => node["@type"]);
    expect(graphTypes).toContain("WebApplication");
    expect(graphTypes).toContain("FAQPage");
    const faqNode = parsedJsonLd["@graph"].find((n) => n["@type"] === "FAQPage");
    expect(faqNode?.inLanguage).toBe("de");
    expect((faqNode?.mainEntity as unknown[]).length).toBeGreaterThanOrEqual(3);

    // Accessible form label bindings & instant Demand Pack preview links
    expect(doc.querySelector('label[for="importer-bom-suppliers"]')).not.toBeNull();
    expect(doc.querySelector('label[for="importer-bom-country"]')).not.toBeNull();
    expect(doc.querySelector('label[for="demand-pack-messaging-copy"]')).not.toBeNull();
    expect(fullHtml).toContain("mailto:?subject=");
    expect(fullHtml).toContain("/api/public/importer-check?rider_pdf=1&amp;domain=");

    // Zero WCAG automated DOM errors & zero axe-core WCAG 2.2 AA violations
    const wcagPage = auditWcagHtml(fullHtml);
    expect(wcagPage.issueCounts.errors).toBe(0);
    expect(wcagPage.passedChecks).toBe(wcagPage.totalChecks);

    const axePageViolations = await runAxeWcag22AaInJsdom(
      fullHtml,
      "https://siteready.agiscorecard.com/de/lieferanten-batteriepass-check"
    );
    expect(axePageViolations).toEqual([]);

    // 2. EcoBack DealerSupplierCheckBanner.tsx SSR & WCAG 2.2 AA verification
    const bannerMarkup = renderToStaticMarkup(React.createElement(DealerSupplierCheckBanner));
    const bannerDoc = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>EcoBack B2B Banner</title></head><body><header><nav aria-label="Hauptmenü"><a href="https://getecoback.com">EcoBack</a></nav></header><main><h1>EcoBack Speicher-Vergleich</h1>${bannerMarkup}</main></body></html>`;
    const bannerJsdom = new JSDOM(bannerDoc);
    expect(bannerJsdom.window.document.querySelector("aside h2")?.textContent).toBe(
      DEALER_SUPPLIER_CHECK_HEADLINE_DE
    );
    expect(bannerJsdom.window.document.querySelector("aside a")?.getAttribute("href")).toBe(
      DEALER_SUPPLIER_CHECK_UTM_URL
    );
    const wcagBanner = auditWcagHtml(bannerDoc);
    expect(wcagBanner.issueCounts.errors).toBe(0);
    const axeBannerViolations = await runAxeWcag22AaInJsdom(
      bannerDoc,
      "https://getecoback.com/eu-batteriepass-geprueft"
    );
    expect(axeBannerViolations).toEqual([]);

    // 3. Python unit execution of b2b_dealer_hook_rotator.py
    const pyCheckScript = [
      "import importlib.util, json, sys",
      `spec = importlib.util.spec_from_file_location("b2b_dealer_hook_rotator", ${JSON.stringify(
        BRIDGE_PY_PATH
      )})`,
      "mod = importlib.util.module_from_spec(spec)",
      "spec.loader.exec_module(mod)",
      "assert mod.DEFAULT_B2B_SHORTS_CADENCE == 3",
      "assert mod.MIN_B2B_SHORTS_CADENCE == 2",
      "assert mod.MAX_B2B_SHORTS_CADENCE == 5",
      "assert mod.clamp_b2b_shorts_cadence(1) == 2",
      "assert mod.clamp_b2b_shorts_cadence(99) == 5",
      "assert mod.clamp_b2b_shorts_cadence(None) == 3",
      "assert mod.should_run_b2b_dealer_short(3, cadence=3) is True",
      "assert mod.should_run_b2b_dealer_short(2, cadence=3) is False",
      "assert mod.should_run_b2b_dealer_short(3, cadence=3, is_partner_slot=True) is False",
      "assert mod.should_run_b2b_dealer_short(4, cadence=1) is True",
      "payload = mod.build_b2b_dealer_short_payload(3)",
      'expected_url = "https://siteready.agiscorecard.com/de/lieferanten-batteriepass-check?utm_source=youtube_shorts&utm_medium=pinned_comment&utm_campaign=ecobackde_b2b_art41"',
      'assert payload["target_url"] == expected_url',
      'assert expected_url in payload["pinned_comment"]',
      'assert payload["is_commercial_ad"] is False',
      "blocked = False",
      "try:",
      '    mod.build_b2b_dealer_short_payload(3, base_url="https://ecoflow.com")',
      "except ValueError:",
      "    blocked = True",
      "assert blocked is True",
      'print(json.dumps({"ok": True, "variant": payload["variant_id"]}))',
    ].join("\n");

    const pyStdout = execFileSync("python3", ["-c", pyCheckScript], {
      encoding: "utf8",
    }).trim();
    const pyParsed = JSON.parse(pyStdout) as { ok: boolean; variant: string };
    expect(pyParsed.ok).toBe(true);
    expect(pyParsed.variant.length).toBeGreaterThan(5);
  });
});
