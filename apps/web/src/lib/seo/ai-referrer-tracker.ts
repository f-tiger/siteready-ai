import type { D1DatabaseLike } from "@/lib/dpp/runtime";

/**
 * Round-7 Pure-JS Edge Cookie-Free AI & Search Attribution (`apps/web/src/lib/seo/ai-referrer-tracker.ts`)
 *
 * Architectural & Governance Guarantees (`GEMINI.md` & `AGENTS.md`):
 * - 100% Pure TypeScript for Cloudflare Workers (`.open-next/worker.js`):
 *   ZERO `node:*`, `playwright`, `sharp`, or native C++ imports.
 * - Zero cookies (`Set-Cookie` is never read, written, or required).
 * - Hard Bot & Crawler Shield (`isKnownBotOrCrawlerUserAgent`, `shouldBlockGa4AndHumanDwellForRequest`):
 *   Blocks all search, AI, preview, security-sandbox, and automation crawlers plus prefetch/DNT/GPC
 *   requests from ever polluting GA4 (`G-FZXLMBB5QB`), human dwell counters, or D1 referral attribution.
 * - Negative ICP Enterprise Denylist: drops referral tracking on giant/listed enterprise audit paths
 *   (`ecoflow.com`, `anker.com`, `ankersolix.com`, `sigenergy.com` / `思格`, `jackery.com`, `bluettipower.com`, etc.).
 */

export const SEO_GEO_SOURCE_CLASSES = [
  "AI_CHATGPT",
  "AI_PERPLEXITY",
  "AI_CLAUDE",
  "AI_GEMINI",
  "AI_COPILOT",
  "SEARCH_GOOGLE",
  "SEARCH_BING",
  "DIRECT_OTHER",
] as const;

export type SeoGeoSourceClass = (typeof SEO_GEO_SOURCE_CLASSES)[number];

export type GeoConversionStage = "INTENT" | "PAID";

