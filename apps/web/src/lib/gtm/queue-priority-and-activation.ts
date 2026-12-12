import type { D1DatabaseLike } from "@/lib/dpp/runtime";
import { slugifyStorefrontSegment } from "@/lib/integrations/shopify-liquid-compiler";
import { checkMcpNegativeIcpInput } from "@/lib/seo/mcp-html-landing";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

/**
 * Round-10 Plan A/B/C/D Multiplier Engine:
 * 1. Smart Outbound Queue Priority Scorer (`computeLeadQueuePriorityScore` & `rankDueSendQueueByPriority`)
 *    - Ranks due outbound jobs so the 40/day sender quota dispatches highest-intent SMBs
 *      (Plan C importer demand +50..+70, Plan B micro-tool self-check +35, >=3 R9 litigation
 *      findings +25, high-ACV BALCONY_STORAGE / EBIKE +15) ahead of raw cold FIFO leads.
 *    - Strictly preserves German UWG § 7 (`DE_EU` leads NEVER enter cold email dispatch)
 *      and Negative ICP enterprise exclusions.
 * 2. 48h Post-$79 Activation & CNAME-Optional Watchdog (`evaluate48hPaid79ActivationWatchdog` &
 *    `build48hActivationQuickstartEmail`)
 *    - Sends at most ONE (< 220 chars, single workspace link) non-pushy plain-text quickstart
 *      to unactivated >=48h `$79` (`PAID_79` / `LOCK_79`) buyers reminding them that DNS/CNAME
 *      is optional (`/p/<brand>/<sku>` CMYK K100 QR codes + 60s Shopify/WooCommerce block),
 *      flipping `onboarding_48h_nudged = 1` idempotently.
 */

export const MAX_ACTIVATION_QUICKSTART_CHARS = 220;
export const PAID_79_ACTIVATION_WATCHDOG_MS = 48 * 60 * 60 * 1000;

export type LeadTouchChannel =
  | "PLAN_A_OUTBOUND"
  | "PLAN_B_MICROTOOL"
  | "PLAN_C_IMPORTER"
  | "PLAN_D_ECOSYSTEM";

export interface LeadChannelAttributionRow {
  domain: string;
  first_touch_channel: LeadTouchChannel;
  last_touch_channel: LeadTouchChannel;
  priority_score: number;
  importer_check_count: number;
  tool_self_check_count: number;
  edge_lite_snapshot_json: string | null;
  paid_79_activated_at: string | null;
  onboarding_48h_nudged: number;
  upgrade_nonce: string | null;
  updated_at: string;
}

export interface LitigationRiskSignalsInput {
  bfsg_sec14_annex3_missing_fields_json?: string | null;
  bfsg_sec14_annex3_missing_fields?: readonly string[] | null;
  untagged_pdf_urls_json?: string | null;
  untagged_pdf_urls?: readonly string[] | null;
  reflow_320px_overflow?: number | boolean | null;
  cookie_modal_focus_trap?: number | boolean | null;
  vde_4105_plug_play_risk_claims_json?: string | null;
  vde_4105_plug_play_risk_claims?: ReadonlyArray<unknown> | null;
  litigation_risk_count?: number | null;
}

export interface LeadQueuePriorityInput {
  domain?: string | null;
  recipient_email?: string | null;
  entity_region?: string | null;
  sub_vertical?: string | null;
  outreach_channel?: string | null;
  importer_check_count?: number | null;
  tool_self_check_count?: number | null;
  stored_priority_score?: number | null;
  litigation_risk_count?: number | null;
  attribution?: Partial<LeadChannelAttributionRow> | null;
  litigation_audit?: LitigationRiskSignalsInput | null;
  lead?: {
    domain?: string | null;
    entity_region?: string | null;
    sub_vertical?: string | null;
    outreach_channel?: string | null;
    outreach_status?: string | null;
  } | null;
}

export interface LeadQueuePriorityBreakdown {
  importer_demand_bonus: number;
  microtool_self_check_bonus: number;
  litigation_risk_bonus: number;
  high_acv_sub_vertical_bonus: number;
}

export interface LeadQueuePriorityScoreResult {
  priority_score: number;
  priorityScore: number;
  breakdown: LeadQueuePriorityBreakdown;
  importer_check_count: number;
  tool_self_check_count: number;
  litigation_risk_count: number;
  sub_vertical: string | null;
  entity_region: string | null;
  blocked_negative_icp: boolean;
  blocked_uwg_cold_email: boolean;
}

