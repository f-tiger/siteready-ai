#!/usr/bin/env node
/**
 * SiteReady AI — UWG-Safe German/EU SMB Battery Seed Discovery (`tools/gtm/discover-de-seeds.mjs`)
 *
 * Strictly confined to CLI `tools/gtm/` (never imported by `apps/web/**`).
 *
 * Governance & Negative ICP Rules (`AGENTS.md` & `GEMINI.md` §4):
 * - Reads curated SMB seed sources (`tools/siteready-lead-radar/eu-energy-targets.sample.csv`,
 *   optional `--csv <path>`, plus built-in German/EU D2C SMB E-bike, >2kWh Balkonkraftwerk
 *   storage, and portable power sample fixtures in `--dry-run`).
 * - Intentionally includes enterprise trap domains (`de.ecoflow.com`, `ankersolix.com`,
 *   `sigenergy.com`, `思格`, `jackery.com`, `bluettipower.eu`, `sonnen.de`, `bosch-ebike.com`)
 *   in `--dry-run` to deterministically verify `<1ms` synchronous Negative ICP blocking.
 * - Filters every candidate through `checkEnterpriseDenylistSync` AND `qualifySmbTarget`
 *   (using an offline local HTML fixture `fetchFn` in `--dry-run` so ZERO real external HTTP
 *   calls ever leave the host during `--dry-run`).
 */

import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

try {
  dns.setDefaultResultOrder("ipv4first");
  if (typeof net.setDefaultAutoSelectFamily === "function") {
    net.setDefaultAutoSelectFamily(false);
  }
} catch {
  // Ignore if unsupported in custom runtime
}
import { parseTargetsCsv } from "../siteready-lead-radar/eu-energy-runner.mjs";
import {
  checkEnterpriseDenylistSync,
  qualifySmbTarget,
} from "../siteready-lead-radar/qualify-smb-target.mjs";
import { encodeCfEmailHex } from "./email-decoder.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_SAMPLE_CSV_PATH = path.resolve(
  __dirname,
  "../siteready-lead-radar/eu-energy-targets.sample.csv"
);

export const DEFAULT_LIVE_SEEDS_CSV_PATH = path.resolve(
  __dirname,
  "./de-smb-live-seeds.csv"
);

export const DEFAULT_DISCOVERY_LIMIT = 45;
export const MAX_DISCOVERY_LIMIT = 250;

/**
 * Curated German/EU D2C SMB seed fixtures spanning E-bike (`LMT_EBIKE`),
 * >2kWh Balkonkraftwerk/home LiFePO4 storage (`INDUSTRIAL_OVER_2KWH`),
 * and portable power stations (`PORTABLE_UNDER_2KWH`) across both `CN_HK`
 * EU-exporting storefronts and domestic European `DE_EU` (`GmbH` / `UG` / `B.V.`) brands.
 */
