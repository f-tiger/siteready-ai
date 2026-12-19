import { z } from "zod";
import {
  type DppCloudflareEnv,
  resolveDppEnv,
  timingSafeStringEqual,
} from "@/lib/dpp/runtime";
import {
  MIN_FOLLOWUP_AGE_HOURS,
  computeDailyWarmupQuota,
  enqueueStepIfEligible,
  evaluateAndTripCircuitBreaker,
  getOrInitAutonomyState,
  isGtmDripStepType,
  isGtmQueueStatus,
  recordOutboundSendInAutonomyState,
} from "@/lib/gtm/autonomy-controller";
import { buildDripEmailTemplate } from "@/lib/gtm/drip-templates";
import {
  GTM_OUTREACH_STATUSES,
  type GtmOutreachStatus,
  checkGtmNegativeIcp,
  computeMonotonicOutreachStatus,
} from "@/lib/gtm/human-intent-guard";
import {
  COO_ACTION_STATUSES,
  COO_CADENCES,
  COO_HOOK_KEYS,
  COO_SUB_VERTICALS,
  type CooActionStatus,
  type CooCadence,
  type CooHookKey,
  GTM_OPS_CONFIG_KV_KEY,
  commitBoundedOpsMutation,
  getGtmOpsConfigSnapshot,
  undoCooConfigMutation,
  validateAutonomousMutationProposal,
} from "@/lib/gtm/ops-mutation-bounds";
import { summarize7dSeoGeoAttribution } from "@/lib/seo/ai-referrer-tracker";
import { seedProgrammaticSeoPagesInDb } from "@/lib/seo/seed-clusters";
import { normalizeDomainSlug } from "@/lib/site-config";
import { queryEdgeFunnelSummary } from "../telemetry/funnel/handler";

export const dynamic = "force-dynamic";

const ENTITY_REGIONS = ["CN_HK", "DE_EU", "OTHER"] as const;
const SUB_VERTICALS = ["EBIKE", "BALCONY_STORAGE", "PORTABLE_POWER"] as const;
const OUTREACH_CHANNELS = ["EMAIL_AND_LINKEDIN", "LINKEDIN_ONLY", "BLOCKED"] as const;

export type GtmEntityRegion = (typeof ENTITY_REGIONS)[number];
export type GtmSubVertical = (typeof SUB_VERTICALS)[number];
export type GtmOutreachChannel = (typeof OUTREACH_CHANNELS)[number];

export interface GtmLeadDbRow {
  domain: string;
  brand_name: string;
  legal_entity: string | null;
  entity_region: GtmEntityRegion;
  sub_vertical: GtmSubVertical;
  contact_email: string | null;
  email_role: string | null;
  linkedin_url: string | null;
  flagship_sku: string | null;
  wcag_critical_count: number;
  mx_valid: number;
  audit_snapshot_json: string | null;
  audit_live_verified: number;
  outreach_channel: GtmOutreachChannel;
  outreach_status: GtmOutreachStatus;
  created_at: string;
  updated_at: string;
}

const BinaryFlagSchema = z
  .union([z.boolean(), z.literal(0), z.literal(1)])
  .transform((v) => (v === true || v === 1 ? 1 : 0));

const AuditSnapshotInputSchema = z
  .union([z.string(), z.record(z.string(), z.unknown()), z.null()])
  .transform((val, ctx): string | null => {
    if (val === null) return null;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (!trimmed) return null;
      try {
        JSON.parse(trimmed);
        return trimmed;
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "audit_snapshot_json string must be valid JSON.",
        });
        return z.NEVER;
      }
    }
    return JSON.stringify(val);
  });

const GtmLeadUpsertItemSchema = z.object({
  domain: z.string().trim().min(1).max(253),
  brand_name: z.string().trim().min(1).max(200).optional(),
  legal_entity: z.string().trim().max(240).nullable().optional(),
  entity_region: z.enum(ENTITY_REGIONS).optional(),
  sub_vertical: z.enum(SUB_VERTICALS).optional(),
  contact_email: z.string().trim().max(254).nullable().optional(),
  email_role: z.string().trim().max(120).nullable().optional(),
  linkedin_url: z.string().trim().max(500).nullable().optional(),
  flagship_sku: z.string().trim().max(240).nullable().optional(),
  wcag_critical_count: z.number().int().min(0).max(10_000).optional(),
  mx_valid: BinaryFlagSchema.optional(),
  audit_snapshot_json: AuditSnapshotInputSchema.optional(),
  audit_live_verified: BinaryFlagSchema.optional(),
  outreach_channel: z.enum(OUTREACH_CHANNELS).optional(),
  outreach_status: z.enum(GTM_OUTREACH_STATUSES).optional(),
  force_status: z.boolean().optional(),
});

type GtmLeadUpsertItem = z.infer<typeof GtmLeadUpsertItemSchema>;

function jsonNoCookie(body: unknown, status: number): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return new Response(JSON.stringify(body), { status, headers });
}