const NEGATIVE_ICP_DENYLIST_DOMAINS = [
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

const NEGATIVE_ICP_TOKEN_RE =
  /(?:^|[^a-z0-9])(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)(?:$|[^a-z0-9])/i;

const BOT_OR_CRAWLER_UA_PATTERNS: readonly RegExp[] = [
  // Search engine crawlers
  /googlebot/i,
  /google-inspectiontool/i,
  /googleother/i,
  /adsbot-google/i,
  /mediapartners-google/i,
  /apis-google/i,
  /bingbot/i,
  /bingpreview/i,
  /adidxbot/i,
  /msnbot/i,
  /applebot/i,
  /duckduckbot/i,
  /baiduspider/i,
  /yandex(?:bot|images|accessibility)/i,
  /sogou/i,
  /exabot/i,
  /yahoo!\s*slurp/i,
  /seznambot/i,
  /qwantify/i,
  // AI search, retrieval & training crawlers
  /oai-searchbot/i,
  /chatgpt-user/i,
  /gptbot/i,
  /perplexitybot/i,
  /perplexity-user/i,
  /claudebot/i,
  /claude-searchbot/i,
  /claude-user/i,
  /claude-web/i,
  /anthropic-ai/i,
  /google-extended/i,
  /google-cloudvertexbot/i,
  /bytespider/i,
  /ccbot/i,
  /meta-externalagent/i,
  /meta-externalfetcher/i,
  /facebookbot/i,
  /amazonbot/i,
  /youbot/i,
  /cohere-ai/i,
  /diffbot/i,
  /omgili/i,
  /timpibot/i,
  // SEO & backlink crawlers
  /ahrefsbot/i,
  /semrushbot/i,
  /mj12bot/i,
  /dotbot/i,
  /petalbot/i,
  /dataforseobot/i,
  /screaming\s*frog/i,
  /rogerbot/i,
  /blexbot/i,
  // Headless browsers, QA & synthetic runners
  /headlesschrome/i,
  /playwright/i,
  /puppeteer/i,
  /phantomjs/i,
  /selenium/i,
  /webdriver/i,
  /cypress/i,
  /chrome-lighthouse/i,
  /lighthouse/i,
  /gtmetrix/i,
  /pingdom/i,
  /uptimerobot/i,
  /statuscake/i,
  /fleetanalyticsprobe/i,
  // Email security sandboxes & IM/social link unfurlers
  /safelinks/i,
  /(?:^|\s|[-_/])atp(?:\b|$)/i,
  /mimecast/i,
  /proofpoint/i,
  /barracuda/i,
  /telegrambot/i,
  /slackbot/i,
  /slack-imgproxy/i,
  /discordbot/i,
  /whatsapp/i,
  /linkedinbot/i,
  /twitterbot/i,
  /facebookexternalhit/i,
  /facebot/i,
  /larkurlpreview/i,
  /feishu/i,
  /micromessenger/i,
  // CLI HTTP clients & programmatic scrapers
  /(?:^|\b)curl(?:\/|\b)/i,
  /(?:^|\b)wget(?:\/|\b)/i,
  /python-requests/i,
  /python-httpx/i,
  /python-urllib/i,
  /aiohttp/i,
  /go-http-client/i,
  /node-fetch/i,
  /undici/i,
  /axios\//i,
  /okhttp/i,
  /apache-httpclient/i,
  /libwww-perl/i,
  /scrapy/i,
];

const GOOGLE_SEARCH_HOST_RE =
  /^(?:www\.|m\.|cse\.|scholar\.)?google\.(?:com|de|at|ch|fr|nl|be|it|es|pt|pl|cz|se|no|dk|fi|ie|eu|co\.uk|com\.au|ca|co\.jp|com\.hk|com\.sg|com\.tw|co\.in|com\.br)$/i;

/**
 * Hard bot/crawler User-Agent detector covering search engines, AI retrieval/training bots,
 * headless automation, email security sandboxes, IM previewers, and CLI HTTP clients.
 */
export function isKnownBotOrCrawlerUserAgent(
  userAgent: string | null | undefined
): boolean {
  if (typeof userAgent !== "string") {
    return false;
  }
  const trimmed = userAgent.trim();
  if (!trimmed) {
    return false;
  }
  for (const pattern of BOT_OR_CRAWLER_UA_PATTERNS) {
    if (pattern.test(trimmed)) {
      return true;
    }
  }
  return false;
}

export interface Ga4AndHumanDwellGuardInput {
  userAgent?: string | null;
  secPurpose?: string | null;
  purpose?: string | null;
  dnt?: string | null;
  secGpc?: string | null;
  headers?: Headers | null;
}

/**
 * Returns `true` whenever GA4 Measurement Protocol / gtag events and human dwell counters
 * MUST be suppressed (bots/crawlers, browser link prefetch/preview, or explicit DNT/GPC opt-out),
 * keeping `OPC 真实变现雷达（agiscorecard）` (`G-FZXLMBB5QB`) 100% bot-free.
 */
export function shouldBlockGa4AndHumanDwellForRequest(
  input: Ga4AndHumanDwellGuardInput
): boolean {
  const h = input.headers ?? null;
  const userAgent = input.userAgent ?? h?.get("user-agent") ?? null;
  if (isKnownBotOrCrawlerUserAgent(userAgent)) {
    return true;
  }

  const purposeCombined = [
    input.secPurpose,
    input.purpose,
    h?.get("sec-purpose"),
    h?.get("purpose"),
    h?.get("x-purpose"),
    h?.get("x-moz"),
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ")
    .toLowerCase();

  if (
    purposeCombined.includes("prefetch") ||
    purposeCombined.includes("preview") ||
    purposeCombined.includes("prerender")
  ) {
    return true;
  }

  if (h?.get("x-fleet-qa") === "1" || h?.get("x-fleet-probe")) {
    return true;
  }

  const dnt = (input.dnt ?? h?.get("dnt") ?? "").trim();
  const secGpc = (input.secGpc ?? h?.get("sec-gpc") ?? "").trim().toLowerCase();
  if (dnt === "1" || secGpc === "1" || secGpc === "true") {
    return true;
  }

  return false;
}

/**
 * Checks whether a landing path or URL targets a Negative ICP Tier-1 / listed enterprise brand.
 */
export function isNegativeIcpLandingTarget(
  landingPathOrUrl: string | null | undefined
): boolean {
  if (typeof landingPathOrUrl !== "string" || !landingPathOrUrl.trim()) {
    return false;
  }
  let decoded = landingPathOrUrl;
  try {
    decoded = decodeURIComponent(landingPathOrUrl);
  } catch {
    // retain raw input
  }
  const lower = decoded.trim().toLowerCase();
  if (lower.includes("思格")) {
    return true;
  }
  for (const domain of NEGATIVE_ICP_DENYLIST_DOMAINS) {
    if (lower.includes(domain)) {
      return true;
    }
  }
  return NEGATIVE_ICP_TOKEN_RE.test(lower);
}

function extractSafeHostname(rawReferer: string | null | undefined): string | null {
  if (typeof rawReferer !== "string") {
    return null;
  }
  const trimmed = rawReferer.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(`https://${trimmed}`);
    const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, "");
    return host || null;
  } catch {
    return null;
  }
}

