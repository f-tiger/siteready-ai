import {
  type D1DatabaseLike,
  type DppCloudflareEnv,
  resolveDppEnv,
  timingSafeStringEqual,
} from "@/lib/dpp/runtime";
import { ensureEdgeFunnelSchema } from "@/lib/telemetry/edge-funnel-classifier";

export const dynamic = "force-dynamic";

export interface FunnelPricingTierBreakdown {
  total: number;
  tier_79: number;
  tier_499: number;
  tier_1499: number;
  other: number;
}

export interface FunnelSliceMetrics {
  label: string;
  sr_audit_viewed: number;
  sr_audit_engaged: number;
  sr_pricing_cta_clicked: number;
  sr_checkout_started: number;
  sr_purchase_paid: number;
  creem_paid_usd: number;
}

export interface SiteReadyNetFunnelSummary {
  ok: true;
  window_days: number;
  start_day: string;
  end_day: string;
  generated_at: string;
  filtered_noise: {
    email_scanner_prefetch: number;
    giant_negative_icp: number;
    ci_or_internal_probe: number;
  };
  totals: {
    outreach_sent: number;
    email_gateway_prescan: number;
    sr_audit_viewed: number;
    sr_audit_engaged: number;
    sr_pricing_cta_clicked: FunnelPricingTierBreakdown;
    sr_checkout_started: number;
    sr_purchase_paid: number;
    creem_paid_usd: number;
  };
  cohorts: {
    battery_70: FunnelSliceMetrics;
    digital_30: FunnelSliceMetrics;
    plan_c_importer: FunnelSliceMetrics;
    geo_ai: FunnelSliceMetrics;
  };
  six_line_report: {
    lines: [string, string, string, string, string, string];
    text: string;
    markdown: string;
  };
}

function jsonNoCookie(body: unknown, status: number): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return new Response(JSON.stringify(body), { status, headers });
}

function makeEmptySlice(label: string): FunnelSliceMetrics {
  return {
    label,
    sr_audit_viewed: 0,
    sr_audit_engaged: 0,
    sr_pricing_cta_clicked: 0,
    sr_checkout_started: 0,
    sr_purchase_paid: 0,
    creem_paid_usd: 0,
  };
}

function classifyPricingTierKey(
  tierUsd: number | null | undefined
): "tier_79" | "tier_499" | "tier_1499" | "other" {
  if (typeof tierUsd !== "number" || !Number.isFinite(tierUsd)) return "other";
  const rounded = Math.round(tierUsd);
  if (rounded === 79) return "tier_79";
  if (rounded === 499 || rounded === 420) return "tier_499";
  if (rounded === 1499 || rounded === 1420) return "tier_1499";
  return "other";
}

function formatUsdCompact(usd: number): string {
  const clean = Math.round(usd * 100) / 100;
  return Number.isInteger(clean) ? String(clean) : clean.toFixed(2);
}

export function formatSixLineNetFunnelReport(params: {
  days: number;
  totals: SiteReadyNetFunnelSummary["totals"];
  filteredNoise: SiteReadyNetFunnelSummary["filtered_noise"];
  cohorts: SiteReadyNetFunnelSummary["cohorts"];
}): SiteReadyNetFunnelSummary["six_line_report"] {
  const { days, totals, filteredNoise, cohorts } = params;
  const p = totals.sr_pricing_cta_clicked;
  const lines: [string, string, string, string, string, string] = [
    `【SiteReady ${days}日净漏斗（已剔除沙箱/机房/巨头）】`,
    `1) 外发触达 -> 网关预扫(到信信号): ${totals.outreach_sent} -> ${totals.email_gateway_prescan} (已拦巨头:${filteredNoise.giant_negative_icp} / 探针:${filteredNoise.ci_or_internal_probe})`,
    `2) 真人审阅 -> 深度互动: ${totals.sr_audit_viewed} -> ${totals.sr_audit_engaged}`,
    `3) 定价点击($79/$499/$1499): 共 ${p.total} ($79:${p.tier_79} / $499:${p.tier_499} / $1499:${p.tier_1499}) -> 结账拉起 ${totals.sr_checkout_started}`,
    `4) Creem 实收 USD: $${formatUsdCompact(totals.creem_paid_usd)} (${totals.sr_purchase_paid} 单)`,
    `5) 四维拆分: 70%电池v4(阅${cohorts.battery_70.sr_audit_viewed}/$${formatUsdCompact(cohorts.battery_70.creem_paid_usd)}) | 30%纯数字店(阅${cohorts.digital_30.sr_audit_viewed}/$${formatUsdCompact(cohorts.digital_30.creem_paid_usd)}) | PlanC经销商(阅${cohorts.plan_c_importer.sr_audit_viewed}/$${formatUsdCompact(cohorts.plan_c_importer.creem_paid_usd)}) | GEO-AI(阅${cohorts.geo_ai.sr_audit_viewed}/$${formatUsdCompact(cohorts.geo_ai.creem_paid_usd)})`,
  ];

  const text = lines.join("\n");
  const markdown = [
    `### ${lines[0]}`,
    ...lines.slice(1).map((line) => `- ${line}`),
  ].join("\n");

  return { lines, text, markdown };
}