function deriveDefaultBrandName(domain: string): string {
  const prefix = domain.split(".")[0] ?? domain;
  return prefix
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Verifies `Authorization: Bearer <GTM_ADMIN_TOKEN>` in constant time (`timingSafeStringEqual`).
 * Returns `null` when authorized, or an HTTP `401` / `503` Response when denied.
 */
async function verifyGtmAdminBearer(
  req: Request,
  env: DppCloudflareEnv
): Promise<Response | null> {
  const expectedToken =
    typeof env.GTM_ADMIN_TOKEN === "string" ? env.GTM_ADMIN_TOKEN.trim() : "";

  if (!expectedToken) {
    return jsonNoCookie(
      {
        error: "GTM_ADMIN_TOKEN is not configured on the server.",
        code: "GTM_ADMIN_TOKEN_UNCONFIGURED",
      },
      503
    );
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const isBearer = authHeader.slice(0, 7).toLowerCase() === "bearer ";
  const candidateToken = isBearer ? authHeader.slice(7).trim() : "";

  const tokenMatches = timingSafeStringEqual(candidateToken, expectedToken);
  if (!isBearer || !candidateToken || !tokenMatches) {
    return jsonNoCookie(
      {
        error: "Unauthorized. Valid Bearer GTM_ADMIN_TOKEN required.",
        code: "UNAUTHORIZED",
      },
      401
    );
  }

  return null;
}

export interface GtmCohortFunnelRow {
  sub_vertical: string;
  entity_region: string;
  total_leads: number;
  sent_leads: number;
  human_dwell_20s: number;
  preview_dpp_click: number;
  sample_cmyk_download: number;
  escape_hatch_expand: number;
  checkout_79_click: number;
  paid_79: number;
  paid_annual: number;
}

interface SqlLeadCohortAgg {
  sub_vertical: string;
  entity_region: string;
  total_leads: number;
  sent_leads: number;
  paid_79: number;
  paid_annual: number;
}

interface SqlIntentCohortAgg {
  sub_vertical: string;
  entity_region: string;
  human_dwell_20s: number;
  preview_dpp_click: number;
  sample_cmyk_download: number;
  escape_hatch_expand: number;
  checkout_79_click: number;
}

function mergeCohortAggregations(
  leadRows: SqlLeadCohortAgg[],
  intentRows: SqlIntentCohortAgg[]
): GtmCohortFunnelRow[] {
  const map = new Map<string, GtmCohortFunnelRow>();

  const ensureEntry = (subVertical: string, entityRegion: string): GtmCohortFunnelRow => {
    const key = `${subVertical}::${entityRegion}`;
    let row = map.get(key);
    if (!row) {
      row = {
        sub_vertical: subVertical,
        entity_region: entityRegion,
        total_leads: 0,
        sent_leads: 0,
        human_dwell_20s: 0,
        preview_dpp_click: 0,
        sample_cmyk_download: 0,
        escape_hatch_expand: 0,
        checkout_79_click: 0,
        paid_79: 0,
        paid_annual: 0,
      };
      map.set(key, row);
    }
    return row;
  };

  for (const l of leadRows) {
    const entry = ensureEntry(l.sub_vertical, l.entity_region);
    entry.total_leads = Number(l.total_leads ?? 0);
    entry.sent_leads = Number(l.sent_leads ?? 0);
    entry.paid_79 = Number(l.paid_79 ?? 0);
    entry.paid_annual = Number(l.paid_annual ?? 0);
  }

  for (const i of intentRows) {
    const entry = ensureEntry(i.sub_vertical, i.entity_region);
    entry.human_dwell_20s = Number(i.human_dwell_20s ?? 0);
    entry.preview_dpp_click = Number(i.preview_dpp_click ?? 0);
    entry.sample_cmyk_download = Number(i.sample_cmyk_download ?? 0);
    entry.escape_hatch_expand = Number(i.escape_hatch_expand ?? 0);
    entry.checkout_79_click = Number(i.checkout_79_click ?? 0);
  }

  return Array.from(map.values()).sort((a, b) =>
    a.sub_vertical === b.sub_vertical
      ? a.entity_region.localeCompare(b.entity_region)
      : a.sub_vertical.localeCompare(b.sub_vertical)
  );
}

export async function handleGtmTelemetryPost(
  req: Request,
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<Response> {
  const env = await resolveDppEnv(overrideEnv);
  const authDenied = await verifyGtmAdminBearer(req, env);
  if (authDenied) return authDenied;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonNoCookie(
      { error: "Malformed JSON request body.", code: "MALFORMED_JSON" },
      400
    );
  }

  let rawItems: unknown[];
  let globalForceStatus = false;

  if (
    rawBody &&
    typeof rawBody === "object" &&
    !Array.isArray(rawBody) &&
    typeof (rawBody as Record<string, unknown>).action === "string"
  ) {
    return handleGtmTelemetryActionPost(rawBody as Record<string, unknown>, env);
  }

  if (Array.isArray(rawBody)) {
    rawItems = rawBody;
  } else if (rawBody && typeof rawBody === "object") {
    const obj = rawBody as Record<string, unknown>;
    globalForceStatus = obj.force_status === true;
    if (Array.isArray(obj.leads)) {
      rawItems = obj.leads;
    } else {
      rawItems = [obj];
    }
  } else {
    return jsonNoCookie(
      {
        error: "Expected a lead object, an array of leads, or { leads: [...] }.",
        code: "INVALID_PAYLOAD",
      },
      400
    );
  }

  if (rawItems.length === 0 || rawItems.length > 500) {
    return jsonNoCookie(
      {
        error: "Batch size must be between 1 and 500 leads per request.",
        code: "INVALID_BATCH_SIZE",
      },
      400
    );
  }

  // First pass: check Negative ICP Enterprise Denylist BEFORE any Zod fallback or DB writes
  for (const candidate of rawItems) {
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      const rawDom = (candidate as Record<string, unknown>).domain;
      if (typeof rawDom === "string" && rawDom.trim()) {
        const icpCheck = checkGtmNegativeIcp(rawDom);
        if (icpCheck.outOfScope) {
          return jsonNoCookie(
            {
              error:
                icpCheck.reason ??
                "Excluded Tier-1 enterprise domain under SiteReady AI Negative ICP Mandate.",
              code: "ENTERPRISE_OUT_OF_SCOPE",
              domain: rawDom,
              matchedRule: icpCheck.matchedRule,
            },
            403
          );
        }
      }
    }
  }

  const parsedItems: Array<{ normalizedDomain: string; item: GtmLeadUpsertItem }> = [];
  for (let idx = 0; idx < rawItems.length; idx++) {
    const parsed = GtmLeadUpsertItemSchema.safeParse(rawItems[idx]);
    if (!parsed.success) {
      return jsonNoCookie(
        {
          error: parsed.error.issues
            .map((iss) => `leads[${idx}].${iss.path.join(".") || "item"}: ${iss.message}`)
            .join("; "),
          code: "INVALID_LEAD_SCHEMA",
        },
        400
      );
    }

    const normalizedDomain = normalizeDomainSlug(parsed.data.domain);
    if (!normalizedDomain) {
      return jsonNoCookie(
        {
          error: `leads[${idx}].domain "${parsed.data.domain}" is not a valid public hostname.`,
          code: "INVALID_DOMAIN",
        },
        400
      );
    }

    // Re-check normalized domain against Negative ICP
    const normalizedIcp = checkGtmNegativeIcp(normalizedDomain);
    if (normalizedIcp.outOfScope) {
      return jsonNoCookie(
        {
          error:
            normalizedIcp.reason ??
            "Excluded Tier-1 enterprise domain under SiteReady AI Negative ICP Mandate.",
          code: "ENTERPRISE_OUT_OF_SCOPE",
          domain: normalizedDomain,
          matchedRule: normalizedIcp.matchedRule,
        },
        403
      );
    }

    parsedItems.push({ normalizedDomain, item: parsed.data });
  }

  const nowIso = new Date().toISOString();
  const upsertedLeads: Array<{
    domain: string;
    outreach_status: GtmOutreachStatus;
    audit_live_verified: number;
    has_audit_snapshot: boolean;
  }> = [];

  for (const { normalizedDomain, item } of parsedItems) {
    const existing = await env.DB_EU.prepare(
      "SELECT * FROM gtm_leads WHERE domain = ?"
    )
      .bind(normalizedDomain)
      .first<GtmLeadDbRow>();

    const forceStatus = globalForceStatus || item.force_status === true;
    let resolvedStatus: GtmOutreachStatus;

    if (!existing) {
      resolvedStatus = item.outreach_status ?? "NEW";
    } else if (!item.outreach_status) {
      resolvedStatus = existing.outreach_status;
    } else if (forceStatus) {
      resolvedStatus = item.outreach_status;
    } else {
      // Never downgrade PAID_79 / PAID_ANNUAL (or warm engagement states) unless force_status is true
      resolvedStatus = computeMonotonicOutreachStatus(
        existing.outreach_status,
        item.outreach_status
      );
    }

    const brandName =
      item.brand_name ?? existing?.brand_name ?? deriveDefaultBrandName(normalizedDomain);
    const legalEntity =
      item.legal_entity !== undefined ? item.legal_entity : (existing?.legal_entity ?? null);
    const entityRegion: GtmEntityRegion =
      item.entity_region ?? existing?.entity_region ?? "DE_EU";
    const subVertical: GtmSubVertical =
      item.sub_vertical ?? existing?.sub_vertical ?? "BALCONY_STORAGE";
    const contactEmail =
      item.contact_email !== undefined
        ? item.contact_email
        : (existing?.contact_email ?? null);
    const emailRole =
      item.email_role !== undefined ? item.email_role : (existing?.email_role ?? null);
    const linkedinUrl =
      item.linkedin_url !== undefined
        ? item.linkedin_url
        : (existing?.linkedin_url ?? null);
    const flagshipSku =
      item.flagship_sku !== undefined
        ? item.flagship_sku
        : (existing?.flagship_sku ?? null);
    const wcagCriticalCount =
      item.wcag_critical_count ?? existing?.wcag_critical_count ?? 0;
    const mxValid = item.mx_valid ?? existing?.mx_valid ?? 0;
    const auditSnapshotJson =
      item.audit_snapshot_json !== undefined
        ? item.audit_snapshot_json
        : (existing?.audit_snapshot_json ?? null);
    const auditLiveVerified =
      item.audit_live_verified ?? existing?.audit_live_verified ?? 0;
    const outreachChannel: GtmOutreachChannel =
      item.outreach_channel ?? existing?.outreach_channel ?? "LINKEDIN_ONLY";
    const createdAt = existing?.created_at ?? nowIso;

    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
        domain,
        brand_name,
        legal_entity,
        entity_region,
        sub_vertical,
        contact_email,
        email_role,
        linkedin_url,
        flagship_sku,
        wcag_critical_count,
        mx_valid,
        audit_snapshot_json,
        audit_live_verified,
        outreach_channel,
        outreach_status,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(domain) DO UPDATE SET
        brand_name = excluded.brand_name,
        legal_entity = excluded.legal_entity,
        entity_region = excluded.entity_region,
        sub_vertical = excluded.sub_vertical,
        contact_email = excluded.contact_email,
        email_role = excluded.email_role,
        linkedin_url = excluded.linkedin_url,
        flagship_sku = excluded.flagship_sku,
        wcag_critical_count = excluded.wcag_critical_count,
        mx_valid = excluded.mx_valid,
        audit_snapshot_json = excluded.audit_snapshot_json,
        audit_live_verified = excluded.audit_live_verified,
        outreach_channel = excluded.outreach_channel,
        outreach_status = excluded.outreach_status,
        updated_at = excluded.updated_at`
    )
      .bind(
        normalizedDomain,
        brandName,
        legalEntity,
        entityRegion,
        subVertical,
        contactEmail,
        emailRole,
        linkedinUrl,
        flagshipSku,
        wcagCriticalCount,
        mxValid,
        auditSnapshotJson,
        auditLiveVerified,
        outreachChannel,
        resolvedStatus,
        createdAt,
        nowIso
      )
      .run();

    upsertedLeads.push({
      domain: normalizedDomain,
      outreach_status: resolvedStatus,
      audit_live_verified: auditLiveVerified,
      has_audit_snapshot: Boolean(auditSnapshotJson),
    });
  }

  return jsonNoCookie(
    {
      ok: true,
      upsertedCount: upsertedLeads.length,
      leads: upsertedLeads,
    },
    200
  );
}

export async function handleGtmTelemetryGet(
  req: Request,
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<Response> {
  const env = await resolveDppEnv(overrideEnv);
  const authDenied = await verifyGtmAdminBearer(req, env);
  if (authDenied) return authDenied;

  const reqUrl = new URL(req.url);
  const rawQueryNow = reqUrl.searchParams.get("now")?.trim();
  const parsedQueryNowMs = rawQueryNow ? Date.parse(rawQueryNow) : Number.NaN;
  const nowMs = Number.isFinite(parsedQueryNowMs) ? parsedQueryNowMs : Date.now();
  const generatedAt = new Date(nowMs).toISOString();
  const cutoff24hIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();

  // 1. Cumulative cohort funnel grouped by (sub_vertical, entity_region)
  const cumulativeLeadsRes = await env.DB_EU.prepare(
    `SELECT
      sub_vertical,
      entity_region,
      COUNT(*) AS total_leads,
      SUM(CASE WHEN outreach_status IN ('SENT', 'WARM_VISITED', 'SAMPLE_DOWNLOADED', 'PAID_79', 'PAID_ANNUAL') THEN 1 ELSE 0 END) AS sent_leads,
      SUM(CASE WHEN outreach_status = 'PAID_79' THEN 1 ELSE 0 END) AS paid_79,
      SUM(CASE WHEN outreach_status = 'PAID_ANNUAL' THEN 1 ELSE 0 END) AS paid_annual
    FROM gtm_leads
    GROUP BY sub_vertical, entity_region`
  ).all<SqlLeadCohortAgg>();

  const cumulativeIntentsRes = await env.DB_EU.prepare(
    `SELECT
      l.sub_vertical AS sub_vertical,
      l.entity_region AS entity_region,
      SUM(CASE WHEN e.event_type = 'HUMAN_DWELL_20S' THEN 1 ELSE 0 END) AS human_dwell_20s,
      SUM(CASE WHEN e.event_type = 'PREVIEW_DPP_CLICK' THEN 1 ELSE 0 END) AS preview_dpp_click,
      SUM(CASE WHEN e.event_type = 'SAMPLE_CMYK_DOWNLOAD' THEN 1 ELSE 0 END) AS sample_cmyk_download,
      SUM(CASE WHEN e.event_type = 'ESCAPE_HATCH_EXPAND' THEN 1 ELSE 0 END) AS escape_hatch_expand,
      SUM(CASE WHEN e.event_type = 'CHECKOUT_79_CLICK' THEN 1 ELSE 0 END) AS checkout_79_click
    FROM gtm_intent_events e
    JOIN gtm_leads l ON l.domain = e.domain
    GROUP BY l.sub_vertical, l.entity_region`
  ).all<SqlIntentCohortAgg>();

  // 2. 24-hour rolling window cohort funnel grouped by (sub_vertical, entity_region)
  const window24hLeadsRes = await env.DB_EU.prepare(
    `SELECT
      sub_vertical,
      entity_region,
      COUNT(*) AS total_leads,
      SUM(CASE WHEN outreach_status IN ('SENT', 'WARM_VISITED', 'SAMPLE_DOWNLOADED', 'PAID_79', 'PAID_ANNUAL') THEN 1 ELSE 0 END) AS sent_leads,
      SUM(CASE WHEN outreach_status = 'PAID_79' THEN 1 ELSE 0 END) AS paid_79,
      SUM(CASE WHEN outreach_status = 'PAID_ANNUAL' THEN 1 ELSE 0 END) AS paid_annual
    FROM gtm_leads
    WHERE created_at >= ? OR updated_at >= ?
    GROUP BY sub_vertical, entity_region`
  )
    .bind(cutoff24hIso, cutoff24hIso)
    .all<SqlLeadCohortAgg>();

  const window24hIntentsRes = await env.DB_EU.prepare(
    `SELECT
      l.sub_vertical AS sub_vertical,
      l.entity_region AS entity_region,
      SUM(CASE WHEN e.event_type = 'HUMAN_DWELL_20S' THEN 1 ELSE 0 END) AS human_dwell_20s,
      SUM(CASE WHEN e.event_type = 'PREVIEW_DPP_CLICK' THEN 1 ELSE 0 END) AS preview_dpp_click,
      SUM(CASE WHEN e.event_type = 'SAMPLE_CMYK_DOWNLOAD' THEN 1 ELSE 0 END) AS sample_cmyk_download,
      SUM(CASE WHEN e.event_type = 'ESCAPE_HATCH_EXPAND' THEN 1 ELSE 0 END) AS escape_hatch_expand,
      SUM(CASE WHEN e.event_type = 'CHECKOUT_79_CLICK' THEN 1 ELSE 0 END) AS checkout_79_click
    FROM gtm_intent_events e
    JOIN gtm_leads l ON l.domain = e.domain
    WHERE e.created_at >= ?
    GROUP BY l.sub_vertical, l.entity_region`
  )
    .bind(cutoff24hIso)
    .all<SqlIntentCohortAgg>();

  // 3. Top 10 unpaid warm domains ranked by verified human engagement
  const topUnpaidWarmRes = await env.DB_EU.prepare(
    `SELECT
      l.domain AS domain,
      l.brand_name AS brand_name,
      l.sub_vertical AS sub_vertical,
      l.entity_region AS entity_region,
      l.contact_email AS contact_email,
      l.linkedin_url AS linkedin_url,
      l.outreach_channel AS outreach_channel,
      l.outreach_status AS outreach_status,
      l.updated_at AS updated_at,
      COUNT(e.event_id) AS total_intent_events,
      COALESCE(SUM(CASE WHEN e.created_at >= ? THEN 1 ELSE 0 END), 0) AS recent_24h_events,
      COALESCE(SUM(CASE WHEN e.event_type = 'CHECKOUT_79_CLICK' THEN 1 ELSE 0 END), 0) AS checkout_79_clicks,
      COALESCE(SUM(CASE WHEN e.event_type = 'SAMPLE_CMYK_DOWNLOAD' THEN 1 ELSE 0 END), 0) AS sample_cmyk_downloads,
      COALESCE(SUM(CASE WHEN e.event_type = 'ESCAPE_HATCH_EXPAND' THEN 1 ELSE 0 END), 0) AS escape_hatch_expands,
      COALESCE(SUM(CASE WHEN e.event_type = 'PREVIEW_DPP_CLICK' THEN 1 ELSE 0 END), 0) AS preview_dpp_clicks,
      COALESCE(SUM(CASE WHEN e.event_type = 'HUMAN_DWELL_20S' THEN 1 ELSE 0 END), 0) AS human_dwell_20s,
      MAX(e.created_at) AS last_intent_at,
      (
        SELECT e2.event_type
        FROM gtm_intent_events e2
        WHERE e2.domain = l.domain
        ORDER BY e2.created_at DESC, e2.rowid DESC
        LIMIT 1
      ) AS last_event_type,
      (
        (CASE
          WHEN l.outreach_status = 'SAMPLE_DOWNLOADED' THEN 40
          WHEN l.outreach_status = 'WARM_VISITED' THEN 15
          ELSE 0
        END)
        + COALESCE(SUM(CASE WHEN e.event_type = 'CHECKOUT_79_CLICK' THEN 50 ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN e.event_type = 'SAMPLE_CMYK_DOWNLOAD' THEN 30 ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN e.event_type = 'ESCAPE_HATCH_EXPAND' THEN 15 ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN e.event_type = 'PREVIEW_DPP_CLICK' THEN 10 ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN e.event_type = 'HUMAN_DWELL_20S' THEN 5 ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN e.created_at >= ? THEN 8 ELSE 0 END), 0)
      ) AS engagement_score
    FROM gtm_leads l
    LEFT JOIN gtm_intent_events e ON e.domain = l.domain
    WHERE l.outreach_status NOT IN ('PAID_79', 'PAID_ANNUAL')
    GROUP BY l.domain
    HAVING l.outreach_status IN ('WARM_VISITED', 'SAMPLE_DOWNLOADED') OR COUNT(e.event_id) > 0
    ORDER BY
      engagement_score DESC,
      COALESCE(MAX(e.created_at), l.updated_at) DESC,
      l.domain ASC
    LIMIT 10`
  )
    .bind(cutoff24hIso, cutoff24hIso)
    .all<Record<string, unknown>>();

  const url = new URL(req.url);
  const queryDomain = url.searchParams.get("domain")?.trim();
  let singleLead: GtmLeadDbRow | null = null;
  if (queryDomain) {
    const normalized = normalizeDomainSlug(queryDomain);
    if (normalized) {
      singleLead = await env.DB_EU.prepare(
        "SELECT * FROM gtm_leads WHERE domain = ?"
      )
        .bind(normalized)
        .first<GtmLeadDbRow>();
    }
  }

  const includeQueue =
    url.searchParams.get("include_queue") === "1" ||
    url.searchParams.get("include_queue") === "true";

  let queueExtras: Record<string, unknown> = {};
  if (includeQueue) {
    const rawNowParam = url.searchParams.get("now")?.trim();
    const parsedNowMs = rawNowParam ? Date.parse(rawNowParam) : Number.NaN;
    const effectiveNowIso = Number.isFinite(parsedNowMs)
      ? new Date(parsedNowMs).toISOString()
      : generatedAt;

    let autonomyState = await getOrInitAutonomyState(
      env.DB_EU,
      env,
      effectiveNowIso
    );
    if (
      autonomyState.system_paused === 1 &&
      typeof autonomyState.pause_reason === "string" &&
      autonomyState.pause_reason.startsWith("Circuit breaker auto-paused:")
    ) {
      const evalRes = await evaluateAndTripCircuitBreaker(env.DB_EU, {
        env,
        nowIso: effectiveNowIso,
      });
      autonomyState = evalRes.state;
    }
    const warmup = computeDailyWarmupQuota({
      warmupStartedAt: autonomyState.warmup_started_at,
      nowIso: effectiveNowIso,
      maxDailyCap: env.GTM_MAX_DAILY_CAP,
    });

    const refDate = new Date(effectiveNowIso);
    const dayStartMs = Date.UTC(
      refDate.getUTCFullYear(),
      refDate.getUTCMonth(),
      refDate.getUTCDate(),
      0,
      0,
      0,
      0
    );
    const dayStartIso = new Date(dayStartMs).toISOString();
    const dayEndIso = new Date(dayStartMs + 86_400_000).toISOString();

    const [sentTodayRow, dueQueueRes, supRes] = await Promise.all([
      env.DB_EU.prepare(
        "SELECT COUNT(*) AS cnt FROM gtm_send_queue WHERE status = 'SENT' AND sent_at >= ? AND sent_at < ?"
      )
        .bind(dayStartIso, dayEndIso)
        .first<{ cnt: number }>(),
      env.DB_EU.prepare(
        `SELECT
          q.queue_id,
          q.domain,
          q.recipient_email,
          q.step_type,
          q.subject,
          q.text_body,
          q.scheduled_for,
          q.sent_at,
          q.provider_msg_id,
          q.status,
          q.created_at,
          l.brand_name,
          l.entity_region,
          l.sub_vertical,
          l.flagship_sku,
          l.wcag_critical_count,
          l.outreach_status,
          l.audit_live_verified,
          l.audit_snapshot_json
        FROM gtm_send_queue q
        LEFT JOIN gtm_leads l ON l.domain = q.domain
        WHERE q.status = 'QUEUED' AND q.scheduled_for <= ?
        ORDER BY q.scheduled_for ASC
        LIMIT 200`
      )
        .bind(effectiveNowIso)
        .all<Record<string, unknown>>(),
      env.DB_EU.prepare(
        "SELECT email_or_domain, reason FROM gtm_suppressions LIMIT 5000"
      ).all<{ email_or_domain: string; reason: string }>(),
    ]);

    let dueQueueRows = dueQueueRes.results ?? [];
    if (dueQueueRows.length > 0) {
      let attrMap = new Map<
        string,
        {
          domain: string;
          priority_score: number;
          importer_check_count: number;
          tool_self_check_count: number;
        }
      >();
      try {
        const attrRes = await env.DB_EU.prepare(
          "SELECT domain, priority_score, importer_check_count, tool_self_check_count FROM lead_channel_attribution LIMIT 5000"
        ).all<{
          domain: string;
          priority_score: number;
          importer_check_count: number;
          tool_self_check_count: number;
        }>();
        attrMap = new Map(
          (attrRes.results ?? []).map((r) => [String(r.domain).toLowerCase(), r])
        );
      } catch {
        // Non-fatal if migration 0008 is not yet applied on an isolated test DB
      }
      dueQueueRows = dueQueueRows.map((row) => {
        const match = attrMap.get(String(row.domain ?? "").toLowerCase());
        const basePriority = Number(match?.priority_score ?? row.priority_score ?? 0);
        if (!match) {
          return row;
        }
        return {
          ...row,
          priority_score: basePriority,
          importer_check_count: Number(match.importer_check_count ?? 0),
          tool_self_check_count: Number(match.tool_self_check_count ?? 0),
        };
      });
    }

    queueExtras = {
      autonomy_state: autonomyState,
      daily_quota: warmup.dailyQuota,
      warmup_day: warmup.dayNumber,
      sent_today_count: Number(sentTodayRow?.cnt ?? 0),
      due_queue: dueQueueRows,
      suppressions: supRes.results ?? [],
    };
  }

  const includeKnownDomains =
    url.searchParams.get("include_known_domains") === "1" ||
    url.searchParams.get("include_known_domains") === "true";

  let knownDomainsExtras: Record<string, unknown> = {};
  if (includeKnownDomains) {
    const knownRes = await env.DB_EU.prepare(
      "SELECT domain FROM gtm_leads ORDER BY created_at DESC LIMIT 5000"
    )
      .all<{ domain: string }>()
      .catch(() => ({ results: [] }));
    const knownDomains = Array.from(
      new Set(
        (knownRes.results ?? [])
          .map((row) => normalizeDomainSlug(typeof row.domain === "string" ? row.domain : ""))
          .filter((d): d is string => Boolean(d))
      )
    );
    knownDomainsExtras = {
      known_domains: knownDomains,
    };
  }

  // 4. Live-verified unpaid ready leads + queue summary + Round-6 Community Radar, DE_EU High-ACV LinkedIn & Dispatch Readiness
  const [
    readyLeadsRes,
    leadTotalsRow,
    queueTotalsRow,
    communityRadarRes,
    deEuLinkedinRes,
    optoutRes,
    autonomyPausedRow,
    queueDeliveryModeRow,
  ] = await Promise.all([
    env.DB_EU.prepare(
      `SELECT
        domain,
        brand_name,
        legal_entity,
        entity_region,
        sub_vertical,
        contact_email,
        email_role,
        linkedin_url,
        flagship_sku,
        wcag_critical_count,
        mx_valid,
        audit_live_verified,
        outreach_channel,
        outreach_status,
        updated_at
      FROM gtm_leads
      WHERE outreach_status NOT IN ('PAID_79', 'PAID_ANNUAL')
        AND outreach_channel != 'BLOCKED'
        AND audit_live_verified = 1
      ORDER BY
        CASE WHEN entity_region = 'CN_HK' AND contact_email IS NOT NULL THEN 0 ELSE 1 END ASC,
        updated_at DESC,
        domain ASC
      LIMIT 30`
    ).all<Record<string, unknown>>(),
    env.DB_EU.prepare(
      `SELECT
        COUNT(*) AS total_leads,
        COALESCE(SUM(CASE WHEN entity_region = 'CN_HK' THEN 1 ELSE 0 END), 0) AS cn_hk_leads,
        COALESCE(SUM(CASE WHEN entity_region = 'DE_EU' THEN 1 ELSE 0 END), 0) AS de_eu_leads,
        COALESCE(SUM(CASE WHEN audit_live_verified = 1 THEN 1 ELSE 0 END), 0) AS live_verified_leads
      FROM gtm_leads`
    ).first<Record<string, unknown>>(),
    env.DB_EU.prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'QUEUED' THEN 1 ELSE 0 END), 0) AS queued_count,
        COALESCE(SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END), 0) AS sent_count
      FROM gtm_send_queue`
    ).first<Record<string, unknown>>(),
    env.DB_EU.prepare(
      `SELECT
        thread_id,
        source,
        subreddit_or_site,
        title,
        url,
        intent_category,
        intent_score,
        draft_reply_hint,
        surfaced_in_digest,
        discovered_at
      FROM gtm_community_radar
      WHERE surfaced_in_digest = 0
      ORDER BY intent_score DESC, discovered_at DESC
      LIMIT 10`
    )
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    env.DB_EU.prepare(
      `SELECT
        domain,
        brand_name,
        legal_entity,
        sub_vertical,
        linkedin_url,
        flagship_sku,
        wcag_critical_count,
        outreach_status,
        updated_at
      FROM gtm_leads
      WHERE entity_region = 'DE_EU'
        AND outreach_channel = 'LINKEDIN_ONLY'
        AND outreach_status NOT IN ('PAID_79', 'PAID_ANNUAL')
        AND audit_live_verified = 1
      ORDER BY
        CASE sub_vertical
          WHEN 'BALCONY_STORAGE' THEN 0
          WHEN 'EBIKE' THEN 1
          ELSE 2
        END ASC,
        wcag_critical_count DESC,
        updated_at DESC
      LIMIT 10`
    )
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    env.DB_EU.prepare("SELECT domain FROM gtm_public_optouts LIMIT 5000")
      .all<{ domain: string }>()
      .catch(() => ({ results: [] })),
    env.DB_EU.prepare(
      "SELECT system_paused, pause_reason, warmup_started_at, sent_rolling_50, bounced_rolling_50, complaints_total FROM gtm_autonomy_state WHERE singleton_id = 1"
    )
      .first<{
        system_paused: number;
        pause_reason: string | null;
        warmup_started_at: string | null;
        sent_rolling_50?: number;
        bounced_rolling_50?: number;
        complaints_total?: number;
      }>()
      .catch(() => null),
    env.DB_EU.prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'SENT' AND (provider_msg_id IS NULL OR provider_msg_id NOT LIKE 'dryrun_msg_%') THEN 1 ELSE 0 END), 0) AS live_provider_sent,
        COALESCE(SUM(CASE WHEN status = 'SENT' AND provider_msg_id LIKE 'dryrun_msg_%' THEN 1 ELSE 0 END), 0) AS dryrun_provider_sent
      FROM gtm_send_queue`
    )
      .first<{ live_provider_sent: number; dryrun_provider_sent: number }>()
      .catch(() => null),
  ]);

  const optedOutDomains = new Set<string>(
    (optoutRes.results ?? [])
      .map((r) => normalizeDomainSlug(typeof r.domain === "string" ? r.domain : ""))
      .filter((d): d is string => Boolean(d))
  );

  const workerResendConfigured = Boolean(
    typeof env.RESEND_API_KEY === "string" && env.RESEND_API_KEY.trim().length > 0
  );
  const rawLiveDispatchFlag =
    typeof env.GTM_LIVE_DISPATCH_ENABLED === "string"
      ? env.GTM_LIVE_DISPATCH_ENABLED.trim().toLowerCase()
      : "";
  const liveDispatchDisabledByFlag =
    rawLiveDispatchFlag === "false" || rawLiveDispatchFlag === "0" || rawLiveDispatchFlag === "off";
  const systemPaused = Number(autonomyPausedRow?.system_paused ?? 0) === 1;
  const sentRolling50 = Number(autonomyPausedRow?.sent_rolling_50 ?? 0);
  const bouncedRolling50 = Number(autonomyPausedRow?.bounced_rolling_50 ?? 0);
  const complaintsTotal = Number(autonomyPausedRow?.complaints_total ?? 0);
  const rolling50BounceRatePct =
    sentRolling50 > 0 ? Number(((bouncedRolling50 / sentRolling50) * 100).toFixed(2)) : 0;
  const liveProviderSentCount = Number(queueDeliveryModeRow?.live_provider_sent ?? 0);
  const dryRunProviderSentCount = Number(queueDeliveryModeRow?.dryrun_provider_sent ?? 0);

  const dispatchReadiness = {
    worker_resend_api_key_configured: workerResendConfigured,
    gtm_live_dispatch_enabled_env:
      rawLiveDispatchFlag === "" ? "unset_defaults_active_in_ci" : rawLiveDispatchFlag,
    live_dispatch_flag_active: !liveDispatchDisabledByFlag,
    system_paused: systemPaused,
    pause_reason: autonomyPausedRow?.pause_reason ?? null,
    warmup_started_at: autonomyPausedRow?.warmup_started_at ?? null,
    sent_rolling_50: sentRolling50,
    bounced_rolling_50: bouncedRolling50,
    rolling_50_bounce_rate_pct: rolling50BounceRatePct,
    complaints_total: complaintsTotal,
    outreach_from_email: env.OUTREACH_FROM_EMAIL?.trim() || null,
    observed_live_resend_deliveries: liveProviderSentCount,
    observed_dry_run_deliveries: dryRunProviderSentCount,
    effective_mode: systemPaused
      ? "PAUSED_CIRCUIT_BREAKER"
      : liveDispatchDisabledByFlag
        ? "DRY_RUN_FORCED_BY_FLAG"
        : workerResendConfigured || liveProviderSentCount > 0
          ? "LIVE_RESEND_ACTIVE"
          : "DELEGATED_TO_CI_SECRETS_OR_DRY_RUN",
  };

  const communityRadarTop3 = (communityRadarRes.results ?? [])
    .filter((t) => {
      const title = String(t.title ?? "");
      const urlStr = String(t.url ?? "");
      return (
        !checkGtmNegativeIcp(title).outOfScope &&
        !checkGtmNegativeIcp(urlStr).outOfScope
      );
    })
    .slice(0, 3)
    .map((t) => ({
      thread_id: String(t.thread_id),
      source: String(t.source),
      subreddit_or_site: String(t.subreddit_or_site),
      title: String(t.title),
      url: String(t.url),
      intent_category: String(t.intent_category),
      intent_score: Number(t.intent_score ?? 0),
      draft_reply_hint: String(t.draft_reply_hint),
      discovered_at: String(t.discovered_at),
    }));

  const topDeEuLinkedinLeads = (deEuLinkedinRes.results ?? [])
    .filter((r) => {
      const dom = normalizeDomainSlug(String(r.domain ?? ""));
      return (
        Boolean(dom) &&
        !optedOutDomains.has(dom!) &&
        !checkGtmNegativeIcp(dom!).outOfScope
      );
    })
    .slice(0, 3)
    .map((r) => ({
      domain: String(r.domain),
      brand_name: String(r.brand_name ?? r.domain),
      legal_entity: r.legal_entity ? String(r.legal_entity) : null,
      sub_vertical: String(r.sub_vertical ?? "BALCONY_STORAGE"),
      linkedin_url: r.linkedin_url ? String(r.linkedin_url) : null,
      flagship_sku: r.flagship_sku ? String(r.flagship_sku) : null,
      wcag_critical_count: Number(r.wcag_critical_count ?? 0),
      outreach_status: String(r.outreach_status ?? "READY"),
    }));

  const edgeNetFunnel7d = await queryEdgeFunnelSummary(env.DB_EU, {
    days: 7,
    nowIso: generatedAt,
  }).catch(() => null);

  return jsonNoCookie(
    {
      generated_at: generatedAt,
      window_24h_since: cutoff24hIso,
      edge_net_funnel_7d: edgeNetFunnel7d,
      window_24h: mergeCohortAggregations(
        window24hLeadsRes.results ?? [],
        window24hIntentsRes.results ?? []
      ),
      cumulative: mergeCohortAggregations(
        cumulativeLeadsRes.results ?? [],
        cumulativeIntentsRes.results ?? []
      ),
      queue_summary: {
        total_leads: Number(leadTotalsRow?.total_leads ?? 0),
        cn_hk_leads: Number(leadTotalsRow?.cn_hk_leads ?? 0),
        de_eu_leads: Number(leadTotalsRow?.de_eu_leads ?? 0),
        live_verified_leads: Number(leadTotalsRow?.live_verified_leads ?? 0),
        queued_count: Number(queueTotalsRow?.queued_count ?? 0),
        sent_count: Number(queueTotalsRow?.sent_count ?? 0),
      },
      dispatch_readiness: dispatchReadiness,
      community_radar_top3: communityRadarTop3,
      top_de_eu_linkedin_leads: topDeEuLinkedinLeads,
      ready_leads: (readyLeadsRes.results ?? [])
        .filter((r) => {
          const dom = normalizeDomainSlug(String(r.domain ?? ""));
          return Boolean(dom) && !optedOutDomains.has(dom!);
        })
        .map((r) => ({
          domain: String(r.domain),
          brand_name: String(r.brand_name),
          legal_entity: r.legal_entity ? String(r.legal_entity) : null,
          entity_region: String(r.entity_region),
          sub_vertical: String(r.sub_vertical),
          contact_email: r.contact_email ? String(r.contact_email) : null,
          email_role: r.email_role ? String(r.email_role) : null,
          linkedin_url: r.linkedin_url ? String(r.linkedin_url) : null,
          flagship_sku: r.flagship_sku ? String(r.flagship_sku) : null,
          wcag_critical_count: Number(r.wcag_critical_count ?? 0),
          mx_valid: Number(r.mx_valid ?? 0),
          audit_live_verified: Number(r.audit_live_verified ?? 0),
          outreach_channel: String(r.outreach_channel),
          outreach_status: String(r.outreach_status),
        })),
      top_unpaid_warm_domains: (topUnpaidWarmRes.results ?? [])
        .filter((r) => {
          const dom = normalizeDomainSlug(String(r.domain ?? ""));
          return Boolean(dom) && !optedOutDomains.has(dom!);
        })
        .map((r) => ({
          domain: String(r.domain),
          brand_name: String(r.brand_name),
          sub_vertical: String(r.sub_vertical),
          entity_region: String(r.entity_region),
          contact_email: r.contact_email ? String(r.contact_email) : null,
          linkedin_url: r.linkedin_url ? String(r.linkedin_url) : null,
          outreach_channel: String(r.outreach_channel),
          outreach_status: String(r.outreach_status),
          intent_event_count: Number(r.total_intent_events ?? 0),
          total_intent_events: Number(r.total_intent_events ?? 0),
          recent_24h_events: Number(r.recent_24h_events ?? 0),
          checkout_79_clicks: Number(r.checkout_79_clicks ?? 0),
          sample_cmyk_downloads: Number(r.sample_cmyk_downloads ?? 0),
          escape_hatch_expands: Number(r.escape_hatch_expands ?? 0),
          preview_dpp_clicks: Number(r.preview_dpp_clicks ?? 0),
          human_dwell_20s: Number(r.human_dwell_20s ?? 0),
          engagement_score: Number(r.engagement_score ?? 0),
          last_event_type: r.last_event_type ? String(r.last_event_type) : null,
          last_intent_at: r.last_intent_at ? String(r.last_intent_at) : null,
        })),
      ...(queryDomain !== undefined ? { lead: singleLead } : {}),
      ...queueExtras,
      ...knownDomainsExtras,
      seo_geo_attribution_7d: await summarize7dSeoGeoAttribution(env.DB_EU, {
        nowIso: generatedAt,
      }).catch(() => null),
      ...(await maybeBuildCooWindow7dExtras(url, env, nowMs, generatedAt)),
    },
    200
  );
}

function estimateLeadNetRevenueUsd(lead: {
  outreach_status?: string | null;
  sub_vertical?: string | null;
  audit_snapshot_json?: string | null;
}): number {
  if (typeof lead.audit_snapshot_json === "string" && lead.audit_snapshot_json.trim()) {
    try {
      const parsed = JSON.parse(lead.audit_snapshot_json) as Record<string, unknown>;
      if (typeof parsed?.revenue_usd === "number" && Number.isFinite(parsed.revenue_usd) && parsed.revenue_usd >= 0) {
        return parsed.revenue_usd;
      }
    } catch {
      // fall through
    }
  }
  if (lead.outreach_status === "PAID_ANNUAL") {
    return lead.sub_vertical === "BALCONY_STORAGE" ? 1499 : 499;
  }
  if (lead.outreach_status === "PAID_79") {
    return 79;
  }
  return 0;
}

function inferLeadHookAngle(
  lead: { sub_vertical?: string | null; audit_snapshot_json?: string | null },
  queueBodies: string[]
): CooHookKey {
  if (typeof lead.audit_snapshot_json === "string" && lead.audit_snapshot_json.trim()) {
    try {
      const snap = JSON.parse(lead.audit_snapshot_json) as Record<string, unknown>;
      const candidate = snap?.hook_key ?? snap?.hook ?? snap?.angle;
      if (typeof candidate === "string" && (COO_HOOK_KEYS as readonly string[]).includes(candidate)) {
        return candidate as CooHookKey;
      }
    } catch {
      // fall through
    }
  }
  for (const body of queueBodies) {
    const lower = body.toLowerCase();
    if (
      lower.includes("h=ecoback_de") ||
      lower.includes("hook=ecoback_de") ||
      lower.includes("[ecoback_de]") ||
      lower.includes("getecoback")
    ) {
      return "ecoback_de";
    }
    if (
      lower.includes("h=bfsg_risk") ||
      lower.includes("hook=bfsg_risk") ||
      lower.includes("[bfsg_risk]")
    ) {
      return "bfsg_risk";
    }
    if (
      lower.includes("h=cny_print") ||
      lower.includes("hook=cny_print") ||
      lower.includes("[cny_print]") ||
      lower.includes("lock_mode=pre_cny")
    ) {
      return "cny_print";
    }
  }
  if (lead.sub_vertical === "BALCONY_STORAGE") return "ecoback_de";
  if (lead.sub_vertical === "PORTABLE_POWER") return "bfsg_risk";
  return "cny_print";
}

async function maybeBuildCooWindow7dExtras(
  url: URL,
  env: DppCloudflareEnv,
  nowMs: number,
  nowIso: string
): Promise<Record<string, unknown>> {
  const windowParam = url.searchParams.get("window")?.trim().toLowerCase();
  const includeCoo =
    windowParam === "7d" ||
    url.searchParams.get("include_coo") === "1" ||
    url.searchParams.get("include_coo") === "true";

  if (!includeCoo) {
    return {};
  }

  const cutoff7dIso = new Date(nowMs - 7 * 86_400_000).toISOString();
  const cutoff24hIso = new Date(nowMs - 86_400_000).toISOString();

  const opsConfig = await getGtmOpsConfigSnapshot(env.DB_EU, nowIso);

  const [rawOpsRowsRes, cooDecisionsRes, allLeadsRes, allEventsRes, allQueueRes, autonomyRow] =
    await Promise.all([
      env.DB_EU.prepare("SELECT * FROM gtm_ops_config").all<Record<string, unknown>>(),
      env.DB_EU.prepare(
        "SELECT * FROM gtm_coo_decisions ORDER BY created_at DESC, rowid DESC LIMIT 25"
      ).all<Record<string, unknown>>(),
      env.DB_EU.prepare("SELECT * FROM gtm_leads").all<GtmLeadDbRow>(),
      env.DB_EU.prepare(
        "SELECT event_id, domain, event_type, created_at FROM gtm_intent_events"
      ).all<{ event_id: string; domain: string; event_type: string; created_at: string }>(),
      env.DB_EU.prepare(
        "SELECT queue_id, domain, step_type, subject, text_body, status, sent_at, created_at FROM gtm_send_queue"
      )
        .all<{
          queue_id: string;
          domain: string;
          step_type: string;
          subject: string;
          text_body: string;
          status: string;
          sent_at: string | null;
          created_at: string;
        }>()
        .catch(() => ({ results: [] })),
      env.DB_EU.prepare("SELECT * FROM gtm_autonomy_state WHERE singleton_id = 1")
        .first<Record<string, unknown>>()
        .catch(() => null),
    ]);

  const opsRowsMap: Record<string, Record<string, unknown>> = {};
  for (const row of rawOpsRowsRes.results ?? []) {
    const key = String(row.config_key ?? "");
    if (key) {
      opsRowsMap[key] = row;
    }
  }

  const cooDecisions = cooDecisionsRes.results ?? [];
  const lastCooDecision = cooDecisions[0] ?? null;

  const smbLeads = (allLeadsRes.results ?? []).filter(
    (l) => !checkGtmNegativeIcp(l.domain).outOfScope
  );
  const smbEvents = (allEventsRes.results ?? []).filter(
    (e) => !checkGtmNegativeIcp(e.domain).outOfScope
  );
  const smbQueue = (allQueueRes.results ?? []).filter(
    (q) => !checkGtmNegativeIcp(q.domain).outOfScope
  );

  const queueByDomain = new Map<string, typeof smbQueue>();
  for (const q of smbQueue) {
    const d = q.domain.trim().toLowerCase();
    const list = queueByDomain.get(d) ?? [];
    list.push(q);
    queueByDomain.set(d, list);
  }

  const eventsByDomain = new Map<string, typeof smbEvents>();
  for (const ev of smbEvents) {
    const d = ev.domain.trim().toLowerCase();
    const list = eventsByDomain.get(d) ?? [];
    list.push(ev);
    eventsByDomain.set(d, list);
  }

  const SENT_SET = new Set(["SENT", "WARM_VISITED", "SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"]);
  const MICRO_SET = new Set(["SAMPLE_CMYK_DOWNLOAD", "CHECKOUT_79_CLICK", "PREVIEW_DPP_CLICK"]);

  const hookStats: Record<
    CooHookKey,
    { sends: number; views: number; microConversions: number; paidCount: number; revenueUsd: number }
  > = {
    cny_print: { sends: 0, views: 0, microConversions: 0, paidCount: 0, revenueUsd: 0 },
    bfsg_risk: { sends: 0, views: 0, microConversions: 0, paidCount: 0, revenueUsd: 0 },
    ecoback_de: { sends: 0, views: 0, microConversions: 0, paidCount: 0, revenueUsd: 0 },
  };

  const cohort7dMap = new Map<
    string,
    GtmCohortFunnelRow & { net_revenue_usd: number; micro_conv_rate: number }
  >();

  const ensureCohort7d = (sv: string, region: string) => {
    const k = `${sv}::${region}`;
    let entry = cohort7dMap.get(k);
    if (!entry) {
      entry = {
        sub_vertical: sv,
        entity_region: region,
        total_leads: 0,
        sent_leads: 0,
        human_dwell_20s: 0,
        preview_dpp_click: 0,
        sample_cmyk_download: 0,
        escape_hatch_expand: 0,
        checkout_79_click: 0,
        paid_79: 0,
        paid_annual: 0,
        net_revenue_usd: 0,
        micro_conv_rate: 0,
      };
      cohort7dMap.set(k, entry);
    }
    return entry;
  };

  let sent7d = 0;
  let sentTotal = 0;
  let humanViews7d = 0;
  let humanViewsTotal = 0;
  let microConversions7d = 0;
  let microConversionsTotal = 0;
  let netRevenue7dUsd = 0;
  let netRevenue24hUsd = 0;
  let unpaidWarmLeadsCount = 0;

  const knownLeadDomains = new Set<string>();

  for (const lead of smbLeads) {
    const dom = lead.domain.trim().toLowerCase();
    knownLeadDomains.add(dom);
    const sv = (COO_SUB_VERTICALS as readonly string[]).includes(lead.sub_vertical)
      ? lead.sub_vertical
      : "EBIKE";
    const region = lead.entity_region || "DE_EU";
    const domQueue = queueByDomain.get(dom) ?? [];
    const domEvents = eventsByDomain.get(dom) ?? [];
    const hook = inferLeadHookAngle(
      lead,
      domQueue.map((q) => `${q.subject} ${q.text_body}`)
    );

    const updatedIso = lead.updated_at || lead.created_at || nowIso;
    const leadIn7d = updatedIso >= cutoff7dIso || (lead.created_at || nowIso) >= cutoff7dIso;
    const leadIn24h = updatedIso >= cutoff24hIso;

    const cohortEntry = ensureCohort7d(sv, region);
    if (leadIn7d) {
      cohortEntry.total_leads += 1;
    }

    const wasSent =
      SENT_SET.has(lead.outreach_status) || domQueue.some((q) => q.status === "SENT");
    const sentIn7d =
      wasSent &&
      (leadIn7d ||
        domQueue.some(
          (q) => q.status === "SENT" && (q.sent_at || q.created_at) >= cutoff7dIso
        ));

    if (wasSent) sentTotal += 1;
    if (sentIn7d) {
      sent7d += 1;
      cohortEntry.sent_leads += 1;
      hookStats[hook].sends += 1;
    }

    const dwellTotal =
      ["WARM_VISITED", "SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(
        lead.outreach_status
      ) || domEvents.some((e) => e.event_type === "HUMAN_DWELL_20S");
    const dwell7d =
      (leadIn7d &&
        ["WARM_VISITED", "SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(
          lead.outreach_status
        )) ||
      domEvents.some(
        (e) => e.event_type === "HUMAN_DWELL_20S" && e.created_at >= cutoff7dIso
      );

    if (dwellTotal) humanViewsTotal += 1;
    if (dwell7d) {
      humanViews7d += 1;
      hookStats[hook].views += 1;
    }

    const microTotal =
      ["SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(lead.outreach_status) ||
      domEvents.some((e) => MICRO_SET.has(e.event_type));
    const micro7d =
      (leadIn7d &&
        ["SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(lead.outreach_status)) ||
      domEvents.some(
        (e) => MICRO_SET.has(e.event_type) && e.created_at >= cutoff7dIso
      );

    if (microTotal) microConversionsTotal += 1;
    if (micro7d) {
      microConversions7d += 1;
      hookStats[hook].microConversions += 1;
    }

    for (const ev of domEvents) {
      if (ev.created_at >= cutoff7dIso) {
        if (ev.event_type === "HUMAN_DWELL_20S") cohortEntry.human_dwell_20s += 1;
        else if (ev.event_type === "PREVIEW_DPP_CLICK") cohortEntry.preview_dpp_click += 1;
        else if (ev.event_type === "SAMPLE_CMYK_DOWNLOAD") cohortEntry.sample_cmyk_download += 1;
        else if (ev.event_type === "ESCAPE_HATCH_EXPAND") cohortEntry.escape_hatch_expand += 1;
        else if (ev.event_type === "CHECKOUT_79_CLICK") cohortEntry.checkout_79_click += 1;
      }
    }

    if (
      lead.outreach_status === "WARM_VISITED" ||
      lead.outreach_status === "SAMPLE_DOWNLOADED"
    ) {
      unpaidWarmLeadsCount += 1;
    }

    const rev = estimateLeadNetRevenueUsd(lead);
    if (rev > 0 && leadIn7d) {
      netRevenue7dUsd += rev;
      cohortEntry.net_revenue_usd += rev;
      hookStats[hook].paidCount += 1;
      hookStats[hook].revenueUsd += rev;
      if (lead.outreach_status === "PAID_79") cohortEntry.paid_79 += 1;
      else if (lead.outreach_status === "PAID_ANNUAL") cohortEntry.paid_annual += 1;
    }
    if (rev > 0 && leadIn24h) {
      netRevenue24hUsd += rev;
    }
  }

  // Standalone events for organic visitors not yet in gtm_leads
  const standaloneDwell = new Set<string>();
  const standaloneMicro = new Set<string>();
  for (const ev of smbEvents) {
    const d = ev.domain.trim().toLowerCase();
    if (!knownLeadDomains.has(d)) {
      if (ev.event_type === "HUMAN_DWELL_20S") standaloneDwell.add(d);
      if (MICRO_SET.has(ev.event_type)) standaloneMicro.add(d);
    }
  }
  humanViewsTotal += standaloneDwell.size;
  humanViews7d += standaloneDwell.size;
  microConversionsTotal += standaloneMicro.size;
  microConversions7d += standaloneMicro.size;

  for (const entry of cohort7dMap.values()) {
    const cohortMicro = entry.sample_cmyk_download + entry.checkout_79_click;
    entry.micro_conv_rate =
      entry.human_dwell_20s > 0
        ? Number((cohortMicro / entry.human_dwell_20s).toFixed(4))
        : 0;
  }

  const window7d = Array.from(cohort7dMap.values()).sort((a, b) =>
    a.sub_vertical === b.sub_vertical
      ? a.entity_region.localeCompare(b.entity_region)
      : a.sub_vertical.localeCompare(b.sub_vertical)
  );

  const sentQueueCount = smbQueue.filter((q) => q.status === "SENT").length;
  const bouncedQueueCount = smbQueue.filter((q) => q.status === "FAILED_BOUNCE").length;
  const effectiveSent7d = Math.max(sent7d, sentQueueCount);
  const delivered7d = Math.max(0, effectiveSent7d - bouncedQueueCount);
  const bounceRatePct =
    autonomyRow && Number(autonomyRow.sent_rolling_50 ?? 0) > 0
      ? Number(
          (
            (Number(autonomyRow.bounced_rolling_50 ?? 0) /
              Number(autonomyRow.sent_rolling_50)) *
            100
          ).toFixed(2)
        )
      : effectiveSent7d > 0
        ? Number(
            ((bouncedQueueCount / Math.max(1, effectiveSent7d + bouncedQueueCount)) * 100).toFixed(2)
          )
        : 0;

  // Compute exact post-commit micro-conversion rate if an un-reverted AUTO_COMMITTED row exists
  let postCommitMicroConvRate: number | undefined;
  let latestActiveCommit: Record<string, unknown> | null = null;
  for (const dec of cooDecisions) {
    if (dec.action_status === "AUTO_REVERTED_REGRESSION") break;
    if (dec.action_status === "AUTO_COMMITTED") {
      latestActiveCommit = dec;
      break;
    }
  }
  if (latestActiveCommit && typeof latestActiveCommit.created_at === "string") {
    const commitIso = latestActiveCommit.created_at;
    const postDwellDomains = new Set<string>();
    const postMicroDomains = new Set<string>();
    for (const ev of smbEvents) {
      if (ev.created_at > commitIso) {
        const d = ev.domain.trim().toLowerCase();
        if (ev.event_type === "HUMAN_DWELL_20S") postDwellDomains.add(d);
        if (ev.event_type === "SAMPLE_CMYK_DOWNLOAD" || ev.event_type === "CHECKOUT_79_CLICK") {
          postMicroDomains.add(d);
        }
      }
    }
    if (postDwellDomains.size > 0) {
      postCommitMicroConvRate = Number(
        (postMicroDomains.size / postDwellDomains.size).toFixed(4)
      );
    }
  }

  const [gscLogRow, mcpConvRow, mcpReleaseRow, litigationRowsRes] = await Promise.all([
    env.DB_EU.prepare(
      `SELECT COALESCE(MAX(indexed_urls_pass_count), 0) AS pass_cnt
       FROM gsc_automation_logs
       WHERE created_at >= ?`
    )
      .bind(cutoff7dIso)
      .first<{ pass_cnt: number }>()
      .catch(() => null),
    env.DB_EU.prepare(
      `SELECT COUNT(*) AS conv_cnt
       FROM seo_geo_referrals
       WHERE (landing_path LIKE '/api/mcp%' OR landing_path LIKE '/mcp%')
         AND (converted_to_intent = 1 OR converted_to_paid = 1)
         AND created_at >= ?`
    )
      .bind(cutoff7dIso)
      .first<{ conv_cnt: number }>()
      .catch(() => null),
    env.DB_EU.prepare(
      `SELECT version, registry_status, published_at
       FROM mcp_registry_releases
       ORDER BY published_at DESC
       LIMIT 1`
    )
      .first<{ version: string; registry_status: string; published_at: string }>()
      .catch(() => null),
    env.DB_EU.prepare(
      `SELECT domain, bfsg_sec14_annex3_missing_fields_json, untagged_pdf_urls_json, vde_4105_plug_play_risk_claims_json
       FROM storefront_litigation_audits`
    )
      .all<{
        domain: string;
        bfsg_sec14_annex3_missing_fields_json: string;
        untagged_pdf_urls_json: string;
        vde_4105_plug_play_risk_claims_json: string;
      }>()
      .catch(() => ({ results: [] })),
  ]);

  const gscIndexedUrlsPassCount = Number(gscLogRow?.pass_cnt ?? 0);
  const mcpReferralConversions7d = Number(mcpConvRow?.conv_cnt ?? 0);

  let bfsgMissingTotal = 0;
  let bfsgMissingConverted = 0;
  let untaggedPdfTotal = 0;
  let untaggedPdfConverted = 0;
  let vdeRiskTotal = 0;
  let vdeRiskConverted = 0;
  const convertedDomains = new Set<string>();
  for (const lead of smbLeads) {
    const dom = lead.domain.trim().toLowerCase();
    const domEvs = eventsByDomain.get(dom) ?? [];
    if (
      ["SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(lead.outreach_status) ||
      domEvs.some((e) => MICRO_SET.has(e.event_type))
    ) {
      convertedDomains.add(dom);
    }
  }
  const smbLitigationRows = (litigationRowsRes.results ?? []).filter(
    (r) => !checkGtmNegativeIcp(r.domain).outOfScope
  );
  for (const row of smbLitigationRows) {
    const dom = row.domain.trim().toLowerCase();
    const isConv = convertedDomains.has(dom);
    const hasBfsg = (() => {
      try {
        const arr = JSON.parse(row.bfsg_sec14_annex3_missing_fields_json);
        return Array.isArray(arr) && arr.length > 0;
      } catch {
        return false;
      }
    })();
    const hasPdf = (() => {
      try {
        const arr = JSON.parse(row.untagged_pdf_urls_json);
        return Array.isArray(arr) && arr.length > 0;
      } catch {
        return false;
      }
    })();
    const hasVde = (() => {
      try {
        const arr = JSON.parse(row.vde_4105_plug_play_risk_claims_json);
        return Array.isArray(arr) && arr.length > 0;
      } catch {
        return false;
      }
    })();
    if (hasBfsg) {
      bfsgMissingTotal += 1;
      if (isConv) bfsgMissingConverted += 1;
    }
    if (hasPdf) {
      untaggedPdfTotal += 1;
      if (isConv) untaggedPdfConverted += 1;
    }
    if (hasVde) {
      vdeRiskTotal += 1;
      if (isConv) vdeRiskConverted += 1;
    }
  }
  const litigationTriggers7d = {
    total_audited_domains: smbLitigationRows.length,
    bfsg_sec14_missing_count: bfsgMissingTotal,
    bfsg_sec14_conv_rate:
      bfsgMissingTotal > 0 ? Number((bfsgMissingConverted / bfsgMissingTotal).toFixed(4)) : 0,
    untagged_pdf_count: untaggedPdfTotal,
    untagged_pdf_conv_rate:
      untaggedPdfTotal > 0 ? Number((untaggedPdfConverted / untaggedPdfTotal).toFixed(4)) : 0,
    vde_4105_risk_count: vdeRiskTotal,
    vde_4105_conv_rate:
      vdeRiskTotal > 0 ? Number((vdeRiskConverted / vdeRiskTotal).toFixed(4)) : 0,
  };

  let channelAttribution7d: Array<Record<string, unknown>> = [];
  try {
    const attr7dRes = await env.DB_EU.prepare(
      `SELECT
         a.domain,
         a.first_touch_channel,
         a.last_touch_channel,
         a.importer_check_count,
         a.tool_self_check_count,
         a.paid_79_activated_at,
         a.updated_at,
         l.outreach_status
       FROM lead_channel_attribution a
       LEFT JOIN gtm_leads l ON l.domain = a.domain
       WHERE a.updated_at >= ?
       LIMIT 2000`
    )
      .bind(cutoff7dIso)
      .all<{
        domain: string;
        first_touch_channel: string;
        last_touch_channel: string;
        importer_check_count: number;
        tool_self_check_count: number;
        paid_79_activated_at: string | null;
        updated_at: string;
        outreach_status: string | null;
      }>();

    channelAttribution7d = (attr7dRes.results ?? [])
      .filter((r) => !checkGtmNegativeIcp(r.domain).outOfScope)
      .map((r) => ({
        domain: r.domain,
        first_touch_channel: r.first_touch_channel,
        last_touch_channel: r.last_touch_channel,
        paid_79: r.outreach_status === "PAID_79" || r.outreach_status === "PAID_ANNUAL",
        paid_annual_sku: r.outreach_status === "PAID_ANNUAL" ? "PRO_UPGRADE_1420" : null,
        importer_check_count: Number(r.importer_check_count ?? 0),
        tool_self_check_count: Number(r.tool_self_check_count ?? 0),
      }));
  } catch {
    // Non-fatal if migration 0008 is absent in an isolated test DB
  }

  return {
    window: "7d",
    window_7d_since: cutoff7dIso,
    window_7d: window7d,
    ops_config: {
      ...opsConfig,
      rows: opsRowsMap,
    },
    gtm_ops_config: opsConfig,
    coo_decisions: cooDecisions,
    last_coo_decision: lastCooDecision,
    hook_stats: hookStats,
    sent_7d: effectiveSent7d,
    sent_total: Math.max(sentTotal, sentQueueCount),
    delivered_7d: delivered7d,
    bounce_rate_pct: bounceRatePct,
    human_views_7d: humanViews7d,
    human_views_total: humanViewsTotal,
    micro_conversions_7d: microConversions7d,
    micro_conversions_total: microConversionsTotal,
    micro_conv_rate_7d:
      humanViews7d > 0 ? Number((microConversions7d / humanViews7d).toFixed(4)) : 0,
    micro_conv_rate_total:
      humanViewsTotal > 0 ? Number((microConversionsTotal / humanViewsTotal).toFixed(4)) : 0,
    net_revenue_7d_usd: netRevenue7dUsd,
    net_revenue_24h_usd: netRevenue24hUsd,
    unpaid_warm_leads_count: unpaidWarmLeadsCount,
    gsc_indexed_urls_pass_count: gscIndexedUrlsPassCount,
    mcp_referral_conversions_7d: mcpReferralConversions7d,
    mcp_registry_latest_release: mcpReleaseRow ?? null,
    litigation_triggers_7d: litigationTriggers7d,
    channel_attribution_7d: channelAttribution7d,
    ...(postCommitMicroConvRate !== undefined
      ? { post_commit_micro_conv_rate: postCommitMicroConvRate }
      : {}),
  };
}

function clampWeightValue(raw: unknown, fallback: number): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(500, Math.round(num)));
}

async function handleGtmTelemetryActionPost(
  obj: Record<string, unknown>,
  env: DppCloudflareEnv
): Promise<Response> {
  const action = String(obj.action ?? "").trim();
  const nowIso = new Date().toISOString();

  if (action === "enqueue_steps") {
    if (!Array.isArray(obj.jobs) || obj.jobs.length === 0 || obj.jobs.length > 500) {
      return jsonNoCookie(
        {
          error: "enqueue_steps requires a non-empty jobs array (max 500).",
          code: "INVALID_JOBS_ARRAY",
        },
        400
      );
    }

    const initialAutonomy = await getOrInitAutonomyState(env.DB_EU, env, nowIso);
    if (!initialAutonomy.warmup_started_at) {
      await env.DB_EU.prepare(
        "UPDATE gtm_autonomy_state SET warmup_started_at = ?, updated_at = ? WHERE singleton_id = 1 AND warmup_started_at IS NULL"
      )
        .bind(nowIso, nowIso)
        .run();
    }

    let enqueuedCount = 0;
    let skippedCount = 0;
    const results: Array<Record<string, unknown>> = [];

    for (const rawJob of obj.jobs) {
      if (!rawJob || typeof rawJob !== "object" || Array.isArray(rawJob)) {
        skippedCount += 1;
        results.push({ enqueued: false, reason: "invalid_job_object" });
        continue;
      }
      const j = rawJob as Record<string, unknown>;
      const stepTypeCandidate = j.step_type ?? j.stepType;
      if (!isGtmDripStepType(stepTypeCandidate)) {
        skippedCount += 1;
        results.push({ enqueued: false, reason: "invalid_step_type" });
        continue;
      }

      const res = await enqueueStepIfEligible(
        env.DB_EU,
        {
          queueId:
            typeof (j.queue_id ?? j.queueId) === "string"
              ? String(j.queue_id ?? j.queueId)
              : undefined,
          domain: String(j.domain ?? ""),
          recipientEmail: String(j.recipient_email ?? j.recipientEmail ?? ""),
          stepType: stepTypeCandidate,
          subject: String(j.subject ?? ""),
          textBody: String(j.text_body ?? j.textBody ?? ""),
          scheduledFor:
            typeof (j.scheduled_for ?? j.scheduledFor) === "string" &&
            String(j.scheduled_for ?? j.scheduledFor).trim()
              ? String(j.scheduled_for ?? j.scheduledFor).trim()
              : nowIso,
          fromEmail:
            typeof (j.from_email ?? j.fromEmail) === "string"
              ? String(j.from_email ?? j.fromEmail)
              : undefined,
          nowIso,
        },
        env
      );

      if (res.enqueued) {
        enqueuedCount += 1;
      } else {
        skippedCount += 1;
      }
      results.push({ ...res });
    }

    return jsonNoCookie(
      {
        ok: true,
        action: "enqueue_steps",
        enqueuedCount,
        skippedCount,
        results,
      },
      200
    );
  }

  if (action === "ack_dispatch") {
    const queueId =
      typeof (obj.queue_id ?? obj.queueId) === "string"
        ? String(obj.queue_id ?? obj.queueId).trim()
        : "";
    const outcome = obj.outcome;

    if (!queueId || !isGtmQueueStatus(outcome)) {
      return jsonNoCookie(
        {
          error: "ack_dispatch requires valid queue_id and outcome status.",
          code: "INVALID_ACK_PAYLOAD",
        },
        400
      );
    }

    const existingJob = await env.DB_EU.prepare(
      "SELECT queue_id, domain, step_type, status FROM gtm_send_queue WHERE queue_id = ?"
    )
      .bind(queueId)
      .first<{
        queue_id: string;
        domain: string;
        step_type: string;
        status: string;
      }>();

    if (!existingJob) {
      return jsonNoCookie(
        {
          error: `Queue item "${queueId}" not found.`,
          code: "QUEUE_ITEM_NOT_FOUND",
        },
        404
      );
    }

    if (outcome === "SENT") {
      const sentAt =
        typeof (obj.sent_at ?? obj.sentAt) === "string" &&
        String(obj.sent_at ?? obj.sentAt).trim()
          ? String(obj.sent_at ?? obj.sentAt).trim()
          : nowIso;
      const providerMsgId =
        typeof (obj.provider_msg_id ?? obj.providerMsgId) === "string" &&
        String(obj.provider_msg_id ?? obj.providerMsgId).trim()
          ? String(obj.provider_msg_id ?? obj.providerMsgId).trim()
          : null;

      await env.DB_EU.prepare(
        "UPDATE gtm_send_queue SET status = 'SENT', sent_at = ?, provider_msg_id = ? WHERE queue_id = ?"
      )
        .bind(sentAt, providerMsgId, queueId)
        .run();

      await recordOutboundSendInAutonomyState(env.DB_EU, {
        env,
        nowIso: sentAt,
      });

      if (existingJob.step_type === "INITIAL_CNY_AUDIT") {
        await env.DB_EU.prepare(
          "UPDATE gtm_leads SET outreach_status = 'SENT', updated_at = ? WHERE domain = ? AND outreach_status IN ('NEW', 'READY')"
        )
          .bind(sentAt, existingJob.domain)
          .run();
      }
    } else {
      await env.DB_EU.prepare(
        "UPDATE gtm_send_queue SET status = ? WHERE queue_id = ?"
      )
        .bind(outcome, queueId)
        .run();
    }

    return jsonNoCookie(
      {
        ok: true,
        action: "ack_dispatch",
        queue_id: queueId,
        outcome,
      },
      200
    );
  }

  if (action === "suppress_domains") {
    const rawDomains = Array.isArray(obj.domains) ? obj.domains : [];
    const reasonRaw = typeof obj.reason === "string" ? obj.reason.trim().toUpperCase() : "MANUAL";
    const safeReason =
      reasonRaw === "UNSUBSCRIBE" ||
      reasonRaw === "HARD_BOUNCE" ||
      reasonRaw === "COMPLAINT" ||
      reasonRaw === "MANUAL"
        ? reasonRaw
        : "MANUAL";

    const normalizedDomains = Array.from(
      new Set(
        rawDomains
          .map((d) => normalizeDomainSlug(typeof d === "string" ? d : ""))
          .filter((d): d is string => Boolean(d))
      )
    );

    if (normalizedDomains.length === 0 || normalizedDomains.length > 200) {
      return jsonNoCookie(
        {
          error: "suppress_domains requires 1..200 valid domain names.",
          code: "INVALID_SUPPRESS_DOMAINS",
        },
        400
      );
    }

    let cancelledQueueCount = 0;
    for (const dom of normalizedDomains) {
      await env.DB_EU.prepare(
        "INSERT OR IGNORE INTO gtm_suppressions (email_or_domain, reason, created_at) VALUES (?, ?, ?)"
      )
        .bind(dom, safeReason, nowIso)
        .run();

      await env.DB_EU.prepare(
        "UPDATE gtm_leads SET outreach_channel = 'BLOCKED', updated_at = ? WHERE domain = ?"
      )
        .bind(nowIso, dom)
        .run();

      const upd = await env.DB_EU.prepare(
        "UPDATE gtm_send_queue SET status = 'SKIPPED_UNSUB' WHERE domain = ? AND status = 'QUEUED'"
      )
        .bind(dom)
        .run();
      cancelledQueueCount += Number(upd.meta?.changes ?? 0);
    }

    return jsonNoCookie(
      {
        ok: true,
        action: "suppress_domains",
        suppressedCount: normalizedDomains.length,
        cancelledQueueCount,
        domains: normalizedDomains,
      },
      200
    );
  }

  if (action === "requeue_sent_initial" || action === "enqueue_followup_geo_dpp") {
    let schemaMigrated = false;
    try {
      const ddlRow = await env.DB_EU.prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'gtm_send_queue'"
      ).first<{ sql: string | null }>();
      const tableSql = String(ddlRow?.sql ?? "");
      if (tableSql && !tableSql.includes("FOLLOWUP_GEO_AND_DPP_UPGRADE")) {
        await env.DB_EU.batch([
          env.DB_EU.prepare("DROP TABLE IF EXISTS gtm_send_queue_v2"),
          env.DB_EU.prepare(
            `CREATE TABLE gtm_send_queue_v2 (
              queue_id TEXT PRIMARY KEY NOT NULL,
              domain TEXT NOT NULL,
              recipient_email TEXT NOT NULL,
              step_type TEXT NOT NULL CHECK (
                step_type IN (
                  'INITIAL_CNY_AUDIT',
                  'WARM_NUDGE_DELAYED',
                  'FOLLOWUP_GEO_AND_DPP_UPGRADE',
                  'TRANSIT_UPGRADE_D3',
                  'TRANSIT_UPGRADE_D14',
                  'TRANSIT_UPGRADE_D25'
                )
              ),
              subject TEXT NOT NULL,
              text_body TEXT NOT NULL,
              scheduled_for TEXT NOT NULL,
              sent_at TEXT,
              provider_msg_id TEXT,
              status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (
                status IN (
                  'QUEUED',
                  'SENT',
                  'SKIPPED_ALREADY_PAID',
                  'SKIPPED_UNSUB',
                  'SKIPPED_PAUSED',
                  'FAILED_BOUNCE'
                )
              ),
              created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
              UNIQUE (domain, step_type)
            )`
          ),
          env.DB_EU.prepare(
            `INSERT INTO gtm_send_queue_v2 (
              queue_id, domain, recipient_email, step_type, subject, text_body,
              scheduled_for, sent_at, provider_msg_id, status, created_at
            )
            SELECT
              queue_id, domain, recipient_email, step_type, subject, text_body,
              scheduled_for, sent_at, provider_msg_id, status, created_at
            FROM gtm_send_queue`
          ),
          env.DB_EU.prepare("DROP TABLE gtm_send_queue"),
          env.DB_EU.prepare("ALTER TABLE gtm_send_queue_v2 RENAME TO gtm_send_queue"),
          env.DB_EU.prepare(
            "CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_due ON gtm_send_queue(status, scheduled_for ASC)"
          ),
          env.DB_EU.prepare(
            "CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_provider_msg ON gtm_send_queue(provider_msg_id)"
          ),
          env.DB_EU.prepare(
            "CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_recipient ON gtm_send_queue(recipient_email, status)"
          ),
        ]);
        schemaMigrated = true;
      }
    } catch {
      schemaMigrated = false;
    }

    const rawNowOverride = obj.now_iso ?? obj.nowIso;
    const effectiveNowIso =
      typeof rawNowOverride === "string" && Number.isFinite(Date.parse(rawNowOverride))
        ? new Date(Date.parse(rawNowOverride)).toISOString()
        : nowIso;
    const baseNowMs = Date.parse(effectiveNowIso);

    const refDate = new Date(baseNowMs);
    const dayStartMs = Date.UTC(
      refDate.getUTCFullYear(),
      refDate.getUTCMonth(),
      refDate.getUTCDate(),
      0,
      0,
      0,
      0
    );
    const dayStartIso = new Date(dayStartMs).toISOString();
    const dayEndIso = new Date(dayStartMs + 86_400_000).toISOString();

    const autonomyState = await getOrInitAutonomyState(
      env.DB_EU,
      env,
      effectiveNowIso
    );
    const warmup = computeDailyWarmupQuota({
      warmupStartedAt: autonomyState.warmup_started_at,
      nowIso: effectiveNowIso,
      maxDailyCap: env.GTM_MAX_DAILY_CAP,
    });
    const rawDailyQuotaOverride = Number(obj.daily_quota ?? obj.dailyQuota);
    const dailyQuota =
      Number.isFinite(rawDailyQuotaOverride) && rawDailyQuotaOverride >= 1
        ? Math.min(50, Math.trunc(rawDailyQuotaOverride))
        : Math.max(1, warmup.dailyQuota);

    const rawStaggerMs = Number(obj.stagger_ms ?? obj.staggerMs);
    const staggerIntervalMs =
      Number.isFinite(rawStaggerMs) && rawStaggerMs >= 0
        ? Math.min(3_600_000, Math.trunc(rawStaggerMs))
        : 5 * 60_000;

    // 1-Touch Cold Outbound Law:
    // - Never re-blast unengaged 0-visit cold leads (min_age_hours < 168 is rejected/clamped to 168h).
    // - Follow-up (FOLLOWUP_*) is permitted ONLY when sr_edge_funnel_events records >= 1
    //   verified `human_icp_buyer` visit/interaction for that domain without purchase AND
    //   >= 168 hours have elapsed since the initial cold diagnostic email.
    if (action === "requeue_sent_initial") {
      return jsonNoCookie(
        {
          ok: true,
          action,
          disabledByOneTouchColdLaw: true,
          schemaMigrated,
          enqueuedFollowupCount: 0,
          requeuedHistoricalCount: 0,
          alreadyEnqueuedCount: 0,
          upgradedQueuedCount: 0,
          skippedProtectedCount: 0,
          skippedTooRecentCount: 0,
          skippedColdZeroVisitCount: 0,
          dailyWarmupQuota: dailyQuota,
        },
        200
      );
    }

    const rawMinAgeHours = Number(obj.min_age_hours ?? obj.minAgeHours);
    const minAgeHours = Math.max(
      MIN_FOLLOWUP_AGE_HOURS,
      Number.isFinite(rawMinAgeHours)
        ? Math.min(720, rawMinAgeHours)
        : MIN_FOLLOWUP_AGE_HOURS
    );
    const minAgeCutoffMs = baseNowMs - minAgeHours * 3_600_000;

    const [rowsRes, supRes, sentTodayRow, edgeEngagementRes] = await Promise.all([
      env.DB_EU.prepare(
        `SELECT
          q.queue_id,
          q.domain,
          q.recipient_email,
          q.step_type,
          q.text_body,
          q.status,
          q.sent_at,
          q.scheduled_for,
          l.brand_name,
          l.flagship_sku,
          l.entity_region,
          l.outreach_channel,
          l.outreach_status,
          l.wcag_critical_count
        FROM gtm_send_queue q
        LEFT JOIN gtm_leads l ON l.domain = q.domain
        WHERE q.step_type = 'INITIAL_CNY_AUDIT'
          AND q.status = 'SENT'
        ORDER BY COALESCE(q.sent_at, q.scheduled_for, q.created_at) ASC, q.queue_id ASC`
      ).all<{
        queue_id: string;
        domain: string;
        recipient_email: string;
        step_type: string;
        text_body: string;
        status: string;
        sent_at: string | null;
        scheduled_for: string;
        brand_name: string | null;
        flagship_sku: string | null;
        entity_region: string | null;
        outreach_channel: string | null;
        outreach_status: string | null;
        wcag_critical_count: number | null;
      }>(),
      env.DB_EU.prepare(
        "SELECT email_or_domain FROM gtm_suppressions LIMIT 5000"
      ).all<{ email_or_domain: string }>(),
      env.DB_EU.prepare(
        "SELECT COUNT(*) AS cnt FROM gtm_send_queue WHERE status = 'SENT' AND sent_at >= ? AND sent_at < ?"
      )
        .bind(dayStartIso, dayEndIso)
        .first<{ cnt: number }>(),
      env.DB_EU.prepare(
        `SELECT
          LOWER(TRIM(audited_domain)) AS domain,
          COALESCE(SUM(CASE WHEN traffic_class = 'human_icp_buyer' AND event_name != 'sr_purchase_paid' THEN 1 ELSE 0 END), 0) AS human_visits,
          COALESCE(SUM(CASE WHEN event_name = 'sr_purchase_paid' THEN 1 ELSE 0 END), 0) AS paid_events
        FROM sr_edge_funnel_events
        WHERE audited_domain IS NOT NULL AND TRIM(audited_domain) != ''
        GROUP BY LOWER(TRIM(audited_domain))`
      )
        .all<{ domain: string; human_visits: number; paid_events: number }>()
        .catch(() => ({ results: [] as Array<{ domain: string; human_visits: number; paid_events: number }> })),
    ]);

    const supSet = new Set(
      (supRes.results ?? []).map((r) => String(r.email_or_domain ?? "").trim().toLowerCase())
    );
    const edgeEngagementByDomain = new Map<
      string,
      { humanVisits: number; paidEvents: number }
    >();
    for (const evRow of edgeEngagementRes.results ?? []) {
      const dom = normalizeDomainSlug(String(evRow.domain ?? ""));
      if (dom) {
        edgeEngagementByDomain.set(dom, {
          humanVisits: Number(evRow.human_visits ?? 0),
          paidEvents: Number(evRow.paid_events ?? 0),
        });
      }
    }

    const sentTodayCount = Number(sentTodayRow?.cnt ?? 0);
    const day0Capacity = Math.max(0, dailyQuota - sentTodayCount);

    let enqueuedFollowupCount = 0;
    let alreadyEnqueuedCount = 0;
    const upgradedQueuedCount = 0;
    let skippedProtectedCount = 0;
    let skippedTooRecentCount = 0;
    let skippedColdZeroVisitCount = 0;

    for (const row of rowsRes.results ?? []) {
      const cleanDomain = normalizeDomainSlug(row.domain) ?? "";
      const normEmail = String(row.recipient_email ?? "").trim().toLowerCase();
      const emailDomain = normEmail.includes("@")
        ? normEmail.slice(normEmail.lastIndexOf("@") + 1)
        : "";
      const entityRegion = String(row.entity_region ?? "CN_HK").trim().toUpperCase();
      const outreachChannel = String(row.outreach_channel ?? "EMAIL_AND_LINKEDIN")
        .trim()
        .toUpperCase();
      const leadStatus = String(row.outreach_status ?? "READY").trim().toUpperCase();
      const brandName = typeof row.brand_name === "string" ? row.brand_name : null;
      const edgeEngagement = cleanDomain
        ? edgeEngagementByDomain.get(cleanDomain)
        : undefined;

      const isBlocked =
        !cleanDomain ||
        !normEmail ||
        !emailDomain ||
        entityRegion === "DE_EU" ||
        entityRegion !== "CN_HK" ||
        outreachChannel === "BLOCKED" ||
        leadStatus === "PAID_79" ||
        leadStatus === "PAID_ANNUAL" ||
        Number(edgeEngagement?.paidEvents ?? 0) > 0 ||
        checkGtmNegativeIcp(cleanDomain).outOfScope ||
        checkGtmNegativeIcp(emailDomain).outOfScope ||
        Boolean(brandName && checkGtmNegativeIcp(brandName).outOfScope) ||
        Boolean(brandName && brandName.includes("思格")) ||
        supSet.has(cleanDomain) ||
        supSet.has(normEmail) ||
        supSet.has(emailDomain);

      if (isBlocked) {
        skippedProtectedCount += 1;
        continue;
      }

      // Hard 1-Touch Cold Outbound Law: 0 verified human_icp_buyer visits -> NEVER follow up!
      if (!edgeEngagement || edgeEngagement.humanVisits < 1) {
        skippedColdZeroVisitCount += 1;
        continue;
      }

      const sentAtMs = row.sent_at ? Date.parse(row.sent_at) : Number.NaN;
      if (!Number.isFinite(sentAtMs) || sentAtMs > minAgeCutoffMs) {
        skippedTooRecentCount += 1;
        continue;
      }

      const bodyWcagMatch = String(row.text_body ?? "").match(/(\d+)\s*处\s*BFSG/);
      const wcagCount = Math.max(
        1,
        Number(row.wcag_critical_count ?? (bodyWcagMatch ? bodyWcagMatch[1] : 3)) || 3
      );

      let extractedSku = "";
      const urlMatch = String(row.text_body ?? "").match(/https?:\/\/[^\s<>"')]+/i);
      if (urlMatch?.[0]) {
        try {
          extractedSku = new URL(urlMatch[0]).searchParams.get("sku") || "";
        } catch {
          extractedSku = "";
        }
      }
      const cohortTrack = String(row.text_body ?? "").includes("cohort=pure_digital")
        ? "PURE_DIGITAL_30"
        : "BATTERY_LMT_70";

      let followupTpl;
      try {
        followupTpl = await buildDripEmailTemplate({
          stepType: "FOLLOWUP_GEO_AND_DPP_UPGRADE",
          domain: cleanDomain,
          recipientEmail: normEmail,
          entityRegion,
          brandName,
          flagshipSku: row.flagship_sku || extractedSku || null,
          wcagCriticalCount: wcagCount,
          cohortTrack,
          env,
        });
      } catch {
        skippedProtectedCount += 1;
        continue;
      }

      const slotCursor = enqueuedFollowupCount;
      let dayOffset = 0;
      let slotInDay = 0;
      if (slotCursor < day0Capacity) {
        dayOffset = 0;
        slotInDay = slotCursor;
      } else {
        const overflowIdx = slotCursor - day0Capacity;
        dayOffset = 1 + Math.floor(overflowIdx / dailyQuota);
        slotInDay = overflowIdx % dailyQuota;
      }
      // Day 0 keeps immediate catch-up from baseNowMs; Day 1+ anchors to 00:00 UTC (08:00 UTC+8)
      const scheduledBaseMs =
        dayOffset === 0 ? baseNowMs : dayStartMs + dayOffset * 86_400_000;
      const scheduledForIso = new Date(
        scheduledBaseMs + slotInDay * staggerIntervalMs
      ).toISOString();
      const followupQueueId = `q_followup_geo_dpp_${cleanDomain}`;

      const insRes = await env.DB_EU.prepare(
        `INSERT OR IGNORE INTO gtm_send_queue (
           queue_id,
           domain,
           recipient_email,
           step_type,
           subject,
           text_body,
           status,
           scheduled_for,
           created_at
         ) VALUES (?, ?, ?, 'FOLLOWUP_GEO_AND_DPP_UPGRADE', ?, ?, 'QUEUED', ?, ?)`
      )
        .bind(
          followupQueueId,
          cleanDomain,
          followupTpl.recipientEmail,
          followupTpl.subject,
          followupTpl.textBody,
          scheduledForIso,
          effectiveNowIso
        )
        .run();

      if (Number(insRes.meta?.changes ?? 0) > 0) {
        enqueuedFollowupCount += 1;
      } else {
        alreadyEnqueuedCount += 1;
      }
    }

    return jsonNoCookie(
      {
        ok: true,
        action,
        schemaMigrated,
        minAgeHoursEnforced: minAgeHours,
        enqueuedFollowupCount,
        requeuedHistoricalCount: enqueuedFollowupCount,
        alreadyEnqueuedCount,
        upgradedQueuedCount,
        skippedProtectedCount,
        skippedTooRecentCount,
        skippedColdZeroVisitCount,
        dailyWarmupQuota: dailyQuota,
      },
      200
    );
  }

  if (action === "enqueue_ready_cn_hk") {
    const rawNowOverride = obj.now_iso ?? obj.nowIso;
    const effectiveNowIso =
      typeof rawNowOverride === "string" && Number.isFinite(Date.parse(rawNowOverride))
        ? new Date(Date.parse(rawNowOverride)).toISOString()
        : nowIso;
    const baseNowMs = Date.parse(effectiveNowIso);
    const refDate = new Date(baseNowMs);
    const dayStartMs = Date.UTC(
      refDate.getUTCFullYear(),
      refDate.getUTCMonth(),
      refDate.getUTCDate(),
      0,
      0,
      0,
      0
    );
    const dayStartIso = new Date(dayStartMs).toISOString();
    const dayEndIso = new Date(dayStartMs + 86_400_000).toISOString();

    const autonomyState = await getOrInitAutonomyState(env.DB_EU, env, effectiveNowIso);
    const warmup = computeDailyWarmupQuota({
      warmupStartedAt: autonomyState.warmup_started_at,
      nowIso: effectiveNowIso,
      maxDailyCap: env.GTM_MAX_DAILY_CAP,
    });
    const rawDailyQuotaOverride = Number(obj.daily_quota ?? obj.dailyQuota);
    const dailyQuota =
      Number.isFinite(rawDailyQuotaOverride) && rawDailyQuotaOverride >= 1
        ? Math.min(50, Math.trunc(rawDailyQuotaOverride))
        : Math.max(1, warmup.dailyQuota);

    const rawStaggerMs = Number(obj.stagger_ms ?? obj.staggerMs);
    const staggerIntervalMs =
      Number.isFinite(rawStaggerMs) && rawStaggerMs >= 0
        ? Math.min(3_600_000, Math.trunc(rawStaggerMs))
        : 5 * 60_000;

    const [readyRes, sentTodayRow] = await Promise.all([
      env.DB_EU.prepare(
        `SELECT
          l.domain,
          l.brand_name,
          l.entity_region,
          l.contact_email,
          l.flagship_sku,
          l.wcag_critical_count,
          l.mx_valid,
          l.outreach_channel,
          l.outreach_status
        FROM gtm_leads l
        WHERE l.entity_region = 'CN_HK'
          AND l.mx_valid = 1
          AND l.outreach_channel = 'EMAIL_AND_LINKEDIN'
          AND l.outreach_status IN ('READY', 'NEW')
          AND l.contact_email IS NOT NULL
          AND TRIM(l.contact_email) != ''
          AND NOT EXISTS (
            SELECT 1 FROM gtm_send_queue q
            WHERE q.domain = l.domain AND q.step_type = 'INITIAL_CNY_AUDIT'
          )
        ORDER BY l.updated_at ASC, l.domain ASC
        LIMIT 100`
      ).all<{
        domain: string;
        brand_name: string | null;
        entity_region: string | null;
        contact_email: string | null;
        flagship_sku: string | null;
        wcag_critical_count: number | null;
        mx_valid: number;
        outreach_channel: string | null;
        outreach_status: string | null;
      }>(),
      env.DB_EU.prepare(
        "SELECT COUNT(*) AS cnt FROM gtm_send_queue WHERE status = 'SENT' AND sent_at >= ? AND sent_at < ?"
      )
        .bind(dayStartIso, dayEndIso)
        .first<{ cnt: number }>(),
    ]);

    const sentTodayCount = Number(sentTodayRow?.cnt ?? 0);
    const day0Capacity = Math.max(0, dailyQuota - sentTodayCount);

    let enqueuedCount = 0;
    let skippedCount = 0;

    for (const row of readyRes.results ?? []) {
      const cleanDomain = normalizeDomainSlug(row.domain) ?? "";
      const normEmail = String(row.contact_email ?? "").trim().toLowerCase();
      const brandName = typeof row.brand_name === "string" ? row.brand_name : null;

      if (
        !cleanDomain ||
        !normEmail ||
        String(row.entity_region ?? "").trim().toUpperCase() !== "CN_HK" ||
        String(row.outreach_channel ?? "").trim().toUpperCase() !== "EMAIL_AND_LINKEDIN" ||
        Number(row.mx_valid ?? 0) !== 1 ||
        Boolean(brandName && brandName.includes("思格"))
      ) {
        skippedCount += 1;
        continue;
      }

      const wcagCount = Math.max(1, Number(row.wcag_critical_count ?? 3) || 3);
      let tpl;
      try {
        tpl = await buildDripEmailTemplate({
          stepType: "INITIAL_CNY_AUDIT",
          domain: cleanDomain,
          recipientEmail: normEmail,
          entityRegion: "CN_HK",
          brandName,
          flagshipSku: row.flagship_sku || "SKU",
          wcagCriticalCount: wcagCount,
          env,
        });
      } catch {
        skippedCount += 1;
        continue;
      }

      const slotCursor = enqueuedCount;
      let dayOffset = 0;
      let slotInDay = 0;
      if (slotCursor < day0Capacity) {
        dayOffset = 0;
        slotInDay = slotCursor;
      } else {
        const overflowIdx = slotCursor - day0Capacity;
        dayOffset = 1 + Math.floor(overflowIdx / dailyQuota);
        slotInDay = overflowIdx % dailyQuota;
      }
      const scheduledBaseMs =
        dayOffset === 0 ? baseNowMs : dayStartMs + dayOffset * 86_400_000;
      const scheduledForIso = new Date(
        scheduledBaseMs + slotInDay * staggerIntervalMs
      ).toISOString();

      const enqueueRes = await enqueueStepIfEligible(
        env.DB_EU,
        {
          queueId: `q_init_ready_${cleanDomain}`,
          domain: cleanDomain,
          recipientEmail: tpl.recipientEmail,
          stepType: "INITIAL_CNY_AUDIT",
          subject: tpl.subject,
          textBody: tpl.textBody,
          scheduledFor: scheduledForIso,
          nowIso: effectiveNowIso,
          allowWithoutLeadRow: false,
        },
        env
      );

      if (enqueueRes.enqueued) {
        enqueuedCount += 1;
      } else {
        skippedCount += 1;
      }
    }

    return jsonNoCookie(
      {
        ok: true,
        action,
        candidateCount: (readyRes.results ?? []).length,
        enqueuedCount,
        skippedCount,
        dailyWarmupQuota: dailyQuota,
      },
      200
    );
  }

  if (action === "update_weights") {
    const current = await getOrInitAutonomyState(env.DB_EU, env, nowIso);
    const nestedWeights =
      obj.weights && typeof obj.weights === "object" && !Array.isArray(obj.weights)
        ? (obj.weights as Record<string, unknown>)
        : {};

    const nextWeightEbike =
      obj.weight_ebike !== undefined || nestedWeights.weight_ebike !== undefined
        ? clampWeightValue(
            obj.weight_ebike ?? nestedWeights.weight_ebike,
            current.weight_ebike
          )
        : current.weight_ebike;

    const nextWeightBalcony =
      obj.weight_balcony_storage !== undefined ||
      nestedWeights.weight_balcony_storage !== undefined
        ? clampWeightValue(
            obj.weight_balcony_storage ?? nestedWeights.weight_balcony_storage,
            current.weight_balcony_storage
          )
        : current.weight_balcony_storage;

    const nextWeightPortable =
      obj.weight_portable_power !== undefined ||
      nestedWeights.weight_portable_power !== undefined
        ? clampWeightValue(
            obj.weight_portable_power ?? nestedWeights.weight_portable_power,
            current.weight_portable_power
          )
        : current.weight_portable_power;

    const nextSystemPaused =
      obj.system_paused !== undefined
        ? obj.system_paused === true || obj.system_paused === 1
          ? 1
          : 0
        : current.system_paused;

    const nextPauseReason =
      obj.pause_reason !== undefined
        ? obj.pause_reason === null
          ? null
          : String(obj.pause_reason)
        : nextSystemPaused === 0
          ? null
          : current.pause_reason;

    await env.DB_EU.prepare(
      `UPDATE gtm_autonomy_state
       SET weight_ebike = ?,
           weight_balcony_storage = ?,
           weight_portable_power = ?,
           system_paused = ?,
           pause_reason = ?,
           updated_at = ?
       WHERE singleton_id = 1`
    )
      .bind(
        nextWeightEbike,
        nextWeightBalcony,
        nextWeightPortable,
        nextSystemPaused,
        nextPauseReason,
        nowIso
      )
      .run();

    const updatedState = await getOrInitAutonomyState(env.DB_EU, env, nowIso);

    return jsonNoCookie(
      {
        ok: true,
        action: "update_weights",
        autonomy_state: updatedState,
      },
      200
    );
  }

  if (action === "commit_coo_decision") {
    const rawNow = obj.now_iso ?? obj.nowIso;
    const effectiveNowIso =
      typeof rawNow === "string" && !Number.isNaN(Date.parse(rawNow))
        ? new Date(Date.parse(rawNow)).toISOString()
        : nowIso;

    const rawCadence = String(obj.cadence ?? "DAILY_AUTO").trim().toUpperCase();
    const cadence: CooCadence = (COO_CADENCES as readonly string[]).includes(rawCadence)
      ? (rawCadence as CooCadence)
      : "DAILY_AUTO";

    const rawStatus = String(
      obj.action_status ?? obj.actionStatus ?? "AUTO_COMMITTED"
    )
      .trim()
      .toUpperCase();
    const requestedStatus: CooActionStatus = (
      COO_ACTION_STATUSES as readonly string[]
    ).includes(rawStatus)
      ? (rawStatus as CooActionStatus)
      : "AUTO_COMMITTED";

    const decisionId =
      typeof (obj.decision_id ?? obj.decisionId) === "string" &&
      String(obj.decision_id ?? obj.decisionId).trim()
        ? String(obj.decision_id ?? obj.decisionId).trim()
        : `coo_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

    const bottleneckStage =
      typeof (obj.bottleneck_stage ?? obj.bottleneckStage) === "string" &&
      String(obj.bottleneck_stage ?? obj.bottleneckStage).trim()
        ? String(obj.bottleneck_stage ?? obj.bottleneckStage).trim()
        : "NONE";

    const redTeamFinding =
      typeof (obj.red_team_finding ?? obj.redTeamFinding) === "string" &&
      String(obj.red_team_finding ?? obj.redTeamFinding).trim()
        ? String(obj.red_team_finding ?? obj.redTeamFinding).trim()
        : "No structural anomaly detected.";

    const cooRationale =
      typeof (obj.coo_rationale ?? obj.cooRationale) === "string" &&
      String(obj.coo_rationale ?? obj.cooRationale).trim()
        ? String(obj.coo_rationale ?? obj.cooRationale).trim()
        : "Bounded autonomous evaluation completed.";

    const nextOptionalPlanCmd =
      typeof (obj.next_optional_plan_cmd ?? obj.nextOptionalPlanCmd) === "string" &&
      String(obj.next_optional_plan_cmd ?? obj.nextOptionalPlanCmd).trim()
        ? String(obj.next_optional_plan_cmd ?? obj.nextOptionalPlanCmd).trim()
        : null;

    const viewsAtCommit = Math.max(
      0,
      Math.trunc(Number(obj.views_at_commit ?? obj.viewsAtCommit ?? 0) || 0)
    );
    const microConvRateAtCommit = Math.max(
      0,
      Number(obj.micro_conv_rate_at_commit ?? obj.microConvRateAtCommit ?? 0) || 0
    );

    const rawMutation = obj.mutation ?? {};

    // 1. Regression Watchdog Auto-Revert path
    if (requestedStatus === "AUTO_REVERTED_REGRESSION" || obj.revert === true) {
      const revertedDecisionId =
        typeof (obj.reverted_decision_id ?? obj.revertedDecisionId) === "string" &&
        String(obj.reverted_decision_id ?? obj.revertedDecisionId).trim()
          ? String(obj.reverted_decision_id ?? obj.revertedDecisionId).trim()
          : null;

      let undoRes = await undoCooConfigMutation(env.DB_EU, {
        decisionId: revertedDecisionId,
        nowIso: effectiveNowIso,
        actor: `coo_watchdog:${decisionId}`,
        kv: env.KV_LICENSES,
      });
      if (!undoRes.restored && revertedDecisionId) {
        undoRes = await undoCooConfigMutation(env.DB_EU, {
          nowIso: effectiveNowIso,
          actor: `coo_watchdog:${decisionId}`,
          kv: env.KV_LICENSES,
        });
      }

      if (undoRes.restoredKeys.includes("vertical_quota_weights")) {
        const vw = undoRes.config.vertical_quota_weights;
        await getOrInitAutonomyState(env.DB_EU, env, effectiveNowIso);
        await env.DB_EU.prepare(
          `UPDATE gtm_autonomy_state
           SET weight_ebike = ?, weight_balcony_storage = ?, weight_portable_power = ?, updated_at = ?
           WHERE singleton_id = 1`
        )
          .bind(vw.EBIKE, vw.BALCONY_STORAGE, vw.PORTABLE_POWER, effectiveNowIso)
          .run()
          .catch(() => null);
      }

      await env.DB_EU.prepare(
        `INSERT OR REPLACE INTO gtm_coo_decisions (
          decision_id, cadence, action_status, bottleneck_stage, red_team_finding,
          coo_rationale, applied_diff_json, next_optional_plan_cmd,
          views_at_commit, micro_conv_rate_at_commit, created_at
        ) VALUES (?, ?, 'AUTO_REVERTED_REGRESSION', ?, ?, ?, ?, NULL, ?, ?, ?)`
      )
        .bind(
          decisionId,
          cadence,
          bottleneckStage,
          redTeamFinding,
          cooRationale,
          JSON.stringify({
            reverted_decision_id: revertedDecisionId,
            restored: undoRes.restoredDiff,
          }),
          viewsAtCommit,
          microConvRateAtCommit,
          effectiveNowIso
        )
        .run();

      return jsonNoCookie(
        {
          ok: true,
          action: "commit_coo_decision",
          committed: false,
          reverted: undoRes.restored,
          status: "AUTO_REVERTED_REGRESSION",
          decision_id: decisionId,
          restored_keys: undoRes.restoredKeys,
          applied_diff: undoRes.restoredDiff,
          config: undoRes.config,
        },
        200
      );
    }

    // 2. Hold / Cooldown / Founder Lock audit record path (zero config overwrite)
    if (
      requestedStatus === "HOLD_SAMPLE_OR_COOLDOWN" ||
      requestedStatus === "HOLD_FOUNDER_LOCKED"
    ) {
      const currentConfig = await getGtmOpsConfigSnapshot(env.DB_EU, effectiveNowIso);
      await env.KV_LICENSES.put(GTM_OPS_CONFIG_KV_KEY, JSON.stringify(currentConfig));

      await env.DB_EU.prepare(
        `INSERT OR REPLACE INTO gtm_coo_decisions (
          decision_id, cadence, action_status, bottleneck_stage, red_team_finding,
          coo_rationale, applied_diff_json, next_optional_plan_cmd,
          views_at_commit, micro_conv_rate_at_commit, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?)`
      )
        .bind(
          decisionId,
          cadence,
          requestedStatus,
          bottleneckStage,
          redTeamFinding,
          cooRationale,
          nextOptionalPlanCmd,
          viewsAtCommit,
          microConvRateAtCommit,
          effectiveNowIso
        )
        .run();

      return jsonNoCookie(
        {
          ok: true,
          action: "commit_coo_decision",
          committed: false,
          status: requestedStatus,
          decision_id: decisionId,
          applied_diff: {},
          config: currentConfig,
        },
        200
      );
    }

    // 3. AUTO_COMMITTED bounded mutation path: check immutable boundaries & schema first
    const currentConfig = await getGtmOpsConfigSnapshot(env.DB_EU, effectiveNowIso);
    const preValidation = validateAutonomousMutationProposal(rawMutation, {
      currentConfig,
      nowIso: effectiveNowIso,
    });

    if (
      !preValidation.ok &&
      preValidation.status !== "HOLD_FOUNDER_LOCKED"
    ) {
      return jsonNoCookie(
        {
          ok: false,
          error: preValidation.reason,
          code: preValidation.code,
          status: preValidation.status,
        },
        422
      );
    }

    const baselineMetrics =
      obj.baseline_metrics &&
      typeof obj.baseline_metrics === "object" &&
      !Array.isArray(obj.baseline_metrics)
        ? (obj.baseline_metrics as Record<string, unknown>)
        : obj.baselineMetrics &&
            typeof obj.baselineMetrics === "object" &&
            !Array.isArray(obj.baselineMetrics)
          ? (obj.baselineMetrics as Record<string, unknown>)
          : undefined;

    const commitRes = await commitBoundedOpsMutation(env.DB_EU, {
      cadence,
      mutation: preValidation.ok ? preValidation.mutation : {},
      bottleneckStage,
      redTeamFinding,
      cooRationale,
      nextOptionalPlanCmd,
      viewsAtCommit,
      microConvRateAtCommit,
      baselineMetrics,
      decisionId,
      nowIso: effectiveNowIso,
      kv: env.KV_LICENSES,
    });

    if (
      commitRes.committed &&
      "vertical_quota_weights" in commitRes.appliedDiff
    ) {
      const vw = commitRes.config.vertical_quota_weights;
      await getOrInitAutonomyState(env.DB_EU, env, effectiveNowIso);
      await env.DB_EU.prepare(
        `UPDATE gtm_autonomy_state
         SET weight_ebike = ?, weight_balcony_storage = ?, weight_portable_power = ?, updated_at = ?
         WHERE singleton_id = 1`
      )
        .bind(vw.EBIKE, vw.BALCONY_STORAGE, vw.PORTABLE_POWER, effectiveNowIso)
        .run()
        .catch(() => null);
    }

    return jsonNoCookie(
      {
        ok: true,
        action: "commit_coo_decision",
        committed: commitRes.committed,
        status: commitRes.status,
        decision_id: commitRes.decisionId,
        applied_diff: commitRes.appliedDiff,
        config: commitRes.config,
        ...(commitRes.reason ? { reason: commitRes.reason } : {}),
      },
      200
    );
  }

  if (action === "undo_coo_decision") {
    const decisionId =
      typeof (obj.decision_id ?? obj.decisionId) === "string" &&
      String(obj.decision_id ?? obj.decisionId).trim()
        ? String(obj.decision_id ?? obj.decisionId).trim()
        : null;

    const undoRes = await undoCooConfigMutation(env.DB_EU, {
      decisionId,
      nowIso,
      actor: "api_coo_undo",
      kv: env.KV_LICENSES,
    });

    if (undoRes.restoredKeys.includes("vertical_quota_weights")) {
      const vw = undoRes.config.vertical_quota_weights;
      await getOrInitAutonomyState(env.DB_EU, env, nowIso);
      await env.DB_EU.prepare(
        `UPDATE gtm_autonomy_state
         SET weight_ebike = ?, weight_balcony_storage = ?, weight_portable_power = ?, updated_at = ?
         WHERE singleton_id = 1`
      )
        .bind(vw.EBIKE, vw.BALCONY_STORAGE, vw.PORTABLE_POWER, nowIso)
        .run()
        .catch(() => null);
    }

    return jsonNoCookie(
      {
        ok: true,
        action: "undo_coo_decision",
        restored: undoRes.restored,
        restored_keys: undoRes.restoredKeys,
        restored_diff: undoRes.restoredDiff,
        config: undoRes.config,
      },
      200
    );
  }

  if (action === "upsert_community_radar") {
    const rawThreads = Array.isArray(obj.threads) ? obj.threads : [];
    const allowedCategories = new Set([
      "EU_BATTERY_DPP",
      "BFSG_OVERLAY",
      "AI_SHOPPING_GEO",
    ]);
    let upserted = 0;
    let rejectedNegativeIcp = 0;

    for (const item of rawThreads.slice(0, 100)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const threadId = String(rec.thread_id ?? "").trim();
      const title = String(rec.title ?? "").trim();
      const urlStr = String(rec.url ?? "").trim();
      const subredditOrSite = String(rec.subreddit_or_site ?? "community").trim();
      const draftHint = String(rec.draft_reply_hint ?? "").trim();
      if (!threadId || !title || !urlStr || !draftHint) continue;

      if (
        checkGtmNegativeIcp(title).outOfScope ||
        checkGtmNegativeIcp(urlStr).outOfScope ||
        checkGtmNegativeIcp(subredditOrSite).outOfScope
      ) {
        rejectedNegativeIcp += 1;
        continue;
      }

      const source = rec.source === "SERP_FORUM" ? "SERP_FORUM" : "REDDIT_RSS";
      const rawCat = String(rec.intent_category ?? "EU_BATTERY_DPP");
      const category = allowedCategories.has(rawCat) ? rawCat : "EU_BATTERY_DPP";
      const score = Math.max(
        0,
        Math.min(100, Math.round(Number(rec.intent_score ?? 50) || 50))
      );
      const discoveredAt =
        typeof rec.discovered_at === "string" && rec.discovered_at.trim()
          ? rec.discovered_at.trim()
          : nowIso;

      await env.DB_EU.prepare(
        `INSERT INTO gtm_community_radar (
          thread_id, source, subreddit_or_site, title, url,
          intent_category, intent_score, draft_reply_hint, surfaced_in_digest, discovered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(thread_id) DO UPDATE SET
          title = excluded.title,
          url = excluded.url,
          intent_category = excluded.intent_category,
          intent_score = excluded.intent_score,
          draft_reply_hint = excluded.draft_reply_hint`
      )
        .bind(
          threadId,
          source,
          subredditOrSite,
          title,
          urlStr,
          category,
          score,
          draftHint,
          discoveredAt
        )
        .run();
      upserted += 1;
    }

    return jsonNoCookie(
      {
        ok: true,
        action: "upsert_community_radar",
        upserted,
        rejected_negative_icp: rejectedNegativeIcp,
      },
      200
    );
  }

  if (action === "mark_community_surfaced") {
    const rawIds = Array.isArray(obj.thread_ids ?? obj.threadIds)
      ? ((obj.thread_ids ?? obj.threadIds) as unknown[])
      : [];
    let updated = 0;
    for (const rawId of rawIds.slice(0, 50)) {
      const id = String(rawId ?? "").trim();
      if (!id) continue;
      const res = await env.DB_EU.prepare(
        "UPDATE gtm_community_radar SET surfaced_in_digest = 1 WHERE thread_id = ?"
      )
        .bind(id)
        .run()
        .catch(() => null);
      if (res?.success) {
        updated += Number(res.meta?.changes ?? 1);
      }
    }

    return jsonNoCookie(
      {
        ok: true,
        action: "mark_community_surfaced",
        updated,
      },
      200
    );
  }

  if (action === "log_waf_sync") {
    const rawLogs = Array.isArray(obj.logs) ? (obj.logs as unknown[]) : [];
    const nowIso = new Date().toISOString();
    let inserted = 0;

    for (const item of rawLogs.slice(0, 20)) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const syncId =
        typeof row.sync_id === "string" && row.sync_id.trim()
          ? row.sync_id.trim().slice(0, 128)
          : `waf_${crypto.randomUUID()}`;
      const zoneName =
        typeof row.zone_name === "string" && row.zone_name.trim()
          ? row.zone_name.trim().slice(0, 128)
          : "unknown_zone";
      const rulesetId =
        typeof row.ruleset_id === "string" && row.ruleset_id.trim()
          ? row.ruleset_id.trim().slice(0, 128)
          : null;
      const preservedRuleCount = Math.max(
        0,
        Math.round(Number(row.preserved_rule_count ?? 0) || 0)
      );
      const cidrCount = Math.max(0, Math.round(Number(row.cidr_count ?? 0) || 0));
      const probeStatus =
        typeof row.probe_status === "string" && row.probe_status.trim()
          ? row.probe_status.trim().slice(0, 128)
          : "OK";
      const backupSha256 =
        typeof row.backup_sha256 === "string" && row.backup_sha256.trim()
          ? row.backup_sha256.trim().slice(0, 128)
          : "0".repeat(64);
      const createdAt =
        typeof row.created_at === "string" && row.created_at.trim()
          ? row.created_at.trim()
          : nowIso;

      await env.DB_EU.prepare(
        `INSERT OR REPLACE INTO edge_waf_sync_logs (
           sync_id,
           zone_name,
           ruleset_id,
           preserved_rule_count,
           cidr_count,
           probe_status,
           backup_sha256,
           created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          syncId,
          zoneName,
          rulesetId,
          preservedRuleCount,
          cidrCount,
          probeStatus,
          backupSha256,
          createdAt
        )
        .run();
      inserted += 1;
    }

    return jsonNoCookie(
      {
        ok: true,
        action: "log_waf_sync",
        inserted,
      },
      200
    );
  }

  if (action === "seed_programmatic_seo") {
    const nowIso = new Date().toISOString();
    const seeded = await seedProgrammaticSeoPagesInDb(env.DB_EU, nowIso);
    return jsonNoCookie(
      {
        ok: true,
        action: "seed_programmatic_seo",
        ...seeded,
      },
      200
    );
  }

  if (action === "log_mcp_registry_release") {
    const rel =
      obj.release && typeof obj.release === "object"
        ? (obj.release as Record<string, unknown>)
        : obj;
    const version = String(rel.version ?? "").trim().slice(0, 64);
    const serverName =
      String(rel.server_name ?? rel.serverName ?? "io.github.f-tiger/siteready-ai")
        .trim()
        .slice(0, 128);
    const toolsHash = String(rel.tools_hash ?? rel.toolsHash ?? "0".repeat(64))
      .trim()
      .slice(0, 128);
    const registryStatus = String(
      rel.registry_status ?? rel.registryStatus ?? "PUBLISHED"
    )
      .trim()
      .slice(0, 64);
    const publishedAt =
      typeof rel.published_at === "string" && rel.published_at.trim()
        ? rel.published_at.trim()
        : new Date().toISOString();

    if (!version) {
      return jsonNoCookie(
        { error: "version is required for log_mcp_registry_release", code: "MISSING_VERSION" },
        400
      );
    }

    await env.DB_EU.prepare(
      `INSERT OR REPLACE INTO mcp_registry_releases (
         version,
         server_name,
         tools_hash,
         registry_status,
         published_at
       ) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(version, serverName, toolsHash, registryStatus, publishedAt)
      .run();

    return jsonNoCookie({ ok: true, action: "log_mcp_registry_release", version }, 200);
  }

  if (action === "log_gsc_automation") {
    const rawLogs = Array.isArray(obj.logs) ? (obj.logs as unknown[]) : [];
    const fallbackIso = new Date().toISOString();
    let inserted = 0;

    for (const item of rawLogs.slice(0, 30)) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const logId =
        typeof row.log_id === "string" && row.log_id.trim()
          ? row.log_id.trim().slice(0, 128)
          : `gsc_${crypto.randomUUID()}`;
      const propertyId = String(row.property_id ?? "unknown_property").trim().slice(0, 256);
      const sitemapUrl = String(row.sitemap_url ?? "").trim().slice(0, 512);
      const ownershipVerified = Number(row.ownership_verified ?? 0) ? 1 : 0;
      const submitStatus = String(row.submit_status ?? "OK").trim().slice(0, 128);
      const indexedPassCount = Math.max(
        0,
        Math.round(Number(row.indexed_urls_pass_count ?? 0) || 0)
      );
      const inspectionSummaryJson =
        typeof row.inspection_summary_json === "string"
          ? row.inspection_summary_json
          : JSON.stringify(row.inspection_summary_json ?? {});
      const createdAt =
        typeof row.created_at === "string" && row.created_at.trim()
          ? row.created_at.trim()
          : fallbackIso;

      await env.DB_EU.prepare(
        `INSERT OR REPLACE INTO gsc_automation_logs (
           log_id,
           property_id,
           sitemap_url,
           ownership_verified,
           submit_status,
           indexed_urls_pass_count,
           inspection_summary_json,
           created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          logId,
          propertyId,
          sitemapUrl,
          ownershipVerified,
          submitStatus,
          indexedPassCount,
          inspectionSummaryJson,
          createdAt
        )
        .run();
      inserted += 1;
    }

    return jsonNoCookie({ ok: true, action: "log_gsc_automation", inserted }, 200);
  }

  if (action === "log_seo_forensics") {
    const runObj =
      obj.run && typeof obj.run === "object" ? (obj.run as Record<string, unknown>) : obj;
    const runId =
      typeof runObj.run_id === "string" && runObj.run_id.trim()
        ? runObj.run_id.trim().slice(0, 128)
        : `forensic_${crypto.randomUUID()}`;
    const robotsEdgeClean = Number(runObj.robots_edge_clean ?? 0) ? 1 : 0;
    const mcpHtmlBridgeOk = Number(runObj.mcp_html_bridge_ok ?? 0) ? 1 : 0;
    const sitemapUrlsCount = Math.max(
      0,
      Math.round(Number(runObj.sitemap_urls_count ?? 0) || 0)
    );
    const cfManagedRobotsHijack = Number(runObj.cf_managed_robots_hijack ?? 0) ? 1 : 0;
    const findingsJson =
      typeof runObj.findings_json === "string"
        ? runObj.findings_json
        : JSON.stringify(runObj.findings_json ?? {});
    const createdAt =
      typeof runObj.created_at === "string" && runObj.created_at.trim()
        ? runObj.created_at.trim()
        : new Date().toISOString();

    await env.DB_EU.prepare(
      `INSERT OR REPLACE INTO seo_forensic_runs (
         run_id,
         robots_edge_clean,
         mcp_html_bridge_ok,
         sitemap_urls_count,
         cf_managed_robots_hijack,
         findings_json,
         created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        runId,
        robotsEdgeClean,
        mcpHtmlBridgeOk,
        sitemapUrlsCount,
        cfManagedRobotsHijack,
        findingsJson,
        createdAt
      )
      .run();

    return jsonNoCookie({ ok: true, action: "log_seo_forensics", run_id: runId }, 200);
  }

  if (action === "upsert_litigation_audits") {
    const rawAudits = Array.isArray(obj.audits)
      ? (obj.audits as unknown[])
      : obj.audit && typeof obj.audit === "object"
        ? [obj.audit]
        : [];
    const fallbackIso = new Date().toISOString();
    let upserted = 0;

    for (const item of rawAudits.slice(0, 100)) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const domain = normalizeDomainSlug(String(row.domain ?? ""));
      if (!domain || checkGtmNegativeIcp(domain).outOfScope) continue;

      const bfsgJson =
        typeof row.bfsg_sec14_annex3_missing_fields_json === "string"
          ? row.bfsg_sec14_annex3_missing_fields_json
          : JSON.stringify(row.bfsg_sec14_annex3_missing_fields ?? []);
      const pdfJson =
        typeof row.untagged_pdf_urls_json === "string"
          ? row.untagged_pdf_urls_json
          : JSON.stringify(row.untagged_pdf_urls ?? []);
      const reflowFlag = Number(row.reflow_320px_overflow ?? 0) ? 1 : 0;
      const cookieTrapFlag = Number(row.cookie_modal_focus_trap ?? 0) ? 1 : 0;
      const vdeJson =
        typeof row.vde_4105_plug_play_risk_claims_json === "string"
          ? row.vde_4105_plug_play_risk_claims_json
          : JSON.stringify(row.vde_4105_plug_play_risk_claims ?? []);
      const evidenceSha256 =
        typeof row.evidence_sha256 === "string" && row.evidence_sha256.trim()
          ? row.evidence_sha256.trim().slice(0, 128)
          : "0".repeat(64);
      const auditedAt =
        typeof row.audited_at === "string" && row.audited_at.trim()
          ? row.audited_at.trim()
          : fallbackIso;

      await env.DB_EU.prepare(
        `INSERT INTO storefront_litigation_audits (
           domain,
           bfsg_sec14_annex3_missing_fields_json,
           untagged_pdf_urls_json,
           reflow_320px_overflow,
           cookie_modal_focus_trap,
           vde_4105_plug_play_risk_claims_json,
           evidence_sha256,
           audited_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           bfsg_sec14_annex3_missing_fields_json = excluded.bfsg_sec14_annex3_missing_fields_json,
           untagged_pdf_urls_json = excluded.untagged_pdf_urls_json,
           reflow_320px_overflow = excluded.reflow_320px_overflow,
           cookie_modal_focus_trap = excluded.cookie_modal_focus_trap,
           vde_4105_plug_play_risk_claims_json = excluded.vde_4105_plug_play_risk_claims_json,
           evidence_sha256 = excluded.evidence_sha256,
           audited_at = excluded.audited_at`
      )
        .bind(
          domain,
          bfsgJson,
          pdfJson,
          reflowFlag,
          cookieTrapFlag,
          vdeJson,
          evidenceSha256,
          auditedAt
        )
        .run();
      upserted += 1;
    }

    return jsonNoCookie({ ok: true, action: "upsert_litigation_audits", upserted }, 200);
  }

  return jsonNoCookie(
    {
      error: `Unsupported telemetry action "${action}".`,
      code: "UNSUPPORTED_TELEMETRY_ACTION",
    },
    400
  );
}

export async function POST(req: Request): Promise<Response> {
  return handleGtmTelemetryPost(req);
}

export async function GET(req: Request): Promise<Response> {
  return handleGtmTelemetryGet(req);
}
