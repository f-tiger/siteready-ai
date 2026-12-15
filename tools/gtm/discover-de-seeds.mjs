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
 * Rotating multi-vertical query pool for zero-API autonomous live web replenishment.
 * Strictly targets EU-exporting CN_HK & mid-market SMB storefronts across E-bikes/LMT,
 * >2kWh LiFePO4 solar/balcony storage, and portable power stations while excluding giants.
 */
export const LIVE_WEB_DISCOVERY_QUERIES = Object.freeze([
  { query: '"/collections/" "LiFePO4" "100Ah" "EU" -ecoflow -anker -bluetti -jackery', subVertical: "BALCONY_STORAGE" },
  { query: '"/collections/" "LiFePO4" "48V" OR "51.2V" "solar" -byd -pylontech', subVertical: "BALCONY_STORAGE" },
  { query: '"/collections/" "Balkonkraftwerk" "Speicher" "LiFePO4" -ecoflow -anker -zendure', subVertical: "BALCONY_STORAGE" },
  { query: '"/products/" "51.2V" "100Ah" "LiFePO4" "BMS" -byd -pylontech', subVertical: "BALCONY_STORAGE" },
  { query: '"/products/" "LiFePO4" "200Ah" OR "300Ah" "EU warehouse"', subVertical: "BALCONY_STORAGE" },
  { query: '"/product-category/" "LiFePO4" "48V" OR "51.2V" "solar"', subVertical: "BALCONY_STORAGE" },
  { query: '"/collections/" "e-bike" "48V" "EU warehouse" -bosch -giant -specialized', subVertical: "EBIKE" },
  { query: '"/collections/" "fat tire" "electric bike" "48V" "EU"', subVertical: "EBIKE" },
  { query: '"/collections/" "folding" "e-bike" "250W" "EU warehouse"', subVertical: "EBIKE" },
  { query: '"/collections/" "e-bike battery" "48V" OR "36V" "EU warehouse"', subVertical: "EBIKE" },
  { query: '"/collections/" "electric scooter" "48V" OR "60V" "EU warehouse"', subVertical: "EBIKE" },
  { query: '"/products/" "48V" "15Ah" OR "20Ah" "e-bike" "EU warehouse"', subVertical: "EBIKE" },
  { query: '"/collections/" "cargo e-bike" "48V" "EU"', subVertical: "EBIKE" },
  { query: '"/product-category/" "e-bike" "48V" "battery" "EU"', subVertical: "EBIKE" },
  { query: '"/collections/" "portable power station" "LiFePO4" "EU" -ecoflow -anker -jackery -bluetti', subVertical: "PORTABLE_POWER" },
  { query: '"/collections/" "Powerstation" "LiFePO4" "Wh" -ecoflow -anker -jackery -bluetti', subVertical: "PORTABLE_POWER" },
  { query: '"/products/" "portable power station" "2048Wh" OR "1024Wh" "LiFePO4" -ecoflow -anker -bluetti', subVertical: "PORTABLE_POWER" },
  { query: '"/collections/" "solar generator" "LiFePO4" "EU warehouse" -ecoflow -anker -jackery -bluetti', subVertical: "PORTABLE_POWER" },
]);

const LIVE_WEB_REDDIT_FEEDS = Object.freeze([
  { url: "https://www.reddit.com/r/Balkonkraftwerk/new.rss", subVertical: "BALCONY_STORAGE" },
  { url: "https://www.reddit.com/r/ebikes/new.rss", subVertical: "EBIKE" },
  { url: "https://www.reddit.com/r/SolarDIY/new.rss", subVertical: "BALCONY_STORAGE" },
  { url: "https://www.reddit.com/r/ElectricScooters/new.rss", subVertical: "EBIKE" },
]);

/**
 * Aggregators, marketplaces, social networks, media blogs, and platform infrastructure
 * domains that must never enter SMB storefront preflight from live web search results.
 */
