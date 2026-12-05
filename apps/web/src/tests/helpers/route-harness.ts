import { vi } from "vitest";
import type { SiteAuditReport } from "@siteready/core-audit";

/**
 * Deterministic stand-ins for network-bound core-audit functions so route tests
 * never hit DNS / the public internet. Private/loopback hosts are rejected with
 * a real UrlGuardError to mirror url-guard.ts behaviour.
 */
export function buildFakeReport(url: string): SiteAuditReport {
  const u = new URL(url);
  return {
    url: u.toString(),
    origin: u.origin,
    auditedAt: "2026-12-04T00:00:00.000Z",
    htmlByteLength: 1234,
    llmsTxt: {
      title: "Example",
      content: `# Example\n\n> Example summary\n\nBase URL: ${u.origin}\n`,
    } as unknown as SiteAuditReport["llmsTxt"],
    wcag: {
      passedChecks: 6,
      totalChecks: 6,
      issues: [],
      issueCounts: { errors: 0, warnings: 0 },
      disclaimer: "Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and are not legal advice.",
    } as unknown as SiteAuditReport["wcag"],
  };
}

export async function coreAuditMockFactory() {
  const actual = await vi.importActual<typeof import("@siteready/core-audit")>("@siteready/core-audit");
  const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[?::1\]?$)/i;
  return {
    ...actual,
    validateOutboundUrl: vi.fn(async (raw: string) => {
      let u: URL;
      try {
        u = new URL(raw);
      } catch {
        throw new actual.UrlGuardError("INVALID_URL", "Invalid URL.");
      }
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        throw new actual.UrlGuardError("BLOCKED_SCHEME", "Only HTTP(S) URLs are allowed.");
      }
      if (PRIVATE_HOST.test(u.hostname)) {
        throw new actual.UrlGuardError("BLOCKED_HOST", "Private or loopback hosts are blocked.");
      }
      return u;
    }),
    runSiteAudit: vi.fn(async (url: string) => buildFakeReport(url)),
  };
}

export const ROUTE_TEST_ENV: Record<string, string> = {
  CREEM_MOCK_MODE: "true",
  CREEM_TEST_MODE: "true",
  CREEM_PRODUCT_ID: "prod_starter",
  CREEM_PRODUCT_ID_PRO: "prod_pro",
  CREEM_PRODUCT_ID_AGENCY: "prod_agency",
  CREEM_WEBHOOK_SECRET: "whsec_route_suite",
  APP_URL: "http://localhost:3000",
};

const MANAGED_KEYS = [
  ...Object.keys(ROUTE_TEST_ENV),
  "CREEM_API_KEY",
  "CREEM_PRODUCT_ID_STARTER",
  "UNLOCK_TOKEN_SECRET",
];

export function applyRouteEnv(overrides: Record<string, string | undefined> = {}) {
  const snapshot: Record<string, string | undefined> = {};
  for (const key of MANAGED_KEYS) snapshot[key] = process.env[key];
  for (const key of MANAGED_KEYS) delete process.env[key];
  Object.assign(process.env, ROUTE_TEST_ENV);
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => {
    for (const key of MANAGED_KEYS) {
      if (snapshot[key] === undefined) delete process.env[key];
      else process.env[key] = snapshot[key];
    }
  };
}

export function jsonRequest(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Extracts `name=value` pairs from Set-Cookie headers into a Cookie request header. */
export function cookieHeaderFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}
