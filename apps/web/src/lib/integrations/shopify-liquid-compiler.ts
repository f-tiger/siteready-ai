import { validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import { checkMcpNegativeIcpInput } from "@/lib/seo/mcp-html-landing";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

/**
 * Plan D — Zero-OAuth, Zero-App-Review Shopify Online Store 2.0 Liquid Block Compiler
 *
 * Produces an installable `siteready-eu-dpp-block.liquid` section/block that paid
 * SMB merchants drop directly into `sections/siteready-eu-dpp-block.liquid` via
 * Shopify Theme Editor in 60 seconds:
 * - Zero Shopify OAuth / App Store review dependencies
 * - Zero cookies, zero external blocking scripts
 * - WCAG 2.2 AA semantic HTML/CSS (>= 4.5:1 contrast, 44px touch targets, :focus-visible)
 * - Regulation (EU) 2023/1542 passport link (/01/<gtin14> or /p/<brand_slug>/<sku_slug>)
 * - Schema.org/Product compliance additionalProperty JSON-LD + AI Agentic Catalog link
 * - German §14 BFSG Barrierefreiheitserklärung link
 * - White-hat peer-discovery micro-link (?ref=storefront_badge&src=<encoded_domain>, rel="noopener")
 */

export const SHOPIFY_LIQUID_FILENAME = "siteready-eu-dpp-block.liquid";

export interface ShopifyLiquidCompileInput {
  tenantId: string;
  domain: string;
  brandName: string;
  brandSlug?: string | null;
  skuSlug?: string | null;
  modelName?: string | null;
  gtin14?: string | null;
  dppOrigin?: string | null;
  siteReadyOrigin?: string | null;
  bfsgStatementUrl?: string | null;
  chemistry?: string | null;
  ratedEnergyKwh?: number | null;
}

export interface CompiledShopifyLiquidBundle {
  filename: typeof SHOPIFY_LIQUID_FILENAME;
  liquidSource: string;
  domain: string;
  dppUrl: string;
  dppPath: string;
  dppRouteMode: "GS1_GTIN14" | "PERMANENT_SHORTLINK";
  agentCatalogUrl: string;
  bfsgStatementUrl: string;
  peerBadgeUrl: string;
  byteLength: number;
}

export class StorefrontKitError extends Error {
  public readonly code:
    | "NEGATIVE_ICP_EXCLUDED"
    | "INVALID_DOMAIN"
    | "INVALID_ORIGIN";
  public readonly status: 400 | 403;

  constructor(
    code: "NEGATIVE_ICP_EXCLUDED" | "INVALID_DOMAIN" | "INVALID_ORIGIN",
    status: 400 | 403,
    message: string
  ) {
    super(message);
    this.name = "StorefrontKitError";
    this.code = code;
    this.status = status;
  }
}

export function slugifyStorefrontSegment(
  raw: string | null | undefined,
  fallback: string
): string {
  const cleaned = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned.length > 0 ? cleaned : fallback;
}

function escapeHtmlText(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHttpsOrigin(
  rawOrigin: string | null | undefined,
  fallback: string
): string {
  const candidate = (rawOrigin ?? "").trim();
  if (!candidate) return fallback.replace(/\/+$/, "");
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new StorefrontKitError(
        "INVALID_ORIGIN",
        400,
        "Origin must use https:// or http://."
      );
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch (err) {
    if (err instanceof StorefrontKitError) throw err;
    throw new StorefrontKitError(
      "INVALID_ORIGIN",
      400,
      `Invalid origin URL: ${candidate}`
    );
  }
}

export function resolveStorefrontKitUrls(input: ShopifyLiquidCompileInput): {
  normalizedDomain: string;
  siteOrigin: string;
  dppOrigin: string;
  dppPath: string;
  dppUrl: string;
  dppRouteMode: "GS1_GTIN14" | "PERMANENT_SHORTLINK";
  agentCatalogUrl: string;
  bfsgStatementUrl: string;
  peerBadgeUrl: string;
  brandSlug: string;
  skuSlug: string;
  normalizedGtin14: string | null;
} {
  const icpCheck = checkMcpNegativeIcpInput(
    input.domain,
    input.brandName,
    input.dppOrigin ?? "",
    input.bfsgStatementUrl ?? ""
  );
  if (icpCheck.excluded) {
    throw new StorefrontKitError(
      "NEGATIVE_ICP_EXCLUDED",
      403,
      icpCheck.reason ??
        "Enterprise domain excluded under SiteReady AI Negative ICP Mandate."
    );
  }

  const normalizedDomain = normalizeDomainSlug(input.domain);
  if (!normalizedDomain) {
    throw new StorefrontKitError(
      "INVALID_DOMAIN",
      400,
      "A valid public SMB merchant domain is required to compile a storefront kit."
    );
  }

  const domainIcpCheck = checkMcpNegativeIcpInput(normalizedDomain);
  if (domainIcpCheck.excluded) {
    throw new StorefrontKitError(
      "NEGATIVE_ICP_EXCLUDED",
      403,
      domainIcpCheck.reason ??
        "Enterprise domain excluded under SiteReady AI Negative ICP Mandate."
    );
  }

  const siteOrigin = sanitizeHttpsOrigin(
    input.siteReadyOrigin,
    DEFAULT_SITE_ORIGIN
  );
  const dppOrigin = sanitizeHttpsOrigin(input.dppOrigin, siteOrigin);

  let normalizedGtin14: string | null = null;
  if (typeof input.gtin14 === "string" && input.gtin14.trim().length > 0) {
    const gtinCheck = validateAndNormalizeGtin(input.gtin14.trim());
    if (gtinCheck.valid && gtinCheck.gtin14) {
      normalizedGtin14 = gtinCheck.gtin14;
    }
  }

  const brandBase =
    input.brandSlug?.trim() ||
    input.brandName.trim() ||
    normalizedDomain.split(".")[0] ||
    "eu-brand";
  const brandSlug = slugifyStorefrontSegment(brandBase, "eu-brand");
  const skuSlug = slugifyStorefrontSegment(
    input.skuSlug ?? input.modelName ?? "flagship-battery",
    "flagship-battery"
  );

  const dppRouteMode: "GS1_GTIN14" | "PERMANENT_SHORTLINK" = normalizedGtin14
    ? "GS1_GTIN14"
    : "PERMANENT_SHORTLINK";
  const dppPath = normalizedGtin14
    ? `/01/${normalizedGtin14}`
    : `/p/${brandSlug}/${skuSlug}`;
  const dppUrl = `${dppOrigin}${dppPath}`;

  const agentCatalogUrl = `${siteOrigin}/api/public/agent-catalog/${encodeURIComponent(
    normalizedDomain
  )}`;

  let bfsgStatementUrl = `https://${normalizedDomain}/pages/barrierefreiheitserklaerung`;
  if (input.bfsgStatementUrl && input.bfsgStatementUrl.trim().length > 0) {
    try {
      const parsedBfsg = new URL(input.bfsgStatementUrl.trim());
      if (parsedBfsg.protocol === "https:" || parsedBfsg.protocol === "http:") {
        bfsgStatementUrl = parsedBfsg.toString();
      }
    } catch {
      // Keep deterministic accessible fallback on merchant domain
    }
  }

  const peerBadgeUrl = `${siteOrigin}/eu-battery?ref=storefront_badge&src=${encodeURIComponent(
    normalizedDomain
  )}`;

  return {
    normalizedDomain,
    siteOrigin,
    dppOrigin,
    dppPath,
    dppUrl,
    dppRouteMode,
    agentCatalogUrl,
    bfsgStatementUrl,
    peerBadgeUrl,
    brandSlug,
    skuSlug,
    normalizedGtin14,
  };
}

/**
 * Compiles a complete Shopify Online Store 2.0 section (`siteready-eu-dpp-block.liquid`)
 * with embedded JSON-LD, AI Agentic Catalog `<link rel="alternate">`, WCAG 2.2 AA badge,
 * §14 BFSG Barrierefreiheitserklärung link, and honest peer-discovery micro-link.
 */
export function compileShopifyLiquidBlock(
  input: ShopifyLiquidCompileInput
): CompiledShopifyLiquidBundle {
  const urls = resolveStorefrontKitUrls(input);
  const safeBrand = escapeHtmlText(input.brandName.trim() || urls.normalizedDomain);
  const safeModel = escapeHtmlText(
    (input.modelName ?? "").trim() || `${input.brandName.trim()} EU Battery SKU`
  );

  const additionalProperties: Array<Record<string, unknown>> = [
    {
      "@type": "PropertyValue",
      name: "EU_Battery_DPP_URI",
      propertyID: "https://eur-lex.europa.eu/eli/reg/2023/1542/oj",
      value: urls.dppUrl,
    },
    {
      "@type": "PropertyValue",
      name: "BFSG_Sec14_Barrierefreiheitserklaerung",
      value: urls.bfsgStatementUrl,
    },
    {
      "@type": "PropertyValue",
      name: "Agentic_Hardware_Catalog_Feed",
      value: urls.agentCatalogUrl,
    },
  ];

  if (typeof input.chemistry === "string" && input.chemistry.trim().length > 0) {
    additionalProperties.push({
      "@type": "PropertyValue",
      name: "Battery_Cell_Chemistry",
      value: input.chemistry.trim(),
    });
  }

  if (
    typeof input.ratedEnergyKwh === "number" &&
    Number.isFinite(input.ratedEnergyKwh) &&
    input.ratedEnergyKwh > 0
  ) {
    additionalProperties.push({
      "@type": "PropertyValue",
      name: "Rated_Energy_Capacity_kWh",
      unitCode: "KWH",
      value: Number(input.ratedEnergyKwh.toFixed(3)),
    });
  }

  const productJsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: (input.modelName ?? "").trim() || `${input.brandName.trim()} Battery System`,
    brand: {
      "@type": "Brand",
      name: input.brandName.trim() || urls.normalizedDomain,
    },
    ...(urls.normalizedGtin14 ? { gtin14: urls.normalizedGtin14 } : {}),
    additionalProperty: additionalProperties,
  };

  const serializedJsonLd = JSON.stringify(productJsonLd, null, 2).replace(
    /</g,
    "\\u003c"
  );

  const schemaDefinition = {
    name: "EU Battery DPP & BFSG",
    tag: "section",
    class: "sr-eu-dpp-wrapper",
    settings: [
      {
        type: "text",
        id: "heading_de",
        label: "Compliance Heading (DE/EN)",
        default: "EU-Batteriepass & Barrierefreiheit (VO (EU) 2023/1542)",
      },
      {
        type: "url",
        id: "default_dpp_url",
        label: "EU Battery Digital Product Passport URL",
      },
      {
        type: "url",
        id: "bfsg_statement_url",
        label: "§14 BFSG Barrierefreiheitserklärung URL",
      },
    ],
    presets: [
      {
        name: "EU Battery DPP & BFSG Compliance Block",
      },
    ],
  };

  const liquidSource = `{% comment %}
  SiteReady AI — Zero-OAuth EU Battery DPP (VO (EU) 2023/1542) & §14 BFSG Drop-In Block
  Tenant: ${escapeHtmlText(input.tenantId)} · Domain: ${escapeHtmlText(urls.normalizedDomain)}
  Zero cookies · Zero external blocking JavaScript · WCAG 2.2 AA contrast >= 7.2:1
{% endcomment %}
{%- assign sr_dpp_url = product.metafields.siteready.dpp_url | default: section.settings.default_dpp_url | default: '${escapeHtmlText(urls.dppUrl)}' -%}
{%- assign sr_bfsg_url = section.settings.bfsg_statement_url | default: '${escapeHtmlText(urls.bfsgStatementUrl)}' -%}
{%- assign sr_heading = section.settings.heading_de | default: 'EU-Batteriepass & Barrierefreiheit (VO (EU) 2023/1542)' -%}

<link rel="alternate" type="application/json" href="${escapeHtmlText(urls.agentCatalogUrl)}" title="EU Energy &amp; Battery Agentic Product Catalog (${safeBrand})" />

<style>
  .sr-eu-dpp-card {
    background-color: #ffffff;
    color: #0f172a;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    padding: 16px 18px;
    margin: 16px 0;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    line-height: 1.5;
  }
  .sr-eu-dpp-title {
    margin: 0 0 8px 0;
    font-size: 1rem;
    font-weight: 700;
    color: #0f172a;
  }
  .sr-eu-dpp-desc {
    margin: 0 0 12px 0;
    font-size: 0.875rem;
    color: #1e293b;
  }
  .sr-eu-dpp-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .sr-eu-dpp-btn {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 10px 14px;
    border-radius: 6px;
    background-color: #065f46;
    color: #ffffff !important;
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .sr-eu-dpp-bfsg-link {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 10px 12px;
    border-radius: 6px;
    border: 1px solid #334155;
    background-color: #f8fafc;
    color: #0f172a !important;
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .sr-eu-dpp-btn:focus-visible,
  .sr-eu-dpp-bfsg-link:focus-visible,
  .sr-eu-dpp-meta a:focus-visible {
    outline: 3px solid #1d4ed8;
    outline-offset: 2px;
  }
  .sr-eu-dpp-meta {
    margin: 12px 0 0 0;
    padding-top: 10px;
    border-top: 1px solid #e2e8f0;
    font-size: 0.75rem;
    color: #334155;
  }
  .sr-eu-dpp-meta a {
    color: #0f172a;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
</style>

<div class="sr-eu-dpp-card" role="region" aria-labelledby="sr-eu-dpp-heading-{{ section.id | default: 'main' }}">
  <h2 id="sr-eu-dpp-heading-{{ section.id | default: 'main' }}" class="sr-eu-dpp-title">
    {{ sr_heading | escape }}
  </h2>
  <p class="sr-eu-dpp-desc">
    Technische Produktdaten gemäß Verordnung (EU) 2023/1542 (Anhang VI &amp; XIII) für <strong>{{ product.title | default: '${safeModel}' | escape }}</strong> (${safeBrand}).
  </p>
  <div class="sr-eu-dpp-actions">
    <a class="sr-eu-dpp-btn" href="{{ sr_dpp_url | escape }}" rel="noopener">
      Digitalen EU-Batteriepass öffnen (${escapeHtmlText(urls.dppPath)})
    </a>
    <a class="sr-eu-dpp-bfsg-link" href="{{ sr_bfsg_url | escape }}">
      Barrierefreiheitserklärung (§14 BFSG)
    </a>
  </div>
  <p class="sr-eu-dpp-meta">
    Technischer DPP- &amp; WCAG-2.2-AA-Preflight kompiliert mit
    <a href="${escapeHtmlText(urls.peerBadgeUrl)}" rel="noopener">SiteReady AI Technical Compliance Preflight</a>
    (automatisierte technische Prüfung; gesetzliche Wirtschaftsakteur-Pflicht verbleibt beim Händler).
  </p>
</div>

<script type="application/ld+json">
${serializedJsonLd}
</script>

{% schema %}
${JSON.stringify(schemaDefinition, null, 2)}
{% endschema %}
`;

  const byteLength = new TextEncoder().encode(liquidSource).byteLength;

  return {
    filename: SHOPIFY_LIQUID_FILENAME,
    liquidSource,
    domain: urls.normalizedDomain,
    dppUrl: urls.dppUrl,
    dppPath: urls.dppPath,
    dppRouteMode: urls.dppRouteMode,
    agentCatalogUrl: urls.agentCatalogUrl,
    bfsgStatementUrl: urls.bfsgStatementUrl,
    peerBadgeUrl: urls.peerBadgeUrl,
    byteLength,
  };
}