export const NON_STOREFRONT_DISCOVERY_DOMAINS = Object.freeze(
  new Set([
    "amazon.com",
    "amazon.de",
    "amazon.co.uk",
    "amazon.fr",
    "amazon.es",
    "amazon.it",
    "amazon.nl",
    "amzn.to",
    "ebay.com",
    "ebay.de",
    "ebay.co.uk",
    "aliexpress.com",
    "alibaba.com",
    "made-in-china.com",
    "dhgate.com",
    "temu.com",
    "walmart.com",
    "target.com",
    "bestbuy.com",
    "homedepot.com",
    "lowes.com",
    "otto.de",
    "kaufland.de",
    "mediamarkt.de",
    "saturn.de",
    "lidl.de",
    "aldi.de",
    "hornbach.de",
    "obi.de",
    "bauhaus.info",
    "decathlon.de",
    "decathlon.com",
    "idealo.de",
    "geizhals.de",
    "mydealz.de",
    "billiger.de",
    "check24.de",
    "banggood.com",
    "geekbuying.com",
    "geekmaxi.com",
    "rakuten.com",
    "fnac.com",
    "cdiscount.com",
    "bol.com",
    "coolblue.nl",
    "galaxus.de",
    "digitec.ch",
    "youtube.com",
    "youtu.be",
    "reddit.com",
    "redd.it",
    "facebook.com",
    "fb.com",
    "instagram.com",
    "tiktok.com",
    "twitter.com",
    "x.com",
    "linkedin.com",
    "pinterest.com",
    "pinterest.de",
    "quora.com",
    "wikipedia.org",
    "wikimedia.org",
    "wiktionary.org",
    "trustpilot.com",
    "github.com",
    "medium.com",
    "substack.com",
    "shopify.com",
    "myshopify.com",
    "woocommerce.com",
    "wordpress.org",
    "wordpress.com",
    "google.com",
    "google.de",
    "bing.com",
    "microsoft.com",
    "duckduckgo.com",
    "yahoo.com",
    "apple.com",
    "play.google.com",
    "electrek.co",
    "bikeradar.com",
    "electricbikereview.com",
    "electricbikes.com",
    "forbes.com",
    "techradar.com",
    "cnet.com",
    "zdnet.com",
    "theverge.com",
    "wired.com",
    "notebookcheck.com",
    "notebookcheck.net",
    "heise.de",
    "chip.de",
    "computerbild.de",
    "stern.de",
    "spiegel.de",
    "adac.de",
    "focus.de",
    "welt.de",
    "faz.net",
    "t-online.de",
    "pv-magazine.com",
    "pv-magazine.de",
    "cleanthinking.de",
    "efahrer.chip.de",
    "chinahandys.net",
    "smartzone.de",
    "manuals.plus",
    "manualslib.com",
    "cpsc.gov",
    "europa.eu",
    "siteready.agiscorecard.com",
    "agiscorecard.com",
    "getecoback.com",
    "baipiaoji.com",
    "thedollscout.com",
    "w3.org",
    "schema.org",
    "cloudflare.com",
    "cloudfront.net",
    "googleusercontent.com",
    "ytimg.com",
    "imgur.com",
    "rust-lang.org",
    "eonline.com",
    "bizapedia.com",
    "portableapps.com",
    "portable.com.au",
    "travelchinaguide.com",
    "shenzhendecoded.com",
    "electric.com",
    "commutewithenterprise.com",
    "iecommuter.org",
  ])
);

const LIVE_WEB_DISCOVERY_USER_AGENT =
  "Mozilla/5.0 (compatible; SiteReadyAI-EURadar/1.0; +https://siteready.agiscorecard.com)";

function normalizeDiscoveryHost(raw) {
  let clean = String(raw || "").trim().toLowerCase();
  if (!clean) return "";
  if (clean.startsWith("http://") || clean.startsWith("https://")) {
    try {
      clean = new URL(clean).hostname.toLowerCase();
    } catch {
      return "";
    }
  }
  clean = clean.replace(/^www\./, "").replace(/\.+$/, "");
  if (!clean || !clean.includes(".") || /[^a-z0-9.-]/.test(clean)) return "";
  return clean;
}