function parseJsonArrayCount(rawJson: string | null | undefined): number {
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) return 0;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

export function countLitigationRiskFindings(
  signals?: LitigationRiskSignalsInput | null,
  explicitOverride?: number | null
): number {
  if (
    typeof explicitOverride === "number" &&
    Number.isFinite(explicitOverride) &&
    explicitOverride >= 0
  ) {
    return Math.floor(explicitOverride);
  }
  if (!signals) return 0;
  if (
    typeof signals.litigation_risk_count === "number" &&
    Number.isFinite(signals.litigation_risk_count) &&
    signals.litigation_risk_count >= 0
  ) {
    return Math.floor(signals.litigation_risk_count);
  }

  const bfsgCount = Array.isArray(signals.bfsg_sec14_annex3_missing_fields)
    ? signals.bfsg_sec14_annex3_missing_fields.length
    : parseJsonArrayCount(signals.bfsg_sec14_annex3_missing_fields_json);

  const pdfCount = Array.isArray(signals.untagged_pdf_urls)
    ? signals.untagged_pdf_urls.length
    : parseJsonArrayCount(signals.untagged_pdf_urls_json);

  const reflowCount =
    signals.reflow_320px_overflow === true ||
    Number(signals.reflow_320px_overflow ?? 0) > 0
      ? 1
      : 0;

  const cookieTrapCount =
    signals.cookie_modal_focus_trap === true ||
    Number(signals.cookie_modal_focus_trap ?? 0) > 0
      ? 1
      : 0;

  const vdeCount = Array.isArray(signals.vde_4105_plug_play_risk_claims)
    ? signals.vde_4105_plug_play_risk_claims.length
    : parseJsonArrayCount(signals.vde_4105_plug_play_risk_claims_json);

  return bfsgCount + pdfCount + reflowCount + cookieTrapCount + vdeCount;
}

/**
 * Computes deterministic outbound queue `priority_score` from Plan C importer checks,
 * Plan B micro-tool self-checks, Round-9 litigation findings, and sub-vertical ACV.
 */
export function computeLeadQueuePriorityScore(
  input: LeadQueuePriorityInput
): LeadQueuePriorityScoreResult {
  const candidateDomain =
    input.domain ?? input.lead?.domain ?? input.attribution?.domain ?? "";
  const icpCheck = checkMcpNegativeIcpInput(
    candidateDomain,
    input.recipient_email ?? ""
  );

  const entityRegion =
    (input.entity_region ?? input.lead?.entity_region ?? null)?.trim().toUpperCase() ||
    null;
  const outreachChannel =
    (input.outreach_channel ?? input.lead?.outreach_channel ?? null)
      ?.trim()
      .toUpperCase() || null;
  const subVertical =
    (input.sub_vertical ?? input.lead?.sub_vertical ?? null)?.trim().toUpperCase() ||
    null;

  const blockedUwgColdEmail =
    entityRegion === "DE_EU" ||
    outreachChannel === "LINKEDIN_ONLY" ||
    outreachChannel === "BLOCKED";

  const importerCheckCount = Math.max(
    0,
    Math.floor(
      Number(
        input.importer_check_count ??
          input.attribution?.importer_check_count ??
          0
      ) || 0
    )
  );

  const toolSelfCheckCount = Math.max(
    0,
    Math.floor(
      Number(
        input.tool_self_check_count ??
          input.attribution?.tool_self_check_count ??
          0
      ) || 0
    )
  );

  const litigationRiskCount = countLitigationRiskFindings(
    input.litigation_audit,
    input.litigation_risk_count
  );

  if (icpCheck.excluded) {
    return {
      priority_score: 0,
      priorityScore: 0,
      breakdown: {
        importer_demand_bonus: 0,
        microtool_self_check_bonus: 0,
        litigation_risk_bonus: 0,
        high_acv_sub_vertical_bonus: 0,
      },
      importer_check_count: importerCheckCount,
      tool_self_check_count: toolSelfCheckCount,
      litigation_risk_count: litigationRiskCount,
      sub_vertical: subVertical,
      entity_region: entityRegion,
      blocked_negative_icp: true,
      blocked_uwg_cold_email: blockedUwgColdEmail,
    };
  }

  const importerDemandBonus =
    importerCheckCount > 0
      ? 50 + Math.min(20, Math.max(0, importerCheckCount - 1) * 10)
      : 0;

  const microtoolSelfCheckBonus = toolSelfCheckCount > 0 ? 35 : 0;
  const litigationRiskBonus = litigationRiskCount >= 3 ? 25 : 0;
  const highAcvSubVerticalBonus =
    subVertical === "BALCONY_STORAGE" || subVertical === "EBIKE" ? 15 : 0;

  const signalSum =
    importerDemandBonus +
    microtoolSelfCheckBonus +
    litigationRiskBonus +
    highAcvSubVerticalBonus;

  const storedScore = Math.max(
    0,
    Math.floor(
      Number(
        input.stored_priority_score ?? input.attribution?.priority_score ?? 0
      ) || 0
    )
  );

  const totalScore = Math.max(signalSum, storedScore);

  return {
    priority_score: totalScore,
    priorityScore: totalScore,
    breakdown: {
      importer_demand_bonus: importerDemandBonus,
      microtool_self_check_bonus: microtoolSelfCheckBonus,
      litigation_risk_bonus: litigationRiskBonus,
      high_acv_sub_vertical_bonus: highAcvSubVerticalBonus,
    },
    importer_check_count: importerCheckCount,
    tool_self_check_count: toolSelfCheckCount,
    litigation_risk_count: litigationRiskCount,
    sub_vertical: subVertical,
    entity_region: entityRegion,
    blocked_negative_icp: false,
    blocked_uwg_cold_email: blockedUwgColdEmail,
  };
}