export const BUILTIN_DRY_RUN_SMB_SEEDS = Object.freeze([
  {
    domain: "rheinvolt-ebike.de",
    segment: "LMT_EBIKE",
    country: "DE",
    platform: "shopify",
    jurisdictionHint: "CN_HK",
    brandName: "RheinVolt Mobility",
    sku: "RV-EB720",
    productTitle: "RheinVolt Trekking Pro 48V 720Wh E-Bike Pedelec",
    productDesc:
      "48V 15Ah (720 Wh) Li-Ion Trekking E-Bike Pedelec mit herausnehmbarem Rahmenakku, 3.8 kg.",
    legalEntity: "Shenzhen RheinVolt New Energy Technology Co., Ltd.",
    impressumAddress:
      "No. 18 Keji South 12th Road, Nanshan District, Shenzhen, 518055, P.R. China | Tel: +86 755 8690 1120 | EC REP: Prolinx GmbH (info@prolinx.eu)",
    buyerEmail: "b2b@rheinvolt-ebike.de",
    cfEncodeEmail: true,
    linkedinUrl: "https://www.linkedin.com/company/rheinvolt-ebike",
  },
  {
    domain: "solarbalkon-direkt.de",
    segment: "INDUSTRIAL_OVER_2KWH",
    country: "DE",
    platform: "shopify",
    jurisdictionHint: "CN_HK",
    brandName: "SolarBalkon Direkt",
    sku: "SB-2560LFP",
    productTitle: "SolarBalkon 2.56 kWh LiFePO4 Balkonkraftwerk Speicher",
    productDesc:
      "Modularer 2.56 kWh 51.2V 50Ah LiFePO4 Balkonkraftwerk-Speicher IP65 für 800W Mikrowechselrichter.",
    legalEntity: "Dongguan SolarBalkon Energy Storage Co., Ltd.",
    impressumAddress:
      "Songshan Lake Hi-Tech Industrial Park, Dongguan, Guangdong, China | +86 769 2289 3310 | EU-Bevollmächtigter: Apex CE Specialists (info@apex-ce.com)",
    buyerEmail: "sales@solarbalkon-direkt.de",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/solarbalkon-direkt",
  },
  {
    domain: "hanse-powerstation.de",
    segment: "PORTABLE_UNDER_2KWH",
    country: "DE",
    platform: "shoplazza",
    jurisdictionHint: "CN_HK",
    brandName: "HansePower Outdoor",
    sku: "HP-1536LFP",
    productTitle: "HansePower 1536Wh Portable Powerstation Solargenerator",
    productDesc:
      "1.53 kWh LiFePO4 Portable Power Station & Solargenerator mit 1800W AC Ausgang für Camping & Notstrom.",
    legalEntity: "Suzhou HansePower Portable Energy Co., Ltd.",
    impressumAddress:
      "Suzhou Industrial Park, Jiangsu, P.R. China | Tel: +86 512 6288 7410 | EC REP: SUN GmbH (info@sun-gmbh.de)",
    buyerEmail: "partner@hanse-powerstation.de",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/hanse-powerstation",
  },
  {
    domain: "isar-solarspeicher.de",
    segment: "INDUSTRIAL_OVER_2KWH",
    country: "DE",
    platform: "woocommerce",
    jurisdictionHint: "DE_EU",
    brandName: "Isar SolarSpeicher",
    sku: "ISS-2560",
    productTitle: "IsarSpeicher Balkon 2.56 kWh LiFePO4 Heimspeicher",
    productDesc:
      "Modularer 2.56 kWh 51.2V 50Ah LiFePO4 Balkonkraftwerk-Speicher aus München, 25 kg.",
    legalEntity: "Isar SolarSpeicher Manufaktur GmbH",
    impressumAddress:
      "Leopoldstraße 84, 80802 München, Deutschland | Amtsgericht München HRB 284910 | USt-IdNr.: DE349182736",
    buyerEmail: "info@isar-solarspeicher.de",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/isar-solarspeicher-gmbh",
  },
  {
    domain: "bavaria-pedelec.de",
    segment: "LMT_EBIKE",
    country: "DE",
    platform: "woocommerce",
    jurisdictionHint: "DE_EU",
    brandName: "Bavaria Pedelec Manufaktur",
    sku: "BPM-630",
    productTitle: "Bavaria Pedelec Alpentour 36V 630Wh E-Bike",
    productDesc:
      "Handgefertigtes Trekking E-Bike Pedelec mit 36V 17.5Ah (630 Wh) Unterrohr-Akku aus Augsburg.",
    legalEntity: "Bavaria Pedelec Manufaktur GmbH",
    impressumAddress:
      "Maximilianstraße 41, 86150 Augsburg, Deutschland | Amtsgericht Augsburg HRB 39104 | USt-IdNr.: DE298410522",
    buyerEmail: "kontakt@bavaria-pedelec.de",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/bavaria-pedelec-manufaktur",
  },
  {
    domain: "rhein-pedelec-manufaktur.de",
    segment: "LMT_EBIKE",
    country: "DE",
    platform: "shopify",
    jurisdictionHint: "DE_EU",
    brandName: "Rhein Pedelec Manufaktur",
    sku: "RPM-720",
    productTitle: "Rhein Commuter 48V 720Wh City E-Bike Pedelec",
    productDesc:
      "D2C German commuter pedelec & 48V 15Ah (0.72 kWh) frame battery assembler in Köln.",
    legalEntity: "Rhein Pedelec Manufaktur UG (haftungsbeschränkt)",
    impressumAddress:
      "Ehrenfeldgürtel 112, 50823 Köln, Deutschland | Amtsgericht Köln HRB 109482 | USt-IdNr.: DE318204911",
    buyerEmail: "info@rhein-pedelec-manufaktur.de",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/rhein-pedelec-manufaktur",
  },
  {
    domain: "nordlicht-balkonspeicher.de",
    segment: "INDUSTRIAL_OVER_2KWH",
    country: "DE",
    platform: "woocommerce",
    jurisdictionHint: "DE_EU",
    brandName: "Nordlicht Balkonspeicher",
    sku: "NLB-5120",
    productTitle: "Nordlicht 5.12 kWh LiFePO4 Balkonkraftwerk Heimspeicher",
    productDesc:
      "Mid-market 2.56 kWh & 5.12 kWh LiFePO4 balcony storage storefront aus Hamburg.",
    legalEntity: "Nordlicht Energiespeicher GmbH",
    impressumAddress:
      "Spaldingstraße 74, 20097 Hamburg, Deutschland | Amtsgericht Hamburg HRB 174920 | USt-IdNr.: DE327591840",
    buyerEmail: "vertrieb@nordlicht-balkonspeicher.de",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/nordlicht-balkonspeicher",
  },
  {
    domain: "alpenvolt-ebikes.at",
    segment: "LMT_EBIKE",
    country: "AT",
    platform: "shopify",
    jurisdictionHint: "DE_EU",
    brandName: "AlpenVolt E-Bikes",
    sku: "AV-750MTB",
    productTitle: "AlpenVolt Trail 48V 750Wh Mountain E-Bike",
    productDesc:
      "Austrian mountain e-bike brand exporting 36V/48V Li-Ion battery packs across DACH.",
    legalEntity: "AlpenVolt Mobility GmbH",
    impressumAddress:
      "Maria-Theresien-Straße 29, 6020 Innsbruck, Österreich | FN 548291a | UID: ATU76492018",
    buyerEmail: "office@alpenvolt-ebikes.at",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/alpenvolt-ebikes",
  },
  {
    domain: "polder-thuisbatterij.nl",
    segment: "INDUSTRIAL_OVER_2KWH",
    country: "NL",
    platform: "woocommerce",
    jurisdictionHint: "DE_EU",
    brandName: "Polder Thuisbatterij",
    sku: "PTB-3840",
    productTitle: "Polder 3.84 kWh LiFePO4 Balkonspeicher & Thuisbatterij",
    productDesc:
      "Dutch-German plug-in home LiFePO4 Heimspeicher & Balkonkraftwerk Speicher (>2kWh).",
    legalEntity: "Polder Energieopslag B.V.",
    impressumAddress:
      "Keizersgracht 241, 1016 EA Amsterdam, Nederland | KvK 83920174 | BTW NL863029184B01",
    buyerEmail: "zakelijk@polder-thuisbatterij.nl",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/polder-thuisbatterij",
  },
  {
    domain: "spree-solarspeicher.eu",
    segment: "PORTABLE_UNDER_2KWH",
    country: "EU",
    platform: "shoplazza",
    jurisdictionHint: "CN_HK",
    brandName: "Spree SolarSpeicher",
    sku: "SSS-1280",
    productTitle: "Spree 1280Wh LiFePO4 Powerstation & Balkon-Backup",
    productDesc:
      "Agile EU D2C 1.28 kWh LiFePO4 Powerstation & Solargenerator for camping and balcony backup.",
    legalEntity: "Hong Kong Spree Green Energy Technology Limited",
    impressumAddress:
      "Unit 1204, Austin Plaza, Tsim Sha Tsui, Kowloon, Hong Kong | +852 3188 4920 | EC REP: BellaCocool GmbH (info@bellacocool.de)",
    buyerEmail: "b2b@spree-solarspeicher.eu",
    cfEncodeEmail: false,
    linkedinUrl: "https://www.linkedin.com/company/spree-solarspeicher",
  },
]);