export async function queryEdgeFunnelSummary(
  db: D1DatabaseLike,
  options: { days?: number; nowIso?: string } = {}
): Promise<SiteReadyNetFunnelSummary> {
  const days = Math.min(
    90,
    Math.max(1, Math.trunc(Number(options.days ?? 7)) || 7)
  );
  const nowIso = options.nowIso ?? new Date().toISOString();
  const parsedNowMs = Date.parse(nowIso);
  const safeNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const endDay = new Date(safeNowMs).toISOString().slice(0, 10);
  const startMs = safeNowMs - (days - 1) * 86_400_000;
  const startDay = new Date(startMs).toISOString().slice(0, 10);
  const startDayIso = `${startDay}T00:00:00.000Z`;

  await ensureEdgeFunnelSchema(db);

  const [sentRow, noiseRes, humanRes] = await Promise.all([
    db
      .prepare(
        "SELECT COUNT(*) AS sent_cnt FROM gtm_send_queue WHERE status = 'SENT' AND sent_at >= ?"
      )
      .bind(startDayIso)
      .first<{ sent_cnt: number }>()
      .catch(() => ({ sent_cnt: 0 })),
    db
      .prepare(
        `SELECT traffic_class, COUNT(*) AS cnt
         FROM sr_edge_funnel_events
         WHERE event_day >= ? AND traffic_class != 'human_icp_buyer'
         GROUP BY traffic_class`
      )
      .bind(startDay)
      .all<{ traffic_class: string; cnt: number }>()
      .catch(() => ({ results: [] as Array<{ traffic_class: string; cnt: number }> })),
    db
      .prepare(
        `SELECT
           cohort_bucket,
           channel_origin,
           event_name,
           tier_usd,
           COUNT(*) AS cnt,
           COALESCE(SUM(CASE WHEN event_name = 'sr_purchase_paid' THEN COALESCE(tier_usd, 0) ELSE 0 END), 0) AS paid_usd
         FROM sr_edge_funnel_events
         WHERE event_day >= ?
           AND traffic_class = 'human_icp_buyer'
           AND icp_gate = 'QUALIFIED'
         GROUP BY cohort_bucket, channel_origin, event_name, tier_usd`
      )
      .bind(startDay)
      .all<{
        cohort_bucket: string;
        channel_origin: string;
        event_name: string;
        tier_usd: number | null;
        cnt: number;
        paid_usd: number;
      }>()
      .catch(() => ({
        results: [] as Array<{
          cohort_bucket: string;
          channel_origin: string;
          event_name: string;
          tier_usd: number | null;
          cnt: number;
          paid_usd: number;
        }>,
      })),
  ]);

  const filteredNoise = {
    email_scanner_prefetch: 0,
    giant_negative_icp: 0,
    ci_or_internal_probe: 0,
  };
  for (const r of noiseRes.results ?? []) {
    const cnt = Number(r.cnt ?? 0);
    if (r.traffic_class === "email_scanner_prefetch") {
      filteredNoise.email_scanner_prefetch += cnt;
    } else if (r.traffic_class === "giant_negative_icp") {
      filteredNoise.giant_negative_icp += cnt;
    } else if (r.traffic_class === "ci_or_internal_probe") {
      filteredNoise.ci_or_internal_probe += cnt;
    }
  }

  const cohorts = {
    battery_70: makeEmptySlice("70% 电池 v4"),
    digital_30: makeEmptySlice("30% 纯数字店"),
    plan_c_importer: makeEmptySlice("Plan C 经销商"),
    geo_ai: makeEmptySlice("GEO AI"),
  };

  const pricingBreakdown: FunnelPricingTierBreakdown = {
    total: 0,
    tier_79: 0,
    tier_499: 0,
    tier_1499: 0,
    other: 0,
  };

  const totals = {
    outreach_sent: Number(sentRow?.sent_cnt ?? 0),
    email_gateway_prescan: filteredNoise.email_scanner_prefetch,
    sr_audit_viewed: 0,
    sr_audit_engaged: 0,
    sr_pricing_cta_clicked: pricingBreakdown,
    sr_checkout_started: 0,
    sr_purchase_paid: 0,
    creem_paid_usd: 0,
  };

  for (const row of humanRes.results ?? []) {
    const cnt = Number(row.cnt ?? 0);
    const paidUsd = Math.round(Number(row.paid_usd ?? 0) * 100) / 100;

    // Orthogonal 4-slice routing (GEO_AI -> Plan C Importer -> 30% Digital -> 70% Battery v4)
    const targetSlice: FunnelSliceMetrics =
      row.channel_origin === "GEO_AI"
        ? cohorts.geo_ai
        : row.cohort_bucket === "plan_c_importer" ||
            row.channel_origin === "PLAN_C_IMPORTER"
          ? cohorts.plan_c_importer
          : row.cohort_bucket === "digital_30"
            ? cohorts.digital_30
            : cohorts.battery_70;

    switch (row.event_name) {
      case "sr_audit_viewed":
        totals.sr_audit_viewed += cnt;
        targetSlice.sr_audit_viewed += cnt;
        break;
      case "sr_audit_engaged":
        totals.sr_audit_engaged += cnt;
        targetSlice.sr_audit_engaged += cnt;
        break;
      case "sr_pricing_cta_clicked": {
        pricingBreakdown.total += cnt;
        const tierKey = classifyPricingTierKey(
          row.tier_usd !== null ? Number(row.tier_usd) : null
        );
        pricingBreakdown[tierKey] += cnt;
        targetSlice.sr_pricing_cta_clicked += cnt;
        break;
      }
      case "sr_checkout_started":
        totals.sr_checkout_started += cnt;
        targetSlice.sr_checkout_started += cnt;
        break;
      case "sr_purchase_paid":
        totals.sr_purchase_paid += cnt;
        totals.creem_paid_usd =
          Math.round((totals.creem_paid_usd + paidUsd) * 100) / 100;
        targetSlice.sr_purchase_paid += cnt;
        targetSlice.creem_paid_usd =
          Math.round((targetSlice.creem_paid_usd + paidUsd) * 100) / 100;
        break;
      default:
        break;
    }
  }

  const sixLineReport = formatSixLineNetFunnelReport({
    days,
    totals,
    filteredNoise,
    cohorts,
  });

  return {
    ok: true,
    window_days: days,
    start_day: startDay,
    end_day: endDay,
    generated_at: nowIso,
    filtered_noise: filteredNoise,
    totals,
    cohorts,
    six_line_report: sixLineReport,
  };
}

