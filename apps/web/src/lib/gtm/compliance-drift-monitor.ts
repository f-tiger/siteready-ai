import type { D1DatabaseLike } from "@/lib/dpp/runtime";

/**
 * Round-9 Paid SMB Storefront Compliance Drift Monitor & Vanta-Style Retention Alert Engine
 *
 * Architectural & Runtime Invariants (`GEMINI.md`):
 * 1. 100% Pure TypeScript for Cloudflare Workers Edge Runtime (`.open-next/worker.js`):
 *    - Zero Node built-in modules
 *    - Zero server-only DOM/HTML crawler barrel dependencies
 *    - Zero native C++ or headless browser binaries
 * 2. Negative ICP Enterprise Exclusion (`GEMINI.md` §4):
 *    - Unconditionally excludes Tier-1 / listed / unicorn hardware & energy enterprises
 *      (`ecoflow.com`, `anker.com`, `ankersolix.com`, `sigenergy.com` / `思格`, `jackery.com`,
 *       `bluettipower.com`, `bluettipower.eu`, `zendure.com`, `byd.com`, `huawei.com`,
 *       `sungrowpower.com`, `sunsharetek.com`, `growatt.com`, `goodwe.com`, `deyeinverter.com`,
 *       `catl.com`, `sonnen.de`, `senec.com`, `tesla.com`, `bosch-ebike.com`, `shimano.com`,
 *       `giant-bicycles.com`, `specialized.com`).
 * 3. Paid Annual Retention Eligibility:
 *    - Retention alerts fire ONLY for active paid `$499 / $1,499` (`PAID_ANNUAL` / `SINGLE_499` / `PRO_1499`)
 *      SMB customers when a genuine compliance regression occurs against `storefront_litigation_audits`.
 *    - Zero spam on `NO_DRIFT` or `IMPROVED_BASELINE`; unpaid leads and `$79` pre-shipment locks never
 *      receive retention drift alerts.
 */

export const CANONICAL_SITEREADY_WORKSPACE_ORIGIN = "https://siteready.agiscorecard.com";

export const PAID_ANNUAL_RETENTION_TIERS = [
  "PAID_ANNUAL",
  "SINGLE_499",
  "PRO_1499",
] as const;

export type PaidAnnualRetentionTier = (typeof PAID_ANNUAL_RETENTION_TIERS)[number];

export const COMPLIANCE_DRIFT_REGRESSION_CODES = [
  "NEW_BFSG_SEC14_CLAUSE_REGRESSION",
  "NEW_UNTAGGED_PDF_UPLOADED",
  "NEW_COOKIE_MODAL_FOCUS_TRAP",
  "NEW_320PX_REFLOW_OVERFLOW",
  "NEW_VDE_4105_AD_CLAIM_RISK",
] as const;

export type ComplianceDriftRegressionCode =
  (typeof COMPLIANCE_DRIFT_REGRESSION_CODES)[number];

export type ComplianceDriftStatus =
  | "NO_DRIFT"
  | "IMPROVED_BASELINE"
  | "REGRESSION_DETECTED"
  | "BASELINE_INITIALIZED"
  | "BLOCKED_NEGATIVE_ICP";

export type ComplianceDriftSeverity = "NONE" | "HIGH" | "CRITICAL";

export interface StorefrontLitigationAuditRow {
  domain: string;
  bfsg_sec14_annex3_missing_fields_json: string;
  untagged_pdf_urls_json: string;
  reflow_320px_overflow: number;
  cookie_modal_focus_trap: number;
  vde_4105_plug_play_risk_claims_json: string;
  evidence_sha256: string;
  audited_at: string;
}

export interface StorefrontLitigationSnapshotInput {
  domain?: string;
  bfsg_sec14_annex3_missing_fields_json?: string;
  bfsg_sec14_annex3_missing_fields?: readonly string[];
  untagged_pdf_urls_json?: string;
  untagged_pdf_urls?: readonly string[];
  reflow_320px_overflow?: number | boolean;
  cookie_modal_focus_trap?: number | boolean;
  vde_4105_plug_play_risk_claims_json?: string;
  vde_4105_plug_play_risk_claims?: ReadonlyArray<string | Record<string, unknown>>;
  evidence_sha256?: string;
  audited_at?: string;
}

export interface NormalizedStorefrontLitigationSnapshot {
  domain: string;
  bfsgMissingFields: string[];
  untaggedPdfUrls: string[];
  reflow320pxOverflow: 0 | 1;
  cookieModalFocusTrap: 0 | 1;
  vde4105RiskClaims: string[];
  evidenceSha256: string;
  explicitEvidenceSha256: string | null;
  auditedAt: string;
  toDbRow: () => StorefrontLitigationAuditRow;
}

export interface ComplianceDriftRegressionDetail {
  code: ComplianceDriftRegressionCode;
  severity: "HIGH" | "CRITICAL";
  addedEvidence: string[];
  titleEn: string;
  titleDe: string;
  remediationEn: string;
  remediationDe: string;
}

export interface ComplianceDriftImprovementDetail {
  field:
    | "bfsg_sec14_annex3_missing_fields"
    | "untagged_pdf_urls"
    | "cookie_modal_focus_trap"
    | "reflow_320px_overflow"
    | "vde_4105_plug_play_risk_claims";
  resolvedEvidence: string[];
}

export interface ComplianceDriftRetentionAlert {
  domain: string;
  brandName: string;
  recipientEmail: string | null;
  customerTier: PaidAnnualRetentionTier;
  severity: "HIGH" | "CRITICAL";
  regressionCodes: ComplianceDriftRegressionCode[];
  workspaceUrl: string;
  subject: string;
  checklist: ReadonlyArray<{
    code: ComplianceDriftRegressionCode;
    titleEn: string;
    titleDe: string;
    remediationEn: string;
    remediationDe: string;
    evidence: string[];
  }>;
  summaryTextEn: string;
  summaryTextDe: string;
  bilingualBodyText: string;
  baselineAuditedAt: string;
  currentAuditedAt: string;
  baselineSha256: string;
  currentSha256: string;
}

