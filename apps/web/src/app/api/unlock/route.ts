import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { UrlGuardError, runSiteAudit } from "@siteready/core-audit";
import { retrieveCreemCheckout } from "@/lib/creem";
import {
  UNLOCK_COOKIE_NAME,
  getUnlockTokenSecret,
  signUnlockToken,
  verifyUnlockToken,
} from "@/lib/unlock-token";

const UnlockRequestSchema = z.object({
  checkoutId: z.string().trim().min(1).optional(),
});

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
  let shouldSetCookie = false;

  // 1. Check existing signed stateless unlock cookie first (unless a new checkoutId is supplied)
  const cookieStore = await cookies();
  const existingCookie = cookieStore.get(UNLOCK_COOKIE_NAME)?.value;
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

      const expectedProductId = process.env.CREEM_PRODUCT_ID?.trim();
      const checkoutProductId =
        typeof checkout.product === "string" ? checkout.product : checkout.product?.id;
      if (expectedProductId && checkoutProductId && checkoutProductId !== expectedProductId) {
        return NextResponse.json(
          { error: "Checkout product does not match expected SiteReady AI report product." },
          { status: 403 }
        );
      }

      const targetUrl = checkout.metadata?.targetUrl;
      if (!targetUrl) {
        return NextResponse.json(
          { error: "Completed checkout is missing metadata.targetUrl." },
          { status: 422 }
        );
      }

      verifiedTargetUrl = targetUrl;
      verifiedCheckoutId = checkout.id;
      shouldSetCookie = true;
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error ? err.message : "Unable to verify checkout with Creem.",
        },
        { status: 502 }
      );
    }
  }

  try {
    const report = await runSiteAudit(verifiedTargetUrl);
    const response = NextResponse.json(
      {
        unlocked: true,
        checkoutId: verifiedCheckoutId,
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
