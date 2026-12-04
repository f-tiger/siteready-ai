import { NextResponse } from "next/server";
import { z } from "zod";
import { UrlGuardError, validateOutboundUrl } from "@siteready/core-audit";
import { createCreemCheckout } from "@/lib/creem";

const CheckoutRequestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  email: z.string().trim().email().optional(),
  discountCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,32}$/, "Invalid promo code format")
    .optional(),
});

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

  // Always validate target URL through url-guard.ts before creating checkout
  let validatedUrl: URL;
  try {
    validatedUrl = await validateOutboundUrl(parsed.data.url);
  } catch (err) {
    const message =
      err instanceof UrlGuardError ? err.message : "URL failed security validation.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  try {
    const checkout = await createCreemCheckout({
      targetUrl: validatedUrl.toString(),
      customerEmail: parsed.data.email,
      discountCode: parsed.data.discountCode,
    });

    if (!checkout.checkout_url) {
      return NextResponse.json(
        { error: "Creem API did not return a checkout_url." },
        { status: 502 }
      );
    }

    return NextResponse.json(
      {
        checkoutId: checkout.id,
        checkoutUrl: checkout.checkout_url,
      },
      { status: 200 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Unable to initialize Creem checkout.",
      },
      { status: 502 }
    );
  }
}