export interface EvaluateStorefrontComplianceDriftParams {
  domain?: string;
  baseline: StorefrontLitigationAuditRow | StorefrontLitigationSnapshotInput;
  current: StorefrontLitigationAuditRow | StorefrontLitigationSnapshotInput;
  customerTier?: string | null;
  brandName?: string | null;
  recipientEmail?: string | null;
  workspaceOrigin?: string;
}

export interface StorefrontComplianceDriftEvaluation {
  domain: string;
  status: ComplianceDriftStatus;
  severity: ComplianceDriftSeverity;
  hasRegression: boolean;
  isPaidRetentionCustomer: boolean;
  isNegativeIcpBlocked: boolean;
  negativeIcpMatchedRule: string | null;
  regressionCodes: ComplianceDriftRegressionCode[];
  regressions: ComplianceDriftRegressionDetail[];
  improvements: ComplianceDriftImprovementDetail[];
  shouldUpdateBaseline: boolean;
  shouldSendRetentionAlert: boolean;
  retentionAlert: ComplianceDriftRetentionAlert | null;
  baselineSnapshot: NormalizedStorefrontLitigationSnapshot | null;
  currentSnapshot: NormalizedStorefrontLitigationSnapshot | null;
}

export interface WeeklyStorefrontRescanCandidate {
  domain: string;
  snapshot: StorefrontLitigationAuditRow | StorefrontLitigationSnapshotInput;
  brandName?: string | null;
  contactEmail?: string | null;
  customerTier?: string | null;
}

export interface RunPaidCustomerWeeklyDriftSweepParams {
  db: D1DatabaseLike;
  rescans?: ReadonlyArray<
    WeeklyStorefrontRescanCandidate | (StorefrontLitigationSnapshotInput & { domain: string })
  >;
  rescanFn?: (
    domain: string
  ) => Promise<StorefrontLitigationAuditRow | StorefrontLitigationSnapshotInput | null>;
  workspaceOrigin?: string;
  nowIso?: string;
  dryRun?: boolean;
  seedMissingBaselineForPaid?: boolean;
  dispatchAlertFn?: (alert: ComplianceDriftRetentionAlert) => Promise<boolean | void>;
}

export interface PaidCustomerWeeklyDriftSweepResult {
  evaluatedCount: number;
  alertsTriggeredCount: number;
  noDriftCount: number;
  improvedBaselineCount: number;
  baselineInitializedCount: number;
  skippedUnpaidDomains: string[];
  blockedNegativeIcpDomains: string[];
  alerts: ComplianceDriftRetentionAlert[];
  evaluations: StorefrontComplianceDriftEvaluation[];
}

const NEGATIVE_ICP_ROOT_DOMAINS = [
  "ecoflow.com",
  "ecoflow.de",
  "ecoflow.eu",
  "anker.com",
  "anker.de",
  "anker.eu",
  "ankersolix.com",
  "ankersolix.de",
  "ankersolix.eu",
  "sigenergy.com",
  "sigenergy.de",
  "sigenergy.eu",
  "jackery.com",
  "jackery.de",
  "jackery.eu",
  "bluettipower.com",
  "bluettipower.eu",
  "bluettipower.de",
  "bluetti.com",
  "bluetti.de",
  "bluetti.eu",
  "zendure.com",
  "zendure.de",
  "zendure.eu",
  "byd.com",
  "byd.de",
  "byd.eu",
  "huawei.com",
  "huawei.de",
  "huawei.eu",
  "sungrowpower.com",
  "sungrowpower.de",
  "sungrow.com",
  "sunsharetek.com",
  "sunsharetek.de",
  "sunsharetek.eu",
  "growatt.com",
  "growatt.de",
  "goodwe.com",
  "goodwe.de",
  "deyeinverter.com",
  "deye.com",
  "deye.de",
  "catl.com",
  "catl.de",
  "sonnen.de",
  "sonnenbatterie.de",
  "senec.com",
  "senec.de",
  "tesla.com",
  "tesla.de",
  "bosch-ebike.com",
  "bosch-ebike.de",
  "shimano.com",
  "shimano.de",
  "giant-bicycles.com",
  "giant-bicycles.de",
  "specialized.com",
  "specialized.de",
] as const;

const NEGATIVE_ICP_BRAND_TOKENS = [
  "ecoflow",
  "anker",
  "ankersolix",
  "sigenergy",
  "思格",
  "jackery",
  "bluetti",
  "bluettipower",
  "zendure",
  "byd",
  "huawei",
  "sungrow",
  "sungrowpower",
  "sunsharetek",
  "growatt",
  "goodwe",
  "deye",
  "deyeinverter",
  "catl",
  "sonnen",
  "sonnenbatterie",
  "senec",
  "tesla",
  "bosch-ebike",
  "shimano",
  "giant-bicycles",
  "specialized",
] as const;

const NEGATIVE_ICP_LABEL_SET = new Set<string>(NEGATIVE_ICP_BRAND_TOKENS);

const NEGATIVE_ICP_BRAND_WORD_RE =
  /\b(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)\b/i;

const PUBLIC_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Pure-JS synchronous RFC 6234 SHA-256 hex digest (Edge Worker V8 safe).
 */
