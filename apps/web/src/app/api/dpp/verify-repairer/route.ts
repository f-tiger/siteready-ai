import {
  createRepairerGrantToken,
  createRepairerRevokeSignature,
  getDppHmacSecret,
  hydrateBatteryPassportPayload,
  maskRepairerEmail,
  renderWatermarkedDisassemblySvg,
  verifyRepairerRevokeSignature,
} from "@/app/(dpp)/_lib/dpp-view";
import { buildGs1DigitalLinkPath, validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import {
  type DppCloudflareEnv,
  type DppModelRow,
  type DppRepairerGrantRow,
  type DppTenantRow,
  resolveDppEnv,
  sha256Hex,
} from "@/lib/dpp/runtime";
import {
  buildCookieFreeDppHeaders,
  extractEffectiveRequestHost,
  verifyTenantHostForGtin,
} from "@/lib/dpp/tenant-host";

export const dynamic = "force-dynamic";

const VIES_REST_ENDPOINT =
  "https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number";
const VIES_HARD_TIMEOUT_MS = 4000;

const EU_VAT_SYNTAX_RE = /^[A-Z]{2}[0-9A-Z]{2,12}$/;

const EU_VIES_COUNTRY_CODES = new Set([
  "AT",
  "BE",
  "BG",
  "CY",
  "CZ",
  "DE",
  "DK",
  "EE",
  "EL",
  "ES",
  "FI",
  "FR",
  "HR",
  "HU",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK",
  "XI",
]);

const EMAIL_SYNTAX_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,24}$/;

const VIES_DOWNTIME_CODES = new Set([
  "MS_UNAVAILABLE",
  "SERVICE_UNAVAILABLE",
  "TIMEOUT",
  "SERVER_BUSY",
  "MS_MAX_CONCURRENT_REQ",
  "GLOBAL_MAX_CONCURRENT_REQ",
  "DB_BUSY",
]);

type ViesVerificationOutcome =
  | { outcome: "VALID" }
  | { outcome: "INVALID"; reason: string }
  | { outcome: "DOWNTIME"; reason: string };

interface JoinedModelTenant extends DppModelRow {
  eu_operator_name: string;
  eu_operator_impressum_url: string;
  custom_hostname: string | null;
}

function privateJsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildCookieFreeDppHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
    }),
  });
}

function isValidRepairerEmail(rawEmail: unknown): rawEmail is string {
  if (typeof rawEmail !== "string") return false;
  const trimmed = rawEmail.trim();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  // Explicitly accepts independent German/EU repair shop domains (@t-online.de, @gmx.de, @web.de, etc.)
  return EMAIL_SYNTAX_RE.test(trimmed);
}

function normalizeEuVatId(rawVat: string): string {
  return rawVat.replace(/[\s.\-]+/g, "").toUpperCase();
}

const EU_VAT_MOCK_SENTINEL_RE = /^[A-Z]{2}[0-9A-Z_]{2,24}$/;

function isSyntacticallyValidEuVat(
  normalizedVat: string,
  isMockMode: boolean
): boolean {
  const prefix = normalizedVat.slice(0, 2);
  if (!EU_VIES_COUNTRY_CODES.has(prefix)) return false;
  if (EU_VAT_SYNTAX_RE.test(normalizedVat)) return true;
  if (
    isMockMode &&
    EU_VAT_MOCK_SENTINEL_RE.test(normalizedVat) &&
    (normalizedVat.includes("MS_UNAVAILABLE") ||
      normalizedVat.includes("TIMEOUT") ||
      normalizedVat.includes("VALID") ||
      normalizedVat.includes("INVALID"))
  ) {
    return true;
  }
  return false;
}

