import { NextResponse } from "next/server";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  DEFAULT_UPLOAD_TTL_SECONDS,
  MAX_PDF_UPLOAD_BYTES,
  signDppUploadToken,
  verifyActiveDppLicense,
  verifyDppUploadToken,
} from "@/app/(marketing)/workspace/dpp-auth";

class PayloadTooLargeStreamError extends Error {
  constructor(byteCount: number) {
    super(
      `PDF upload exceeds maximum allowed size of ${MAX_PDF_UPLOAD_BYTES} bytes (25MB); aborted at ${byteCount} bytes.`
    );
    this.name = "PayloadTooLargeStreamError";
  }
}

function sanitizeUploadFilename(raw: string | undefined): string {
  const base = (raw ?? "battery-datasheet.pdf")
    .replace(/^.*[\\/]/, "")
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/\.+/g, ".")
    .replace(/^-+|-+$/g, "");
  const withoutExt = base.toLowerCase().endsWith(".pdf") ? base.slice(0, -4) : base;
  return (withoutExt.slice(0, 64) || "battery-datasheet") + ".pdf";
}

function isPdfContentType(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const normalized = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  return normalized === "application/pdf";
}

export async function POST(req: Request): Promise<NextResponse> {
  const env = await resolveDppEnv();
  const auth = await verifyActiveDppLicense(req, env);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let body: { filename?: unknown; contentLength?: unknown; contentType?: unknown } = {};
  const rawBodyText = await req.text();
  if (rawBodyText.trim().length > 0) {
    try {
      body = JSON.parse(rawBodyText) as typeof body;
    } catch {
      return NextResponse.json(
        { ok: false, error: "Invalid JSON body for upload-url request." },
        { status: 400 }
      );
    }
  }

  if (typeof body.contentType === "string" && !isPdfContentType(body.contentType)) {
    return NextResponse.json(
      { ok: false, error: "Only application/pdf uploads are permitted into BUCKET_EU." },
      { status: 415 }
    );
  }

  if (body.contentLength !== undefined && body.contentLength !== null) {
    const len = Number(body.contentLength);
    if (!Number.isFinite(len) || len <= 0) {
      return NextResponse.json(
        { ok: false, error: "contentLength must be a positive byte count." },
        { status: 400 }
      );
    }
    if (len > MAX_PDF_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          ok: false,
          error: `PDF exceeds 25MB limit (${MAX_PDF_UPLOAD_BYTES} bytes).`,
          maxBytes: MAX_PDF_UPLOAD_BYTES,
        },
        { status: 413 }
      );
    }
  }

  const safeFilename = sanitizeUploadFilename(
    typeof body.filename === "string" ? body.filename : undefined
  );
  const nonce = crypto.randomUUID().slice(0, 8);
  const objectKey = `eu-dpp/${auth.tenant.tenant_id}/uploads/${Date.now()}-${nonce}-${safeFilename}`;
  const exp = Math.floor(Date.now() / 1000) + DEFAULT_UPLOAD_TTL_SECONDS;

  const sig = await signDppUploadToken({
    env,
    tenantId: auth.tenant.tenant_id,
    objectKey,
    expiresAtEpochSec: exp,
    maxBytes: MAX_PDF_UPLOAD_BYTES,
  });

  const query = new URLSearchParams({
    tenant: auth.tenant.tenant_id,
    key: objectKey,
    exp: String(exp),
    sig,
  });
  const relativeUploadUrl = `/api/dpp/upload-url?${query.toString()}`;
  const reqUrl = new URL(req.url);
  const uploadEndpoint = `${reqUrl.origin}${relativeUploadUrl}`;

  return NextResponse.json(
    {
      ok: true,
      uploadUrl: relativeUploadUrl,
      uploadEndpoint,
      method: "PUT",
      objectKey,
      maxBytes: MAX_PDF_UPLOAD_BYTES,
      requiredContentType: "application/pdf",
      expiresAt: new Date(exp * 1000).toISOString(),
      jurisdiction: "eu",
    },
    { status: 200 }
  );
}