export function computeEvidenceSha256Sync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const totalLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(totalLen - 8, highBits, false);
  view.setUint32(totalLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

export function normalizeStorefrontDomain(rawDomain: string): string {
  return String(rawDomain ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
}

/**
 * Synchronous (<1ms) Negative ICP Enterprise Exclusion check enforcing `GEMINI.md` §4.
 */
export function checkNegativeIcpStorefrontScope(
  rawDomain: string,
  brandName?: string | null
): { excluded: boolean; matchedRule: string | null } {
  const host = normalizeStorefrontDomain(rawDomain);
  const combinedText = `${rawDomain ?? ""} ${brandName ?? ""}`;

  if (combinedText.includes("思格")) {
    return { excluded: true, matchedRule: "brand_token:思格" };
  }
  if (PUBLIC_TICKER_RE.test(combinedText)) {
    return { excluded: true, matchedRule: "public_company_ticker" };
  }

  for (const denied of NEGATIVE_ICP_ROOT_DOMAINS) {
    if (host === denied || host.endsWith(`.${denied}`)) {
      return { excluded: true, matchedRule: `denylist_domain:${denied}` };
    }
  }

  const hostLabels = host.split(".").filter(Boolean);
  for (const label of hostLabels) {
    if (NEGATIVE_ICP_LABEL_SET.has(label)) {
      return { excluded: true, matchedRule: `denylist_host_label:${label}` };
    }
  }

  if (brandName && NEGATIVE_ICP_BRAND_WORD_RE.test(brandName)) {
    return { excluded: true, matchedRule: `denylist_brand:${brandName.trim()}` };
  }

  return { excluded: false, matchedRule: null };
}

export function isNegativeIcpStorefrontDomain(
  rawDomain: string,
  brandName?: string | null
): boolean {
  return checkNegativeIcpStorefrontScope(rawDomain, brandName).excluded;
}

export function isPaidAnnualRetentionCustomer(
  tierOrStatus: string | null | undefined
): tierOrStatus is PaidAnnualRetentionTier {
  if (typeof tierOrStatus !== "string") return false;
  const normalized = tierOrStatus.trim().toUpperCase();
  return (PAID_ANNUAL_RETENTION_TIERS as readonly string[]).includes(normalized);
}

function parseJsonStringArray(
  rawJson: string | undefined,
  directArray: ReadonlyArray<string | Record<string, unknown>> | undefined
): string[] {
  let rawItems: unknown[] = [];
  if (Array.isArray(directArray)) {
    rawItems = [...directArray];
  } else if (typeof rawJson === "string" && rawJson.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        rawItems = parsed;
      }
    } catch {
      rawItems = [];
    }
  }

  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of rawItems) {
    let text = "";
    if (typeof item === "string") {
      text = item.trim();
    } else if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const candidate =
        record.claim ?? record.url ?? record.clause ?? record.id ?? record.text ?? record.snippet;
      text = typeof candidate === "string" ? candidate.trim() : JSON.stringify(record);
    }
    if (text && !seen.has(text)) {
      seen.add(text);
      normalized.push(text);
    }
  }

  return normalized.sort((a, b) => a.localeCompare(b));
}

function toBinaryFlag(value: number | boolean | undefined | null): 0 | 1 {
  if (value === true || value === 1) return 1;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return 1;
  return 0;
}

export function normalizeStorefrontLitigationSnapshot(
  raw: StorefrontLitigationAuditRow | StorefrontLitigationSnapshotInput,
  fallbackDomain = ""
): NormalizedStorefrontLitigationSnapshot {
  const input = raw as StorefrontLitigationSnapshotInput;
  const domain = normalizeStorefrontDomain(input.domain ?? fallbackDomain);
  const bfsgMissingFields = parseJsonStringArray(
    input.bfsg_sec14_annex3_missing_fields_json,
    input.bfsg_sec14_annex3_missing_fields
  );
  const untaggedPdfUrls = parseJsonStringArray(
    input.untagged_pdf_urls_json,
    input.untagged_pdf_urls
  );
  const reflow320pxOverflow = toBinaryFlag(input.reflow_320px_overflow);
  const cookieModalFocusTrap = toBinaryFlag(input.cookie_modal_focus_trap);
  const vde4105RiskClaims = parseJsonStringArray(
    input.vde_4105_plug_play_risk_claims_json,
    input.vde_4105_plug_play_risk_claims
  );

  const canonicalPayload = JSON.stringify({
    domain,
    bfsg_sec14_annex3_missing_fields: bfsgMissingFields,
    untagged_pdf_urls: untaggedPdfUrls,
    reflow_320px_overflow: reflow320pxOverflow,
    cookie_modal_focus_trap: cookieModalFocusTrap,
    vde_4105_plug_play_risk_claims: vde4105RiskClaims,
  });

  const explicitSha =
    typeof input.evidence_sha256 === "string" && input.evidence_sha256.trim().length > 0
      ? input.evidence_sha256.trim().toLowerCase()
      : null;
  const evidenceSha256 = explicitSha ?? computeEvidenceSha256Sync(canonicalPayload);
  const auditedAt =
    typeof input.audited_at === "string" && input.audited_at.trim().length > 0
      ? input.audited_at.trim()
      : new Date().toISOString();

  return {
    domain,
    bfsgMissingFields,
    untaggedPdfUrls,
    reflow320pxOverflow,
    cookieModalFocusTrap,
    vde4105RiskClaims,
    evidenceSha256,
    explicitEvidenceSha256: explicitSha,
    auditedAt,
    toDbRow(): StorefrontLitigationAuditRow {
      return {
        domain,
        bfsg_sec14_annex3_missing_fields_json: JSON.stringify(bfsgMissingFields),
        untagged_pdf_urls_json: JSON.stringify(untaggedPdfUrls),
        reflow_320px_overflow: reflow320pxOverflow,
        cookie_modal_focus_trap: cookieModalFocusTrap,
        vde_4105_plug_play_risk_claims_json: JSON.stringify(vde4105RiskClaims),
        evidence_sha256: evidenceSha256,
        audited_at: auditedAt,
      };
    },
  };
}

function diffAdded(baselineItems: readonly string[], currentItems: readonly string[]): string[] {
  const baselineSet = new Set(baselineItems);
  return currentItems.filter((item) => !baselineSet.has(item));
}