async function checkVatAgainstVies(
  normalizedVat: string,
  env: DppCloudflareEnv
): Promise<ViesVerificationOutcome> {
  const isMock =
    env.VIES_MOCK_MODE === "true" || process.env.VIES_MOCK_MODE === "true";

  if (isMock) {
    if (
      normalizedVat.includes("TIMEOUT") ||
      normalizedVat.includes("MS_UNAVAILABLE") ||
      normalizedVat.includes("UNAVAILABLE") ||
      normalizedVat.includes("DOWNTIME")
    ) {
      return {
        outcome: "DOWNTIME",
        reason: normalizedVat.includes("TIMEOUT")
          ? "VIES_ABORT_TIMEOUT_4000MS"
          : "MS_UNAVAILABLE",
      };
    }

    if (
      normalizedVat.endsWith("INVALID") ||
      normalizedVat.includes("INVALID") ||
      normalizedVat.endsWith("000000")
    ) {
      return { outcome: "INVALID", reason: "VIES_VAT_NOT_VALID" };
    }

    return { outcome: "VALID" };
  }

  const countryCode = normalizedVat.slice(0, 2);
  const vatNumber = normalizedVat.slice(2);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VIES_HARD_TIMEOUT_MS);

  try {
    const res = await fetch(VIES_REST_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ countryCode, vatNumber }),
      signal: controller.signal,
    });

    if (res.status >= 500 || res.status === 429 || res.status === 408) {
      return {
        outcome: "DOWNTIME",
        reason: `VIES_HTTP_${res.status}`,
      };
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      return { outcome: "DOWNTIME", reason: "VIES_MALFORMED_UPSTREAM_JSON" };
    }

    const userError =
      typeof payload.userError === "string" ? payload.userError.toUpperCase() : "";
    if (VIES_DOWNTIME_CODES.has(userError)) {
      return { outcome: "DOWNTIME", reason: userError };
    }

    if (Array.isArray(payload.errorWrappers)) {
      for (const item of payload.errorWrappers) {
        const code =
          item && typeof item === "object" && typeof (item as { error?: unknown }).error === "string"
            ? ((item as { error: string }).error).toUpperCase()
            : "";
        if (VIES_DOWNTIME_CODES.has(code)) {
          return { outcome: "DOWNTIME", reason: code };
        }
      }
    }

    if (res.ok && payload.valid === true) {
      return { outcome: "VALID" };
    }

    return {
      outcome: "INVALID",
      reason: userError || "VIES_VAT_NOT_VALID",
    };
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || err.message.toLowerCase().includes("abort"));
    return {
      outcome: "DOWNTIME",
      reason: isAbort ? "VIES_ABORT_TIMEOUT_4000MS" : "VIES_NETWORK_UNREACHABLE",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function appendAuditLog(
  env: DppCloudflareEnv,
  modelId: string,
  actor: string,
  action: string,
  details: Record<string, unknown>
): Promise<void> {
  const createdAt = new Date().toISOString();
  const payloadHash = await sha256Hex(JSON.stringify({ modelId, actor, action, details, createdAt }));
  await env.DB_EU.prepare(
    `INSERT INTO dpp_audit_logs (log_id, model_id, actor, action, payload_sha256, prev_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(crypto.randomUUID(), modelId, actor, action, payloadHash, null, createdAt)
    .run();
}

async function sendOptionalTelegramProvisionalAlert(params: {
  env: DppCloudflareEnv;
  gtin14: string;
  vatId: string;
  maskedEmail: string;
  downtimeReason: string;
  revokeUrl: string;
}): Promise<boolean> {
  const token = params.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId =
    params.env.TELEGRAM_CRO_CHAT_ID?.trim() ||
    params.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const text = [
      `[SiteReady EU DPP] PROVISIONAL_24H Repairer Grant Issued`,
      `GTIN-14: ${params.gtin14}`,
      `VAT ID: ${params.vatId}`,
      `Repairer: ${params.maskedEmail}`,
      `VIES Downtime Reason: ${params.downtimeReason}`,
      `One-Click Revoke URL: ${params.revokeUrl}`,
    ].join("\n");

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function handleRevokeAction(params: {
  env: DppCloudflareEnv;
  grantId: string | null;
  sig: string | null;
}): Promise<Response> {
  const grantId = params.grantId?.trim() ?? "";
  if (!grantId) {
    return privateJsonResponse({ error: "MISSING_GRANT_ID" }, 400);
  }

  const secret = getDppHmacSecret(params.env);
  const sigValid = await verifyRepairerRevokeSignature(grantId, params.sig, secret);
  if (!sigValid) {
    return privateJsonResponse({ error: "INVALID_REVOKE_SIGNATURE" }, 403);
  }

  const existing = await params.env.DB_EU.prepare(
    "SELECT * FROM dpp_repairer_grants WHERE grant_id = ?"
  )
    .bind(grantId)
    .first<DppRepairerGrantRow>();

  if (!existing) {
    return privateJsonResponse({ error: "GRANT_NOT_FOUND" }, 404);
  }

  await params.env.DB_EU.prepare(
    "UPDATE dpp_repairer_grants SET revoked = 1 WHERE grant_id = ?"
  )
    .bind(grantId)
    .run();

  await appendAuditLog(
    params.env,
    existing.model_id,
    "one-click-revoke",
    "REPAIRER_GRANT_REVOKED",
    { grantId }
  );

  return privateJsonResponse(
    {
      status: "REVOKED",
      grantId,
      revoked: true,
    },
    200
  );
}

/**
 * Supports one-click signed revocation URLs from Telegram / Economic Operator alerts:
 * `GET /api/dpp/verify-repairer?action=revoke&grant_id=...&sig=...`
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const action = url.searchParams.get("action")?.toLowerCase();
  if (action !== "revoke") {
    return privateJsonResponse(
      {
        error: "METHOD_REQUIRES_REVOKE_ACTION",
        message: "Use POST to request VIES repairer verification or GET ?action=revoke&grant_id=...&sig=...",
      },
      400
    );
  }

  const env = await resolveDppEnv();
  return handleRevokeAction({
    env,
    grantId: url.searchParams.get("grant_id") ?? url.searchParams.get("grantId"),
    sig: url.searchParams.get("sig"),
  });
}

/**
 * Resilient EU VIES Repairer Gate (Regulation (EU) 2023/1542 Art. 77(4) & Annex XIII):
 * 1. `VIES_VERIFIED` (72h HMAC Magic Link + watermarked SVG disassembly)
 * 2. `PROVISIONAL_24H` on VIES `MS_UNAVAILABLE` / HTTP 5xx / 4,000ms `AbortController` timeout + signed one-click revoke URL
 * 3. HTTP 403 on invalid VAT syntax or explicit VIES `valid: false`
 * 4. HTTP 202 `QUEUED_FOR_OWNER_APPROVAL` for micro bicycle repair shops without a VAT ID
 */
export async function POST(req: Request): Promise<Response> {
  const env = await resolveDppEnv();
  const url = new URL(req.url);

  let body: Record<string, unknown> = {};
  const rawText = await req.text();
  if (rawText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      } else {
        return privateJsonResponse({ error: "INVALID_JSON_OBJECT" }, 400);
      }
    } catch {
      return privateJsonResponse({ error: "MALFORMED_JSON" }, 400);
    }
  }

  const action = (
    url.searchParams.get("action") ??
    (typeof body.action === "string" ? body.action : "")
  ).toLowerCase();

  if (action === "revoke") {
    const grantId =
      url.searchParams.get("grant_id") ??
      url.searchParams.get("grantId") ??
      (typeof body.grant_id === "string" ? body.grant_id : null) ??
      (typeof body.grantId === "string" ? body.grantId : null);
    const sig =
      url.searchParams.get("sig") ??
      (typeof body.sig === "string" ? body.sig : null);
    return handleRevokeAction({ env, grantId, sig });
  }

  if (!isValidRepairerEmail(body.email)) {
    return privateJsonResponse(
      {
        error: "INVALID_REPAIRER_EMAIL",
        message: "Provide a valid repair shop email address (e.g. workshop@t-online.de, @gmx.de, @web.de).",
      },
      400
    );
  }
  const cleanEmail = body.email.trim().toLowerCase();
  const maskedEmail = maskRepairerEmail(cleanEmail);

  const rawGtin = typeof body.gtin === "string" ? body.gtin.trim() : "";
  const rawModelId = typeof body.modelId === "string" ? body.modelId.trim() : "";
  if (!rawGtin && !rawModelId) {
    return privateJsonResponse(
      { error: "MISSING_TARGET_MODEL", message: "Provide `gtin` or `modelId`." },
      400
    );
  }

  let resolvedGtin14: string;
  if (rawGtin) {
    const gtinCheck = validateAndNormalizeGtin(rawGtin);
    if (!gtinCheck.valid || !gtinCheck.gtin14) {
      return privateJsonResponse(
        { error: "INVALID_GTIN", detail: gtinCheck.error },
        400
      );
    }
    resolvedGtin14 = gtinCheck.gtin14;
  } else {
    const byModel = await env.DB_EU.prepare(
      "SELECT * FROM dpp_models WHERE model_id = ?"
    )
      .bind(rawModelId)
      .first<DppModelRow>();
    if (!byModel) {
      return privateJsonResponse({ error: "MODEL_NOT_FOUND" }, 404);
    }
    resolvedGtin14 = byModel.gtin14;
  }

  const hostHeader = extractEffectiveRequestHost(req);
  const hostGuard = await verifyTenantHostForGtin(env.DB_EU, resolvedGtin14, hostHeader);
  if (!hostGuard.allowed) {
    return privateJsonResponse({ error: "NOT_FOUND", reason: hostGuard.reason }, 404);
  }

  const modelRow = await env.DB_EU.prepare(
    `SELECT m.*, t.eu_operator_name, t.eu_operator_impressum_url, t.custom_hostname
     FROM dpp_models m
     JOIN dpp_tenants t ON t.tenant_id = m.tenant_id
     WHERE m.gtin14 = ?`
  )
    .bind(resolvedGtin14)
    .first<JoinedModelTenant>();

  if (!modelRow) {
    return privateJsonResponse({ error: "MODEL_NOT_FOUND" }, 404);
  }

  const rawVat = typeof body.vatId === "string" ? body.vatId.trim() : "";

  // Branch 4: Micro bicycle repair shop without VAT ID -> Queue for Economic Operator approval (HTTP 202)
  if (!rawVat) {
    const requestId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    // Insert inactive pending request (`revoked = 1`, epoch expiry) until Economic Operator approves
    await env.DB_EU.prepare(
      `INSERT INTO dpp_repairer_grants (grant_id, model_id, requester_email, vat_id, verification_mode, expires_at, revoked)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        requestId,
        modelRow.model_id,
        cleanEmail,
        null,
        "OWNER_APPROVED",
        "1970-01-01T00:00:00.000Z",
        1
      )
      .run();

    await appendAuditLog(
      env,
      modelRow.model_id,
      maskedEmail,
      "REPAIRER_OWNER_APPROVAL_QUEUED",
      { requestId, gtin14: modelRow.gtin14 }
    );

    return privateJsonResponse(
      {
        status: "QUEUED_FOR_OWNER_APPROVAL",
        verificationMode: "OWNER_APPROVED",
        requestId,
        gtin14: modelRow.gtin14,
        modelId: modelRow.model_id,
        notification: {
          recipientOperator: modelRow.eu_operator_name,
          impressumUrl: modelRow.eu_operator_impressum_url,
          requesterMaskedEmail: maskedEmail,
          queuedAt: nowIso,
          reason: "MICRO_WORKSHOP_WITHOUT_EU_VAT_ID",
        },
      },
      202
    );
  }

  const normalizedVat = normalizeEuVatId(rawVat);
  const isMockMode =
    env.VIES_MOCK_MODE === "true" || process.env.VIES_MOCK_MODE === "true";
  if (!isSyntacticallyValidEuVat(normalizedVat, isMockMode)) {
    return privateJsonResponse(
      {
        status: "REJECTED",
        error: "INVALID_EU_VAT_SYNTAX",
        vatId: normalizedVat,
      },
      403
    );
  }

  const viesOutcome = await checkVatAgainstVies(normalizedVat, env);

  if (viesOutcome.outcome === "INVALID") {
    return privateJsonResponse(
      {
        status: "REJECTED",
        error: "VIES_VAT_INVALID",
        reason: viesOutcome.reason,
        vatId: normalizedVat,
      },
      403
    );
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const isProvisional = viesOutcome.outcome === "DOWNTIME";
  const verificationMode: DppRepairerGrantRow["verification_mode"] = isProvisional
    ? "PROVISIONAL_24H"
    : "VIES_VERIFIED";
  const ttlHours = isProvisional ? 24 : 72;
  const expiresAt = new Date(nowMs + ttlHours * 60 * 60 * 1000).toISOString();
  const grantId = crypto.randomUUID();

  await env.DB_EU.prepare(
    `INSERT INTO dpp_repairer_grants (grant_id, model_id, requester_email, vat_id, verification_mode, expires_at, revoked)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      grantId,
      modelRow.model_id,
      cleanEmail,
      normalizedVat,
      verificationMode,
      expiresAt,
      0
    )
    .run();

  const secret = getDppHmacSecret(env);
  const grantToken = await createRepairerGrantToken(
    {
      grant_id: grantId,
      model_id: modelRow.model_id,
      verification_mode: verificationMode,
      expires_at: expiresAt,
    },
    secret
  );
  const revokeSig = await createRepairerRevokeSignature(grantId, secret);

  const origin = `${url.protocol}//${hostHeader || url.host}`;
  const revokeUrl = `${origin}/api/dpp/verify-repairer?action=revoke&grant_id=${encodeURIComponent(
    grantId
  )}&sig=${revokeSig}`;

  const identifierType = modelRow.regulatory_mode === "BATCH_QR" ? "BATCH" : "SERIAL";
  const rawSerialOrBatch =
    typeof body.serial === "string" && body.serial.trim()
      ? body.serial.trim()
      : typeof body.batch === "string" && body.batch.trim()
        ? body.batch.trim()
        : "REPAIR-UNIT-01";

  let gs1Path: string;
  try {
    gs1Path = buildGs1DigitalLinkPath({
      gtin: modelRow.gtin14,
      identifierType,
      identifierValue: rawSerialOrBatch,
    });
  } catch {
    gs1Path = buildGs1DigitalLinkPath({
      gtin: modelRow.gtin14,
      identifierType,
      identifierValue: "REPAIR-UNIT-01",
    });
  }

  const magicLinkUrl = `${origin}${gs1Path}?grant_token=${encodeURIComponent(grantToken)}`;

  const passport = hydrateBatteryPassportPayload(modelRow, modelRow as unknown as DppTenantRow);
  const disassembly =
    passport.legitimate_interest_fields.disassembly_and_part_numbers.value;
  const watermarkedDisassemblySvg = renderWatermarkedDisassemblySvg({
    vatId: normalizedVat,
    email: cleanEmail,
    timestampIso: nowIso,
    diagramTitle: `${passport.brand_name} ${passport.model_name} (${modelRow.gtin14})`,
    partSummary:
      disassembly?.part_catalog_summary ??
      "OEM Spare Module & BMS Replacement Kit (Art. 77(4))",
    toolSequence:
      disassembly?.tool_sequence ??
      "1. HV Isolation -> 2. BMS Torx T20 -> 3. Cell Sub-Pack Release",
  });
  const watermarkText = `${normalizedVat} | ${maskedEmail} | ${nowIso}`;

  let telegramAlertDispatched = false;
  if (isProvisional) {
    telegramAlertDispatched = await sendOptionalTelegramProvisionalAlert({
      env,
      gtin14: modelRow.gtin14,
      vatId: normalizedVat,
      maskedEmail,
      downtimeReason: viesOutcome.reason,
      revokeUrl,
    });
  }

  await appendAuditLog(
    env,
    modelRow.model_id,
    `${normalizedVat}|${maskedEmail}`,
    isProvisional ? "REPAIRER_GRANT_PROVISIONAL_24H" : "REPAIRER_GRANT_VIES_72H",
    {
      grantId,
      verificationMode,
      expiresAt,
      downtimeReason: isProvisional ? viesOutcome.reason : null,
    }
  );

  return privateJsonResponse(
    {
      status: isProvisional ? "PROVISIONAL_GRANTED" : "GRANTED",
      verificationMode,
      downtimeReason: isProvisional ? viesOutcome.reason : null,
      grantId,
      grantToken,
      magicLinkUrl,
      revokeUrl,
      expiresAt,
      ttlHours,
      vatId: normalizedVat,
      maskedEmail,
      watermarkText,
      watermarkedDisassemblySvg,
      telegramAlertDispatched,
    },
    200
  );
}
