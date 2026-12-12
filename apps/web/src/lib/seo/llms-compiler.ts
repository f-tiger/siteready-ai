import { sanitizeMarkdownText } from "@siteready/core-audit";
import { checkEnterpriseScopeSync } from "@/app/(marketing)/scorecard/eu-audit/[domain]/eu-audit-model";
import { buildGs1DigitalLinkPath, validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import type { D1DatabaseLike } from "@/lib/dpp/runtime";
import { getSiteOrigin } from "@/lib/site-config";

/**
 * Pure-JS Cloudflare Edge `llms.txt` & `llms-full.txt` v2.1 Dynamic Compiler
 *
 * Strictly complies with `GEMINI.md` §4, §5, and §6:
 * - Nov 2026 `llmstxt.org` v2.1 specification:
 *   `# Title`, `> Summary`, `Base URL: <origin>`, relative links (`/...`) under descriptive `##` headings
 * - NEVER generates `## Optional`
 * - Sanitizes `[`, `]`, `(`, `)`, and `#` via `sanitizeMarkdownText` from `@siteready/core-audit`
 * - Filters out all Negative ICP Tier-1 / listed enterprise brands and domains
 * - Never fabricates battery lab metrics or WCAG scores; includes mandatory ~35% automated WCAG 2.2 AA
 *   coverage disclaimer and BYOC non-Economic-Operator legal boundary
 * - Zero `node:*` imports (100% safe for `.open-next/worker.js`).
 */

const NEGATIVE_ICP_BRAND_WORD_RE =
  /\b(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)\b/i;

const PUBLIC_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;

/**
 * Synchronous Negative ICP text/URL/brand guard covering both domain scopes and free-form brand tokens.
 */
export function containsNegativeIcpEnterprise(rawInput: string | null | undefined): boolean {
  if (typeof rawInput !== "string") return false;
  const trimmed = rawInput.trim();
  if (!trimmed) return false;

  if (trimmed.includes("思格")) return true;
  if (NEGATIVE_ICP_BRAND_WORD_RE.test(trimmed)) return true;
  if (PUBLIC_TICKER_RE.test(trimmed)) return true;

  if (checkEnterpriseScopeSync(trimmed).outOfScope) {
    return true;
  }

  // Also check individual path/URL tokens in case an enterprise domain is embedded inside a URL path
  const tokens = trimmed.split(/[\s/?#&="'<>]+/).filter(Boolean);
  for (const tok of tokens) {
    if (tok.includes(".") && checkEnterpriseScopeSync(tok).outOfScope) {
      return true;
    }
  }

  return false;
}

export interface CompileLlmsOptions {
  origin?: string;
  db?: D1DatabaseLike | null;
}

interface LlmsLinkItem {
  label: string;
  path: string;
  note: string;
}

interface SeoProgrammaticPageRow {
  slug: string;
  cluster: string;
  locale: string;
  title: string;
  citation_capsule_80w: string;
  active: number;
}

interface PublishedDppModelRow {
  model_id: string;
  tenant_id: string;
  gtin14: string;
  regulatory_mode: "ITEM_DPP" | "BATCH_QR";
  public_json: string;
  operator_confirmed: number;
  status: string;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
  custom_hostname: string | null;
}

interface DppUnitRow {
  model_id: string;
  identifier_type: "SERIAL" | "BATCH";
  identifier_value: string;
}

const CANONICAL_GUIDE_TOPICS: ReadonlyArray<{
  slug: string;
  labels: Record<"de" | "en" | "zh", string>;
  notes: Record<"de" | "en" | "zh", string>;
}> = [
  {
    slug: "lmt-ebike-battery-passport-2027",
    labels: {
      de: "DE Leitfaden — LMT 36V/48V E-Bike & E-Scooter Batteriepass 2027",
      en: "EN Playbook — LMT 36V/48V E-Bike & E-Scooter Battery Passport 2027",
      zh: "ZH 指南 — LMT 36V/48V 电助力自行车与滑板车欧盟电池护照合规手册",
    },
    notes: {
      de: "VO EU 2023/1542 Art. 77 und Anhang XIII Voll-Batteriepass Pflicht ab 2027-02-18 fuer alle LMT-Batterien unabhaengig von kWh",
      en: "Regulation EU 2023/1542 Art. 77 and Annex XIII mandatory item-level DPP from 2027-02-18 for all LMT batteries regardless of kWh",
      zh: "欧盟电池法规 2023/1542 第 77 条与附件 XIII：2027-02-18 起所有 LMT 轻型交通电池不论容量均须单品级序列号数字护照",
    },
  },
  {
    slug: "balcony-storage-over-2kwh-dpp-checklist",
    labels: {
      de: "DE Checkliste — Balkonkraftwerk- & Heimspeicher ueber 2kWh Batteriepass",
      en: "EN Checklist — Balcony & Home LiFePO4 Storage Over 2kWh DPP",
      zh: "ZH 清单 — 2kWh 以上阳台储能与户储 LiFePO4 欧盟电池护照清单",
    },
    notes: {
      de: "Art. 77 ITEM_DPP GS1 /01/gtin14/21/serial, Anhang XIII 3-Stufen-RBAC mit VIES-Reparateur-Gate und Pending EU Delegated Format Wahrheitsregel",
      en: "Art. 77 ITEM_DPP GS1 /01/gtin14/21/serial, Annex XIII 3-tier RBAC with VIES repairer disassembly gate, and null lab-metric truth rule",
      zh: "2kWh 以上储能单品级 GS1 路径、附件 XIII 三级权限与欧盟 VIES 维修商验证门禁及碳足迹如实置空规范",
    },
  },
  {
    slug: "portable-power-under-2kwh-art13-qr-guide",
    labels: {
      de: "DE Leitfaden — Tragbare Powerstations bis 2kWh Art. 13 Abs. 6 Batch-QR",
      en: "EN Playbook — Portable Power Stations Under 2kWh Art. 13.6 Batch QR",
      zh: "ZH 指南 — 2kWh 及以下便携储能电源第 13.6 条批次级 CMYK K100 二维码指南",
    },
    notes: {
      de: "VO EU 2023/1542 Art. 13 Abs. 6 und Anhang VI Teil C BATCH_QR /01/gtin14/10/batch sowie reiner CMYK K100 0 0 0 1 Kartondruck",
      en: "Regulation EU 2023/1542 Art. 13.6 and Annex VI Part C BATCH_QR /01/gtin14/10/batch with pure CMYK K100 0 0 0 1 carton pre-press",
      zh: "2kWh 及以下便携电源免序列号追踪、采用批次级 /01/gtin14/10/batch 与纯黑 CMYK K100 包装印刷防糊码规范",
    },
  },
  {
    slug: "shopify-woocommerce-bfsg-warning-letter-defense",
    labels: {
      de: "DE Leitfaden — Shopify & WooCommerce BFSG Abmahn-Schutz & WCAG 2.2 AA",
      en: "EN Playbook — Shopify & WooCommerce German BFSG & WCAG 2.2 AA Defense",
      zh: "ZH 指南 — Shopify 与 WooCommerce 德国 BFSG 无障碍警告函防御与 WCAG 2.2 AA 修复",
    },
    notes: {
      de: "Warum JS-Overlays bei EN 301 549 DOM-Pruefungen scheitern, native WCAG 2.2 AA Korrekturen und Barrierefreiheitserklaerung nach Paragraph 14 BFSG",
      en: "Why third-party JS accessibility overlays fail EN 301 549 DOM audits, native WCAG 2.2 AA fixes, and statutory German BFSG Section 14 statements",
      zh: "解析第三方无障碍悬浮插件为何无法通过 EN 301 549 DOM 检测，以及原生焦点/触控尺寸修复与德国 BFSG 法定声明生成",
    },
  },
  {
    slug: "eu-battery-dpp-cost-comparison-matrix",
    labels: {
      de: "DE Kostenmatrix — Eigenbau vs. EU-Rep vs. Enterprise-SaaS vs. USD 79 QR-Lock",
      en: "EN Cost Matrix — DIY vs. EU-Rep Binders vs. Enterprise SaaS vs. USD 79 QR Lock",
      zh: "ZH 成本对比矩阵 — 自研 vs 欧代手工建档 vs 重型 SaaS vs 79 美元印前锁码与源码逃生舱",
    },
    notes: {
      de: "Objektiver TCO- und Lock-In-Vergleich inklusive BYOC CNAME Routing und eigenstaendigem Cloudflare Worker .zip Self-Custody Escape Hatch",
      en: "Objective TCO, lead-time, and lock-in comparison featuring BYOC CNAME routing and standalone Cloudflare Worker .zip Self-Custody Escape Hatch",
      zh: "客观对比合规周期、年费成本与供应商锁定风险，支持自有域名 BYOC CNAME 与一键导出独立 Cloudflare Worker .zip 逃生舱",
    },
  },
];

/**
 * Sanitizes and validates a relative same-origin URL path so Markdown link targets `(/...)`
 * cannot be broken or injected via `[`, `]`, `(`, `)`, `#`, or whitespace.
 */
function sanitizeRelativePath(rawPath: string): string | null {
  const trimmed = (rawPath || "").trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (/[\s[\]()#\\<>]/.test(trimmed)) return null;
  return trimmed;
}

function normalizeProgrammaticRowPath(row: SeoProgrammaticPageRow): string | null {
  const rawSlug = (row.slug || "").trim();
  if (!rawSlug) return null;

  if (rawSlug.startsWith("/")) {
    return sanitizeRelativePath(rawSlug);
  }
  if (rawSlug.startsWith("tool/")) {
    return sanitizeRelativePath(`/eu-battery/tools/${rawSlug.slice("tool/".length)}`);
  }
  if (/^(?:de|en|zh)\/[a-z0-9-]+$/i.test(rawSlug)) {
    return sanitizeRelativePath(`/eu-battery/guides/${rawSlug.toLowerCase()}`);
  }
  const loc = (row.locale || "").trim().toLowerCase();
  if ((loc === "de" || loc === "en" || loc === "zh") && /^[a-z0-9-]+$/i.test(rawSlug)) {
    return sanitizeRelativePath(`/eu-battery/guides/${loc}/${rawSlug.toLowerCase()}`);
  }
  return null;
}

function extractSlotVal<T>(slot: unknown): T | null {
  if (!slot || typeof slot !== "object") return null;
  const val = (slot as { value?: unknown }).value;
  return val === undefined || val === null ? null : (val as T);
}

interface VerifiedPublishedSmbSku {
  gtin14: string;
  brandName: string;
  modelName: string;
  regulatoryMode: "ITEM_DPP" | "BATCH_QR";
  category: string;
  capacityKwh: number | null;
  chemistry: string | null;
  euOperatorName: string;
  relativeGs1Path: string;
}

async function loadActiveProgrammaticRows(
  db?: D1DatabaseLike | null
): Promise<SeoProgrammaticPageRow[]> {
  if (!db) return [];
  try {
    const res = await db
      .prepare(
        `SELECT slug, cluster, locale, title, citation_capsule_80w, active
         FROM seo_programmatic_pages
         WHERE active = 1
         ORDER BY locale ASC, slug ASC`
      )
      .all<SeoProgrammaticPageRow>();

    return (res.results ?? []).filter((row) => {
      if (Number(row.active) !== 1) return false;
      if (
        containsNegativeIcpEnterprise(row.slug) ||
        containsNegativeIcpEnterprise(row.title) ||
        containsNegativeIcpEnterprise(row.citation_capsule_80w)
      ) {
        return false;
      }
      return normalizeProgrammaticRowPath(row) !== null;
    });
  } catch {
    return [];
  }
}

async function loadVerifiedPublishedSmbSkus(
  db?: D1DatabaseLike | null
): Promise<VerifiedPublishedSmbSku[]> {
  if (!db) return [];
  try {
    const modelsRes = await db
      .prepare(
        `SELECT
           m.model_id,
           m.tenant_id,
           m.gtin14,
           m.regulatory_mode,
           m.public_json,
           m.operator_confirmed,
           m.status,
           t.eu_operator_name,
           t.eu_operator_impressum_url,
           t.custom_hostname
         FROM dpp_models m
         JOIN dpp_tenants t ON t.tenant_id = m.tenant_id
         WHERE m.status = 'PUBLISHED' AND m.operator_confirmed = 1
         ORDER BY m.updated_at DESC`
      )
      .all<PublishedDppModelRow>();

    const unitsByModel = new Map<string, DppUnitRow>();
    try {
      const unitsRes = await db
        .prepare(
          `SELECT model_id, identifier_type, identifier_value
           FROM dpp_units
           ORDER BY updated_at ASC`
        )
        .all<DppUnitRow>();
      for (const u of unitsRes.results ?? []) {
        if (u.model_id && !unitsByModel.has(u.model_id)) {
          unitsByModel.set(u.model_id, u);
        }
      }
    } catch {
      // Optional unit table lookup
    }

    const verified: VerifiedPublishedSmbSku[] = [];
    for (const row of modelsRes.results ?? []) {
      if (row.status !== "PUBLISHED" || Number(row.operator_confirmed) !== 1) {
        continue;
      }

      const gtinCheck = validateAndNormalizeGtin(row.gtin14);
      if (!gtinCheck.valid || !gtinCheck.gtin14) continue;

      let parsed: Record<string, unknown>;
      try {
        const raw = JSON.parse(row.public_json);
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        parsed = raw as Record<string, unknown>;
      } catch {
        continue;
      }

      if (typeof parsed.status === "string" && parsed.status !== "PUBLISHED") continue;
      if (parsed.operator_confirmed === false) continue;

      const publicFields =
        parsed.public_fields && typeof parsed.public_fields === "object"
          ? (parsed.public_fields as Record<string, unknown>)
          : parsed;

      const brandName =
        (typeof parsed.brand_name === "string" && parsed.brand_name.trim()) ||
        extractSlotVal<string>(publicFields.manufacturer_identification) ||
        row.eu_operator_name;
      const modelName =
        (typeof parsed.model_name === "string" && parsed.model_name.trim()) || row.model_id;
      const category =
        (typeof parsed.battery_category === "string" && parsed.battery_category.trim()) ||
        (row.regulatory_mode === "ITEM_DPP" ? "INDUSTRIAL_OVER_2KWH" : "PORTABLE_UNDER_2KWH");
      const capacityKwh = extractSlotVal<number>(publicFields.energy_capacity_kwh);
      const chemistry = extractSlotVal<string>(publicFields.battery_chemistry);

      if (
        containsNegativeIcpEnterprise(brandName) ||
        containsNegativeIcpEnterprise(modelName) ||
        containsNegativeIcpEnterprise(row.eu_operator_name) ||
        containsNegativeIcpEnterprise(row.eu_operator_impressum_url) ||
        containsNegativeIcpEnterprise(row.custom_hostname)
      ) {
        continue;
      }

      const unit = unitsByModel.get(row.model_id);
      let relativeGs1Path = `/01/${gtinCheck.gtin14}`;
      try {
        if (row.regulatory_mode === "BATCH_QR") {
          const batchVal =
            unit && unit.identifier_type === "BATCH" ? unit.identifier_value : "BATCH-01";
          relativeGs1Path = buildGs1DigitalLinkPath({
            gtin: gtinCheck.gtin14,
            identifierType: "BATCH",
            identifierValue: batchVal,
          });
        } else if (unit && unit.identifier_type === "SERIAL") {
          // Expose batch/model public reference rather than indexing 100k unit serials, or canonical verified sample path
          relativeGs1Path = `/01/${gtinCheck.gtin14}`;
        }
      } catch {
        relativeGs1Path = `/01/${gtinCheck.gtin14}`;
      }

      const safePath = sanitizeRelativePath(relativeGs1Path);
      if (!safePath) continue;

      verified.push({
        gtin14: gtinCheck.gtin14,
        brandName,
        modelName,
        regulatoryMode: row.regulatory_mode,
        category,
        capacityKwh: typeof capacityKwh === "number" && Number.isFinite(capacityKwh) ? capacityKwh : null,
        chemistry: typeof chemistry === "string" && chemistry.trim() ? chemistry.trim() : null,
        euOperatorName: row.eu_operator_name,
        relativeGs1Path: safePath,
      });
    }
    return verified;
  } catch {
    return [];
  }
}

function buildCanonicalGuideItems(): LlmsLinkItem[] {
  const locales = ["de", "en", "zh"] as const;
  const items: LlmsLinkItem[] = [];
  for (const locale of locales) {
    for (const topic of CANONICAL_GUIDE_TOPICS) {
      items.push({
        label: topic.labels[locale],
        path: `/eu-battery/guides/${locale}/${topic.slug}`,
        note: topic.notes[locale],
      });
    }
  }
  return items;
}

function truncateCleanNote(text: string, maxLen = 200): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 3).trim()}...`;
}

/**
 * Compiles SiteReady AI's dynamic `/llms.txt` index strictly following the Nov 2026 `llmstxt.org` v2.1 specification.
 */
export async function compileDynamicLlmsTxt(options: CompileLlmsOptions = {}): Promise<string> {
  const origin = (options.origin?.trim() || getSiteOrigin()).replace(/\/+$/, "");

  const title = sanitizeMarkdownText(
    "SiteReady AI — EU Battery Digital Product Passport VO 2023/1542, BFSG WCAG 2.2 AA & llms.txt v2.1 Compiler"
  );
  const summary = sanitizeMarkdownText(
    "Technical compliance compiler and MCP server for SMB and mid-market EU battery exporters: Regulation EU 2023/1542 GS1 Digital Link passports, pure CMYK K100 packaging QR vectors, stateless Nov 2026 llmstxt.org v2.1 generation, and automated WCAG 2.2 AA / German BFSG DOM checks covering ~35% of machine-testable rules; not legal advice and not the statutory 10-year EU Economic Operator."
  );

  const coreItems: LlmsLinkItem[] = [
    {
      label: "Free AI-Readiness & Accessibility Scanner",
      path: "/",
      note: "Stateless URL audit generating a Nov 2026 llmstxt.org v2.1 preview and 6 deterministic WCAG 2.2 AA DOM checks",
    },
    {
      label: "Nov 2026 llms.txt v2.1 Generator",
      path: "/llms-txt-generator",
      note: "Generate Markdown-injection-safe relative-link llms.txt manifests compliant with the Nov 2026 v2.1 spec",
    },
    {
      label: "Automated WCAG 2.2 AA DOM Checker",
      path: "/wcag-checker",
      note: "Run deterministic HTML accessibility checks covering ~35% of machine-testable WCAG 2.2 AA criteria; not legal advice",
    },
    {
      label: "Live Web AI-Readiness & Accessibility Benchmarks",
      path: "/benchmarks",
      note: "Ground-truth public scorecards across reference developer documentation properties",
    },
    {
      label: "Self-Serve Fix-Pack & EU Battery DPP Pricing",
      path: "/pricing",
      note: "Transparent pricing across stateless web Fix-Packs and EU Battery DPP tiers from USD 79 Pre-Shipment CMYK QR Lock",
    },
    {
      label: "Machine-Readable Pricing Specification Markdown",
      path: "/pricing.md",
      note: "Structured Markdown pricing table, SKU upgrade credits, and scope disclosures for AI procurement agents",
    },
    {
      label: "Model Context Protocol Remote & Local MCP Server",
      path: "/mcp",
      note: "Connect remote MCP endpoint or @siteready/mcp-server including search_verified_eu_energy_skus",
    },
    {
      label: "Comprehensive Technical & Regulatory Dossier llms-full.txt",
      path: "/llms-full.txt",
      note: "Full Regulation EU 2023/1542 Art. 13.6 vs Art. 77 matrix, Annex XIII 3-tier VIES RBAC, CMYK K100, BFSG, and verified SMB SKUs",
    },
  ];

  const euHubAndToolsMap = new Map<string, LlmsLinkItem>([
    [
      "/eu-battery",
      {
        label: "EU Battery Digital Product Passport VO 2023/1542 & Pre-CNY CMYK QR Lock",
        path: "/eu-battery",
        note: "Self-serve GS1 Digital Link compiler with USD 79 Pre-Shipment CMYK K100 QR Lock, BYOC CNAME routing, and standalone Cloudflare Worker .zip Escape Hatch",
      },
    ],
    [
      "/eu-battery/tools/gs1-battery-qr-checker",
      {
        label: "Free GS1 Digital Link Modulo-10 & CMYK K100 Battery QR Validator",
        path: "/eu-battery/tools/gs1-battery-qr-checker",
        note: "Zero-login SSR validator for GTIN-8/12/13/14 check digits, /01/gtin14/21/serial vs /10/batch URIs, 12mm minimum print size, and 4-module quiet zones",
      },
    ],
    [
      "/eu-battery/tools/bfsg-statement-generator",
      {
        label: "Free German BFSG Section 14 & EN 301 549 Accessibility Statement Generator",
        path: "/eu-battery/tools/bfsg-statement-generator",
        note: "Zero-login bilingual German Barrierefreiheitserklaerung and English WCAG 2.2 AA compliance statement generator for D2C storefronts",
      },
    ],
    [
      "/de/lieferanten-batteriepass-check",
      {
        label: "DE Art. 41 EU-Batterieverordnung Lieferanten- & Stuecklisten-Check fuer Solarteure & Haendler",
        path: "/de/lieferanten-batteriepass-check",
        note: "Kostenloser 1-10 Marken BOM-Pruefer fuer deutsche Solarteure, E-Bike-Haendler und EU-Importeure inklusive PO-Bestellzusatz PDF nach Art. 13, Art. 41 und Art. 77 VO EU 2023/1542",
      },
    ],
  ]);

  const guideItemsMap = new Map<string, LlmsLinkItem>();
  for (const g of buildCanonicalGuideItems()) {
    guideItemsMap.set(g.path, g);
  }

  const [dbPages, verifiedSkus] = await Promise.all([
    loadActiveProgrammaticRows(options.db),
    loadVerifiedPublishedSmbSkus(options.db),
  ]);

  for (const row of dbPages) {
    const normalizedPath = normalizeProgrammaticRowPath(row);
    if (!normalizedPath) continue;

    const item: LlmsLinkItem = {
      label: row.title.trim() || normalizedPath,
      path: normalizedPath,
      note: truncateCleanNote(row.citation_capsule_80w),
    };

    if (normalizedPath.startsWith("/eu-battery/tools/")) {
      euHubAndToolsMap.set(normalizedPath, item);
    } else {
      guideItemsMap.set(normalizedPath, item);
    }
  }

  const policyItems: LlmsLinkItem[] = [
    {
      label: "Syndication Feed RSS 2.0",
      path: "/feed.xml",
      note: "Automated benchmark updates and Nov 2026 llmstxt.org v2.1 implementation guides",
    },
    {
      label: "Terms of Service and BYOC Liability Boundary",
      path: "/terms",
      note: "Creem Merchant-of-Record terms, ~35% automated WCAG coverage disclaimer, and non-Economic-Operator boundary",
    },
    {
      label: "Privacy Policy and Zero-Cookie GS1 Isolation",
      path: "/privacy",
      note: "Stateless core scanner and isolated zero-cookie, zero-tracker /01/* EU Western Europe weur compliance hosting",
    },
  ];

  const sections: Array<{ heading: string; items: LlmsLinkItem[] }> = [
    { heading: "Core Platform and Documentation", items: coreItems },
    { heading: "EU Battery DPP and Free Compliance Micro-Tools", items: [...euHubAndToolsMap.values()] },
    { heading: "EU Battery Regulation 2023/1542 and BFSG Exporter Playbooks", items: [...guideItemsMap.values()] },
  ];

  if (verifiedSkus.length > 0) {
    sections.push({
      heading: "Verified Published EU Battery Passports",
      items: verifiedSkus.map((sku) => ({
        label: `${sku.brandName} ${sku.modelName} GTIN ${sku.gtin14}`,
        path: sku.relativeGs1Path,
        note: `Operator-confirmed ${sku.regulatoryMode} ${sku.category}${sku.capacityKwh !== null ? ` ${sku.capacityKwh} kWh` : ""}${sku.chemistry ? ` ${sku.chemistry}` : ""} operated by ${sku.euOperatorName}`,
      })),
    });
  }

  sections.push({ heading: "Company and Policies", items: policyItems });

  const lines: string[] = [`# ${title}`, "", `> ${summary}`, "", `Base URL: ${origin}`];

  for (const section of sections) {
    lines.push("", `## ${sanitizeMarkdownText(section.heading)}`, "");
    for (const item of section.items) {
      const safePath = sanitizeRelativePath(item.path);
      if (!safePath) continue;
      lines.push(
        `- [${sanitizeMarkdownText(item.label)}](${safePath}): ${sanitizeMarkdownText(item.note)}`
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Compiles SiteReady AI's comprehensive `/llms-full.txt` machine-readable regulatory & engineering dossier
 * strictly following the Nov 2026 `llmstxt.org` v2.1 specification (zero `## Optional`, relative links,
 * Markdown-injection sanitized, zero Negative ICP enterprises).
 */
export async function compileDynamicLlmsFullTxt(
  options: CompileLlmsOptions = {}
): Promise<string> {
  const origin = (options.origin?.trim() || getSiteOrigin()).replace(/\/+$/, "");

  const title = sanitizeMarkdownText(
    "SiteReady AI — Complete Technical & Statutory Dossier for EU Battery DPP VO 2023/1542, German BFSG WCAG 2.2 AA & llms.txt v2.1"
  );
  const summary = sanitizeMarkdownText(
    "Complete machine-readable engineering specification for SMB and mid-market EU battery exporters covering Regulation EU 2023/1542 enforcement on 2027-02-18, Art. 13.6 BATCH_QR vs Art. 77 ITEM_DPP GS1 Digital Link routing, Annex VI and Annex XIII 3-tier VIES RBAC, pure CMYK K100 packaging pre-press vectors, EN 301 549 / German BFSG storefront accessibility (~35% automated DOM rule coverage; not legal advice), zero-cookie /01/* GDPR isolation, 5-SKU self-serve pricing, BYOC CNAME + standalone Cloudflare Worker .zip Self-Custody Escape Hatch, and operator-confirmed published SMB battery SKUs."
  );

  const [dbPages, verifiedSkus] = await Promise.all([
    loadActiveProgrammaticRows(options.db),
    loadVerifiedPublishedSmbSkus(options.db),
  ]);

  const lines: string[] = [
    `# ${title}`,
    "",
    `> ${summary}`,
    "",
    `Base URL: ${origin}`,
    "",
    `## Regulation EU 2023/1542 Enforcement Matrix and GS1 Digital Link Architecture`,
    "",
    `- [EU Battery Digital Product Passport Compiler](/eu-battery): ${sanitizeMarkdownText(
      "Statutory enforcement begins 2027-02-18 across the European Union under Regulation (EU) 2023/1542."
    )}`,
    `- [Portable Batteries Under 2kWh — Art. 13.6 and Annex VI Part C BATCH_QR](/eu-battery/guides/en/portable-power-under-2kwh-art13-qr-guide): ${sanitizeMarkdownText(
      "Portable batteries and portable power stations <=2kWh use BATCH_QR mode resolving canonical GS1 Digital Link /01/{gtin14}/10/{batch} without unit-level serial spider traps."
    )}`,
    `- [LMT 36V/48V E-Bike and E-Scooter Batteries — Art. 77 and Annex XIII ITEM_DPP](/eu-battery/guides/en/lmt-ebike-battery-passport-2027): ${sanitizeMarkdownText(
      "All Light Means of Transport (LMT) traction batteries require a full item-level Digital Product Passport /01/{gtin14}/21/{serial} from 2027-02-18 regardless of kWh capacity."
    )}`,
    `- [Balcony and Home Energy Storage Over 2kWh — Art. 77 ITEM_DPP](/eu-battery/guides/en/balcony-storage-over-2kwh-dpp-checklist): ${sanitizeMarkdownText(
      "Stationary and industrial storage systems >2kWh (including Balkonkraftwerk-Speicher) require item-level /01/{gtin14}/21/{serial} passports. Unmeasured lab metrics such as carbon footprint kg CO2e/kWh or recycled cobalt, lithium, nickel, and lead shares remain strictly null with an explicit missing_reason (e.g. Pending EU Delegated Format) and are never fabricated."
    )}`,
    "",
    `## Annex VI and Annex XIII Three-Tier Role-Based Access Control`,
    "",
    `- [GS1 Digital Link and Check-Digit Validator](/eu-battery/tools/gs1-battery-qr-checker): ${sanitizeMarkdownText(
      "Tier 1 PUBLIC exposes Annex VI Part A/C and Annex XIII Section 1 consumer and customs data (manufacturer identification, rated capacity Ah/kWh, nominal voltage, cell chemistry, battery mass, expected cycle life, extinguishing agent, CE declaration) with HTTP Accept application/ld+json content negotiation."
    )}`,
    `- [German Balcony Storage VIES Repairer Gate Checklist](/eu-battery/guides/de/balcony-storage-over-2kwh-dpp-checklist): ${sanitizeMarkdownText(
      "Tier 2 LEGITIMATE_INTEREST restricts Annex XIII Section 2 disassembly manuals, part numbers, exploded diagrams, and safety instructions to independent repairers and second-life operators verified via EU VIES VAT lookup, backed by a 24-hour degraded provisional magic-link grant (PROVISIONAL_24H) during member-state VIES SOAP outages."
    )}`,
    `- [Terms and BYOC Technical Compiler Scope](/terms): ${sanitizeMarkdownText(
      "Tier 3 AUTHORITY restricts Annex XIII Section 3 and 4 compliance test reports and market surveillance audit logs strictly to EU Notified Bodies and Market Surveillance Authorities via cryptographic authority grants."
    )}`,
    "",
    `## Pre-Press Pure CMYK K100 Vector Engineering for Retail Packaging`,
    "",
    `- [Pure CMYK K100 Packaging QR Specification](/eu-battery/tools/gs1-battery-qr-checker): ${sanitizeMarkdownText(
      "Exports raw ASCII PostScript EPS (0 0 0 1 setcmykcolor, pure K=100% black ink with C=0 M=0 Y=0) and vector PDF assets using ISO/IEC 18004 Error Correction Level M/Q, minimum physical print dimension >=12mm x 12mm, and a mandatory 4-module quiet zone so corrugated carton offset presses never suffer 4-color RGB rich-black registration blur."
    )}`,
    "",
    `## EN 301 549, German BFSG Storefront Accessibility and Zero-Cookie GDPR Isolation`,
    "",
    `- [German BFSG Section 14 Accessibility Statement Generator](/eu-battery/tools/bfsg-statement-generator): ${sanitizeMarkdownText(
      "Addresses German Barrierefreiheitsstaerkungsgesetz (BFSG) and EN 301 549 / WCAG 2.2 AA storefront requirements (2.4.11 Focus Not Obscured, 2.5.8 Target Size >=24x24px, 1.4.3 Contrast >=4.5:1) for Shopify, WooCommerce, and Shoplazza D2C brands without relying on non-compliant JS overlay widgets."
    )}`,
    `- [Automated WCAG 2.2 AA DOM Auditor Disclaimer](/wcag-checker): ${sanitizeMarkdownText(
      "Coverage and legal disclaimer: automated DOM checks cover ~35% of machine-testable WCAG 2.2 AA rules and are not legal advice; manual keyboard and assistive-technology verification remains mandatory."
    )}`,
    `- [Zero-Cookie GS1 Compliance Hosting Privacy Architecture](/privacy): ${sanitizeMarkdownText(
      "All statutory /01/* GS1 Digital Link customer compliance documents render through an isolated cookie-free, analytics-free root layout (zero tracking scripts, zero Set-Cookie headers, zero external Google Fonts) hosted in Cloudflare Western Europe (weur) jurisdiction."
    )}`,
    "",
    `## Self-Serve Pricing, BYOC CNAME and Self-Custody Escape Hatch`,
    "",
    `- [Machine-Readable 5-SKU Pricing Specification](/pricing.md): ${sanitizeMarkdownText(
      "LOCK_79 USD 79 one-time Pre-Shipment CMYK QR Lock (100% credited toward annual activation); SINGLE_499 USD 499/yr Single Battery Line (SINGLE_UPGRADE_420 USD 420/yr net upgrade after USD 79 lock); PRO_1499 USD 1,499/yr Multi-Line Pro up to 15 SKUs (PRO_UPGRADE_1420 USD 1,420/yr net upgrade) including verified German tariff and payback calculator listing on getecoback.com."
    )}`,
    `- [EU Battery DPP Cost and Lock-In Comparison Matrix](/eu-battery/guides/en/eu-battery-dpp-cost-comparison-matrix): ${sanitizeMarkdownText(
      "Supports Bring Your Own Custom Domain (BYOC CNAME e.g. id.brand.de) so printed carton QR codes never lock the manufacturer to a third-party domain, plus 1-click standalone Cloudflare Worker .zip Self-Custody Escape Hatch export. SiteReady AI operates strictly as a technical compliance compiler and edge mirror, NOT as the statutory 10-year EU Economic Operator or legal custodian under Regulation (EU) 2023/1542."
    )}`,
    `- [Core SiteReady AI Stateless llms.txt Index](/llms.txt): ${sanitizeMarkdownText(
      "Compact Nov 2026 llmstxt.org v2.1 route directory and trilingual DE/EN/ZH guide index."
    )}`,
    `- [Remote and Local Model Context Protocol Server](/mcp): ${sanitizeMarkdownText(
      "MCP endpoint exposing run_site_audit and read-only search_verified_eu_energy_skus."
    )}`,
  ];

  // Include active trilingual citation capsules from DB_EU (or canonical fallback guides)
  lines.push("", `## Trilingual Exporter Citation Capsules`, "");
  if (dbPages.length > 0) {
    for (const row of dbPages) {
      const safePath = normalizeProgrammaticRowPath(row);
      if (!safePath) continue;
      lines.push(
        `- [${sanitizeMarkdownText(row.title)}](${safePath}): ${sanitizeMarkdownText(
          row.citation_capsule_80w
        )}`
      );
    }
  } else {
    for (const g of buildCanonicalGuideItems()) {
      const safePath = sanitizeRelativePath(g.path);
      if (!safePath) continue;
      lines.push(
        `- [${sanitizeMarkdownText(g.label)}](${safePath}): ${sanitizeMarkdownText(g.note)}`
      );
    }
  }

  // Include operator-confirmed PUBLISHED SMB SKUs from DB_EU (zero Negative ICP giants)
  lines.push("", `## Operator-Confirmed Published SMB EU Battery SKUs`, "");
  if (verifiedSkus.length > 0) {
    for (const sku of verifiedSkus) {
      const specSummary = [
        `GTIN-14 ${sku.gtin14}`,
        `Mode ${sku.regulatoryMode}`,
        `Category ${sku.category}`,
        sku.capacityKwh !== null ? `Rated Energy ${sku.capacityKwh} kWh` : "Rated Energy null",
        sku.chemistry ? `Chemistry ${sku.chemistry}` : "Chemistry null",
        `EU Economic Operator ${sku.euOperatorName}`,
      ].join(" | ");
      lines.push(
        `- [${sanitizeMarkdownText(`${sku.brandName} — ${sku.modelName}`)}](${
          sku.relativeGs1Path
        }): ${sanitizeMarkdownText(specSummary)}`
      );
    }
  } else {
    lines.push(
      `- [Verified SMB Registry Query Endpoint](/mcp): ${sanitizeMarkdownText(
        "Query operator-confirmed PUBLISHED EU Battery Passports dynamically via the read-only search_verified_eu_energy_skus MCP tool."
      )}`
    );
  }

  lines.push("");
  return lines.join("\n");
}