export interface DueSendQueueJobLike {
  queue_id: string;
  domain: string;
  recipient_email?: string;
  step_type?: string;
  scheduled_for: string;
  created_at?: string;
  entity_region?: string | null;
  sub_vertical?: string | null;
  outreach_channel?: string | null;
  litigation_risk_count?: number | null;
  litigation_audit?: LitigationRiskSignalsInput | null;
}

export type AttributionLookupContext =
  | Partial<LeadChannelAttributionRow>
  | LeadQueuePriorityInput;

export type RankedDueSendQueueJob<T extends DueSendQueueJobLike> = T & {
  priority_score: number;
  priority_breakdown: LeadQueuePriorityBreakdown;
};

const POST_PURCHASE_PAID_STEPS = new Set([
  "TRANSIT_UPGRADE_D3",
  "TRANSIT_UPGRADE_D14",
  "TRANSIT_UPGRADE_D25",
]);

function lookupDomainContext(
  domain: string,
  attributionByDomain?:
    | ReadonlyMap<string, AttributionLookupContext>
    | Record<string, AttributionLookupContext>
    | null
): AttributionLookupContext | undefined {
  if (!attributionByDomain) return undefined;
  const norm = normalizeDomainSlug(domain) ?? domain.trim().toLowerCase();
  if (attributionByDomain instanceof Map) {
    return (
      attributionByDomain.get(norm) ??
      attributionByDomain.get(domain) ??
      undefined
    );
  }
  const rec = attributionByDomain as Record<
    string,
    AttributionLookupContext | undefined
  >;
  return rec[norm] ?? rec[domain];
}

function isLeadPriorityInputShape(
  ctx: AttributionLookupContext
): ctx is LeadQueuePriorityInput {
  return (
    "attribution" in ctx ||
    "litigation_audit" in ctx ||
    "lead" in ctx ||
    "entity_region" in ctx ||
    "sub_vertical" in ctx ||
    "litigation_risk_count" in ctx
  );
}

/**
 * Orders due outbound queue jobs by deterministic `priority_score` descending (FIFO tie-break),
 * while unconditionally dropping Negative ICP enterprises and German UWG § 7 `DE_EU` cold outreach jobs.
 */