function buildRegressionDetail(
  code: ComplianceDriftRegressionCode,
  addedEvidence: string[]
): ComplianceDriftRegressionDetail {
  switch (code) {
    case "NEW_BFSG_SEC14_CLAUSE_REGRESSION":
      return {
        code,
        severity: "CRITICAL",
        addedEvidence,
        titleEn: `Missing §14 BFSG / Annex 3 Statutory Clauses (${addedEvidence.length})`,
        titleDe: `Fehlende Pflichtangaben nach § 14 BFSG / Anlage 3 (${addedEvidence.length})`,
        remediationEn: `Restore missing mandatory accessibility statement clauses (${addedEvidence.join(", ")}) via the SiteReady §14 BFSG Statement Compiler.`,
        remediationDe: `Ergänzen Sie die fehlenden Pflichtangaben (${addedEvidence.join(", ")}) in Ihrer Barrierefreiheitserklärung über den SiteReady § 14 BFSG-Generator.`,
      };
    case "NEW_UNTAGGED_PDF_UPLOADED":
      return {
        code,
        severity: "CRITICAL",
        addedEvidence,
        titleEn: `Newly Linked Non-PDF/UA Product Manual(s) (${addedEvidence.length})`,
        titleDe: `Neu verlinkte nicht-barrierefreie PDF-Datenblätter ohne PDF/UA-Tags (${addedEvidence.length})`,
        remediationEn: `Export tagged PDF/UA-1 (ISO 14289-1) manuals or publish semantic WCAG 2.2 AA HTML manuals for: ${addedEvidence.join(", ")}.`,
        remediationDe: `Ersetzen Sie ungetaggte PDFs durch getaggte PDF/UA-Dokumente (ISO 14289-1) oder barrierefreie HTML-Handbücher für: ${addedEvidence.join(", ")}.`,
      };
    case "NEW_COOKIE_MODAL_FOCUS_TRAP":
      return {
        code,
        severity: "CRITICAL",
        addedEvidence,
        titleEn: "Cookie Consent Modal Keyboard Focus Trap Regression (0 -> 1)",
        titleDe: "Neue Tastatur-Fokusfalle im Cookie-Consent-Banner (0 -> 1)",
        remediationEn:
          "Ensure the new cookie consent banner allows keyboard Tab cycling, visible focus outlines, and Escape dismissal without blocking main storefront navigation (WCAG 2.1.2 / 2.4.3).",
        remediationDe:
          "Stellen Sie sicher, dass das aktualisierte Cookie-Banner per Tab-Taste bedienbar bleibt, sichtbare Fokusrahmen besitzt und keine Tastaturfalle nach WCAG 2.1.2 erzeugt.",
      };
    case "NEW_320PX_REFLOW_OVERFLOW":
      return {
        code,
        severity: "HIGH",
        addedEvidence,
        titleEn: "WCAG 1.4.10 320px Mobile Viewport Horizontal Overflow Regression (0 -> 1)",
        titleDe: "Horizontaler Viewport-Überlauf bei 320 px Breite nach Theme-Update (0 -> 1)",
        remediationEn:
          "Remove fixed desktop pixel widths (`min-width > 320px`) introduced in recent theme/app blocks so product pages reflow cleanly at 320px CSS width.",
        remediationDe:
          "Entfernen Sie starre Pixelbreiten (`min-width > 320px`) aus neuen Theme- oder App-Blöcken, damit Produktseiten bei 320 px ohne horizontales Scrollen umbrechen.",
      };
    case "NEW_VDE_4105_AD_CLAIM_RISK":
      return {
        code,
        severity: "CRITICAL",
        addedEvidence,
        titleEn: `Unqualified >800W / >960Wp "Plug & Play" Ad Claim Risk (${addedEvidence.length})`,
        titleDe: `Unqualifizierte >800 W / >960 Wp „Plug & Play“-Werbeaussage ohne VDE-Hinweis (${addedEvidence.length})`,
        remediationEn: `Add explicit VDE-AR-N 4105 / E DIN VDE V 0126-95 electrician & MaStR registration disclosures adjacent to: ${addedEvidence.join(" | ")}.`,
        remediationDe: `Ergänzen Sie direkt an der Werbeaussage den Pflichthinweis auf VDE-AR-N 4105 / E DIN VDE V 0126-95 (Elektrofachkraft-Anmeldung oberhalb 800 VA / 960 Wp): ${addedEvidence.join(" | ")}.`,
      };
  }
}

export function buildVantaStyleRetentionAlert(params: {
  domain: string;
  brandName?: string | null;
  recipientEmail?: string | null;
  customerTier: PaidAnnualRetentionTier;
  severity: "HIGH" | "CRITICAL";
  regressions: readonly ComplianceDriftRegressionDetail[];
  baselineSnapshot: NormalizedStorefrontLitigationSnapshot;
  currentSnapshot: NormalizedStorefrontLitigationSnapshot;
  workspaceOrigin?: string;
}): ComplianceDriftRetentionAlert {
  const origin = (params.workspaceOrigin ?? CANONICAL_SITEREADY_WORKSPACE_ORIGIN).replace(
    /\/+$/,
    ""
  );
  const workspaceUrl = `${origin}/workspace?domain=${encodeURIComponent(
    params.domain
  )}&tab=compliance-drift`;
  const brandLabel = params.brandName?.trim() || params.domain;
  const regressionCodes = params.regressions.map((r) => r.code);

  const checklist = params.regressions.map((reg) => ({
    code: reg.code,
    titleEn: reg.titleEn,
    titleDe: reg.titleDe,
    remediationEn: reg.remediationEn,
    remediationDe: reg.remediationDe,
    evidence: [...reg.addedEvidence],
  }));

  const enItems = checklist
    .map((item, idx) => `${idx + 1}. [${item.code}] ${item.titleEn}\n   Fix: ${item.remediationEn}`)
    .join("\n");
  const deItems = checklist
    .map(
      (item, idx) =>
        `${idx + 1}. [${item.code}] ${item.titleDe}\n   Maßnahme: ${item.remediationDe}`
    )
    .join("\n");

  const summaryTextEn = [
    `[SiteReady Compliance Drift Watchdog] ${checklist.length} regression(s) detected on ${params.domain} (${brandLabel})`,
    `Baseline (${params.baselineSnapshot.auditedAt}, sha256:${params.baselineSnapshot.evidenceSha256.slice(0, 12)}) -> Rescan (${params.currentSnapshot.auditedAt}, sha256:${params.currentSnapshot.evidenceSha256.slice(0, 12)})`,
    enItems,
    `Remediation Workspace: ${workspaceUrl}`,
    "Note: Automated DOM checks cover ~35% of machine-testable WCAG 2.2 AA rules and are not legal advice.",
  ].join("\n");

  const summaryTextDe = [
    `[SiteReady Compliance-Drift-Wächter] ${checklist.length} neue Abweichung(en) auf ${params.domain} (${brandLabel}) erkannt`,
    `Referenzstand (${params.baselineSnapshot.auditedAt}) -> Wochenprüfung (${params.currentSnapshot.auditedAt})`,
    deItems,
    `Direkt im SiteReady Workspace beheben: ${workspaceUrl}`,
    "Technischer Hinweis: Automatisierte DOM-Prüfungen decken ca. ~35 % der maschinell prüfbaren WCAG-2.2-AA-Regeln ab (keine Rechtsberatung).",
  ].join("\n");

  return {
    domain: params.domain,
    brandName: brandLabel,
    recipientEmail: params.recipientEmail?.trim() || null,
    customerTier: params.customerTier,
    severity: params.severity,
    regressionCodes,
    workspaceUrl,
    subject: `[SiteReady Drift Alert · ${params.severity}] ${checklist.length} Storefront Compliance Regression(s) on ${params.domain}`,
    checklist,
    summaryTextEn,
    summaryTextDe,
    bilingualBodyText: `${summaryTextEn}\n\n---\n\n${summaryTextDe}`,
    baselineAuditedAt: params.baselineSnapshot.auditedAt,
    currentAuditedAt: params.currentSnapshot.auditedAt,
    baselineSha256: params.baselineSnapshot.evidenceSha256,
    currentSha256: params.currentSnapshot.evidenceSha256,
  };
}

