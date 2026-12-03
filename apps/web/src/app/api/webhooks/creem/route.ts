import { NextResponse } from "next/server";
import { verifyCreemWebhookSignature } from "@/lib/creem";

interface CreemWebhookEvent {
  id: string;
  eventType: string;
  created_at?: number;
  object?: {
    id?: string;
    request_id?: string;
    status?: string;
    metadata?: Record<string, string>;
  };
}

/**
 * Stateless Creem webhook handler.
 * Verifies raw body HMAC-SHA256 signature against creem-signature header
 * using CREEM_WEBHOOK_SECRET before parsing JSON.
 */
export async function POST(req: Request) {
  const secret = process.env.CREEM_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: "Server misconfiguration: CREEM_WEBHOOK_SECRET is not set." },
      { status: 500 }
    );
  }

  const signature = req.headers.get("creem-signature");
  const rawBody = await req.text();

  if (!verifyCreemWebhookSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let event: CreemWebhookEvent;
  try {
    event = JSON.parse(rawBody) as CreemWebhookEvent;
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload." }, { status: 400 });
  }

  switch (event.eventType) {
    case "checkout.completed": {
      console.info(
        JSON.stringify({
          level: "info",
          source: "creem-webhook",
          eventId: event.id,
          eventType: event.eventType,
          checkoutId: event.object?.id,
          requestId: event.object?.request_id,
          targetUrl: event.object?.metadata?.targetUrl,
        })
      );
      break;
    }
    case "refund.created":
    case "dispute.created": {
      console.warn(
        JSON.stringify({
          level: "warn",
          source: "creem-webhook",
          eventId: event.id,
          eventType: event.eventType,
          objectId: event.object?.id,
        })
      );
      break;
    }
    default: {
      console.info(
        JSON.stringify({
          level: "info",
          source: "creem-webhook",
          eventId: event.id,
          eventType: event.eventType,
        })
      );
    }
  }

  return NextResponse.json({ received: true, eventId: event.id }, { status: 200 });
}