export function rankDueSendQueueByPriority<T extends DueSendQueueJobLike>(
  jobs: ReadonlyArray<T>,
  attributionByDomain?:
    | ReadonlyMap<string, AttributionLookupContext>
    | Record<string, AttributionLookupContext>
    | null,
  options?: {
    dailyQuotaLimit?: number;
  }
): Array<RankedDueSendQueueJob<T>> {
  const eligibleRanked: Array<{
    job: RankedDueSendQueueJob<T>;
    scheduledMs: number;
    createdMs: number;
    originalIndex: number;
  }> = [];

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    if (!job) continue;

    const icpCheck = checkMcpNegativeIcpInput(
      job.domain,
      job.recipient_email ?? ""
    );
    if (icpCheck.excluded) {
      continue;
    }

    const ctx = lookupDomainContext(job.domain, attributionByDomain);
    const mergedInput: LeadQueuePriorityInput =
      ctx && isLeadPriorityInputShape(ctx)
        ? {
            ...ctx,
            domain: job.domain,
            recipient_email: job.recipient_email ?? ctx.recipient_email,
            entity_region:
              job.entity_region ?? ctx.entity_region ?? ctx.lead?.entity_region,
            sub_vertical:
              job.sub_vertical ?? ctx.sub_vertical ?? ctx.lead?.sub_vertical,
            outreach_channel:
              job.outreach_channel ??
              ctx.outreach_channel ??
              ctx.lead?.outreach_channel,
            litigation_risk_count:
              job.litigation_risk_count ?? ctx.litigation_risk_count,
            litigation_audit: job.litigation_audit ?? ctx.litigation_audit,
          }
        : {
            domain: job.domain,
            recipient_email: job.recipient_email,
            entity_region: job.entity_region,
            sub_vertical: job.sub_vertical,
            outreach_channel: job.outreach_channel,
            litigation_risk_count: job.litigation_risk_count,
            litigation_audit: job.litigation_audit,
            attribution: (ctx as Partial<LeadChannelAttributionRow> | undefined) ?? null,
          };

    const scored = computeLeadQueuePriorityScore(mergedInput);
    if (scored.blocked_negative_icp) {
      continue;
    }

    const stepUpper = (job.step_type ?? "INITIAL_CNY_AUDIT")
      .trim()
      .toUpperCase();
    const isColdOutreachStep = !POST_PURCHASE_PAID_STEPS.has(stepUpper);

    // Strict German UWG § 7 cold-email block: DE_EU leads NEVER enter cold email dispatch
    if (scored.blocked_uwg_cold_email && isColdOutreachStep) {
      continue;
    }
    if (scored.entity_region === "DE_EU") {
      continue;
    }

    const scheduledMs = Number.isFinite(Date.parse(job.scheduled_for))
      ? Date.parse(job.scheduled_for)
      : 0;
    const createdMs =
      job.created_at && Number.isFinite(Date.parse(job.created_at))
        ? Date.parse(job.created_at)
        : scheduledMs;

    eligibleRanked.push({
      job: {
        ...job,
        priority_score: scored.priority_score,
        priority_breakdown: scored.breakdown,
      },
      scheduledMs,
      createdMs,
      originalIndex: i,
    });
  }

  eligibleRanked.sort((a, b) => {
    if (b.job.priority_score !== a.job.priority_score) {
      return b.job.priority_score - a.job.priority_score;
    }
    if (a.scheduledMs !== b.scheduledMs) {
      return a.scheduledMs - b.scheduledMs;
    }
    if (a.createdMs !== b.createdMs) {
      return a.createdMs - b.createdMs;
    }
    if (a.job.queue_id !== b.job.queue_id) {
      return a.job.queue_id.localeCompare(b.job.queue_id);
    }
    return a.originalIndex - b.originalIndex;
  });

  const ordered = eligibleRanked.map((entry) => entry.job);
  if (
    typeof options?.dailyQuotaLimit === "number" &&
    Number.isFinite(options.dailyQuotaLimit) &&
    options.dailyQuotaLimit > 0
  ) {
    return ordered.slice(0, Math.floor(options.dailyQuotaLimit));
  }
  return ordered;
}

export interface Build48hActivationQuickstartParams {
  domain: string;
  brandName?: string | null;
  brandSlug?: string | null;
  skuSlug?: string | null;
  flagshipSku?: string | null;
  workspaceOrigin?: string | null;
}

export interface ActivationQuickstartEmailPayload {
  domain: string;
  subject: string;
  textBody: string;
  charCount: number;
  workspaceUrl: string;
  shortlinkPreviewPath: string;
}

/**
 * Builds a single non-pushy, plain-text activation & CNAME-optional quickstart email
 * strictly `< 220` chars with a single workspace link.
 */
