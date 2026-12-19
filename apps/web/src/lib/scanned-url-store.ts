"use client";

import { buildPreservedQueryString, normalizeClientScanUrl } from "./deep-link";

/**
 * Cookieless, zero-WebStorage in-page + URL-query state bridge for the scanned URL.
 *
 * Syncs the Hero scanner URL immediately to PricingPlans and Creem checkout triggers
 * via an in-memory store, `history.replaceState` (`?url=...`), and a same-window
 * CustomEvent — keeping 100% EU TDDDG § 25 compliance (zero cookies / localStorage).
 */

export const SCANNED_URL_EVENT = "siteready:scanned-url";

let currentScannedUrl = "";

export function getPersistedScannedUrl(): string {
  if (currentScannedUrl) return currentScannedUrl;
  if (typeof window === "undefined") return "";
  try {
    const raw = new URLSearchParams(window.location.search).get("url")?.trim();
    if (!raw) return "";
    const check = normalizeClientScanUrl(raw);
    if (check.ok) {
      currentScannedUrl = check.normalizedUrl;
      return currentScannedUrl;
    }
  } catch {
    // Ignore malformed query state
  }
  return "";
}

export function persistScannedUrl(rawUrl: string): string | null {
  const check = normalizeClientScanUrl(rawUrl);
  if (!check.ok) return null;

  currentScannedUrl = check.normalizedUrl;

  if (typeof window !== "undefined") {
    try {
      const nextSearch = buildPreservedQueryString(window.location.search, check.normalizedUrl);
      const nextHref = `${window.location.pathname}${nextSearch}${window.location.hash || ""}`;
      window.history.replaceState(window.history.state, "", nextHref);
    } catch {
      // Ignore History API restrictions in sandboxed iframes
    }
    try {
      window.dispatchEvent(
        new CustomEvent(SCANNED_URL_EVENT, {
          detail: { url: check.normalizedUrl },
        })
      );
    } catch {
      // Never block UI flow
    }
  }

  return check.normalizedUrl;
}

export function subscribeScannedUrl(listener: (url: string) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    const next = (event as CustomEvent<{ url?: string }>).detail?.url;
    if (typeof next === "string" && next) {
      listener(next);
    }
  };
  window.addEventListener(SCANNED_URL_EVENT, handler);
  return () => window.removeEventListener(SCANNED_URL_EVENT, handler);
}

export function __resetScannedUrlStoreForTests(): void {
  currentScannedUrl = "";
}
