import { NextResponse } from "next/server";
import { CreemApiError } from "@/lib/creem";
import {
  DppCheckoutError,
  createDppCreemCheckoutSession,
  isDppSkuCode,
} from "@/lib/billing/dpp-creem-handler";
import { normalizeUpgradeSkuAlias } from "@/lib/billing/one-click-upgrade-token";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  extractCloudflareAsnAndCountry,
  recordEdgeFunnelEvent,
} from "@/lib/telemetry/edge-funnel-classifier";

/**
 * POST /api/dpp/checkout
 *
 * Creates a server-side Creem checkout session (`POST /v1/checkouts` via `x-api-key`,
 * or deterministic signed mock checkout URL in non-production mock mode) for the 5
 * EU Battery DPP SKUs:
 * - LOCK_79 ($79 one-time Pre-Shipment CMYK K100 QR Lock; supports `lock_mode: "pre_cny"` GTIN-optional slot reservation)
 * - SINGLE_499 ($499/yr 1 battery line)
 * - SINGLE_UPGRADE_420 ($420/yr net upgrade — requires unredeemed LOCK_79 licenseKey or signed `?ut=` token; accepts `STD_UPGRADE_420` alias)
 * - PRO_1499 ($1,499/yr Multi-SKU Pro + EcoBack DE channel perk)
 * - PRO_UPGRADE_1420 ($1,420/yr net upgrade — requires unredeemed LOCK_79 licenseKey or signed `?ut=` token)
 */
export async function POST(req: Request): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body.", code: "MALFORMED_JSON" },
      { status: 400 }
    );
  }

  let normalizedBody = rawBody;
  if (rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)) {
    const rec = { ...(rawBody as Record<string, unknown>) };
    try {
      const reqUrl = new URL(req.url);
      const queryUt = reqUrl.searchParams.get("ut")?.trim();
      if (queryUt && !rec.ut && !rec.upgrade_token && !rec.upgradeToken) {
        rec.ut = queryUt;
      }
    } catch {
      // ignore relative test URLs if any
    }

    if (typeof rec.sku === "string") {
      const upgradeAlias = normalizeUpgradeSkuAlias(rec.sku);
      if (upgradeAlias) {
        rec.sku = upgradeAlias;
      }
    }

    const lockMode =
      typeof rec.lock_mode === "string"
        ? rec.lock_mode.trim()
        : typeof rec.lockMode === "string"
          ? rec.lockMode.trim()
          : "";
    if (lockMode === "pre_cny") {
      if (rec.sku === undefined || rec.sku === null || rec.sku === "") {
        rec.sku = "LOCK_79";
      } else if (typeof rec.sku === "string" && !isDppSkuCode(rec.sku)) {
        // Outreach links pass `?domain=brand.de&sku=MODEL-SKU&lock_mode=pre_cny`:
        // preserve customer model SKU in `model_sku` while billing `LOCK_79` ($79).
        if (!rec.model_sku && !rec.modelSku) {
          rec.model_sku = rec.sku.trim();
        }
        rec.sku = "LOCK_79";
      }
    }
    normalizedBody = rec;
  }

  try {
    const session = await createDppCreemCheckoutSession(normalizedBody);

    if (session.mode === "live") {
      try {
        const env = await resolveDppEnv();
        const { asn, asOrganization, countryCode } = extractCloudflareAsnAndCountry(req);
        await recordEdgeFunnelEvent(env.DB_EU, {
          eventName: "sr_checkout_started",
          method: "POST",
          headers: req.headers,
          pathname: session.metadata.landing_path ?? "/eu-battery",
          referer: req.headers.get("referer"),
          auditedDomain:
            session.metadata.lead_domain ||
            session.metadata.domain ||
            (session.metadata.custom_hostname
              ? session.metadata.custom_hostname.replace(/^id\./i, "")
              : null),
          tierUsd: session.priceUsd,
          skuCode: session.sku,
          utmSource: session.metadata.utm_source ?? null,
          utmMedium: session.metadata.utm_medium ?? null,
          utmCampaign: session.metadata.utm_campaign ?? null,
          utmContent: session.metadata.utm_content ?? null,
          countryCode,
          asn,
          asOrganization,
          explicitClick: true,
          dedupeKey: `checkout_start:${session.checkoutId}`,
        }).catch(() => null);
      } catch {
        // Strictly non-blocking if DB_EU binding is absent
      }
    }

    return NextResponse.json(
      {
        checkoutId: session.checkoutId,
        checkoutUrl: session.checkoutUrl,
        sku: session.sku,
        productId: session.productId,
        targetTier: session.targetTier,
        priceUsd: session.priceUsd,
        mode: session.mode,
        metadata: session.metadata,
        reservedSlot: session.reservedSlot ?? null,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err) {
    if (err instanceof DppCheckoutError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (err instanceof CreemApiError) {
      const status = err.status === 400 ? 400 : 502;
      return NextResponse.json(
        { error: err.message, code: "CREEM_API_ERROR" },
        { status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Unable to initialize EU Battery DPP Creem checkout.",
        code: "INTERNAL_CHECKOUT_ERROR",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
