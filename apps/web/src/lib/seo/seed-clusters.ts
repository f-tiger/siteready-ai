import type { D1DatabaseLike } from "@/lib/dpp/runtime";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";

const WCAG_AUTOMATED_DISCLAIMER =
  "Disclaimer: Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and do not constitute legal advice or a complete accessibility conformance audit. Manual testing with assistive technologies is required for full compliance.";

const EDGE_BLOCKED_ENTERPRISE_DOMAINS = [
  "ecoflow.com",
  "ecoflow.de",
  "ecoflow.eu",
  "anker.com",
  "anker.de",
  "anker.eu",
  "ankersolix.com",
  "ankersolix.de",
  "ankersolix.eu",
  "sigenergy.com",
  "sigenergy.de",
  "sigenergy.eu",
  "jackery.com",
  "jackery.de",
  "jackery.eu",
  "bluettipower.com",
  "bluettipower.eu",
  "bluettipower.de",
  "bluetti.com",
  "bluetti.de",
  "bluetti.eu",
  "zendure.com",
  "zendure.de",
  "zendure.eu",
  "byd.com",
  "byd.de",
  "byd.eu",
  "huawei.com",
  "huawei.de",
  "huawei.eu",
  "sungrowpower.com",
  "sungrowpower.de",
  "sungrow.com",
  "sunsharetek.com",
  "growatt.com",
  "growatt.de",
  "goodwe.com",
  "goodwe.de",
  "deyeinverter.com",
  "deye.com",
  "deye.de",
  "catl.com",
  "catl.de",
  "sonnen.de",
  "sonnenbatterie.de",
  "senec.com",
  "senec.de",
  "tesla.com",
  "tesla.de",
  "bosch-ebike.com",
  "bosch-ebike.de",
  "shimano.com",
  "shimano.de",
  "giant-bicycles.com",
  "giant-bicycles.de",
  "specialized.com",
  "specialized.de",
] as const;

const EDGE_BLOCKED_BRAND_TOKENS = [
  "ecoflow",
  "anker",
  "ankersolix",
  "sigenergy",
  "思格",
  "jackery",
  "bluetti",
  "bluettipower",
  "zendure",
  "byd",
  "huawei",
  "sungrow",
  "sungrowpower",
  "sunsharetek",
  "growatt",
  "goodwe",
  "deye",
  "deyeinverter",
  "catl",
  "sonnen",
  "sonnenbatterie",
  "senec",
  "tesla",
  "bosch-ebike",
  "shimano",
  "giant-bicycles",
  "specialized",
] as const;

/**
 * Round-7 Trilingual Programmatic SEO & GEO Seed Clusters + Micro-Tool Metadata
 *
 * Pure TypeScript for Cloudflare Workers (`.open-next/worker.js`):
 * - Zero `node:*` imports
 * - 15 high-intent SMB exporter playbooks (5 core topics x 3 locales: `zh`, `en`, `de`)
 * - 2 zero-login compliance micro-tools (`gs1-battery-qr-checker`, `bfsg-statement-generator`)
 * - Strictly enforces GEMINI.md §4 Negative ICP Exclusion & §6 BYOC / ~35% WCAG Truthfulness
 */

export const SEO_PROGRAMMATIC_CLUSTERS = [
  "BATTERY_CATEGORY_PLAYBOOK",
  "FREE_COMPLIANCE_MICROTOOL",
  "VENDOR_COMPARISON_MATRIX",
  "BFSG_STOREFRONT_GUIDE",
] as const;

export type SeoProgrammaticCluster = (typeof SEO_PROGRAMMATIC_CLUSTERS)[number];

export const SEO_GUIDE_LOCALES = ["zh", "en", "de"] as const;

export type SeoGuideLocale = (typeof SEO_GUIDE_LOCALES)[number];

export const SEO_TOPIC_SLUGS = [
  "lmt-ebike-battery-passport-2027",
  "balcony-storage-over-2kwh-dpp-checklist",
  "portable-power-under-2kwh-art13-qr-guide",
  "shopify-woocommerce-bfsg-warning-letter-defense",
  "eu-battery-dpp-cost-comparison-matrix",
] as const;

export type SeoTopicSlug = (typeof SEO_TOPIC_SLUGS)[number];

export const SEO_MICROTOOL_SLUGS = [
  "gs1-battery-qr-checker",
  "bfsg-statement-generator",
] as const;

export type SeoMicroToolSlug = (typeof SEO_MICROTOOL_SLUGS)[number];

export interface SeoStructuredTable {
  caption: string;
  ariaLabel: string;
  columns: string[];
  rows: string[][];
}

export interface SeoFaqEntry {
  question: string;
  answer: string;
}

export interface SeoGuideSection {
  heading: string;
  paragraphs: string[];
  checklist: string[];
}

export interface SeoGuideCtaBundle {
  lockHref: string;
  lockLabel: string;
  upgradeNote: string;
  qrToolHref: string;
  qrToolLabel: string;
  bfsgToolHref: string;
  bfsgToolLabel: string;
}

export interface SeedGuideEntry {
  /** Composite D1 primary key (`${locale}/${slug}`) in `seo_programmatic_pages.slug` */
  dbSlug: string;
  slug: SeoTopicSlug;
  locale: SeoGuideLocale;
  cluster: SeoProgrammaticCluster;
  title: string;
  subtitle: string;
  regulatoryScope: string;
  aboutTopics: string[];
  /** Dense ~55-85 word statutory Citation Capsule for ChatGPT, Perplexity & AI Overviews */
  citation_capsule_80w: string;
  structured_table: SeoStructuredTable;
  sections: SeoGuideSection[];
  faqs: SeoFaqEntry[];
  liabilityAndWcagNotice: string;
  cta: SeoGuideCtaBundle;
  updatedAt: string;
}

export interface MicroToolDefinition {
  /** Composite D1 primary key (`tool/${toolSlug}`) in `seo_programmatic_pages.slug` */
  dbSlug: string;
  toolSlug: SeoMicroToolSlug;
  path: string;
  cluster: "FREE_COMPLIANCE_MICROTOOL";
  locale: "en";
  title: string;
  subtitle: string;
  aboutTopics: string[];
  citation_capsule_80w: string;
  structured_table: SeoStructuredTable;
  faqs: SeoFaqEntry[];
  liabilityAndWcagNotice: string;
  updatedAt: string;
}

export interface ReciprocalHreflangAlternates {
  canonical: string;
  languages: {
    "zh-CN": string;
    en: string;
    de: string;
    "x-default": string;
  };
}

const DEFAULT_UPDATED_AT = "2026-12-11T00:00:00.000Z";

const EXTRA_BLOCKED_TICKERS_AND_BRANDS = [
  "nyse:",
  "nasdaq:",
  "hkex:",
  "sse:",
  "szse:",
  "bosch",
  "giant",
] as const;

export function isSeoGuideLocale(value: string): value is SeoGuideLocale {
  return (SEO_GUIDE_LOCALES as readonly string[]).includes(value);
}

export function isSeoTopicSlug(value: string): value is SeoTopicSlug {
  return (SEO_TOPIC_SLUGS as readonly string[]).includes(value);
}

/**
 * Counts effective words in a Citation Capsule:
 * - For `en` and `de`: exact whitespace-delimited words
 * - For `zh`: ASCII/statutory alphanumeric tokens + CJK characters paired as standard disyllabic words (`Math.round(cjkCount / 2)`)
 */