function isNonStorefrontDiscoveryHost(host) {
  const clean = normalizeDiscoveryHost(host);
  if (!clean) return true;
  if (NON_STOREFRONT_DISCOVERY_DOMAINS.has(clean)) return true;
  for (const blocked of NON_STOREFRONT_DISCOVERY_DOMAINS) {
    if (clean.endsWith(`.${blocked}`)) return true;
  }
  // Reject obvious static asset CDNs, forums, docs, or tracking hosts
  if (
    /^(?:cdn|static|assets|img|images|media|blog|news|forum|forums|wiki|docs|doc|support|help|status|api|mail|smtp|track|click)\./i.test(
      clean
    )
  ) {
    return true;
  }
  if (/\.(?:org|gov|edu|mil|int)$/i.test(clean)) return true;
  return false;
}

function unwrapRedirectTargetUrl(rawUrl) {
  const trimmed = String(rawUrl || "")
    .replace(/&amp;/gi, "&")
    .trim();
  if (!trimmed) return "";
  try {
    const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
    const parsed = new URL(normalized);
    // DuckDuckGo HTML redirect: //duckduckgo.com/l/?uddg=https%3A%2F%2F...
    const uddg = parsed.searchParams.get("uddg");
    if (uddg && /^https?:\/\//i.test(uddg)) {
      return uddg;
    }
    // Bing RSS click-tracker redirect: https://www.bing.com/ck/a?...&u=a1<base64url>
    if (parsed.hostname.endsWith("bing.com") && parsed.pathname.startsWith("/ck/a")) {
      const encoded = parsed.searchParams.get("u") || "";
      if (encoded.startsWith("a1") && encoded.length > 6) {
        const b64 = encoded.slice(2).replace(/-/g, "+").replace(/_/g, "/");
        const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
        const decoded = Buffer.from(padded, "base64").toString("utf8");
        if (/^https?:\/\//i.test(decoded)) {
          return decoded;
        }
      }
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Extracts clean, non-marketplace, non-enterprise candidate storefront hostnames
 * from Bing RSS XML, DuckDuckGo HTML, or Reddit RSS/Atom payloads.
 */
export function extractLiveWebCandidateDomains(rawMarkup) {
  const text = String(rawMarkup || "");
  if (!text) return [];
  const extracted = new Set();

  const tryAddUrl = (raw) => {
    const unwrapped = unwrapRedirectTargetUrl(raw);
    if (!unwrapped) return;
    const host = normalizeDiscoveryHost(unwrapped);
    if (!host || isNonStorefrontDiscoveryHost(host)) return;
    const deny = checkEnterpriseDenylistSync(host);
    if (deny.blocked) return;
    extracted.add(deny.hostname.replace(/^www\./, ""));
  };

  // 1. XML/RSS <link>...</link> tags
  for (const m of text.matchAll(/<link[^>]*>([^<]+)<\/link>/gi)) {
    tryAddUrl(m[1]);
  }
  // 2. HTML href="..." attributes (DuckDuckGo result__a, Atom links, Reddit body links)
  for (const m of text.matchAll(/\bhref\s*=\s*["']([^"']+)["']/gi)) {
    tryAddUrl(m[1]);
  }
  // 3. Plain https:// URLs embedded inside HTML-encoded RSS descriptions
  const decoded = text
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
  for (const m of decoded.matchAll(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s"'<>)]*)?/gi)) {
    tryAddUrl(m[0]);
  }

  return Array.from(extracted);
}

/**
 * Zero-API autonomous live web discovery: rotates daily queries across Bing RSS,
 * DuckDuckGo HTML, and Reddit public RSS feeds to uncover fresh EU-exporting SMB
 * battery, solar storage, and e-bike storefronts not yet present in `excludeDomains`.
 */
export async function discoverLiveWebSmbCandidates(options = {}) {
  const maxCandidates = Math.max(1, Math.min(120, Number(options.limit ?? 40) || 40));
  const maxQueries = Math.max(1, Math.min(12, Number(options.maxQueries ?? 6) || 6));
  const timeoutMs = Math.max(1_500, Math.min(10_000, Number(options.timeoutMs ?? 6_000) || 6_000));
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const excludeSet = new Set();
  for (const d of options.excludeDomains ?? []) {
    const norm = normalizeDiscoveryHost(d);
    if (norm) excludeSet.add(norm);
  }

  const daySeed = Number.isFinite(Number(options.daySeed))
    ? Math.abs(Math.trunc(Number(options.daySeed)))
    : Math.floor(Date.now() / 86_400_000);

  const pool =
    Array.isArray(options.queries) && options.queries.length > 0
      ? options.queries
      : LIVE_WEB_DISCOVERY_QUERIES;
  const startOffset = (daySeed * maxQueries) % pool.length;
  const selectedQueries = [];
  for (let i = 0; i < Math.min(maxQueries, pool.length); i += 1) {
    selectedQueries.push(pool[(startOffset + i) % pool.length]);
  }

  const found = [];
  const seen = new Set(excludeSet);
  const queryDiagnostics = [];

  const fetchTextSafe = async (targetUrl) => {
    try {
      const res = await fetchFn(targetUrl, {
        headers: {
          "User-Agent": LIVE_WEB_DISCOVERY_USER_AGENT,
          Accept: "application/rss+xml, application/xml, text/html;q=0.9, */*;q=0.8",
          "Accept-Language": "de-DE,de;q=0.9,en;q=0.8",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res || !res.ok) return "";
      return await res.text();
    } catch {
      return "";
    }
  };

  for (const item of selectedQueries) {
    if (found.length >= maxCandidates) break;
    const queryStr = typeof item === "string" ? item : item.query;
    const subVertical = typeof item === "string" ? "BALCONY_STORAGE" : item.subVertical;

    const bingUrl = `https://www.bing.com/search?format=rss&count=25&q=${encodeURIComponent(queryStr)}`;
    let markup = await fetchTextSafe(bingUrl);
    let source = "bing_rss";
    let hosts = extractLiveWebCandidateDomains(markup);

    if (hosts.length < 3) {
      const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(queryStr)}`;
      const ddgMarkup = await fetchTextSafe(ddgUrl);
      const ddgHosts = extractLiveWebCandidateDomains(ddgMarkup);
      if (ddgHosts.length > 0) {
        hosts = Array.from(new Set([...hosts, ...ddgHosts]));
        source = hosts.length === ddgHosts.length ? "ddg_html" : "bing_rss+ddg_html";
      }
    }

    let addedForQuery = 0;
    for (const host of hosts) {
      if (found.length >= maxCandidates) break;
      if (seen.has(host)) continue;
      seen.add(host);
      found.push({
        domain: host,
        isTrap: false,
        subVertical,
        source,
      });
      addedForQuery += 1;
    }

    queryDiagnostics.push({
      query: queryStr,
      subVertical,
      source,
      extractedCount: hosts.length,
      newAddedCount: addedForQuery,
    });
  }

  // Secondary organic stream: extract direct D2C storefront links from public battery/e-bike Reddit RSS feeds
  if (found.length < maxCandidates && options.includeRedditFeeds !== false) {
    const redditStart = daySeed % LIVE_WEB_REDDIT_FEEDS.length;
    for (let i = 0; i < Math.min(2, LIVE_WEB_REDDIT_FEEDS.length); i += 1) {
      if (found.length >= maxCandidates) break;
      const feed = LIVE_WEB_REDDIT_FEEDS[(redditStart + i) % LIVE_WEB_REDDIT_FEEDS.length];
      const rssText = await fetchTextSafe(feed.url);
      const hosts = extractLiveWebCandidateDomains(rssText);
      let added = 0;
      for (const host of hosts) {
        if (found.length >= maxCandidates) break;
        if (seen.has(host)) continue;
        seen.add(host);
        found.push({
          domain: host,
          isTrap: false,
          subVertical: feed.subVertical,
          source: "reddit_rss",
        });
        added += 1;
      }
      queryDiagnostics.push({
        query: feed.url,
        subVertical: feed.subVertical,
        source: "reddit_rss",
        extractedCount: hosts.length,
        newAddedCount: added,
      });
    }
  }

  return {
    candidates: found,
    queriesRun: queryDiagnostics.length,
    diagnostics: queryDiagnostics,
  };
}

/**
 * Fetches already-harvested `gtm_leads` domains and current `queued_count` from production
 * `GET /api/internal/gtm-telemetry?include_known_domains=1` so discovery skips known leads.
 */
export async function fetchKnownDomainsFromTelemetry(options = {}) {
  const prodBaseUrl = String(
    options.prodBaseUrl ?? process.env.PROD_BASE_URL ?? "https://siteready.agiscorecard.com"
  ).replace(/\/+$/, "");
  const gtmAdminToken = String(options.gtmAdminToken ?? process.env.GTM_ADMIN_TOKEN ?? "").trim();
  if (!gtmAdminToken) {
    return { knownDomains: [], queuedCount: null, fetched: false };
  }
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  try {
    const res = await fetchFn(
      `${prodBaseUrl}/api/internal/gtm-telemetry?include_known_domains=1`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${gtmAdminToken}`,
          Accept: "application/json",
          "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-SeedDiscovery/1.0",
        },
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) {
      return { knownDomains: [], queuedCount: null, fetched: false };
    }
    const json = await res.json().catch(() => ({}));
    const knownDomains = Array.isArray(json?.known_domains)
      ? json.known_domains.map((d) => normalizeDiscoveryHost(d)).filter(Boolean)
      : [];
    const queuedCount = Number.isFinite(Number(json?.queue_summary?.queued_count))
      ? Number(json.queue_summary.queued_count)
      : null;
    return { knownDomains, queuedCount, fetched: true };
  } catch {
    return { knownDomains: [], queuedCount: null, fetched: false };
  }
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
 *   excludeDomains?: Iterable<string>;
 *   enableLiveWebDiscovery?: boolean;
 *   webDiscoveryFetchFn?: typeof fetch;
 *   daySeed?: number;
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

  const excludeSet = new Set();
  for (const known of options.excludeDomains ?? []) {
    const norm = normalizeDiscoveryHost(known);
    if (norm) excludeSet.add(norm);
  }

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
  const isCustomMockFetch = Boolean(options.fetchFn && options.fetchFn !== globalThis.fetch);

  const seenCandidates = new Set();
  const qualifiedSeeds = [];
  const rejected = [];
  const syncPassedHosts = [];
  const liveWebCandidateHosts = new Set();
  let skippedKnownCount = 0;

  const enqueueSyncCheckedHost = (rawCandidate, fromLiveWeb = false) => {
    const trimmed = String(rawCandidate || "").trim().toLowerCase();
    if (!trimmed) return;
    if (seenCandidates.has(trimmed)) return;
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
      return;
    }

    const normalizedNoWww = syncCheck.hostname.replace(/^www\./, "");
    if (excludeSet.has(syncCheck.hostname) || excludeSet.has(normalizedNoWww)) {
      skippedKnownCount += 1;
      return;
    }

    if (seenCandidates.has(syncCheck.hostname) && syncCheck.hostname !== trimmed) {
      return;
    }
    seenCandidates.add(syncCheck.hostname);
    syncPassedHosts.push(syncCheck.hostname);
    if (fromLiveWeb) {
      liveWebCandidateHosts.add(syncCheck.hostname);
    }
  };

  for (const rawCandidate of rawPool) {
    enqueueSyncCheckedHost(rawCandidate, false);
  }

  // Stage 1B: Zero-API Autonomous Live Web Replenishment when curated CSV pool is exhausted/low
  const shouldRunLiveWebDiscovery =
    !dryRun &&
    !Array.isArray(options.candidates) &&
    (options.enableLiveWebDiscovery === true ||
      (options.enableLiveWebDiscovery !== false &&
        !isCustomMockFetch &&
        !options.csvPath &&
        syncPassedHosts.length < Math.ceil(limit * 1.4)));

  let liveWebQueriesRun = 0;
  let liveWebCandidateCount = 0;

  if (shouldRunLiveWebDiscovery) {
    const targetExtra = Math.max(25, Math.min(80, limit * 2 - syncPassedHosts.length));
    const webRes = await discoverLiveWebSmbCandidates({
      limit: targetExtra,
      excludeDomains: [...excludeSet, ...syncPassedHosts],
      daySeed: options.daySeed,
      fetchFn: options.webDiscoveryFetchFn ?? globalThis.fetch,
    });
    liveWebQueriesRun = webRes.queriesRun;
    const orderedWebDomains = orderCandidatesByVerticalWeights(
      webRes.candidates,
      verticalQuotaWeights
    );
    for (const domain of orderedWebDomains) {
      const beforeLen = syncPassedHosts.length;
      enqueueSyncCheckedHost(domain, true);
      if (syncPassedHosts.length > beforeLen) {
        liveWebCandidateCount += 1;
      }
    }
  }

  // Stage 2: Pre-flight `qualifySmbTarget` check via sliding-window worker pool (eliminates batch-barrier stalls)
  const preflightConcurrency =
    !dryRun && !isCustomMockFetch && !options.skipPreflight ? 20 : 1;

  const preflightByDomain = new Map();

  const evaluateLiveWebIcpGate = (host, qual) => {
    if (!liveWebCandidateHosts.has(host)) return null;
    const hasBatteryVertical = Array.isArray(qual.verticals) && qual.verticals.length > 0;
    const hasStorefrontPlatform =
      qual.platform === "shopify" ||
      qual.platform === "woocommerce" ||
      qual.platform === "shoplazza";
    if (!hasBatteryVertical) {
      return {
        reason: "live_web_no_battery_vertical",
        matchedRule: `platform:${qual.platform || "none"}|verticals:0`,
        detail: "Rejected live web candidate with zero E-bike/LiFePO4/Powerstation vertical signals.",
        stage: "live_web_icp_gate",
      };
    }
    if (!hasStorefrontPlatform && Number(qual.score ?? 0) < 55) {
      return {
        reason: "live_web_not_ecommerce_storefront",
        matchedRule: `platform:${qual.platform || "none"}|score:${qual.score ?? 0}`,
        detail: "Rejected live web candidate lacking Shopify/WooCommerce/Shoplazza e-commerce signals.",
        stage: "live_web_icp_gate",
      };
    }
    return null;
  };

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
      const liveGateFail = evaluateLiveWebIcpGate(host, qual);
      if (liveGateFail) {
        rejected.push({
          domain: qual.domain || host,
          ...liveGateFail,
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
        const liveGateFail =
          qual.qualified && !qual.skipped ? evaluateLiveWebIcpGate(host, qual) : null;
        qualOutcomesByIdx[idx] = { qual, host, liveGateFail };
        if (qual.qualified && !qual.skipped && !liveGateFail) {
          qualifiedSoFar++;
        }
      }
    });
    await Promise.all(workers);

    for (const item of qualOutcomesByIdx) {
      if (!item) continue;
      const { qual, host, liveGateFail } = item;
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
      if (liveGateFail) {
        rejected.push({
          domain: qual.domain || host,
          ...liveGateFail,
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

  const liveWebQualifiedCount = qualifiedSeeds.filter((s) =>
    liveWebCandidateHosts.has(s.domain)
  ).length;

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
      skippedKnownCount,
      liveWebQueriesRun,
      liveWebCandidateCount,
      liveWebQualifiedCount,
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
      "skip-known": { type: "boolean", default: false },
      "live-web": { type: "boolean", default: false },
      csv: { type: "string", default: "" },
      out: { type: "string", default: "" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    process.stdout.write(
      [
        "Usage: node tools/gtm/discover-de-seeds.mjs [--limit 45] [--dry-run] [--pipe-harvest] [--sync] [--skip-known] [--live-web] [--csv <path>] [--out <path>]",
        "",
      ].join("\n")
    );
    return;
  }

  const dryRun = Boolean(values["dry-run"]);
  let excludeDomains;
  if (!dryRun && values["skip-known"]) {
    const remoteKnown = await fetchKnownDomainsFromTelemetry();
    if (remoteKnown.knownDomains.length > 0) {
      excludeDomains = remoteKnown.knownDomains;
    }
  }

  const report = await discoverDeSmbSeeds({
    limit: Number.parseInt(values.limit, 10) || DEFAULT_DISCOVERY_LIMIT,
    dryRun,
    pipeHarvest: Boolean(values["pipe-harvest"]),
    sync: Boolean(values.sync),
    excludeDomains,
    enableLiveWebDiscovery: values["live-web"] ? true : undefined,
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
