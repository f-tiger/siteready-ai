import {
  type DppCloudflareEnv,
  hmacSha256Hex,
  resolveDppEnv,
  timingSafeHexEqual,
  timingSafeStringEqual,
} from "@/lib/dpp/runtime";
import {
  type GtmQueueStatus,
  addSuppressionAndCancelQueued,
  normalizeEmailAddress,
  recordBounceOrComplaintInAutonomyState,
  recordOutboundSendInAutonomyState,
} from "@/lib/gtm/autonomy-controller";
import { normalizeDomainSlug } from "@/lib/site-config";

const SHARED_MAILBOX_DOMAINS = new Set<string>([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "qq.com",
  "163.com",
  "126.com",
  "foxmail.com",
  "gmx.de",
  "gmx.net",
  "web.de",
  "t-online.de",
]);

function jsonNoCookie(body: unknown, status: number): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return new Response(JSON.stringify(body), { status, headers });
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(bin);
}

function decodeBase64Flexible(input: string): Uint8Array | null {
  const normalized = input
    .trim()
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  if (!normalized) return null;
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function resolveSvixSecretBytes(secret: string): Uint8Array | null {
  const trimmed = secret.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("whsec_")) {
    const rawPart = trimmed.slice("whsec_".length);
    return decodeBase64Flexible(rawPart);
  }
  return new TextEncoder().encode(trimmed);
}

async function hmacSha256Bytes(
  keyBytes: Uint8Array,
  message: string
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes.buffer.slice(
      keyBytes.byteOffset,
      keyBytes.byteOffset + keyBytes.byteLength
    ) as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return new Uint8Array(sig);
}

/**
 * Pure-JS Svix `v1,<base64>` signature generator (Web Crypto) for Resend webhook verification & deterministic tests.
 */
export async function computeResendSvixSignature(params: {
  secret: string;
  svixId: string;
  svixTimestamp: string;
  rawBody: string;
}): Promise<string> {
  const keyBytes = resolveSvixSecretBytes(params.secret);
  if (!keyBytes || keyBytes.byteLength === 0) {
    throw new Error("Invalid RESEND_WEBHOOK_SECRET for Svix signing.");
  }
  const signedContent = `${params.svixId}.${params.svixTimestamp}.${params.rawBody}`;
  const digest = await hmacSha256Bytes(keyBytes, signedContent);
  return `v1,${encodeBase64(digest)}`;
}

/**
 * Verifies incoming Resend webhook signatures in constant time against `RESEND_WEBHOOK_SECRET`:
 * 1. Svix HMAC-SHA256 (`svix-id` + `svix-timestamp` + `svix-signature` `v1,<base64>`, supporting `whsec_<base64>` secrets)
 * 2. Straightforward hex HMAC-SHA256 (`x-resend-signature: <hex>` or `sha256=<hex>`)
 */
export async function verifyResendWebhookSignature(params: {
  headers: Headers;
  rawBody: string;
  secret: string;
}): Promise<boolean> {
  const secret = params.secret.trim();
  if (!secret) return false;

  const svixId =
    params.headers.get("svix-id")?.trim() ||
    params.headers.get("webhook-id")?.trim() ||
    "";
  const svixTimestamp =
    params.headers.get("svix-timestamp")?.trim() ||
    params.headers.get("webhook-timestamp")?.trim() ||
    "";
  const svixSignatureHeader =
    params.headers.get("svix-signature")?.trim() ||
    params.headers.get("webhook-signature")?.trim() ||
    "";

  if (svixId && svixTimestamp && svixSignatureHeader) {
    if (!/^\d+$/.test(svixTimestamp)) {
      return false;
    }
    const keyBytes = resolveSvixSecretBytes(secret);
    if (!keyBytes || keyBytes.byteLength === 0) {
      return false;
    }
    const signedContent = `${svixId}.${svixTimestamp}.${params.rawBody}`;
    const expectedDigest = await hmacSha256Bytes(keyBytes, signedContent);
    const expectedB64 = encodeBase64(expectedDigest);

    const signatureTokens = svixSignatureHeader.split(/\s+/);
    let matched = false;
    for (const token of signatureTokens) {
      if (!token.startsWith("v1,")) continue;
      const candidateB64 = token.slice(3).trim();
      if (timingSafeStringEqual(candidateB64, expectedB64)) {
        matched = true;
      }
    }
    return matched;
  }

  const hexHeaderRaw = params.headers.get("x-resend-signature")?.trim() || "";
  if (hexHeaderRaw) {
    const cleanedHex = hexHeaderRaw
      .replace(/^sha256=/i, "")
      .trim()
      .toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanedHex)) {
      return false;
    }
    const expectedUtf8Hex = await hmacSha256Hex(secret, params.rawBody);
    let matched = timingSafeHexEqual(cleanedHex, expectedUtf8Hex);

    if (!matched && secret.startsWith("whsec_")) {
      const decodedBytes = resolveSvixSecretBytes(secret);
      if (decodedBytes && decodedBytes.byteLength > 0) {
        const digestBytes = await hmacSha256Bytes(decodedBytes, params.rawBody);
        const expectedDecodedHex = Array.from(digestBytes)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        if (timingSafeHexEqual(cleanedHex, expectedDecodedHex)) {
          matched = true;
        }
      }
    }
    return matched;
  }

  return false;
}