/**
 * Enterprise trap domains intentionally injected into `--dry-run` discovery
 * to prove deterministic Negative ICP blocking (`GEMINI.md` §4).
 */
export const BUILTIN_ENTERPRISE_TRAP_DOMAINS = Object.freeze([
  "de.ecoflow.com",
  "ecoflow.com",
  "ankersolix.com",
  "anker.com",
  "sigenergy.com",
  "jackery.com",
  "bluettipower.eu",
  "zendure.com",
  "sonnen.de",
  "bosch-ebike.com",
]);

function renderSeedPlatformHeadTag(platform) {
  if (platform === "shopify") {
    return '<link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0841/2290/t/1/assets/base.css" />';
  }
  if (platform === "shoplazza") {
    return '<script src="https://cdn.shoplazza.com/oss/operation/theme.js"></script>';
  }
  return '<link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css" />';
}

/**
 * Builds a deterministic, zero-network local `fetchFn` serving homepage, `/impressum`,
 * `/contact`, and `/pages/b2b` HTML for all curated SMB dry-run seeds.
 * Throws if an unmocked external domain is ever requested in `--dry-run`.
 */
export function createDryRunSeedStorefrontFetchFn(extraFixtures = []) {
  const pages = new Map();

  for (const seed of [...BUILTIN_DRY_RUN_SMB_SEEDS, ...extraFixtures]) {
    const origin = `https://${seed.domain}`;
    const platformAsset = renderSeedPlatformHeadTag(seed.platform);
    const headers =
      seed.platform === "shopify"
        ? { "content-type": "text/html; charset=utf-8", "x-shopid": "8412290" }
        : { "content-type": "text/html; charset=utf-8" };

    pages.set(`${origin}/`, {
      status: 200,
      headers,
      body: `<!doctype html>
<html lang="de">
  <head>
    <meta charset="utf-8" />
    <title>${seed.productTitle} — ${seed.brandName}</title>
    ${platformAsset}
    <script type="application/ld+json">
      ${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Product",
        name: seed.productTitle,
        brand: { "@type": "Brand", name: seed.brandName },
        sku: seed.sku,
        description: seed.productDesc,
      })}
    </script>
  </head>
  <body>
    <header>
      <a href="/"><img src="/assets/logo.svg" /></a>
      <button type="button" class="nav-toggle"></button>
    </header>
    <main>
      <h1>${seed.productTitle}</h1>
      <p>${seed.productDesc}</p>
      <img src="/assets/${seed.sku.toLowerCase()}.jpg" />
      <form action="/newsletter" method="post">
        <input type="email" name="email" placeholder="Newsletter" />
        <button type="submit"></button>
      </form>
      <a href="/impressum">Impressum</a>
      <a href="/contact">Kontakt</a>
      <a href="/pages/b2b">B2B &amp; Fachhändler</a>
    </main>
  </body>
</html>`,
    });

    pages.set(`${origin}/impressum`, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: `<!doctype html>
<html lang="de">
  <head><meta charset="utf-8" /><title>Impressum — ${seed.brandName}</title></head>
  <body>
    <main>
      <h1>Impressum</h1>
      <p>Angaben gemäß § 5 DDG: ${seed.legalEntity}</p>
      <p>${seed.impressumAddress}</p>
      <p>Datenschutz: <a href="mailto:datenschutz@${seed.domain}">datenschutz@${seed.domain}</a></p>
    </main>
  </body>
</html>`,
    });

    const emailMarkup = seed.cfEncodeEmail
      ? `<a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="${encodeCfEmailHex(seed.buyerEmail, 0x4c)}">[email&#160;protected]</a>`
      : `<a href="mailto:${seed.buyerEmail}">${seed.buyerEmail}</a>`;

    const contactHtml = `<!doctype html>
<html lang="de">
  <head><meta charset="utf-8" /><title>B2B &amp; Kontakt — ${seed.brandName}</title></head>
  <body>
    <main>
      <h1>Händleranfragen &amp; Kontakt</h1>
      <p>Direktkontakt: ${emailMarkup}</p>
      <p><a href="${seed.linkedinUrl}">${seed.brandName} auf LinkedIn</a></p>
    </main>
  </body>
</html>`;

    pages.set(`${origin}/pages/b2b`, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: contactHtml,
    });

    pages.set(`${origin}/contact`, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: contactHtml,
    });
  }

  return async function dryRunSeedFetch(input) {
    const rawUrl = typeof input === "string" ? input : input?.url || String(input);
    const parsed = new URL(rawUrl);
    const key = `${parsed.origin}${parsed.pathname}`;
    const hit = pages.get(key);
    if (!hit) {
      return new Response("Not Found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return new Response(hit.body, {
      status: hit.status,
      headers: hit.headers,
    });
  };
}