export function countCitationCapsuleWords(text: string, locale: SeoGuideLocale): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  if (locale === "en" || locale === "de") {
    return trimmed.split(/\s+/).filter(Boolean).length;
  }
  const cjkMatches = trimmed.match(/[\u4e00-\u9fff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = trimmed.replace(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g, " ");
  const asciiTokens = nonCjk.trim().split(/\s+/).filter(Boolean).length;
  return Math.round(cjkCount / 2) + asciiTokens;
}

/**
 * Validates that seed content never references or solicits Tier-1 / listed Negative ICP enterprises.
 */
export function validateZeroNegativeIcpInText(text: string): {
  clean: boolean;
  violations: string[];
} {
  const lower = text.toLowerCase();
  const violations: string[] = [];

  for (const domain of EDGE_BLOCKED_ENTERPRISE_DOMAINS) {
    if (lower.includes(domain.toLowerCase())) {
      violations.push(`domain:${domain}`);
    }
  }

  for (const token of EDGE_BLOCKED_BRAND_TOKENS) {
    const t = token.toLowerCase();
    if (/[^\x00-\x7f]/.test(t)) {
      if (lower.includes(t)) {
        violations.push(`brand:${token}`);
      }
    } else {
      const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
      if (re.test(lower)) {
        violations.push(`brand:${token}`);
      }
    }
  }

  for (const extra of EXTRA_BLOCKED_TICKERS_AND_BRANDS) {
    const escaped = extra.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    if (re.test(lower)) {
      violations.push(`extra:${extra}`);
    }
  }

  return {
    clean: violations.length === 0,
    violations,
  };
}

function buildCtaBundle(locale: SeoGuideLocale): SeoGuideCtaBundle {
  if (locale === "zh") {
    return {
      lockHref: "/eu-battery?lock_mode=pre_cny",
      lockLabel: "立即锁定 $79 节前印刷级 CMYK K100 QR（100% 抵扣年费 $420 / $1,420）",
      upgradeNote:
        "先用 $79 固定自有域名 BYOC CNAME 与 0 0 0 1 纯黑矢量刀版赶在海运封箱前下厂；待实验室报告出炉后全额抵扣，仅需补差价 $420/年（Single）或 $1,420/年（Pro）。",
      qrToolHref: "/eu-battery/tools/gs1-battery-qr-checker",
      qrToolLabel: "免费工具：GS1 电池护照校验位与 CMYK 刀版检测器",
      bfsgToolHref: "/eu-battery/tools/bfsg-statement-generator",
      bfsgToolLabel: "免费工具：德国 BFSG § 14 / WCAG 2.2 AA 双语无障碍声明生成器",
    };
  }
  if (locale === "de") {
    return {
      lockHref: "/eu-battery?lock_mode=pre_cny",
      lockLabel: "$79 Pre-Shipment CMYK K100 QR-Lock sichern (100 % Anrechnung auf $420 / $1.420 Jahresplan)",
      upgradeNote:
        "Reservieren Sie Ihre GS1 Digital Link Route samt BYOC-Subdomain und 0 0 0 1 CMYK-K100-Druckvektoren für $79 vor dem Kartondruck; später 100 % Anrechnung auf Single ($420/Jahr netto) oder Pro ($1.420/Jahr netto).",
      qrToolHref: "/eu-battery/tools/gs1-battery-qr-checker",
      qrToolLabel: "Kostenloses Tool: GS1 Batterie-QR Modulo-10 & CMYK-Druckprüfer",
      bfsgToolHref: "/eu-battery/tools/bfsg-statement-generator",
      bfsgToolLabel: "Kostenloses Tool: BFSG § 14 Barrierefreiheitserklärung Generator (DE/EN)",
    };
  }
  return {
    lockHref: "/eu-battery?lock_mode=pre_cny",
    lockLabel: "Lock $79 Pre-CNY CMYK K100 Carton QR (100% Credited Toward $420 / $1,420 Annual)",
    upgradeNote:
      "Freeze your canonical GS1 Digital Link URI, BYOC CNAME subdomain, and 0 0 0 1 setcmykcolor EPS/PDF print vectors for $79 before factory die-line cutoff; credit 100% toward Single ($420/yr net) or Pro ($1,420/yr net) once lab reports finalize.",
    qrToolHref: "/eu-battery/tools/gs1-battery-qr-checker",
    qrToolLabel: "Free Micro-Tool: GS1 Battery QR Mod-10 & CMYK Print Checker",
    bfsgToolHref: "/eu-battery/tools/bfsg-statement-generator",
    bfsgToolLabel: "Free Micro-Tool: German BFSG § 14 / WCAG 2.2 AA Statement Generator",
  };
}

function buildLiabilityAndWcagNotice(locale: SeoGuideLocale): string {
  if (locale === "zh") {
    return "合规边界与检测覆盖率声明：SiteReady AI 仅作为西欧边缘节点（Cloudflare weur D1 / eu R2）的技术合规编译器与镜像服务，支持客户自有域名 BYOC CNAME 及独立 Cloudflare Worker .zip 自托管逃生舱导出，不充当欧盟法规 (EU) 2023/1542 第 77 条项下的法定欧盟经济运营商或十年法定托管主体。未定稿的碳足迹与回收金属指标严格保持 null 并标注 Pending EU Delegated Format。自动化 DOM 检测约覆盖 ~35% 的机器可测 WCAG 2.2 AA 规则，不构成法律意见，完整合规需配合键盘与屏幕阅读器人工测试。";
  }
  if (locale === "de") {
    return "Haftungsgrenze & WCAG-Abdeckungshinweis: SiteReady AI fungiert ausschließlich als technischer Compliance-Compiler und EU-West-Edge-Mirror (Cloudflare weur D1 / eu R2) mit Kunden-BYOC-CNAME sowie eigenständigem Cloudflare-Worker-.zip-Escape-Hatch — nicht als gesetzlicher EU-Wirtschaftsakteur gemäß Art. 77 Verordnung (EU) 2023/1542. Unveröffentlichte Laborwerte bleiben wahrheitsgemäß null (Pending EU Delegated Format). Automatisierte DOM-Prüfungen decken ca. ~35 % der maschinell prüfbaren WCAG-2.2-AA-Kriterien ab, stellen keine Rechtsberatung dar und ersetzen keine manuelle Prüfung mit assistiven Technologien.";
  }
  return `${WCAG_AUTOMATED_DISCLAIMER} Liability Boundary: SiteReady AI operates strictly as a technical compliance compiler and Western Europe (Cloudflare weur D1 / eu R2) edge mirror supporting Customer BYOC CNAME routing and standalone Cloudflare Worker .zip Escape Hatch export — NOT as the statutory 10-year EU Economic Operator under Regulation (EU) 2023/1542 Art. 77. Unfinalized lab metrics remain null with missing_reason ("Pending EU Delegated Format").`;
}

const SEED_GUIDES: ReadonlyArray<SeedGuideEntry> = [
  // =========================================================================
  // TOPIC 1: lmt-ebike-battery-passport-2027 (BATTERY_CATEGORY_PLAYBOOK)
  // =========================================================================
  {
    dbSlug: "en/lmt-ebike-battery-passport-2027",
    slug: "lmt-ebike-battery-passport-2027",
    locale: "en",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: "LMT 36V/48V E-Bike & E-Scooter EU Battery Passport 2027 Guide (Art. 77 & Annex XIII)",
    subtitle:
      "Mandatory item-serial GS1 Digital Link QR engineering for agile SMB E-bike, cargo-bike, and micro-mobility exporters shipping to Germany and the EU.",
    regulatoryScope: "Regulation (EU) 2023/1542 Art. 77, Art. 13(6), Annex VI & Annex XIII",
    aboutTopics: [
      "Regulation (EU) 2023/1542 Art. 77",
      "LMT E-Bike Digital Battery Passport",
      "GS1 Digital Link /01/{gtin14}/21/{serial}",
    ],
    citation_capsule_80w:
      "Under Regulation (EU) 2023/1542 Article 77 and Annex XIII, every Light Means of Transport (LMT) traction battery—including 36V and 48V E-bike and E-scooter packs below 2 kWh—placed on the EU market from 2027-02-18 requires an item-level Digital Battery Passport. Each pack and carton must carry a pure CMYK K100 (0 0 0 1) QR code (>= 12mm x 12mm) resolving via GS1 Digital Link (/01/{gtin14}/21/{serial}) with three-tier VIES repairer and authority RBAC.",
    structured_table: {
      caption: "Regulation (EU) 2023/1542 LMT E-Bike Traction Battery Passport Engineering Specifications",
      ariaLabel: "LMT E-Bike Battery Passport Statutory and Technical Parameters",
      columns: ["Parameter", "Statutory Baseline", "Technical Specification", "Enforcement Cutoff"],
      rows: [
        [
          "Capacity Threshold",
          "Art. 77(1) LMT Category",
          "Mandatory for ALL LMT traction packs regardless of kWh (no 2 kWh exemption for 36V/48V packs)",
          "2027-02-18",
        ],
        [
          "GS1 Digital Link URI",
          "Art. 77(3) & ISO/IEC 15459",
          "Item-serialized path /01/{gtin14}/21/{serial} hosted on Customer BYOC CNAME (e.g. id.brand.de)",
          "2027-02-18",
        ],
        [
          "Carton & Casing Print QR",
          "ISO/IEC 18004 EC Level Q",
          "Pure single-plate CMYK K100 (0 0 0 1 setcmykcolor) EPS/PDF, >= 12mm x 12mm + 4-module quiet zone",
          "Pre-shipment print lock",
        ],
        [
          "3-Tier Data Access RBAC",
          "Annex XIII Parts A, B & C",
          "PUBLIC consumer metrics, VIES-verified LEGITIMATE_INTEREST repairer BMS/cell manual, AUTHORITY DoC vault",
          "2027-02-18",
        ],
        [
          "Statutory Cookie Isolation",
          "GDPR & Fleet Privacy Rule",
          "Zero tracking scripts, zero Set-Cookie headers, and zero third-party fonts on /01/* passport views",
          "Immediate",
        ],
      ],
    },
    sections: [
      {
        heading: "Why 0.5 kWh 36V/48V E-Bike Packs Cannot Claim the 2 kWh Exemption",
        paragraphs: [
          "A frequent compliance mistake among cross-border E-bike and E-cargo OEMs is assuming that a 36V 14Ah (504 Wh) or 48V 15Ah (720 Wh) downtube pack qualifies as a portable battery under 2 kWh. Regulation (EU) 2023/1542 explicitly separates Light Means of Transport (LMT) wheeled traction batteries up to 25 kg from general portable batteries.",
          "Under Article 77(1), ALL LMT batteries placed on the Union market from 2027-02-18 require a full item-serialized Digital Battery Passport (/01/{gtin14}/21/{serial}), regardless of watt-hour rating. Because Kunshan, Dongguan, and Taichung frame assemblers finalize carton die-lines and anodized casing laser templates 4 to 6 months ahead of Rotterdam or Hamburg customs clearance, locking your GS1 URI structure before ocean freight is critical.",
        ],
        checklist: [
          "Verify GS1 GTIN-13/14 Modulo-10 check digit for every 36V/48V replacement and frame-integrated battery SKU via /eu-battery/tools/gs1-battery-qr-checker.",
          "Bind a brand-owned BYOC CNAME subdomain (such as id.your-ebike.de) so printed casing QRs never depend on third-party vendor URLs.",
          "Export pure 0 0 0 1 setcmykcolor K100 PostScript EPS vectors with Error Correction Level Q (25% damage recovery) for curved battery housings.",
          "Gate BMS pinouts, cell part numbers, and Torx disassembly sequences behind EU VIES VAT validation for independent bicycle repair workshops.",
        ],
      },
      {
        heading: "Two-Stage Pre-CNY Print Lock Workflow for Agile Micro-Mobility Brands",
        paragraphs: [
          "Waiting on accredited lab carbon-footprint or recycled cobalt test PDFs should never halt carton printing. With SiteReady AI's $79 Pre-CNY CMYK K100 QR Lock (/eu-battery?lock_mode=pre_cny), SMB brands reserve their canonical /01/{gtin14}/21/{serial} route and hand verified K100 vectors to the print house today.",
          "While containers are at sea, unfinalized delegated metrics remain truthfully null with missing_reason ('Pending EU Delegated Format'). Once lab PDFs arrive, 100% of the $79 fee credits toward the $499/yr Single plan ($420/yr net) or $1,499/yr Pro multi-SKU suite ($1,420/yr net), plus your team can audit German storefront BFSG readiness via /eu-battery/tools/bfsg-statement-generator.",
        ],
        checklist: [
          "Lock GS1 route + CMYK K100 die-line proof for $79 at /eu-battery?lock_mode=pre_cny before factory cutoff.",
          "Download the standalone Cloudflare Worker .zip Self-Custody Escape Hatch snapshot for internal 10-year archival governance.",
          "Publish German BFSG § 14 Barrierefreiheitserklärung on your Shopify or WooCommerce D2C shop before seasonal campaigns.",
        ],
      },
    ],
    faqs: [
      {
        question: "Does a 36V 10Ah (360 Wh) folding E-bike battery really need a full EU Battery Passport?",
        answer:
          "Yes. Article 77(1) of Regulation (EU) 2023/1542 mandates a Digital Battery Passport for all LMT batteries from 2027-02-18 with zero minimum kWh threshold. The >2 kWh threshold applies only to industrial batteries, not LMT E-bike or E-scooter traction packs.",
      },
      {
        question: "Who is allowed to view our E-bike BMS schematics and cell supplier BOM?",
        answer:
          "Under Annex XIII Part B, detailed composition BOM, spare-part numbers, and disassembly instructions are restricted to persons with a legitimate interest (independent repairers, remanufacturers, and recyclers). SiteReady AI enforces this via EU VIES VAT verification and RBAC magic links rather than exposing trade secrets publicly.",
      },
      {
        question: "Does SiteReady AI act as our EU Authorized Representative or Economic Operator?",
        answer:
          "No. SiteReady AI is strictly a technical compliance compiler and Western Europe (weur D1 / eu R2) edge mirror with BYOC CNAME and Worker .zip Escape Hatch export. The manufacturer or EU importer placing the E-bike battery on the market remains the statutory Economic Operator.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("en"),
    cta: buildCtaBundle("en"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "de/lmt-ebike-battery-passport-2027",
    slug: "lmt-ebike-battery-passport-2027",
    locale: "de",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: "LMT 36V/48V E-Bike & E-Scooter EU-Batteriepass 2027 Leitfaden (Art. 77 & Anhang XIII)",
    subtitle:
      "Seriennummerngenauer GS1 Digital Link & CMYK-K100-Druckleitfaden für mittelständische E-Bike-, Lastenrad- und Mikromobilitätsmarken im DACH- und EU-Markt.",
    regulatoryScope: "Verordnung (EU) 2023/1542 Art. 77, Art. 13 Abs. 6, Anhang VI & Anhang XIII",
    aboutTopics: [
      "Verordnung (EU) 2023/1542 Art. 77",
      "LMT E-Bike Digitaler Batteriepass",
      "GS1 Digital Link /01/{gtin14}/21/{serial}",
    ],
    citation_capsule_80w:
      "Gemäß Verordnung (EU) 2023/1542 Artikel 77 und Anhang XIII benötigt jede Traktionsbatterie für leichte Verkehrsmittel (LMT) — einschließlich 36V- und 48V-E-Bike- sowie E-Scooter-Akkus unter 2 kWh — ab dem 2027-02-18 beim Inverkehrbringen in der EU einen seriennummernbasierten digitalen Batteriepass. Akkugehäuse und Versandkarton erfordern einen reinen CMYK-K100-QR-Code (0 0 0 1, >= 12mm x 12mm) über GS1 Digital Link (/01/{gtin14}/21/{serial}) mit dreistufiger VIES-Werkstatt-Zugriffssteuerung.",
    structured_table: {
      caption: "Technische Pflichtparameter für LMT E-Bike-Batteriepässe nach VO (EU) 2023/1542",
      ariaLabel: "Gesetzliche und technische Parameter für den LMT E-Bike Batteriepass",
      columns: ["Prüfparameter", "Rechtsgrundlage", "Technische Umsetzung", "Stichtag"],
      rows: [
        [
          "Kapazitätsschwelle",
          "Art. 77 Abs. 1 LMT-Klasse",
          "Pflicht für ALLE LMT-Traktionsakkus unabhängig von der kWh-Größe (keine 2-kWh-Ausnahme für 36V/48V)",
          "2027-02-18",
        ],
        [
          "GS1 Digital Link Pfad",
          "Art. 77 Abs. 3 & ISO/IEC 15459",
          "Einzelserien-URI /01/{gtin14}/21/{serial} über eigene BYOC-Subdomain (z. B. id.ihremarke.de)",
          "2027-02-18",
        ],
        [
          "Druckvorstufe & Laser-QR",
          "ISO/IEC 18004 Fehlerkorrektur Q",
          "Reines Einplatten-Schwarz CMYK K100 (0 0 0 1 setcmykcolor) EPS/PDF, >= 12mm x 12mm + 4 Module Ruhezone",
          "Vor Kartondruck",
        ],
        [
          "3-Stufen-RBAC-Zugriff",
          "Anhang XIII Teil A, B & C",
          "PUBLIC Basisdaten, VIES-geprüfter LEGITIMATE_INTEREST Werkstatt-Demontagezugang, AUTHORITY Prüfarchiv",
          "2027-02-18",
        ],
        [
          "DSGVO Cookie-Isolation",
          "DSGVO & Dokumenten-Ausnahme",
          "Null Tracking-Skripte, null Set-Cookie-Header und keine externen Webfonts unter /01/*",
          "Sofort aktiv",
        ],
      ],
    },
    sections: [
      {
        heading: "Warum 36V/48V E-Bike-Akkus unter 2 kWh keine Gerätebatterie-Ausnahme erhalten",
        paragraphs: [
          "Viele mittelständische E-Bike-Hersteller und D2C-Importeure verwechseln 500-Wh- oder 720-Wh-Rahmenakkus mit tragbaren Gerätebatterien. Die EU-Batterieverordnung (EU) 2023/1542 definiert Traktionsbatterien für leichte Verkehrsmittel (LMT bis 25 kg Eigengewicht) jedoch als eigene Kategorie.",
          "Ab dem 2027-02-18 unterliegt jeder in der EU erstmals bereitgestellte LMT-Akku ohne kWh-Untergrenze der vollen Batteriepass-Pflicht nach Art. 77 (/01/{gtin14}/21/{serial}). Da Kartonagen, Typenschilder und Seefracht-Vorläufe nach Hamburg oder Rotterdam 4 bis 6 Monate vorab geschlossen werden, muss die GS1-URI bereits vor Fertigstellung letzter Laborberichte druckfest feststehen.",
        ],
        checklist: [
          "Prüfen Sie GTIN-13/14 Modulo-10 Prüfziffern und Mindestdruckmaße (>= 12mm x 12mm) kostenfrei unter /eu-battery/tools/gs1-battery-qr-checker.",
          "Binden Sie Ihre eigene Subdomain per BYOC CNAME (etwa id.radmarke.de), um dauerhafte Domain-Unabhängigkeit zu sichern.",
          "Übergeben Sie ausschließlich reine 0 0 0 1 setcmykcolor K100-Vektoren an das Druckhaus, damit Vierfarb-Passerfehler auf Wellpappe ausgeschlossen sind.",
          "Schützen Sie BMS-Schaltpläne, Ersatzteilnummern und Demontageschritte durch die EU-VIES-USt-IdNr.-Prüfung für freie Fahrradwerkstätten.",
        ],
      },
      {
        heading: "Zweistufiger $79 Pre-Shipment QR-Lock vor dem Produktionsfenster",
        paragraphs: [
          "Mit dem $79 Pre-Shipment CMYK K100 QR-Lock (/eu-battery?lock_mode=pre_cny) sichern Sie sofort die GS1-Route samt druckfertigem EPS/PDF-Paket. Noch ausstehende delegierte CO2-Fußabdruckwerte bleiben regelkonform null mit missing_reason ('Pending EU Delegated Format') statt geschätzter Platzhalter.",
          "Sobald die akkreditierten Prüfberichte vorliegen, werden die $79 zu 100 % auf den Single-Tarif ($420/Jahr netto statt $499) oder Pro-Tarif ($1.420/Jahr netto statt $1.499) angerechnet. Ergänzend erstellen Sie Ihre Pflichtangaben für den deutschen Webshop über /eu-battery/tools/bfsg-statement-generator.",
        ],
        checklist: [
          "GS1-Pfad und CMYK-K100-Vektoren für $79 unter /eu-battery?lock_mode=pre_cny vor Druckfreigabe reservieren.",
          "Eigenständigen Cloudflare-Worker-.zip-Escape-Hatch als Self-Custody-Backup exportieren.",
          "Deutsche Barrierefreiheitserklärung nach § 14 BFSG für den D2C-Onlineshop hinterlegen.",
        ],
      },
    ],
    faqs: [
      {
        question: "Braucht auch ein kleiner 36V 10,4Ah (374 Wh) E-Bike-Zusatzakku ab Februar 2027 einen Batteriepass?",
        answer:
          "Ja. Art. 77 Abs. 1 der Verordnung (EU) 2023/1542 erfasst sämtliche LMT-Batterien ab dem 2027-02-18 unabhängig von ihrer Kapazität. Die 2-kWh-Schwelle gilt ausschließlich für Industriebatterien, nicht für E-Bike- oder E-Scooter-Antriebsbatterien.",
      },
      {
        question: "Wie greifen unabhängige Zweiradwerkstätten auf Ersatzteil- und Demontagedaten zu?",
        answer:
          "Über die Zugriffsstufe LEGITIMATE_INTEREST (Anhang XIII Teil B): Freie Werkstätten weisen ihr berechtigtes Interesse über eine gültige EU-USt-IdNr. (VIES-Abfrage) nach und erhalten gezielten Zugriff auf Demontagesequenzen und BMS-Teilenummern.",
      },
      {
        question: "Übernimmt SiteReady AI die Rolle des gesetzlichen EU-Wirtschaftsakteurs?",
        answer:
          "Nein. SiteReady AI ist ein reiner technischer Compliance-Compiler und EU-West-Edge-Mirror (weur D1 / eu R2) inklusive BYOC-CNAME und Worker-.zip-Escape-Hatch. Gesetzlicher Wirtschaftsakteur bleibt der Hersteller, Bevollmächtigte oder EU-Importeur.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("de"),
    cta: buildCtaBundle("de"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "zh/lmt-ebike-battery-passport-2027",
    slug: "lmt-ebike-battery-passport-2027",
    locale: "zh",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: "2027 欧盟 LMT 36V/48V 电助力自行车与滑板车电池护照实操指南（Art. 77 & Annex XIII）",
    subtitle:
      "面向出海德国及欧盟的中小 E-bike、货运电单车与微出行品牌的单品序列号级 GS1 Digital Link 与印刷级 CMYK K100 刀版工程手册。",
    regulatoryScope: "Regulation (EU) 2023/1542 Art. 77, Art. 13(6), Annex VI & Annex XIII",
    aboutTopics: [
      "Regulation (EU) 2023/1542 Art. 77",
      "LMT 电助力自行车数字电池护照",
      "GS1 Digital Link /01/{gtin14}/21/{serial}",
    ],
    citation_capsule_80w:
      "根据欧盟新电池法规 Regulation (EU) 2023/1542 第 77 条及附件 XIII，自 2027-02-18 起投放到欧盟市场的所有轻型交通工具（LMT）动力电池（含低于 2 kWh 的 36V/48V 电助力自行车与滑板车电池包）均须配备单品序列号级数字电池护照。电池外壳与外箱须印制纯黑 CMYK K100（0 0 0 1，尺寸 >= 12mm x 12mm）二维码，解析至 GS1 Digital Link（/01/{gtin14}/21/{serial}）并实施 VIES 维修商三级权限隔离。",
    structured_table: {
      caption: "欧盟 (EU) 2023/1542 LMT 电助力自行车电池护照法定与工程参数表",
      ariaLabel: "LMT 电助力自行车电池护照法定与印刷技术参数",
      columns: ["核心维度", "法规条款依据", "工程落地标准", "强制执行节点"],
      rows: [
        [
          "容量豁免门槛",
          "Art. 77(1) LMT 专项类别",
          "所有 LMT 轻型交通动力电池全量强制（无 2 kWh 豁免，36V/48V 几百瓦时电池包同样必做）",
          "2027-02-18",
        ],
        [
          "GS1 数字链接路径",
          "Art. 77(3) & ISO/IEC 15459",
          "一物一码路径 /01/{gtin14}/21/{serial}，强烈建议绑定品牌自有域名 BYOC CNAME（如 id.brand.de）",
          "2027-02-18",
        ],
        [
          "外箱与外壳打码",
          "ISO/IEC 18004 纠错等级 Q",
          "单黑版 CMYK K100（0 0 0 1 setcmykcolor）矢量 EPS/PDF，物理尺寸 >= 12mm x 12mm + 4 模块静区",
          "节前印箱封版前",
        ],
        [
          "三级权限 RBAC",
          "Annex XIII Part A / B / C",
          "PUBLIC 消费者公开层、欧盟 VIES 税号核验独立维修商拆解/BMS 层、AUTHORITY 市场监管层",
          "2027-02-18",
        ],
        [
          "法定无 Cookie 隔离",
          "GDPR 与客户合规文档红线",
          "/01/* 护照页面零追踪脚本、零 Set-Cookie 响应头、零第三方外部字体加载",
          "立即执行",
        ],
      ],
    },
    sections: [
      {
        heading: "避坑核心：为什么 0.5 kWh 的 36V/48V E-bike 电池包绝不能套用 2 kWh 豁免？",
        paragraphs: [
          "大量昆山、东莞与深圳出海车厂常误以为 36V 14Ah（504 Wh）或 48V 15Ah（720 Wh）下管电池包不足 2 kWh，只需做普通便携电池标签。事实上，Regulation (EU) 2023/1542 将重量不超过 25 kg 的轮式轻型交通工具（LMT）动力电池单独列管。",
          "依据第 77(1) 条，自 2027-02-18 起进入欧盟清关或销售的所有 LMT 电池不论容量大小，一律强制要求一物一码数字电池护照（/01/{gtin14}/21/{serial}）。考虑到彩盒刀版印刷、铝合金外壳镭雕以及中欧海运排期往往提前 4 至 6 个月锁定，必须在包装下厂前率先固化 GS1 路由与单黑矢量二维码。",
        ],
        checklist: [
          "使用免费工具 /eu-battery/tools/gs1-battery-qr-checker 校验 GTIN-13/14 Modulo-10 校验位与 >= 12mm 物理尺寸。",
          "配置品牌自有二级域名 BYOC CNAME（如 id.yourbike.de），彻底杜绝第三方服务商域名绑定风险。",
          "向包装厂交付纯正 0 0 0 1 setcmykcolor 单黑 K100 EPS/PDF 文件，避免四色黑套印不准导致鹿特丹/汉堡海关扫码失败。",
          "通过欧盟 VIES 增值税号网关保护电芯型号、BMS 接线图与拆解扭矩说明，仅对合规维修商开放。",
        ],
      },
      {
        heading: "$79 节前印刷锁码（100% 抵扣年费）：不等实验室报告也能按时印箱出货",
        paragraphs: [
          "实验室碳足迹或回收钴核查周期漫长，不应拖延春节前彩盒印刷与装柜船期。通过 SiteReady AI 的 $79 节前 CMYK K100 锁码方案（/eu-battery?lock_mode=pre_cny），品牌可在 10 分钟内锁定官方 GS1 路由并导出印刷厂直用矢量包；尚未定稿的指标如实保留 null（标注 Pending EU Delegated Format）。",
          "货物海运途中实验室报告补齐后，$79 全额 100% 抵扣年度套餐，Single 单品线仅需补差价 $420/年（原价 $499/年），Pro 多品线仅需补 $1,420/年（原价 $1,499/年）。同时可通过 /eu-battery/tools/bfsg-statement-generator 生成德国独立站必备的 § 14 BFSG 双语无障碍声明。",
        ],
        checklist: [
          "前往 /eu-battery?lock_mode=pre_cny 以 $79 锁定 GS1 路径与 CMYK K100 印刷矢量包。",
          "随时一键导出独立 Cloudflare Worker .zip 自托管逃生舱，掌握十年自主托管主动权。",
          "为 Shopify 或 WooCommerce 德国站部署原生 WCAG 2.2 AA 修复与 BFSG 法定无障碍声明。",
        ],
      },
    ],
    faqs: [
      {
        question: "容量只有 360 Wh 的折叠电单车副电池在 2027-02-18 后也需要完整电池护照吗？",
        answer:
          "是的。欧盟法规 (EU) 2023/1542 第 77(1) 条对所有 LMT 轻型交通电池均无最低千瓦时豁免门槛，2 kWh 门槛仅适用于工业与储能电池类别。",
      },
      {
        question: "电芯 BOM 与 BMS 拆解手册会公开暴露给竞争对手吗？",
        answer:
          "不会。依据附件 XIII 第 B 部分，拆解爆炸图、备件编号与详细 BOM 归入 LEGITIMATE_INTEREST 层级，需通过欧盟 VIES 有效税号及角色核验后方可查阅，普通消费者扫码仅能看到 PUBLIC 公开参数。",
      },
      {
        question: "SiteReady AI 是否承担欧盟法定经济运营商（Economic Operator）责任？",
        answer:
          "不承担。SiteReady AI 严格定位为技术合规编译器与西欧（weur D1 / eu R2）边缘镜像，支持 BYOC 自有域名与 .zip 逃生舱自托管；将电池投放欧盟市场的制造商或进口商仍为法定经济运营商。",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("zh"),
    cta: buildCtaBundle("zh"),
    updatedAt: DEFAULT_UPDATED_AT,
  },

  // =========================================================================
  // TOPIC 2: balcony-storage-over-2kwh-dpp-checklist (BATTERY_CATEGORY_PLAYBOOK)
  // =========================================================================
  {
    dbSlug: "en/balcony-storage-over-2kwh-dpp-checklist",
    slug: "balcony-storage-over-2kwh-dpp-checklist",
    locale: "en",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: ">2kWh Balcony & Home LiFePO4 Storage EU Battery Passport Checklist (Balkonkraftwerk-Speicher)",
    subtitle:
      "Article 77, Annex VI/XIII, VIES repairer disassembly RBAC, and truthful carbon-footprint reporting for SMB >2kWh residential LFP exporters.",
    regulatoryScope: "Regulation (EU) 2023/1542 Art. 77, Art. 7, Annex VI & Annex XIII",
    aboutTopics: [
      "Regulation (EU) 2023/1542 >2kWh Industrial & Home Storage",
      "Balkonkraftwerk-Speicher LiFePO4 Battery Passport",
      "VIES Legitimate-Interest Repairer Gate",
    ],
    citation_capsule_80w:
      "Stationary balcony and residential LiFePO4 energy storage systems exceeding 2 kWh (such as 2.048 kWh, 2.56 kWh, and 5.12 kWh 48V/51.2V packs) fall under Regulation (EU) 2023/1542 Article 77 industrial battery rules requiring an item-level Digital Battery Passport by 2027-02-18. Compliant units require a CMYK K100 GS1 QR (/01/{gtin14}/21/{serial}), VIES-gated disassembly manuals, Western Europe cookie-free hosting, and truthful null ('Pending EU Delegated Format') flags wherever delegated carbon methodologies remain unfinalized.",
    structured_table: {
      caption: ">2kWh Balcony & Residential LiFePO4 Storage Annex XIII Readiness Checklist",
      ariaLabel: "Balcony Storage Over 2kWh EU Battery Passport Statutory Checklist",
      columns: ["Compliance Pillar", "EU 2023/1542 Requirement", "Required Data / Edge Behavior", "Verification Rule"],
      rows: [
        [
          "Threshold & Identifier",
          "Art. 77(1) Industrial >2 kWh",
          "2.048 kWh+ stackable & all-in-one LFP blocks use item-level /01/{gtin14}/21/{serial}",
          "GS1 Modulo-10 valid GTIN-14",
        ],
        [
          "Public Chemistry & Cycle Spec",
          "Annex XIII Part A (Public)",
          "LiFePO4 cathode, kWh capacity, round-trip efficiency, IEC 62619 cycle life & capacity retention %",
          "Operator-confirmed lab sheet",
        ],
        [
          "Carbon Footprint Truth Rule",
          "Art. 7 & Delegated Acts",
          "Verified ISO 14067 kg CO2e/kWh OR null with missing_reason: 'Pending EU Delegated Format'",
          "Zero fabricated carbon scores",
        ],
        [
          "Repairer Disassembly Gate",
          "Annex XIII Part B (RBAC)",
          "Prismatic cell replacement steps, BMS harness SKU & safety isolation gated via EU VIES VAT check",
          "24h degraded VIES fallback",
        ],
        [
          "EU Data Residency & Exit",
          "Art. 77–78 Open Interoperability",
          "Cloudflare Western Europe (weur D1 / eu R2) + BYOC CNAME + standalone Worker .zip Escape Hatch",
          "Zero vendor domain lock-in",
        ],
      ],
    },
    sections: [
      {
        heading: "Why 2.048 kWh Balcony Storage Packs Cross Directly Into Article 77 Full DPP",
        paragraphs: [
          "German Balkonkraftwerk-Speicher buyers overwhelmingly choose 2.048 kWh to 10.24 kWh modular 51.2V LiFePO4 expansion blocks. The moment nominal energy exceeds 2.00 kWh, the unit crosses into the >2 kWh industrial battery scope under Regulation (EU) 2023/1542 Article 77—requiring per-serial traceability (/01/{gtin14}/21/{serial}) from 2027-02-18.",
          "Crucially, European market surveillance authorities penalize fabricated environmental claims far more severely than documented transitional gaps. If an accredited delegated carbon-footprint calculation format is still pending for your stationary storage sub-category, SiteReady AI keeps carbon_footprint_kg_co2e_per_kwh strictly null with missing_reason set to 'Pending EU Delegated Format'.",
        ],
        checklist: [
          "Audit every modular base unit and expansion brick GTIN check digit at /eu-battery/tools/gs1-battery-qr-checker.",
          "Publish verified IEC 62619 cycle-life test conditions (e.g. 6,000 cycles @ 25°C, 80% DoD) and extinguishing agents (water mist / CO2 cooling).",
          "Keep unverified carbon footprint or recycled lithium metrics strictly null ('Pending EU Delegated Format') until lab sign-off.",
          "Configure EU VIES VAT gating so German electrical contractors can retrieve BMS and fuse replacement manuals without public BOM exposure.",
        ],
      },
      {
        heading: "Pre-Shipment Carton Lock + German Payback Calculator Distribution",
        paragraphs: [
          "Lock your 0 0 0 1 setcmykcolor K100 QR artwork on outer heavy-duty UN3480 dangerous-goods cartons for $79 (/eu-battery?lock_mode=pre_cny) before vessel booking, then credit 100% toward Single ($420/yr net) or Pro ($1,420/yr net).",
          "For D2C balcony-storage brands targeting German homeowners, upgrading to Pro also syndicates your operator-confirmed kWh, cycle-life, and verified DPP URL into getecoback.com's objective EUR/kWh payback hub—while /eu-battery/tools/bfsg-statement-generator prepares your shop's § 14 BFSG accessibility statement.",
        ],
        checklist: [
          "Reserve UN3480 outer-carton CMYK K100 vectors for $79 at /eu-battery?lock_mode=pre_cny.",
          "Verify German D2C storefront WCAG 2.2 AA & BFSG § 14 statement coverage at /eu-battery/tools/bfsg-statement-generator.",
          "Opt into verified EcoBack DE technical feed syndication on Pro once Annex XIII fields are operator-confirmed.",
        ],
      },
    ],
    faqs: [
      {
        question: "What if our 2.56 kWh balcony battery does not have a finalized EU delegated carbon footprint score yet?",
        answer:
          "Never invent or estimate a kg CO2e/kWh number. SiteReady AI enforces strict truthfulness: unfinalized metrics remain null with missing_reason ('Pending EU Delegated Format'), and can be updated over-the-air once your accredited laboratory issues the report—without reprinting a single carton QR.",
      },
      {
        question: "Do modular add-on battery bricks (>2 kWh each) need their own GTIN and serial QR?",
        answer:
          "Yes. Each standalone >2 kWh battery module placed on the EU market as an individual SKU requires its own GTIN-14 and item-level serial Digital Link (/01/{gtin14}/21/{serial}). Multi-SKU brands use the Pro tier (up to 15 model lines) to manage base units and expansion packs together.",
      },
      {
        question: "How are /01/* Battery Passport pages kept compliant with German GDPR rules?",
        answer:
          "Every statutory /01/* customer compliance document renders through an isolated root layout with zero analytics scripts, zero Set-Cookie headers, and zero external font requests, hosted in Cloudflare's Western Europe (weur / eu) jurisdiction.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("en"),
    cta: buildCtaBundle("en"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "de/balcony-storage-over-2kwh-dpp-checklist",
    slug: "balcony-storage-over-2kwh-dpp-checklist",
    locale: "de",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: ">2kWh Balkonkraftwerk-Speicher & Heimspeicher EU-Batteriepass Checkliste (LiFePO4)",
    subtitle:
      "Art. 77, Anhang VI/XIII, VIES-Fachbetriebszugang und wahrheitsgemäße CO2-Deklaration für mittelständische >2kWh LFP-Speichermarken.",
    regulatoryScope: "Verordnung (EU) 2023/1542 Art. 77, Art. 7, Anhang VI & Anhang XIII",
    aboutTopics: [
      "Verordnung (EU) 2023/1542 >2kWh Heimspeicher",
      "Balkonkraftwerk-Speicher Digitaler Batteriepass",
      "VIES-Reparaturzugang Anhang XIII",
    ],
    citation_capsule_80w:
      "Stationäre Balkonkraftwerk- und Heimspeicher auf LiFePO4-Basis über 2 kWh Nennkapazität (etwa 2,048 kWh, 2,56 kWh und 5,12 kWh 48V/51,2V-Module) fallen unter Artikel 77 der Verordnung (EU) 2023/1542 und benötigen ab dem 2027-02-18 einen seriennummerngenauen digitalen Batteriepass. Pflicht sind ein CMYK-K100-GS1-QR (/01/{gtin14}/21/{serial}), VIES-geschützte Demontageanleitungen, cookie-freies EU-West-Hosting sowie ehrliche null-Kennzeichnungen ('Pending EU Delegated Format') bei noch offenen delegierten CO2-Berechnungsnormen.",
    structured_table: {
      caption: "Pflicht-Checkliste nach Anhang XIII für >2kWh Balkon- und Heimspeicher",
      ariaLabel: "EU-Batteriepass Checkliste für Balkonkraftwerk-Speicher über 2 kWh",
      columns: ["Prüfbereich", "Vorgabe VO (EU) 2023/1542", "Erforderliche Daten & Architektur", "Nachweisregel"],
      rows: [
        [
          "Schwellenwert & URI",
          "Art. 77 Abs. 1 Industrie >2 kWh",
          "Ab 2,048 kWh modulare LFP-Blöcke mit Einzelserien-Pfad /01/{gtin14}/21/{serial}",
          "Gültige GS1 Mod-10 GTIN-14",
        ],
        [
          "Öffentliche Zell- & Zyklendaten",
          "Anhang XIII Teil A (PUBLIC)",
          "LiFePO4-Chemie, nutzbare kWh, Wirkungsgrad, IEC-62619-Zyklenzahl & Restkapazität %",
          "Freigegebenes Prüfprotokoll",
        ],
        [
          "CO2-Wahrheitspflicht",
          "Art. 7 & Delegierte Rechtsakte",
          "Verifizierter ISO-14067-Wert ODER null mit missing_reason: 'Pending EU Delegated Format'",
          "Keinerlei Schätzwerte erlaubt",
        ],
        [
          "VIES-Fachbetriebs-Gate",
          "Anhang XIII Teil B (RBAC)",
          "Zelltausch, BMS-Ersatzteilnummern & Freischaltsequenz nur nach EU-VIES-USt-IdNr.-Prüfung",
          "24h Notfall-Magic-Link bei VIES-Ausfall",
        ],
        [
          "EU-Datenhaltung & Exit",
          "Art. 77–78 Offene Standards",
          "Cloudflare Westeuropa (weur D1 / eu R2) + BYOC CNAME + eigenständiger Worker-.zip-Export",
          "Kein Vendor-Lock-in",
        ],
      ],
    },
    sections: [
      {
        heading: "Ab 2,048 kWh greift die volle Einzelserien-Batteriepasspflicht nach Art. 77",
        paragraphs: [
          "Im deutschen Photovoltaik- und Balkonspeichermarkt liegen nahezu alle gängigen 48V/51,2V-LiFePO4-Speicherblöcke zwischen 2,048 kWh und 10,24 kWh. Sobald die Nennenergie 2,00 kWh überschreitet, verlangt Art. 77 der Verordnung (EU) 2023/1542 ab dem 2027-02-18 einen individuellen Batteriepass je Seriennummer (/01/{gtin14}/21/{serial}).",
          "Entscheidend für die Marktüberwachung: Erfundene CO2- oder Recyclingquoten führen zu unmittelbaren Beanstandungen. Liegt das delegierte EU-Berechnungsformat oder das endgültige Laborzertifikat beim Kartondruck noch nicht vor, belässt SiteReady AI das Feld strikt auf null mit dem Grund 'Pending EU Delegated Format'.",
        ],
        checklist: [
          "GTIN-14 Prüfziffern für Basisgerät und Erweiterungsmodule unter /eu-battery/tools/gs1-battery-qr-checker validieren.",
          "IEC-62619-Referenzzyklen, Löschmittel (Wassernebel / CO2-Kühlung) und BattG-Rücknahmehinweise im PUBLIC-Profil pflegen.",
          "Offene CO2-Fußabdruckwerte wahrheitsgemäß als null ('Pending EU Delegated Format') führen, bis das Laborprotokoll vorliegt.",
          "VIES-USt-IdNr.-Zugang für Elektrofachbetriebe aktivieren, um BMS- und Sicherungsersatzteile geschützt bereitzustellen.",
        ],
      },
      {
        heading: "UN3480-Kartondruck vorab sichern & Sichtbarkeit im deutschen Amortisationsrechner",
        paragraphs: [
          "Sichern Sie Ihre 0 0 0 1 setcmykcolor CMYK-K100-Druckdaten für UN3480-Gefahrgutkartons vor Verschiffung für einmalig $79 (/eu-battery?lock_mode=pre_cny) und rechnen Sie den Betrag später zu 100 % auf Single ($420/Jahr netto) oder Pro ($1.420/Jahr netto) an.",
          "Verifizierte Pro-Modelle mittelständischer Marken werden zudem objektiv nach EUR/kWh sortiert in den deutschen Amortisationsrechner auf getecoback.com eingespeist. Für Ihren eigenen D2C-Webshop generiert /eu-battery/tools/bfsg-statement-generator sofort den Entwurf Ihrer § 14 BFSG Barrierefreiheitserklärung.",
        ],
        checklist: [
          "UN3480-Kartondruckvektoren (CMYK K100) für $79 unter /eu-battery?lock_mode=pre_cny fixieren.",
          "BFSG § 14 Barrierefreiheitserklärung für den deutschen Shop unter /eu-battery/tools/bfsg-statement-generator prüfen.",
          "Nach Laborfreigabe auf Single ($420/Jahr netto) oder Pro ($1.420/Jahr netto inkl. EcoBack-DE-Feed) upgraden.",
        ],
      },
    ],
    faqs: [
      {
        question: "Was tragen wir ein, wenn der delegierte EU-Rechtsakt zur CO2-Berechnung für Heimspeicher noch aussteht?",
        answer:
          "Keinesfalls Schätzwerte eintragen. SiteReady AI speichert das Feld gesetzeskonform als null mit missing_reason ('Pending EU Delegated Format'). Sobald Ihr akkreditiertes Prüflabor den Bericht liefert, aktualisieren Sie den Datensatz digital, während der gedruckte Karton-QR unverändert gültig bleibt.",
      },
      {
        question: "Benötigt jedes stapelbare 2,56-kWh-Erweiterungsmodul einen eigenen GS1-QR-Code?",
        answer:
          "Ja. Jedes einzeln in Verkehr gebrachte Speichermodul über 2 kWh benötigt eine eigene GTIN-14 und Seriennummer (/01/{gtin14}/21/{serial}). Im Pro-Tarif verwalten Sie bis zu 15 Modelllinien inklusive Basis- und Zusatzmodulen.",
      },
      {
        question: "Setzt die Batteriepass-Seite unter /01/* Tracking-Cookies bei Endkunden?",
        answer:
          "Nein. Alle gesetzlichen /01/*-Nachweisdokumente laufen in einem isolierten Layout ohne GA4-Skripte, ohne Set-Cookie-Header und ohne externe Schriftarten auf westeuropäischen Cloudflare-Knoten (weur / eu).",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("de"),
    cta: buildCtaBundle("de"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "zh/balcony-storage-over-2kwh-dpp-checklist",
    slug: "balcony-storage-over-2kwh-dpp-checklist",
    locale: "zh",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: ">2kWh 阳台储能与户用磷酸铁锂（Balkonkraftwerk-Speicher）欧盟电池护照核查清单",
    subtitle:
      "面向出海德国与欧盟中小储能品牌的 Art. 77 一物一码、VIES 维修商拆解权限及碳足迹真实性合规指南。",
    regulatoryScope: "Regulation (EU) 2023/1542 Art. 77, Art. 7, Annex VI & Annex XIII",
    aboutTopics: [
      "Regulation (EU) 2023/1542 >2kWh 阳台与户用储能",
      "Balkonkraftwerk-Speicher LiFePO4 数字电池护照",
      "欧盟 VIES 税号维修商权限门控",
    ],
    citation_capsule_80w:
      "额定能量超过 2 kWh 的阳台光伏储能与户用磷酸铁锂（LiFePO4）电池系统（如 2.048 kWh、2.56 kWh 及 5.12 kWh 48V/51.2V 堆叠模块）受欧盟法规 Regulation (EU) 2023/1542 第 77 条工业电池条款管辖，须在 2027-02-18 前具备单品序列号级数字电池护照。合规出货须印制 CMYK K100 GS1 二维码（/01/{gtin14}/21/{serial}）、配置 VIES 维修商拆解门控、采用西欧无 Cookie 托管，并对未定稿碳足迹如实标注 null（Pending EU Delegated Format）。",
    structured_table: {
      caption: ">2kWh 阳台储能与户用 LiFePO4 电池附件 XIII 合规核查矩阵",
      ariaLabel: "大于 2kWh 阳台储能欧盟电池护照法定核查表",
      columns: ["核查模块", "欧盟 2023/1542 法规要求", "必填数据与边缘架构行为", "验收红线"],
      rows: [
        [
          "容量界限与路由",
          "Art. 77(1) >2 kWh 工业/储能类",
          "2.048 kWh 及以上一体机与堆叠扩容包均须一物一码 /01/{gtin14}/21/{serial}",
          "GS1 Modulo-10 14 位校验通过",
        ],
        [
          "公开电化学与寿命",
          "Annex XIII Part A (PUBLIC)",
          "LiFePO4 体系、额定 kWh、往返效率、IEC 62619 循环寿命次数与容量保持率 %",
          "须经运营方确认实验室数据",
        ],
        [
          "碳足迹真实性红线",
          "Art. 7 与授权法案过渡期",
          "填写已认证 ISO 14067 数值，或严格保持 null 并标注 Pending EU Delegated Format",
          "严禁编造或估算碳排分值",
        ],
        [
          "VIES 维修商门控",
          "Annex XIII Part B (RBAC)",
          "方形铝壳电芯更换步骤、BMS 线束料号与高压断电规程仅对欧盟 VIES 有效税号开放",
          "支持 VIES 宕机 24h 临时降级授权",
        ],
        [
          "欧盟驻留与自托管",
          "Art. 77–78 开放互操作标准",
          "Cloudflare 西欧节点（weur D1 / eu R2）+ BYOC CNAME + 独立 Worker .zip 逃生舱",
          "零平台域名锁死风险",
        ],
      ],
    },
    sections: [
      {
        heading: "为什么 2.048 kWh 阳台储能扩容包直接触发 Art. 77 全量电池护照？",
        paragraphs: [
          "德国主流阳台光伏储能（Balkonkraftwerk-Speicher）单模块容量普遍设计为 2.048 kWh、2.56 kWh 或 5.12 kWh。只要标称能量超过 2.00 kWh，即刻划入 Regulation (EU) 2023/1542 第 77 条 >2 kWh 工业电池监管范畴，自 2027-02-18 起必须为每一台出厂设备绑定唯一序列号护照（/01/{gtin14}/21/{serial}）。",
          "需要高度警惕的是：欧盟市场监管机构对虚假环保数据的处罚远重于过渡期缺项说明。若某细分储能品类的欧盟碳足迹核算细则或实验室终稿尚未签发，SiteReady AI 严格将字段置为 null 并注明 'Pending EU Delegated Format'，绝不伪造任何实验室指标。",
        ],
        checklist: [
          "在 /eu-battery/tools/gs1-battery-qr-checker 逐一核验主机与 2.048 kWh+ 扩容砖的 GTIN 校验位。",
          "完整录入 IEC 62619 循环测试条件、推荐灭火剂（水雾 / CO2 降温）及德国 BattG 回收指引。",
          "未取得认证报告的碳足迹与再生锂比例保持 null（Pending EU Delegated Format），待报告出炉后云端热更新。",
          "启用欧盟 VIES 增值税号核验，确保德国持证电工可查阅 BMS 备件目录而不向公众泄露核心 BOM。",
        ],
      },
      {
        heading: "UN3480 危包箱提前锁码 + 德国 EcoBack 电价回本计算器导流权益",
        paragraphs: [
          "储能电池外箱属于 UN3480 危险品瓦楞纸箱，改版重印成本极高。通过 $79 节前印刷锁码（/eu-battery?lock_mode=pre_cny）即可生成 0 0 0 1 setcmykcolor 纯黑 K100 刀版矢量文件先行印箱发运，后续 100% 全额抵扣 Single（净付 $420/年）或 Pro（净付 $1,420/年）。",
          "选购 Pro 套餐并通过真实参数核验的中小阳台储能品牌，还可自动同步至德国 getecoback.com 光伏储能回本计算器展示客观 EUR/kWh 性价比与“EU-DPP 已核验”标识；独立站团队亦可用 /eu-battery/tools/bfsg-statement-generator 一键建立 § 14 BFSG 合规声明。",
        ],
        checklist: [
          "在 /eu-battery?lock_mode=pre_cny 以 $79 锁定 UN3480 外箱 CMYK K100 矢量二维码。",
          "使用 /eu-battery/tools/bfsg-statement-generator 检查德国 D2C 独立站 BFSG 无障碍声明。",
          "实验室数据确认后升级至 Pro（净补 $1,420/年），开启 getecoback.com 德国精准买家计算器同步。",
        ],
      },
    ],
    faqs: [
      {
        question: "如果 2.56 kWh 阳台储能在印箱时还没有拿到最终欧盟碳足迹报告怎么办？",
        answer:
          "严禁填写估算值。先通过 $79 锁码固定物理二维码下厂印箱，系统在云端将该字段规范标记为 null（Pending EU Delegated Format）；等货物海运到港前实验室出具正式报告，直接在后台热更新即可，外箱二维码无需重印。",
      },
      {
        question: "可堆叠的 2.56 kWh 独立扩容电池包需要单独申请 GTIN 吗？",
        answer:
          "需要。凡作为独立商品 SKU 投放欧盟市场且容量 >2 kWh 的扩容模块，均须拥有独立 GTIN-14 与序列号链接（/01/{gtin14}/21/{serial}）。Pro 套餐支持多达 15 条产品线统一管理。",
      },
      {
        question: "德国买家扫描机身 /01/* 二维码会触发营销 Cookie 吗？",
        answer:
          "绝对不会。所有 /01/* 法定电池护照路由均运行在隔离的无 Cookie 根布局下，零统计追踪脚本、零 Set-Cookie、零外部字体请求，数据存储在欧盟西欧（weur / eu）节点。",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("zh"),
    cta: buildCtaBundle("zh"),
    updatedAt: DEFAULT_UPDATED_AT,
  },

  // =========================================================================
  // TOPIC 3: portable-power-under-2kwh-art13-qr-guide (BATTERY_CATEGORY_PLAYBOOK)
  // =========================================================================
  {
    dbSlug: "en/portable-power-under-2kwh-art13-qr-guide",
    slug: "portable-power-under-2kwh-art13-qr-guide",
    locale: "en",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: "<=2kWh Portable Power Station Art. 13(6) Batch QR & CMYK K100 Packaging Guide",
    subtitle:
      "How SMB camping power, jump-starter, and <=2kWh portable battery brands implement GS1 AI(10) batch QRs (/01/{gtin14}/10/{batch}) without paying for overkill enterprise software.",
    regulatoryScope: "Regulation (EU) 2023/1542 Art. 13(6), Art. 38 & Annex VI Part C",
    aboutTopics: [
      "Regulation (EU) 2023/1542 Art. 13(6) Batch QR",
      "GS1 Digital Link /01/{gtin14}/10/{batch}",
      "CMYK K100 0 0 0 1 Packaging Pre-Press",
    ],
    citation_capsule_80w:
      "Portable batteries and compact power stations rated <= 2 kWh (excluding LMT traction packs) are exempt from Article 77 item-serial Battery Passports, yet Regulation (EU) 2023/1542 Article 13(6) and Annex VI Part C require a visible QR code on every unit by 2027-02-18. Compliant packaging uses a batch-level GS1 Digital Link (/01/{gtin14}/10/{batch}) printed in pure CMYK K100 (0 0 0 1, >= 12mm x 12mm) resolving to Annex VI Part A chemistry, hazardous-substance, extinguishing, and EU DoC disclosures.",
    structured_table: {
      caption: "Art. 13(6) <=2kWh Portable Battery Batch QR vs. Art. 77 Item DPP Engineering Matrix",
      ariaLabel: "Portable Battery Under 2kWh Article 13 Batch QR Specification Table",
      columns: ["Specification", "<=2kWh Portable (Non-LMT)", "LMT or >2kWh Storage", "Packaging Pre-Press Rule"],
      rows: [
        [
          "Statutory Mandate",
          "Art. 13(6) & Annex VI Part C Smart Label QR",
          "Art. 77 & Annex XIII Full Digital Battery Passport",
          "Effective 2027-02-18 across EU-27",
        ],
        [
          "GS1 Digital Link Path",
          "Batch-level /01/{gtin14}/10/{batch} (AI 10)",
          "Serial-level /01/{gtin14}/21/{serial} (AI 21)",
          "RFC 3986 encoded GS1 Charset 82 (1..20 chars)",
        ],
        [
          "Mandatory Public Payload",
          "Capacity, chemistry, Hg/Cd/Pb, extinguishing agent, CRMs >0.1%, WEEE & CE DoC",
          "All Annex VI fields + carbon class, recycled shares, cycle retention & VIES RBAC",
          "Cookie-free, high-contrast WCAG 2.2 AA view",
        ],
        [
          "Ink & Plate Separation",
          "Pure black plate 0 0 0 1 setcmykcolor (C=0 M=0 Y=0 K=100%)",
          "Pure black plate 0 0 0 1 setcmykcolor (C=0 M=0 Y=0 K=100%)",
          "Never use RGB rich-black (C75 M68 Y67 K90)",
        ],
        [
          "Minimum Physical Size",
          ">= 12mm x 12mm symbol + 4-module quiet zone",
          ">= 12mm x 12mm symbol + 4-module quiet zone",
          "Targets ISO/IEC 15415 Grade B or higher",
        ],
      ],
    },
    sections: [
      {
        heading: "Art. 13(6) vs. Art. 77: Right-Sizing Compliance for <=2kWh Portable SKUs",
        paragraphs: [
          "If your brand exports 300 Wh, 600 Wh, or 1,500 Wh portable camping power stations, photographic battery grips, or cordless tool packs (<= 2 kWh and not propelling a wheeled LMT vehicle), you do NOT need per-unit serial laser tracking under Article 77. Overpaying $15,000+/yr for enterprise serialization software wastes margin.",
          "However, Article 13(6) still mandates that by 2027-02-18 every portable battery bear a high-contrast QR code providing machine-readable access to Annex VI Part A labeling disclosures, critical raw materials (>0.1% w/w), separate collection symbols, and the EU Declaration of Conformity. Using GS1 AI(10) batch routing (/01/{gtin14}/10/{batch}) lets one pre-printed master carton artwork serve an entire production lot cleanly.",
        ],
        checklist: [
          "Select BATCH_QR mode in /eu-battery/tools/gs1-battery-qr-checker to validate your GTIN-14 and AI(10) lot code (e.g. LOT-2027-Q1).",
          "Prepare CE EU Declaration of Conformity PDF, extinguishing agent notice, and German Stiftung ear / BattG return instructions.",
          "Ensure physical symbol dimensions measure at least 12mm x 12mm (15mm–18mm recommended on glossy retail sleeves) with a clear 4-module white border.",
          "Verify your retail storefront meets German BFSG accessibility rules using /eu-battery/tools/bfsg-statement-generator.",
        ],
      },
      {
        heading: "Why RGB Rich-Black Fails Flexo Carton Presses (and Why 0 0 0 1 CMYK Wins)",
        paragraphs: [
          "Standard online QR generators output sRGB PNGs. When a Shenzhen or Ningbo packaging house converts sRGB black into CMYK four-color rich black (C75 M68 Y67 K90), even a 0.15 mm flexographic plate shift blurs module edges on corrugated Kraft board—causing handheld customs scanners to fail ISO/IEC 15415 contrast checks.",
          "SiteReady AI's $79 Pre-CNY CMYK K100 QR Lock (/eu-battery?lock_mode=pre_cny) emits raw ASCII PostScript EPS and PDF vectors painted strictly with `0 0 0 1 setcmykcolor` so 100% of modules hit only the K black plate, and credits 100% toward your $420/yr net Single or $1,420/yr net Pro annual compliance plan.",
        ],
        checklist: [
          "Download and inspect a free sample K100 vector proof or lock your production GTIN for $79 at /eu-battery?lock_mode=pre_cny.",
          "Instruct your packaging pre-press engineer not to rasterize or convert the 0 0 0 1 EPS vector back to RGB.",
          "Bind your BYOC CNAME subdomain so batch QRs resolve under your own brand domain for the full product lifecycle.",
        ],
      },
    ],
    faqs: [
      {
        question: "Can a 1,024 Wh portable camping power station use a batch-level QR instead of individual serial numbers?",
        answer:
          "Yes. Because 1,024 Wh (1.024 kWh) is <= 2 kWh and is a portable power station rather than an LMT wheeled traction battery, it is governed by Article 13(6) & Annex VI Part C batch/model QR rules (/01/{gtin14}/10/{batch}) rather than Article 77 item-serial passports.",
      },
      {
        question: "Why must the QR code measure at least 12mm x 12mm with a 4-module quiet zone?",
        answer:
          "GS1 Digital Link URIs encode 45–65 characters, producing a 33x33 to 41x41 module matrix at Error Correction Level M/Q. Below 12mm on coated retail boxes or corrugated Kraft cartons, ink gain collapses quiet zones and drops smartphone and warehouse scanner legibility below ISO/IEC 15415 Grade B.",
      },
      {
        question: "Can we upgrade from BATCH_QR to ITEM_DPP if we launch a 2.5 kWh home backup battery later?",
        answer:
          "Yes. SiteReady AI supports both BATCH_QR (/01/{gtin14}/10/{batch}) and ITEM_DPP (/01/{gtin14}/21/{serial}) under the exact same BYOC CNAME domain and 100% $79 Lock credit structure.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("en"),
    cta: buildCtaBundle("en"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "de/portable-power-under-2kwh-art13-qr-guide",
    slug: "portable-power-under-2kwh-art13-qr-guide",
    locale: "de",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: "<=2kWh Tragbare Powerstations: Art. 13 Abs. 6 Chargen-QR & CMYK-K100 Verpackungsleitfaden",
    subtitle:
      "So setzen mittelständische Anbieter von <=2kWh Powerstations, Werkzeug- und Outdoor-Akkus den GS1-AI(10)-Chargen-QR (/01/{gtin14}/10/{batch}) kosteneffizient um.",
    regulatoryScope: "Verordnung (EU) 2023/1542 Art. 13 Abs. 6, Art. 38 & Anhang VI Teil C",
    aboutTopics: [
      "Verordnung (EU) 2023/1542 Art. 13 Abs. 6 QR-Kennzeichnung",
      "GS1 Digital Link /01/{gtin14}/10/{batch}",
      "CMYK K100 0 0 0 1 Verpackungsdruck",
    ],
    citation_capsule_80w:
      "Tragbare Batterien und kompakte Powerstations bis einschließlich 2 kWh (ausgenommen LMT-Traktionsakkus) benötigen keinen Einzelserien-Batteriepass nach Artikel 77, müssen jedoch gemäß Verordnung (EU) 2023/1542 Artikel 13 Absatz 6 und Anhang VI Teil C ab dem 2027-02-18 einen gut lesbaren QR-Code tragen. Ein chargenbasierter GS1 Digital Link (/01/{gtin14}/10/{batch}) in reinem CMYK K100 (0 0 0 1, >= 12mm x 12mm) liefert alle Pflichtangaben zu Zellchemie, Schadstoffen, Löschmitteln und EU-Konformitätserklärung.",
    structured_table: {
      caption: "Abgrenzung Art. 13 Abs. 6 Chargen-QR (<=2kWh) gegenüber Art. 77 Einzelserien-Batteriepass",
      ariaLabel: "Vergleichstabelle Chargen-QR unter 2 kWh gegenüber Einzelserien-Batteriepass",
      columns: ["Merkmal", "<=2kWh Gerätebatterie / Powerstation", "LMT oder >2kWh Speicher", "Druckvorstufen-Vorgabe"],
      rows: [
        [
          "Gesetzliche Pflicht",
          "Art. 13 Abs. 6 & Anhang VI Teil C QR-Kennzeichnung",
          "Art. 77 & Anhang XIII Vollständiger Batteriepass",
          "Verbindlich ab 2027-02-18 in der EU",
        ],
        [
          "GS1 Digital Link Struktur",
          "Chargen-Pfad /01/{gtin14}/10/{batch} (GS1 AI 10)",
          "Serien-Pfad /01/{gtin14}/21/{serial} (GS1 AI 21)",
          "RFC-3986-kodierter GS1-Zeichensatz 82 (1..20 Zeichen)",
        ],
        [
          "Öffentliche Pflichtinhalte",
          "Kapazität, Chemie, Hg/Cd/Pb, Löschmittel, kritische Rohstoffe >0,1 %, BattG & EU-DoC",
          "Alle Anhang-VI-Daten + CO2-Klasse, Rezyklatanteile, Zyklenfestigkeit & VIES-RBAC",
          "Cookie-freie, kontrastreiche WCAG-2.2-AA-Ansicht",
        ],
        [
          "Farbseparation im Druck",
          "Reine Schwarzplatte 0 0 0 1 setcmykcolor (C=0 M=0 Y=0 K=100 %)",
          "Reine Schwarzplatte 0 0 0 1 setcmykcolor (C=0 M=0 Y=0 K=100 %)",
          "Kein RGB-Tiefschwarz (C75 M68 Y67 K90) verwenden",
        ],
        [
          "Mindestgröße auf Karton",
          ">= 12mm x 12mm Modulfläche + 4 Module Ruhezone",
          ">= 12mm x 12mm Modulfläche + 4 Module Ruhezone",
          "Kontrastklasse mindestens ISO/IEC 15415 Grad B",
        ],
      ],
    },
    sections: [
      {
        heading: "Art. 13 Abs. 6 statt teurer Einzelserialisierung für <=2kWh Geräte-SKUs",
        paragraphs: [
          "Vertreibt Ihr Unternehmen tragbare 500-Wh- oder 1.500-Wh-Outdoor-Powerstations, Kamera-Akkus oder Elektrowerkzeug-Akkupacks (<= 2 kWh, kein Radantrieb für LMT-Fahrzeuge), verlangt die EU-Batterieverordnung keinen teuren Einzelserien-Batteriepass nach Art. 77.",
          "Dennoch schreibt Art. 13 Abs. 6 ab dem 2027-02-18 zwingend einen kontraststarken QR-Code vor, der sämtliche Kennzeichnungsinhalte nach Anhang VI Teil A, kritische Rohstoffe (>0,1 % Gewichtsanteil), Löschmittel, getrennte Sammlung sowie die EU-Konformitätserklärung digital abrufbar macht. Mit dem GS1-AI(10)-Chargenpfad (/01/{gtin14}/10/{batch}) deckt eine Druckvorlage das gesamte Produktionslos sauber ab.",
        ],
        checklist: [
          "Im kostenfreien Prüftool /eu-battery/tools/gs1-battery-qr-checker den Modus BATCH_QR wählen und GTIN-14 plus Losnummer prüfen.",
          "CE-Konformitätserklärung (PDF), Löschmittelhinweis und deutsche BattG-/Stiftung-ear-Rücknahmeinformationen hinterlegen.",
          "Mindestdruckgröße von 12mm x 12mm (empfohlen 15mm–18mm auf Verkaufsverpackungen) inklusive 4-Modul-Ruhezone einhalten.",
          "Für den deutschen D2C-Webshop die Barrierefreiheitserklärung nach § 14 BFSG unter /eu-battery/tools/bfsg-statement-generator erstellen.",
        ],
      },
      {
        heading: "Warum RGB-Tiefschwarz auf Wellpappe verwischt — und 0 0 0 1 CMYK K100 besteht",
        paragraphs: [
          "Gewöhnliche QR-Generatoren liefern RGB-PNG-Grafiken. Wandelt die Druckerei diese automatisch in vierfarbiges CMYK-Tiefschwarz (C75 M68 Y67 K90) um, führt bereits minimaler Plattenversatz im Flexo- oder Offsetdruck zu ausgefransten Kanten und Lesefehlern bei der Zollbeschau.",
          "Mit dem $79 Pre-Shipment CMYK K100 QR-Lock (/eu-battery?lock_mode=pre_cny) erzeugt SiteReady AI echte ASCII-PostScript-EPS- und PDF-Vektoren mit `0 0 0 1 setcmykcolor` (100 % K-Platte) und rechnet die $79 später voll auf Single ($420/Jahr netto) oder Pro ($1.420/Jahr netto) an.",
        ],
        checklist: [
          "Kostenlosen K100-Mustervektor testen oder Produktions-GTIN für $79 unter /eu-battery?lock_mode=pre_cny sichern.",
          "Verpackungsdruckerei anweisen, die 0 0 0 1 EPS-Vektordatei unverändert in die Stanzform zu übernehmen.",
          "Eigene BYOC-Subdomain anbinden, damit gedruckte Chargen-Codes dauerhaft unter Ihrer Markenhoheit bleiben.",
        ],
      },
    ],
    faqs: [
      {
        question: "Reicht für eine tragbare 1.024-Wh-Camping-Powerstation ein Chargen-QR (/10/{batch})?",
        answer:
          "Ja. Da 1.024 Wh (1,024 kWh) die 2-kWh-Schwelle nicht überschreitet und kein LMT-Fahrzeug antreibt, greift Art. 13 Abs. 6 in Verbindung mit Anhang VI Teil C (/01/{gtin14}/10/{batch}) statt der Einzelserialisierung nach Art. 77.",
      },
      {
        question: "Weshalb sind mindestens 12mm x 12mm Kantenlänge und 4 Module Ruhezone erforderlich?",
        answer:
          "Ein vollständiger GS1 Digital Link umfasst 45 bis 65 Zeichen (33x33 bis 41x41 Module). Unterhalb von 12mm läuft Druckfarbe auf Kartonoberflächen in die weißen Zwischenräume (Tonwertzunahme), wodurch Handscanner unter ISO/IEC 15415 Grad B fallen.",
      },
      {
        question: "Können wir unter derselben BYOC-Domain sowohl <=2kWh Chargen-QRs als auch >2kWh Heimspeicher verwalten?",
        answer:
          "Ja. Im Pro-Tarif ($1.499/Jahr bzw. $1.420/Jahr netto nach $79 QR-Lock) betreiben Sie BATCH_QR- und ITEM_DPP-Produktlinien parallel unter Ihrer eigenen Subdomain.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("de"),
    cta: buildCtaBundle("de"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "zh/portable-power-under-2kwh-art13-qr-guide",
    slug: "portable-power-under-2kwh-art13-qr-guide",
    locale: "zh",
    cluster: "BATTERY_CATEGORY_PLAYBOOK",
    title: "<=2kWh 便携储能与户外电源 Art. 13(6) 批次二维码（BATCH_QR）与 CMYK K100 印前指南",
    subtitle:
      "中小户外电源、应急启动电源与电动工具电池品牌如何用 /01/{gtin14}/10/{batch} 精准满足欧盟 2027 法规，拒绝天价软件过度推销。",
    regulatoryScope: "Regulation (EU) 2023/1542 Art. 13(6), Art. 38 & Annex VI Part C",
    aboutTopics: [
      "Regulation (EU) 2023/1542 Art. 13(6) 批次二维码",
      "GS1 Digital Link /01/{gtin14}/10/{batch}",
      "CMYK K100 0 0 0 1 彩盒瓦楞箱印前规范",
    ],
    citation_capsule_80w:
      "额定能量 <= 2 kWh 的便携式电池与紧凑型户外电源（不含 LMT 轻型交通动力电池）豁免第 77 条单品序列号电池护照，但依据欧盟法规 Regulation (EU) 2023/1542 第 13(6) 条及附件 VI 第 C 部分，自 2027-02-18 起仍须在机身与包装印制高对比度二维码。合规方案采用批次级 GS1 Digital Link（/01/{gtin14}/10/{batch}）与纯黑 CMYK K100（0 0 0 1，>= 12mm x 12mm）矢量打码，解析展示化学体系、有害物质、灭火剂及欧盟 CE 符合性声明。",
    structured_table: {
      caption: "Art. 13(6) <=2kWh 便携电池批次码与 Art. 77 一物一码电池护照工程对比表",
      ariaLabel: "小于等于 2kWh 便携电池批次二维码与一物一码护照对比表",
      columns: ["技术维度", "<=2kWh 便携电池（非 LMT）", "LMT 电单车或 >2kWh 储能", "包装厂印前硬指标"],
      rows: [
        [
          "适用法规条款",
          "Art. 13(6) & Annex VI Part C 智能标签二维码",
          "Art. 77 & Annex XIII 完整数字电池护照",
          "2027-02-18 起欧盟 27 国强制",
        ],
        [
          "GS1 数字链接结构",
          "批次级 /01/{gtin14}/10/{batch}（应用标识符 AI 10）",
          "序列号级 /01/{gtin14}/21/{serial}（应用标识符 AI 21）",
          "RFC 3986 编码 GS1 82 字符集（1..20 位）",
        ],
        [
          "扫码公开必填项",
          "容量、化学体系、汞镉铅合规、灭火剂、关键原材料 >0.1%、WEEE 与 CE DoC",
          "全部附件 VI 字段 + 碳排等级、再生金属比例、循环保持率及 VIES 维修层",
          "无 Cookie 隔离、符合 WCAG 2.2 AA 高对比度",
        ],
        [
          "分色制版油墨",
          "纯单黑版 0 0 0 1 setcmykcolor（C=0 M=0 Y=0 K=100%）",
          "纯单黑版 0 0 0 1 setcmykcolor（C=0 M=0 Y=0 K=100%）",
          "严禁使用 RGB 转四色黑（C75 M68 Y67 K90）",
        ],
        [
          "最小印刷尺寸",
          "码体 >= 12mm x 12mm + 四周各 4 模块留白静区",
          "码体 >= 12mm x 12mm + 四周各 4 模块留白静区",
          "实测达到 ISO/IEC 15415 B 级及以上",
        ],
      ],
    },
    sections: [
      {
        heading: "分清 Art. 13(6) 与 Art. 77：<=2kWh 便携电源无需为“逐台激光流水号”买单",
        paragraphs: [
          "如果您的工厂出口 300 Wh、600 Wh 或 1,500 Wh 露营便携电源、摄影电池或电动工具电池包（容量 <= 2 kWh 且不用于驱动两轮/三轮 LMT 车辆），欧盟新电池法并不要求您实施第 77 条逐台序列号护照。花十几万人民币采购重型流水线赋码 SaaS 纯属过度合规。",
          "但绝不能裸奔出货：第 13(6) 条明确规定自 2027-02-18 起，所有便携电池必须印制二维码以数字化披露附件 VI 第 A 部分全套参数、关键原材料（>0.1% 重量比）、灭火剂及欧盟 CE 符合性声明（DoC）。采用 GS1 AI(10) 批次路由（/01/{gtin14}/10/{batch}），同一批次彩盒共享一套刀版即可精准过关。",
        ],
        checklist: [
          "打开免费检测器 /eu-battery/tools/gs1-battery-qr-checker 切换至 BATCH_QR 模式，校验 GTIN-14 与批次号（如 LOT-2027-A1）。",
          "归档整理欧盟 CE 符合性声明 PDF、灭火剂说明以及德国 BattG / WEEE 分类回收指引。",
          "确认彩盒与铭牌二维码净尺寸 >= 12mm x 12mm（铜版纸彩盒建议 15mm–18mm），四周保留 4 模块纯白静区。",
          "若有德国独立站销售，使用 /eu-battery/tools/bfsg-statement-generator 补齐 § 14 BFSG 双语无障碍声明。",
        ],
      },
      {
        heading: "为什么普通网页生成的 RGB 二维码在瓦楞纸箱柔印上必糊？",
        paragraphs: [
          "市面上免费二维码工具导出的是 sRGB 位图。包装厂印前分色时若自动转为四色混合黑（C75 M68 Y67 K90），柔印或胶印哪怕出现 0.15 毫米套印偏差，二维码边缘就会重影糊死，导致欧洲口岸扫码枪判定对比度不合格。",
          "SiteReady AI 的 $79 节前印刷锁码（/eu-battery?lock_mode=pre_cny）直接输出底层 `0 0 0 1 setcmykcolor` 纯 ASCII PostScript EPS 与 PDF 矢量图，100% 仅走 K 黑版；且 $79 可全额 100% 抵扣后续 Single（净补 $420/年）或 Pro（净补 $1,420/年）套餐。",
        ],
        checklist: [
          "前往 /eu-battery?lock_mode=pre_cny 下载免费 K100 样张或以 $79 锁定正式出货 GTIN。",
          "叮嘱包装厂印前工程师直接置入 0 0 0 1 EPS 矢量文件，切勿栅格化或转回 RGB。",
          "绑定自有域名 BYOC CNAME，确保所有印刷批次二维码长期归属品牌自有域名。",
        ],
      },
    ],
    faqs: [
      {
        question: "1,024 Wh 的户外露营电源可以用批次二维码（/10/{batch}）代替单机序列号吗？",
        answer:
          "完全可以。1,024 Wh（1.024 kWh）小于等于 2 kWh 且属于便携式电源而非 LMT 车辆动力电池，适用第 13(6) 条与附件 VI 第 C 部分批次二维码规范（/01/{gtin14}/10/{batch}）。",
      },
      {
        question: "为什么法规实操要求二维码物理尺寸不小于 12mm x 12mm？",
        answer:
          "完整 GS1 Digital Link URL 含 45–65 个字符，对应 33x33 至 41x41 模块矩阵。小于 12mm 时，牛皮瓦楞纸油墨扩散会吞噬模块间隙，导致扫码对比度跌破 ISO/IEC 15415 B 级。",
      },
      {
        question: "如果品牌同时卖 1 kWh 便携电源和 5 kWh 阳台储能，能否共用同一个自有域名？",
        answer:
          "可以。在同一个 BYOC CNAME 二级域名下，<=2kWh 产品走 /01/{gtin14}/10/{batch}，>2kWh 产品走 /01/{gtin14}/21/{serial}，Pro 套餐可一站式管理最多 15 条产品线。",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("zh"),
    cta: buildCtaBundle("zh"),
    updatedAt: DEFAULT_UPDATED_AT,
  },

  // =========================================================================
  // TOPIC 4: shopify-woocommerce-bfsg-warning-letter-defense (BFSG_STOREFRONT_GUIDE)
  // =========================================================================
  {
    dbSlug: "en/shopify-woocommerce-bfsg-warning-letter-defense",
    slug: "shopify-woocommerce-bfsg-warning-letter-defense",
    locale: "en",
    cluster: "BFSG_STOREFRONT_GUIDE",
    title: "Shopify & WooCommerce German BFSG Abmahnung Defense: Native WCAG 2.2 AA vs. JS Overlays",
    subtitle:
      "Why $490–$1,490/yr JavaScript accessibility widgets fail German EN 301 549 / BFSG audits—and how D2C hardware storefronts fix liquid/theme DOM barriers natively.",
    regulatoryScope: "German BFSG §§ 3, 14, 28, BFSGV Anlage 3, Directive (EU) 2019/882, EN 301 549 v4.1.1 & WCAG 2.2 AA",
    aboutTopics: [
      "German Barrierefreiheitsstärkungsgesetz (BFSG)",
      "EN 301 549 v4.1.1 & WCAG 2.2 AA E-Commerce",
      "BFSG § 14 Barrierefreiheitserklärung",
    ],
    citation_capsule_80w:
      "Under Germany's Barrierefreiheitsstärkungsgesetz (BFSG §§ 3, 14, 28) and EN 301 549 v4.1.1 (WCAG 2.2 Level AA), B2C e-commerce storefronts selling into Germany must expose accessible native HTML DOM semantics and publish a statutory Barrierefreiheitserklärung naming the MLBF authority. Third-party JavaScript overlay widgets fail automated server-side DOM checks, degrade LCP, and invite UWG § 3a Abmahnung warning letters; automated DOM scans cover ~35% of WCAG 2.2 AA rules and must pair with manual keyboard verification.",
    structured_table: {
      caption: "German BFSG & WCAG 2.2 AA Storefront Remediation Matrix for Shopify & WooCommerce",
      ariaLabel: "BFSG and WCAG 2.2 AA Storefront Remediation Comparison Matrix",
      columns: ["Criterion", "Statutory Rule (EN 301 549 / WCAG 2.2)", "Why JS Overlays Fail", "Native Theme DOM Fix"],
      rows: [
        [
          "Focus Not Obscured",
          "WCAG 2.2 AA 2.4.11 & EN 301 549 § 9.2.4.11",
          "Floating cookie bars, chat bubbles & sticky carts cover keyboard focus rings",
          "Apply scroll-padding-top/bottom & non-overlapping z-index focus offsets",
        ],
        [
          "Minimum Target Size",
          "WCAG 2.2 AA 2.5.8 (24x24 CSS px)",
          "Client-side widget scripts leave 14x14px swatch and variant pills untouched",
          "Enforce min-width: 24px; min-height: 24px (44px recommended) on interactive controls",
        ],
        [
          "Text & Price Contrast",
          "WCAG 2.2 AA 1.4.3 (>= 4.5:1 ratio)",
          "Optional user-toggled contrast modes do not make default checkout compliant",
          "Ship >= 4.5:1 foreground/background tokens directly in theme CSS",
        ],
        [
          "Form & Drawer Labels",
          "WCAG 2.2 AA 1.3.1, 3.3.2 & 4.1.2",
          "Heuristic aria-label guessing mislabels AJAX cart quantity and discount inputs",
          "Bind explicit <label for> or deterministic aria-label in Liquid/PHP templates",
        ],
        [
          "Statutory Statement",
          "§ 14 BFSG & Anlage 3 BFSGV",
          "Widget badges do not satisfy German MLBF Magdeburg disclosure requirements",
          "Publish HTML/MD Barrierefreiheitserklärung at /pages/barrierefreiheit",
        ],
      ],
    },
    sections: [
      {
        heading: "Why JavaScript Accessibility Overlays Trigger German UWG § 3a Abmahnung Risk",
        paragraphs: [
          "Many cross-border Shopify, WooCommerce, and Shoplazza hardware brands install $490–$1,490/yr third-party overlay scripts hoping for one-line German BFSG compliance. In practice, qualified German consumer protection associations and competitor counsel audit the initial server-rendered DOM and real screen-reader tree—before or without activating an optional floating toolbar.",
          "Worse, overlay scripts inject extra third-party network payloads, degrade Core Web Vitals (LCP/INP), and leave two critical BFSG obligations broken: unlabelled AJAX cart drawers in checkout flows and a missing statutory § 14 BFSG Barrierefreiheitserklärung.",
        ],
        checklist: [
          "Remove redundant third-party accessibility overlay scripts that bloat storefront bundle size and add unconsented storage.",
          "Generate a clean bilingual German/English § 14 BFSG statement immediately at /eu-battery/tools/bfsg-statement-generator.",
          "Fix the 6 core machine-testable DOM baselines (<html lang='de'>, alt text, heading order, form labels, <main> landmark, descriptive link text).",
          "Perform manual Tab/Shift+Tab keyboard and NVDA/VoiceOver checkout testing to cover the ~65% of WCAG 2.2 AA criteria beyond automated DOM checks.",
        ],
      },
      {
        heading: "Bundling Storefront BFSG Readiness With Your 2027 EU Battery Passport",
        paragraphs: [
          "For D2C E-bike, balcony-storage, and portable-power brands selling into Germany, German market readiness requires two parallel layers: a BFSG-compliant webshop today and a Regulation (EU) 2023/1542 GS1 QR code on physical cartons arriving after 2027-02-18.",
          "Use our free micro-tools (/eu-battery/tools/bfsg-statement-generator and /eu-battery/tools/gs1-battery-qr-checker) to validate both layers in minutes, then lock your factory CMYK K100 battery QR for $79 at /eu-battery?lock_mode=pre_cny.",
        ],
        checklist: [
          "Publish `/pages/barrierefreiheit` linked visibly from your German storefront footer alongside Impressum and Datenschutz.",
          "Audit physical battery GTINs at /eu-battery/tools/gs1-battery-qr-checker before finalizing Q1/Q2 2027 packaging runs.",
          "Lock your BYOC GS1 route and K100 print vectors for $79 (/eu-battery?lock_mode=pre_cny) with 100% credit toward annual plans.",
        ],
      },
    ],
    faqs: [
      {
        question: "Does passing an automated WCAG 2.2 AA DOM scan guarantee 100% legal immunity under German BFSG?",
        answer:
          "No—and any vendor claiming 100% automated compliance is misleading you. Automated DOM checks cover approximately ~35% of machine-testable WCAG 2.2 AA criteria and are not legal advice. Full EN 301 549 conformance requires remediating automated DOM findings AND conducting manual keyboard focus, zoom, and assistive-technology testing.",
      },
      {
        question: "Does BFSG include a micro-enterprise exemption?",
        answer:
          "Under § 3(3) BFSG, micro-enterprises providing services (fewer than 10 employees AND <= EUR 2M annual turnover/balance sheet) have narrow service exemptions, whereas importers/manufacturers of covered hardware products and scaling D2C brands exceeding either threshold must comply in full. Consult qualified German legal counsel if verifying micro-enterprise status.",
      },
      {
        question: "Which enforcement body must be named in a German § 14 BFSG Barrierefreiheitserklärung?",
        answer:
          "The statement must disclose conformance status, known barriers, feedback contact channels, and the competent market surveillance body: Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF) in Magdeburg.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("en"),
    cta: buildCtaBundle("en"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "de/shopify-woocommerce-bfsg-warning-letter-defense",
    slug: "shopify-woocommerce-bfsg-warning-letter-defense",
    locale: "de",
    cluster: "BFSG_STOREFRONT_GUIDE",
    title: "Shopify & WooCommerce BFSG-Abmahnschutz: Native WCAG 2.2 AA Korrektur statt JS-Overlays",
    subtitle:
      "Warum JavaScript-Overlay-Widgets ($490–$1.490/Jahr) bei EN 301 549 DOM-Prüfungen durchfallen — und wie D2C-Shops Barrieren nativ im Theme beheben.",
    regulatoryScope: "BFSG §§ 3, 14, 28, BFSGV Anlage 3, Richtlinie (EU) 2019/882, EN 301 549 v4.1.1 & WCAG 2.2 AA",
    aboutTopics: [
      "Barrierefreiheitsstärkungsgesetz (BFSG) E-Commerce",
      "EN 301 549 v4.1.1 & WCAG 2.2 AA",
      "Barrierefreiheitserklärung nach § 14 BFSG",
    ],
    citation_capsule_80w:
      "Nach dem deutschen Barrierefreiheitsstärkungsgesetz (BFSG §§ 3, 14, 28) sowie EN 301 549 v4.1.1 (WCAG 2.2 Stufe AA) müssen B2C-Onlineshops im deutschen Markt semantisch barrierefreies natives HTML bereitstellen und eine gesetzliche Barrierefreiheitserklärung mit Nennung der MLBF Magdeburg veröffentlichen. Nachträgliche JavaScript-Overlay-Widgets bestehen serverseitige DOM-Prüfungen nicht, verschlechtern die Ladezeit und erhöhen Abmahnrisiken nach § 3a UWG; automatisierte DOM-Scans prüfen ca. ~35 % der WCAG-2.2-AA-Regeln und erfordern ergänzende manuelle Tastaturtests.",
    structured_table: {
      caption: "BFSG & WCAG 2.2 AA Technik-Matrix für Shopify- und WooCommerce-Onlineshops",
      ariaLabel: "Vergleichstabelle JavaScript-Overlays gegenüber nativer WCAG 2.2 AA Theme-Behebung",
      columns: ["Prüfkriterium", "Norm (EN 301 549 / WCAG 2.2 AA)", "Schwäche von JS-Overlays", "Native Lösung im Shop-Theme"],
      rows: [
        [
          "Fokus nicht verdeckt",
          "WCAG 2.2 AA 2.4.11 & EN 301 549 § 9.2.4.11",
          "Sticky-Warenkorb, Chat-Icon und Banner überdecken den Tastaturfokus",
          "scroll-padding und saubere z-index-Abstände im CSS definieren",
        ],
        [
          "Mindestzielgröße",
          "WCAG 2.2 AA 2.5.8 (>= 24x24 CSS px)",
          "Overlay-Skripte lassen zu kleine Varianten-Buttons (14x14px) unverändert",
          "min-width: 24px; min-height: 24px (besser 44px) für alle Bedienelemente",
        ],
        [
          "Text- & Preiskontrast",
          "WCAG 2.2 AA 1.4.3 (Kontrast >= 4,5:1)",
          "Ein optionaler Widget-Schalter heilt keinen kontrastarmen Standard-Checkout",
          "Standard-Farbvariablen im Theme direkt mit >= 4,5:1 Kontrast anlegen",
        ],
        [
          "Formular- & Warenkorb-Labels",
          "WCAG 2.2 AA 1.3.1, 3.3.2 & 4.1.2",
          "Geratene ARIA-Labels beschriften Mengenfelder im AJAX-Drawer fehlerhaft",
          "Explizite <label for>-Verknüpfung in Liquid-/PHP-Templates ausgeben",
        ],
        [
          "Pflichterklärung",
          "§ 14 BFSG & Anlage 3 BFSGV",
          "Ein Widget-Symbol ersetzt keine gesetzliche Erklärung mit MLBF-Kontakt",
          "HTML/MD Barrierefreiheitserklärung unter /pages/barrierefreiheit einbinden",
        ],
      ],
    },
    sections: [
      {
        heading: "Weshalb JavaScript-Overlays keine Rechtssicherheit nach BFSG & § 3a UWG schaffen",
        paragraphs: [
          "Zahlreiche D2C-Hardwaremarken auf Shopify oder WooCommerce binden kostenpflichtige Drittanbieter-Overlays ($490–$1.490/Jahr) ein, in der Hoffnung, das BFSG mit einer Skriptzeile abzuhaken. Tatsächlich prüfen Abmahnvereine, Wettbewerber und Aufsichtsbehörden den ausgelieferten HTML-DOM-Baum sowie die reale Bedienbarkeit ohne Aktivierung eines Zusatzmenüs.",
          "Hinzu kommt: Externe Widget-Skripte verlangsamen den Largest Contentful Paint (LCP), setzen teils unerwünschte Drittanbieter-Speicherobjekte und lassen fehlende Formularbeschriftungen im Checkout sowie eine fehlende Barrierefreiheitserklärung nach § 14 BFSG ungelöst.",
        ],
        checklist: [
          "Überflüssige Overlay-Skripte entfernen und stattdessen native HTML-Semantik im Shop-Theme korrigieren.",
          "Unter /eu-battery/tools/bfsg-statement-generator kostenfrei eine zweisprachige Barrierefreiheitserklärung (§ 14 BFSG, DE/EN) erzeugen.",
          "Die 6 automatisierten Basis-DOM-Regeln (<html lang='de'>, Alt-Texte, Überschriftenhierarchie, Formular-Labels, <main>-Region, sprechende Links) bereinigen.",
          "Den kompletten Kaufprozess manuell per Tab-Taste und Screenreader (NVDA / VoiceOver) testen, um die verbleibenden ~65 % nicht automatisierbaren Kriterien abzudecken.",
        ],
      },
      {
        heading: "Doppelte EU-Marktreife für Hardware-Marken: BFSG-Shop heute + Batteriepass 2027",
        paragraphs: [
          "Wer E-Bikes, Balkonspeicher oder tragbare Stromversorgungen an deutsche Verbraucher verkauft, muss beide Compliance-Säulen beherrschen: einen BFSG-konformen Webshop im laufenden Vertrieb und einen GS1-konformen Batterie-QR auf allen Kartonagen für den Stichtag 2027-02-18.",
          "Prüfen Sie beide Ebenen sofort ohne Login mit /eu-battery/tools/bfsg-statement-generator und /eu-battery/tools/gs1-battery-qr-checker und sichern Sie Ihre CMYK-K100-Druckdaten vor Produktionsschluss für $79 unter /eu-battery?lock_mode=pre_cny.",
        ],
        checklist: [
          "Barrierefreiheitserklärung sichtbar im Footer neben Impressum und Datenschutzerklärung verlinken.",
          "Batterie-GTINs und 12mm-Druckmaße unter /eu-battery/tools/gs1-battery-qr-checker gegenprüfen.",
          "BYOC-GS1-Route und 0 0 0 1 CMYK-K100-Vektoren für $79 reservieren (100 % Anrechnung auf Jahrespläne).",
        ],
      },
    ],
    faqs: [
      {
        question: "Deckt ein automatisierter WCAG-2.2-AA-Scan alle Pflichten des BFSG zu 100 % ab?",
        answer:
          "Nein. Automatisierte DOM-Prüfungen erfassen rund ~35 % der maschinell testbaren WCAG-2.2-AA-Kriterien und sind keine Rechtsberatung. Für vollständige EN-301-549-Konformität müssen automatisierte Befunde behoben und zwingend manuelle Tastatur- sowie Screenreader-Tests durchgeführt werden.",
      },
      {
        question: "Welche Behörde muss in einer deutschen Barrierefreiheitserklärung nach § 14 BFSG genannt werden?",
        answer:
          "Neben dem Stand der Vereinbarkeit, nicht barrierefreien Inhalten und Ihrem Feedback-Kontakt ist die zuständige Marktüberwachungsbehörde anzugeben: Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF) in Magdeburg.",
      },
      {
        question: "Gilt die Kleinstunternehmer-Ausnahme (§ 3 Abs. 3 BFSG) für wachsende D2C-Hardwaremarken?",
        answer:
          "Die Dienstleistungsausnahme greift nur bei weniger als 10 Beschäftigten UND höchstens 2 Mio. EUR Jahresumsatz bzw. Bilanzsumme; für Wirtschaftsakteure betroffener Hardwareprodukte und größere D2C-Shops greifen die Pflichten voll. Im Zweifel sollte eine Rechtsberatung hinzugezogen werden.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("de"),
    cta: buildCtaBundle("de"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "zh/shopify-woocommerce-bfsg-warning-letter-defense",
    slug: "shopify-woocommerce-bfsg-warning-letter-defense",
    locale: "zh",
    cluster: "BFSG_STOREFRONT_GUIDE",
    title: "Shopify / WooCommerce 德国独立站 BFSG 警告信（Abmahnung）防御：原生 WCAG 2.2 AA 修复 vs 悬浮插件陷阱",
    subtitle:
      "揭秘为何每年 $490–$1,490 的第三方 JS 无障碍悬浮球无法通过德国 EN 301 549 源码审查，以及出海品牌如何低成本完成原生 DOM 修复。",
    regulatoryScope: "德国 BFSG §§ 3, 14, 28, BFSGV 附件 3, 欧盟指令 (EU) 2019/882, EN 301 549 v4.1.1 & WCAG 2.2 AA",
    aboutTopics: [
      "德国无障碍强化法 (BFSG) 独立站合规",
      "EN 301 549 v4.1.1 与 WCAG 2.2 AA",
      "BFSG § 14 法定无障碍声明 (Barrierefreiheitserklärung)",
    ],
    citation_capsule_80w:
      "依据德国《无障碍强化法》（BFSG §§ 3, 14, 28）及欧洲标准 EN 301 549 v4.1.1（WCAG 2.2 AA 级），面向德国消费者销售的 B2C 独立站必须具备原生无障碍 HTML DOM 语义，并公开发布列明马格德堡监管局（MLBF）的法定无障碍声明（Barrierefreiheitserklärung）。第三方 JS 悬浮插件无法通过服务端 DOM 审查且拖慢加载速度，易招致德国《反不正当竞争法》UWG § 3a 律师警告信；自动化 DOM 检测约覆盖 ~35% 规则，须配合键盘人工复核。",
    structured_table: {
      caption: "Shopify 与 WooCommerce 德国独立站 BFSG / WCAG 2.2 AA 原生整改对照表",
      ariaLabel: "德国独立站 BFSG 与 WCAG 2.2 AA 原生修复对照矩阵",
      columns: ["核心检查项", "法定标准条款", "第三方 JS 悬浮插件为何失效", "独立站模板原生修复方案"],
      rows: [
        [
          "焦点不被遮挡",
          "WCAG 2.2 AA 2.4.11 & EN 301 549 § 9.2.4.11",
          "底部悬浮加购栏、客服气泡与弹窗遮挡键盘 Tab 焦点框",
          "配置 CSS scroll-padding 与合理的 z-index 焦点避让间距",
        ],
        [
          "最小触控目标尺寸",
          "WCAG 2.2 AA 2.5.8（>= 24x24 CSS px）",
          "前端外挂脚本不会修改商品详情页 14x14px 的颜色/容量小圆点",
          "为所有交互按钮强制声明 min-width: 24px; min-height: 24px（推荐 44px）",
        ],
        [
          "正文与价格对比度",
          "WCAG 2.2 AA 1.4.3（对比度 >= 4.5:1）",
          "让用户手动点开悬浮球切高对比度，不能豁免默认结账页低对比度违规",
          "直接在主题 CSS 变量中将浅灰价格与提示文字提升至 >= 4.5:1",
        ],
        [
          "侧边栏购物车标签",
          "WCAG 2.2 AA 1.3.1, 3.3.2 & 4.1.2",
          "脚本盲猜 ARIA 标签会导致 AJAX 抽屉购物车数量框与优惠码框读屏错乱",
          "在 Liquid / PHP 模板中为每个 input 绑定显式 <label for> 或精确 aria-label",
        ],
        [
          "法定无障碍声明页",
          "§ 14 BFSG & BFSGV 附件 3",
          "插件角标不含德国马格德堡 MLBF 市场监管机构法定披露信息",
          "在页脚发布 /pages/barrierefreiheit 德英双语法定声明",
        ],
      ],
    },
    sections: [
      {
        heading: "为什么花 $490–$1,490/年买 JS 悬浮无障碍插件反而容易在德国收律师函？",
        paragraphs: [
          "不少出海德国的 Shopify、WooCommerce 与店匠硬件卖家轻信“一行 JS 代码自动满足欧洲无障碍法”，每年支付数千人民币订阅悬浮工具栏插件。然而德国消费者保护协会与同行竞争律师依据 UWG § 3a 发起警告信（Abmahnung）取证时，直接抓取网页初始 HTML DOM 与真实读屏树——根本不会先去点击第三方悬浮按钮。",
          "更糟糕的是，这类重型外挂脚本不仅拖慢独立站首屏 LCP 转化率，还无法解决最核心的两项硬伤：AJAX 购物车结账表单缺少原生标签，以及网站页脚缺失《无障碍强化法》第 14 条强制要求的德文 Barrierefreiheitserklärung。",
        ],
        checklist: [
          "卸载拖慢网速且不改底层 DOM 的高价第三方无障碍悬浮球脚本，每年立省 $490–$1,490。",
          "访问免费工具 /eu-battery/tools/bfsg-statement-generator 即刻生成符合 § 14 BFSG 规范的德英双语声明。",
          "在主题模板中修复 6 项机器可测 DOM 基线（<html lang='de'>、图片 alt、标题层级、表单 label、<main> 主区域、明确链接文本）。",
          "使用键盘 Tab 键与 NVDA/VoiceOver 走查加购结账全流程，补齐自动化 DOM 检测无法覆盖的其余 ~65% 交互准则。",
        ],
      },
      {
        heading: "出海德国硬件品牌双线护城河：今日搞定 BFSG 独立站 + 提前锁定 2027 电池护照",
        paragraphs: [
          "面向德国销售电助力自行车、阳台储能或便携电源的 D2C 品牌同时面临两大合规门槛：线上独立站需即刻满足德国 BFSG 无障碍执法，线下包装与机身需在 2027-02-18 前印好符合 Regulation (EU) 2023/1542 的 GS1 二维码。",
          "您可零登录免费使用 /eu-battery/tools/bfsg-statement-generator 与 /eu-battery/tools/gs1-battery-qr-checker 完成双端体检，并在包装厂截稿前通过 /eu-battery?lock_mode=pre_cny 以 $79 锁定印刷级 CMYK K100 矢量码。",
        ],
        checklist: [
          "将德文无障碍声明部署至 `/pages/barrierefreiheit`，并在页脚与 Impressum（法务声明）并列展示。",
          "使用 /eu-battery/tools/gs1-battery-qr-checker 核验所有电池 SKU 的 GTIN 校验位与 >= 12mm 印刷尺寸。",
          "以 $79 锁定 BYOC 自有域名路由与 0 0 0 1 纯黑刀版矢量图（100% 全额抵扣年度套餐）。",
        ],
      },
    ],
    faqs: [
      {
        question: "自动化 WCAG 2.2 AA 扫描满分是否代表 100% 免除德国 BFSG 法律风险？",
        answer:
          "不是。任何宣称“全自动 100% 合规”的工具均属虚假宣传。自动化 DOM 检测仅能覆盖约 ~35% 的机器可测 WCAG 2.2 AA 规则且不构成法律意见；完整满足 EN 301 549 必须结合键盘焦点顺序与屏幕阅读器人工实测。",
      },
      {
        question: "德国 § 14 BFSG 法定无障碍声明必须列明哪个监管机构？",
        answer:
          "除说明当前合规状态、已知障碍项及无障碍反馈邮箱外，必须明确列出德国各联邦州产品与服务无障碍联合市场监管局：位于马格德堡（Magdeburg）的 MLBF（Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen）。",
      },
      {
        question: "年营收超过 200 万欧元的跨境 D2C 独立站能享受微型企业豁免吗？",
        answer:
          "不能。BFSG § 3(3) 服务类微企豁免仅限于员工少于 10 人且年营业额（或资产负债表总额）不超过 200 万欧元的主体；超出任一门槛的 D2C 独立站及受管制硬件经济运营商均须全面合规。",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("zh"),
    cta: buildCtaBundle("zh"),
    updatedAt: DEFAULT_UPDATED_AT,
  },

  // =========================================================================
  // TOPIC 5: eu-battery-dpp-cost-comparison-matrix (VENDOR_COMPARISON_MATRIX)
  // =========================================================================
  {
    dbSlug: "en/eu-battery-dpp-cost-comparison-matrix",
    slug: "eu-battery-dpp-cost-comparison-matrix",
    locale: "en",
    cluster: "VENDOR_COMPARISON_MATRIX",
    title: "EU Battery Passport 2027 Cost, Lead-Time & Lock-In Matrix for SMB Exporters",
    subtitle:
      "Objective TCO engineering comparison: DIY In-House Build vs. EU-Rep Manual Binders vs. $15k+/yr Enterprise SaaS vs. SiteReady AI $79 Pre-CNY Lock & BYOC Escape Hatch.",
    regulatoryScope: "Regulation (EU) 2023/1542 Art. 13(6), Art. 77–78, Annex VI & Annex XIII",
    aboutTopics: [
      "EU Battery Digital Product Passport Cost Comparison",
      "BYOC CNAME & Self-Custody Escape Hatch",
      "Regulation (EU) 2023/1542 SMB Compliance TCO",
    ],
    citation_capsule_80w:
      "For SMB and mid-market battery exporters preparing for the 2027-02-18 Regulation (EU) 2023/1542 deadline, compliance routes diverge sharply in cost and domain lock-in: DIY builds require $12,000–$28,000 and 8–14 weeks; manual EU-Rep binders lack GS1 RBAC; and enterprise traceability suites charge $15,000–$45,000+/yr on vendor-locked URLs. SiteReady AI provides a $79 Pre-CNY CMYK K100 QR Lock (100% credited toward $420/yr Single or $1,420/yr Pro) with Customer BYOC CNAME and standalone Worker .zip self-custody.",
    structured_table: {
      caption: "2027 EU Battery Passport TCO, Pre-Press Lead Time & Domain Sovereignty Matrix",
      ariaLabel: "EU Battery Passport Cost Lead-Time and Vendor Lock-In Comparison Matrix",
      columns: [
        "Evaluation Dimension",
        "DIY In-House Build",
        "EU-Rep Manual PDF Binder",
        "Heavy Enterprise SaaS",
        "SiteReady AI Compiler",
      ],
      rows: [
        [
          "Upfront Pre-Print Entry Cost",
          "$12,000–$28,000 dev sprint",
          "$1,800–$4,500 per SKU dossier",
          "$15,000–$45,000+/yr annual contract",
          "$79 Pre-CNY QR Lock (100% credited)",
        ],
        [
          "Ongoing Annual Hosting TCO",
          "$1,500–$4,000/yr ops & VIES maintenance",
          "$1,200–$3,000/yr manual renewal fees",
          "$15,000–$45,000+/yr seat & volume tiers",
          "$499/yr Single ($420 net) or $1,499/yr Pro ($1,420 net)",
        ],
        [
          "Carton CMYK Vector Lead Time",
          "8–14 weeks engineering & QA",
          "3–6 weeks manual email turnaround",
          "6–12 weeks sales & onboarding calls",
          "< 10 minutes self-serve 0 0 0 1 EPS/PDF",
        ],
        [
          "Annex XIII VIES Repairer RBAC",
          "Must custom-code EU VIES SOAP + fallback",
          "Missing (exposes PDF or blocks repairers)",
          "Included behind complex ERP integration",
          "Built-in 3-tier RBAC + 24h VIES fallback",
        ],
        [
          "10-Year Domain Lock-In Risk",
          "Low (self-owned infra, high upkeep)",
          "High (static redirect breaks on switch)",
          "Severe (vendor subdomain printed on cartons)",
          "Zero: BYOC CNAME + standalone Worker .zip Escape Hatch",
        ],
      ],
    },
    sections: [
      {
        heading: "The Hidden Trap of Printing a Vendor's Subdomain on 50,000 Battery Cartons",
        paragraphs: [
          "Under Regulation (EU) 2023/1542 Articles 77 and 78, Digital Battery Passports must remain based on open, interoperable standards without locking Economic Operators into a single software supplier across a battery's 10-year service life. Yet most $15,000+/yr enterprise platforms encode their own proprietary domain directly inside your physical QR code.",
          "If that SaaS provider triples renewal fees in 2028, every laser-etched housing and printed carton already in European warehouses becomes a hostage. SiteReady AI solves this architecturally from day one: you point your own subdomain (e.g. `id.yourbrand.de`) via BYOC CNAME, and you can export a zero-dependency Cloudflare Worker + JSON snapshot `.zip` Escape Hatch at any moment.",
        ],
        checklist: [
          "Never print a third-party SaaS hostname onto physical battery casings or UN3480 outer cartons.",
          "Test your GTIN-14 check digit and canonical `/01/{gtin14}/...` URI free at /eu-battery/tools/gs1-battery-qr-checker.",
          "Verify that pre-press QR deliverables use pure `0 0 0 1 setcmykcolor` K100 vectors rather than sRGB PNG exports.",
          "Confirm your compliance compiler keeps `/01/*` views 100% cookie-free inside EU Western Europe (`weur` / `eu`) storage.",
        ],
      },
      {
        heading: "How the $79 Pre-CNY Lock -> $420 / $1,420 Net Annual Upgrade Math Works",
        paragraphs: [
          "Agile SMB exporters shipping 1 to 15 battery SKUs need carton print files months before ocean freight arrives in Rotterdam or Hamburg—not a 90-day enterprise procurement cycle. Pay $79 once (`LOCK_79` at /eu-battery?lock_mode=pre_cny) to bind your BYOC CNAME, reserve your GS1 route, and download factory-ready CMYK K100 EPS/PDF vectors immediately.",
          "When your accredited lab reports finalize, enter your $79 license key at checkout to apply a 100% credit: pay only $420/yr net for Single (1 model line) or $1,420/yr net for Pro (up to 15 model lines + verified `getecoback.com` German solar/storage payback calculator syndication). Pair it with /eu-battery/tools/bfsg-statement-generator to cover German storefront § 14 BFSG disclosures at zero extra tool cost.",
        ],
        checklist: [
          "Start with the $79 Pre-CNY CMYK K100 QR Lock at /eu-battery?lock_mode=pre_cny for immediate packaging sign-off.",
          "Redeem 100% of your $79 Lock toward Single ($420/yr net) or Pro ($1,420/yr net) once lab PDFs are ready.",
          "Remember the statutory boundary: your manufacturer/importer entity remains the EU Economic Operator while SiteReady AI compiles and mirrors your technical endpoints.",
        ],
      },
    ],
    faqs: [
      {
        question: "What happens to our printed QR codes if we stop using SiteReady AI in three years?",
        answer:
          "Because your QR codes encode your own BYOC subdomain (e.g. https://id.yourbrand.de/01/...) and SiteReady AI lets you download a standalone, zero-dependency Cloudflare Worker + JSON snapshot .zip Escape Hatch anytime, you simply point your DNS CNAME to your own Cloudflare Worker and every printed QR continues resolving seamlessly.",
      },
      {
        question: "Why not just link our carton QR code to a static PDF datasheet on Google Drive or Shopify?",
        answer:
          "A static PDF URL violates three core requirements of Regulation (EU) 2023/1542: it fails GS1 Digital Link / ISO 15459 URI resolution, cannot enforce Annex XIII Part B VIES legitimate-interest gating for repairers vs. public consumers, and often drops Shopify/CDN tracking cookies on a statutory compliance view.",
      },
      {
        question: "Is the $79 Pre-CNY QR Lock genuinely credited 100% toward annual plans?",
        answer:
          "Yes. Our 5-SKU Creem billing state machine verifies your active LOCK_79 license key server-side and unlocks dedicated net-difference SKUs: SINGLE_UPGRADE_420 ($420/yr instead of $499/yr) and PRO_UPGRADE_1420 ($1,420/yr instead of $1,499/yr).",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("en"),
    cta: buildCtaBundle("en"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "de/eu-battery-dpp-cost-comparison-matrix",
    slug: "eu-battery-dpp-cost-comparison-matrix",
    locale: "de",
    cluster: "VENDOR_COMPARISON_MATRIX",
    title: "EU-Batteriepass 2027 Kosten-, Vorlaufzeit- & Lock-in-Vergleichsmatrix für den Mittelstand",
    subtitle:
      "Objektiver TCO-Vergleich: Eigenentwicklung vs. manuelle EU-Rep-Ordner vs. $15k+/Jahr Enterprise-SaaS vs. SiteReady AI ($79 QR-Lock & BYOC Escape Hatch).",
    regulatoryScope: "Verordnung (EU) 2023/1542 Art. 13 Abs. 6, Art. 77–78, Anhang VI & Anhang XIII",
    aboutTopics: [
      "EU-Batteriepass Kostenvergleich Mittelstand",
      "BYOC CNAME & Self-Custody Escape Hatch",
      "Verordnung (EU) 2023/1542 TCO-Analyse",
    ],
    citation_capsule_80w:
      "Für mittelständische Batteriehersteller und D2C-Importeure unterscheiden sich die Lösungswege zum Stichtag 2027-02-18 der Verordnung (EU) 2023/1542 massiv bei Gesamtkosten und Domain-Abhängigkeit: Eigenentwicklungen kosten $12.000–$28.000 bei 8–14 Wochen Vorlauf, manuelle PDF-Ordner verletzen GS1-RBAC-Vorgaben und Enterprise-Plattformen binden Karton-QRs für $15.000–$45.000+/Jahr an fremde Domains. SiteReady AI kombiniert einen $79 CMYK-K100-QR-Lock (100 % Anrechnung auf $420 / $1.420 Jahresplan) mit eigener BYOC-Domain und Worker-.zip-Selbstverwahrung.",
    structured_table: {
      caption: "Gesamtkosten- (TCO), Druckvorlauf- und Domain-Souveränitäts-Matrix zum EU-Batteriepass 2027",
      ariaLabel: "Vergleichsmatrix Kosten Vorlaufzeit und Vendor-Lock-in für den EU-Batteriepass",
      columns: [
        "Bewertungskriterium",
        "Interne Eigenentwicklung",
        "Manueller EU-Rep PDF-Ordner",
        "Schwere Enterprise-SaaS",
        "SiteReady AI Compiler",
      ],
      rows: [
        [
          "Einstiegskosten vor Kartondruck",
          "$12.000–$28.000 Entwicklungsaufwand",
          "$1.800–$4.500 je SKU-Akte",
          "$15.000–$45.000+/Jahr Jahresvertrag",
          "$79 Pre-Shipment QR-Lock (100 % Anrechnung)",
        ],
        [
          "Laufende Jahreskosten (TCO)",
          "$1.500–$4.000/Jahr Betrieb & VIES-Pflege",
          "$1.200–$3.000/Jahr manuelle Pflegegebühr",
          "$15.000–$45.000+/Jahr Lizenzstaffeln",
          "$499/Jahr Single ($420 netto) / $1.499/Jahr Pro ($1.420 netto)",
        ],
        [
          "Vorlaufzeit bis CMYK-Druckdaten",
          "8–14 Wochen Entwicklung & Tests",
          "3–6 Wochen E-Mail-Abstimmung",
          "6–12 Wochen Vertriebs- & Onboarding-Workshops",
          "< 10 Minuten Self-Serve 0 0 0 1 EPS/PDF",
        ],
        [
          "Anhang XIII VIES-Werkstatt-RBAC",
          "EU-VIES-SOAP & Notfallmodus selbst programmieren",
          "Fehlt (PDF offen oder Werkstätten ausgesperrt)",
          "Nur über komplexe ERP-Projekte",
          "Integriertes 3-Stufen-RBAC + 24h VIES-Fallback",
        ],
        [
          "10-Jahres-Domain-Lock-in",
          "Gering (eigene Infrastruktur, hohe Wartung)",
          "Hoch (statische Links brechen bei Wechsel)",
          "Kritisch (Fremd-Subdomain auf tausenden Kartons)",
          "Null: Eigene BYOC-CNAME + Worker-.zip-Escape-Hatch",
        ],
      ],
    },
    sections: [
      {
        heading: "Das unterschätzte Risiko fremder Anbieter-Domains auf 50.000 gedruckten Kartons",
        paragraphs: [
          "Artikel 77 und 78 der Verordnung (EU) 2023/1542 verlangen offene, interoperable Standards ohne Abhängigkeit von proprietären Softwareanbietern über die gesamte zehnjährige Aufbewahrungsdauer. Dennoch codieren klassische $15.000+/Jahr Enterprise-Systeme ihre eigene Plattform-Domain direkt in den gedruckten QR-Code.",
          "Erhöht der Anbieter später die Jahresgebühren, lassen sich bereits ausgelieferte Batteriegehäuse im Handel nicht mehr umetikettieren. Bei SiteReady AI zeigt der QR-Code von Beginn an auf Ihre eigene BYOC-Subdomain (z. B. `id.ihremarke.de`), ergänzt um einen jederzeit exportierbaren, abhängigkeitsfreien Cloudflare-Worker-.zip-Escape-Hatch.",
        ],
        checklist: [
          "Niemals fremde SaaS-Domains auf Typenschilder oder UN3480-Umkartons drucken.",
          "GTIN-14 Modulo-10 Prüfziffern und GS1-Pfade vorab kostenfrei unter /eu-battery/tools/gs1-battery-qr-checker testen.",
          "Sicherstellen, dass Druckvektoren als reines Einplatten-Schwarz `0 0 0 1 setcmykcolor` vorliegen.",
          "Prüfen, dass /01/*-Dokumente vollständig cookie-frei in Westeuropa (Cloudflare weur / eu) ausgeliefert werden.",
        ],
      },
      {
        heading: "Transparente Anrechnungslogik: $79 Druck-Lock -> $420 / $1.420 Jahres-Upgrade",
        paragraphs: [
          "Mittelständische Marken mit 1 bis 15 Batterie-Modelllinien benötigen sofort druckfertige Kartonvektoren statt monatelanger Enterprise-Sales-Zyklen. Mit einmalig $79 (`LOCK_79` unter /eu-battery?lock_mode=pre_cny) sichern Sie Ihre BYOC-CNAME-Bindung sowie das CMYK-K100-Vektorpaket für das Druckhaus.",
          "Liegen die Laborberichte vor, wird der $79-Schlüssel zu 100 % verrechnet: Sie zahlen lediglich den Netto-Differenzbetrag von $420/Jahr für Single (1 Modelllinie) oder $1.420/Jahr für Pro (bis zu 15 Modelllinien inkl. Listung im deutschen Amortisationsrechner auf getecoback.com). Parallel steht /eu-battery/tools/bfsg-statement-generator für Ihre § 14 BFSG Shop-Erklärung kostenfrei bereit.",
        ],
        checklist: [
          "Mit dem $79 Pre-Shipment CMYK K100 QR-Lock unter /eu-battery?lock_mode=pre_cny die Druckfreigabe absichern.",
          "$79-Guthaben nach Laborabschluss zu 100 % auf Single ($420/Jahr netto) oder Pro ($1.420/Jahr netto) anrechnen.",
          "Gesetzliche Rollenverteilung beachten: Hersteller bzw. Importeur bleibt EU-Wirtschaftsakteur, SiteReady AI liefert die technische Compiler-Infrastruktur.",
        ],
      },
    ],
    faqs: [
      {
        question: "Was passiert mit unseren gedruckten QR-Codes, falls wir in einigen Jahren auf eigene Server wechseln möchten?",
        answer:
          "Da der QR-Code Ihre eigene BYOC-Subdomain (etwa https://id.ihremarke.de/01/...) trägt und Sie jederzeit den eigenständigen Cloudflare-Worker-.zip-Escape-Hatch samt JSON-Snapshot herunterladen können, schalten Sie lediglich Ihren DNS-CNAME um — jeder gedruckte Code bleibt ohne Unterbrechung erreichbar.",
      },
      {
        question: "Warum genügt kein einfacher QR-Link auf ein statisches PDF-Datenblatt im Webshop?",
        answer:
          "Ein statischer PDF-Link erfüllt weder die GS1-Digital-Link-Syntax (ISO/IEC 15459), noch trennt er öffentliche Verbraucherdaten von VIES-geschützten Werkstatt-Demontagedaten (Anhang XIII Teil B), noch verhindert er Shop-Tracking-Cookies auf gesetzlichen Pflichtdokumenten.",
      },
      {
        question: "Wird der $79 QR-Lock technisch garantiert zu 100 % auf den Jahresplan angerechnet?",
        answer:
          "Ja. Unser Creem-Lizenzsystem prüft Ihren aktiven LOCK_79-Schlüssel serverseitig und schaltet direkt die reduzierten Upgrade-SKUs frei: $420/Jahr statt $499/Jahr (Single) bzw. $1.420/Jahr statt $1.499/Jahr (Pro).",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("de"),
    cta: buildCtaBundle("de"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "zh/eu-battery-dpp-cost-comparison-matrix",
    slug: "eu-battery-dpp-cost-comparison-matrix",
    locale: "zh",
    cluster: "VENDOR_COMPARISON_MATRIX",
    title: "2027 欧盟电池护照成本、印箱交期与域名锁死风险对比矩阵（中小出海品牌选型指南）",
    subtitle:
      "客观 TCO 拆解：自研系统 vs 欧代手工 PDF 文件夹 vs $15k+/年重型企业级 SaaS vs SiteReady AI $79 节前锁码 + BYOC 自托管逃生舱。",
    regulatoryScope: "Regulation (EU) 2023/1542 Art. 13(6), Art. 77–78, Annex VI & Annex XIII",
    aboutTopics: [
      "欧盟数字电池护照成本对比矩阵",
      "BYOC CNAME 自有域名与 .zip 自托管逃生舱",
      "Regulation (EU) 2023/1542 中小品牌合规 TCO",
    ],
    citation_capsule_80w:
      "面对 2027-02-18 欧盟法规 Regulation (EU) 2023/1542 强制节点，中小电池出海品牌的四种路径在总拥有成本与域名控制权上差距悬殊：内部自研需投入 $12,000–$28,000 及 8–14 周工期；传统欧代手工文档缺失 GS1 与 VIES 权限门控；重型 SaaS 年费高达 $15,000–$45,000+ 且将第三方域名印死在纸箱上。SiteReady AI 提供 $79 节前 CMYK K100 锁码（100% 抵扣 $420 / $1,420 年费）及 BYOC 自有域名与 Worker .zip 逃生舱。",
    structured_table: {
      caption: "2027 欧盟电池护照四种落地路径总成本（TCO）、印前周期与十年自主权对比表",
      ariaLabel: "欧盟电池护照四种方案成本交期与供应商锁定对比矩阵",
      columns: [
        "核心评估维度",
        "团队内部从零自研",
        "传统欧代手工 PDF 归档",
        "重型企业级溯源 SaaS",
        "SiteReady AI 合规编译器",
      ],
      rows: [
        [
          "印箱前首期启动成本",
          "$12,000–$28,000 研发人力成本",
          "$1,800–$4,500 / 单 SKU 资料费",
          "$15,000–$45,000+/年 起签合同",
          "$79 节前印刷锁码（100% 全额抵扣年费）",
        ],
        [
          "后续年度运维总成本",
          "$1,500–$4,000/年 服务器与税号接口维护",
          "$1,200–$3,000/年 人工变更续费",
          "$15,000–$45,000+/年 按席位与赋码量阶梯收费",
          "$499/年 Single（净补 $420）或 $1,499/年 Pro（净补 $1,420）",
        ],
        [
          "印刷级矢量码交付周期",
          "8–14 周开发联调测试",
          "3–6 周邮件往返人工出稿",
          "6–12 周销售谈判与实施培训",
          "< 10 分钟自助导出 0 0 0 1 纯黑 EPS/PDF",
        ],
        [
          "附件 XIII VIES 维修门控",
          "需自行开发欧盟 VIES SOAP 核验与容灾",
          "无（要么裸奔泄密 BOM，要么违规拒访）",
          "需对接复杂 ERP 方可启用",
          "开箱即用三级 RBAC + 24h VIES 降级容灾",
        ],
        [
          "十年期域名被绑架风险",
          "低（自有架构，但长期维护负担重）",
          "高（静态短链一旦更换服务商即失效）",
          "极高（供应商域名直接印死在数万只彩盒上）",
          "零锁死：BYOC CNAME 自有域名 + 独立 Worker .zip 逃生舱",
        ],
      ],
    },
    sections: [
      {
        heading: "最大隐形陷阱：千万别把第三方 SaaS 的域名镭雕在 50,000 台出货电池外壳上！",
        paragraphs: [
          "欧盟法规 (EU) 2023/1542 第 77 至 78 条明确要求数字电池护照基于开放互操作标准，并在长达 10 年的生命周期内保障可持续访问。然而传统年费 $15,000+ 的重型平台往往将平台自己的二级域名直接编码进您的物理二维码中。",
          "一旦第二年服务商涨价两倍，您发往欧洲仓库的数万只彩盒与镭雕外壳就会沦为人质。SiteReady AI 从底层架构彻底消除该隐患：打码首日即绑定您品牌自己的二级域名（BYOC CNAME，如 `id.yourbrand.de`），且随时支持一键下载零外部依赖的 Cloudflare Worker + JSON 快照 `.zip` 自托管逃生舱。",
        ],
        checklist: [
          "严禁将任何第三方软件商域名印上电池铭牌或 UN3480 危险品外箱。",
          "先用免费工具 /eu-battery/tools/gs1-battery-qr-checker 核验 14 位 GTIN 校验位与 `/01/{gtin14}/...` 标准路径。",
          "确认印前交付件为纯正 `0 0 0 1 setcmykcolor` 单黑 K100 矢量图，而非普通网页截屏 PNG。",
          "确认 `/01/*` 护照宿主位于欧盟西欧（Cloudflare `weur` / `eu`）节点且 100% 零追踪 Cookie。",
        ],
      },
      {
        heading: "算清中小品牌最划算的账：$79 节前锁码 -> 100% 抵扣 $420 / $1,420 年度套餐",
        paragraphs: [
          "拥有 1 至 15 个主力电池 SKU 的敏捷出海品牌需要的是赶在工厂放假前定稿刀版，而不是漫长的企业级商务报价。只需支付一次 $79（`LOCK_79`，入口 /eu-battery?lock_mode=pre_cny），即可绑定 BYOC CNAME、锁定 GS1 官方路由并立即下载包装厂直用 CMYK K100 EPS/PDF 矢量包。",
          "待海运途中实验室正式报告签发后，结账输入 $79 许可证密钥即可 100% 全额抵扣：Single 单产品线仅需净补 $420/年（原价 $499/年），Pro 多产品线（最多 15 个系列 + 德国 `getecoback.com` 回本计算器核验导流权益）仅需净补 $1,420/年（原价 $1,499/年）。同时可免费搭配 /eu-battery/tools/bfsg-statement-generator 完成德国独立站 § 14 BFSG 合规声明。",
        ],
        checklist: [
          "立即前往 /eu-battery?lock_mode=pre_cny 以 $79 完成印前锁码与 K100 刀版下载。",
          "实验室数据齐备后凭 $79 密钥 100% 抵扣升级 Single（净付 $420/年）或 Pro（净付 $1,420/年）。",
          "明确权责边界：制造商或欧盟进口商保留法定经济运营商身份，SiteReady AI 提供高可靠技术编译与西欧边缘镜像。",
        ],
      },
    ],
    faqs: [
      {
        question: "如果三年后我们想迁回自家团队运维，已经印出去的几万个二维码会失效吗？",
        answer:
          "完全不会失效。因为二维码内编码的是您自己的 BYOC 二级域名（如 https://id.yourbrand.de/01/...），且您随时可从后台导出独立零依赖的 Cloudflare Worker + JSON 数据快照 .zip 逃生舱，只需切换一条 DNS CNAME 解析即可无缝接管全部存量二维码。",
      },
      {
        question: "为什么不能直接在纸箱上印一个指向 Shopify 或网盘静态 PDF 说明书的二维码？",
        answer:
          "静态 PDF 链接同时违反三项法规硬指标：不符合 GS1 Digital Link / ISO 15459 标准解析语法、无法按附件 XIII 第 B 部分区分公众参数与欧盟 VIES 税号核验的维修商拆解数据、且往往携带电商平台营销 Cookie 违反法定文档隐私红线。",
      },
      {
        question: "$79 节前锁码真的可以 100% 全额抵扣后续年费吗？",
        answer:
          "是的。我们的 Creem 五档计费状态机会在服务端核验您有效的 LOCK_79 密钥，直接解锁净差价升级商品：SINGLE_UPGRADE_420（仅付 $420/年）与 PRO_UPGRADE_1420（仅付 $1,420/年）。",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("zh"),
    cta: buildCtaBundle("zh"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
];

const MICRO_TOOL_DEFINITIONS: ReadonlyArray<MicroToolDefinition> = [
  {
    dbSlug: "tool/gs1-battery-qr-checker",
    toolSlug: "gs1-battery-qr-checker",
    path: "/eu-battery/tools/gs1-battery-qr-checker",
    cluster: "FREE_COMPLIANCE_MICROTOOL",
    locale: "en",
    title: "Free GS1 EU Battery Passport QR Check-Digit & CMYK K100 Pre-Press Checker",
    subtitle:
      "Zero-login SSR validator for GTIN-8/12/13/14 Modulo-10 check digits, canonical /01/{gtin14}/21/{serial} or /10/{batch} URIs, and >= 12mm CMYK K100 carton specs.",
    aboutTopics: [
      "GS1 Digital Link Modulo-10 Validator",
      "Regulation (EU) 2023/1542 Art. 13(6) & Art. 77 QR",
      "CMYK K100 0 0 0 1 Packaging Pre-Press",
    ],
    citation_capsule_80w:
      "Every EU Battery Digital Product Passport (Article 77, /01/{gtin14}/21/{serial}) and portable battery label QR (Article 13(6), /01/{gtin14}/10/{batch}) under Regulation (EU) 2023/1542 effective 2027-02-18 must pass strict GS1 Modulo-10 check-digit verification and ISO/IEC 18004 print grading. Production carton die-lines require a >= 12mm x 12mm symbol, a four-module quiet zone, and single-plate pure CMYK K100 (0 0 0 1 setcmykcolor) vectors rather than four-color RGB rich black to prevent flexographic plate misregistration.",
    structured_table: {
      caption: "GS1 Digital Link & CMYK K100 Battery QR Pre-Press Verification Rules",
      ariaLabel: "GS1 Digital Link and CMYK K100 Battery QR Pre-Press Specification Matrix",
      columns: ["Check Layer", "Statutory / ISO Standard", "Pass Threshold", "Failure Consequence"],
      rows: [
        [
          "GTIN Modulo-10 Check Digit",
          "GS1 General Specifications § 7.9",
          "Weights [3,1,3,1...] on 13-digit prefix match digit 14",
          "Customs & retail GS1 resolvers reject malformed GTIN",
        ],
        [
          "GS1 Application Identifier Path",
          "Art. 77 AI(21) / Art. 13(6) AI(10)",
          "/01/{gtin14}/21/{serial} or /01/{gtin14}/10/{batch} (1..20 Charset 82)",
          "Non-standard query URLs fail interoperable EU registry checks",
        ],
        [
          "Physical Symbol Edge Size",
          "ISO/IEC 18004 & ISO/IEC 15415",
          ">= 12.0 mm x 12.0 mm (15–22 mm recommended on Kraft cartons)",
          "Ink dot gain collapses dense 37x37 module matrices below 12mm",
        ],
        [
          "Quiet Zone & Ink Separation",
          "PostScript CMYK Pre-Press Rule",
          "4-module light margin + pure 0 0 0 1 setcmykcolor (C0 M0 Y0 K100)",
          "RGB rich-black (C75 M68 Y67 K90) smudges on corrugated flexo presses",
        ],
      ],
    },
    faqs: [
      {
        question: "How is the GS1 Modulo-10 check digit calculated for a 13-digit EAN or 14-digit GTIN?",
        answer:
          "Left-pad the GTIN to 14 digits with leading zeros, multiply the first 13 data digits from left to right by alternating weights [3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3], sum the products, and compute (10 - (sum mod 10)) mod 10.",
      },
      {
        question: "When should I choose ITEM_DPP (/21/{serial}) versus BATCH_QR (/10/{batch})?",
        answer:
          "Choose ITEM_DPP (/01/{gtin14}/21/{serial}) for all LMT 36V/48V E-bike/E-scooter batteries (regardless of kWh) and for >2 kWh balcony/home/industrial storage under Article 77. Choose BATCH_QR (/01/{gtin14}/10/{batch}) for <=2 kWh non-LMT portable batteries under Article 13(6).",
      },
      {
        question: "Why does printing an sRGB QR PNG onto corrugated battery cartons cause customs scan failures?",
        answer:
          "RIP software converts sRGB black into 4-plate CMYK rich black. Minor plate drift blurs high-density GS1 URL modules. Pure `0 0 0 1 setcmykcolor` vectors print exclusively on the black K plate for crisp ISO/IEC 15415 Grade B+ edges.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("en"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
  {
    dbSlug: "tool/bfsg-statement-generator",
    toolSlug: "bfsg-statement-generator",
    path: "/eu-battery/tools/bfsg-statement-generator",
    cluster: "FREE_COMPLIANCE_MICROTOOL",
    locale: "en",
    title: "Free German BFSG § 14 Barrierefreiheitserklärung & WCAG 2.2 AA Statement Generator",
    subtitle:
      "Zero-login SSR bilingual (German / English) statutory accessibility statement compiler for SMB & Mid-Market D2C storefronts selling into Germany.",
    aboutTopics: [
      "BFSG § 14 Barrierefreiheitserklärung",
      "Directive (EU) 2019/882 (EAA) & EN 301 549 v4.1.1",
      "WCAG 2.2 Level AA E-Commerce Conformance",
    ],
    citation_capsule_80w:
      "Section 14 and Annex 3 of Germany's Barrierefreiheitsstärkungsgesetz (BFSG), implementing EU Directive 2019/882 alongside EN 301 549 v4.1.1 and WCAG 2.2 Level AA, require covered B2C online shops to publish a plain-language Barrierefreiheitserklärung disclosing conformance status, known technical barriers, consumer feedback channels, and the MLBF Magdeburg market surveillance authority. Automated DOM checks verify ~35% of machine-testable WCAG 2.2 AA rules and must be paired with manual keyboard and screen-reader testing.",
    structured_table: {
      caption: "German BFSG § 3 / § 14, EN 301 549 v4.1.1 & WCAG 2.2 AA Storefront Conformance Mapping",
      ariaLabel: "German BFSG Section 3 EN 301 549 and WCAG 2.2 AA E-Commerce Conformance Mapping",
      columns: ["BFSG / EN 301 549 Clause", "WCAG 2.2 AA Criterion", "Storefront Requirement", "Test Method"],
      rows: [
        [
          "EN 301 549 § 9.2.4.11",
          "2.4.11 Focus Not Obscured (Minimum)",
          "Sticky headers, cookie banners & cart drawers must never hide keyboard focus outlines",
          "Manual keyboard Tab traversal",
        ],
        [
          "EN 301 549 § 9.2.5.8",
          "2.5.8 Target Size (Minimum)",
          "Variant selectors, quantity buttons & close icons must be >= 24x24 CSS pixels",
          "Computed box-model audit",
        ],
        [
          "EN 301 549 § 9.1.4.3",
          "1.4.3 Contrast (Minimum)",
          "Product prices, SKU badges & checkout hints must maintain >= 4.5:1 contrast ratio",
          "CSS token contrast check + manual states",
        ],
        [
          "EN 301 549 § 9.1.3.1 / § 9.4.1.2",
          "1.3.1 Info & Relationships / 4.1.2 Name, Role, Value",
          "Every form input, `<html lang>`, image alt & landmark must expose deterministic DOM labels",
          "Automated DOM (~35%) + screen reader",
        ],
        [
          "§ 14 BFSG & Anlage 3 BFSGV",
          "Statutory Transparency & MLBF Escalation",
          "Publish German Barrierefreiheitserklärung with feedback email & MLBF Magdeburg contact",
          "Public footer link verification",
        ],
      ],
    },
    faqs: [
      {
        question: "Where should the generated Barrierefreiheitserklärung be placed on a Shopify or WooCommerce store?",
        answer:
          "Publish the German statement at a clean permanent URL such as `/pages/barrierefreiheit` (and `/pages/accessibility` for English) and link it visibly in the global site footer next to Impressum, AGB, and Datenschutzerklärung.",
      },
      {
        question: "Why does the generator explicitly include a ~35% automated DOM coverage disclaimer?",
        answer:
          "Truthfulness is both an engineering fact and a legal safeguard: automated HTML DOM analysis detects ~35% of WCAG 2.2 AA rules (such as missing `<html lang>`, alt attributes, form labels, headings, landmarks, and empty links) and is not legal advice. Keyboard focus traps, live regions, and screen-reader usability require manual verification.",
      },
      {
        question: "Why are Tier-1 listed energy conglomerates blocked from this free SMB generator?",
        answer:
          "Under SiteReady AI's strict Negative ICP Mandate, our tools and compilers are dedicated exclusively to agile SMB and Mid-Market D2C brands and OEMs—never Tier-1 listed enterprises.",
      },
    ],
    liabilityAndWcagNotice: buildLiabilityAndWcagNotice("en"),
    updatedAt: DEFAULT_UPDATED_AT,
  },
];

/**
 * Verifies at runtime/test-time that all 15 seed guides and 2 micro-tools
 * contain ZERO Negative ICP brand tokens/domains and meet statutory capsule/table/FAQ minimums.
 */
export function assertSeedClustersNegativeIcpClean(): {
  guideCount: number;
  toolCount: number;
} {
  for (const guide of SEED_GUIDES) {
    const serialized = JSON.stringify(guide);
    const check = validateZeroNegativeIcpInText(serialized);
    if (!check.clean) {
      throw new Error(
        `Negative ICP violation in seed guide "${guide.dbSlug}": ${check.violations.join(", ")}`
      );
    }
    if (guide.structured_table.rows.length < 4) {
      throw new Error(`Guide "${guide.dbSlug}" must have at least 4 structured_table rows.`);
    }
    if (guide.faqs.length < 3) {
      throw new Error(`Guide "${guide.dbSlug}" must have at least 3 FAQs.`);
    }
  }

  for (const tool of MICRO_TOOL_DEFINITIONS) {
    const serialized = JSON.stringify(tool);
    const check = validateZeroNegativeIcpInText(serialized);
    if (!check.clean) {
      throw new Error(
        `Negative ICP violation in micro-tool "${tool.dbSlug}": ${check.violations.join(", ")}`
      );
    }
    if (tool.structured_table.rows.length < 4) {
      throw new Error(`Micro-tool "${tool.dbSlug}" must have at least 4 structured_table rows.`);
    }
    if (tool.faqs.length < 3) {
      throw new Error(`Micro-tool "${tool.dbSlug}" must have at least 3 FAQs.`);
    }
  }

  return {
    guideCount: SEED_GUIDES.length,
    toolCount: MICRO_TOOL_DEFINITIONS.length,
  };
}

export function listAllSeedGuides(): ReadonlyArray<SeedGuideEntry> {
  return SEED_GUIDES;
}

export function listMicroToolDefinitions(): ReadonlyArray<MicroToolDefinition> {
  return MICRO_TOOL_DEFINITIONS;
}

export function getMicroToolDefinition(toolSlug: SeoMicroToolSlug): MicroToolDefinition {
  const found = MICRO_TOOL_DEFINITIONS.find((t) => t.toolSlug === toolSlug);
  if (!found) {
    throw new Error(`Unknown micro-tool slug: ${toolSlug}`);
  }
  return found;
}

export function getSeedGuideByLocaleAndSlug(
  locale: string,
  slug: string
): SeedGuideEntry | null {
  const normLocale = locale.trim().toLowerCase();
  const normSlug = slug.trim().toLowerCase();
  if (!isSeoGuideLocale(normLocale) || !isSeoTopicSlug(normSlug)) {
    return null;
  }
  return (
    SEED_GUIDES.find((g) => g.locale === normLocale && g.slug === normSlug) ?? null
  );
}

/**
 * Builds exact reciprocal `hreflang` alternates (`zh-CN`, `en`, `de`, `x-default`)
 * and self-referencing `canonical` URL for a programmatic guide topic.
 */
export function buildReciprocalHreflangAlternates(
  topicSlug: string,
  currentLocale: SeoGuideLocale,
  origin: string = DEFAULT_SITE_ORIGIN
): ReciprocalHreflangAlternates {
  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  const encodedSlug = encodeURIComponent(topicSlug.trim());
  return {
    canonical: `${cleanOrigin}/eu-battery/guides/${currentLocale}/${encodedSlug}`,
    languages: {
      "zh-CN": `${cleanOrigin}/eu-battery/guides/zh/${encodedSlug}`,
      en: `${cleanOrigin}/eu-battery/guides/en/${encodedSlug}`,
      de: `${cleanOrigin}/eu-battery/guides/de/${encodedSlug}`,
      "x-default": `${cleanOrigin}/eu-battery/guides/en/${encodedSlug}`,
    },
  };
}

function escapeGfmCell(cell: string): string {
  return cell.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").trim();
}

/**
 * Renders a SeedGuideEntry as clean, structured UTF-8 Markdown (`text/markdown; charset=utf-8`)
 * for AI search/citation retrieval agents (`Accept: text/markdown` or `?format=md`).
 */
export function renderGuideAsMarkdown(
  guide: SeedGuideEntry,
  origin: string = DEFAULT_SITE_ORIGIN
): string {
  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  const alternates = buildReciprocalHreflangAlternates(guide.slug, guide.locale, cleanOrigin);

  const tableHeader = `| ${guide.structured_table.columns.map(escapeGfmCell).join(" | ")} |`;
  const tableDivider = `| ${guide.structured_table.columns.map(() => "---").join(" | ")} |`;
  const tableRows = guide.structured_table.rows
    .map((row) => `| ${row.map(escapeGfmCell).join(" | ")} |`)
    .join("\n");

  const sectionBlocks = guide.sections
    .map((sec) => {
      const paras = sec.paragraphs.join("\n\n");
      const checks = sec.checklist.map((item) => `- [ ] ${item}`).join("\n");
      return `## ${sec.heading}\n\n${paras}\n\n${checks}`;
    })
    .join("\n\n");

  const faqHeading =
    guide.locale === "zh"
      ? "## 常见问题解答 (FAQ)"
      : guide.locale === "de"
        ? "## Häufig gestellte Fragen (FAQ)"
        : "## Frequently Asked Questions (FAQ)";

  const faqBlocks = guide.faqs
    .map((f) => `### ${f.question}\n\n${f.answer}`)
    .join("\n\n");

  const ctaHeading =
    guide.locale === "zh"
      ? "## 立即行动与免费合规工具"
      : guide.locale === "de"
        ? "## Nächste Schritte & Kostenlose Compliance-Tools"
        : "## Next Steps & Free Compliance Micro-Tools";

  return [
    `# ${guide.title}`,
    "",
    `${guide.subtitle}`,
    "",
    `- **Canonical URL**: ${alternates.canonical}`,
    `- **Cluster**: \`${guide.cluster}\``,
    `- **Statutory Scope**: ${guide.regulatoryScope}`,
    `- **Last Updated**: ${guide.updatedAt.slice(0, 10)}`,
    "",
    `> ${guide.citation_capsule_80w}`,
    "",
    `## ${guide.structured_table.caption}`,
    "",
    tableHeader,
    tableDivider,
    tableRows,
    "",
    sectionBlocks,
    "",
    faqHeading,
    "",
    faqBlocks,
    "",
    ctaHeading,
    "",
    `- **${guide.cta.lockLabel}**: ${cleanOrigin}${guide.cta.lockHref}`,
    `  ${guide.cta.upgradeNote}`,
    `- **${guide.cta.qrToolLabel}**: ${cleanOrigin}${guide.cta.qrToolHref}`,
    `- **${guide.cta.bfsgToolLabel}**: ${cleanOrigin}${guide.cta.bfsgToolHref}`,
    "",
    "## Reciprocal Language Editions (hreflang)",
    "",
    `- **Deutsch (de)**: ${alternates.languages.de}`,
    `- **English (en / x-default)**: ${alternates.languages.en}`,
    `- **中文 (zh-CN)**: ${alternates.languages["zh-CN"]}`,
    "",
    "---",
    "",
    `_${guide.liabilityAndWcagNotice}_`,
    "",
  ].join("\n");
}

/**
 * Convenience helper for Edge Middleware / Route Handlers serving `Accept: text/markdown` or `?format=md`.
 */
export function buildGuideMarkdownResponse(
  locale: string,
  slug: string,
  origin: string = DEFAULT_SITE_ORIGIN
): Response {
  const guide = getSeedGuideByLocaleAndSlug(locale, slug);
  if (!guide) {
    return new Response("Guide not found.\n", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }
  const md = renderGuideAsMarkdown(guide, origin);
  return new Response(md, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}

/**
 * Idempotently seeds all 15 trilingual programmatic guides (`${locale}/${slug}`)
 * and 2 zero-login compliance micro-tools (`tool/${toolSlug}`) into `DB_EU.seo_programmatic_pages`,
 * preserving existing 7-day view/conversion telemetry counters on conflict.
 */
export async function seedProgrammaticSeoPagesInDb(
  db: D1DatabaseLike,
  nowIso: string = new Date().toISOString()
): Promise<{
  seededGuides: number;
  seededTools: number;
  totalRows: number;
  slugs: string[];
}> {
  assertSeedClustersNegativeIcpClean();

  const upsertSql = `
    INSERT INTO seo_programmatic_pages (
      slug,
      cluster,
      locale,
      title,
      citation_capsule_80w,
      structured_table_json,
      faq_json,
      active,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(slug) DO UPDATE SET
      cluster = excluded.cluster,
      locale = excluded.locale,
      title = excluded.title,
      citation_capsule_80w = excluded.citation_capsule_80w,
      structured_table_json = excluded.structured_table_json,
      faq_json = excluded.faq_json,
      active = 1,
      updated_at = excluded.updated_at
  `;

  const statements = [];
  const slugs: string[] = [];

  for (const guide of SEED_GUIDES) {
    slugs.push(guide.dbSlug);
    statements.push(
      db
        .prepare(upsertSql)
        .bind(
          guide.dbSlug,
          guide.cluster,
          guide.locale,
          guide.title,
          guide.citation_capsule_80w,
          JSON.stringify(guide.structured_table),
          JSON.stringify(guide.faqs),
          nowIso
        )
    );
  }

  for (const tool of MICRO_TOOL_DEFINITIONS) {
    slugs.push(tool.dbSlug);
    statements.push(
      db
        .prepare(upsertSql)
        .bind(
          tool.dbSlug,
          tool.cluster,
          tool.locale,
          tool.title,
          tool.citation_capsule_80w,
          JSON.stringify(tool.structured_table),
          JSON.stringify(tool.faqs),
          nowIso
        )
    );
  }

  await db.batch(statements);

  return {
    seededGuides: SEED_GUIDES.length,
    seededTools: MICRO_TOOL_DEFINITIONS.length,
    totalRows: statements.length,
    slugs,
  };
}
