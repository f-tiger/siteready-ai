import {
  type D1DatabaseLike,
  type KVNamespaceLike,
  hmacSha256Hex,
} from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import {
  type ActiveHookWeights,
  COO_HOOK_KEYS,
  type CooHookKey,
  DEFAULT_GTM_OPS_CONFIG,
  GTM_OPS_CONFIG_KV_KEY,
  type GtmOpsConfigValues,
  getGtmOpsConfigSnapshot,
  selectWeightedHookDeterministic,
} from "@/lib/gtm/ops-mutation-bounds";
import { enforceSeasonalHookWeightCaps } from "@/lib/gtm/seasonality-clock";
import {
  DEFAULT_SITE_ORIGIN,
  getSiteOrigin,
  normalizeDomainSlug,
} from "@/lib/site-config";

/**
 * Edge-Safe Lifecycle Drip Templates & Unsubscribe Header Builder
 *
 * Pure TypeScript for Cloudflare Workers (`.open-next/worker.js`):
 * - Zero Node-only (`node:*`) or native C++ imports; uses Web Crypto `hmacSha256Hex`.
 * - Enforces Negative ICP Enterprise Exclusion (`GEMINI.md` §4), German UWG § 7
 *   (`DE_EU` pre-sale cold/warm email prohibition), and `agiscorecard.com` primary
 *   domain protection.
 * - Enforces strict plain-text, single-link (`https://`), and character-ceiling invariants
 *   (`< 180` chars for `INITIAL_CNY_AUDIT`, `< 140` chars for `WARM_NUDGE_DELAYED`)
 *   while placing signed RFC 8058 one-click unsubscribe URLs strictly in headers.
 */

export const GTM_DRIP_STEP_TYPES = [
  "INITIAL_CNY_AUDIT",
  "WARM_NUDGE_DELAYED",
  "FOLLOWUP_GEO_AND_DPP_UPGRADE",
  "TRANSIT_UPGRADE_D3",
  "TRANSIT_UPGRADE_D14",
  "TRANSIT_UPGRADE_D25",
] as const;

export type GtmDripStepType = (typeof GTM_DRIP_STEP_TYPES)[number];

export const GTM_PRESALE_DRIP_STEP_TYPES = [
  "INITIAL_CNY_AUDIT",
  "WARM_NUDGE_DELAYED",
  "FOLLOWUP_GEO_AND_DPP_UPGRADE",
] as const;

export const GTM_TRANSIT_UPGRADE_STEP_TYPES = [
  "TRANSIT_UPGRADE_D3",
  "TRANSIT_UPGRADE_D14",
  "TRANSIT_UPGRADE_D25",
] as const;

export const DEFAULT_OUTREACH_FROM_EMAIL = "audit@mail.siteready-eu.com";
export const DEFAULT_GTM_UNSUB_HMAC_SECRET = "siteready-gtm-unsub-local-hmac-secret";
export const FORBIDDEN_OUTREACH_SENDER_ROOT = "agiscorecard.com";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

