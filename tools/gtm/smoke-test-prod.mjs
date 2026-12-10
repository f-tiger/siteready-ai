#!/usr/bin/env node
/**
 * SiteReady AI — Production & Offline Dry-Run GTM Smoke Verifier
 *
 * Modes:
 *   1. Offline deterministic in-process verification (<2s, zero network calls):
 *      `node tools/gtm/smoke-test-prod.mjs --dry-run`
 *   2. Live production verification:
 *      `node tools/gtm/smoke-test-prod.mjs --url https://siteready.agiscorecard.com`
 *
 * Verifies:
 *   1. Cookie-free GS1 Digital Link JSON-LD content negotiation on:
 *      - `/01/04012345678903/21/DEMO01` (`Accept: application/ld+json`, zero `Set-Cookie`)
 *      - `/01/06291041500213/21/DEMO01` (valid Mod-10 GTIN-14, `Accept: application/ld+json`, zero `Set-Cookie`)
 *   2. `<500ms` Negative ICP Enterprise Exclusion of `de.ecoflow.com`, `ankersolix.com`, and `sigenergy.com`
 *   3. Anti-sandbox bot-ping rejection (`SafeLinks`, `HeadlessChrome`, `webdriver: true` dropped by `intent-ping`)
 */

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, "../..");

const NEGATIVE_ICP_TARGETS = [
  "de.ecoflow.com",
  "ankersolix.com",
  "sigenergy.com",
];

