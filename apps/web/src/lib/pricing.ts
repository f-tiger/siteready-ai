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
    name: "Starter Fix-Pack",
    priceUsd: 19,
    priceLabel: "$19",
    billing: "one-time",
    tagline: "One site, fixed today.",
    domains: 1,
    licensed: false,
    highlighted: false,
    ctaLabel: "Unlock 1 Site — $19",
    features: [
      "Full report for the scanned URL",
      "Complete Nov 2026 v2.1 llms.txt, ready for /llms.txt",
      "Every automated WCAG 2.2 AA DOM finding + exact HTML snippet",
      "Cursor / Claude Code / Windsurf auto-fix prompt",
      "Markdown + JSON exports, 24h re-download session",
    ],
  },
  {
    tier: "pro",
    name: "Pro License",
    priceUsd: 49,
    priceLabel: "$49",
    billing: "one-time",
    tagline: "For freelancers shipping several sites.",
    domains: 5,
    licensed: true,
    highlighted: true,
    ctaLabel: "Get Pro — $49",
    features: [
      "Everything in Starter",
      "License key for up to 5 domains",
      "Unlimited re-scans of every activated domain",
      "Re-run after each deploy to verify fixes",
      "Live README / footer SVG badge per domain",
    ],
  },
  {
    tier: "agency",
    name: "Agency License",
    priceUsd: 149,
    priceLabel: "$149",
    billing: "one-time",
    tagline: "For agencies auditing client portfolios.",
    domains: 25,
    licensed: true,
    highlighted: false,
    ctaLabel: "Get Agency — $149",
    features: [
      "Everything in Pro",
      "License key for up to 25 domains",
      "Client-ready Markdown reports per domain",
      "Pairs with the free MCP server for in-IDE audits",
      "Best per-domain price ($5.96 / domain)",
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
  // CREEM_PRODUCT_ID kept as the backward-compatible $19 Starter product.
  starter: ["CREEM_PRODUCT_ID_STARTER", "CREEM_PRODUCT_ID"],
  pro: ["CREEM_PRODUCT_ID_PRO"],
  agency: ["CREEM_PRODUCT_ID_AGENCY"],
};

export function getProductIdForTier(tier: PlanTier, env: EnvLike = process.env): string | null {
  for (const key of PRODUCT_ENV_KEYS[tier]) {
    const value = env[key]?.trim();
    if (value) return value;
  }
  return null;
}

/** Reverse lookup: which configured tier does a Creem product ID belong to? */
export function resolveTierFromProductId(
  productId: string | null | undefined,
  env: EnvLike = process.env
): PlanTier | null {
  if (!productId) return null;
  for (const tier of PLAN_TIERS) {
    if (getProductIdForTier(tier, env) === productId) return tier;
  }
  return null;
}

/** All configured product IDs (used to reject foreign products at unlock time). */
export function getConfiguredProductIds(env: EnvLike = process.env): string[] {
  return PLAN_TIERS.map((t) => getProductIdForTier(t, env)).filter(
    (id): id is string => Boolean(id)
  );
}
