import { getPlan, isPlanTier, type PlanTier } from "./pricing";

/**
 * Privacy-safe conversion event hooks for an OPTIONAL `window.gtag` (GA4 / gtag.js).
 *
 * - SiteReady does NOT load gtag.js itself: every call is a silent no-op unless a
 *   site operator explicitly adds a gtag snippet (which would also require
 *   updating the cookie section of /privacy). No cookies or storage are touched.
 * - Automated browsers (`navigator.webdriver === true`: headless Chrome,
 *   Playwright, Puppeteer, Selenium) are ignored so only real-visitor funnels count.
 * - Parameters are allow-listed primitives. Scanned URLs, domains, license keys,
 *   checkout IDs and emails are never sent.
 * - Never throws: analytics must not break checkout or unlock flows.
 */

export type ConversionEventName =
  | "scan_submit"
  | "scan_preview_ready"
  | "begin_checkout"
  | "unlock_complete";

export type ConversionParamValue = string | number | boolean;
export type ConversionParams = Record<string, ConversionParamValue | undefined>;

type GtagFn = (command: "event", eventName: string, params?: Record<string, unknown>) => void;

interface AnalyticsWindowLike {
  gtag?: unknown;
}
interface AnalyticsNavigatorLike {
  webdriver?: boolean;
}

/** Only these parameter keys are ever forwarded to gtag. */
export const ALLOWED_PARAM_KEYS: ReadonlySet<string> = new Set([
  "source",
  "tier",
  "value",
  "currency",
  "price_label",
  "item_id",
  "item_name",
  "method",
  "activated_now",
  "passed_checks",
  "total_checks",
  "error_count",
  "warning_count",
  "utm_source",
  "utm_medium",
  "utm_campaign",
]);

const MAX_STRING_LENGTH = 64;
/** Defence in depth: drop string values that look like URLs, hosts, emails or keys. */
const SENSITIVE_VALUE = /[/@:]|\.[a-z]{2,}$|^[A-Z0-9]{4,}(-[A-Z0-9]{4,}){2,}$/i;

const firedDedupeKeys = new Set<string>();

function getRuntime(): { win: AnalyticsWindowLike; nav: AnalyticsNavigatorLike | undefined } | null {
  if (typeof window === "undefined") return null;
  const nav = typeof navigator === "undefined" ? undefined : (navigator as AnalyticsNavigatorLike);
  return { win: window as unknown as AnalyticsWindowLike, nav };
}

/** True for WebDriver-controlled (headless / automated) browsers. */
export function isAutomatedBrowser(nav: AnalyticsNavigatorLike | undefined): boolean {
  return Boolean(nav && nav.webdriver === true);
}

export function sanitizeConversionParams(params: ConversionParams = {}): Record<string, ConversionParamValue> {
  const clean: Record<string, ConversionParamValue> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!ALLOWED_PARAM_KEYS.has(key) || value === undefined) continue;
    if (typeof value === "number") {
      if (Number.isFinite(value)) clean[key] = value;
    } else if (typeof value === "boolean") {
      clean[key] = value;
    } else if (typeof value === "string") {
      const trimmed = value.trim().slice(0, MAX_STRING_LENGTH);
      if (trimmed && !SENSITIVE_VALUE.test(trimmed)) clean[key] = trimmed;
    }
  }
  return clean;
}

/**
 * Report a conversion event to `window.gtag` if (and only if) it exists and the
 * visitor is not an automated browser. Returns true when the event was sent.
 * `dedupeKey` suppresses repeat sends within the same page lifetime.
 */
export function trackConversion(
  event: ConversionEventName,
  params: ConversionParams = {},
  options: { dedupeKey?: string } = {}
): boolean {
  try {
    const runtime = getRuntime();
    if (!runtime) return false;
    if (isAutomatedBrowser(runtime.nav)) return false;
    if (typeof runtime.win.gtag !== "function") return false;

    if (options.dedupeKey) {
      const key = `${event}:${options.dedupeKey}`;
      if (firedDedupeKeys.has(key)) return false;
      firedDedupeKeys.add(key);
    }

    (runtime.win.gtag as GtagFn)("event", event, sanitizeConversionParams(params));
    return true;
  } catch {
    return false;
  }
}

/** Standard GA4-style params for a plan tier: tier, value (USD), currency, price label. */
export function planConversionParams(tier: PlanTier | string | null | undefined): ConversionParams {
  if (!isPlanTier(tier)) return {};
  const plan = getPlan(tier);
  return {
    tier: plan.tier,
    value: plan.priceUsd,
    currency: "USD",
    price_label: plan.priceLabel,
    item_id: `siteready_${plan.tier}`,
    item_name: plan.name,
  };
}

/** Test-only: reset the per-page dedupe memory. */
export function __resetConversionDedupeForTests(): void {
  firedDedupeKeys.clear();
}
