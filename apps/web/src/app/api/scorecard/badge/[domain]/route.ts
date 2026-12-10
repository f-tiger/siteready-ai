import { NextResponse } from "next/server";
import { z } from "zod";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { resolveDppEnv } from "@/lib/dpp/runtime";

const VALID_DOMAIN_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const BadgeSnapshotRecordSchema = z
  .object({
    baseline_hash: z.string().min(1).optional(),
    baselineHash: z.string().min(1).optional(),
    latest_weekly_hash: z.string().min(1).optional(),
    latestWeeklyHash: z.string().min(1).optional(),
    latest_hash: z.string().min(1).optional(),
    current_hash: z.string().min(1).optional(),
    verified_at: z.string().min(1).optional(),
    verifiedAt: z.string().min(1).optional(),
    verified_date: z.string().min(1).optional(),
    passed_checks: z.number().int().nonnegative().optional(),
    total_checks: z.number().int().positive().optional(),
  })
  .passthrough();

type BadgeState = "verified" | "structure_changed" | "unverified" | "invalid_domain";

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeBadgeDomain(rawDomain: string): string | null {
  let decoded = rawDomain;
  try {
    decoded = decodeURIComponent(rawDomain);
  } catch {
    return null;
  }
  const cleaned = decoded.trim().toLowerCase().replace(/\.$/, "");
  if (!cleaned || !VALID_DOMAIN_RE.test(cleaned)) {
    return null;
  }
  if (
    cleaned === "localhost" ||
    cleaned.endsWith(".localhost") ||
    cleaned.endsWith(".local") ||
    cleaned.endsWith(".internal")
  ) {
    return null;
  }
  return cleaned;
}