interface ResendWebhookPayload {
  type?: string;
  created_at?: string;
  email_id?: string;
  data?: {
    email_id?: string;
    id?: string;
    to?: string[] | string;
    email?: string;
    recipient?: string;
    domain?: string;
    bounce?: {
      type?: string;
      subType?: string;
      message?: string;
    };
    tags?: Record<string, unknown> | Array<{ name?: string; value?: string }>;
  };
}

function extractRecipientEmails(data: ResendWebhookPayload["data"]): string[] {
  if (!data) return [];
  const rawList: string[] = [];
  if (Array.isArray(data.to)) {
    for (const item of data.to) {
      if (typeof item === "string") rawList.push(item);
    }
  } else if (typeof data.to === "string") {
    rawList.push(data.to);
  }
  if (typeof data.email === "string") rawList.push(data.email);
  if (typeof data.recipient === "string") rawList.push(data.recipient);

  const out = new Set<string>();
  for (const raw of rawList) {
    const norm = normalizeEmailAddress(raw);
    if (norm) out.add(norm);
  }
  return Array.from(out);
}

function extractExplicitDomain(
  data: ResendWebhookPayload["data"]
): string | null {
  if (!data) return null;
  if (typeof data.domain === "string") {
    const norm = normalizeDomainSlug(data.domain);
    if (norm) return norm;
  }
  if (Array.isArray(data.tags)) {
    for (const tag of data.tags) {
      if (tag?.name === "domain" && typeof tag.value === "string") {
        const norm = normalizeDomainSlug(tag.value);
        if (norm) return norm;
      }
    }
  } else if (data.tags && typeof data.tags === "object") {
    const val = (data.tags as Record<string, unknown>).domain;
    if (typeof val === "string") {
      const norm = normalizeDomainSlug(val);
      if (norm) return norm;
    }
  }
  return null;
}

function inferCustomDomainFromEmails(emails: string[]): string | null {
  for (const email of emails) {
    const domainPart = normalizeDomainSlug(email.split("@")[1] ?? "");
    if (domainPart && !SHARED_MAILBOX_DOMAINS.has(domainPart)) {
      return domainPart;
    }
  }
  return null;
}

export interface HandleResendWebhookOptions {
  env?: Partial<DppCloudflareEnv>;
  fetchFn?: typeof fetch;
  nowIso?: string;
}

