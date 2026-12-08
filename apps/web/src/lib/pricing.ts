/**
 * SiteReady AI pricing catalog — single source of truth for the three
 * Creem-backed one-time plans. Product IDs are resolved strictly server-side
 * from environment variables (never NEXT_PUBLIC_*).
 *
 * Domain limits for the licensed tiers are ENFORCED BY CREEM via the license
 * key `activation_limit` configured on each Creem product (one activation per
 * audited domain). The numbers below are display values and MUST match the
 * activation limits configured in the Creem dashboard.
 */

export type PlanTier = "starter" | "pro" | "agency";

export const PLAN_TIERS: readonly PlanTier[] = ["starter", "pro", "agency"] as const;

export interface PricingPlan {
  tier: PlanTier;
  name: string;
  priceUsd: number;
  priceLabel: string;
  billing: "one-time";
  tagline: string;
  /** Number of domains covered. Starter = the single checkout URL. */
  domains: number;
  /** Licensed tiers unlock via a Creem license key (activation per domain). */
  licensed: boolean;
  highlighted: boolean;
  ctaLabel: string;
  features: string[];
}

export const PRICING_PLANS: readonly PricingPlan[] = [
  {
    tier: "starter",
    name: "Starter Snapshot",
    priceUsd: 9.9,
    priceLabel: "$9.90",
    billing: "one-time",
    tagline: "1 site, 48-hour fix & verify window.",
    domains: 1,
    licensed: false,
    highlighted: false,
    ctaLabel: "Unlock 1 Site — $9.90",
    features: [
      "Locked to 1 submitted URL (48h fix & re-scan window)",
      "Complete Nov 2026 v2.1 llms.txt, ready for /llms.txt",
      "Every automated WCAG 2.2 AA DOM finding + exact HTML snippet",
      "Cursor / Claude Code / Windsurf auto-fix prompt",
      "Markdown + JSON exports (no multi-site key or live badge)",
    ],
  },
  {
    tier: "pro",
    name: "Indie Pro License",
    priceUsd: 29,
    priceLabel: "$29",
    billing: "one-time",
    tagline: "For builders shipping multiple sites & updates.",
    domains: 5,
    licensed: true,
    highlighted: true,
    ctaLabel: "Get Pro — $29",
    features: [
      "Everything in Starter Snapshot",
      "License key for up to 5 domains ($5.80 / domain)",
      "Unlimited post-deploy re-scans — never expires",
      "Re-run after every release to verify fixes",
      "Live README / footer Verified SVG badge per domain",
    ],
  },
  {
    tier: "agency",
    name: "Agency License",
    priceUsd: 99,
    priceLabel: "$99",
    billing: "one-time",
    tagline: "For studios & multi-site portfolios.",
    domains: 25,
    licensed: true,
    highlighted: false,
    ctaLabel: "Get Agency — $99",
    features: [
      "Everything in Indie Pro",
      "License key for up to 25 domains",
      "Client-ready Markdown reports per domain",
      "Pairs with the free MCP server for in-IDE audits",
      "Best per-domain price ($3.96 / domain)",
    ],
  },
] as const;

export function getPlan(tier: PlanTier): PricingPlan {
  const plan = PRICING_PLANS.find((p) => p.tier === tier);
  if (!plan) throw new Error(`Unknown plan tier: ${tier}`);
  return plan;
}

export function isPlanTier(value: unknown): value is PlanTier {
  return typeof value === "string" && (PLAN_TIERS as readonly string[]).includes(value);
}

type EnvLike = Record<string, string | undefined>;

/** Env var names consulted (in order) for each tier's Creem product ID. */
export const PRODUCT_ENV_KEYS: Record<PlanTier, readonly string[]> = {
  starter: ["CREEM_PRODUCT_ID_STARTER", "CREEM_PRODUCT_ID"],
  pro: ["CREEM_PRODUCT_ID_PRO"],
  agency: ["CREEM_PRODUCT_ID_AGENCY"],
};

/** Legacy live product IDs retained for backward-compatible unlock/license verification. */
export const LEGACY_PRODUCT_TIERS: Readonly<Record<string, PlanTier>> = {
  prod_4jrI4Tyb0mp9bn5KJDV7ve: "starter",
  prod_1FtJuHnYj2bvv0hqKiw0Au: "pro",
  prod_1iWTbTRtzAjGdtehBymJK6: "agency",
};

export function getProductIdForTier(tier: PlanTier, env: EnvLike = process.env): string | null {
  for (const key of PRODUCT_ENV_KEYS[tier]) {
    const value = env[key]?.trim();
    if (value) return value;
  }
  return null;
}

/** Reverse lookup: which configured (or legacy) tier does a Creem product ID belong to? */
export function resolveTierFromProductId(
  productId: string | null | undefined,
  env: EnvLike = process.env
): PlanTier | null {
  if (!productId) return null;
  for (const tier of PLAN_TIERS) {
    if (getProductIdForTier(tier, env) === productId) return tier;
  }
  return LEGACY_PRODUCT_TIERS[productId] ?? null;
}

/** All configured product IDs (plus legacy live IDs when active products are configured). */
export function getConfiguredProductIds(env: EnvLike = process.env): string[] {
  const configured = PLAN_TIERS.map((t) => getProductIdForTier(t, env)).filter(
    (id): id is string => Boolean(id)
  );
  if (configured.length === 0) return [];
  return Array.from(new Set([...configured, ...Object.keys(LEGACY_PRODUCT_TIERS)]));
}

/** Product IDs valid for /api/unlock/license (active + legacy Pro/Agency IDs). */
export function getLicensedProductIds(env: EnvLike = process.env): string[] {
  const active = [getProductIdForTier("pro", env), getProductIdForTier("agency", env)].filter(
    (id): id is string => Boolean(id)
  );
  if (active.length === 0) return [];
  const legacyLicensed = Object.entries(LEGACY_PRODUCT_TIERS)
    .filter(([, tier]) => tier === "pro" || tier === "agency")
    .map(([id]) => id);
  return Array.from(new Set([...active, ...legacyLicensed]));
}
