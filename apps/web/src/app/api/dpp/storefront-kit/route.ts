import { NextResponse } from "next/server";
import { verifyActiveDppLicense } from "@/app/(marketing)/workspace/dpp-auth";
import {
  type DppCloudflareEnv,
  type DppModelRow,
  type DppTenantRow,
  resolveDppEnv,
} from "@/lib/dpp/runtime";
import {
  stampStorefrontActivationInD1,
  verifyMerchantStorefrontEmbedHealth,
} from "@/lib/integrations/embed-health-verifier";
import {
  SHOPIFY_LIQUID_FILENAME,
  StorefrontKitError,
  compileShopifyLiquidBlock,
} from "@/lib/integrations/shopify-liquid-compiler";
import {
  WOOCOMMERCE_ZIP_FILENAME,
  buildWooCommerceComplianceZip,
} from "@/lib/integrations/woocommerce-zip-builder";
import { checkMcpNegativeIcpInput } from "@/lib/seo/mcp-html-landing";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

const ALLOWED_PAID_TIERS = new Set<DppTenantRow["tier"]>([
  "LOCK_79",
  "SINGLE_499",
  "PRO_1499",
]);

interface DppShortlinkAliasRow {
  alias_id: string;
  tenant_id: string;
  brand_slug: string;
  sku_slug: string;
  gtin14_bound: string | null;
  cname_host: string | null;
  cname_verified_at: string | null;
}

function buildAuthAugmentedRequest(
  req: Request,
  fallbackQueryKey?: string | null
): Request {
  if (
    req.headers.get("authorization") ||
    req.headers.get("x-license-key") ||
    !fallbackQueryKey?.trim()
  ) {
    return req;
  }
  const headers = new Headers(req.headers);
  headers.set("authorization", `Bearer ${fallbackQueryKey.trim()}`);
  return new Request(req.url, {
    method: req.method,
    headers,
  });
}

function inferTenantMerchantDomain(
  tenant: DppTenantRow,
  explicitDomain?: string | null
): string | null {
  if (typeof explicitDomain === "string" && explicitDomain.trim().length > 0) {
    return explicitDomain.trim();
  }
  if (tenant.custom_hostname && tenant.custom_hostname.trim().length > 0) {
    const cleaned = tenant.custom_hostname
      .trim()
      .toLowerCase()
      .replace(/^(?:dpp|pass|passport|qr)\./, "");
    const norm = normalizeDomainSlug(cleaned);
    if (norm) return norm;
  }
  if (tenant.eu_operator_impressum_url) {
    try {
      const parsed = new URL(tenant.eu_operator_impressum_url);
      const norm = normalizeDomainSlug(parsed.hostname);
      if (norm && norm !== "example.de" && norm !== "example.com") {
        return norm;
      }
      if (norm) return norm;
    } catch {
      // Fall through
    }
  }
  return null;
}

