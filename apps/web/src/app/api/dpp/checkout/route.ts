import { NextResponse } from "next/server";
import { CreemApiError } from "@/lib/creem";
import {
  DppCheckoutError,
  createDppCreemCheckoutSession,
} from "@/lib/billing/dpp-creem-handler";

/**
 * POST /api/dpp/checkout
 *
 * Creates a server-side Creem checkout session (`POST /v1/checkouts` via `x-api-key`,
 * or deterministic signed mock checkout URL in non-production mock mode) for the 5
 * EU Battery DPP SKUs:
 * - LOCK_79 ($79 one-time Pre-Shipment CMYK K100 QR Lock)
 * - SINGLE_499 ($499/yr 1 battery line)
 * - SINGLE_UPGRADE_420 ($420/yr net upgrade — requires unredeemed LOCK_79 licenseKey)
 * - PRO_1499 ($1,499/yr Multi-SKU Pro + EcoBack DE channel perk)
 * - PRO_UPGRADE_1420 ($1,420/yr net upgrade — requires unredeemed LOCK_79 licenseKey)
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

  try {
    const session = await createDppCreemCheckoutSession(rawBody);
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