export function build48hActivationQuickstartEmail(
  params: Build48hActivationQuickstartParams
): ActivationQuickstartEmailPayload {
  const normalizedDomain =
    normalizeDomainSlug(params.domain) ?? params.domain.trim().toLowerCase();
  const origin = (
    params.workspaceOrigin?.trim() || DEFAULT_SITE_ORIGIN
  ).replace(/\/+$/, "");
  const workspaceUrl = `${origin}/workspace`;

  const brandSeg = slugifyStorefrontSegment(
    params.brandSlug ?? params.brandName ?? normalizedDomain.split(".")[0],
    "brand"
  ).slice(0, 12);
  const skuSeg = slugifyStorefrontSegment(
    params.skuSlug ?? params.flagshipSku ?? "sku",
    "sku"
  ).slice(0, 12);
  const shortlinkPreviewPath = `/p/${brandSeg}/${skuSeg}`;

  const subject = `Quickstart: your ${normalizedDomain} EU Battery QR & 60s store block`;
  let textBody = `No IT DNS/CNAME needed: print permanent ${shortlinkPreviewPath} CMYK K100 QR codes now & drop in the 60s Shopify/WooCommerce block: ${workspaceUrl}`;

  if (textBody.length >= MAX_ACTIVATION_QUICKSTART_CHARS) {
    textBody = `Zero DNS needed: print permanent /p/brand/sku CMYK K100 QR codes now & add the 60s Shopify/Woo block: ${workspaceUrl}`;
  }

  return {
    domain: normalizedDomain,
    subject,
    textBody,
    charCount: textBody.length,
    workspaceUrl,
    shortlinkPreviewPath,
  };
}

export interface Paid79WatchdogCandidate {
  domain: string;
  recipientEmail: string | null;
  brandName: string | null;
  flagshipSku: string | null;
  paidAtIso: string;
}

export interface ActivatedWatchdogNudgeRecord {
  domain: string;
  recipient_email: string | null;
  paid_at: string;
  subject: string;
  text_body: string;
  char_count: number;
  workspace_url: string;
  dispatched: boolean;
}

export interface Evaluate48hPaid79WatchdogOptions {
  nowIso?: string;
  workspaceOrigin?: string;
  sendEmailFn?: (message: {
    to: string;
    subject: string;
    text: string;
    domain: string;
  }) => Promise<{ ok: boolean; messageId?: string }>;
}

export interface Evaluate48hPaid79WatchdogResult {
  evaluated_at: string;
  cutoff_48h_iso: string;
  inspected_count: number;
  nudged_count: number;
  skipped_already_activated: number;
  skipped_already_nudged: number;
  skipped_under_48h: number;
  skipped_upgraded_annual: number;
  skipped_suppressed_or_blocked: number;
  nudges: ActivatedWatchdogNudgeRecord[];
}

interface WatchdogLeadJoinRow {
  domain: string;
  brand_name: string | null;
  contact_email: string | null;
  flagship_sku: string | null;
  outreach_status: string;
  updated_at: string;
}

interface WatchdogTenantRow {
  tenant_id: string;
  tier: string;
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
  created_at: string;
}

function extractDomainFromTenantRow(row: WatchdogTenantRow): string | null {
  if (row.custom_hostname && row.custom_hostname.trim()) {
    const stripped = row.custom_hostname
      .trim()
      .toLowerCase()
      .replace(/^(?:dpp|pass|passport|qr)\./, "");
    const norm = normalizeDomainSlug(stripped);
    if (norm) return norm;
  }
  try {
    const parsed = new URL(row.eu_operator_impressum_url);
    return normalizeDomainSlug(parsed.hostname);
  } catch {
    return null;
  }
}

/**
 * Inspects `PAID_79` / `LOCK_79` buyers whose payment occurred `>= 48h` ago where
 * `paid_79_activated_at IS NULL` and `onboarding_48h_nudged = 0` (and not upgraded to
 * `PAID_ANNUAL` / `SINGLE_499` / `PRO_1499`), flipping `onboarding_48h_nudged = 1`
 * idempotently so each domain is nudged AT MOST ONCE.
 */