function formatIsoDate(rawDate: string | undefined): string {
  if (!rawDate) {
    return new Date().toISOString().slice(0, 10);
  }
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function wantsJsonFormat(req: Request): boolean {
  const { searchParams } = new URL(req.url);
  const format = searchParams.get("format")?.trim().toLowerCase();
  if (format === "json") return true;
  if (format === "svg") return false;
  const accept = (req.headers.get("accept") ?? "").toLowerCase();
  return accept.includes("application/json") && !accept.includes("image/svg+xml");
}

function renderDynamicEaaBadgeSvg(params: {
  domainLabel: string;
  statusText: string;
  colorHex: string;
}): string {
  const leftLabel = "SiteReady EAA";
  const safeLeft = escapeXml(leftLabel);
  const safeRight = escapeXml(params.statusText);
  const safeAria = escapeXml(`${leftLabel} (${params.domainLabel}): ${params.statusText}`);

  const leftWidth = 96;
  const rightWidth = Math.max(220, Math.round(params.statusText.length * 6.4) + 22);
  const totalWidth = leftWidth + rightWidth;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="22" role="img" aria-label="${safeAria}">
  <title>${safeAria}</title>
  <linearGradient id="eaa-bg" x2="0" y2="100%">
    <stop offset="0" stop-color="#ffffff" stop-opacity=".08"/>
    <stop offset="1" stop-opacity=".14"/>
  </linearGradient>
  <clipPath id="eaa-clip">
    <rect width="${totalWidth}" height="22" rx="4" fill="#ffffff"/>
  </clipPath>
  <g clip-path="url(#eaa-clip)">
    <rect width="${leftWidth}" height="22" fill="#0f172a"/>
    <rect x="${leftWidth}" width="${rightWidth}" height="22" fill="${params.colorHex}"/>
    <rect width="${totalWidth}" height="22" fill="url(#eaa-bg)"/>
  </g>
  <g fill="#ffffff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${Math.round(leftWidth / 2)}" y="15" fill="#e2e8f0">${safeLeft}</text>
    <text x="${leftWidth + Math.round(rightWidth / 2)}" y="15" font-weight="bold">${safeRight}</text>
  </g>
</svg>`;
}

/**
 * GET /api/scorecard/badge/[domain]
 *
 * Timestamped Dynamic EAA / BFSG Accessibility Baseline Badge.
 * Compares verified baseline DOM structure hash against latest weekly scan hash in `KV_LICENSES`
 * (`badge_scan:{domain}`), automatically flipping to amber warning when structure drifts.
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ domain: string }> }
): Promise<Response> {
  const { domain: rawDomain } = await context.params;
  const jsonRequested = wantsJsonFormat(req);
  const normalizedDomain = normalizeBadgeDomain(rawDomain ?? "");

  if (!normalizedDomain) {
    const statusText = "Invalid Domain";
    if (jsonRequested) {
      return NextResponse.json(
        {
          error: "Invalid public domain parameter.",
          state: "invalid_domain" satisfies BadgeState,
          badge_text: statusText,
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    return new Response(
      renderDynamicEaaBadgeSvg({
        domainLabel: "invalid",
        statusText,
        colorHex: "#475569",
      }),
      {
        status: 400,
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "no-store",
        },
      }
    );
  }

  const env = await resolveDppEnv();
  const { searchParams } = new URL(req.url);
  const queryLatestHash = searchParams.get("latest_hash")?.trim() || undefined;
  const queryBaselineHash = searchParams.get("baseline_hash")?.trim() || undefined;
  const queryVerifiedDate = searchParams.get("verified_date")?.trim() || undefined;

  const kvRaw = await env.KV_LICENSES.get(`badge_scan:${normalizedDomain}`);
  let parsedRecord: z.infer<typeof BadgeSnapshotRecordSchema> | null = null;
  if (kvRaw) {
    try {
      const json = JSON.parse(kvRaw);
      const checked = BadgeSnapshotRecordSchema.safeParse(json);
      if (checked.success) {
        parsedRecord = checked.data;
      }
    } catch {
      parsedRecord = null;
    }
  }

  const baselineHash =
    parsedRecord?.baseline_hash ??
    parsedRecord?.baselineHash ??
    queryBaselineHash ??
    null;

  const latestWeeklyHash =
    queryLatestHash ??
    parsedRecord?.latest_weekly_hash ??
    parsedRecord?.latestWeeklyHash ??
    parsedRecord?.latest_hash ??
    parsedRecord?.current_hash ??
    baselineHash;

  const verifiedDate = formatIsoDate(
    parsedRecord?.verified_date ??
      parsedRecord?.verified_at ??
      parsedRecord?.verifiedAt ??
      queryVerifiedDate
  );

  let state: BadgeState;
  let statusText: string;
  let colorHex: string;
  let hashMatches: boolean | null = null;

  if (!baselineHash) {
    state = "unverified";
    statusText = "Unverified · Baseline Scan Pending";
    colorHex = "#475569"; // slate-600
  } else if (latestWeeklyHash && latestWeeklyHash !== baselineHash) {
    state = "structure_changed";
    statusText = "Structure Changed · Re-scan Pending";
    colorHex = "#d97706"; // amber-600 warning
    hashMatches = false;
  } else {
    state = "verified";
    statusText = `WCAG 2.2 AA Automated Baseline · Verified ${verifiedDate}`;
    colorHex = "#059669"; // emerald-600
    hashMatches = true;
  }

  const cacheHeader =
    state === "verified"
      ? "public, max-age=300, s-maxage=1800, stale-while-revalidate=3600"
      : "public, max-age=60, s-maxage=300";

  if (jsonRequested) {
    return NextResponse.json(
      {
        domain: normalizedDomain,
        state,
        badge_text: statusText,
        color_hex: colorHex,
        verified_date: baselineHash ? verifiedDate : null,
        baseline_hash: baselineHash,
        latest_weekly_hash: latestWeeklyHash,
        hash_matches: hashMatches,
        coverage_disclaimer: WCAG_AUTOMATED_DISCLAIMER,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": cacheHeader,
        },
      }
    );
  }

  const svg = renderDynamicEaaBadgeSvg({
    domainLabel: normalizedDomain,
    statusText,
    colorHex,
  });

  return new Response(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": cacheHeader,
    },
  });
}