const BOT_PING_CASES = [
  {
    name: "SafeLinks email security pre-scanner",
    headers: {
      "Content-Type": "application/json",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Microsoft Office/16.0 SafeLinks-Scanner/1.0",
    },
    body: {
      domain: "rhein-pedelec-manufaktur.de",
      event_type: "HUMAN_DWELL_20S",
      webdriver: false,
      viewport_width: 1280,
      pointer_moves: 10,
      scroll_pct: 40,
    },
  },
  {
    name: "HeadlessChrome automated crawler",
    headers: {
      "Content-Type": "application/json",
      "User-Agent":
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
    },
    body: {
      domain: "rhein-pedelec-manufaktur.de",
      event_type: "PREVIEW_DPP_CLICK",
      webdriver: false,
      viewport_width: 1440,
      pointer_moves: 8,
      scroll_pct: 25,
      explicit_click: true,
    },
  },
  {
    name: "Navigator webdriver=true synthetic automation",
    headers: {
      "Content-Type": "application/json",
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
    body: {
      domain: "rhein-pedelec-manufaktur.de",
      event_type: "SAMPLE_CMYK_DOWNLOAD",
      webdriver: true,
      viewport_width: 1440,
      pointer_moves: 12,
      scroll_pct: 50,
      explicit_click: true,
    },
  },
];

function hasNoSetCookie(headers) {
  if (typeof headers.getSetCookie === "function") {
    const cookies = headers.getSetCookie();
    if (Array.isArray(cookies) && cookies.length > 0) {
      return false;
    }
  }
  return headers.get("set-cookie") === null;
}

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function createDryRunDispatcher() {
  const { tsImport } = await import("tsx/esm/api");
  const parentUrl = pathToFileURL(__filename).href;

  // Load lightweight Edge handlers via shared tsx cache (avoids parsing 1.5MB pdf-lib during <2s smoke check)
  const sqlEnvMod = await tsImport(
    path.join(WORKSPACE_ROOT, "tests/helpers/dpp-sql-env.ts"),
    parentUrl
  );
  const dppViewMod = await tsImport(
    path.join(WORKSPACE_ROOT, "apps/web/src/app/(dpp)/_lib/dpp-view.tsx"),
    parentUrl
  );
  const intentPingMod = await tsImport(
    path.join(
      WORKSPACE_ROOT,
      "apps/web/src/app/api/scorecard/intent-ping/handler.ts"
    ),
    parentUrl
  );
  const euAuditModelMod = await tsImport(
    path.join(
      WORKSPACE_ROOT,
      "apps/web/src/app/(marketing)/scorecard/eu-audit/[domain]/eu-audit-model.ts"
    ),
    parentUrl
  );

  const env = sqlEnvMod.installSqlBackedDppTestEnv({
    APP_URL: "https://siteready.agiscorecard.com",
    PROD_BASE_URL: "https://siteready.agiscorecard.com",
  });

  // Seed canonical valid GS1 GTIN-14 (06291041500213) demo passport into in-memory SQLite D1
  const nowIso = "2026-12-10T00:00:00.000Z";
  await env.DB_EU.prepare(
    `INSERT INTO dpp_tenants (
      tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
    ) VALUES (?, ?, 'SINGLE_499', NULL, 'RheinVolt Demo GmbH', 'https://rheinvolt-demo.de/impressum', 0, ?)`
  )
    .bind("ten_smoke_demo", "hash_smoke_demo_06291041500213", nowIso)
    .run();

  const samplePublicJson = JSON.stringify({
    brand_name: "RheinVolt Demo",
    model_name: "RV-2560 Balcony Specimen",
    battery_category: "INDUSTRIAL_OVER_2KWH",
    eu_operator_address: "Industriestr. 10, 50996 Koeln, Germany",
    public_fields: {},
  });

  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (
      model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status, updated_at
    ) VALUES (?, ?, '06291041500213', 'ITEM_DPP', ?, '{}', '{}', 1, 'PUBLISHED', ?)`
  )
    .bind("mdl_smoke_demo", "ten_smoke_demo", samplePublicJson, nowIso)
    .run();

  await env.DB_EU.prepare(
    `INSERT INTO dpp_units (
      unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status, updated_at
    ) VALUES ('unit_smoke_demo', 'mdl_smoke_demo', '06291041500213', 'SERIAL', 'DEMO01', 'ORIGINAL', ?)`
  )
    .bind(nowIso)
    .run();

  const gs1Re = /^\/01\/([^/]+)\/(21|10)\/([^/?#]+)$/;

  return {
    cleanup() {
      sqlEnvMod.clearDppTestEnv();
    },
    checkSyncIcp(domain) {
      return euAuditModelMod.checkEnterpriseScopeSync(domain);
    },
    async request(urlStr, init = {}) {
      const parsed = new URL(urlStr);
      const req = new Request(urlStr, init);

      const gs1Match = gs1Re.exec(parsed.pathname);
      if (gs1Match) {
        return dppViewMod.handleGs1PassportRequest(
          req,
          {
            gtin: gs1Match[1],
            identifierType: gs1Match[2] === "21" ? "SERIAL" : "BATCH",
            identifierValue: gs1Match[3],
          },
          env
        );
      }

      if (parsed.pathname === "/api/scorecard/intent-ping") {
        return intentPingMod.handleIntentPingPost(req, {
          env,
          fetchFn: async () => new Response('{"ok":true}', { status: 200 }),
        });
      }

      if (parsed.pathname.startsWith("/scorecard/eu-audit/")) {
        const domain = decodeURIComponent(
          parsed.pathname.slice("/scorecard/eu-audit/".length)
        );
        const icp = euAuditModelMod.checkEnterpriseScopeSync(domain);
        if (icp.outOfScope) {
          return new Response(
            `<!DOCTYPE html><html lang="de"><body><h1>Enterprise Out-of-Scope</h1><p>${icp.reason}</p></body></html>`,
            {
              status: 200,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
              },
            }
          );
        }
      }

      throw new Error(`Unmapped dry-run route path: ${parsed.pathname}`);
    },
  };
}

function createLiveDispatcher(baseUrl) {
  return {
    cleanup() {},
    checkSyncIcp: null,
    async request(urlStr, init = {}) {
      const hdrs = new Headers(init.headers || {});
      const existingUa = hdrs.get("user-agent") || "";
      if (!existingUa) {
        hdrs.set("User-Agent", "FleetAnalyticsProbe/1.0 SiteReadyAI-GtmSmoke/1.0");
      } else if (!existingUa.includes("FleetAnalyticsProbe/1.0")) {
        hdrs.set("User-Agent", `FleetAnalyticsProbe/1.0 ${existingUa}`);
      }
      return fetch(urlStr, {
        ...init,
        headers: hdrs,
        redirect: "manual",
        signal: AbortSignal.timeout(8_000),
      });
    },
    baseUrl,
  };
}

export async function runGtmProdSmokeTest({
  dryRun = false,
  baseUrl = "https://siteready.agiscorecard.com",
} = {}) {
  const startedAt = performance.now();
  const cleanBaseUrl = baseUrl.replace(/\/+$/, "");
  const dispatcher = dryRun
    ? await createDryRunDispatcher()
    : createLiveDispatcher(cleanBaseUrl);

  const checks = [];

  try {
    // 1. GS1 Digital Link JSON-LD & Zero Set-Cookie checks
    for (const gs1Path of [
      "/01/04012345678903/21/DEMO01",
      "/01/06291041500213/21/DEMO01",
    ]) {
      const t0 = performance.now();
      const res = await dispatcher.request(`${cleanBaseUrl}${gs1Path}`, {
        method: "GET",
        headers: {
          Accept: "application/ld+json",
        },
      });
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      const cookieFree = hasNoSetCookie(res.headers);

      assertCondition(
        cookieFree,
        `Expected zero Set-Cookie headers on ${gs1Path}, but received Set-Cookie.`
      );
      assertCondition(
        contentType.includes("application/ld+json"),
        `Expected application/ld+json Content-Type on ${gs1Path}, got "${contentType}" (HTTP ${res.status}).`
      );

      if (dryRun && gs1Path.includes("06291041500213")) {
        assertCondition(
          res.status === 200,
          `Expected HTTP 200 for seeded valid GS1 ${gs1Path} in dry-run, got ${res.status}.`
        );
      }

      checks.push({
        check: `gs1_jsonld_cookie_free:${gs1Path}`,
        passed: true,
        status: res.status,
        contentType,
        zeroSetCookie: cookieFree,
        elapsedMs,
      });
    }

    // 2. <500ms Negative ICP Rejection checks (`de.ecoflow.com`, `ankersolix.com`, `sigenergy.com`)
    for (const blockedDomain of NEGATIVE_ICP_TARGETS) {
      if (dispatcher.checkSyncIcp) {
        const tSync0 = performance.now();
        const syncDecision = dispatcher.checkSyncIcp(blockedDomain);
        const syncMs = Number((performance.now() - tSync0).toFixed(3));
        assertCondition(
          syncDecision.outOfScope === true && syncMs < 500,
          `Expected checkEnterpriseScopeSync("${blockedDomain}") outOfScope=true in <500ms (got ${syncMs}ms).`
        );
      }

      const t0 = performance.now();
      const auditRes = await dispatcher.request(
        `${cleanBaseUrl}/scorecard/eu-audit/${encodeURIComponent(blockedDomain)}`,
        { method: "GET" }
      );
      const auditElapsedMs = Number((performance.now() - t0).toFixed(2));
      const auditHtml = await auditRes.text();

      assertCondition(
        auditHtml.includes("Enterprise Out-of-Scope"),
        `Expected "Enterprise Out-of-Scope" notice on /scorecard/eu-audit/${blockedDomain}.`
      );
      assertCondition(
        auditElapsedMs < 500,
        `Expected <500ms Negative ICP rejection for ${blockedDomain}, took ${auditElapsedMs}ms.`
      );

      if (!dryRun) {
        const tSample0 = performance.now();
        const sampleRes = await dispatcher.request(
          `${cleanBaseUrl}/api/scorecard/sample-cmyk?domain=${encodeURIComponent(blockedDomain)}&format=eps`,
          { method: "GET" }
        );
        const sampleElapsedMs = Number((performance.now() - tSample0).toFixed(2));
        assertCondition(
          sampleRes.status === 403 && sampleElapsedMs < 500,
          `Expected <500ms HTTP 403 Negative ICP rejection on sample-cmyk for ${blockedDomain} (status=${sampleRes.status}, ${sampleElapsedMs}ms).`
        );
      }

      const tPing0 = performance.now();
      const pingRes = await dispatcher.request(
        `${cleanBaseUrl}/api/scorecard/intent-ping`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: blockedDomain,
            event_type: "HUMAN_DWELL_20S",
            webdriver: false,
            viewport_width: 1440,
            pointer_moves: 6,
            scroll_pct: 30,
          }),
        }
      );
      const pingElapsedMs = Number((performance.now() - tPing0).toFixed(2));

      assertCondition(
        pingRes.status === 403,
        `Expected HTTP 403 Negative ICP rejection on intent-ping for ${blockedDomain}, got ${pingRes.status}.`
      );
      assertCondition(
        pingElapsedMs < 500,
        `Expected <500ms intent-ping Negative ICP rejection for ${blockedDomain}, took ${pingElapsedMs}ms.`
      );
      assertCondition(
        hasNoSetCookie(pingRes.headers),
        `Expected zero Set-Cookie on Negative ICP rejection for ${blockedDomain}.`
      );

      checks.push({
        check: `negative_icp_under_500ms:${blockedDomain}`,
        passed: true,
        auditElapsedMs,
        intentPingStatus: pingRes.status,
        intentPingElapsedMs: pingElapsedMs,
      });
    }

    // 3. Anti-Sandbox & Bot-Ping Drop Verification (`SafeLinks`, `HeadlessChrome`, `webdriver: true`)
    for (const botCase of BOT_PING_CASES) {
      const t0 = performance.now();
      const res = await dispatcher.request(
        `${cleanBaseUrl}/api/scorecard/intent-ping`,
        {
          method: "POST",
          headers: botCase.headers,
          body: JSON.stringify(botCase.body),
        }
      );
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      const payload = await res.json();

      assertCondition(
        res.status === 202,
        `Expected HTTP 202 bot-drop for "${botCase.name}", got HTTP ${res.status}.`
      );
      assertCondition(
        payload.accepted === false &&
          typeof payload.droppedReason === "string" &&
          payload.droppedReason.length > 0,
        `Expected { accepted: false, droppedReason } for "${botCase.name}", got ${JSON.stringify(payload)}.`
      );
      assertCondition(
        hasNoSetCookie(res.headers),
        `Expected zero Set-Cookie on intent-ping bot drop for "${botCase.name}".`
      );

      checks.push({
        check: `bot_ping_dropped:${botCase.name}`,
        passed: true,
        status: res.status,
        droppedReason: payload.droppedReason,
        elapsedMs,
      });
    }

    const totalElapsedMs = Number((performance.now() - startedAt).toFixed(2));
    return {
      ok: true,
      mode: dryRun ? "dry-run" : "live",
      baseUrl: cleanBaseUrl,
      totalElapsedMs,
      checksCount: checks.length,
      checks,
    };
  } finally {
    dispatcher.cleanup();
  }
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      "dry-run": { type: "boolean", default: false },
      url: {
        type: "string",
        default:
          process.env.PROD_BASE_URL ||
          process.env.APP_URL ||
          "https://siteready.agiscorecard.com",
      },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: false,
  });

  if (values.help) {
    process.stdout.write(
      [
        "Usage: node tools/gtm/smoke-test-prod.mjs [--dry-run] [--url https://siteready.agiscorecard.com]",
        "",
        "Options:",
        "  --dry-run          Execute deterministic offline in-process checks (<2s, exit 0)",
        "  --url <origin>     Execute live HTTP smoke checks against deployed Worker origin",
        "",
      ].join("\n")
    );
    return;
  }

  const report = await runGtmProdSmokeTest({
    dryRun: Boolean(values["dry-run"]),
    baseUrl:
      typeof values.url === "string" && values.url.trim()
        ? values.url.trim()
        : process.env.PROD_BASE_URL ||
          process.env.APP_URL ||
          "https://siteready.agiscorecard.com",
  });

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    process.stderr.write(
      `[smoke-test-prod] FAILED: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  });
}