/**
 * Deterministic storefront compliance drift & severity evaluator comparing a weekly re-scan
 * snapshot against a baseline `storefront_litigation_audits` row.
 */
export function evaluateStorefrontComplianceDrift(
  params: EvaluateStorefrontComplianceDriftParams
): StorefrontComplianceDriftEvaluation {
  const candidateDomain = normalizeStorefrontDomain(
    params.domain ?? params.current.domain ?? params.baseline.domain ?? ""
  );

  const icpCheck = checkNegativeIcpStorefrontScope(candidateDomain, params.brandName);
  if (icpCheck.excluded) {
    return {
      domain: candidateDomain,
      status: "BLOCKED_NEGATIVE_ICP",
      severity: "NONE",
      hasRegression: false,
      isPaidRetentionCustomer: false,
      isNegativeIcpBlocked: true,
      negativeIcpMatchedRule: icpCheck.matchedRule,
      regressionCodes: [],
      regressions: [],
      improvements: [],
      shouldUpdateBaseline: false,
      shouldSendRetentionAlert: false,
      retentionAlert: null,
      baselineSnapshot: null,
      currentSnapshot: null,
    };
  }

  const baselineSnap = normalizeStorefrontLitigationSnapshot(params.baseline, candidateDomain);
  const currentSnap = normalizeStorefrontLitigationSnapshot(params.current, candidateDomain);
  const isPaid = isPaidAnnualRetentionCustomer(params.customerTier);

  // Fast-path: identical explicit SHA-256 digest guarantees zero storefront drift
  if (
    baselineSnap.explicitEvidenceSha256 !== null &&
    currentSnap.explicitEvidenceSha256 !== null &&
    baselineSnap.explicitEvidenceSha256 === currentSnap.explicitEvidenceSha256
  ) {
    return {
      domain: candidateDomain,
      status: "NO_DRIFT",
      severity: "NONE",
      hasRegression: false,
      isPaidRetentionCustomer: isPaid,
      isNegativeIcpBlocked: false,
      negativeIcpMatchedRule: null,
      regressionCodes: [],
      regressions: [],
      improvements: [],
      shouldUpdateBaseline: false,
      shouldSendRetentionAlert: false,
      retentionAlert: null,
      baselineSnapshot: baselineSnap,
      currentSnapshot: currentSnap,
    };
  }

  const regressions: ComplianceDriftRegressionDetail[] = [];
  const improvements: ComplianceDriftImprovementDetail[] = [];

  // 1. §14 BFSG / Anlage 3 mandatory accessibility statement clauses
  const addedBfsgClauses = diffAdded(
    baselineSnap.bfsgMissingFields,
    currentSnap.bfsgMissingFields
  );
  const resolvedBfsgClauses = diffAdded(
    currentSnap.bfsgMissingFields,
    baselineSnap.bfsgMissingFields
  );
  if (addedBfsgClauses.length > 0) {
    regressions.push(
      buildRegressionDetail("NEW_BFSG_SEC14_CLAUSE_REGRESSION", addedBfsgClauses)
    );
  }
  if (resolvedBfsgClauses.length > 0) {
    improvements.push({
      field: "bfsg_sec14_annex3_missing_fields",
      resolvedEvidence: resolvedBfsgClauses,
    });
  }

  // 2. Newly uploaded untagged (non-PDF/UA) product PDFs
  const addedUntaggedPdfs = diffAdded(
    baselineSnap.untaggedPdfUrls,
    currentSnap.untaggedPdfUrls
  );
  const resolvedUntaggedPdfs = diffAdded(
    currentSnap.untaggedPdfUrls,
    baselineSnap.untaggedPdfUrls
  );
  if (addedUntaggedPdfs.length > 0) {
    regressions.push(buildRegressionDetail("NEW_UNTAGGED_PDF_UPLOADED", addedUntaggedPdfs));
  }
  if (resolvedUntaggedPdfs.length > 0) {
    improvements.push({
      field: "untagged_pdf_urls",
      resolvedEvidence: resolvedUntaggedPdfs,
    });
  }

  // 3. Cookie consent modal keyboard focus trap (0 -> 1 regression)
  if (baselineSnap.cookieModalFocusTrap === 0 && currentSnap.cookieModalFocusTrap === 1) {
    regressions.push(
      buildRegressionDetail("NEW_COOKIE_MODAL_FOCUS_TRAP", ["cookie_modal_focus_trap:0->1"])
    );
  } else if (baselineSnap.cookieModalFocusTrap === 1 && currentSnap.cookieModalFocusTrap === 0) {
    improvements.push({
      field: "cookie_modal_focus_trap",
      resolvedEvidence: ["cookie_modal_focus_trap:1->0"],
    });
  }

  // 4. WCAG 1.4.10 320px mobile viewport reflow overflow (0 -> 1 regression)
  if (baselineSnap.reflow320pxOverflow === 0 && currentSnap.reflow320pxOverflow === 1) {
    regressions.push(
      buildRegressionDetail("NEW_320PX_REFLOW_OVERFLOW", ["reflow_320px_overflow:0->1"])
    );
  } else if (baselineSnap.reflow320pxOverflow === 1 && currentSnap.reflow320pxOverflow === 0) {
    improvements.push({
      field: "reflow_320px_overflow",
      resolvedEvidence: ["reflow_320px_overflow:1->0"],
    });
  }

  // 5. VDE-AR-N 4105 >800W / >960Wp "Plug & Play" ad claims without VDE disclosures
  const addedVdeClaims = diffAdded(
    baselineSnap.vde4105RiskClaims,
    currentSnap.vde4105RiskClaims
  );
  const resolvedVdeClaims = diffAdded(
    currentSnap.vde4105RiskClaims,
    baselineSnap.vde4105RiskClaims
  );
  if (addedVdeClaims.length > 0) {
    regressions.push(buildRegressionDetail("NEW_VDE_4105_AD_CLAIM_RISK", addedVdeClaims));
  }
  if (resolvedVdeClaims.length > 0) {
    improvements.push({
      field: "vde_4105_plug_play_risk_claims",
      resolvedEvidence: resolvedVdeClaims,
    });
  }

  if (regressions.length > 0) {
    const severity: "HIGH" | "CRITICAL" =
      regressions.length >= 2 || regressions.some((r) => r.severity === "CRITICAL")
        ? "CRITICAL"
        : "HIGH";
    const paidTier = isPaid
      ? (params.customerTier!.trim().toUpperCase() as PaidAnnualRetentionTier)
      : null;

    const retentionAlert = paidTier
      ? buildVantaStyleRetentionAlert({
          domain: candidateDomain,
          brandName: params.brandName,
          recipientEmail: params.recipientEmail,
          customerTier: paidTier,
          severity,
          regressions,
          baselineSnapshot: baselineSnap,
          currentSnapshot: currentSnap,
          workspaceOrigin: params.workspaceOrigin,
        })
      : null;

    return {
      domain: candidateDomain,
      status: "REGRESSION_DETECTED",
      severity,
      hasRegression: true,
      isPaidRetentionCustomer: isPaid,
      isNegativeIcpBlocked: false,
      negativeIcpMatchedRule: null,
      regressionCodes: regressions.map((r) => r.code),
      regressions,
      improvements,
      shouldUpdateBaseline: false,
      shouldSendRetentionAlert: Boolean(retentionAlert),
      retentionAlert,
      baselineSnapshot: baselineSnap,
      currentSnapshot: currentSnap,
    };
  }

  if (improvements.length > 0) {
    return {
      domain: candidateDomain,
      status: "IMPROVED_BASELINE",
      severity: "NONE",
      hasRegression: false,
      isPaidRetentionCustomer: isPaid,
      isNegativeIcpBlocked: false,
      negativeIcpMatchedRule: null,
      regressionCodes: [],
      regressions: [],
      improvements,
      shouldUpdateBaseline: true,
      shouldSendRetentionAlert: false,
      retentionAlert: null,
      baselineSnapshot: baselineSnap,
      currentSnapshot: currentSnap,
    };
  }

  return {
    domain: candidateDomain,
    status: "NO_DRIFT",
    severity: "NONE",
    hasRegression: false,
    isPaidRetentionCustomer: isPaid,
    isNegativeIcpBlocked: false,
    negativeIcpMatchedRule: null,
    regressionCodes: [],
    regressions: [],
    improvements: [],
    shouldUpdateBaseline: false,
    shouldSendRetentionAlert: false,
    retentionAlert: null,
    baselineSnapshot: baselineSnap,
    currentSnapshot: currentSnap,
  };
}