export interface ClassifyGeoReferralInput {
  referer?: string | null;
  utmSource?: string | null;
}

export interface ClassifyGeoReferralOutput {
  sourceClass: SeoGeoSourceClass;
  referrerHost: string | null;
}

/**
 * Classifies an incoming HTTP `Referer` and/or `utm_source` into the exact
 * `0005_round7_seo_geo_waf.sql` `seo_geo_referrals.source_class` enum.
 */
export function classifyGeoReferralSource(
  input: ClassifyGeoReferralInput
): ClassifyGeoReferralOutput {
  const referrerHost = extractSafeHostname(input.referer);
  const utm = typeof input.utmSource === "string" ? input.utmSource.trim().toLowerCase() : "";

  // 1. AI_CHATGPT
  if (
    utm === "chatgpt.com" ||
    utm === "chatgpt" ||
    utm === "openai" ||
    utm === "chat.openai.com" ||
    referrerHost === "chatgpt.com" ||
    referrerHost?.endsWith(".chatgpt.com") ||
    referrerHost === "chat.openai.com" ||
    referrerHost === "openai.com" ||
    referrerHost?.endsWith(".openai.com")
  ) {
    return { sourceClass: "AI_CHATGPT", referrerHost };
  }

  // 2. AI_PERPLEXITY
  if (
    utm === "perplexity" ||
    utm === "perplexity.ai" ||
    referrerHost === "perplexity.ai" ||
    referrerHost?.endsWith(".perplexity.ai")
  ) {
    return { sourceClass: "AI_PERPLEXITY", referrerHost };
  }

  // 3. AI_CLAUDE
  if (
    utm === "claude" ||
    utm === "claude.ai" ||
    utm === "anthropic" ||
    referrerHost === "claude.ai" ||
    referrerHost?.endsWith(".claude.ai") ||
    referrerHost === "anthropic.com" ||
    referrerHost?.endsWith(".anthropic.com")
  ) {
    return { sourceClass: "AI_CLAUDE", referrerHost };
  }

  // 4. AI_GEMINI (must precede SEARCH_GOOGLE so gemini.google.com / bard.google.com never misclassify)
  if (
    utm === "gemini" ||
    utm === "gemini.google.com" ||
    utm === "bard" ||
    referrerHost === "gemini.google.com" ||
    referrerHost === "bard.google.com" ||
    referrerHost === "aistudio.google.com"
  ) {
    return { sourceClass: "AI_GEMINI", referrerHost };
  }

  // 5. AI_COPILOT (must precede SEARCH_BING so edgeservices.bing.com never misclassifies)
  if (
    utm === "copilot" ||
    utm === "copilot.microsoft.com" ||
    referrerHost === "copilot.microsoft.com" ||
    referrerHost?.endsWith(".copilot.microsoft.com") ||
    referrerHost === "edgeservices.bing.com"
  ) {
    return { sourceClass: "AI_COPILOT", referrerHost };
  }

  // 6. SEARCH_GOOGLE (excluding gemini.google.com & bard.google.com handled above)
  if (
    utm === "google" ||
    utm === "google_organic" ||
    (referrerHost !== null && GOOGLE_SEARCH_HOST_RE.test(referrerHost))
  ) {
    return { sourceClass: "SEARCH_GOOGLE", referrerHost };
  }

  // 7. SEARCH_BING (excluding edgeservices.bing.com handled above)
  if (
    utm === "bing" ||
    referrerHost === "bing.com" ||
    (referrerHost !== null && referrerHost.endsWith(".bing.com"))
  ) {
    return { sourceClass: "SEARCH_BING", referrerHost };
  }

  // 8. DIRECT_OTHER
  return { sourceClass: "DIRECT_OTHER", referrerHost };
}

