import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  isBpjAutoProductId,
  resolveBpjTier,
} from "@/app/api/internal/bpj-creem-verify/handler";
import {
  type DppCreemWebhookEvent,
  handleDppCreemWebhook,
  isDppCreemProductId,
  isDppSkuCode,
} from "@/lib/billing/dpp-creem-handler";
import { getCreemMode, verifyCreemWebhookSignature } from "@/lib/creem";
import { type DppCloudflareEnv, resolveDppEnv } from "@/lib/dpp/runtime";
import { getPlan, isPlanTier, resolveTierFromProductId } from "@/lib/pricing";
import {
  recordEdgeFunnelEvent,
  sendSiteReadyGa4MpPurchase,
} from "@/lib/telemetry/edge-funnel-classifier";
import {
  classifyChannelOrigin,
  classifyCohortBucket,
} from "@/lib/telemetry/siteready-analytics";

/** Creem events are small JSON documents; anything larger is rejected before HMAC work. */
const MAX_WEBHOOK_BYTES = 256 * 1024;

interface CreemWebhookEvent {
  id: string;
  eventType: string;
  created_at?: number;
  object?: {
    id?: string;
    object?: string;
    request_id?: string;
    status?: string;
    mode?: string;
    product?: string | { id?: string };
    order?: { id?: string; product?: string; amount_paid?: number; currency?: string };
    license_keys?: Array<{ id?: string; product_id?: string }>;
    metadata?: Record<string, string>;
  };
}

function isWebhookEvent(value: unknown): value is CreemWebhookEvent {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    v.id.length > 0 &&
    typeof v.eventType === "string" &&
    v.eventType.length > 0
  );
}

/**
 * Stateless Creem webhook handler + First-Party Edge Funnel & GA4 Measurement Protocol Bridge.
 * Verifies raw body HMAC-SHA256 signature against creem-signature header
 * using CREEM_WEBHOOK_SECRET before parsing JSON. Verification is mandatory in
 * every mode (live, test AND non-production mock) — there is no bypass.
 */
