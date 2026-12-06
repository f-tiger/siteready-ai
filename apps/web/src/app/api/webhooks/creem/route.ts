import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getCreemMode, verifyCreemWebhookSignature } from "@/lib/creem";
import { resolveTierFromProductId } from "@/lib/pricing";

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
 * Stateless Creem webhook handler.
 * Verifies raw body HMAC-SHA256 signature against creem-signature header
 * using CREEM_WEBHOOK_SECRET before parsing JSON. Verification is mandatory in
 * every mode (live, test AND non-production mock) — there is no bypass.
 * With zero databases, access is granted by the signed checkout/license
 * verification paths; webhooks provide an auditable structured log stream.
 */
export async function POST(req: Request) {
  let cfEnv: Record<string, string | undefined> | undefined;
  try {
    const ctx = await getCloudflareContext({ async: true });
    cfEnv = ctx.env as unknown as Record<string, string | undefined>;
  } catch {
    cfEnv = undefined;
  }
  const cfSecret = typeof cfEnv?.CREEM_WEBHOOK_SECRET === "string" ? cfEnv.CREEM_WEBHOOK_SECRET.trim() : "";
  const envSecret = process.env.CREEM_WEBHOOK_SECRET?.trim() ?? "";
  const secret = cfSecret || envSecret || undefined;
  const secretSource = cfSecret ? "cloudflare_context" : envSecret ? "process_env" : "none";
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
    console.warn("[creem-webhook] 401", { secretSource, secretLen: secret.length, isAscii: !/[^\x20-\x7E]/.test(secret), hasWhsecPrefix: secret.startsWith("whsec_"), sigLen: signature?.length ?? 0, sigPrefix: signature?.slice(0, 8) ?? null, bodyLen: rawBody.length });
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