export async function handleInternalFunnelGet(
  req: Request,
  deps?: {
    env?: Partial<DppCloudflareEnv>;
    nowIso?: string;
  }
): Promise<Response> {
  const env = await resolveDppEnv(deps?.env);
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

  if (!isBearer || !candidateToken || !timingSafeStringEqual(candidateToken, expectedToken)) {
    return jsonNoCookie(
      {
        error: "Unauthorized. Valid Bearer GTM_ADMIN_TOKEN required.",
        code: "UNAUTHORIZED",
      },
      401
    );
  }

  let days = 7;
  let nowOverride = deps?.nowIso;
  try {
    const u = new URL(req.url);
    const rawDays = u.searchParams.get("days");
    if (rawDays !== null && rawDays.trim() !== "") {
      const parsed = Number.parseInt(rawDays.trim(), 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 90) {
        days = parsed;
      }
    }
    const rawNow = u.searchParams.get("now")?.trim();
    if (!nowOverride && rawNow && !Number.isNaN(Date.parse(rawNow))) {
      nowOverride = new Date(rawNow).toISOString();
    }
  } catch {
    // default 7d
  }

  const summary = await queryEdgeFunnelSummary(env.DB_EU, {
    days,
    nowIso: nowOverride,
  });

  return jsonNoCookie(summary, 200);
}