export async function handleCreemWebhookPost(
  req: Request,
  deps?: {
    env?: Partial<DppCloudflareEnv>;
    fetchFn?: typeof fetch;
  }
) {
  let cfEnv: Record<string, string | undefined> | undefined;
  if (deps?.env) {
    cfEnv = deps.env as unknown as Record<string, string | undefined>;
  } else {
    try {
      const ctx = await getCloudflareContext({ async: true });
      cfEnv = ctx.env as unknown as Record<string, string | undefined>;
    } catch {
      cfEnv = undefined;
    }
  }
  const cfSecret =
    typeof cfEnv?.CREEM_WEBHOOK_SECRET === "string"
      ? cfEnv.CREEM_WEBHOOK_SECRET.trim()
      : "";
  const envSecret = process.env.CREEM_WEBHOOK_SECRET?.trim() ?? "";
  const secret = cfSecret || envSecret || undefined;
  if (!secret) {
    return NextResponse.json(
      { error: "Server misconfiguration: CREEM_WEBHOOK_SECRET is not set." },
      { status: 500 }
    );
  }

  const declaredLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BYTES) {
    return NextResponse.json({ error: "Webhook payload too large." }, { status: 413 });
  }

  const signature = req.headers.get("creem-signature");
  const rawBody = await req.text();

  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
    return NextResponse.json({ error: "Webhook payload too large." }, { status: 413 });
  }

  if (!verifyCreemWebhookSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload." }, { status: 400 });
  }

  if (!isWebhookEvent(parsed)) {
    return NextResponse.json(
      { error: "Webhook payload is missing required id/eventType fields." },
      { status: 400 }
    );
  }
  const event = parsed;
  const mode = getCreemMode(cfEnv ?? process.env);

  const productId =
    typeof event.object?.product === "string"
      ? event.object.product
      : (event.object?.product?.id ?? event.object?.order?.product);

  // Delegate EU Battery DPP 5-SKU events (`CREEM_SKU_*` or `metadata.dpp_sku`) cleanly
  if (
    isDppCreemProductId(productId, cfEnv ?? process.env) ||
    isDppSkuCode(event.object?.metadata?.dpp_sku)
  ) {
    const dppResult = await handleDppCreemWebhook(
      event as unknown as DppCreemWebhookEvent,
      cfEnv as unknown as Partial<DppCloudflareEnv> | undefined,
      deps?.fetchFn ? { fetchFn: deps.fetchFn } : undefined
    );
    return NextResponse.json(
      { received: dppResult.ok, eventId: event.id, dpp: dppResult },
      { status: dppResult.status }
    );
  }

  // Delegate BaiPiaoJi autonomous $29/$79 vendor placements so they auto-publish on baipiaoji.com
  // without polluting SiteReady GA4 or SiteReady funnel telemetry.
  const bpjBridgeSecret =
    cfEnv?.BPJ_AUTO_FULFILL_SECRET?.trim() ||
    process.env.BPJ_AUTO_FULFILL_SECRET?.trim() ||
    "";
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;

  if (isBpjAutoProductId(productId)) {
    let forwarded = false;
    if (bpjBridgeSecret && typeof fetchFn === "function") {
      try {
        const fwdRes = await fetchFn("https://baipiaoji.com/api/vendor-auto-fulfill", {
          method: "POST",
          headers: {
            authorization: `Bearer ${bpjBridgeSecret}`,
            "content-type": "application/json",
            "user-agent": "FleetAnalyticsProbe/1.0 SiteReady-CreemForwarder/1.0",
          },
          body: JSON.stringify({
            action:
              event.eventType === "refund.created" || event.eventType === "dispute.created"
                ? "revoke"
                : "fulfill",
            event_id: event.id,
            event_type: event.eventType,
            product_id: productId,
            tier: resolveBpjTier(productId),
            object: event.object ?? {},
          }),
        });
        forwarded = fwdRes.ok;
      } catch {
        forwarded = false;
      }
    }
    return NextResponse.json(
      {
        received: true,
        eventId: event.id,
        routedTo: "baipiaoji_auto_fulfill",
        forwarded,
      },
      { status: 200 }
    );
  }

  const tier = resolveTierFromProductId(productId) ?? event.object?.metadata?.tier ?? null;

  switch (event.eventType) {
    case "checkout.completed": {
      console.info(
        JSON.stringify({
          level: "info",
          source: "creem-webhook",
          mode,
          eventId: event.id,
          eventType: event.eventType,
          checkoutId: event.object?.id,
          requestId: event.object?.request_id,
          orderId: event.object?.order?.id,
          productId,
          tier,
          licenseKeysIssued: event.object?.license_keys?.length ?? 0,
          targetUrl: event.object?.metadata?.targetUrl,
        })
      );

      // Persist first-party `sr_purchase_paid` and asynchronously report standard GA4 `purchase`
      // when `NEXT_PUBLIC_SITEREADY_GA_ID` and `GA4_MP_API_SECRET` are configured.
      const plan = isPlanTier(tier) ? getPlan(tier) : null;
      const paidUsd =
        plan?.priceUsd ??
        (typeof event.object?.order?.amount_paid === "number"
          ? event.object.order.amount_paid / 100
          : 9.9);
      const skuCode = plan?.tier ?? tier ?? "starter";
      const meta = event.object?.metadata ?? {};
      let targetHostname: string | null = null;
      if (meta.targetUrl) {
        try {
          targetHostname = new URL(meta.targetUrl).hostname;
        } catch {
          targetHostname = null;
        }
      }

      const cohortBucket = classifyCohortBucket({
        pathname: meta.landing_path ?? "/pricing",
        auditedDomain: targetHostname,
        explicitCohort: meta.cohort_bucket ?? null,
      });
      const channelOrigin = classifyChannelOrigin({
        pathname: meta.landing_path ?? "/pricing",
        search: meta.utm_source
          ? `utm_source=${encodeURIComponent(meta.utm_source)}&utm_medium=${encodeURIComponent(
              meta.utm_medium ?? ""
            )}&utm_campaign=${encodeURIComponent(meta.utm_campaign ?? "")}`
          : "",
      });

      try {
        const dppEnv = await resolveDppEnv(
          cfEnv as unknown as Partial<DppCloudflareEnv> | undefined
        );
        await recordEdgeFunnelEvent(dppEnv.DB_EU, {
          eventName: "sr_purchase_paid",
          auditedDomain: targetHostname,
          cohortBucket,
          channelOrigin,
          tierUsd: paidUsd,
          skuCode,
          utmSource: meta.utm_source ?? null,
          utmMedium: meta.utm_medium ?? null,
          utmCampaign: meta.utm_campaign ?? null,
          utmContent: meta.utm_content ?? null,
          forceTrafficClass: "human_icp_buyer",
          dedupeKey: `creem_paid:${event.id}`,
        }).catch(() => null);
      } catch {
        // Non-blocking in pure stateless environments
      }

      const dedicatedGaId =
        cfEnv?.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
        process.env.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
        "";
      const mpApiSecret =
        cfEnv?.GA4_MP_API_SECRET?.trim() ||
        process.env.GA4_MP_API_SECRET?.trim() ||
        "";

      if (dedicatedGaId && mpApiSecret) {
        const transactionId =
          event.object?.order?.id?.trim() ||
          event.object?.id?.trim() ||
          event.id;
        await sendSiteReadyGa4MpPurchase({
          env: {
            ...cfEnv,
            NEXT_PUBLIC_SITEREADY_GA_ID: dedicatedGaId,
            GA4_MP_API_SECRET: mpApiSecret,
          },
          transactionId,
          valueUsd: paidUsd,
          skuCode,
          itemName: plan?.name ?? `SiteReady ${skuCode}`,
          itemId: productId ?? `siteready_${skuCode}`,
          cohortBucket,
          channelOrigin,
          icpGate: "QUALIFIED",
          fetchFn: deps?.fetchFn,
        }).catch(() => null);
      }
      break;
    }
    case "refund.created":
    case "dispute.created": {
      // Stateless: signed unlock cookies expire within 24h. License keys can be
      // disabled in the Creem dashboard; our activate/validate calls honor that status.
      console.warn(
        JSON.stringify({
          level: "warn",
          source: "creem-webhook",
          mode,
          eventId: event.id,
          eventType: event.eventType,
          objectId: event.object?.id,
          productId,
          tier,
        })
      );
      // Refund/dispute payloads may omit `product` at top level; forward non-blocking revoke check to BPJ.
      if (bpjBridgeSecret && typeof fetchFn === "function") {
        await fetchFn("https://baipiaoji.com/api/vendor-auto-fulfill", {
          method: "POST",
          headers: {
            authorization: `Bearer ${bpjBridgeSecret}`,
            "content-type": "application/json",
            "user-agent": "FleetAnalyticsProbe/1.0 SiteReady-CreemForwarder/1.0",
          },
          body: JSON.stringify({
            action: "revoke",
            event_id: event.id,
            event_type: event.eventType,
            object: event.object ?? {},
          }),
        }).catch(() => null);
      }
      break;
    }
    default: {
      console.info(
        JSON.stringify({
          level: "info",
          source: "creem-webhook",
          mode,
          eventId: event.id,
          eventType: event.eventType,
        })
      );
    }
  }

  return NextResponse.json({ received: true, eventId: event.id }, { status: 200 });
}