interface GtmLeadLookupRow {
  domain: string;
  brand_name: string;
  contact_email: string | null;
  outreach_status: string;
}

interface DppTenantLookupRow {
  tier: string;
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
}

async function hasSqliteTable(db: D1DatabaseLike, tableName: string): Promise<boolean> {
  try {
    const row = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
      .bind(tableName)
      .first<{ name: string }>();
    return Boolean(row?.name);
  } catch {
    return false;
  }
}

async function resolveCustomerRecordFromDb(
  db: D1DatabaseLike,
  domain: string,
  hasGtmLeadsTable: boolean,
  hasDppTenantsTable: boolean
): Promise<{
  foundInDb: boolean;
  paidTier: PaidAnnualRetentionTier | null;
  rawStatusOrTier: string | null;
  brandName: string | null;
  contactEmail: string | null;
}> {
  if (hasGtmLeadsTable) {
    const leadRow = await db
      .prepare(
        `SELECT domain, brand_name, contact_email, outreach_status
         FROM gtm_leads
         WHERE LOWER(domain) = ? OR LOWER(domain) = ?
         LIMIT 1`
      )
      .bind(domain, `www.${domain}`)
      .first<GtmLeadLookupRow>();

    if (leadRow) {
      if (isPaidAnnualRetentionCustomer(leadRow.outreach_status)) {
        return {
          foundInDb: true,
          paidTier: leadRow.outreach_status.trim().toUpperCase() as PaidAnnualRetentionTier,
          rawStatusOrTier: leadRow.outreach_status,
          brandName: leadRow.brand_name,
          contactEmail: leadRow.contact_email,
        };
      }
      // If not PAID_ANNUAL in gtm_leads, still check dpp_tenants in case tenant upgraded via direct SKU
      if (!hasDppTenantsTable) {
        return {
          foundInDb: true,
          paidTier: null,
          rawStatusOrTier: leadRow.outreach_status,
          brandName: leadRow.brand_name,
          contactEmail: leadRow.contact_email,
        };
      }
    }
  }

  if (hasDppTenantsTable) {
    const tenants = await db
      .prepare(
        `SELECT tier, custom_hostname, eu_operator_name, eu_operator_impressum_url
         FROM dpp_tenants
         WHERE tier IN ('SINGLE_499', 'PRO_1499')`
      )
      .all<DppTenantLookupRow>();

    for (const tenant of tenants.results ?? []) {
      const customHost = tenant.custom_hostname
        ? normalizeStorefrontDomain(tenant.custom_hostname)
        : "";
      const impressumHost = normalizeStorefrontDomain(tenant.eu_operator_impressum_url);
      if (
        customHost === domain ||
        customHost.endsWith(`.${domain}`) ||
        impressumHost === domain
      ) {
        return {
          foundInDb: true,
          paidTier: tenant.tier as PaidAnnualRetentionTier,
          rawStatusOrTier: tenant.tier,
          brandName: tenant.eu_operator_name,
          contactEmail: null,
        };
      }
    }
  }

  return {
    foundInDb: false,
    paidTier: null,
    rawStatusOrTier: null,
    brandName: null,
    contactEmail: null,
  };
}