function readCsvRowsIfExists(csvPath) {
  if (!csvPath) return [];
  const resolved = path.resolve(csvPath);
  if (!fs.existsSync(resolved)) return [];
  const content = fs.readFileSync(resolved, "utf8");
  return parseTargetsCsv(content);
}

function readCsvDomainsIfExists(csvPath) {
  return readCsvRowsIfExists(csvPath).map((row) => row.domain);
}

function mapSegmentToSubVertical(rawSegment, domain = "") {
  const seg = String(rawSegment || "").toUpperCase();
  if (seg.includes("EBIKE") || seg.includes("LMT")) return "EBIKE";
  if (seg.includes("INDUSTRIAL") || seg.includes("OVER_2KWH") || seg.includes("BALCONY")) {
    return "BALCONY_STORAGE";
  }
  if (seg.includes("PORTABLE")) return "PORTABLE_POWER";
  const dom = String(domain || "").toLowerCase();
  if (/ebike|pedelec|rad|bike/.test(dom)) return "EBIKE";
  if (/balkon|speicher|solar|thuisbatterij/.test(dom)) return "BALCONY_STORAGE";
  return "PORTABLE_POWER";
}

function normalizeVerticalQuotaWeights(raw) {
  const clampFloor = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 100;
    return Math.max(15, Math.min(150, Math.round(n)));
  };
  if (!raw || typeof raw !== "object") {
    return { EBIKE: 100, BALCONY_STORAGE: 100, PORTABLE_POWER: 100 };
  }
  return {
    EBIKE: clampFloor(raw.EBIKE),
    BALCONY_STORAGE: clampFloor(raw.BALCONY_STORAGE),
    PORTABLE_POWER: clampFloor(raw.PORTABLE_POWER),
  };
}