export async function evaluate48hPaid79ActivationWatchdog(
  db: D1DatabaseLike,
  options: Evaluate48hPaid79WatchdogOptions = {}
): Promise<Evaluate48hPaid79WatchdogResult> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const cutoffMs = nowMs - PAID_79_ACTIVATION_WATCHDOG_MS;
  const cutoffIso = new Date(cutoffMs).toISOString();

  const leadRowsRes = await db
    .prepare(
      "SELECT domain, brand_name, contact_email, flagship_sku, outreach_status, updated_at FROM gtm_leads WHERE outreach_status IN ('PAID_79', 'PAID_ANNUAL')"
    )
    .all<WatchdogLeadJoinRow>();
  const leadRows = leadRowsRes.results ?? [];

  const tenantRowsRes = await db
    .prepare(
      "SELECT tenant_id, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, created_at FROM dpp_tenants"
    )
    .all<WatchdogTenantRow>();
  const tenantRows = tenantRowsRes.results ?? [];

  const annualDomains = new Set<string>();
  const candidatesByDomain = new Map<string, Paid79WatchdogCandidate>();

  for (const lead of leadRows) {
    const norm = normalizeDomainSlug(lead.domain);
    if (!norm) continue;
    if (lead.outreach_status === "PAID_ANNUAL") {
      annualDomains.add(norm);
      continue;
    }
    if (lead.outreach_status === "PAID_79") {
      candidatesByDomain.set(norm, {
        domain: norm,
        recipientEmail: lead.contact_email ?? null,
        brandName: lead.brand_name ?? null,
        flagshipSku: lead.flagship_sku ?? null,
        paidAtIso: lead.updated_at,
      });
    }
  }

  for (const tenant of tenantRows) {
    const norm = extractDomainFromTenantRow(tenant);
    if (!norm) continue;
    if (tenant.tier === "SINGLE_499" || tenant.tier === "PRO_1499") {
      annualDomains.add(norm);
      continue;
    }
    if (tenant.tier === "LOCK_79" && !candidatesByDomain.has(norm)) {
      const matchingLead = await db
        .prepare(
          "SELECT domain, brand_name, contact_email, flagship_sku, outreach_status, updated_at FROM gtm_leads WHERE domain = ? LIMIT 1"
        )
        .bind(norm)
        .first<WatchdogLeadJoinRow>();
      if (matchingLead?.outreach_status === "PAID_ANNUAL") {
        annualDomains.add(norm);
        continue;
      }
      candidatesByDomain.set(norm, {
        domain: norm,
        recipientEmail: matchingLead?.contact_email ?? null,
        brandName: matchingLead?.brand_name ?? tenant.eu_operator_name,
        flagshipSku: matchingLead?.flagship_sku ?? null,
        paidAtIso: tenant.created_at,
      });
    }
  }

  for (const annualDomain of annualDomains) {
    candidatesByDomain.delete(annualDomain);
  }

  let skippedAlreadyActivated = 0;
  let skippedAlreadyNudged = 0;
  let skippedUnder48h = 0;
  const skippedUpgradedAnnual = annualDomains.size;
  let skippedSuppressedOrBlocked = 0;
  const nudges: ActivatedWatchdogNudgeRecord[] = [];

  for (const candidate of candidatesByDomain.values()) {

    const icpCheck = checkMcpNegativeIcpInput(
      candidate.domain,
      candidate.brandName ?? "",
      candidate.recipientEmail ?? ""
    );
    if (icpCheck.excluded) {
      skippedSuppressedOrBlocked += 1;
      continue;
    }

    const paidMs = Date.parse(candidate.paidAtIso);
    if (!Number.isFinite(paidMs) || paidMs > cutoffMs) {
      skippedUnder48h += 1;
      continue;
    }

    // Check suppression table for domain or recipient email
    const supLookupKeys = [candidate.domain];
    if (candidate.recipientEmail?.trim()) {
      supLookupKeys.push(candidate.recipientEmail.trim().toLowerCase());
    }
    const placeholders = supLookupKeys.map(() => "?").join(", ");
    const suppressedRow = await db
      .prepare(
        `SELECT email_or_domain FROM gtm_suppressions WHERE email_or_domain IN (${placeholders}) LIMIT 1`
      )
      .bind(...supLookupKeys)
      .first<{ email_or_domain: string }>();
    if (suppressedRow) {
      skippedSuppressedOrBlocked += 1;
      continue;
    }

    const attrRow = await db
      .prepare(
        "SELECT domain, paid_79_activated_at, onboarding_48h_nudged FROM lead_channel_attribution WHERE domain = ? LIMIT 1"
      )
      .bind(candidate.domain)
      .first<{
        domain: string;
        paid_79_activated_at: string | null;
        onboarding_48h_nudged: number;
      }>();

    if (attrRow?.paid_79_activated_at) {
      skippedAlreadyActivated += 1;
      continue;
    }

    // Double-check storefront_plugin_installs in case kit was downloaded before attribution row existed
    const installRow = await db
      .prepare(
        "SELECT downloaded_at, live_verified_at FROM storefront_plugin_installs WHERE domain = ? LIMIT 1"
      )
      .bind(candidate.domain)
      .first<{ downloaded_at: string; live_verified_at: string | null }>();
    if (installRow) {
      const activatedTs = installRow.live_verified_at ?? installRow.downloaded_at;
      await db
        .prepare(
          `INSERT INTO lead_channel_attribution (
            domain, first_touch_channel, last_touch_channel, priority_score,
            importer_check_count, tool_self_check_count, paid_79_activated_at,
            onboarding_48h_nudged, updated_at
          ) VALUES (?, 'PLAN_D_ECOSYSTEM', 'PLAN_D_ECOSYSTEM', 0, 0, 0, ?, 0, ?)
          ON CONFLICT(domain) DO UPDATE SET
            paid_79_activated_at = COALESCE(lead_channel_attribution.paid_79_activated_at, excluded.paid_79_activated_at),
            updated_at = excluded.updated_at`
        )
        .bind(candidate.domain, activatedTs, nowIso)
        .run();
      skippedAlreadyActivated += 1;
      continue;
    }

    if (Number(attrRow?.onboarding_48h_nudged ?? 0) >= 1) {
      skippedAlreadyNudged += 1;
      continue;
    }

    // Ensure row exists first so conditional atomic compare-and-set transition 0 -> 1 succeeds once
    if (!attrRow) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO lead_channel_attribution (
            domain, first_touch_channel, last_touch_channel, priority_score,
            importer_check_count, tool_self_check_count, paid_79_activated_at,
            onboarding_48h_nudged, updated_at
          ) VALUES (?, 'PLAN_A_OUTBOUND', 'PLAN_A_OUTBOUND', 0, 0, 0, NULL, 0, ?)`
        )
        .bind(candidate.domain, nowIso)
        .run();
    }

    const claimRes = await db
      .prepare(
        `UPDATE lead_channel_attribution
         SET onboarding_48h_nudged = 1, updated_at = ?
         WHERE domain = ?
           AND onboarding_48h_nudged = 0
           AND paid_79_activated_at IS NULL`
      )
      .bind(nowIso, candidate.domain)
      .run();

    if (Number(claimRes.meta?.changes ?? 0) === 0) {
      skippedAlreadyNudged += 1;
      continue;
    }

    const emailPayload = build48hActivationQuickstartEmail({
      domain: candidate.domain,
      brandName: candidate.brandName,
      flagshipSku: candidate.flagshipSku,
      workspaceOrigin: options.workspaceOrigin,
    });

    let dispatched = false;
    if (options.sendEmailFn && candidate.recipientEmail?.trim()) {
      const sendRes = await options.sendEmailFn({
        to: candidate.recipientEmail.trim(),
        subject: emailPayload.subject,
        text: emailPayload.textBody,
        domain: candidate.domain,
      });
      dispatched = sendRes.ok;
    }

    nudges.push({
      domain: candidate.domain,
      recipient_email: candidate.recipientEmail,
      paid_at: candidate.paidAtIso,
      subject: emailPayload.subject,
      text_body: emailPayload.textBody,
      char_count: emailPayload.charCount,
      workspace_url: emailPayload.workspaceUrl,
      dispatched,
    });
  }

  return {
    evaluated_at: nowIso,
    cutoff_48h_iso: cutoffIso,
    inspected_count: candidatesByDomain.size + annualDomains.size,
    nudged_count: nudges.length,
    skipped_already_activated: skippedAlreadyActivated,
    skipped_already_nudged: skippedAlreadyNudged,
    skipped_under_48h: skippedUnder48h,
    skipped_upgraded_annual: skippedUpgradedAnnual,
    skipped_suppressed_or_blocked: skippedSuppressedOrBlocked,
    nudges,
  };
}