export async function handleResendWebhookPost(
  req: Request,
  options: HandleResendWebhookOptions = {}
): Promise<Response> {
  const env = await resolveDppEnv(options.env);
  const webhookSecret = env.RESEND_WEBHOOK_SECRET?.trim() || "";
  if (!webhookSecret) {
    return jsonNoCookie(
      { ok: false, error: "RESEND_WEBHOOK_SECRET is not configured." },
      503
    );
  }

  const rawBody = await req.text();
  const signatureOk = await verifyResendWebhookSignature({
    headers: req.headers,
    rawBody,
    secret: webhookSecret,
  });

  if (!signatureOk) {
    return jsonNoCookie(
      { ok: false, error: "Invalid Resend webhook signature." },
      401
    );
  }

  let payload: ResendWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as ResendWebhookPayload;
  } catch {
    return jsonNoCookie({ ok: false, error: "Malformed JSON body." }, 400);
  }

  const eventType = typeof payload.type === "string" ? payload.type.trim() : "";
  if (!eventType) {
    return jsonNoCookie({ ok: false, error: "Missing event type." }, 400);
  }

  const nowIso = options.nowIso ?? new Date().toISOString();
  const data = payload.data;
  const providerMsgId =
    (typeof data?.email_id === "string" && data.email_id.trim()) ||
    (typeof data?.id === "string" && data.id.trim()) ||
    (typeof payload.email_id === "string" && payload.email_id.trim()) ||
    null;

  const recipientEmails = extractRecipientEmails(data);
  const explicitDomain = extractExplicitDomain(data);

  // Locate matching gtm_send_queue rows by provider_msg_id first, then recipient_email
  interface MatchedQueueRow {
    queue_id: string;
    domain: string;
    recipient_email: string;
    status: GtmQueueStatus;
  }

  const matchedRows: MatchedQueueRow[] = [];
  if (providerMsgId) {
    const byMsgRes = await env.DB_EU
      .prepare(
        "SELECT queue_id, domain, recipient_email, status FROM gtm_send_queue WHERE provider_msg_id = ?"
      )
      .bind(providerMsgId)
      .all<MatchedQueueRow>();
    for (const row of byMsgRes.results ?? []) {
      matchedRows.push(row);
    }
  }

  if (matchedRows.length === 0 && recipientEmails.length > 0) {
    const placeholders = recipientEmails.map(() => "?").join(", ");
    const byEmailRes = await env.DB_EU
      .prepare(
        `SELECT queue_id, domain, recipient_email, status FROM gtm_send_queue WHERE LOWER(recipient_email) IN (${placeholders})`
      )
      .bind(...recipientEmails)
      .all<MatchedQueueRow>();
    for (const row of byEmailRes.results ?? []) {
      matchedRows.push(row);
    }
  }

  if (eventType === "email.bounced") {
    const bounceTypeRaw = (data?.bounce?.type ?? "Permanent").toLowerCase();
    const isSoftTransientOnly = bounceTypeRaw === "transient" || bounceTypeRaw === "soft";

    const resolvedDomain =
      matchedRows[0]?.domain ||
      explicitDomain ||
      (!isSoftTransientOnly ? inferCustomDomainFromEmails(recipientEmails) : null);

    const allEmails = new Set<string>(recipientEmails);
    for (const r of matchedRows) {
      const norm = normalizeEmailAddress(r.recipient_email);
      if (norm) allEmails.add(norm);
    }

    const suppressedKeys = new Set<string>();
    if (allEmails.size === 0 && resolvedDomain) {
      const sup = await addSuppressionAndCancelQueued(env.DB_EU, {
        domain: resolvedDomain,
        reason: "HARD_BOUNCE",
        nowIso,
      });
      for (const k of sup.suppressedKeys) suppressedKeys.add(k);
    } else {
      for (const email of allEmails) {
        const sup = await addSuppressionAndCancelQueued(env.DB_EU, {
          domain: resolvedDomain,
          email,
          reason: "HARD_BOUNCE",
          nowIso,
        });
        for (const k of sup.suppressedKeys) suppressedKeys.add(k);
      }
    }

    if (providerMsgId) {
      await env.DB_EU
        .prepare(
          "UPDATE gtm_send_queue SET status = 'FAILED_BOUNCE' WHERE provider_msg_id = ?"
        )
        .bind(providerMsgId)
        .run();
    }
    for (const email of allEmails) {
      await env.DB_EU
        .prepare(
          "UPDATE gtm_send_queue SET status = 'FAILED_BOUNCE' WHERE LOWER(recipient_email) = ? AND status IN ('QUEUED', 'SENT')"
        )
        .bind(email)
        .run();
    }

    const hadAlreadyFailedBounceOnly =
      matchedRows.length > 0 &&
      matchedRows.every((r) => r.status === "FAILED_BOUNCE");

    if (hadAlreadyFailedBounceOnly) {
      return jsonNoCookie(
        {
          ok: true,
          eventType,
          duplicateEvent: true,
          suppressedKeys: Array.from(suppressedKeys),
        },
        200
      );
    }

    const matchedQueuedOnly =
      matchedRows.length > 0 &&
      matchedRows.every((r) => r.status === "QUEUED");

    const breaker = await recordBounceOrComplaintInAutonomyState(env.DB_EU, {
      kind: "HARD_BOUNCE",
      alreadyCountedAsSent: !matchedQueuedOnly,
      env,
      nowIso,
      fetchFn: options.fetchFn,
    });

    return jsonNoCookie(
      {
        ok: true,
        eventType,
        suppressedKeys: Array.from(suppressedKeys),
        circuitBreakerTripped: breaker.tripped,
        pauseReason: breaker.pauseReason,
        bounceRatePct: breaker.bounceRatePct,
        systemPaused: breaker.state.system_paused === 1,
      },
      200
    );
  }

  if (eventType === "email.complained") {
    const resolvedDomain =
      matchedRows[0]?.domain ||
      explicitDomain ||
      inferCustomDomainFromEmails(recipientEmails);

    const allEmails = new Set<string>(recipientEmails);
    for (const r of matchedRows) {
      const norm = normalizeEmailAddress(r.recipient_email);
      if (norm) allEmails.add(norm);
    }

    const suppressedKeys = new Set<string>();
    if (allEmails.size === 0 && resolvedDomain) {
      const sup = await addSuppressionAndCancelQueued(env.DB_EU, {
        domain: resolvedDomain,
        reason: "COMPLAINT",
        nowIso,
      });
      for (const k of sup.suppressedKeys) suppressedKeys.add(k);
    } else {
      for (const email of allEmails) {
        const sup = await addSuppressionAndCancelQueued(env.DB_EU, {
          domain: resolvedDomain,
          email,
          reason: "COMPLAINT",
          nowIso,
        });
        for (const k of sup.suppressedKeys) suppressedKeys.add(k);
      }
    }

    if (providerMsgId) {
      await env.DB_EU
        .prepare(
          "UPDATE gtm_send_queue SET status = 'FAILED_BOUNCE' WHERE provider_msg_id = ?"
        )
        .bind(providerMsgId)
        .run();
    }
    for (const email of allEmails) {
      await env.DB_EU
        .prepare(
          "UPDATE gtm_send_queue SET status = 'FAILED_BOUNCE' WHERE LOWER(recipient_email) = ? AND status IN ('QUEUED', 'SENT')"
        )
        .bind(email)
        .run();
    }

    const breaker = await recordBounceOrComplaintInAutonomyState(env.DB_EU, {
      kind: "COMPLAINT",
      alreadyCountedAsSent: true,
      env,
      nowIso,
      fetchFn: options.fetchFn,
    });

    return jsonNoCookie(
      {
        ok: true,
        eventType,
        suppressedKeys: Array.from(suppressedKeys),
        circuitBreakerTripped: breaker.tripped,
        pauseReason: breaker.pauseReason,
        complaintsTotal: breaker.state.complaints_total,
        systemPaused: breaker.state.system_paused === 1,
      },
      200
    );
  }

  if (eventType === "email.sent" || eventType === "email.delivered") {
    let newlyMarkedSent = false;
    if (providerMsgId) {
      const res = await env.DB_EU
        .prepare(
          "UPDATE gtm_send_queue SET status = 'SENT', sent_at = COALESCE(sent_at, ?) WHERE provider_msg_id = ? AND status = 'QUEUED'"
        )
        .bind(nowIso, providerMsgId)
        .run();
      newlyMarkedSent = Number(res.meta?.changes ?? 0) > 0;
    }
    if (newlyMarkedSent) {
      await recordOutboundSendInAutonomyState(env.DB_EU, { env, nowIso });
    }
    return jsonNoCookie(
      {
        ok: true,
        eventType,
        providerMsgId,
        newlyMarkedSent,
      },
      200
    );
  }

  return jsonNoCookie(
    {
      ok: true,
      eventType,
      ignored: true,
    },
    200
  );
}
