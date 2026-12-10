import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SqliteD1Adapter } from "./helpers/dpp-sql-env";

interface MxValidationResult {
  valid: boolean;
  mxValid: 0 | 1;
  domain: string;
  records: Array<{ exchange: string; priority: number }>;
  cached: boolean;
  timedOut: boolean;
  elapsedMs: number;
  error: string | null;
}

interface EmailDecoderModule {
  DEFAULT_MX_TIMEOUT_MS: number;
  clearMxValidationCache: () => void;
  encodeCfEmailHex: (email: string, keyByte?: number) => string;
  decodeCfEmailHex: (hexString: string) => string;
  extractAndDecodeEmailsFromHtml: (html: string) => string[];
  validateEmailDomainMx: (
    domainOrEmail: string,
    options?: {
      timeoutMs?: number;
      cache?: Map<string, unknown>;
      bypassCache?: boolean;
      resolveMxFn?: (domain: string) => Promise<Array<{ exchange: string; priority?: number }>>;
      offlineMockMx?: unknown;
    }
  ) => Promise<MxValidationResult>;
}

interface GtmLeadRecord {
  domain: string;
  brand_name: string;
  legal_entity: string | null;
  entity_region: "CN_HK" | "DE_EU" | "OTHER";
  sub_vertical: "EBIKE" | "BALCONY_STORAGE" | "PORTABLE_POWER";
  contact_email: string | null;
  email_role: string | null;
  linkedin_url: string | null;
  flagship_sku: string | null;
  wcag_critical_count: number;
  mx_valid: 0 | 1;
  audit_snapshot_json: string | null;
  audit_live_verified: 0 | 1;
  outreach_channel: "EMAIL_AND_LINKEDIN" | "LINKEDIN_ONLY" | "BLOCKED";
  outreach_status: string;
}

interface HarvestSingleOutcome {
  skipped: boolean;
  domain?: string;
  reason?: string;
  matchedRule?: string | null;
  detail?: string;
  elapsedMs?: number;
  lead?: GtmLeadRecord;
  diagnostics?: {
    inspectedPaths: string[];
    cnHkSignals: string[];
    deEuSignals: string[];
    euRepDetected: boolean;
    discardedEuRepEmails: string[];
    discardedRoleEmails: string[];
    elapsedMs: number;
  };
}

interface HarvestBatchReport {
  mode: string;
  sample: boolean;
  dryRun: boolean;
  summary: {
    totalCandidates: number;
    harvestedCount: number;
    skippedCount: number;
    cnHkCount: number;
    deEuCount: number;
    otherCount: number;
  };
  leads: GtmLeadRecord[];
  skipped: HarvestSingleOutcome[];
  sync: {
    attempted: boolean;
    synced: boolean;
    skippedReason: string | null;
    status: number | null;
  };
}

interface HarvesterModule {
  EU_REP_DENYLIST: {
    blocked_eu_rep_domains: string[];
    blocked_local_prefixes: string[];
    prioritized_buyer_roles: string[];
  };
  isBlockedEuRepDomain: (domainOrEmail: string) => boolean;
  isBlockedNonBuyerEmail: (email: string) => boolean;
  classifyBuyerEmailRole: (email: string) => { role: string; rank: number };
  harvestSingleSmbDomain: (
    candidateDomain: string,
    options?: {
      fetchFn?: typeof fetch;
      fetchTimeoutMs?: number;
      preflightTimeoutMs?: number;
      skippedLogPath?: string | false | null;
      dryRun?: boolean;
      runAudit?: boolean;
      resolveMxFn?: (domain: string) => Promise<Array<{ exchange: string; priority?: number }>>;
      offlineMockMx?: unknown;
      mxCache?: Map<string, unknown>;
      mxTimeoutMs?: number;
    }
  ) => Promise<HarvestSingleOutcome>;
  harvestSmbContacts: (options?: Record<string, unknown>) => Promise<HarvestBatchReport>;
}

async function loadDecoderModule(): Promise<EmailDecoderModule> {
  const href = pathToFileURL(
    path.resolve(__dirname, "../tools/gtm/email-decoder.mjs")
  ).href;
  return (await import(href)) as EmailDecoderModule;
}

async function loadHarvesterModule(): Promise<HarvesterModule> {
  const href = pathToFileURL(
    path.resolve(__dirname, "../tools/gtm/harvest-smb-contacts.mjs")
  ).href;
  return (await import(href)) as HarvesterModule;
}

