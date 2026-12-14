import { NextResponse } from "next/server";
import { z } from "zod";
import { UrlGuardError, validateOutboundUrl } from "@siteready/core-audit";
import { CreemApiError, createCreemCheckout, getCreemMode } from "@/lib/creem";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import { PLAN_TIERS, getPlan, getProductIdForTier } from "@/lib/pricing";
import {
  buildBoundedWebFunnelEvent,
  emitBoundedWebFunnelTelemetry,
} from "@/lib/mcp-observability";
import {
  extractCloudflareAsnAndCountry,
  recordEdgeFunnelEvent,
} from "@/lib/telemetry/edge-funnel-classifier";

const CheckoutRequestSchema = z.object({
  tier: z.enum(PLAN_TIERS as unknown as [string, ...string[]]).default("starter"),
  url: z.string().trim().min(1).max(2048).optional(),
  email: z.string().trim().email().optional(),
  discountCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,32}$/, "Invalid promo code format")
    .optional(),
});

/**
 * POST /api/checkout — creates a Creem checkout for one of the three plans.
 * - starter ($9.90): `url` required; success → /report (single-site unlock)
 * - pro ($29) / agency ($99): `url` optional; success → /report when a URL is
 *   supplied (first domain unlocked immediately), otherwise → /unlock.
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = CheckoutRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join(", ") },
      { status: 400 }
    );
  }

  const tier = parsed.data.tier as (typeof PLAN_TIERS)[number];
  const plan = getPlan(tier);

  if (!plan.licensed && !parsed.data.url) {
    return NextResponse.json(
      { error: "A website URL is required for the Starter Fix-Pack." },
      { status: 400 }
    );
  }

  const productId = getProductIdForTier(tier);
  if (!productId) {
    return NextResponse.json(
      { error: `The ${plan.name} plan is not available yet. Please choose another plan.` },
      { status: 503 }
    );
  }

  // Always validate target URL through url-guard.ts before creating checkout
  let validatedUrl: URL | null = null;
  if (parsed.data.url) {
    try {
      validatedUrl = await validateOutboundUrl(parsed.data.url);
    } catch (err) {
      const message =
        err instanceof UrlGuardError ? err.message : "URL failed security validation.";
      return NextResponse.json({ error: message }, { status: 400 });
    }
  }

  try {
    const checkout = await createCreemCheckout({
      tier,
      productId,
      targetUrl: validatedUrl?.toString(),
      successPath: validatedUrl ? "/report" : "/unlock",
      customerEmail: parsed.data.email,
      discountCode: parsed.data.discountCode,
    });

    if (!checkout.checkout_url) {
      await emitBoundedWebFunnelTelemetry(
        buildBoundedWebFunnelEvent({
          req,
          stage: "checkout_start",
          tier,
          outcome: "upstream_error",
        })
      );
      return NextResponse.json(
        { error: "Creem API did not return a checkout_url." },
        { status: 502 }
      );
    }

    await emitBoundedWebFunnelTelemetry(
      buildBoundedWebFunnelEvent({ req, stage: "checkout_start", tier, outcome: "ok" })
    );

    if (getCreemMode() === "live") {
      try {
        const env = await resolveDppEnv();
        const { asn, asOrganization, countryCode } = extractCloudflareAsnAndCountry(req);
        await recordEdgeFunnelEvent(env.DB_EU, {
          eventName: "sr_checkout_started",
          method: "POST",
          headers: req.headers,
          pathname: "/pricing",
          referer: req.headers.get("referer"),
          auditedDomain: validatedUrl?.hostname ?? null,
          tierUsd: plan.priceUsd,
          skuCode: tier,
          countryCode,
          asn,
          asOrganization,
          explicitClick: true,
          dedupeKey: `checkout_start:${checkout.id}`,
        }).catch(() => null);
      } catch {
        // Strictly non-blocking in stateless environments without DB_EU
      }
    }

    return NextResponse.json(
      {
        checkoutId: checkout.id,
        checkoutUrl: checkout.checkout_url,
        tier,
        mode: getCreemMode(),
      },
      { status: 200 }
    );
  } catch (err) {
    const status = err instanceof CreemApiError && err.status === 400 ? 400 : 502;
    await emitBoundedWebFunnelTelemetry(
      buildBoundedWebFunnelEvent({
        req,
        stage: "checkout_start",
        tier,
        outcome: status === 400 ? "client_error" : "upstream_error",
      })
    );
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Unable to initialize Creem checkout.",
      },
      { status }
    );
  }
}
