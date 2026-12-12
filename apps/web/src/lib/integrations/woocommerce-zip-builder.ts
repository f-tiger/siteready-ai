import { strToU8, zipSync } from "fflate";
import {
  type ShopifyLiquidCompileInput,
  StorefrontKitError,
  resolveStorefrontKitUrls,
} from "@/lib/integrations/shopify-liquid-compiler";

/**
 * Plan D — Pure-JS In-Memory WooCommerce / WordPress Compliance Drop-In `.zip` Builder
 *
 * Produces an installable `< 8KB` (`< 8192` bytes) WordPress plugin archive
 * `siteready-eu-compliance.zip` using `fflate.zipSync`:
 * - `siteready-eu-compliance/siteready-eu-compliance.php`
 * - `siteready-eu-compliance/readme.txt`
 *
 * Security & Runtime Invariants:
 * - 100% pure TypeScript for Cloudflare Workers Edge Runtime
 * - Enforces WordPress security standards (`defined( 'ABSPATH' )`, `esc_url()`,
 *   `esc_html()`, `esc_attr()`, `wp_json_encode()`)
 * - Zero cookies, zero external blocking scripts, zero outbound phone-home calls
 */

export const WOOCOMMERCE_PLUGIN_SLUG = "siteready-eu-compliance";
export const WOOCOMMERCE_ZIP_FILENAME = "siteready-eu-compliance.zip";
export const MAX_WOOCOMMERCE_ZIP_BYTES = 8192;

const DETERMINISTIC_PLUGIN_ZIP_DATE = new Date("2026-12-01T00:00:00.000Z");

export type WooCommerceZipBuildInput = ShopifyLiquidCompileInput;

export interface BuiltWooCommerceComplianceZip {
  filename: typeof WOOCOMMERCE_ZIP_FILENAME;
  zipBytes: Uint8Array;
  byteLength: number;
  filePaths: readonly [
    "siteready-eu-compliance/siteready-eu-compliance.php",
    "siteready-eu-compliance/readme.txt",
  ];
  domain: string;
  dppUrl: string;
  dppPath: string;
  agentCatalogUrl: string;
  bfsgStatementUrl: string;
  peerBadgeUrl: string;
}