describe("Track G2 — EU-Rep-Filtered SMB Harvester, Cloudflare XOR Email Decoder & Statutory UWG § 7 Classifier", () => {
  let tmpDir: string;
  let skippedLogPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteready-gtm-harvester-"));
    skippedLogPath = path.join(tmpDir, "skipped-enterprise.log");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("enforces all 15 EU Authorized Representative ('欧代') domains (+ subdomains), 11 non-buyer prefixes, and buyer role priority", async () => {
    const {
      EU_REP_DENYLIST,
      isBlockedEuRepDomain,
      isBlockedNonBuyerEmail,
      classifyBuyerEmailRole,
    } = await loadHarvesterModule();

    const expectedEuRepDomains = [
      "apex-ce.com",
      "apexcespecialists.com",
      "prolinx.eu",
      "prolinx-global.com",
      "euhob.com",
      "sun-gmbh.de",
      "sungmbh.com",
      "vishtec.com",
      "ecrep.eu",
      "ce-marking.eu",
      "kingsmead-service.com",
      "bellacocool.de",
      "cstar-eu.com",
      "vatglobal.com",
      "avaskgroup.com",
    ];
    expect(EU_REP_DENYLIST.blocked_eu_rep_domains).toEqual(expectedEuRepDomains);

    for (const domain of expectedEuRepDomains) {
      expect(isBlockedEuRepDomain(`info@${domain}`)).toBe(true);
      expect(isBlockedEuRepDomain(`ec-rep@eu.${domain}`)).toBe(true);
    }
    expect(isBlockedEuRepDomain("b2b@rheinvolt-ebike.de")).toBe(false);

    const expectedBlockedPrefixes = [
      "datenschutz@",
      "privacy@",
      "gdpr@",
      "dpo@",
      "legal@",
      "abuse@",
      "noreply@",
      "no-reply@",
      "jobs@",
      "careers@",
      "returns@",
    ];
    expect(EU_REP_DENYLIST.blocked_local_prefixes).toEqual(expectedBlockedPrefixes);

    for (const prefix of expectedBlockedPrefixes) {
      expect(isBlockedNonBuyerEmail(`${prefix}brand.de`)).toBe(true);
    }
    expect(isBlockedNonBuyerEmail("b2b@brand.de")).toBe(false);
    expect(isBlockedNonBuyerEmail("compliance@brand.de")).toBe(false);

    expect(classifyBuyerEmailRole("b2b@brand.de").rank).toBeLessThan(
      classifyBuyerEmailRole("dealer@brand.de").rank
    );
    expect(classifyBuyerEmailRole("dealer@brand.de").rank).toBeLessThan(
      classifyBuyerEmailRole("compliance@brand.de").rank
    );
    expect(classifyBuyerEmailRole("compliance@brand.de").rank).toBeLessThan(
      classifyBuyerEmailRole("info@brand.de").rank
    );
    expect(classifyBuyerEmailRole("info@brand.de").rank).toBeLessThan(
      classifyBuyerEmailRole("support@brand.de").rank
    );
  });

  it("rejects ecoflow.com, de.ecoflow.com, anker.com, ankersolix.com, sigenergy.com, and NASDAQ: IR storefronts in <500ms", async () => {
    const { harvestSingleSmbDomain } = await loadHarvesterModule();

    const networkSpy = vi.fn(async () => {
      throw new Error("Network fetch must NEVER be called for denylisted enterprise domains");
    });

    const enterpriseTargets = [
      "ecoflow.com",
      "de.ecoflow.com",
      "anker.com",
      "ankersolix.com",
      "sigenergy.com",
      "jackery.com",
      "bluettipower.eu",
      "zendure.com",
      "byd.com",
      "huawei.com",
      "sungrowpower.com",
      "growatt.com",
      "goodwe.com",
      "deyeinverter.com",
      "catl.com",
      "sonnen.de",
      "senec.com",
      "tesla.com",
      "bosch-ebike.com",
      "shimano.com",
      "giant-bicycles.com",
      "specialized.com",
    ];

    const syncStart = performance.now();
    for (const domain of enterpriseTargets) {
      const outcome = await harvestSingleSmbDomain(domain, {
        fetchFn: networkSpy as unknown as typeof fetch,
        skippedLogPath,
        dryRun: true,
      });
      expect(outcome.skipped).toBe(true);
      expect(outcome.reason).toBe("enterprise_denylist");
    }
    const syncElapsed = performance.now() - syncStart;
    expect(syncElapsed).toBeLessThan(500);
    expect(networkSpy).not.toHaveBeenCalled();

    // Public-company IR (`NASDAQ:`) storefront rejected during lightweight pre-flight in <500ms
    const irStart = performance.now();
    const irOutcome = await harvestSingleSmbDomain("listed-energy-corp.de", {
      skippedLogPath,
      dryRun: true,
      fetchFn: (async () =>
        new Response(
          `<!doctype html><html lang="de"><body><h1>Listed Energy Corp</h1><footer>Investor Relations | NASDAQ: LNRG</footer></body></html>`,
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
        )) as typeof fetch,
    });
    const irElapsed = performance.now() - irStart;
    expect(irElapsed).toBeLessThan(500);
    expect(irOutcome.skipped).toBe(true);
    expect(irOutcome.reason).toBe("public_company_ir_ticker");
  });

  it("decodes Cloudflare data-cfemail XOR hex, HTML entities (&#64;), [at]/[dot] obfuscations, and enforces 4s cached MX validation + timeout", async () => {
    const {
      clearMxValidationCache,
      encodeCfEmailHex,
      decodeCfEmailHex,
      extractAndDecodeEmailsFromHtml,
      validateEmailDomainMx,
    } = await loadDecoderModule();

    clearMxValidationCache();

    // 1. Deterministic Cloudflare XOR round-trip
    const cfHex = encodeCfEmailHex("b2b@rheinvolt-ebike.de", 0x54);
    expect(cfHex.slice(0, 2)).toBe("54");
    expect(decodeCfEmailHex(cfHex)).toBe("b2b@rheinvolt-ebike.de");
    expect(decodeCfEmailHex(`/cdn-cgi/l/email-protection#${cfHex}`)).toBe(
      "b2b@rheinvolt-ebike.de"
    );
    expect(decodeCfEmailHex("invalid-hex")).toBe("");

    // 2. HTML entity (`&#64;`, `&#x40;`, `&commat;`), `[at]`/`(at)` + `[dot]`/`(dot)`, and retina asset filter
    const cdnHex = encodeCfEmailHex("Compliance@Brand-Solar.de", 0x2b);
    const sampleHtml = `
      <!doctype html>
      <html>
        <body>
          <img src="/assets/hero-banner@2x.png" alt="Hero" />
          <a class="__cf_email__" data-cfemail="${cfHex}">[email&#160;protected]</a>
          <a href="/cdn-cgi/l/email-protection#${cdnHex}">Compliance</a>
          <p>Dealer Desk: dealer&#64;brand-solar&#46;de</p>
          <p>Hex Entity: ce&#x40;brand-solar.de</p>
          <p>Named Entity: founder&commat;brand-solar.de</p>
          <p>Obfuscated 1: partner [at] brand-solar [dot] de</p>
          <p>Obfuscated 2: wholesale(at)brand-solar(dot)de</p>
          <p>Duplicate Check: <a href="mailto:B2B@RheinVolt-Ebike.de?subject=DPP">Mail</a></p>
        </body>
      </html>
    `;

    const extracted = extractAndDecodeEmailsFromHtml(sampleHtml);
    expect(extracted).toEqual([
      "b2b@rheinvolt-ebike.de",
      "compliance@brand-solar.de",
      "dealer@brand-solar.de",
      "ce@brand-solar.de",
      "founder@brand-solar.de",
      "partner@brand-solar.de",
      "wholesale@brand-solar.de",
    ]);

    // 3. Cached MX validation (resolver called once across duplicate domain queries)
    const mxCache = new Map<string, unknown>();
    const resolveMxSpy = vi.fn(async (domain: string) => [
      { exchange: `mx10.${domain}`, priority: 10 },
    ]);

    const firstMx = await validateEmailDomainMx("b2b@brand-solar.de", {
      cache: mxCache,
      resolveMxFn: resolveMxSpy,
    });
    expect(firstMx.valid).toBe(true);
    expect(firstMx.mxValid).toBe(1);
    expect(firstMx.cached).toBe(false);

    const secondMx = await validateEmailDomainMx("dealer@brand-solar.de", {
      cache: mxCache,
      resolveMxFn: resolveMxSpy,
    });
    expect(secondMx.valid).toBe(true);
    expect(secondMx.cached).toBe(true);
    expect(resolveMxSpy).toHaveBeenCalledTimes(1);

    // 4. Hard timeout enforcement when DNS hangs
    const hungMx = await validateEmailDomainMx("b2b@stalled-dns-brand.de", {
      cache: new Map(),
      timeoutMs: 80,
      resolveMxFn: () =>
        new Promise((resolve) => {
          setTimeout(() => resolve([{ exchange: "late.mx.local", priority: 10 }]), 500);
        }),
    });
    expect(hungMx.valid).toBe(false);
    expect(hungMx.mxValid).toBe(0);
    expect(hungMx.timedOut).toBe(true);
  });

  it("executes EU-Rep bypass: retains CN_HK signal from /impressum while discarding apex-ce.com & datenschutz@ in favor of b2b@brand.de on /pages/b2b", async () => {
    const { encodeCfEmailHex } = await loadDecoderModule();
    const { harvestSingleSmbDomain } = await loadHarvesterModule();

    const cfB2bHex = encodeCfEmailHex("b2b@brand.de", 0x39);

    const pages: Record<string, string> = {
      "/": `<!doctype html>
        <html lang="de">
          <head>
            <title>Brand E-Bike Deutschland — 48V 720Wh City Pedelec</title>
            <link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0111/2222/t/1/assets/theme.css" />
          </head>
          <body>
            <h1>48V 720Wh Urban E-Bike Pedelec</h1>
          </body>
        </html>`,
      "/impressum": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Impressum</h1>
            <p>Manufacturer: Shenzhen Brand Mobility Technology Co., Ltd., Bao'an District, Shenzhen, China (+86 755 2910 8899)</p>
            <p>EU Authorized Representative: Apex CE Specialists GmbH, Grafenberger Allee 277, 40237 Düsseldorf</p>
            <p>EC REP Email: <a href="mailto:info@apex-ce.com">info@apex-ce.com</a></p>
            <p>Datenschutzbeauftragter: <a href="mailto:datenschutz@brand.de">datenschutz@brand.de</a></p>
          </body>
        </html>`,
      "/pages/b2b": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Händler &amp; B2B</h1>
            <p>B2B Kontakt: <a class="__cf_email__" data-cfemail="${cfB2bHex}">[email&#160;protected]</a></p>
            <p>Support: support@brand.de</p>
            <a href="https://www.linkedin.com/company/brand-ebike-eu">LinkedIn</a>
          </body>
        </html>`,
    };

    const outcome = await harvestSingleSmbDomain("brand.de", {
      dryRun: true,
      skippedLogPath,
      offlineMockMx: { "brand.de": true },
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        const html = pages[url.pathname];
        if (!html) return new Response("Not Found", { status: 404 });
        return new Response(html, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }) as typeof fetch,
    });

    expect(outcome.skipped).toBe(false);
    expect(outcome.lead).toBeDefined();
    expect(outcome.lead?.entity_region).toBe("CN_HK");
    expect(outcome.lead?.outreach_channel).toBe("EMAIL_AND_LINKEDIN");
    expect(outcome.lead?.contact_email).toBe("b2b@brand.de");
    expect(outcome.lead?.email_role).toBe("b2b");
    expect(outcome.lead?.mx_valid).toBe(1);
    expect(outcome.lead?.sub_vertical).toBe("EBIKE");
    expect(outcome.lead?.linkedin_url).toBe("https://www.linkedin.com/company/brand-ebike-eu");
    expect(outcome.lead?.legal_entity).toContain("Shenzhen Brand Mobility Technology Co., Ltd.");
    expect(outcome.diagnostics?.euRepDetected).toBe(true);
    expect(outcome.diagnostics?.discardedEuRepEmails).toContain("info@apex-ce.com");
    expect(outcome.diagnostics?.discardedRoleEmails).toContain("datenschutz@brand.de");
  });

  it("classifies domestic German GmbH (München, HRB, zero +86/CN/EU-Rep signals) strictly as DE_EU and LINKEDIN_ONLY per UWG § 7", async () => {
    const { harvestSingleSmbDomain } = await loadHarvesterModule();

    const pages: Record<string, string> = {
      "/": `<!doctype html>
        <html lang="de">
          <head>
            <title>AlpenSpeicher München — 5.12 kWh LiFePO4 Heimspeicher &amp; Balkonkraftwerk</title>
            <link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css" />
          </head>
          <body>
            <h1>5.12 kWh LiFePO4 Balkonkraftwerk-Speicher</h1>
          </body>
        </html>`,
      "/impressum": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Impressum</h1>
            <p>AlpenSpeicher Energiesysteme GmbH</p>
            <p>Maximilianstraße 35, 80539 München, Deutschland</p>
            <p>Handelsregister: Amtsgericht München, HRB 271645</p>
            <p>USt-IdNr.: DE318294015</p>
            <p>Telefon: +49 89 4120 9800</p>
            <p>E-Mail: b2b@alpenspeicher-muenchen.de</p>
          </body>
        </html>`,
      "/contact": `<!doctype html>
        <html lang="de">
          <body>
            <a href="https://www.linkedin.com/company/alpenspeicher-gmbh">Unternehmensprofil</a>
          </body>
        </html>`,
    };

    const outcome = await harvestSingleSmbDomain("alpenspeicher-muenchen.de", {
      dryRun: true,
      skippedLogPath,
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        const html = pages[url.pathname];
        if (!html) return new Response("Not Found", { status: 404 });
        return new Response(html, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }) as typeof fetch,
    });

    expect(outcome.skipped).toBe(false);
    expect(outcome.lead?.entity_region).toBe("DE_EU");
    expect(outcome.lead?.outreach_channel).toBe("LINKEDIN_ONLY");
    // Strict UWG § 7 cold-email suppression for domestic German GmbH entities
    expect(outcome.lead?.contact_email).toBeNull();
    expect(outcome.lead?.email_role).toBeNull();
    expect(outcome.lead?.mx_valid).toBe(0);
    expect(outcome.lead?.sub_vertical).toBe("BALCONY_STORAGE");
    expect(outcome.lead?.legal_entity).toBe("AlpenSpeicher Energiesysteme GmbH");
    expect(outcome.lead?.linkedin_url).toBe(
      "https://www.linkedin.com/company/alpenspeicher-gmbh"
    );
  });

  it("executes `--sample --dry-run` CLI with exit 0 and produces valid SQLite `0002_gtm_telemetry.sql` gtm_leads records", () => {
    const repoRoot = path.resolve(__dirname, "..");
    const outPath = path.join(tmpDir, "sample-leads.json");

    const stdout = execFileSync(
      process.execPath,
      ["tools/gtm/harvest-smb-contacts.mjs", "--sample", "--dry-run", "--out", outPath],
      {
        cwd: repoRoot,
        encoding: "utf8",
      }
    );

    const parsed = JSON.parse(stdout) as HarvestBatchReport;
    expect(fs.existsSync(outPath)).toBe(true);
    expect(parsed.sample).toBe(true);
    expect(parsed.dryRun).toBe(true);
    expect(parsed.sync.attempted).toBe(false);
    expect(parsed.summary.harvestedCount).toBe(2);
    expect(parsed.summary.skippedCount).toBe(1);
    expect(parsed.skipped[0]?.domain).toBe("de.ecoflow.com");
    expect(parsed.skipped[0]?.reason).toBe("enterprise_denylist");

    const cnLead = parsed.leads.find((l) => l.entity_region === "CN_HK");
    const deLead = parsed.leads.find((l) => l.entity_region === "DE_EU");

    expect(cnLead).toBeDefined();
    expect(cnLead?.domain).toBe("rheinvolt-ebike.de");
    expect(cnLead?.contact_email).toBe("b2b@rheinvolt-ebike.de");
    expect(cnLead?.outreach_channel).toBe("EMAIL_AND_LINKEDIN");
    expect(cnLead?.mx_valid).toBe(1);
    expect(cnLead?.wcag_critical_count).toBeGreaterThan(0);

    expect(deLead).toBeDefined();
    expect(deLead?.domain).toBe("isar-solarspeicher.de");
    expect(deLead?.outreach_channel).toBe("LINKEDIN_ONLY");
    expect(deLead?.contact_email).toBeNull();

    // Verify real SQLite D1 (`0002_gtm_telemetry.sql`) schema & CHECK constraint compatibility
    const db = new SqliteD1Adapter();
    for (const lead of parsed.leads) {
      db.sqlite
        .prepare(
          `INSERT INTO gtm_leads (
            domain, brand_name, legal_entity, entity_region, sub_vertical,
            contact_email, email_role, linkedin_url, flagship_sku,
            wcag_critical_count, mx_valid, audit_snapshot_json,
            audit_live_verified, outreach_channel, outreach_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          lead.domain,
          lead.brand_name,
          lead.legal_entity,
          lead.entity_region,
          lead.sub_vertical,
          lead.contact_email,
          lead.email_role,
          lead.linkedin_url,
          lead.flagship_sku,
          lead.wcag_critical_count,
          lead.mx_valid,
          lead.audit_snapshot_json,
          lead.audit_live_verified,
          lead.outreach_channel,
          lead.outreach_status
        );
    }

    const rowCount = db.sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM gtm_leads")
      .get() as { cnt: number };
    expect(rowCount.cnt).toBe(2);
  });
});
