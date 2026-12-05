import { NextResponse } from "next/server";
import { z } from "zod";
import { UrlGuardError, runSiteAudit, validateOutboundUrl } from "@siteready/core-audit";
import {
  CreemApiError,
  type CreemLicense,
  activateCreemLicense,
  getCreemMode,
  validateCreemLicense,
} from "@/lib/creem";
import { getProductIdForTier, resolveTierFromProductId } from "@/lib/pricing";
import { toLicenseDomain } from "@/lib/license";
import {
  LICENSE_COOKIE_NAME,
  LICENSE_SESSION_TTL_SECONDS,
  UNLOCK_COOKIE_NAME,
  getUnlockTokenSecret,
  readCookie,
  signLicenseSession,
  signUnlockToken,
  verifyLicenseSession,
} from "@/lib/unlock-token";

const LicenseUnlockSchema = z.object({
  licenseKey: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{8,128}$/, "Invalid license key format")
    .optional(),
  url: z.string().trim().min(1).max(2048),
  instanceId: z.string().trim().min(1).max(256).optional(),
});

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

function licenseErrorResponse(err: unknown) {
  if (err instanceof CreemApiError) {
    if (err.status === 404 || err.status === 400) {
      return NextResponse.json(
        { error: "License key or domain activation not found.", detail: err.message },
        { status: 404 }
      );
    }
    if (err.status === 403 || err.status === 409 || err.status === 422) {
      return NextResponse.json(
        {
          error: "License activation refused by Creem (activation limit reached or key not usable).",
          detail: err.message,
        },
        { status: 403 }
      );
    }
  }
  return NextResponse.json(
    { error: err instanceof Error ? err.message : "Unable to verify license with Creem." },
    { status: 502 }
  );
}

/**
 * POST /api/unlock/license — Pro ($49) / Agency ($149) stateless unlock.
 *
 * - New domain   → Creem `POST /v1/licenses/activate` (instance_name = domain).
 * - Known domain → Creem `POST /v1/licenses/validate` with the stored instance ID.
 * Creem is the single source of truth for activation counts / limits; we only keep
 * an HMAC-signed HttpOnly cookie mapping domain → instance ID so re-scans never
 * burn extra activations.
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = LicenseUnlockSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join(", ") },
      { status: 400 }
    );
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

  const session = verifyLicenseSession(readCookie(req.headers.get("cookie"), LICENSE_COOKIE_NAME), secret);
  const licenseKey = (parsed.data.licenseKey ?? session?.licenseKey ?? "").toUpperCase();
  if (!licenseKey) {
    return NextResponse.json(
      { error: "A license key is required (or an active license session)." },
      { status: 401 }
    );
  }

  // SSRF guard BEFORE any activation so blocked URLs never consume a license seat.
  let validatedUrl: URL;
  try {
    validatedUrl = await validateOutboundUrl(parsed.data.url);
  } catch (err) {
    const message = err instanceof UrlGuardError ? err.message : "URL failed security validation.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const domain = toLicenseDomain(validatedUrl);
  const sameKeySession = session && session.licenseKey === licenseKey ? session : null;
  const knownInstanceId = parsed.data.instanceId ?? sameKeySession?.instances[domain];

  let license: CreemLicense;
  let activatedNow = false;
  try {
    if (knownInstanceId) {
      license = await validateCreemLicense({ licenseKey, instanceId: knownInstanceId });
    } else {
      license = await activateCreemLicense({ licenseKey, instanceName: domain });
      activatedNow = true;
    }
  } catch (err) {
    return licenseErrorResponse(err);
  }

  if (license.status !== "active") {
    return NextResponse.json(
      { error: `License is not active (status: ${license.status}).` },
      { status: 403 }
    );
  }

  const instance = license.instance;
  if (!instance?.id || (instance.status && instance.status !== "active")) {
    return NextResponse.json(
      { error: "Creem did not return an active license instance for this domain." },
      { status: 403 }
    );
  }
  if (instance.name && instance.name.toLowerCase() !== domain) {
    return NextResponse.json(
      { error: `This activation belongs to ${instance.name}, not ${domain}.` },
      { status: 403 }
    );
  }

  // Reject keys issued for unrelated products in the same Creem store.
  const licensedProducts = [getProductIdForTier("pro"), getProductIdForTier("agency")].filter(
    (id): id is string => Boolean(id)
  );
  if (license.product_id && licensedProducts.length > 0 && !licensedProducts.includes(license.product_id)) {
    return NextResponse.json(
      { error: "This license key is not for a SiteReady AI Pro or Agency plan." },
      { status: 403 }
    );
  }
  const tier = resolveTierFromProductId(license.product_id) ?? null;

  // Persist domain → instance even if the audit below fails, so a retry validates
  // the existing activation instead of consuming another seat.
  const licenseCookieValue = signLicenseSession(
    { licenseKey, instances: { ...(sameKeySession?.instances ?? {}), [domain]: instance.id } },
    secret
  );
  const withLicenseCookie = (res: NextResponse) => {
    res.cookies.set(LICENSE_COOKIE_NAME, licenseCookieValue, cookieOptions(LICENSE_SESSION_TTL_SECONDS));
    return res;
  };

  let report;
  try {
    report = await runSiteAudit(validatedUrl.toString());
  } catch (err) {
    if (err instanceof UrlGuardError) {
      return withLicenseCookie(
        NextResponse.json({ error: err.message, code: err.code }, { status: 400 })
      );
    }
    return withLicenseCookie(
      NextResponse.json({ error: "Failed to generate unlocked site audit report." }, { status: 500 })
    );
  }

  const response = withLicenseCookie(
    NextResponse.json(
      {
        unlocked: true,
        mode: getCreemMode(),
        tier,
        domain,
        instanceId: instance.id,
        activatedNow,
        activation: license.activation ?? null,
        activationLimit: license.activation_limit ?? null,
        report,
      },
      { status: 200 }
    )
  );

  // Also mint the standard 24h unlock session so /report reloads keep working.
  response.cookies.set(
    UNLOCK_COOKIE_NAME,
    signUnlockToken({ checkoutId: `license:${instance.id}`, targetUrl: report.url }, secret),
    cookieOptions(60 * 60 * 24)
  );

  return response;
}


/** DELETE /api/unlock/license — forget the license session on this browser. */
export async function DELETE() {
  const response = NextResponse.json({ cleared: true }, { status: 200 });
  response.cookies.set(LICENSE_COOKIE_NAME, "", cookieOptions(0));
  return response;
}
