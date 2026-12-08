import { NextResponse } from "next/server";
import { z } from "zod";
import { UrlGuardError, runSiteAudit } from "@siteready/core-audit";
import { CreemApiError, retrieveCreemCheckout } from "@/lib/creem";
import { getConfiguredProductIds, getPlan, isPlanTier, resolveTierFromProductId } from "@/lib/pricing";
import {
  STARTER_UNLOCK_WINDOW_SECONDS,
  UNLOCK_COOKIE_NAME,
  getUnlockTokenSecret,
  readCookie,
  signUnlockToken,
  verifyUnlockToken,
} from "@/lib/unlock-token";
import {
  type WebFunnelTier,
  buildBoundedWebFunnelEvent,
  emitBoundedWebFunnelTelemetry,
} from "@/lib/mcp-observability";

const UnlockRequestSchema = z.object({
  checkoutId: z.string().trim().min(1).max(4096).optional(),
});

function resolveCheckoutCreatedEpochSec(checkout: {
  created_at?: string;
  order?: { created_at?: string };
  metadata?: Record<string, string>;
}): number | null {
  const iso = checkout.created_at ?? checkout.order?.created_at;
  if (iso) {
    const ms = Date.parse(iso);
    if (Number.isFinite(ms) && ms > 0) return Math.floor(ms / 1000);
  }
  const metaSec = Number(checkout.metadata?.issuedAt);
  if (Number.isFinite(metaSec) && metaSec > 0) return Math.floor(metaSec);
  return null;
}

/**
 * POST /api/unlock — stateless report unlock.
 * 1. Signed HttpOnly `siteready_unlock` cookie (up to 48h) → re-run audit for its target URL.
 * 2. Otherwise `checkoutId` is verified server-side against Creem (x-api-key).
 *    Starter ($9.90) checkouts are strictly locked to 1 URL and a 48-hour post-checkout fix window.
 *    Pro ($29) / Agency ($99) checkouts return unlimited-rescan Creem license key(s).
 */
export async function POST(req: Request) {
  let body: unknown = {};
  try {
    const text = await req.text();
    if (text.trim()) {
      body = JSON.parse(text);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = UnlockRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid unlock request." }, { status: 400 });
  }

  let secret: string;
  try {
    secret = getUnlockTokenSecret();
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Server secret misconfigured." },
      { status: 500 }
    );
  }

  let verifiedTargetUrl: string | null = null;
  let verifiedCheckoutId: string | null = null;
  let tier: string | null = null;
  let licenseKeys: string[] = [];
  let shouldSetCookie = false;
  let cookieTtlSeconds = STARTER_UNLOCK_WINDOW_SECONDS;

  // 1. Check existing signed stateless unlock cookie first (unless a new checkoutId is supplied)
  const existingCookie = readCookie(req.headers.get("cookie"), UNLOCK_COOKIE_NAME);
  if (!parsed.data.checkoutId && existingCookie) {
    const payload = verifyUnlockToken(existingCookie, secret);
    if (payload) {
      verifiedTargetUrl = payload.targetUrl;
      verifiedCheckoutId = payload.checkoutId;
    }
  }

  // 2. Otherwise verify checkout_id directly against Creem API server-side
  if (!verifiedTargetUrl) {
    const checkoutId = parsed.data.checkoutId;
    if (!checkoutId) {
      return NextResponse.json(
        { error: "Missing checkoutId or valid unlock session." },
        { status: 401 }
      );
    }

    try {
      const checkout = await retrieveCreemCheckout({ checkoutId });
      if (checkout.status !== "completed") {
        return NextResponse.json(
          { error: `Checkout is not completed (status: ${checkout.status}).` },
          { status: 402 }
        );
      }

      const checkoutProductId =
        typeof checkout.product === "string" ? checkout.product : checkout.product?.id;
      const allowedProducts = getConfiguredProductIds();
      if (
        allowedProducts.length > 0 &&
        checkoutProductId &&
        !allowedProducts.includes(checkoutProductId)
      ) {
        return NextResponse.json(
          { error: "Checkout product does not match any SiteReady AI plan." },
          { status: 403 }
        );
      }

      const metaTier = checkout.metadata?.tier;
      tier = resolveTierFromProductId(checkoutProductId) ?? (isPlanTier(metaTier) ? metaTier : "starter");
      const isLicensedPlan = isPlanTier(tier) && getPlan(tier).licensed;
      licenseKeys = (checkout.license_keys ?? [])
        .map((lk) => lk?.key)
        .filter((k): k is string => typeof k === "string" && k.length > 0);

      verifiedCheckoutId = checkout.id;
      const targetUrl = checkout.metadata?.targetUrl;

      // Enforce 48-hour post-purchase window on single-site Starter ($9.90) checkouts
      if (!isLicensedPlan) {
        const createdSec = resolveCheckoutCreatedEpochSec(checkout);
        if (createdSec !== null) {
          const nowSec = Math.floor(Date.now() / 1000);
          const elapsed = Math.max(0, nowSec - createdSec);
          if (elapsed > STARTER_UNLOCK_WINDOW_SECONDS) {
            return NextResponse.json(
              {
                error:
                  "Starter 48-hour fix window expired. Purchase a fresh $9.90 Starter Snapshot or upgrade to Indie Pro ($29) for unlimited post-deploy re-scans across up to 5 domains.",
                code: "starter_window_expired",
                upgradeUrl: "/pricing",
              },
              { status: 403 }
            );
          }
          cookieTtlSeconds = Math.max(60, STARTER_UNLOCK_WINDOW_SECONDS - elapsed);
        }
      }

      if (!targetUrl) {
        if (isLicensedPlan) {
          // License purchase without a first URL: hand back the key(s), no audit yet.
          return NextResponse.json(
            {
              unlocked: true,
              checkoutId: verifiedCheckoutId,
              tier,
              licenseKeys,
              report: null,
              next: "/unlock",
            },
            { status: 200 }
          );
        }
        return NextResponse.json(
          { error: "Completed checkout is missing metadata.targetUrl." },
          { status: 422 }
        );
      }

      verifiedTargetUrl = targetUrl;
      shouldSetCookie = true;
    } catch (err) {
      const status = err instanceof CreemApiError && err.status === 404 ? 404 : 502;
      return NextResponse.json(
        {
          error:
            err instanceof Error ? err.message : "Unable to verify checkout with Creem.",
        },
        { status }
      );
    }
  }

  try {
    const report = await runSiteAudit(verifiedTargetUrl);
    const response = NextResponse.json(
      {
        unlocked: true,
        checkoutId: verifiedCheckoutId,
        ...(tier ? { tier } : {}),
        ...(licenseKeys.length > 0 ? { licenseKeys } : {}),
        report,
      },
      { status: 200 }
    );

    if (shouldSetCookie && verifiedCheckoutId) {
      const signedToken = signUnlockToken(
        { checkoutId: verifiedCheckoutId, targetUrl: verifiedTargetUrl },
        secret,
        { ttlSeconds: cookieTtlSeconds }
      );
      response.cookies.set(UNLOCK_COOKIE_NAME, signedToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: cookieTtlSeconds,
      });
      const boundedTier: WebFunnelTier =
        tier === "starter" || tier === "pro" || tier === "agency" ? tier : "none";
      await emitBoundedWebFunnelTelemetry(
        buildBoundedWebFunnelEvent({
          req,
          stage: "unlock_verify",
          tier: boundedTier,
          outcome: "ok",
        })
      );
    }

    return response;
  } catch (err) {
    if (err instanceof UrlGuardError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Failed to generate unlocked site audit report." },
      { status: 500 }
    );
  }
}