function isCandidateWrapper(
  item: WeeklyStorefrontRescanCandidate | (StorefrontLitigationSnapshotInput & { domain: string })
): item is WeeklyStorefrontRescanCandidate {
  return Boolean(item && typeof item === "object" && "snapshot" in item && item.snapshot);
}

/**
 * Executes the weekly compliance drift sweep across `storefront_litigation_audits` and `gtm_leads`:
 * - Blocks Negative ICP enterprise domains unconditionally before querying/mutating baselines.
 * - Excludes unpaid leads and `$79` pre-shipment lock accounts from retention alerts.
 * - Updates `storefront_litigation_audits` in `DB_EU` when a paid customer achieves `IMPROVED_BASELINE`.
 * - Generates Vanta-style bilingual EN/DE remediation alerts strictly for paid `$499 / $1,499` regressions.
 */
export async function runPaidCustomerWeeklyDriftSweep(
  params: RunPaidCustomerWeeklyDriftSweepParams
): Promise<PaidCustomerWeeklyDriftSweepResult> {
  const hasGtmLeadsTable = await hasSqliteTable(params.db, "gtm_leads");
  const hasDppTenantsTable = await hasSqliteTable(params.db, "dpp_tenants");

  const candidates: WeeklyStorefrontRescanCandidate[] = [];

  if (Array.isArray(params.rescans) && params.rescans.length > 0) {
    for (const item of params.rescans) {
      if (isCandidateWrapper(item)) {
        candidates.push(item);
      } else {
        candidates.push({
          domain: item.domain,
          snapshot: item,
        });
      }
    }
  } else if (params.rescanFn && hasGtmLeadsTable) {
    const paidLeads = await params.db
      .prepare(
        `SELECT domain, brand_name, contact_email, outreach_status
         FROM gtm_leads
         WHERE outreach_status = 'PAID_ANNUAL'
         ORDER BY domain ASC`
      )
      .all<GtmLeadLookupRow>();

    for (const lead of paidLeads.results ?? []) {
      const normalizedDomain = normalizeStorefrontDomain(lead.domain);
      if (isNegativeIcpStorefrontDomain(normalizedDomain, lead.brand_name)) {
        candidates.push({
          domain: normalizedDomain,
          brandName: lead.brand_name,
          contactEmail: lead.contact_email,
          customerTier: lead.outreach_status,
          snapshot: { domain: normalizedDomain },
        });
        continue;
      }
      const rescanSnap = await params.rescanFn(normalizedDomain);
      if (rescanSnap) {
        candidates.push({
          domain: normalizedDomain,
          brandName: lead.brand_name,
          contactEmail: lead.contact_email,
          customerTier: lead.outreach_status,
          snapshot: rescanSnap,
        });
      }
    }
  }

  const evaluations: StorefrontComplianceDriftEvaluation[] = [];
  const alerts: ComplianceDriftRetentionAlert[] = [];
  const skippedUnpaidDomains: string[] = [];
  const blockedNegativeIcpDomains: string[] = [];
  let noDriftCount = 0;
  let improvedBaselineCount = 0;
  let baselineInitializedCount = 0;

  for (const candidate of candidates) {
    const domain = normalizeStorefrontDomain(candidate.domain);
    if (!domain) continue;

    // 1. Hard Negative ICP check BEFORE touching DB baseline or sending alerts
    const preIcpCheck = checkNegativeIcpStorefrontScope(domain, candidate.brandName);
    if (preIcpCheck.excluded) {
      blockedNegativeIcpDomains.push(domain);
      evaluations.push({
        domain,
        status: "BLOCKED_NEGATIVE_ICP",
        severity: "NONE",
        hasRegression: false,
        isPaidRetentionCustomer: false,
        isNegativeIcpBlocked: true,
        negativeIcpMatchedRule: preIcpCheck.matchedRule,
        regressionCodes: [],
        regressions: [],
        improvements: [],
        shouldUpdateBaseline: false,
        shouldSendRetentionAlert: false,
        retentionAlert: null,
        baselineSnapshot: null,
        currentSnapshot: null,
      });
      continue;
    }

    // 2. Resolve paid customer eligibility from DB_EU
    const dbCustomer = await resolveCustomerRecordFromDb(
      params.db,
      domain,
      hasGtmLeadsTable,
      hasDppTenantsTable
    );

    const postDbIcpCheck = checkNegativeIcpStorefrontScope(
      domain,
      candidate.brandName ?? dbCustomer.brandName
    );
    if (postDbIcpCheck.excluded) {
      blockedNegativeIcpDomains.push(domain);
      evaluations.push({
        domain,
        status: "BLOCKED_NEGATIVE_ICP",
        severity: "NONE",
        hasRegression: false,
        isPaidRetentionCustomer: false,
        isNegativeIcpBlocked: true,
        negativeIcpMatchedRule: postDbIcpCheck.matchedRule,
        regressionCodes: [],
        regressions: [],
        improvements: [],
        shouldUpdateBaseline: false,
        shouldSendRetentionAlert: false,
        retentionAlert: null,
        baselineSnapshot: null,
        currentSnapshot: null,
      });
      continue;
    }

    const effectiveTier: PaidAnnualRetentionTier | null = dbCustomer.foundInDb
      ? dbCustomer.paidTier
      : isPaidAnnualRetentionCustomer(candidate.customerTier)
        ? (candidate.customerTier.trim().toUpperCase() as PaidAnnualRetentionTier)
        : null;

    if (!effectiveTier) {
      skippedUnpaidDomains.push(domain);
    }

    // 3. Load baseline row from `storefront_litigation_audits`
    const baselineRow = await params.db
      .prepare(
        `SELECT
           domain,
           bfsg_sec14_annex3_missing_fields_json,
           untagged_pdf_urls_json,
           reflow_320px_overflow,
           cookie_modal_focus_trap,
           vde_4105_plug_play_risk_claims_json,
           evidence_sha256,
           audited_at
         FROM storefront_litigation_audits
         WHERE LOWER(domain) = ?
         LIMIT 1`
      )
      .bind(domain)
      .first<StorefrontLitigationAuditRow>();

    if (!baselineRow) {
      const normalizedCurrent = normalizeStorefrontLitigationSnapshot(
        {
          ...candidate.snapshot,
          audited_at: candidate.snapshot.audited_at ?? params.nowIso,
        },
        domain
      );
      if (effectiveTier && (params.seedMissingBaselineForPaid ?? true) && !params.dryRun) {
        const row = normalizedCurrent.toDbRow();
        await params.db
          .prepare(
            `INSERT OR REPLACE INTO storefront_litigation_audits (
               domain,
               bfsg_sec14_annex3_missing_fields_json,
               untagged_pdf_urls_json,
               reflow_320px_overflow,
               cookie_modal_focus_trap,
               vde_4105_plug_play_risk_claims_json,
               evidence_sha256,
               audited_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            row.domain,
            row.bfsg_sec14_annex3_missing_fields_json,
            row.untagged_pdf_urls_json,
            row.reflow_320px_overflow,
            row.cookie_modal_focus_trap,
            row.vde_4105_plug_play_risk_claims_json,
            row.evidence_sha256,
            row.audited_at
          )
          .run();
      }
      baselineInitializedCount += 1;
      evaluations.push({
        domain,
        status: "BASELINE_INITIALIZED",
        severity: "NONE",
        hasRegression: false,
        isPaidRetentionCustomer: Boolean(effectiveTier),
        isNegativeIcpBlocked: false,
        negativeIcpMatchedRule: null,
        regressionCodes: [],
        regressions: [],
        improvements: [],
        shouldUpdateBaseline: Boolean(effectiveTier),
        shouldSendRetentionAlert: false,
        retentionAlert: null,
        baselineSnapshot: null,
        currentSnapshot: normalizedCurrent,
      });
      continue;
    }

    const evaluation = evaluateStorefrontComplianceDrift({
      domain,
      baseline: baselineRow,
      current: {
        ...candidate.snapshot,
        audited_at: candidate.snapshot.audited_at ?? params.nowIso ?? baselineRow.audited_at,
      },
      customerTier: effectiveTier,
      brandName: candidate.brandName ?? dbCustomer.brandName,
      recipientEmail: candidate.contactEmail ?? dbCustomer.contactEmail,
      workspaceOrigin: params.workspaceOrigin,
    });

    evaluations.push(evaluation);

    if (evaluation.status === "NO_DRIFT") {
      noDriftCount += 1;
    } else if (evaluation.status === "IMPROVED_BASELINE") {
      improvedBaselineCount += 1;
      if (effectiveTier && evaluation.currentSnapshot && !params.dryRun) {
        const updatedRow = evaluation.currentSnapshot.toDbRow();
        await params.db
          .prepare(
            `UPDATE storefront_litigation_audits
             SET bfsg_sec14_annex3_missing_fields_json = ?,
                 untagged_pdf_urls_json = ?,
                 reflow_320px_overflow = ?,
                 cookie_modal_focus_trap = ?,
                 vde_4105_plug_play_risk_claims_json = ?,
                 evidence_sha256 = ?,
                 audited_at = ?
             WHERE LOWER(domain) = ?`
          )
          .bind(
            updatedRow.bfsg_sec14_annex3_missing_fields_json,
            updatedRow.untagged_pdf_urls_json,
            updatedRow.reflow_320px_overflow,
            updatedRow.cookie_modal_focus_trap,
            updatedRow.vde_4105_plug_play_risk_claims_json,
            updatedRow.evidence_sha256,
            updatedRow.audited_at,
            domain
          )
          .run();
      }
    } else if (
      evaluation.status === "REGRESSION_DETECTED" &&
      evaluation.shouldSendRetentionAlert &&
      evaluation.retentionAlert
    ) {
      alerts.push(evaluation.retentionAlert);
      if (params.dispatchAlertFn && !params.dryRun) {
        await params.dispatchAlertFn(evaluation.retentionAlert);
      }
    }
  }

  return {
    evaluatedCount: evaluations.length,
    alertsTriggeredCount: alerts.length,
    noDriftCount,
    improvedBaselineCount,
    baselineInitializedCount,
    skippedUnpaidDomains,
    blockedNegativeIcpDomains,
    alerts,
    evaluations,
  };
}
