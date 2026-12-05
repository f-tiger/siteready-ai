import { NextResponse } from "next/server";
import { z } from "zod";
import { UrlGuardError, runSiteAudit } from "@siteready/core-audit";
import { CreemApiError, retrieveCreemCheckout } from "@/lib/creem";
import { getConfiguredProductIds, getPlan, isPlanTier, resolveTierFromProductId } from "@/lib/pricing";
import {
  UNLOCK_COOKIE_NAME,
  getUnlockTokenSecret,
  readCookie,
  signUnlockToken,
  verifyUnlockToken,
} from "@/lib/unlock-token";

const UnlockRequestSchema = z.object({
  checkoutId: z.string().trim().min(1).max(4096).optional(),
});

/**
 * POST /api/unlock — stateless report unlock.
 * 1. Signed HttpOnly `siteready_unlock` cookie (24h) → re-run audit for its target URL.
 * 2. Otherwise `checkoutId` is verified server-side against Creem (x-api-key).
 *    Pro/Agency checkouts also return the issued Creem license key(s).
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
      licenseKeys = (checkout.license_keys ?? [])
        .map((lk) => lk?.key)
        .filter((k): k is string => typeof k === "string" && k.length > 0);

      verifiedCheckoutId = checkout.id;
      const targetUrl = checkout.metadata?.targetUrl;

      if (!targetUrl) {
        if (isPlanTier(tier) && getPlan(tier).licensed) {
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
        secret
      );
      response.cookies.set(UNLOCK_COOKIE_NAME, signedToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 24,
      });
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