async function resolveTenantPassportContext(
  env: DppCloudflareEnv,
  tenant: DppTenantRow,
  overrides: {
    gtin14?: string | null;
    brandName?: string | null;
    brandSlug?: string | null;
    skuSlug?: string | null;
    bfsgUrl?: string | null;
    preferShortlink?: boolean;
  }
): Promise<{
  brandName: string;
  brandSlug: string | null;
  skuSlug: string | null;
  modelName: string | null;
  gtin14: string | null;
  dppOrigin: string;
  siteReadyOrigin: string;
  chemistry: string | null;
  ratedEnergyKwh: number | null;
}> {
  const siteReadyOrigin = (env.APP_URL?.trim() || DEFAULT_SITE_ORIGIN).replace(
    /\/+$/,
    ""
  );

  let aliasRow: DppShortlinkAliasRow | null = null;
  try {
    aliasRow = await env.DB_EU.prepare(
      "SELECT alias_id, tenant_id, brand_slug, sku_slug, gtin14_bound, cname_host, cname_verified_at FROM dpp_shortlink_aliases WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 1"
    )
      .bind(tenant.tenant_id)
      .first<DppShortlinkAliasRow>();
  } catch {
    aliasRow = null;
  }

  let modelRow: DppModelRow | null = null;
  try {
    if (overrides.gtin14 && overrides.gtin14.trim().length > 0) {
      const found = await env.DB_EU.prepare(
        "SELECT * FROM dpp_models WHERE tenant_id = ? AND gtin14 = ? LIMIT 1"
      )
        .bind(tenant.tenant_id, overrides.gtin14.trim())
        .first<DppModelRow>();
      modelRow = found;
    }
    if (!modelRow) {
      modelRow = await env.DB_EU.prepare(
        "SELECT * FROM dpp_models WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 1"
      )
        .bind(tenant.tenant_id)
        .first<DppModelRow>();
    }
  } catch {
    modelRow = null;
  }

  let parsedBrand: string | null = null;
  let parsedModelName: string | null = null;
  let parsedChemistry: string | null = null;
  let parsedKwh: number | null = null;

  if (modelRow?.public_json) {
    try {
      const pub = JSON.parse(modelRow.public_json) as Record<string, unknown>;
      if (typeof pub.brand_name === "string" && pub.brand_name.trim()) {
        parsedBrand = pub.brand_name.trim();
      }
      if (typeof pub.model_name === "string" && pub.model_name.trim()) {
        parsedModelName = pub.model_name.trim();
      }
      const fields = (pub.public_fields ?? pub) as Record<string, unknown>;
      const chemObj = fields.battery_chemistry as
        | { value?: unknown }
        | string
        | undefined;
      if (typeof chemObj === "string" && chemObj.trim()) {
        parsedChemistry = chemObj.trim();
      } else if (
        chemObj &&
        typeof chemObj === "object" &&
        typeof chemObj.value === "string"
      ) {
        parsedChemistry = chemObj.value.trim();
      }
      const capObj = fields.rated_energy_kwh as
        | { value?: unknown }
        | number
        | undefined;
      if (typeof capObj === "number" && Number.isFinite(capObj)) {
        parsedKwh = capObj;
      } else if (
        capObj &&
        typeof capObj === "object" &&
        typeof capObj.value === "number" &&
        Number.isFinite(capObj.value)
      ) {
        parsedKwh = capObj.value;
      }
    } catch {
      // Ignore malformed JSON in partial seed
    }
  }

  const verifiedCnameHost =
    aliasRow?.cname_verified_at && aliasRow.cname_host
      ? aliasRow.cname_host
      : tenant.custom_hostname;

  const dppOrigin = verifiedCnameHost
    ? `https://${verifiedCnameHost.replace(/^https?:\/\//, "").replace(/\/.*$/, "")}`
    : siteReadyOrigin;

  const effectiveGtin14 = overrides.preferShortlink
    ? null
    : (overrides.gtin14?.trim() ||
      aliasRow?.gtin14_bound ||
      modelRow?.gtin14 ||
      null);

  return {
    brandName:
      overrides.brandName?.trim() ||
      parsedBrand ||
      tenant.eu_operator_name ||
      "EU Energy Brand",
    brandSlug: overrides.brandSlug?.trim() || aliasRow?.brand_slug || null,
    skuSlug: overrides.skuSlug?.trim() || aliasRow?.sku_slug || null,
    modelName: parsedModelName,
    gtin14: effectiveGtin14,
    dppOrigin,
    siteReadyOrigin,
    chemistry: parsedChemistry,
    ratedEnergyKwh: parsedKwh,
  };
}