interface ParsedLandingTarget {
  cleanPath: string;
  extractedUtmSource: string | null;
  programmaticMatch:
    | { kind: "guide"; locale: "zh" | "en" | "de"; slug: string }
    | { kind: "tool"; slug: string }
    | null;
}

function parseLandingPath(rawLandingPath: string): ParsedLandingTarget {
  const trimmed = (rawLandingPath || "/").trim();
  let pathname = "/";
  let extractedUtmSource: string | null = null;

  try {
    const parsed = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(trimmed.startsWith("/") ? trimmed : `/${trimmed}`, "https://siteready.agiscorecard.com");
    pathname = parsed.pathname || "/";
    extractedUtmSource = parsed.searchParams.get("utm_source");
  } catch {
    const qIdx = trimmed.indexOf("?");
    const base = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
    pathname = base.startsWith("/") ? base : `/${base}`;
  }

  // Normalize trailing slash except root "/"
  const cleanPath =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.replace(/\/+$/, "")
      : pathname;

  const guideMatch = /^\/eu-battery\/guides\/(zh|en|de)\/([a-z0-9._-]+)$/i.exec(cleanPath);
  if (guideMatch) {
    return {
      cleanPath,
      extractedUtmSource,
      programmaticMatch: {
        kind: "guide",
        locale: guideMatch[1].toLowerCase() as "zh" | "en" | "de",
        slug: guideMatch[2],
      },
    };
  }

  const toolMatch = /^\/eu-battery\/tools\/([a-z0-9._-]+)$/i.exec(cleanPath);
  if (toolMatch) {
    return {
      cleanPath,
      extractedUtmSource,
      programmaticMatch: {
        kind: "tool",
        slug: toolMatch[1],
      },
    };
  }

  return {
    cleanPath,
    extractedUtmSource,
    programmaticMatch: null,
  };
}

function generateEdgeSafeRefId(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return `ref_${webCrypto.randomUUID()}`;
  }
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 12);
  return `ref_${ts}_${rand}`;
}

