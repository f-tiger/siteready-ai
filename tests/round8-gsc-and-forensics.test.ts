import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendVerifiableCitationToCopiedOutput,
  buildBfsgStatementVerifiableCitation,
  buildGs1QrVerifiableCitation,
  buildVerifiableCitationSnippet,
  isNegativeIcpCitationSubject,
} from "@/lib/seo/verifiable-citation-snippet";
import {
  GSC_SCOPES,
  PRIORITY_INSPECTION_PATHS,
  mintServiceAccountJwtAccessToken,
  resolveGscCredentials,
  runAutoGscVerifyAndSubmit,
  upsertAdditiveCloudflareDnsTxt,
  validateSitemapXmlPurity,
} from "../tools/seo/auto-gsc-verify-and-submit.mjs";
import {
  detectCloudflareManagedRobotsHijack,
  runLiveSeoGeoForensics,
} from "../tools/seo/live-seo-geo-forensics.mjs";
import { SqliteD1Adapter, clearDppTestEnv } from "./helpers/dpp-sql-env";

const { privateKey: TEST_RSA_PRIVATE_KEY, publicKey: TEST_RSA_PUBLIC_KEY } =
  crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

function buildTestServiceAccountJson(email = "gsc-bot@siteready-test.iam.gserviceaccount.com") {
  return JSON.stringify({
    type: "service_account",
    project_id: "siteready-test",
    private_key_id: "key-r8-test",
    private_key: TEST_RSA_PRIVATE_KEY,
    client_email: email,
    token_uri: "https://oauth2.googleapis.com/token",
  });
}

function makeJsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...headers,
    },
  });
}

function makeTextResponse(body: string, status = 200, contentType = "text/plain; charset=utf-8") {
  const isNullBodyStatus = status === 204 || status === 205 || status === 304;
  return new Response(isNullBodyStatus ? null : body, {
    status,
    headers: isNullBodyStatus
      ? {}
      : {
          "content-type": contentType,
        },
  });
}

