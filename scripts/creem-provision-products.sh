#!/usr/bin/env bash
# Idempotently provisions the SiteReady AI Pro ($29) and Agency ($99) one-time
# Creem products with license-key features (5 / 25 activations, never expire).
# Upserts by external_id, so re-running never creates duplicates.
#
# Usage:  CREEM_API_KEY=... [CREEM_TEST_MODE=true] scripts/creem-provision-products.sh
# The API key is read from the environment and never printed.
set -euo pipefail

: "${CREEM_API_KEY:?CREEM_API_KEY is required}"
if [[ "${CREEM_TEST_MODE:-true}" == "true" ]]; then
  BASE="https://test-api.creem.io"
else
  BASE="https://api.creem.io"
fi
SITE="${SITE_URL:-https://siteready.agiscorecard.com}"

upsert() {
  local ext="$1" name="$2" price="$3" limit="$4" desc="$5"
  jq -n --arg ext "$ext" --arg name "$name" --argjson price "$price" \
        --argjson limit "$limit" --arg desc "$desc" --arg success "$SITE/unlock" '{
    external_id: $ext, name: $name, description: $desc,
    price: $price, currency: "USD", billing_type: "onetime",
    tax_mode: "inclusive", tax_category: "digital-goods-service",
    abandoned_cart_recovery_enabled: true,
    default_success_url: $success,
    metadata: { tier: ($ext | sub("^siteready-"; "")) },
    features: [{
      type: "licenseKey", external_id: ($ext + "-license"),
      description: ("License key: activate up to " + ($limit|tostring) + " domains"),
      license_key: { activation_limit: $limit, expiry: null }
    }]
  }' | curl -sS -m 30 -X POST "$BASE/v1/products" \
        -H "x-api-key: $CREEM_API_KEY" -H "content-type: application/json" \
        --data-binary @- \
     | jq -c '{id, mode, name, price, billing_type, external_id,
               write_result: (.write_result.result // .write_result),
               license: [.features[]? | select(.type=="licenseKey") | .license_key],
               error: (.error // .message // null)}'
}

upsert "siteready-pro" "SiteReady AI Pro License" 2900 5 \
  "One-time Pro license: full llms.txt v2.1 + automated WCAG 2.2 AA DOM reports for up to 5 domains, unlimited re-scans of activated domains. Automated checks cover ~35% of machine-testable WCAG 2.2 AA rules; not legal advice. 7-day refund."
upsert "siteready-agency" "SiteReady AI Agency License" 9900 25 \
  "One-time Agency license: full llms.txt v2.1 + automated WCAG 2.2 AA DOM reports for up to 25 client domains, unlimited re-scans of activated domains. Automated checks cover ~35% of machine-testable WCAG 2.2 AA rules; not legal advice. 7-day refund."