export async function GET(req: Request): Promise<Response> {
  const env = await resolveDppEnv();
  const url = new URL(req.url);
  const queryLicenseKey =
    url.searchParams.get("license_key") ?? url.searchParams.get("licenseKey");

  const auth = await verifyActiveDppLicense(
    buildAuthAugmentedRequest(req, queryLicenseKey),
    env
  );
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }

  if (!ALLOWED_PAID_TIERS.has(auth.tenant.tier)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Active paid DPP license tier (LOCK_79, SINGLE_499, or PRO_1499) is required.",
      },
      { status: 403 }
    );
  }

  const rawDomain = inferTenantMerchantDomain(
    auth.tenant,
    url.searchParams.get("domain")
  );
  if (!rawDomain) {
    return NextResponse.json(
      {
        ok: false,
        error: "Unable to determine merchant storefront domain; pass ?domain=<your-store.de>.",
      },
      { status: 400 }
    );
  }

  const icpCheck = checkMcpNegativeIcpInput(
    rawDomain,
    auth.tenant.eu_operator_name,
    auth.tenant.eu_operator_impressum_url,
    auth.tenant.custom_hostname ?? "",
    url.searchParams.get("brand_name") ?? ""
  );
  if (icpCheck.excluded) {
    return NextResponse.json(
      {
        ok: false,
        code: "NEGATIVE_ICP_EXCLUDED",
        error:
          icpCheck.reason ??
          "Enterprise domain excluded under SiteReady AI Negative ICP Mandate.",
      },
      { status: 403 }
    );
  }

  const format = (url.searchParams.get("format") ?? "shopify")
    .trim()
    .toLowerCase();
  if (format !== "shopify" && format !== "woocommerce") {
    return NextResponse.json(
      {
        ok: false,
        error: 'Unsupported format; expected "shopify" or "woocommerce".',
      },
      { status: 400 }
    );
  }

  const context = await resolveTenantPassportContext(env, auth.tenant, {
    gtin14: url.searchParams.get("gtin") ?? url.searchParams.get("gtin14"),
    brandName: url.searchParams.get("brand_name"),
    brandSlug: url.searchParams.get("brand_slug"),
    skuSlug: url.searchParams.get("sku_slug") ?? url.searchParams.get("sku"),
    bfsgUrl: url.searchParams.get("bfsg_url"),
    preferShortlink: url.searchParams.get("prefer_shortlink") === "1",
  });

  const nowIso = new Date().toISOString();

  try {
    if (format === "shopify") {
      const compiled = compileShopifyLiquidBlock({
        tenantId: auth.tenant.tenant_id,
        domain: rawDomain,
        brandName: context.brandName,
        brandSlug: context.brandSlug,
        skuSlug: context.skuSlug,
        modelName: context.modelName,
        gtin14: context.gtin14,
        dppOrigin: context.dppOrigin,
        siteReadyOrigin: context.siteReadyOrigin,
        bfsgStatementUrl: url.searchParams.get("bfsg_url"),
        chemistry: context.chemistry,
        ratedEnergyKwh: context.ratedEnergyKwh,
      });

      const stamped = await stampStorefrontActivationInD1(env.DB_EU, {
        tenantId: auth.tenant.tenant_id,
        domain: compiled.domain,
        platform: "SHOPIFY_LIQUID",
        markDownloaded: true,
        nowIso,
      });

      if (url.searchParams.get("bundle") === "json") {
        return NextResponse.json(
          {
            ok: true,
            format: "shopify",
            tenant_id: auth.tenant.tenant_id,
            tier: auth.tenant.tier,
            downloaded_at: nowIso,
            paid_79_activated_at: stamped.paid_79_activated_at,
            ...compiled,
          },
          {
            status: 200,
            headers: { "Cache-Control": "no-store" },
          }
        );
      }

      return new Response(compiled.liquidSource, {
        status: 200,
        headers: {
          "Content-Type": "text/x-liquid; charset=utf-8",
          "Content-Disposition": `attachment; filename="${SHOPIFY_LIQUID_FILENAME}"`,
          "Cache-Control": "no-store",
          "X-Storefront-Platform": "SHOPIFY_LIQUID",
          "X-Dpp-Route-Mode": compiled.dppRouteMode,
        },
      });
    }

    const builtZip = buildWooCommerceComplianceZip({
      tenantId: auth.tenant.tenant_id,
      domain: rawDomain,
      brandName: context.brandName,
      brandSlug: context.brandSlug,
      skuSlug: context.skuSlug,
      modelName: context.modelName,
      gtin14: context.gtin14,
      dppOrigin: context.dppOrigin,
      siteReadyOrigin: context.siteReadyOrigin,
      bfsgStatementUrl: url.searchParams.get("bfsg_url"),
      chemistry: context.chemistry,
      ratedEnergyKwh: context.ratedEnergyKwh,
    });

    await stampStorefrontActivationInD1(env.DB_EU, {
      tenantId: auth.tenant.tenant_id,
      domain: builtZip.domain,
      platform: "WOOCOMMERCE_ZIP",
      markDownloaded: true,
      nowIso,
    });

    const zipArrayBuffer = builtZip.zipBytes.buffer.slice(
      builtZip.zipBytes.byteOffset,
      builtZip.zipBytes.byteOffset + builtZip.zipBytes.byteLength
    ) as ArrayBuffer;

    return new Response(zipArrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${WOOCOMMERCE_ZIP_FILENAME}"`,
        "Cache-Control": "no-store",
        "X-Storefront-Platform": "WOOCOMMERCE_ZIP",
        "X-Zip-Byte-Length": String(builtZip.byteLength),
      },
    });
  } catch (err) {
    if (err instanceof StorefrontKitError) {
      return NextResponse.json(
        { ok: false, code: err.code, error: err.message },
        { status: err.status }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to compile storefront compliance kit.",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: Request): Promise<Response> {
  const env = await resolveDppEnv();
  const url = new URL(req.url);

  let body: Record<string, unknown> = {};
  const rawBodyText = await req.text();
  if (rawBodyText.trim().length > 0) {
    try {
      body = JSON.parse(rawBodyText) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { ok: false, error: "Invalid JSON request body." },
        { status: 400 }
      );
    }
  }

  const fallbackKey =
    (typeof body.license_key === "string" ? body.license_key : null) ??
    url.searchParams.get("license_key");

  const auth = await verifyActiveDppLicense(
    buildAuthAugmentedRequest(req, fallbackKey),
    env
  );
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }

  if (!ALLOWED_PAID_TIERS.has(auth.tenant.tier)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Active paid DPP license tier (LOCK_79, SINGLE_499, or PRO_1499) is required.",
      },
      { status: 403 }
    );
  }

  const action =
    typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
  if (action !== "verify_live") {
    return NextResponse.json(
      {
        ok: false,
        error: 'Unsupported action; expected { "action": "verify_live" }.',
      },
      { status: 400 }
    );
  }

  const rawDomain = inferTenantMerchantDomain(
    auth.tenant,
    typeof body.domain === "string" ? body.domain : url.searchParams.get("domain")
  );
  if (!rawDomain) {
    return NextResponse.json(
      {
        ok: false,
        error: "Unable to determine merchant storefront domain; provide domain in request body.",
      },
      { status: 400 }
    );
  }

  const tenantIcpCheck = checkMcpNegativeIcpInput(
    rawDomain,
    auth.tenant.eu_operator_name,
    auth.tenant.eu_operator_impressum_url,
    auth.tenant.custom_hostname ?? ""
  );
  if (tenantIcpCheck.excluded) {
    return NextResponse.json(
      {
        ok: false,
        code: "NEGATIVE_ICP_EXCLUDED",
        error:
          tenantIcpCheck.reason ??
          "Enterprise domain excluded under SiteReady AI Negative ICP Mandate.",
      },
      { status: 403 }
    );
  }

  const verification = await verifyMerchantStorefrontEmbedHealth(env, {
    tenantId: auth.tenant.tenant_id,
    domain: rawDomain,
    targetPath: typeof body.targetPath === "string" ? body.targetPath : undefined,
  });

  if (!verification.ok) {
    const status =
      verification.code === "NEGATIVE_ICP_EXCLUDED"
        ? 403
        : verification.code.startsWith("SSRF_") ||
            verification.code === "INVALID_URL"
          ? 400
          : 422;
    return NextResponse.json(verification, {
      status,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return NextResponse.json(verification, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
