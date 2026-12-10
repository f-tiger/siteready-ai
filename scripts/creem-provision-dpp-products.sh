#!/usr/bin/env bash
# Idempotently provisions all 5 SiteReady AI EU Battery DPP products in Creem
# ($79 Pre-Shipment QR Lock, $499/yr Single, $420/yr Single Upgrade, $1,499/yr Pro, $1,420/yr Pro Upgrade).
# Upserts by external_id, so re-running never creates duplicate products.
#
# Usage: CREEM_API_KEY="$CREEM_LIVE_API_KEY" CREEM_TEST_MODE=false bash scripts/creem-provision-dpp-products.sh
set -euo pipefail

: "${CREEM_API_KEY:?CREEM_API_KEY is required}"
if [[ "${CREEM_TEST_MODE:-false}" == "true" ]]; then
  BASE="https://test-api.creem.io"
else
  BASE="https://api.creem.io"
fi
SITE="${SITE_URL:-https://siteready.agiscorecard.com}"

upsert_dpp() {
  local ext="$1" sku="$2" name="$3" price="$4" btype="$5" bperiod="$6" limit="$7" desc="$8"
  jq -n \
    --arg ext "$ext" \
    --arg sku "$sku" \
    --arg name "$name" \
    --argjson price "$price" \
    --arg btype "$btype" \
    --arg bperiod "$bperiod" \
    --argjson limit "$limit" \
    --arg desc "$desc" \
    --arg success "$SITE/workspace" \
    '{
      external_id: $ext,
      name: $name,
      description: $desc,
      price: $price,
      currency: "USD",
      billing_type: $btype,
      tax_mode: "inclusive",
      tax_category: "saas",
      abandoned_cart_recovery_enabled: true,
      default_success_url: $success,
      metadata: { dpp_sku: $sku },
      features: [{
        type: "licenseKey",
        external_id: ($ext + "-license"),
        description: ("EU Battery DPP license key: up to " + ($limit|tostring) + " SKU model line(s)"),
        license_key: { activation_limit: $limit, expiry: null }
      }]
    } + (if $btype == "recurring" then { billing_period: $bperiod } else {} end)' \
  | curl -sS -m 30 -X POST "$BASE/v1/products" \
      -H "x-api-key: $CREEM_API_KEY" \
      -H "content-type: application/json" \
      --data-binary @- \
  | jq -c '{id, mode, name, price, billing_type, billing_period, external_id, status, error: (.error // .message // null)}'
}

upsert_dpp 'siteready-dpp-lock-79' 'LOCK_79' \
  'SiteReady EU Battery DPP — Pre-Shipment CMYK K100 QR Lock' 7900 'onetime' '' 1 \
  'One-time Pre-Shipment QR Lock for Regulation (EU) 2023/1542: BYOC CNAME binding + canonical GS1 GTIN-14 route reservation + CMYK K100 (0 0 0 1 setcmykcolor) EPS/PDF print pack. 100% credited toward Single ($420/yr) or Pro ($1,420/yr).'

upsert_dpp 'siteready-dpp-single-499' 'SINGLE_499' \
  'SiteReady EU Battery DPP — Single Battery Line' 49900 'recurring' 'every-year' 1 \
  'Annual EU Battery Digital Product Passport compiler & EU mirror for 1 battery SKU line: Annex VI & Annex XIII 3-Tier RBAC, resilient EU VIES repairer gate, WCAG 2.2 AA manual compiler, and offline Cloudflare Worker .zip Escape Hatch.'

upsert_dpp 'siteready-dpp-single-upgrade-420' 'SINGLE_UPGRADE_420' \
  'SiteReady EU Battery DPP — Single Line Net Upgrade (After $79 Lock Credit)' 42000 'recurring' 'every-year' 1 \
  'Annual net upgrade to Single Battery Line ($499/yr minus $79 Pre-Shipment QR Lock credit) exclusively for active LOCK_79 license holders.'

upsert_dpp 'siteready-dpp-pro-1499' 'PRO_1499' \
  'SiteReady EU Battery DPP — Multi-SKU Pro + EcoBack DE Channel Perk' 149900 'recurring' 'every-year' 25 \
  'Annual Flagship EU Battery DPP compiler & EU mirror for up to 25 battery SKU lines + BYOC custom CNAME + verified feed syndication into getecoback.com German calculators & YouTube Shorts (Anzeige).'

upsert_dpp 'siteready-dpp-pro-upgrade-1420' 'PRO_UPGRADE_1420' \
  'SiteReady EU Battery DPP — Multi-SKU Pro Net Upgrade (After $79 Lock Credit)' 142000 'recurring' 'every-year' 25 \
  'Annual net upgrade to Flagship Multi-SKU Pro ($1,499/yr minus $79 Pre-Shipment QR Lock credit) exclusively for active LOCK_79 license holders.'