async function incrementProgrammaticPageMetric(
  db: D1DatabaseLike,
  match: NonNullable<ParsedLandingTarget["programmaticMatch"]>,
  cleanPath: string,
  column: "organic_views_7d" | "ai_referred_views_7d" | "conversions_7d",
  nowIso: string
): Promise<boolean> {
  if (match.kind === "guide") {
    const localeSlug = `${match.locale}/${match.slug}`;
    const res = await db
      .prepare(
        `UPDATE seo_programmatic_pages
         SET ${column} = COALESCE(${column}, 0) + 1,
             updated_at = ?
         WHERE (slug = ? AND locale = ?)
            OR slug = ?
            OR slug = ?`
      )
      .bind(nowIso, match.slug, match.locale, localeSlug, cleanPath)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  const toolsPrefixed = `tools/${match.slug}`;
  const res = await db
    .prepare(
      `UPDATE seo_programmatic_pages
       SET ${column} = COALESCE(${column}, 0) + 1,
           updated_at = ?
       WHERE slug IN (?, ?, ?)`
    )
    .bind(nowIso, match.slug, toolsPrefixed, cleanPath)
    .run();
  return Number(res.meta?.changes ?? 0) > 0;
}

export interface RecordHumanGeoReferralInput {
  landingPath: string;
  referer?: string | null;
  utmSource?: string | null;
  userAgent?: string | null;
  secPurpose?: string | null;
  purpose?: string | null;
  nowIso?: string;
  refId?: string;
}

export interface RecordHumanGeoReferralResult {
  recorded: boolean;
  reason: "recorded" | "bot_or_crawler_blocked" | "negative_icp_blocked";
  refId: string | null;
  landingPath: string;
  sourceClass: SeoGeoSourceClass;
  referrerHost: string | null;
  programmaticPageUpdated: boolean;
}

/**
 * Cookie-free D1 attribution recorder:
 * - Zero `Set-Cookie` usage.
 * - Rejects known bots/crawlers/prefetchers immediately (`recorded: false, reason: "bot_or_crawler_blocked"`).
 * - Rejects Negative ICP giant domains immediately (`recorded: false, reason: "negative_icp_blocked"`).
 * - Persists into `DB_EU.seo_geo_referrals` and rolls up `organic_views_7d` / `ai_referred_views_7d`
 *   on matching `/eu-battery/guides/<locale>/<slug>` or `/eu-battery/tools/<toolSlug>` programmatic rows.
 */
export async function recordHumanGeoReferralHit(
  db: D1DatabaseLike,
  input: RecordHumanGeoReferralInput
): Promise<RecordHumanGeoReferralResult> {
  const parsedTarget = parseLandingPath(input.landingPath);
  const effectiveUtmSource = input.utmSource ?? parsedTarget.extractedUtmSource;
  const { sourceClass, referrerHost } = classifyGeoReferralSource({
    referer: input.referer,
    utmSource: effectiveUtmSource,
  });

  if (
    isKnownBotOrCrawlerUserAgent(input.userAgent) ||
    shouldBlockGa4AndHumanDwellForRequest({
      userAgent: input.userAgent,
      secPurpose: input.secPurpose,
      purpose: input.purpose,
    })
  ) {
    return {
      recorded: false,
      reason: "bot_or_crawler_blocked",
      refId: null,
      landingPath: parsedTarget.cleanPath,
      sourceClass,
      referrerHost,
      programmaticPageUpdated: false,
    };
  }

  if (isNegativeIcpLandingTarget(input.landingPath)) {
    return {
      recorded: false,
      reason: "negative_icp_blocked",
      refId: null,
      landingPath: parsedTarget.cleanPath,
      sourceClass,
      referrerHost,
      programmaticPageUpdated: false,
    };
  }

  const nowIso = input.nowIso ?? new Date().toISOString();
  const refId =
    typeof input.refId === "string" && input.refId.trim()
      ? input.refId.trim()
      : generateEdgeSafeRefId();

  await db
    .prepare(
      `INSERT INTO seo_geo_referrals (
         ref_id,
         landing_path,
         source_class,
         referrer_host,
         converted_to_intent,
         converted_to_paid,
         created_at
       ) VALUES (?, ?, ?, ?, 0, 0, ?)`
    )
    .bind(refId, parsedTarget.cleanPath, sourceClass, referrerHost, nowIso)
    .run();

  let programmaticPageUpdated = false;
  if (parsedTarget.programmaticMatch) {
    if (sourceClass.startsWith("AI_")) {
      programmaticPageUpdated = await incrementProgrammaticPageMetric(
        db,
        parsedTarget.programmaticMatch,
        parsedTarget.cleanPath,
        "ai_referred_views_7d",
        nowIso
      );
    } else if (sourceClass.startsWith("SEARCH_")) {
      programmaticPageUpdated = await incrementProgrammaticPageMetric(
        db,
        parsedTarget.programmaticMatch,
        parsedTarget.cleanPath,
        "organic_views_7d",
        nowIso
      );
    }
  }

  return {
    recorded: true,
    reason: "recorded",
    refId,
    landingPath: parsedTarget.cleanPath,
    sourceClass,
    referrerHost,
    programmaticPageUpdated,
  };
}

interface ReferralDbRow {
  ref_id: string;
  landing_path: string;
  source_class: SeoGeoSourceClass;
  referrer_host: string | null;
  converted_to_intent: number;
  converted_to_paid: number;
  created_at: string;
}

export interface AttributeGeoReferralConversionInput {
  refId?: string | null;
  landingPath?: string | null;
  stage: GeoConversionStage;
  sinceHours?: number;
  nowIso?: string;
}

export interface AttributeGeoReferralConversionResult {
  attributed: boolean;
  refId: string | null;
  landingPath: string | null;
  sourceClass: SeoGeoSourceClass | null;
  stage: GeoConversionStage;
  programmaticConversionIncremented: boolean;
}

/**
 * Rolls up human micro-intent (`INTENT`) or verified Creem revenue (`PAID`) back to `seo_geo_referrals`
 * (and `seo_programmatic_pages.conversions_7d` on `PAID`), matching by exact `refId` if supplied or
 * the most recent unattributed `AI_*` / `SEARCH_*` session within `sinceHours` (default 168h / 7d).
 */
export async function attributeGeoReferralConversion(
  db: D1DatabaseLike,
  input: AttributeGeoReferralConversionInput
): Promise<AttributeGeoReferralConversionResult> {
  const stage: GeoConversionStage = input.stage === "PAID" ? "PAID" : "INTENT";
  const nowIso = input.nowIso ?? new Date().toISOString();
  const nowMs = Number.isFinite(Date.parse(nowIso)) ? Date.parse(nowIso) : Date.now();
  const sinceHours =
    typeof input.sinceHours === "number" && Number.isFinite(input.sinceHours) && input.sinceHours > 0
      ? input.sinceHours
      : 168;
  const cutoffIso = new Date(nowMs - sinceHours * 3_600_000).toISOString();

  const stageCol = stage === "PAID" ? "converted_to_paid" : "converted_to_intent";
  let matchedRow: ReferralDbRow | null = null;

  const explicitRefId = typeof input.refId === "string" ? input.refId.trim() : "";
  const normalizedPath =
    typeof input.landingPath === "string" && input.landingPath.trim()
      ? parseLandingPath(input.landingPath).cleanPath
      : null;

  if (normalizedPath && isNegativeIcpLandingTarget(normalizedPath)) {
    return {
      attributed: false,
      refId: null,
      landingPath: normalizedPath,
      sourceClass: null,
      stage,
      programmaticConversionIncremented: false,
    };
  }

  if (explicitRefId) {
    matchedRow = await db
      .prepare(
        `SELECT ref_id, landing_path, source_class, referrer_host, converted_to_intent, converted_to_paid, created_at
         FROM seo_geo_referrals
         WHERE ref_id = ?
         LIMIT 1`
      )
      .bind(explicitRefId)
      .first<ReferralDbRow>();
  } else {
    if (normalizedPath) {
      matchedRow = await db
        .prepare(
          `SELECT ref_id, landing_path, source_class, referrer_host, converted_to_intent, converted_to_paid, created_at
           FROM seo_geo_referrals
           WHERE landing_path = ?
             AND source_class != 'DIRECT_OTHER'
             AND ${stageCol} = 0
             AND created_at >= ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT 1`
        )
        .bind(normalizedPath, cutoffIso)
        .first<ReferralDbRow>();
    }

    if (!matchedRow) {
      matchedRow = await db
        .prepare(
          `SELECT ref_id, landing_path, source_class, referrer_host, converted_to_intent, converted_to_paid, created_at
           FROM seo_geo_referrals
           WHERE source_class != 'DIRECT_OTHER'
             AND ${stageCol} = 0
             AND created_at >= ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT 1`
        )
        .bind(cutoffIso)
        .first<ReferralDbRow>();
    }

    if (!matchedRow && normalizedPath) {
      matchedRow = await db
        .prepare(
          `SELECT ref_id, landing_path, source_class, referrer_host, converted_to_intent, converted_to_paid, created_at
           FROM seo_geo_referrals
           WHERE landing_path = ?
             AND ${stageCol} = 0
             AND created_at >= ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT 1`
        )
        .bind(normalizedPath, cutoffIso)
        .first<ReferralDbRow>();
    }
  }

  if (!matchedRow) {
    return {
      attributed: false,
      refId: null,
      landingPath: normalizedPath,
      sourceClass: null,
      stage,
      programmaticConversionIncremented: false,
    };
  }

  const alreadyConverted =
    stage === "PAID"
      ? Number(matchedRow.converted_to_paid) === 1
      : Number(matchedRow.converted_to_intent) === 1;

  if (!alreadyConverted) {
    await db
      .prepare(`UPDATE seo_geo_referrals SET ${stageCol} = 1 WHERE ref_id = ?`)
      .bind(matchedRow.ref_id)
      .run();
  }

  let programmaticConversionIncremented = false;
  if (stage === "PAID" && !alreadyConverted) {
    const parsedRowPath = parseLandingPath(matchedRow.landing_path);
    if (parsedRowPath.programmaticMatch) {
      programmaticConversionIncremented = await incrementProgrammaticPageMetric(
        db,
        parsedRowPath.programmaticMatch,
        parsedRowPath.cleanPath,
        "conversions_7d",
        nowIso
      );
    }
  }

  return {
    attributed: true,
    refId: matchedRow.ref_id,
    landingPath: matchedRow.landing_path,
    sourceClass: matchedRow.source_class,
    stage,
    programmaticConversionIncremented,
  };
}

export interface SourceClass7dSummaryRow {
  source_class: SeoGeoSourceClass;
  total_referrals: number;
  intent_conversions: number;
  paid_conversions: number;
}

export interface ProgrammaticCluster7dSummaryRow {
  cluster: string;
  page_count: number;
  organic_views_7d: number;
  ai_referred_views_7d: number;
  conversions_7d: number;
}

export interface SeoGeo7dAttributionSummary {
  window_start: string;
  window_end: string;
  total_referrals: number;
  ai_total_referrals: number;
  search_total_referrals: number;
  direct_other_referrals: number;
  intent_conversions: number;
  paid_conversions: number;
  ai_intent_conversions: number;
  ai_paid_conversions: number;
  search_intent_conversions: number;
  search_paid_conversions: number;
  by_source_class: Record<SeoGeoSourceClass, SourceClass7dSummaryRow>;
  source_breakdown: SourceClass7dSummaryRow[];
  top_clusters: ProgrammaticCluster7dSummaryRow[];
}

/**
 * Computes the 7-day aggregated AI & Search attribution summary across `seo_geo_referrals`
 * and `seo_programmatic_pages` clusters for `gtm-telemetry` and Sunday 21:00 Autonomous COO.
 */
export async function summarize7dSeoGeoAttribution(
  db: D1DatabaseLike,
  options: { nowIso?: string } = {}
): Promise<SeoGeo7dAttributionSummary> {
  const windowEnd = options.nowIso ?? new Date().toISOString();
  const endMs = Number.isFinite(Date.parse(windowEnd)) ? Date.parse(windowEnd) : Date.now();
  const windowStart = new Date(endMs - 7 * 86_400_000).toISOString();

  const bySourceClass = {} as Record<SeoGeoSourceClass, SourceClass7dSummaryRow>;
  for (const sc of SEO_GEO_SOURCE_CLASSES) {
    bySourceClass[sc] = {
      source_class: sc,
      total_referrals: 0,
      intent_conversions: 0,
      paid_conversions: 0,
    };
  }

  const referralAgg = await db
    .prepare(
      `SELECT
         source_class,
         COUNT(*) AS total_referrals,
         COALESCE(SUM(converted_to_intent), 0) AS intent_conversions,
         COALESCE(SUM(converted_to_paid), 0) AS paid_conversions
       FROM seo_geo_referrals
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY source_class`
    )
    .bind(windowStart, windowEnd)
    .all<{
      source_class: SeoGeoSourceClass;
      total_referrals: number;
      intent_conversions: number;
      paid_conversions: number;
    }>();

  let totalReferrals = 0;
  let aiTotalReferrals = 0;
  let searchTotalReferrals = 0;
  let directOtherReferrals = 0;
  let intentConversions = 0;
  let paidConversions = 0;
  let aiIntentConversions = 0;
  let aiPaidConversions = 0;
  let searchIntentConversions = 0;
  let searchPaidConversions = 0;

  for (const row of referralAgg.results ?? []) {
    const sc = row.source_class;
    if (!(sc in bySourceClass)) continue;
    const count = Number(row.total_referrals ?? 0);
    const intent = Number(row.intent_conversions ?? 0);
    const paid = Number(row.paid_conversions ?? 0);

    bySourceClass[sc] = {
      source_class: sc,
      total_referrals: count,
      intent_conversions: intent,
      paid_conversions: paid,
    };

    totalReferrals += count;
    intentConversions += intent;
    paidConversions += paid;

    if (sc.startsWith("AI_")) {
      aiTotalReferrals += count;
      aiIntentConversions += intent;
      aiPaidConversions += paid;
    } else if (sc.startsWith("SEARCH_")) {
      searchTotalReferrals += count;
      searchIntentConversions += intent;
      searchPaidConversions += paid;
    } else {
      directOtherReferrals += count;
    }
  }

  const clusterAgg = await db
    .prepare(
      `SELECT
         cluster,
         COUNT(*) AS page_count,
         COALESCE(SUM(organic_views_7d), 0) AS organic_views_7d,
         COALESCE(SUM(ai_referred_views_7d), 0) AS ai_referred_views_7d,
         COALESCE(SUM(conversions_7d), 0) AS conversions_7d
       FROM seo_programmatic_pages
       WHERE active = 1
       GROUP BY cluster
       ORDER BY conversions_7d DESC, ai_referred_views_7d DESC, organic_views_7d DESC, cluster ASC`
    )
    .all<{
      cluster: string;
      page_count: number;
      organic_views_7d: number;
      ai_referred_views_7d: number;
      conversions_7d: number;
    }>();

  const topClusters: ProgrammaticCluster7dSummaryRow[] = (clusterAgg.results ?? []).map((r) => ({
    cluster: String(r.cluster),
    page_count: Number(r.page_count ?? 0),
    organic_views_7d: Number(r.organic_views_7d ?? 0),
    ai_referred_views_7d: Number(r.ai_referred_views_7d ?? 0),
    conversions_7d: Number(r.conversions_7d ?? 0),
  }));

  return {
    window_start: windowStart,
    window_end: windowEnd,
    total_referrals: totalReferrals,
    ai_total_referrals: aiTotalReferrals,
    search_total_referrals: searchTotalReferrals,
    direct_other_referrals: directOtherReferrals,
    intent_conversions: intentConversions,
    paid_conversions: paidConversions,
    ai_intent_conversions: aiIntentConversions,
    ai_paid_conversions: aiPaidConversions,
    search_intent_conversions: searchIntentConversions,
    search_paid_conversions: searchPaidConversions,
    by_source_class: bySourceClass,
    source_breakdown: SEO_GEO_SOURCE_CLASSES.map((sc) => bySourceClass[sc]),
    top_clusters: topClusters,
  };
}