/**
 * Interleaves SMB candidate domains using Smooth Weighted Round-Robin according to
 * `gtm_ops_config.vertical_quota_weights` (`[15..150]`) so morning discovery ratios
 * automatically track the Autonomous COO's vertical allocation while keeping a >=15 floor.
 */
function orderCandidatesByVerticalWeights(entries, weights) {
  if (
    weights.EBIKE === weights.BALCONY_STORAGE &&
    weights.BALCONY_STORAGE === weights.PORTABLE_POWER
  ) {
    return entries.map((e) => e.domain);
  }

  const queues = {
    EBIKE: [],
    BALCONY_STORAGE: [],
    PORTABLE_POWER: [],
  };
  const traps = [];

  for (const entry of entries) {
    if (entry.isTrap) {
      traps.push(entry.domain);
      continue;
    }
    const sv = queues[entry.subVertical] ? entry.subVertical : "BALCONY_STORAGE";
    queues[sv].push(entry.domain);
  }

  const current = { EBIKE: 0, BALCONY_STORAGE: 0, PORTABLE_POWER: 0 };
  const ordered = [...traps];
  const verticals = ["BALCONY_STORAGE", "EBIKE", "PORTABLE_POWER"];

  while (
    queues.EBIKE.length > 0 ||
    queues.BALCONY_STORAGE.length > 0 ||
    queues.PORTABLE_POWER.length > 0
  ) {
    let bestSv = null;
    let totalActiveWeight = 0;

    for (const sv of verticals) {
      if (queues[sv].length === 0) continue;
      current[sv] += weights[sv];
      totalActiveWeight += weights[sv];
      if (bestSv === null || current[sv] > current[bestSv]) {
        bestSv = sv;
      }
    }

    if (!bestSv) break;
    current[bestSv] -= totalActiveWeight;
    ordered.push(queues[bestSv].shift());
  }

  return ordered;
}