describe("Round 8 Track 2 — Zero-UI GSC Self-Verification, Sitemap Purity Gate, Edge Forensics & Verifiable Citations", () => {
  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("enforces pure-JS Cloudflare Workers Edge runtime safety on verifiable-citation-snippet.ts (zero node:*, playwright, sharp, canvas, or @siteready/core-audit barrel imports)", () => {
    const absPath = path.resolve(
      __dirname,
      "../apps/web/src/lib/seo/verifiable-citation-snippet.ts"
    );
    const src = fs.readFileSync(absPath, "utf8");

    expect(src).not.toMatch(/from\s+["']node:/);
    expect(src).not.toMatch(/require\(\s*["']node:/);
    expect(src).not.toMatch(/from\s+["']@siteready\/core-audit["']/);
    expect(src).not.toMatch(/\b(?:playwright|puppeteer|sharp|node-canvas|canvas)\b/);
  });

  it("resolves GSC credentials across priority env sources and mints cryptographically valid RS256 JWT OAuth2 tokens without leaking private keys", async () => {
    const saJson = buildTestServiceAccountJson();
    const saBase64 = Buffer.from(saJson, "utf8").toString("base64");

    // 1. Base64-encoded GSC_SERVICE_ACCOUNT_JSON_BASE64
    const resolvedB64 = await resolveGscCredentials({
      env: { GSC_SERVICE_ACCOUNT_JSON_BASE64: saBase64 },
      allowGcloudFallback: false,
    });
    expect(resolvedB64.ok).toBe(true);
    expect(resolvedB64.source).toBe("GSC_SERVICE_ACCOUNT_JSON_BASE64");
    expect(resolvedB64.clientEmail).toBe("gsc-bot@siteready-test.iam.gserviceaccount.com");
    // Ensure private_key is non-enumerable and never serialized by JSON.stringify
    expect(JSON.stringify(resolvedB64)).not.toContain("BEGIN PRIVATE KEY");

    // 2. GOOGLE_APPLICATION_CREDENTIALS file path fallback
    const tmpFile = path.join(os.tmpdir(), `gsc-sa-${crypto.randomUUID()}.json`);
    fs.writeFileSync(tmpFile, saJson, "utf8");
    try {
      const resolvedFile = await resolveGscCredentials({
        env: { GOOGLE_APPLICATION_CREDENTIALS: tmpFile },
        allowGcloudFallback: false,
      });
      expect(resolvedFile.ok).toBe(true);
      expect(resolvedFile.source).toBe("GOOGLE_APPLICATION_CREDENTIALS");
    } finally {
      fs.unlinkSync(tmpFile);
    }

    // 3. Missing credentials graceful skip
    const resolvedNone = await resolveGscCredentials({
      env: {},
      allowGcloudFallback: false,
    });
    expect(resolvedNone.ok).toBe(false);
    expect(resolvedNone.status).toBe("SKIPPED_MISSING_GSC_CREDENTIALS");

    // 4. Genuine RSA-SHA256 JWT signature verification against Google OAuth token endpoint
    let capturedAssertion = "";
    const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://oauth2.googleapis.com/token");
      const params = new URLSearchParams(String(init?.body || ""));
      expect(params.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
      capturedAssertion = String(params.get("assertion") || "");
      return makeJsonResponse({
        access_token: "ya29.mock-gsc-access-token",
        token_type: "Bearer",
        expires_in: 3600,
      });
    });

    const minted = await mintServiceAccountJwtAccessToken({
      ...resolvedB64,
      nowEpochSec: 1765500000,
      fetchFn: mockFetch,
    });
    expect(minted.ok).toBe(true);
    expect(minted.accessToken).toBe("ya29.mock-gsc-access-token");

    const jwtParts = capturedAssertion.split(".");
    expect(jwtParts).toHaveLength(3);
    const header = JSON.parse(Buffer.from(jwtParts[0]!, "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(jwtParts[1]!, "base64url").toString("utf8"));
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(claims.iss).toBe("gsc-bot@siteready-test.iam.gserviceaccount.com");
    expect(claims.aud).toBe("https://oauth2.googleapis.com/token");
    for (const scope of GSC_SCOPES) {
      expect(claims.scope).toContain(scope);
    }

    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${jwtParts[0]}.${jwtParts[1]}`);
    verifier.end();
    const sigValid = verifier.verify(
      TEST_RSA_PUBLIC_KEY,
      Buffer.from(jwtParts[2]!, "base64url")
    );
    expect(sigValid).toBe(true);
  });

  it("enforces additive-only Cloudflare DNS TXT verification (never DELETE/PUT/PATCH existing SPF, DMARC, or founder google-site-verification TXT records)", async () => {
    const existingRecords = [
      {
        id: "rec_spf_1",
        type: "TXT",
        name: "agiscorecard.com",
        content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"',
      },
      {
        id: "rec_founder_gsc",
        type: "TXT",
        name: "agiscorecard.com",
        content: '"google-site-verification=founder_existing_verification_token"',
      },
    ];

    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const mockCfFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method || "GET").toUpperCase();
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body: parsedBody });

      if (method === "GET" && url.includes("/dns_records")) {
        return makeJsonResponse({ success: true, result: existingRecords });
      }
      if (method === "POST" && url.includes("/dns_records")) {
        return makeJsonResponse({
          success: true,
          result: { id: "rec_new_sa_gsc", ...parsedBody },
        });
      }
      throw new Error(`Unexpected Cloudflare DNS method ${method} on ${url}`);
    });

    // Case 1: Token already exists (wrapped in quotes in Cloudflare response) -> skip duplicate POST
    const duplicateRes = await upsertAdditiveCloudflareDnsTxt({
      zoneId: "zone_siteready_123",
      domain: "agiscorecard.com",
      txtValue: "google-site-verification=founder_existing_verification_token",
      apiToken: "cf_secret_token_never_log",
      fetchFn: mockCfFetch,
    });
    expect(duplicateRes.ok).toBe(true);
    expect(duplicateRes.action).toBe("ALREADY_PRESENT");
    expect(duplicateRes.created).toBe(false);
    expect(duplicateRes.preservedTxtCount).toBe(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("GET");

    // Case 2: New service account verification token -> additive POST only
    const additiveRes = await upsertAdditiveCloudflareDnsTxt({
      zoneId: "zone_siteready_123",
      domain: "agiscorecard.com",
      txtValue: "google-site-verification=new_service_account_token_r8",
      apiToken: "cf_secret_token_never_log",
      fetchFn: mockCfFetch,
    });
    expect(additiveRes.ok).toBe(true);
    expect(additiveRes.action).toBe("CREATED_ADDITIVE_TXT");
    expect(additiveRes.created).toBe(true);
    expect(additiveRes.preservedTxtCount).toBe(2);
    expect(additiveRes.recordId).toBe("rec_new_sa_gsc");

    // Verify zero DELETE, PUT, or PATCH calls were ever issued
    const methodsUsed = calls.map((c) => c.method);
    expect(methodsUsed).toEqual(["GET", "GET", "POST"]);
    expect(methodsUsed).not.toContain("DELETE");
    expect(methodsUsed).not.toContain("PUT");
    expect(methodsUsed).not.toContain("PATCH");
  });

  it("rejects leaked cold-outreach /scorecard/eu-audit/*, GS1 serial /01/*/21/*, and Negative ICP enterprise URLs in validateSitemapXmlPurity BEFORE any GSC PUT", async () => {
    const cleanXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://siteready.agiscorecard.com/eu-battery</loc></url>
        <url><loc>https://siteready.agiscorecard.com/api/mcp</loc></url>
        <url><loc>https://siteready.agiscorecard.com/01/04012345678905/10/BATCH-2027</loc></url>
      </urlset>`;
    const cleanPurity = validateSitemapXmlPurity(
      cleanXml,
      "https://siteready.agiscorecard.com/sitemap.xml"
    );
    expect(cleanPurity.pure).toBe(true);
    expect(cleanPurity.locCount).toBe(3);

    const taintedSamples = [
      {
        label: "cold-outreach eu-audit leak",
        url: "https://siteready.agiscorecard.com/scorecard/eu-audit/foo.de",
        expectedType: "NOINDEX_COLD_OUTREACH_SCORECARD_LEAK",
      },
      {
        label: "item-level GS1 serial spider trap",
        url: "https://siteready.agiscorecard.com/01/04012345678903/21/SN01",
        expectedType: "NOINDEX_GS1_ITEM_SERIAL_SPIDER_TRAP",
      },
      {
        label: "Negative ICP ecoflow.com",
        url: "https://siteready.agiscorecard.com/benchmarks/ecoflow.com",
        expectedType: "NEGATIVE_ICP_ENTERPRISE_LEAK",
      },
      {
        label: "Negative ICP anker.com",
        url: "https://anker.com/eu-battery",
        expectedType: "NEGATIVE_ICP_ENTERPRISE_LEAK",
      },
      {
        label: "Negative ICP sigenergy.com",
        url: "https://siteready.agiscorecard.com/compare/sigenergy.com",
        expectedType: "NEGATIVE_ICP_ENTERPRISE_LEAK",
      },
    ];

    for (const sample of taintedSamples) {
      const xml = `<urlset><url><loc>${sample.url}</loc></url></urlset>`;
      const res = validateSitemapXmlPurity(xml, "https://siteready.agiscorecard.com/sitemap.xml");
      expect(res.pure, `Expected ${sample.label} to fail sitemap purity`).toBe(false);
      expect(res.violations.some((v: { type: string }) => v.type === sample.expectedType)).toBe(
        true
      );
    }

    // Verify runAutoGscVerifyAndSubmit blocks GSC PUT when sitemap is impure
    let gscSitemapPutCalled = false;
    const db = new SqliteD1Adapter();
    const blockFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method || "GET").toUpperCase();

      if (url.includes("/webmasters/v3/sites/") && url.includes("/sitemaps/")) {
        if (method === "PUT") gscSitemapPutCalled = true;
        return makeTextResponse("", 204);
      }
      if (url.includes("/webmasters/v3/sites/")) {
        return makeJsonResponse({ siteUrl: "sc-domain:agiscorecard.com", permissionLevel: "siteOwner" }, 200);
      }
      if (url.endsWith("/sitemap.xml")) {
        return makeTextResponse(
          `<urlset>
            <url><loc>https://siteready.agiscorecard.com/eu-battery</loc></url>
            <url><loc>https://siteready.agiscorecard.com/scorecard/eu-audit/foo.de</loc></url>
          </urlset>`,
          200,
          "application/xml"
        );
      }
      if (url.includes("urlInspection/index:inspect")) {
        return makeJsonResponse({
          inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed" } },
        });
      }
      return makeJsonResponse({}, 200);
    });

    const blockedReport = await runAutoGscVerifyAndSubmit({
      accessToken: "ya29.verified-owner-token",
      db,
      fetchFn: blockFetch,
      targets: [
        {
          domain: "agiscorecard.com",
          zoneId: "zone_sr",
          domainPropertyId: "sc-domain:agiscorecard.com",
          additionalProperties: [],
          sitemaps: [
            {
              propertyId: "sc-domain:agiscorecard.com",
              sitemapUrl: "https://siteready.agiscorecard.com/sitemap.xml",
              enableIndexNow: true,
              runUrlInspection: false,
            },
          ],
        },
      ],
    });

    expect(gscSitemapPutCalled).toBe(false);
    expect(blockedReport.ok).toBe(false);
    expect(blockedReport.status).toBe("BLOCKED_IMPURE_SITEMAP");
    expect(blockedReport.logs[0].submit_status).toBe("BLOCKED_IMPURE_SITEMAP");
  });

  it("executes the full zero-UI GSC onboarding flow (403 -> siteVerification token -> additive CF TXT -> DoH poll -> verify -> PUT site -> pure sitemap PUT + IndexNow -> Top-10 URL inspection -> SQLite gsc_automation_logs)", async () => {
    const db = new SqliteD1Adapter();
    const saBase64 = Buffer.from(buildTestServiceAccountJson(), "utf8").toString("base64");
    const stepTrace: string[] = [];

    const pureSitreadySitemap = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        ${PRIORITY_INSPECTION_PATHS.map(
          (p) => `<url><loc>https://siteready.agiscorecard.com${p}</loc></url>`
        ).join("\n")}
      </urlset>`;

    const pureRootSitemap = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://agiscorecard.com/</loc></url>
      </urlset>`;

    const pureEcobackSitemap = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://getecoback.com/</loc></url>
      </urlset>`;

    let dohAttempts = 0;

    const fullFlowFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method || "GET").toUpperCase();

      if (url === "https://oauth2.googleapis.com/token" && method === "POST") {
        stepTrace.push("oauth_token");
        return makeJsonResponse({
          access_token: "ya29.live-mock-token-secret",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }

      // Initial GET /sites/sc-domain:agiscorecard.com -> 403 unverified; getecoback.com -> 200 already verified
      if (
        method === "GET" &&
        url === "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aagiscorecard.com"
      ) {
        stepTrace.push("gsc_get_site_403");
        return makeJsonResponse({ error: { code: 403, message: "User does not have sufficient permission" } }, 403);
      }

      if (
        method === "GET" &&
        url === "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Agetecoback.com"
      ) {
        stepTrace.push("gsc_get_ecoback_200");
        return makeJsonResponse({ siteUrl: "sc-domain:getecoback.com", permissionLevel: "siteOwner" }, 200);
      }

      if (url === "https://www.googleapis.com/siteVerification/v1/token" && method === "POST") {
        stepTrace.push("site_verification_token");
        return makeJsonResponse({
          method: "DNS_TXT",
          token: "google-site-verification=r8_automated_txt_token_xyz",
        });
      }

      if (
        method === "GET" &&
        url.startsWith("https://api.cloudflare.com/client/v4/zones/zone_sr_1/dns_records")
      ) {
        stepTrace.push("cf_dns_list_txt");
        return makeJsonResponse({
          success: true,
          result: [
            { id: "spf_1", type: "TXT", name: "agiscorecard.com", content: '"v=spf1 ~all"' },
          ],
        });
      }

      if (
        method === "POST" &&
        url === "https://api.cloudflare.com/client/v4/zones/zone_sr_1/dns_records"
      ) {
        stepTrace.push("cf_dns_post_additive_txt");
        return makeJsonResponse({
          success: true,
          result: { id: "txt_gsc_new_1" },
        });
      }

      if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
        dohAttempts += 1;
        stepTrace.push(`doh_poll_${dohAttempts}`);
        if (dohAttempts < 2) {
          return makeJsonResponse({ Status: 0, Answer: [{ data: '"v=spf1 ~all"' }] });
        }
        return makeJsonResponse({
          Status: 0,
          Answer: [
            { data: '"v=spf1 ~all"' },
            { data: '"google-site-verification=r8_automated_txt_token_xyz"' },
          ],
        });
      }

      if (
        method === "POST" &&
        url === "https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=DNS_TXT"
      ) {
        stepTrace.push("site_verification_webresource");
        return makeJsonResponse({
          id: "dns://agiscorecard.com",
          owners: ["gsc-bot@siteready-test.iam.gserviceaccount.com"],
        });
      }

      if (
        method === "PUT" &&
        url.startsWith("https://www.googleapis.com/webmasters/v3/sites/") &&
        !url.includes("/sitemaps/")
      ) {
        stepTrace.push(`gsc_put_site:${decodeURIComponent(url.split("/sites/")[1] || "")}`);
        return makeTextResponse("", 204);
      }

      if (url === "https://siteready.agiscorecard.com/sitemap.xml") {
        return makeTextResponse(pureSitreadySitemap, 200, "application/xml");
      }
      if (url === "https://agiscorecard.com/sitemap.xml") {
        return makeTextResponse(pureRootSitemap, 200, "application/xml");
      }
      if (url === "https://getecoback.com/sitemap.xml") {
        return makeTextResponse(pureEcobackSitemap, 200, "application/xml");
      }

      if (method === "PUT" && url.includes("/sitemaps/")) {
        stepTrace.push("gsc_put_sitemap");
        return makeTextResponse("", 204);
      }

      if (url === "https://api.indexnow.org/indexnow" && method === "POST") {
        stepTrace.push("indexnow_post");
        return makeTextResponse("", 202);
      }

      if (
        url === "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect" &&
        method === "POST"
      ) {
        const body = JSON.parse(String(init?.body || "{}"));
        const lastPriorityPath =
          PRIORITY_INSPECTION_PATHS[PRIORITY_INSPECTION_PATHS.length - 1]!;
        const isIndexed = !String(body.inspectionUrl).endsWith(lastPriorityPath);
        return makeJsonResponse({
          inspectionResult: {
            indexStatusResult: {
              verdict: isIndexed ? "PASS" : "NEUTRAL",
              coverageState: isIndexed
                ? "Submitted and indexed"
                : "Crawled - currently not indexed",
              indexingState: "INDEXING_ALLOWED",
            },
          },
        });
      }

      throw new Error(`Unhandled mock URL: ${method} ${url}`);
    });

    const report = await runAutoGscVerifyAndSubmit({
      env: {
        GSC_SERVICE_ACCOUNT_JSON_BASE64: saBase64,
        CLOUDFLARE_API_TOKEN: "cf_secret_api_token_r8",
        CLOUDFLARE_ZONE_ID_SITEREADY: "zone_sr_1",
        CLOUDFLARE_ZONE_ID_ECOBACK: "zone_eco_1",
        INDEXNOW_KEY: "c7e31542a9f04d82b6e1902345ab7718",
      },
      db,
      fetchFn: fullFlowFetch,
      dnsPollTimeoutMs: 500,
      dnsPollIntervalMs: 5,
      nowIso: "2026-12-12T02:00:00.000Z",
    });

    expect(report.ok).toBe(true);
    expect(report.status).toBe("COMPLETED_OK");
    expect(stepTrace).toContain("gsc_get_site_403");
    expect(stepTrace).toContain("site_verification_token");
    expect(stepTrace).toContain("cf_dns_list_txt");
    expect(stepTrace).toContain("cf_dns_post_additive_txt");
    expect(stepTrace).toContain("doh_poll_1");
    expect(stepTrace).toContain("doh_poll_2");
    expect(stepTrace).toContain("site_verification_webresource");
    expect(stepTrace).toContain("gsc_put_site:sc-domain:agiscorecard.com");
    expect(stepTrace).toContain("gsc_put_site:https://siteready.agiscorecard.com/");
    expect(stepTrace).toContain("indexnow_post");

    // Secret hygiene check: report JSON must never leak PEM private key, CF token, or OAuth token
    const serializedReport = JSON.stringify(report);
    expect(serializedReport).not.toContain("BEGIN PRIVATE KEY");
    expect(serializedReport).not.toContain("cf_secret_api_token_r8");
    expect(serializedReport).not.toContain("ya29.live-mock-token-secret");

    // Verify D1 SQLite persistence in gsc_automation_logs (0006_round8_seo_mcp_gsc.sql)
    const dbRows = await db
      .prepare(
        `SELECT property_id, sitemap_url, ownership_verified, submit_status, indexed_urls_pass_count, inspection_summary_json
         FROM gsc_automation_logs
         ORDER BY sitemap_url ASC`
      )
      .all<{
        property_id: string;
        sitemap_url: string;
        ownership_verified: number;
        submit_status: string;
        indexed_urls_pass_count: number;
        inspection_summary_json: string;
      }>();

    expect(dbRows.results).toHaveLength(3);
    const sitereadyRow = dbRows.results.find(
      (r) => r.sitemap_url === "https://siteready.agiscorecard.com/sitemap.xml"
    );
    expect(sitereadyRow).toBeDefined();
    expect(sitereadyRow!.ownership_verified).toBe(1);
    expect(sitereadyRow!.submit_status).toBe("SUBMITTED_OK");
    expect(sitereadyRow!.indexed_urls_pass_count).toBe(9);
    const parsedSummary = JSON.parse(sitereadyRow!.inspection_summary_json);
    expect(parsedSummary.inspectedCount).toBe(10);
    expect(parsedSummary.dnsAction).toBe("CREATED_ADDITIVE_TXT");

    const ecobackRow = dbRows.results.find(
      (r) => r.sitemap_url === "https://getecoback.com/sitemap.xml"
    );
    expect(ecobackRow).toBeDefined();
    expect(ecobackRow!.ownership_verified).toBe(1);
    const ecobackSummary = JSON.parse(ecobackRow!.inspection_summary_json);
    expect(ecobackSummary.inspectedCount).toBe(10);
    expect(ecobackSummary.inspections[0]?.url).toBe("https://getecoback.com/");
  });

  it("detects Cloudflare Managed robots.txt hijacks and persists live Edge SEO/GEO forensics into SQLite seo_forensic_runs", async () => {
    // 1. Hijacked robots.txt with Cloudflare Managed marker + AI bot Disallow: /
    const hijackedRobots = [
      "# BEGIN Cloudflare Managed content",
      "User-agent: OAI-SearchBot",
      "Disallow: /",
      "",
      "User-agent: PerplexityBot",
      "Disallow: /",
      "",
      "User-agent: ClaudeBot",
      "Disallow: /",
      "# END Cloudflare Managed content",
      "",
      "User-agent: *",
      "Allow: /",
      "Disallow: /api/",
    ].join("\n");

    const hijackDetection = detectCloudflareManagedRobotsHijack(hijackedRobots);
    expect(hijackDetection.hijacked).toBe(true);
    expect(hijackDetection.cfManagedMarkerDetected).toBe(true);
    expect(hijackDetection.hijackedAgents).toEqual(
      expect.arrayContaining(["OAI-SearchBot", "PerplexityBot", "ClaudeBot"])
    );

    // 2. Clean SiteReady robots.txt with surgical path Disallows (/api/, /01/*/21/*) -> clean!
    const cleanRobots = [
      "User-agent: Googlebot",
      "User-agent: OAI-SearchBot",
      "User-agent: ChatGPT-User",
      "User-agent: PerplexityBot",
      "User-agent: Claude-SearchBot",
      "User-agent: ClaudeBot",
      "Allow: /",
      "Disallow: /api/",
      "Disallow: /workspace/",
      "Disallow: /01/*/21/*",
      "",
      "Sitemap: https://siteready.agiscorecard.com/sitemap.xml",
    ].join("\n");

    const cleanDetection = detectCloudflareManagedRobotsHijack(cleanRobots);
    expect(cleanDetection.hijacked).toBe(false);
    expect(cleanDetection.hijackedAgents).toHaveLength(0);

    // 3. Full runLiveSeoGeoForensics persistence into SQLite seo_forensic_runs
    const db = new SqliteD1Adapter();
    const validLlmsTxt = [
      "# SiteReady AI — EU Battery Passport 2027 & BFSG Compliance",
      "",
      "> Pure-JS Cloudflare Edge GS1 Digital Link DPP compiler and WCAG 2.2 AA auditor (~35% automated coverage; not legal advice).",
      "",
      "Base URL: https://siteready.agiscorecard.com",
      "",
      "## Compliance Microtools",
      "",
      "- [GS1 Battery QR Checker](/eu-battery/tools/gs1-battery-qr-checker): Modulo-10 & CMYK K100 preflight",
    ].join("\n");

    const mockForensicsFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method || "GET").toUpperCase();

      if (url === "https://siteready.agiscorecard.com/robots.txt") {
        return makeTextResponse(cleanRobots, 200);
      }
      if (url === "https://siteready.agiscorecard.com/api/mcp" && method === "GET") {
        return makeTextResponse(
          `<!DOCTYPE html><html lang="en"><body><main>
            <h1>SiteReady AI MCP Compliance Hub</h1>
            <a href="/eu-battery">EU Battery Hub</a>
            <a href="/eu-battery/tools/gs1-battery-qr-checker">GS1 Battery QR Checker</a>
            <a href="https://getecoback.com">EcoBack DE Calculator</a>
          </main></body></html>`,
          200,
          "text/html; charset=utf-8"
        );
      }
      if (url === "https://siteready.agiscorecard.com/api/mcp" && method === "POST") {
        return makeJsonResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            tools: [
              { name: "verify_eu_battery_gs1_dpp" },
              { name: "generate_german_bfsg_accessibility_statement" },
            ],
          },
        });
      }
      if (
        url === "https://siteready.agiscorecard.com/llms.txt" ||
        url === "https://siteready.agiscorecard.com/llms-full.txt"
      ) {
        return makeTextResponse(validLlmsTxt, 200, "text/markdown; charset=utf-8");
      }
      if (url === "https://siteready.agiscorecard.com/sitemap.xml") {
        return makeTextResponse(
          `<urlset>
            <url><loc>https://siteready.agiscorecard.com/eu-battery</loc></url>
            <url><loc>https://siteready.agiscorecard.com/api/mcp</loc></url>
            <url><loc>https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker</loc></url>
            <url><loc>https://siteready.agiscorecard.com/eu-battery/tools/bfsg-statement-generator</loc></url>
          </urlset>`,
          200,
          "application/xml"
        );
      }
      if (url === "https://siteready.agiscorecard.com/eu-battery") {
        return makeTextResponse(
          `<html><body>
            <a href="/eu-battery/guides/de/lmt-ebike-battery-passport-2027">DE LMT Guide</a>
            <a href="https://agiscorecard.com">AGI Scorecard</a>
          </body></html>`,
          200,
          "text/html; charset=utf-8"
        );
      }
      throw new Error(`Unexpected URL in forensics mock: ${method} ${url}`);
    });

    const forensicReport = await runLiveSeoGeoForensics({
      runId: "forensic_r8_test_1",
      db,
      fetchFn: mockForensicsFetch,
      nowIso: "2026-12-12T02:05:00.000Z",
    });

    expect(forensicReport.ok).toBe(true);
    expect(forensicReport.healthy).toBe(true);
    expect(forensicReport.row.robots_edge_clean).toBe(1);
    expect(forensicReport.row.mcp_html_bridge_ok).toBe(1);
    expect(forensicReport.row.sitemap_urls_count).toBe(4);
    expect(forensicReport.row.cf_managed_robots_hijack).toBe(0);

    const savedRow = await db
      .prepare("SELECT * FROM seo_forensic_runs WHERE run_id = ?")
      .bind("forensic_r8_test_1")
      .first<{
        run_id: string;
        robots_edge_clean: number;
        mcp_html_bridge_ok: number;
        sitemap_urls_count: number;
        cf_managed_robots_hijack: number;
        findings_json: string;
      }>();

    expect(savedRow).not.toBeNull();
    expect(savedRow!.robots_edge_clean).toBe(1);
    expect(savedRow!.mcp_html_bridge_ok).toBe(1);
    expect(savedRow!.sitemap_urls_count).toBe(4);
    expect(savedRow!.cf_managed_robots_hijack).toBe(0);
    const findings = JSON.parse(savedRow!.findings_json);
    expect(findings.crossDomainLinks.fleetCrossDomainLinks).toEqual(
      expect.arrayContaining(["https://getecoback.com", "https://agiscorecard.com"])
    );
  });

  it("generates Google-Link-Spam-compliant factual citation snippets and rejects Negative ICP enterprise brands/domains", () => {
    // 1. Negative ICP rejection across giants & tickers
    for (const excluded of [
      "ecoflow.com",
      "de.anker.com",
      "ankersolix.com",
      "sigenergy.com",
      "思格新能源",
      "bluettipower.eu",
      "tesla.com",
      "NYSE: CATL",
    ]) {
      expect(isNegativeIcpCitationSubject(excluded)).toBe(true);
      const rejected = buildVerifiableCitationSnippet({
        toolId: "bfsg-statement-generator",
        subjectDomainOrBrand: excluded,
      });
      expect(rejected.ok).toBe(false);
      if (!rejected.ok) {
        expect(rejected.code).toBe("NEGATIVE_ICP_EXCLUDED");
        expect(rejected.markdown).toBe("");
        expect(rejected.htmlAttribution).toBe("");
      }
      expect(() =>
        appendVerifiableCitationToCopiedOutput(`Statement for ${excluded}`, {
          toolId: "bfsg-statement-generator",
        })
      ).toThrow(/NEGATIVE_ICP_EXCLUDED/);
    }

    // 2. Clean SMB GS1 Battery QR Checker citation
    const gs1Citation = buildGs1QrVerifiableCitation({
      gtin14: "04012345678905",
      regulatoryMode: "ITEM_DPP",
      verifiedDateIso: "2026-12-12",
      locale: "en",
    });
    expect(gs1Citation.ok).toBe(true);
    if (gs1Citation.ok) {
      expect(gs1Citation.toolUrl).toBe(
        "https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker"
      );
      expect(gs1Citation.htmlAttribution).toContain('rel="noopener"');
      expect(gs1Citation.htmlAttribution).not.toMatch(/style\s*=\s*["'][^"']*display\s*:\s*none/i);
      expect(gs1Citation.plainText).toContain("04012345678905");
      expect(gs1Citation.plainText).toContain("Regulation (EU) 2023/1542");
      expect(gs1Citation.htmlComment).toMatch(/^<!-- .+ -->$/);
    }

    // 3. Clean SMB German BFSG § 14 Statement Generator citation with ~35% disclaimer
    const bfsgCitation = buildBfsgStatementVerifiableCitation({
      subjectDomainOrBrand: "rhein-ebike-manufaktur.de",
      verifiedDateIso: "2026-12-12",
      locale: "de",
    });
    expect(bfsgCitation.ok).toBe(true);
    if (bfsgCitation.ok) {
      expect(bfsgCitation.toolUrl).toBe(
        "https://siteready.agiscorecard.com/eu-battery/tools/bfsg-statement-generator"
      );
      expect(bfsgCitation.markdown).toContain("35 %");
      expect(bfsgCitation.markdown).toContain("keine Rechtsberatung");
      expect(bfsgCitation.htmlAttribution).toContain('rel="noopener"');
    }

    const appended = appendVerifiableCitationToCopiedOutput("# Barrierefreiheitserklärung", {
      toolId: "bfsg-statement-generator",
      subjectDomainOrBrand: "rhein-ebike-manufaktur.de",
      verifiedDateIso: "2026-12-12",
      format: "markdown",
    });
    expect(appended).toContain("# Barrierefreiheitserklärung");
    expect(appended).toContain(
      "https://siteready.agiscorecard.com/eu-battery/tools/bfsg-statement-generator"
    );
  });

  it("degrades cleanly without throwing when GCP credentials are absent or a read-only GA4 service account lacks GSC scopes", async () => {
    const db = new SqliteD1Adapter();

    // 1. Zero credentials -> SKIPPED_MISSING_GSC_CREDENTIALS
    const noCredReport = await runAutoGscVerifyAndSubmit({
      env: {},
      db,
      allowGcloudFallback: false,
      sendTelegramReminder: false,
    });
    expect(noCredReport.ok).toBe(true);
    expect(noCredReport.degraded).toBe(true);
    expect(noCredReport.status).toBe("SKIPPED_MISSING_GSC_CREDENTIALS");

    // 2. Read-only GA4_SERVICE_ACCOUNT_JSON hitting 403 insufficient scopes on OAuth / GSC API
    const ga4SaJson = buildTestServiceAccountJson(
      "ga4-readonly@siteready-test.iam.gserviceaccount.com"
    );
    const mock403Fetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return makeJsonResponse(
          { error: "invalid_scope", error_description: "Empty or missing scope not allowed." },
          403
        );
      }
      return makeJsonResponse({}, 403);
    });

    const ga4DegradedReport = await runAutoGscVerifyAndSubmit({
      env: { GA4_SERVICE_ACCOUNT_JSON: ga4SaJson },
      db,
      fetchFn: mock403Fetch,
      allowGcloudFallback: false,
      sendTelegramReminder: false,
    });
    expect(ga4DegradedReport.ok).toBe(true);
    expect(ga4DegradedReport.degraded).toBe(true);
    expect(ga4DegradedReport.status).toBe("INSUFFICIENT_GSC_PERMISSIONS");
    expect(ga4DegradedReport.credentialSource).toBe("GA4_SERVICE_ACCOUNT_JSON");
    expect(JSON.stringify(ga4DegradedReport)).not.toContain("BEGIN PRIVATE KEY");
  });

  it("exits 0 with zero external network calls when invoking both CLI runners with --dry-run", () => {
    const repoRoot = path.resolve(__dirname, "..");
    const gscCli = path.join(repoRoot, "tools/seo/auto-gsc-verify-and-submit.mjs");
    const forensicsCli = path.join(repoRoot, "tools/seo/live-seo-geo-forensics.mjs");

    const gscStdout = execFileSync(process.execPath, [gscCli, "--dry-run"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    const gscParsed = JSON.parse(gscStdout);
    expect(gscParsed.ok).toBe(true);
    expect(gscParsed.dryRun).toBe(true);
    expect(gscParsed.status).toBe("DRY_RUN_OK");

    const forensicsStdout = execFileSync(process.execPath, [forensicsCli, "--dry-run"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    const forensicsParsed = JSON.parse(forensicsStdout);
    expect(forensicsParsed.ok).toBe(true);
    expect(forensicsParsed.dryRun).toBe(true);
    expect(forensicsParsed.row.robots_edge_clean).toBe(1);
    expect(forensicsParsed.row.mcp_html_bridge_ok).toBe(1);
  });
});