function escapePhpSingleQuoted(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function compileWooCommercePluginPhp(
  input: WooCommerceZipBuildInput,
  urls: ReturnType<typeof resolveStorefrontKitUrls>
): string {
  const brandPhp = escapePhpSingleQuoted(
    input.brandName.trim() || urls.normalizedDomain
  );
  const modelPhp = escapePhpSingleQuoted(
    (input.modelName ?? "").trim() || `${input.brandName.trim()} EU Battery`
  );
  const dppUrlPhp = escapePhpSingleQuoted(urls.dppUrl);
  const dppPathPhp = escapePhpSingleQuoted(urls.dppPath);
  const catalogUrlPhp = escapePhpSingleQuoted(urls.agentCatalogUrl);
  const bfsgUrlPhp = escapePhpSingleQuoted(urls.bfsgStatementUrl);
  const badgeUrlPhp = escapePhpSingleQuoted(urls.peerBadgeUrl);
  const gtinPhp = escapePhpSingleQuoted(urls.normalizedGtin14 ?? "");
  const chemistryPhp = escapePhpSingleQuoted((input.chemistry ?? "").trim());
  const kwhPhp =
    typeof input.ratedEnergyKwh === "number" &&
    Number.isFinite(input.ratedEnergyKwh) &&
    input.ratedEnergyKwh > 0
      ? Number(input.ratedEnergyKwh.toFixed(3)).toString()
      : "";

  return `<?php
/**
 * Plugin Name: SiteReady EU Battery DPP & BFSG Compliance
 * Description: Zero-cookie EU Battery Digital Product Passport (Regulation (EU) 2023/1542), AI Agentic Catalog discovery link, and German sec. 14 BFSG accessibility statement block for WooCommerce.
 * Version: 1.0.0
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * Author: SiteReady AI Technical Compiler
 * License: MIT
 */

if ( ! defined( 'ABSPATH' ) ) {
\texit;
}

function siteready_eu_dpp_config() {
\treturn array(
\t\t'brand'       => '${brandPhp}',
\t\t'model'       => '${modelPhp}',
\t\t'dpp_url'     => '${dppUrlPhp}',
\t\t'dpp_path'    => '${dppPathPhp}',
\t\t'catalog_url' => '${catalogUrlPhp}',
\t\t'bfsg_url'    => '${bfsgUrlPhp}',
\t\t'badge_url'   => '${badgeUrlPhp}',
\t\t'gtin14'      => '${gtinPhp}',
\t\t'chemistry'   => '${chemistryPhp}',
\t\t'kwh'         => '${kwhPhp}',
\t);
}

function siteready_eu_dpp_resolve_product_url( $post_id, $default_url ) {
\tif ( $post_id && function_exists( 'get_post_meta' ) ) {
\t\t$custom = get_post_meta( $post_id, '_siteready_dpp_url', true );
\t\tif ( is_string( $custom ) && '' !== trim( $custom ) ) {
\t\t\treturn trim( $custom );
\t\t}
\t}
\treturn $default_url;
}

function siteready_eu_dpp_head_tags() {
\t$cfg = siteready_eu_dpp_config();
\techo '<link rel="alternate" type="application/json" href="' . esc_url( $cfg['catalog_url'] ) . '" title="' . esc_attr( 'EU Energy & Battery Agentic Product Catalog (' . $cfg['brand'] . ')' ) . '" />' . "\\n";
\t$post_id = function_exists( 'get_the_ID' ) ? (int) get_the_ID() : 0;
\t$dpp_url = siteready_eu_dpp_resolve_product_url( $post_id, $cfg['dpp_url'] );
\t$props   = array(
\t\tarray(
\t\t\t'@type'      => 'PropertyValue',
\t\t\t'name'       => 'EU_Battery_DPP_URI',
\t\t\t'propertyID' => 'https://eur-lex.europa.eu/eli/reg/2023/1542/oj',
\t\t\t'value'      => esc_url_raw( $dpp_url ),
\t\t),
\t\tarray(
\t\t\t'@type' => 'PropertyValue',
\t\t\t'name'  => 'BFSG_Sec14_Barrierefreiheitserklaerung',
\t\t\t'value' => esc_url_raw( $cfg['bfsg_url'] ),
\t\t),
\t\tarray(
\t\t\t'@type' => 'PropertyValue',
\t\t\t'name'  => 'Agentic_Hardware_Catalog_Feed',
\t\t\t'value' => esc_url_raw( $cfg['catalog_url'] ),
\t\t),
\t);
\tif ( '' !== $cfg['chemistry'] ) {
\t\t$props[] = array(
\t\t\t'@type' => 'PropertyValue',
\t\t\t'name'  => 'Battery_Cell_Chemistry',
\t\t\t'value' => $cfg['chemistry'],
\t\t);
\t}
\tif ( '' !== $cfg['kwh'] ) {
\t\t$props[] = array(
\t\t\t'@type'    => 'PropertyValue',
\t\t\t'name'     => 'Rated_Energy_Capacity_kWh',
\t\t\t'unitCode' => 'KWH',
\t\t\t'value'    => (float) $cfg['kwh'],
\t\t);
\t}
\t$ld = array(
\t\t'@context'           => 'https://schema.org',
\t\t'@type'              => 'Product',
\t\t'name'               => $cfg['model'],
\t\t'brand'              => array(
\t\t\t'@type' => 'Brand',
\t\t\t'name'  => $cfg['brand'],
\t\t),
\t\t'additionalProperty' => $props,
\t);
\tif ( '' !== $cfg['gtin14'] ) {
\t\t$ld['gtin14'] = $cfg['gtin14'];
\t}
\t$json = wp_json_encode( $ld, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
\tif ( is_string( $json ) && '' !== $json ) {
\t\techo '<script type="application/ld+json">' . $json . '</script>' . "\\n";
\t}
}
add_action( 'wp_head', 'siteready_eu_dpp_head_tags', 20 );

function siteready_eu_dpp_render_product_badge() {
\t$cfg     = siteready_eu_dpp_config();
\t$post_id = function_exists( 'get_the_ID' ) ? (int) get_the_ID() : 0;
\t$dpp_url = siteready_eu_dpp_resolve_product_url( $post_id, $cfg['dpp_url'] );
\techo '<section class="' . esc_attr( 'sr-eu-dpp-woo-box' ) . '" aria-label="' . esc_attr( 'EU-Batteriepass und Barrierefreiheit' ) . '" style="background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:8px;padding:14px 16px;margin:14px 0;line-height:1.5;">';
\techo '<p style="margin:0 0 10px 0;font-size:14px;font-weight:700;color:#0f172a;">' . esc_html( 'EU-Batteriepass (VO (EU) 2023/1542) & Barrierefreiheit' ) . '</p>';
\techo '<p style="margin:0 0 10px 0;display:flex;flex-wrap:wrap;gap:8px;">';
\techo '<a href="' . esc_url( $dpp_url ) . '" rel="noopener" style="display:inline-flex;align-items:center;min-height:44px;padding:8px 12px;border-radius:6px;background:#065f46;color:#ffffff;font-size:13px;font-weight:600;text-decoration:underline;">' . esc_html( 'Digitalen EU-Batteriepass öffnen (' . $cfg['dpp_path'] . ')' ) . '</a>';
\techo '<a href="' . esc_url( $cfg['bfsg_url'] ) . '" style="display:inline-flex;align-items:center;min-height:44px;padding:8px 12px;border-radius:6px;border:1px solid #334155;background:#f8fafc;color:#0f172a;font-size:13px;font-weight:600;text-decoration:underline;">' . esc_html( 'Barrierefreiheitserklärung (§14 BFSG)' ) . '</a>';
\techo '</p>';
\techo '<p style="margin:0;font-size:12px;color:#334155;">' . esc_html( 'Technischer DPP- & WCAG-2.2-AA-Preflight kompiliert mit ' ) . '<a href="' . esc_url( $cfg['badge_url'] ) . '" rel="noopener" style="color:#0f172a;text-decoration:underline;">' . esc_html( 'SiteReady AI Technical Compliance Preflight' ) . '</a>' . esc_html( ' (automatisierte Basisprüfung; Wirtschaftsakteur-Pflicht verbleibt beim Händler).' ) . '</p>';
\techo '</section>';
}
add_action( 'woocommerce_product_meta_end', 'siteready_eu_dpp_render_product_badge', 20 );

function siteready_eu_dpp_render_bfsg_footer() {
\t$cfg = siteready_eu_dpp_config();
\techo '<div class="' . esc_attr( 'sr-eu-bfsg-footer' ) . '" style="text-align:center;padding:10px 12px;font-size:13px;color:#0f172a;background:#ffffff;">';
\techo '<a href="' . esc_url( $cfg['bfsg_url'] ) . '" style="color:#0f172a;text-decoration:underline;font-weight:600;">' . esc_html( 'Barrierefreiheitserklärung (§14 BFSG)' ) . '</a>';
\techo ' · <a href="' . esc_url( $cfg['dpp_url'] ) . '" rel="noopener" style="color:#0f172a;text-decoration:underline;">' . esc_html( 'EU-Batteriepass' ) . '</a>';
\techo '</div>';
}
add_action( 'wp_footer', 'siteready_eu_dpp_render_bfsg_footer', 30 );
`;
}

function compileWooCommerceReadmeTxt(
  input: WooCommerceZipBuildInput,
  urls: ReturnType<typeof resolveStorefrontKitUrls>
): string {
  return `=== SiteReady EU Battery DPP & BFSG Compliance ===
Contributors: sitereadyai
Tags: eu-battery-passport, dpp, bfsg, wcag, woocommerce
Requires at least: 6.0
Tested up to: 6.7
Requires PHP: 7.4
Stable tag: 1.0.0
License: MIT

Zero-cookie EU Battery Digital Product Passport (Regulation (EU) 2023/1542) & German sec. 14 BFSG compliance block for ${urls.normalizedDomain}.

== Description ==
1. Renders your EU Battery Digital Product Passport link (${urls.dppUrl}) on WooCommerce product pages.
2. Publishes Schema.org/Product additionalProperty JSON-LD and AI Agentic Catalog discovery link (${urls.agentCatalogUrl}).
3. Adds an accessible German sec. 14 BFSG Barrierefreiheitserklaerung link (${urls.bfsgStatementUrl}).
4. Optional per-SKU override: set custom post meta key _siteready_dpp_url on any WooCommerce product.

Liability & WCAG Coverage Boundary:
Automated DOM checks cover ~35% of machine-testable WCAG 2.2 AA rules and are not legal advice. Statutory EU Economic Operator duties under Regulation (EU) 2023/1542 remain with ${input.brandName.trim() || urls.normalizedDomain}.
`;
}

/**
 * Builds the in-memory `< 8KB` installable WordPress/WooCommerce `.zip` plugin archive.
 */
export function buildWooCommerceComplianceZip(
  input: WooCommerceZipBuildInput
): BuiltWooCommerceComplianceZip {
  const urls = resolveStorefrontKitUrls(input);
  const phpSource = compileWooCommercePluginPhp(input, urls);
  const readmeSource = compileWooCommerceReadmeTxt(input, urls);

  const phpPath =
    "siteready-eu-compliance/siteready-eu-compliance.php" as const;
  const readmePath = "siteready-eu-compliance/readme.txt" as const;

  const zipBytes = zipSync(
    {
      [phpPath]: [
        strToU8(phpSource),
        { level: 9, mtime: DETERMINISTIC_PLUGIN_ZIP_DATE },
      ],
      [readmePath]: [
        strToU8(readmeSource),
        { level: 9, mtime: DETERMINISTIC_PLUGIN_ZIP_DATE },
      ],
    },
    { level: 9, mtime: DETERMINISTIC_PLUGIN_ZIP_DATE }
  );

  if (zipBytes.byteLength >= MAX_WOOCOMMERCE_ZIP_BYTES) {
    throw new StorefrontKitError(
      "INVALID_DOMAIN",
      400,
      `Compiled WooCommerce plugin archive (${zipBytes.byteLength} bytes) exceeded the 8192-byte ceiling.`
    );
  }

  return {
    filename: WOOCOMMERCE_ZIP_FILENAME,
    zipBytes,
    byteLength: zipBytes.byteLength,
    filePaths: [phpPath, readmePath],
    domain: urls.normalizedDomain,
    dppUrl: urls.dppUrl,
    dppPath: urls.dppPath,
    agentCatalogUrl: urls.agentCatalogUrl,
    bfsgStatementUrl: urls.bfsgStatementUrl,
    peerBadgeUrl: urls.peerBadgeUrl,
  };
}