export async function PUT(req: Request): Promise<NextResponse> {
  const env = await resolveDppEnv();
  const url = new URL(req.url);

  // 1. Immediate Content-Length pre-check BEFORE touching request body stream
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader !== null && contentLengthHeader.trim() !== "") {
    const declaredLength = Number(contentLengthHeader);
    if (!Number.isFinite(declaredLength) || declaredLength < 0) {
      return NextResponse.json(
        { ok: false, error: "Malformed Content-Length header." },
        { status: 400 }
      );
    }
    if (declaredLength > MAX_PDF_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          ok: false,
          error: `Upload rejected: Content-Length (${declaredLength} bytes) exceeds 25MB (${MAX_PDF_UPLOAD_BYTES} bytes).`,
          maxBytes: MAX_PDF_UPLOAD_BYTES,
        },
        { status: 413 }
      );
    }
  }

  const contentTypeHeader = req.headers.get("content-type");
  if (contentTypeHeader && !isPdfContentType(contentTypeHeader)) {
    return NextResponse.json(
      { ok: false, error: "Unsupported Content-Type; expected application/pdf." },
      { status: 415 }
    );
  }

  // 2. Verify either HMAC-signed upload URL OR active License Key
  const queryKey = url.searchParams.get("key")?.trim() ?? "";
  const queryTenant = url.searchParams.get("tenant")?.trim() ?? "";
  const queryExp = url.searchParams.get("exp")?.trim() ?? "";
  const querySig = url.searchParams.get("sig")?.trim() ?? "";

  let resolvedTenantId = "";
  let objectKey = queryKey;

  if (querySig && queryExp && queryTenant && queryKey) {
    const verifiedToken = await verifyDppUploadToken({
      env,
      tenantId: queryTenant,
      objectKey: queryKey,
      expiresAtEpochSec: Number(queryExp),
      signatureHex: querySig,
      maxBytes: MAX_PDF_UPLOAD_BYTES,
    });
    if (!verifiedToken.valid) {
      return NextResponse.json(
        { ok: false, error: verifiedToken.reason ?? "Invalid signed upload URL." },
        { status: 403 }
      );
    }
    resolvedTenantId = queryTenant;
  } else {
    const auth = await verifyActiveDppLicense(req, env);
    if (!auth.ok) {
      return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
    }
    resolvedTenantId = auth.tenant.tenant_id;
    const expectedPrefix = `eu-dpp/${resolvedTenantId}/`;
    if (objectKey) {
      if (objectKey.includes("..") || objectKey.includes("\\")) {
        return NextResponse.json(
          { ok: false, error: "Invalid objectKey path traversal sequence." },
          { status: 400 }
        );
      }
      if (!objectKey.startsWith(expectedPrefix)) {
        objectKey = `${expectedPrefix}uploads/${sanitizeUploadFilename(objectKey)}`;
      }
    } else {
      const filenameParam = url.searchParams.get("filename") ?? undefined;
      objectKey = `${expectedPrefix}uploads/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${sanitizeUploadFilename(filenameParam)}`;
    }
  }

  if (!req.body) {
    return NextResponse.json(
      { ok: false, error: "Empty PDF request body." },
      { status: 400 }
    );
  }

  // 3. Stream directly into BUCKET_EU through a bounded 25MB byte-counting TransformStream
  //    so oversized chunked streams abort immediately at 25MB + 1 byte without unbounded RAM buffering.
  let streamedBytes = 0;
  const byteGuardTransform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      streamedBytes += bytes.byteLength;
      if (streamedBytes > MAX_PDF_UPLOAD_BYTES) {
        controller.error(new PayloadTooLargeStreamError(streamedBytes));
        return;
      }
      controller.enqueue(bytes);
    },
  });

  const guardedStream = req.body.pipeThrough(byteGuardTransform);

  try {
    const putResult = await env.BUCKET_EU.put(objectKey, guardedStream, {
      httpMetadata: {
        contentType: "application/pdf",
      },
      customMetadata: {
        tenantId: resolvedTenantId,
        jurisdiction: "eu",
      },
    });

    const finalBytes = putResult.size ?? streamedBytes;
    if (finalBytes <= 0) {
      await env.BUCKET_EU.delete(objectKey);
      return NextResponse.json(
        { ok: false, error: "Uploaded PDF stream contained 0 bytes." },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        objectKey,
        byteLength: finalBytes,
        jurisdiction: "eu",
      },
      { status: 200 }
    );
  } catch (err) {
    if (err instanceof PayloadTooLargeStreamError) {
      await env.BUCKET_EU.delete(objectKey).catch(() => undefined);
      return NextResponse.json(
        {
          ok: false,
          error: err.message,
          maxBytes: MAX_PDF_UPLOAD_BYTES,
        },
        { status: 413 }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to stream PDF to EU R2 bucket.",
      },
      { status: 500 }
    );
  }
}