const HTML_TAG_RE = /<\/?[a-z][a-z0-9-]*(\s[^>]*)?>/i;
const MARKDOWN_LINK_RE = /\[[^\]]+\]\(\s*https?:\/\//i;
const URL_GLOBAL_RE = /https?:\/\/[^\s<>"')]+/gi;
const SIMPLE_EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

export interface ValidatedOutreachSender {
  formattedFrom: string;
  email: string;
  domain: string;
}

export interface DripRfc8058Headers {
  "List-Unsubscribe": string;
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click";
}

export interface DripSecretEnvLike {
  APP_URL?: string;
  PROD_BASE_URL?: string;
  OUTREACH_FROM_EMAIL?: string;
  RESEND_WEBHOOK_SECRET?: string;
  GTM_ADMIN_TOKEN?: string;
  DPP_MAGIC_LINK_SECRET?: string;
  DB_EU?: D1DatabaseLike;
  KV_LICENSES?: KVNamespaceLike;
}

export type OutboundCohortTrack = "BATTERY_LMT_70" | "PURE_DIGITAL_30";

export interface BuildDripEmailTemplateInput {
  stepType: GtmDripStepType;
  domain: string;
  recipientEmail: string;
  fromEmail?: string;
  entityRegion?: "CN_HK" | "DE_EU" | "OTHER" | string | null;
  brandName?: string | null;
  flagshipSku?: string | null;
  wcagCriticalCount?: number | null;
  baseOrigin?: string;
  unsubscribeSecret?: string;
  hookAngle?: CooHookKey | null;
  hookWeights?: ActiveHookWeights | null;
  useLiveOpsConfig?: boolean;
  upgradeToken?: string | null;
  cohortTrack?: OutboundCohortTrack | null;
  aiWidgetVendor?: string | null;
  nowIso?: string;
  env?: DripSecretEnvLike | null;
}

export interface BuiltDripEmailTemplate {
  stepType: GtmDripStepType;
  domain: string;
  recipientEmail: string;
  fromEmail: string;
  subject: string;
  textBody: string;
  charCount: number;
  singleLinkUrl: string;
  unsubscribeUrl: string;
  headers: DripRfc8058Headers;
  hookAngle?: CooHookKey;
  cohortTrack?: OutboundCohortTrack;
}

/**
 * Reads live `gtm_ops_config` (`active_hook_weights`, `vertical_quota_weights`,
 * `cta_79_microcopy_id`, `warm_nudge_delay_mins`, `seasonal_phase_mode`) from KV cache
 * or `DB_EU.gtm_ops_config`, falling back gracefully to `DEFAULT_GTM_OPS_CONFIG`.
 */
export async function resolveLiveGtmOpsConfigForDrip(
  env?: DripSecretEnvLike | null,
  nowIso?: string
): Promise<GtmOpsConfigValues> {
  if (env?.KV_LICENSES) {
    try {
      const cached = await env.KV_LICENSES.get(GTM_OPS_CONFIG_KV_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as Partial<GtmOpsConfigValues>;
        if (
          parsed &&
          typeof parsed === "object" &&
          parsed.active_hook_weights &&
          typeof parsed.warm_nudge_delay_mins === "number"
        ) {
          return {
            active_hook_weights: parsed.active_hook_weights,
            vertical_quota_weights:
              parsed.vertical_quota_weights ?? DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights,
            cta_79_microcopy_id:
              parsed.cta_79_microcopy_id ?? DEFAULT_GTM_OPS_CONFIG.cta_79_microcopy_id,
            warm_nudge_delay_mins: parsed.warm_nudge_delay_mins,
            seasonal_phase_mode:
              parsed.seasonal_phase_mode ?? DEFAULT_GTM_OPS_CONFIG.seasonal_phase_mode,
          };
        }
      }
    } catch {
      // fall through to D1
    }
  }

  if (env?.DB_EU) {
    try {
      return await getGtmOpsConfigSnapshot(env.DB_EU, nowIso);
    } catch {
      // fall through to defaults if gtm_ops_config table is absent in an isolated test DB
    }
  }

  return {
    active_hook_weights: { ...DEFAULT_GTM_OPS_CONFIG.active_hook_weights },
    vertical_quota_weights: { ...DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights },
    cta_79_microcopy_id: DEFAULT_GTM_OPS_CONFIG.cta_79_microcopy_id,
    warm_nudge_delay_mins: DEFAULT_GTM_OPS_CONFIG.warm_nudge_delay_mins,
    seasonal_phase_mode: DEFAULT_GTM_OPS_CONFIG.seasonal_phase_mode,
  };
}

export function isGtmDripStepType(value: unknown): value is GtmDripStepType {
  return (
    typeof value === "string" &&
    (GTM_DRIP_STEP_TYPES as readonly string[]).includes(value)
  );
}

/**
 * Validates `OUTREACH_FROM_EMAIL` (supporting either `"audit@mail.siteready-eu.com"` or
 * `"Display Name <audit@mail.siteready-eu.com>"`).
 * Hard-rejects empty/malformed addresses and `agiscorecard.com` / `*.agiscorecard.com`.
 */
export function assertSafeOutreachFromEmail(fromEmail: unknown): ValidatedOutreachSender {
  const raw = typeof fromEmail === "string" ? fromEmail.trim() : "";
  if (!raw) {
    throw new Error("INVALID_OUTREACH_FROM_EMAIL: Sender address must be a non-empty string.");
  }
  if (/[\r\n]/.test(raw)) {
    throw new Error("INVALID_OUTREACH_FROM_EMAIL: Header newline characters are prohibited.");
  }

  let candidateEmail = raw;
  const angleMatch = raw.match(/^([^<>]+)<\s*([^<>\s]+)\s*>$/);
  if (angleMatch) {
    candidateEmail = angleMatch[2]?.trim() ?? "";
  } else if (raw.includes("<") || raw.includes(">")) {
    throw new Error(`INVALID_OUTREACH_FROM_EMAIL: Malformed angle-addr sender "${raw}".`);
  }

  if (!SIMPLE_EMAIL_RE.test(candidateEmail)) {
    throw new Error(`INVALID_OUTREACH_FROM_EMAIL: Malformed email address "${raw}".`);
  }

  const atIdx = candidateEmail.lastIndexOf("@");
  const emailLower = candidateEmail.toLowerCase();
  const senderDomain = normalizeDomainSlug(emailLower.slice(atIdx + 1));
  if (!senderDomain) {
    throw new Error(`INVALID_OUTREACH_FROM_EMAIL: Invalid sender domain in "${raw}".`);
  }

  if (
    senderDomain === FORBIDDEN_OUTREACH_SENDER_ROOT ||
    senderDomain.endsWith(`.${FORBIDDEN_OUTREACH_SENDER_ROOT}`)
  ) {
    throw new Error(
      `FORBIDDEN_SENDER_DOMAIN: Outreach sender "${raw}" must never use primary brand domain ${FORBIDDEN_OUTREACH_SENDER_ROOT} or its subdomains.`
    );
  }

  const icpCheck = checkGtmNegativeIcp(senderDomain);
  if (icpCheck.outOfScope) {
    throw new Error(
      `FORBIDDEN_SENDER_DOMAIN: Sender domain "${senderDomain}" is blocked by Negative ICP.`
    );
  }

  return {
    formattedFrom: angleMatch ? `${angleMatch[1]!.trim()} <${emailLower}>` : emailLower,
    email: emailLower,
    domain: senderDomain,
  };
}

/**
 * Schedules a delayed warm-intent nudge `+95` to `+120` minutes by default,
 * or centered around `targetDelayMinutes` (`[90..150]` from `gtm_ops_config.warm_nudge_delay_mins`)
 * when mutated by the Autonomous COO.
 */
export function computeWarmNudgeScheduledIso(
  nowMs: number = Date.now(),
  randomFn: () => number = Math.random,
  targetDelayMinutes?: number | null
): { delayMinutes: number; scheduledForIso: string } {
  const baseMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const rawRand = typeof randomFn === "function" ? randomFn() : Math.random();
  const clampedRand = Number.isFinite(rawRand)
    ? Math.min(0.999999999, Math.max(0, rawRand))
    : 0;

  let delayMinutes: number;
  if (
    typeof targetDelayMinutes === "number" &&
    Number.isFinite(targetDelayMinutes) &&
    Math.round(targetDelayMinutes) !== DEFAULT_GTM_OPS_CONFIG.warm_nudge_delay_mins
  ) {
    const clampedTarget = Math.min(150, Math.max(90, Math.round(targetDelayMinutes)));
    const jitter = Math.floor((clampedRand - 0.4) * 16);
    delayMinutes = Math.min(150, Math.max(90, clampedTarget + jitter));
  } else {
    delayMinutes = 95 + Math.floor(clampedRand * 26);
  }

  const scheduledForIso = new Date(baseMs + delayMinutes * MINUTE_MS).toISOString();

  return {
    delayMinutes,
    scheduledForIso,
  };
}

/**
 * Computes exact `+3d`, `+14d`, and `+25d` post-$79 ocean-transit upgrade timestamps.
 */
export function computeTransitUpgradeScheduleIsos(paidAtMs: number = Date.now()): {
  TRANSIT_UPGRADE_D3: string;
  TRANSIT_UPGRADE_D14: string;
  TRANSIT_UPGRADE_D25: string;
} {
  const baseMs = Number.isFinite(paidAtMs) ? paidAtMs : Date.now();
  return {
    TRANSIT_UPGRADE_D3: new Date(baseMs + 3 * DAY_MS).toISOString(),
    TRANSIT_UPGRADE_D14: new Date(baseMs + 14 * DAY_MS).toISOString(),
    TRANSIT_UPGRADE_D25: new Date(baseMs + 25 * DAY_MS).toISOString(),
  };
}

/**
 * Resolves the canonical unsubscribe HMAC secret shared with Track A1 (`autonomy-controller.ts`).
 */
export function resolveDripUnsubscribeSecret(env?: DripSecretEnvLike | null): string {
  return (
    env?.RESEND_WEBHOOK_SECRET?.trim() ||
    env?.GTM_ADMIN_TOKEN?.trim() ||
    env?.DPP_MAGIC_LINK_SECRET?.trim() ||
    DEFAULT_GTM_UNSUB_HMAC_SECRET
  );
}

/**
 * Computes the canonical HMAC-SHA256 hex signature over `gtm-unsub:v1:${normalizedDomain}:${normalizedEmail}`.
 */
export async function signDripUnsubscribeToken(params: {
  domain: string;
  email?: string | null;
  secret: string;
}): Promise<string> {
  const normalizedDomain = normalizeDomainSlug(params.domain);
  if (!normalizedDomain) {
    throw new Error(`INVALID_DOMAIN: Cannot sign unsubscribe token for "${params.domain}".`);
  }
  const normalizedEmail = (params.email ?? "").trim().toLowerCase();
  const payload = `gtm-unsub:v1:${normalizedDomain}:${normalizedEmail}`;
  return hmacSha256Hex(params.secret, payload);
}

/**
 * Builds the canonical signed `/api/public/unsubscribe` URL shared with Track A1.
 */
export async function buildDripUnsubscribeUrl(params: {
  baseOrigin: string;
  domain: string;
  email?: string | null;
  secret: string;
}): Promise<string> {
  const normalizedDomain = normalizeDomainSlug(params.domain);
  if (!normalizedDomain) {
    throw new Error(`INVALID_DOMAIN: Cannot build unsubscribe URL for "${params.domain}".`);
  }
  const normalizedEmail = (params.email ?? "").trim().toLowerCase();
  const cleanOrigin = (params.baseOrigin.trim() || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");
  const sigHex = await signDripUnsubscribeToken({
    domain: normalizedDomain,
    email: normalizedEmail,
    secret: params.secret,
  });
  return `${cleanOrigin}/api/public/unsubscribe?domain=${encodeURIComponent(
    normalizedDomain
  )}&email=${encodeURIComponent(normalizedEmail)}&sig=${sigHex}`;
}

export function buildRfc8058UnsubscribeHeaders(unsubscribeUrl: string): DripRfc8058Headers {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

export function compactDripSkuSlug(rawSku: string | null | undefined, maxLen = 10): string {
  const cleaned = String(rawSku ?? "DPP-SKU1")
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const fallback = cleaned || "DPP-SKU1";
  return fallback.slice(0, Math.max(3, maxLen));
}

function extractHttpUrls(text: string): string[] {
  return text.match(URL_GLOBAL_RE) ?? [];
}

export function buildStandardOutreachUtmParams(params: {
  cohortTrack?: OutboundCohortTrack | "battery_70" | "digital_30" | null;
  hookId?: string | null;
  medium?: "email" | "referral";
}): string {
  const cohortBucket =
    params.cohortTrack === "PURE_DIGITAL_30" || params.cohortTrack === "digital_30"
      ? "digital_30"
      : "battery_70";
  const cleanHookId =
    String(params.hookId ?? "cny_print")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "cny_print";
  const medium = params.medium ?? "email";
  return `utm_source=siteready_outreach&utm_medium=${medium}&utm_campaign=eu_v4_${cohortBucket}&utm_content=${encodeURIComponent(
    cleanHookId
  )}`;
}

export function stripStandardOutreachUtmFromText(text: string): string {
  return String(text ?? "").replace(URL_GLOBAL_RE, (matchedUrl) => {
    try {
      const parsed = new URL(matchedUrl);
      for (const k of [
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_content",
        "utm_term",
      ]) {
        parsed.searchParams.delete(k);
      }
      return parsed.toString();
    } catch {
      return matchedUrl;
    }
  });
}

function assertPlainTextSingleHttpsLink(
  textBody: string,
  expectedSingleUrl: string,
  maxNetCharsExclusive: number | null,
  stepType: GtmDripStepType
): number {
  if (HTML_TAG_RE.test(textBody) || MARKDOWN_LINK_RE.test(textBody)) {
    throw new Error(
      `DRIP_TEMPLATE_INVARIANT_FAILED: ${stepType} body must be plain text with zero HTML tags or Markdown links.`
    );
  }

  const urls = extractHttpUrls(textBody);
  if (urls.length !== 1 || urls[0] !== expectedSingleUrl) {
    throw new Error(
      `DRIP_TEMPLATE_INVARIANT_FAILED: ${stepType} body must contain strictly 1 URL matching singleLinkUrl (found ${urls.length}).`
    );
  }

  if (!expectedSingleUrl.startsWith("https://")) {
    throw new Error(
      `DRIP_TEMPLATE_INVARIANT_FAILED: ${stepType} singleLinkUrl must use https:// (got "${expectedSingleUrl}").`
    );
  }

  const netText = stripStandardOutreachUtmFromText(textBody);
  const netUtf16Len = netText.length;
  const netCodePointLen = Array.from(netText).length;
  const totalUtf16Len = textBody.length;
  const totalMaxAllowance =
    maxNetCharsExclusive !== null ? maxNetCharsExclusive + 120 : null;

  if (
    maxNetCharsExclusive !== null &&
    (netUtf16Len >= maxNetCharsExclusive ||
      netCodePointLen >= maxNetCharsExclusive ||
      (totalMaxAllowance !== null && totalUtf16Len >= totalMaxAllowance))
  ) {
    throw new Error(
      `DRIP_TEMPLATE_LENGTH_EXCEEDED: ${stepType} net copy must be < ${maxNetCharsExclusive} chars excluding UTM query (netUtf16=${netUtf16Len}, netCodePoints=${netCodePointLen}, totalUtf16=${totalUtf16Len}).`
    );
  }

  return Array.from(textBody).length;
}

function resolveHttpsBaseOrigin(input: BuildDripEmailTemplateInput): string {
  const raw =
    input.baseOrigin?.trim() ||
    input.env?.PROD_BASE_URL?.trim() ||
    input.env?.APP_URL?.trim() ||
    getSiteOrigin() ||
    DEFAULT_SITE_ORIGIN;
  const cleaned = raw.replace(/\/+$/, "");
  if (!cleaned.startsWith("https://")) {
    throw new Error(`INVALID_BASE_ORIGIN: Drip links require an https:// baseOrigin (got "${cleaned}").`);
  }
  return cleaned;
}

function normalizeAndGuardRecipientEmail(rawEmail: string): string {
  const trimmed = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!trimmed || !SIMPLE_EMAIL_RE.test(trimmed)) {
    throw new Error(`INVALID_RECIPIENT_EMAIL: Malformed recipient address "${String(rawEmail)}".`);
  }
  const emailDomain = trimmed.slice(trimmed.lastIndexOf("@") + 1);
  const icpCheck = checkGtmNegativeIcp(emailDomain);
  if (icpCheck.outOfScope) {
    throw new Error(
      `NEGATIVE_ICP_BLOCKED: Recipient email domain "${emailDomain}" is excluded (${icpCheck.reason ?? "enterprise denylist"}).`
    );
  }
  return trimmed;
}

function buildInitialCnyAuditCopy(params: {
  baseOrigin: string;
  domain: string;
  rawSku: string | null | undefined;
  wcagCriticalCount: number;
  hookAngle?: CooHookKey;
  cohortTrack?: OutboundCohortTrack | null;
  aiWidgetVendor?: string | null;
}): { subject: string; textBody: string; singleLinkUrl: string } {
  const { baseOrigin, domain, rawSku, hookAngle, cohortTrack, aiWidgetVendor } = params;
  const wcagCount = Math.max(1, Math.trunc(Number(params.wcagCriticalCount ?? 3)) || 3);
  const encodedDomain = encodeURIComponent(domain);
  const hookSuffix = hookAngle ? `&h=${encodeURIComponent(hookAngle)}` : "";
  const cohortSuffix = cohortTrack === "PURE_DIGITAL_30" ? "&cohort=pure_digital" : "";
  const resolvedHookId =
    hookAngle ?? (cohortTrack === "PURE_DIGITAL_30" ? "ai_act_art50" : "cny_print");
  const utmSuffix = `&${buildStandardOutreachUtmParams({
    cohortTrack,
    hookId: resolvedHookId,
    medium: "email",
  })}`;

  const skuLengths = [10, 8, 6, 4];
  for (const skuLen of skuLengths) {
    const sku = compactDripSkuSlug(rawSku, skuLen);
    const baseAuditUrl = `${baseOrigin}/scorecard/eu-audit/${encodedDomain}?domain=${encodedDomain}&sku=${encodeURIComponent(
      sku
    )}&lock_mode=pre_cny${hookSuffix}${cohortSuffix}`;
    const singleLinkUrl = `${baseAuditUrl}${utmSuffix}`;

    let candidatePrefixes: string[];
    let subjectTemplate: string;
    const subjectSku = compactDripSkuSlug(rawSku, 14);

    if (cohortTrack === "PURE_DIGITAL_30") {
      const widgetTag = (aiWidgetVendor ?? "AI客服").trim().slice(0, 12) || "AI客服";
      candidatePrefixes = [
        `检出${widgetTag}缺EU AI Act Art.50(12/2已生效)披露及${wcagCount}处BFSG/WCAG2.5.8(<24px)缺陷 `,
        `检出${widgetTag}缺EU AI Act Art.50披露+${wcagCount}处BFSG/WCAG2.5.8(<24px)缺陷 `,
        `检出EU AI Act Art.50披露缺失+${wcagCount}处德国BFSG/WCAG2.5.8缺陷 `,
        `${wcagCount}处德国BFSG/WCAG2.5.8与EU AI Act Art.50缺陷 `,
      ];
      subjectTemplate = `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${domain} — EU AI Act Art.50 & BFSG / EN 301 549 V3.2.1 (含 V4.1.1 前瞻 · ${wcagCount}处缺陷)`;
    } else if (hookAngle === "bfsg_risk") {
      candidatePrefixes = [
        `${sku}检出${wcagCount}处德国BFSG与2/18电池QR缺陷(LMT无2kWh豁免·v4免填碳足迹);$79锁自有域CMYK K100 `,
        `${sku}检出${wcagCount}处德国BFSG无障碍与2/18欧盟电池QR缺陷;$79锁自有域CMYK K100合规页 `,
        `${sku}:${wcagCount}处德国BFSG与2/18电池QR缺陷;$79锁自有域CMYK K100 `,
        `${wcagCount}处德国BFSG与2/18电池QR缺陷;$79锁自有域CMYK K100 `,
        `${wcagCount}处BFSG与2/18电池QR缺陷;$79锁CMYK K100 `,
      ];
      subjectTemplate = `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${domain} (${subjectSku} · ${wcagCount} BFSG DOM findings)`;
    } else if (hookAngle === "ecoback_de") {
      candidatePrefixes = [
        `${sku}检出${wcagCount}处BFSG缺陷(LMT无2kWh豁免·v4免填碳足迹);$79锁2/18欧标CMYK QR+EcoBack德国导流 `,
        `${sku}检出${wcagCount}处BFSG缺陷;$79锁2/18欧标CMYK QR并预备EcoBack德国回本计算器导流 `,
        `${sku}:${wcagCount}处BFSG缺陷;$79锁2/18欧标QR+EcoBack德国计算器列名 `,
        `${wcagCount}处BFSG缺陷;$79锁2/18欧标QR+EcoBack德国计算器列名 `,
        `${wcagCount}处BFSG缺陷;$79锁2/18欧标QR+德国导流 `,
      ];
      subjectTemplate = `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${domain} (${subjectSku} · EU v4 Tier-1 & EcoBack DE)`;
    } else {
      candidatePrefixes = [
        `${sku}:${wcagCount}处BFSG缺陷;LMT无2kWh豁免,v4免填碳足迹,2/6春节印厂前$79锁2/18自有域CMYK QR `,
        `${sku}检出${wcagCount}处BFSG缺陷;2/6春节印厂前$79锁2/18欧盟电池自有域CMYK K100 QR `,
        `${sku}:${wcagCount}处BFSG缺陷;2/6春节印厂前$79锁2/18自有域CMYK K100QR `,
        `${sku}:${wcagCount}处BFSG缺陷 2/6春节印厂前$79锁2/18CMYK K100QR `,
        `${wcagCount}处BFSG缺陷;2/6春节印厂前$79锁2/18自有域CMYK K100 QR `,
        `${wcagCount}处BFSG缺陷 2/6春节印厂前$79锁2/18CMYK K100QR `,
      ];
      subjectTemplate = `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${domain} (${subjectSku} · CMYK K100 & ${wcagCount} BFSG findings)`;
    }

    for (const prefix of candidatePrefixes) {
      const netCandidate = `${prefix}${baseAuditUrl}`;
      if (netCandidate.length < 180 && Array.from(netCandidate).length < 180) {
        return {
          subject: subjectTemplate,
          textBody: `${prefix}${singleLinkUrl}`,
          singleLinkUrl,
        };
      }
    }
  }

  throw new Error(
    `DRIP_TEMPLATE_LENGTH_EXCEEDED: Unable to fit INITIAL_CNY_AUDIT under 180 net chars for domain "${domain}".`
  );
}

function buildWarmNudgeDelayedCopy(params: {
  baseOrigin: string;
  domain: string;
  rawSku: string | null | undefined;
  cohortTrack?: OutboundCohortTrack | null;
  hookAngle?: CooHookKey | null;
}): { subject: string; textBody: string; singleLinkUrl: string } {
  const { baseOrigin, domain, rawSku, cohortTrack, hookAngle } = params;
  const encodedDomain = encodeURIComponent(domain);
  const utmSuffix = `&${buildStandardOutreachUtmParams({
    cohortTrack,
    hookId: hookAngle ?? "warm_nudge",
    medium: "email",
  })}`;

  const skuLengths = [10, 8, 6, 4];
  for (const skuLen of skuLengths) {
    const sku = compactDripSkuSlug(rawSku, skuLen);
    const baseLandingUrl = `${baseOrigin}/eu-battery?domain=${encodedDomain}&sku=${encodeURIComponent(
      sku
    )}&lock_mode=pre_cny`;
    const singleLinkUrl = `${baseLandingUrl}${utmSuffix}`;

    const candidatePrefixes = [
      `$79无14位GTIN可先锁版(v4免填碳足迹),含HK/EU发票+离线.zip `,
      `$79无14位GTIN可先锁版,含HK/EU商业发票+离线.zip `,
      `无GTIN可先锁版,含HK/EU商业发票+离线.zip `,
      `无GTIN先锁版,含HK/EU商业发票+离线.zip `,
      `无GTIN先锁版,含HK/EU发票+离线.zip `,
    ];

    for (const prefix of candidatePrefixes) {
      const netCandidate = `${prefix}${baseLandingUrl}`;
      if (netCandidate.length < 140 && Array.from(netCandidate).length < 140) {
        const subjectSku = compactDripSkuSlug(rawSku, 14);
        return {
          subject: `[GS1 / EU 2023/1542] Pre-GTIN CMYK K100 QR Readiness Report for ${domain} (${subjectSku})`,
          textBody: `${prefix}${singleLinkUrl}`,
          singleLinkUrl,
        };
      }
    }
  }

  throw new Error(
    `DRIP_TEMPLATE_LENGTH_EXCEEDED: Unable to fit WARM_NUDGE_DELAYED under 140 net chars for domain "${domain}".`
  );
}

function buildTransitUpgradeCopy(params: {
  stepType: "TRANSIT_UPGRADE_D3" | "TRANSIT_UPGRADE_D14" | "TRANSIT_UPGRADE_D25";
  baseOrigin: string;
  domain: string;
  upgradeToken?: string | null;
  cohortTrack?: OutboundCohortTrack | null;
}): { subject: string; textBody: string; singleLinkUrl: string } {
  const { stepType, baseOrigin, domain, cohortTrack } = params;
  const encodedDomain = encodeURIComponent(domain);
  const utSuffix =
    typeof params.upgradeToken === "string" && params.upgradeToken.trim().length > 0
      ? `&ut=${encodeURIComponent(params.upgradeToken.trim())}`
      : "";
  const hookIdMap = {
    TRANSIT_UPGRADE_D3: "transit_d3",
    TRANSIT_UPGRADE_D14: "transit_d14",
    TRANSIT_UPGRADE_D25: "transit_d25",
  } as const;
  const utmSuffix = `&${buildStandardOutreachUtmParams({
    cohortTrack: cohortTrack ?? "BATTERY_LMT_70",
    hookId: hookIdMap[stepType],
    medium: "email",
  })}`;

  if (stepType === "TRANSIT_UPGRADE_D3") {
    const singleLinkUrl = `${baseOrigin}/workspace?domain=${encodedDomain}${utSuffix}${utmSuffix}`;
    const textBody = [
      `[${domain}] 海运在途D+3提醒 (EU Battery DPP 2023/1542): 您的$79 CMYK K100印厂锁版已生效。`,
      `注意LMT/E-bike电池零2kWh豁免(2027-02-18起100%强制持证),且SiteReady已按2026年11月欧盟v4指南自动过滤暂缓的碳足迹与再生材料字段,您仅需在Workspace上传PDF核对一阶必填规格(Tier-1 datasheet);到港前全额抵扣$79预付款,按$420(单SKU)或$1,420(Pro多SKU)净额升级激活正式GS1通行证及getecoback.com德国回本计算器列名:`,
      singleLinkUrl,
    ].join(" ");

    return {
      subject: `[${domain}] D+3 一阶规格预填 (欧盟v4免填碳足迹): 抵扣$79净额升级 ($420/$1,420)`,
      textBody,
      singleLinkUrl,
    };
  }

  if (stepType === "TRANSIT_UPGRADE_D14") {
    const singleLinkUrl = `${baseOrigin}/eu-battery?domain=${encodedDomain}&sku=PRO_UPGRADE_1420${utSuffix}${utmSuffix}`;
    const textBody = [
      `[${domain}] 海运在途D+14提醒: 船期过半,LMT/E-bike电池无2kWh豁免且>2kWh储能2027-02-18起强制查验;SiteReady已按2026年11月欧盟v4指南自动剔除暂缓的碳足迹与再生材料项,仅需完成Tier-1规格书确认。`,
      `您的$79锁版额度可直接抵扣($420单品/$1,420 Pro净额结账),升级后同步激活getecoback.com德国买家回本计算器导流列名:`,
      singleLinkUrl,
    ].join(" ");

    return {
      subject: `[${domain}] D+14 到港前Tier-1合规激活 (v4免填碳足迹): $79抵扣升级 ($420/$1,420) + getecoback.com列名`,
      textBody,
      singleLinkUrl,
    };
  }

  const singleLinkUrl = `${baseOrigin}/eu-battery?domain=${encodedDomain}&sku=PRO_UPGRADE_1420${utSuffix}${utmSuffix}`;
  const textBody = [
    `[${domain}] 海运到港前D+25最终提醒: 抵欧清关前请确认Tier-1电池规格书(已按2026年11月欧盟v4指南自动豁免未定稿碳足迹与再生材料字段;LMT/E-bike零2kWh豁免100%必查)并切换正式GS1 DPP解析。`,
    `立即使用$79抵扣额度完成$420/$1,420净额升级,解锁正式GS1电池护照与getecoback.com德国回本计算器列名:`,
    singleLinkUrl,
  ].join(" ");

  return {
    subject: `[${domain}] D+25 抵港清关前确认 (Nov-2026 v4 Tier-1): 抵扣$79激活正式EU电池DPP与getecoback.com导流`,
    textBody,
    singleLinkUrl,
  };
}

function buildFollowupGeoAndDppUpgradeCopy(params: {
  baseOrigin: string;
  domain: string;
  rawSku: string | null | undefined;
  wcagCriticalCount: number;
  cohortTrack?: OutboundCohortTrack | null;
}): { subject: string; textBody: string; singleLinkUrl: string } {
  const { baseOrigin, domain, rawSku, cohortTrack } = params;
  const wcagCount = Math.max(1, Math.trunc(Number(params.wcagCriticalCount ?? 3)) || 3);
  const encodedDomain = encodeURIComponent(domain);
  const cohortSuffix = cohortTrack === "PURE_DIGITAL_30" ? "&cohort=pure_digital" : "";
  const utmSuffix = `&${buildStandardOutreachUtmParams({
    cohortTrack,
    hookId: "followup_geo_dpp",
    medium: "email",
  })}`;

  const skuLengths = [10, 8, 6, 4];
  for (const skuLen of skuLengths) {
    const sku = compactDripSkuSlug(rawSku, skuLen);
    const baseAuditUrl = `${baseOrigin}/scorecard/eu-audit/${encodedDomain}?domain=${encodedDomain}&sku=${encodeURIComponent(
      sku
    )}&lock_mode=pre_cny${cohortSuffix}`;
    const singleLinkUrl = `${baseAuditUrl}${utmSuffix}`;
    const subjectSku = compactDripSkuSlug(rawSku, 14);
    const subject = `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${domain} (${subjectSku} · EN 301 549 V3.2.1 / ${wcagCount} DOM findings)`;

    const candidatePrefixes = [
      `新增/eu-battery-passport-qr-generator与/bfsg-accessibility-checker实测(BFSG/EN 301 549 V3.2.1·${wcagCount}处缺陷);$79锁CMYK K100 `,
      `新增/eu-battery-passport-qr-generator与/bfsg-accessibility-checker实测(${wcagCount}处BFSG缺陷);2/6前$79锁CMYK K100 `,
      `新/eu-battery-passport-qr-generator与/bfsg-accessibility-checker实测+$79锁CMYK K100 `,
      `/eu-battery-passport-qr-generator+/bfsg-accessibility-checker+$79锁CMYK K100 `,
      `/eu-battery-passport-qr-generator+/bfsg-accessibility-checker+$79锁CMYK `,
      `新增EU电池QR与BFSG/EN 301 549 V3.2.1实测+$79锁CMYK K100 `,
    ];

    for (const prefix of candidatePrefixes) {
      const netCandidate = `${prefix}${baseAuditUrl}`;
      if (netCandidate.length < 220 && Array.from(netCandidate).length < 220) {
        return {
          subject,
          textBody: `${prefix}${singleLinkUrl}`,
          singleLinkUrl,
        };
      }
    }
  }

  throw new Error(
    `DRIP_TEMPLATE_LENGTH_EXCEEDED: Unable to fit FOLLOWUP_GEO_AND_DPP_UPGRADE under 220 net chars for domain "${domain}".`
  );
}

/**
 * Builds an audited, single-link, plain-text lifecycle drip email with signed RFC 8058
 * one-click unsubscribe headers (`List-Unsubscribe` + `List-Unsubscribe-Post`).
 */
export async function buildDripEmailTemplate(
  input: BuildDripEmailTemplateInput
): Promise<BuiltDripEmailTemplate> {
  if (!isGtmDripStepType(input.stepType)) {
    throw new Error(`INVALID_DRIP_STEP_TYPE: Unsupported drip step "${String(input.stepType)}".`);
  }

  const icpCheck = checkGtmNegativeIcp(input.domain);
  if (icpCheck.outOfScope) {
    throw new Error(
      `NEGATIVE_ICP_BLOCKED: ${icpCheck.reason ?? `Enterprise domain "${input.domain}" is out of scope.`}`
    );
  }

  if (typeof input.brandName === "string" && input.brandName.includes("思格")) {
    throw new Error("NEGATIVE_ICP_BLOCKED: Enterprise brand token '思格' (Sigenergy) is excluded.");
  }

  const normalizedDomain = normalizeDomainSlug(input.domain);
  if (!normalizedDomain) {
    throw new Error(`INVALID_DOMAIN: Unable to normalize domain "${input.domain}".`);
  }

  const normalizedRegion = String(input.entityRegion ?? "CN_HK")
    .trim()
    .toUpperCase();

  if (
    normalizedRegion === "DE_EU" &&
    (input.stepType === "INITIAL_CNY_AUDIT" ||
      input.stepType === "WARM_NUDGE_DELAYED" ||
      input.stepType === "FOLLOWUP_GEO_AND_DPP_UPGRADE")
  ) {
    throw new Error(
      `UWG_DE_EU_COLD_EMAIL_BLOCKED: Step "${input.stepType}" cannot be sent to DE_EU leads under German UWG § 7.`
    );
  }

  if (
    (input.stepType === "INITIAL_CNY_AUDIT" ||
      input.stepType === "FOLLOWUP_GEO_AND_DPP_UPGRADE") &&
    normalizedRegion !== "CN_HK"
  ) {
    throw new Error(
      `JURISDICTION_BLOCKED: ${input.stepType} is restricted strictly to CN_HK leads (got "${normalizedRegion}").`
    );
  }

  const recipientEmail = normalizeAndGuardRecipientEmail(input.recipientEmail);
  const rawFrom =
    input.fromEmail ?? input.env?.OUTREACH_FROM_EMAIL ?? DEFAULT_OUTREACH_FROM_EMAIL;
  const sender = assertSafeOutreachFromEmail(rawFrom);
  const baseOrigin = resolveHttpsBaseOrigin(input);

  const secret =
    input.unsubscribeSecret?.trim() || resolveDripUnsubscribeSecret(input.env);
  const unsubscribeUrl = await buildDripUnsubscribeUrl({
    baseOrigin,
    domain: normalizedDomain,
    email: recipientEmail,
    secret,
  });
  const headers = buildRfc8058UnsubscribeHeaders(unsubscribeUrl);

  let subject: string;
  let textBody: string;
  let singleLinkUrl: string;
  let maxCharsExclusive: number | null = null;
  let resolvedHookAngle: CooHookKey | undefined;

  if (input.stepType === "INITIAL_CNY_AUDIT") {
    maxCharsExclusive = 180;

    if (
      typeof input.hookAngle === "string" &&
      (COO_HOOK_KEYS as readonly string[]).includes(input.hookAngle)
    ) {
      resolvedHookAngle = input.hookAngle;
    } else if (input.hookWeights || input.useLiveOpsConfig) {
      const baseWeights =
        input.hookWeights ??
        (await resolveLiveGtmOpsConfigForDrip(input.env, input.nowIso))
          .active_hook_weights;
      const isPinnedLock =
        baseWeights.cny_print === 100 ||
        baseWeights.bfsg_risk === 100 ||
        baseWeights.ecoback_de === 100;
      const effectiveWeights = isPinnedLock
        ? baseWeights
        : enforceSeasonalHookWeightCaps(baseWeights, input.nowIso).weights;
      resolvedHookAngle = selectWeightedHookDeterministic(
        effectiveWeights,
        normalizedDomain
      );
    }

    const resolvedCohortTrack: OutboundCohortTrack =
      input.cohortTrack === "PURE_DIGITAL_30" ? "PURE_DIGITAL_30" : "BATTERY_LMT_70";

    const built = buildInitialCnyAuditCopy({
      baseOrigin,
      domain: normalizedDomain,
      rawSku: input.flagshipSku,
      wcagCriticalCount: input.wcagCriticalCount ?? 3,
      hookAngle: resolvedHookAngle,
      cohortTrack: resolvedCohortTrack,
      aiWidgetVendor: input.aiWidgetVendor,
    });
    subject = built.subject;
    textBody = built.textBody;
    singleLinkUrl = built.singleLinkUrl;
  } else if (input.stepType === "WARM_NUDGE_DELAYED") {
    maxCharsExclusive = 140;
    const built = buildWarmNudgeDelayedCopy({
      baseOrigin,
      domain: normalizedDomain,
      rawSku: input.flagshipSku,
    });
    subject = built.subject;
    textBody = built.textBody;
    singleLinkUrl = built.singleLinkUrl;
  } else if (input.stepType === "FOLLOWUP_GEO_AND_DPP_UPGRADE") {
    maxCharsExclusive = 220;
    const built = buildFollowupGeoAndDppUpgradeCopy({
      baseOrigin,
      domain: normalizedDomain,
      rawSku: input.flagshipSku,
      wcagCriticalCount: input.wcagCriticalCount ?? 3,
      cohortTrack: input.cohortTrack,
    });
    subject = built.subject;
    textBody = built.textBody;
    singleLinkUrl = built.singleLinkUrl;
  } else {
    const built = buildTransitUpgradeCopy({
      stepType: input.stepType,
      baseOrigin,
      domain: normalizedDomain,
      upgradeToken: input.upgradeToken,
    });
    subject = built.subject;
    textBody = built.textBody;
    singleLinkUrl = built.singleLinkUrl;
  }

  const charCount = assertPlainTextSingleHttpsLink(
    textBody,
    singleLinkUrl,
    maxCharsExclusive,
    input.stepType
  );

  return {
    stepType: input.stepType,
    domain: normalizedDomain,
    recipientEmail,
    fromEmail: sender.formattedFrom,
    subject,
    textBody,
    charCount,
    singleLinkUrl,
    unsubscribeUrl,
    headers,
    ...(resolvedHookAngle ? { hookAngle: resolvedHookAngle } : {}),
    ...(input.cohortTrack ? { cohortTrack: input.cohortTrack } : {}),
  };
}