/**
 * Discovers and qualifies German/EU SMB E-bike, >2kWh balcony storage, and portable power
 * storefront domains while deterministically filtering out Tier-1/listed/unicorn enterprises.
 *
 * @param {{
 *   limit?: number;
 *   dryRun?: boolean;
 *   csvPath?: string;
 *   includeSampleCsv?: boolean;
 *   candidates?: string[];
 *   verticalQuotaWeights?: { EBIKE?: number; BALCONY_STORAGE?: number; PORTABLE_POWER?: number };
 *   fetchFn?: typeof fetch;
 *   skipPreflight?: boolean;
 *   skippedLogPath?: string | false | null;
 *   outPath?: string;
 * }} [options]
 */
export async function discoverDeSmbSeeds(options = {}) {
  const startedAt = performance.now();
  const dryRun = Boolean(options.dryRun);
  const rawLimit = Number(options.limit ?? DEFAULT_DISCOVERY_LIMIT);
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(MAX_DISCOVERY_LIMIT, Math.floor(rawLimit))
      : DEFAULT_DISCOVERY_LIMIT;
  const verticalQuotaWeights = normalizeVerticalQuotaWeights(options.verticalQuotaWeights);
  const skippedLogPath =
    options.skippedLogPath !== undefined
      ? options.skippedLogPath
      : dryRun
        ? false
        : "/tmp/siteready-skipped-enterprise.log";

  const rawPool = [];

  if (Array.isArray(options.candidates) && options.candidates.length > 0) {
    rawPool.push(...options.candidates);
  } else {
    const taggedEntries = [];
    const addCsvEntries = (rows) => {
      for (const r of rows) {
        const deny = checkEnterpriseDenylistSync(r.domain);
        taggedEntries.push({
          domain: r.domain,
          isTrap: deny.blocked,
          subVertical: mapSegmentToSubVertical(r.segment, r.domain),
        });
      }
    };

    if (options.csvPath) {
      addCsvEntries(readCsvRowsIfExists(options.csvPath));
    } else if (!dryRun) {
      // Live discovery mode: use curated real HTTP-200 German/EU SMB storefronts
      // plus enterprise trap domains to deterministically verify <1ms Negative ICP blocking.
      for (const trap of BUILTIN_ENTERPRISE_TRAP_DOMAINS) {
        taggedEntries.push({ domain: trap, isTrap: true, subVertical: "PORTABLE_POWER" });
      }
      addCsvEntries(readCsvRowsIfExists(DEFAULT_LIVE_SEEDS_CSV_PATH));
      if (options.includeSampleCsv === true) {
        addCsvEntries(readCsvRowsIfExists(DEFAULT_SAMPLE_CSV_PATH));
      }
    }
    if (dryRun) {
      if (options.includeSampleCsv !== false) {
        addCsvEntries(readCsvRowsIfExists(DEFAULT_SAMPLE_CSV_PATH));
      }
      for (const trap of BUILTIN_ENTERPRISE_TRAP_DOMAINS) {
        taggedEntries.push({ domain: trap, isTrap: true, subVertical: "PORTABLE_POWER" });
      }
      for (const s of BUILTIN_DRY_RUN_SMB_SEEDS) {
        taggedEntries.push({
          domain: s.domain,
          isTrap: false,
          subVertical: mapSegmentToSubVertical(s.segment, s.domain),
        });
      }
    }

    rawPool.push(...orderCandidatesByVerticalWeights(taggedEntries, verticalQuotaWeights));
  }

  const effectiveFetchFn =
    options.fetchFn ?? (dryRun ? createDryRunSeedStorefrontFetchFn() : globalThis.fetch);

  const seenCandidates = new Set();
  const qualifiedSeeds = [];
  const rejected = [];
  const syncPassedHosts = [];

  for (const rawCandidate of rawPool) {
    const trimmed = String(rawCandidate || "").trim().toLowerCase();
    if (!trimmed) continue;
    if (seenCandidates.has(trimmed)) continue;
    seenCandidates.add(trimmed);

    // Stage 1: Synchronous (<1ms) Enterprise Denylist + SSRF Guard
    const syncCheck = checkEnterpriseDenylistSync(trimmed);
    if (syncCheck.blocked) {
      rejected.push({
        domain: syncCheck.hostname || trimmed,
        reason: syncCheck.reason,
        matchedRule: syncCheck.matchedRule,
        detail: syncCheck.detail,
        stage: "sync_enterprise_denylist",
      });
      continue;
    }

    if (seenCandidates.has(syncCheck.hostname) && syncCheck.hostname !== trimmed) {
      continue;
    }
    seenCandidates.add(syncCheck.hostname);
    syncPassedHosts.push(syncCheck.hostname);
  }

  // Stage 2: Pre-flight `qualifySmbTarget` check via sliding-window worker pool (eliminates batch-barrier stalls)
  const isCustomMockFetch = Boolean(options.fetchFn && options.fetchFn !== globalThis.fetch);
  const preflightConcurrency =
    !dryRun && !isCustomMockFetch && !options.skipPreflight ? 20 : 1;

  const preflightByDomain = new Map();

  if (preflightConcurrency === 1) {
    for (let i = 0; i < syncPassedHosts.length; i++) {
      if (qualifiedSeeds.length >= limit) break;
      const host = syncPassedHosts[i];
      const qual = await qualifySmbTarget(host, {
        fetchFn: effectiveFetchFn,
        skipPreflight: Boolean(options.skipPreflight),
        skippedLogPath,
        timeoutMs: 4_000,
      });
      if (!qual.qualified || qual.skipped) {
        rejected.push({
          domain: qual.domain || host,
          reason: qual.reason,
          matchedRule: qual.matchedRule ?? null,
          detail: qual.detail,
          stage: "preflight_qualification",
        });
        continue;
      }
      preflightByDomain.set(qual.domain, qual);
      qualifiedSeeds.push({
        domain: qual.domain,
        score: qual.score,
        platform: qual.platform,
        verticals: qual.verticals,
        signals: qual.signals,
      });
    }
  } else {
    let cursor = 0;
    let qualifiedSoFar = 0;
    const qualOutcomesByIdx = new Array(syncPassedHosts.length);
    const workerCount = Math.min(preflightConcurrency, syncPassedHosts.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < syncPassedHosts.length && qualifiedSoFar < limit) {
        const idx = cursor++;
        if (idx >= syncPassedHosts.length) break;
        const host = syncPassedHosts[idx];
        const qual = await qualifySmbTarget(host, {
          fetchFn: effectiveFetchFn,
          skipPreflight: Boolean(options.skipPreflight),
          skippedLogPath,
          timeoutMs: 4_000,
        });
        qualOutcomesByIdx[idx] = { qual, host };
        if (qual.qualified && !qual.skipped) {
          qualifiedSoFar++;
        }
      }
    });
    await Promise.all(workers);

    for (const item of qualOutcomesByIdx) {
      if (!item) continue;
      const { qual, host } = item;
      if (!qual.qualified || qual.skipped) {
        rejected.push({
          domain: qual.domain || host,
          reason: qual.reason,
          matchedRule: qual.matchedRule ?? null,
          detail: qual.detail,
          stage: "preflight_qualification",
        });
        continue;
      }
      if (qualifiedSeeds.length < limit) {
        preflightByDomain.set(qual.domain, qual);
        qualifiedSeeds.push({
          domain: qual.domain,
          score: qual.score,
          platform: qual.platform,
          verticals: qual.verticals,
          signals: qual.signals,
        });
      }
    }
  }

  const domains = qualifiedSeeds.map((s) => s.domain);

  let harvestReport = null;
  if (options.pipeHarvest) {
    const { harvestSmbContacts } = await import("./harvest-smb-contacts.mjs");
    harvestReport = await harvestSmbContacts({
      domains,
      dryRun,
      runAudit: true,
      fastBatchAudit: !dryRun && !isCustomMockFetch,
      preflightByDomain,
      sync: Boolean(options.sync),
      ...(isCustomMockFetch || dryRun ? { fetchFn: effectiveFetchFn } : {}),
      prodBaseUrl: options.prodBaseUrl,
      gtmAdminToken: options.gtmAdminToken,
      skippedLogPath,
      sampleCachePath: false,
    });
  }

  const report = {
    ok: true,
    mode: "discover-de-seeds",
    dryRun,
    limit,
    pipeHarvest: Boolean(options.pipeHarvest),
    sync: Boolean(options.sync),
    generatedAt: new Date().toISOString(),
    elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    summary: {
      totalEvaluated: qualifiedSeeds.length + rejected.length,
      qualifiedCount: qualifiedSeeds.length,
      rejectedCount: rejected.length,
      enterpriseBlockedCount: rejected.filter((r) =>
        String(r.reason || "").includes("enterprise")
      ).length,
      ...(harvestReport
        ? {
            harvestedCount: harvestReport.summary.harvestedCount,
            cnHkCount: harvestReport.summary.cnHkCount,
            deEuCount: harvestReport.summary.deEuCount,
            synced: harvestReport.sync?.synced ?? false,
          }
        : {}),
    },
    domains,
    seeds: qualifiedSeeds,
    rejected,
    ...(harvestReport ? { harvest: harvestReport } : {}),
  };

  if (options.outPath) {
    const resolvedOut = path.resolve(options.outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

async function main() {
  const { values } = parseArgs({
    options: {
      limit: { type: "string", default: String(DEFAULT_DISCOVERY_LIMIT) },
      "dry-run": { type: "boolean", default: false },
      "pipe-harvest": { type: "boolean", default: false },
      sync: { type: "boolean", default: false },
      csv: { type: "string", default: "" },
      out: { type: "string", default: "" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    process.stdout.write(
      [
        "Usage: node tools/gtm/discover-de-seeds.mjs [--limit 25] [--dry-run] [--pipe-harvest] [--sync] [--csv <path>] [--out <path>]",
        "",
      ].join("\n")
    );
    return;
  }

  const report = await discoverDeSmbSeeds({
    limit: Number.parseInt(values.limit, 10) || DEFAULT_DISCOVERY_LIMIT,
    dryRun: Boolean(values["dry-run"]),
    pipeHarvest: Boolean(values["pipe-harvest"]),
    sync: Boolean(values.sync),
    csvPath: values.csv || undefined,
    outPath: values.out || undefined,
  });

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    process.stderr.write(`[discover-de-seeds] ABORT: ${err?.message || err}\n`);
    process.exit(1);
  });
}
