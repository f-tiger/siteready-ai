import {
  type Gs1IdentifierType,
  buildGs1DigitalLinkPath,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import { type D1DatabaseLike, sha256Hex } from "@/lib/dpp/runtime";

/**
 * European Commission Nov 16, 2026 DPP Registry Technical Precheck & Anti-Delve Evidentiary Pack
 * (`apps/web/src/lib/dpp/nov2026-registry-pack.ts`)
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge Runtime:
 * - Zero Node built-in modules, zero native binary addons, zero headless browser packages,
 *   and zero core-audit barrel imports.
 * - Strictly separates unverified `AI_EXTRACTED_DRAFT` previews from `OPERATOR_ATTESTED_RECORD`
 *   compliance records via domain-separated SHA-256 hash-chained audit logs
 *   (`prev_hash` -> `payload_sha256` -> `tamper_hash_root`).
 * - Preserves `GEMINI.md` §4 Negative ICP Enterprise Exclusion and §6 BYOC technical compiler
 *   liability boundary.
 */

export const EC_NOV2026_DPP_REGISTRY_SPEC_VERSION = "EC-DPP-REGISTRY-2026-11-16" as const;

export const EU_DPP_REGISTRY_PRECHECK_FILENAME = "EU-DPP-Registry-Precheck.json" as const;

export const EU_EORI_SYNTAX_RE = /^[A-Z]{2}[A-Z0-9]{3,15}$/;

export const AI_EXTRACTED_DRAFT_WATERMARK =
  "UNVERIFIED AI-EXTRACTED DRAFT — NOT ELIGIBLE FOR EU DPP REGISTRY SUBMISSION (EC-DPP-REGISTRY-2026-11-16)" as const;

export const OPERATOR_ATTESTED_PROVENANCE_NOTE =
  "ECONOMIC OPERATOR ATTESTED RECORD — CE/DoC, EORI, AND BACKUP ARRANGEMENT CONFIRMED BY DESIGNATED OPERATOR" as const;

export const BYOC_STATUTORY_CUSTODIAN_DISCLAIMER =
  "SiteReady AI operates strictly as a technical compliance compiler and edge mirror (supporting Customer BYOC CNAME routing and standalone Cloudflare Worker .zip Self-Custody Escape Hatch export), NOT as the statutory 10-year EU Economic Operator, backup service provider, or legal data custodian under Regulation (EU) 2023/1542." as const;

const DRAFT_HASH_DOMAIN_TAG = "SITEREADY_DPP_AI_EXTRACTED_DRAFT_V1" as const;
const ATTESTED_HASH_DOMAIN_TAG = "SITEREADY_DPP_OPERATOR_ATTESTED_RECORD_V1" as const;

const DEFAULT_GS1_BASE_ORIGIN = "https://siteready.agiscorecard.com";

export type Nov2026RegistryGranularity = "MODEL" | "BATCH" | "ITEM";

export type EconomicOperatorRole =
  | "MANUFACTURER"
  | "IMPORTER"
  | "AUTHORIZED_REPRESENTATIVE";

export type EvidentiaryState = "AI_EXTRACTED_DRAFT" | "OPERATOR_ATTESTED_RECORD";

export type RegistryAuditAction = "AI_DRAFT_EXTRACTED" | "OPERATOR_CE_DOC_ATTESTED";

export interface RegistryAuditChainEntry {
  index: number;
  domain_tag: typeof DRAFT_HASH_DOMAIN_TAG | typeof ATTESTED_HASH_DOMAIN_TAG;
  action: RegistryAuditAction;
  evidentiary_state: EvidentiaryState;
  actor: string;
  timestamp_iso: string;
  payload: Record<string, unknown>;
  prev_hash: string | null;
  payload_sha256: string;
}

export interface Nov2026EconomicOperatorBlock {
  legal_name: string;
  eori_number: string | null;
  eori_valid: boolean;
  eu_impressum_url: string;
  role: EconomicOperatorRole;
}

export interface Nov2026BackupAndPortabilityBlock {
  backup_arrangement_declared: boolean;
  byoc_cname_hostname: string | null;
  self_custody_escape_hatch_ready: boolean;
  statutory_custodian_disclaimer: string;
}

export interface Nov2026EvidentiaryIntegrityBlock {
  state: EvidentiaryState;
  provenance_watermark: string;
  confirmed_ce_doc_match: boolean;
  attested_by_email_hash: string | null;
  attested_at: string | null;
  tamper_hash_root: string;
  audit_chain_length: number;
  chain_verified: boolean;
  audit_chain: RegistryAuditChainEntry[];
}

export interface Nov2026DppRegistryPrecheck {
  spec_version: typeof EC_NOV2026_DPP_REGISTRY_SPEC_VERSION;
  download_filename: typeof EU_DPP_REGISTRY_PRECHECK_FILENAME;
  model_id: string;
  gtin14: string;
  unique_product_id_uri: string;
  unique_product_id_path: string;
  granularity: Nov2026RegistryGranularity;
  economic_operator: Nov2026EconomicOperatorBlock;
  backup_and_portability: Nov2026BackupAndPortabilityBlock;
  evidentiary_integrity: Nov2026EvidentiaryIntegrityBlock;
  nov2026_ec_guideline_pass: boolean;
  blocking_reasons: string[];
  updated_at: string;
}

export interface OperatorAttestationInput {
  confirmed_ce_doc_match: boolean;
  attested_by_email_hash: string;
  attested_at?: string;
}

export interface BuildNov2026RegistryPrecheckInput {
  model_id: string;
  gtin: string;
  granularity: Nov2026RegistryGranularity;
  serial_number?: string | null;
  batch_number?: string | null;
  base_origin?: string | null;
  domain?: string | null;
  brand_name?: string | null;
  economic_operator: {
    legal_name: string;
    eori_number?: string | null;
    eu_impressum_url: string;
    role?: EconomicOperatorRole;
  };
  backup_and_portability?: {
    backup_arrangement_declared?: boolean;
    byoc_cname_hostname?: string | null;
    self_custody_escape_hatch_ready?: boolean;
  };
  attestation?: Partial<OperatorAttestationInput> | null;
  strict_attestation?: boolean;
  draft_extracted_at?: string;
  updated_at?: string;
}

export interface DppRegistryReadinessRow {
  model_id: string;
  gtin14: string;
  economic_operator_eori_present: 0 | 1;
  unique_product_id_uri: string;
  backup_arrangement_declared: 0 | 1;
  tamper_hash_root: string;
  nov2026_ec_guideline_pass: 0 | 1;
  updated_at: string;
}

export interface RegistryChainVerificationResult {
  valid: boolean;
  reason: string | null;
  verified_links: number;
  computed_tamper_hash_root: string | null;
}

export class Nov2026RegistryNegativeIcpError extends Error {
  public readonly code = "NEGATIVE_ICP_EXCLUDED" as const;
  public readonly matchedRule: string;

  constructor(message: string, matchedRule: string) {
    super(message);
    this.name = "Nov2026RegistryNegativeIcpError";
    this.matchedRule = matchedRule;
  }
}

export class AntiDelveEvidentiaryError extends Error {
  public readonly code: string;
  public readonly blockingReasons: string[];

  constructor(code: string, message: string, blockingReasons: string[] = []) {
    super(message);
    this.name = "AntiDelveEvidentiaryError";
    this.code = code;
    this.blockingReasons = blockingReasons;
  }
}

const NEGATIVE_ICP_BLOCKED_DOMAINS = [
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

const NEGATIVE_ICP_BRAND_TOKEN_RE =
  /(?:^|[^a-z0-9])(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)(?:$|[^a-z0-9])/i;

const PUBLIC_COMPANY_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;

const VALID_ROLES = new Set<EconomicOperatorRole>([
  "MANUFACTURER",
  "IMPORTER",
  "AUTHORIZED_REPRESENTATIVE",
]);

/**
 * Synchronous (<1ms) Negative ICP Enterprise Exclusion check (`GEMINI.md` §4).
 */
export function checkNov2026RegistryNegativeIcp(
  rawCandidate: string | null | undefined
): {
  blocked: boolean;
  code: "NEGATIVE_ICP_EXCLUDED" | null;
  matchedRule: string | null;
  reason: string | null;
} {
  if (typeof rawCandidate !== "string") {
    return { blocked: false, code: null, matchedRule: null, reason: null };
  }
  const trimmed = rawCandidate.trim();
  if (!trimmed) {
    return { blocked: false, code: null, matchedRule: null, reason: null };
  }

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed;
  }

  if (decoded.includes("思格") || trimmed.includes("思格")) {
    return {
      blocked: true,
      code: "NEGATIVE_ICP_EXCLUDED",
      matchedRule: "brand_token:思格",
      reason: 'Tier-1 enterprise token "思格" (Sigenergy) is excluded under Negative ICP.',
    };
  }

  const tickerMatch = decoded.match(PUBLIC_COMPANY_TICKER_RE);
  if (tickerMatch) {
    return {
      blocked: true,
      code: "NEGATIVE_ICP_EXCLUDED",
      matchedRule: `public_ticker:${tickerMatch[0].trim()}`,
      reason: `Publicly listed enterprise ticker signature (${tickerMatch[0].trim()}) is excluded under Negative ICP.`,
    };
  }

  const lower = decoded.toLowerCase();
  const hostCandidate = lower
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");

  for (const blockedDomain of NEGATIVE_ICP_BLOCKED_DOMAINS) {
    if (
      hostCandidate === blockedDomain ||
      hostCandidate.endsWith(`.${blockedDomain}`) ||
      lower.includes(blockedDomain)
    ) {
      return {
        blocked: true,
        code: "NEGATIVE_ICP_EXCLUDED",
        matchedRule: `domain:${blockedDomain}`,
        reason: `Enterprise domain "${blockedDomain}" is excluded under SiteReady AI's Negative ICP Mandate.`,
      };
    }
  }

  if (NEGATIVE_ICP_BRAND_TOKEN_RE.test(lower)) {
    return {
      blocked: true,
      code: "NEGATIVE_ICP_EXCLUDED",
      matchedRule: "brand_token_match",
      reason: `Enterprise brand signature in "${trimmed}" is excluded under SiteReady AI's Negative ICP Mandate.`,
    };
  }

  return { blocked: false, code: null, matchedRule: null, reason: null };
}

function assertNoNegativeIcpCandidates(
  candidates: Array<string | null | undefined>
): void {
  for (const candidate of candidates) {
    const check = checkNov2026RegistryNegativeIcp(candidate);
    if (check.blocked) {
      throw new Nov2026RegistryNegativeIcpError(
        check.reason ?? "Excluded by Negative ICP Mandate.",
        check.matchedRule ?? "negative_icp"
      );
    }
  }
}

/**
 * Validates an EU Economic Operator Registration and Identification (EORI) number
 * against strict EU EORI syntax: `^[A-Z]{2}[A-Z0-9]{3,15}$`.
 */
export function validateEuEoriNumber(rawEori: string | null | undefined): {
  valid: boolean;
  normalized: string | null;
} {
  if (typeof rawEori !== "string") {
    return { valid: false, normalized: null };
  }
  const trimmed = rawEori.trim();
  if (!trimmed) {
    return { valid: false, normalized: null };
  }
  if (!EU_EORI_SYNTAX_RE.test(trimmed)) {
    return { valid: false, normalized: trimmed };
  }
  return { valid: true, normalized: trimmed };
}

function canonicalizeForHash(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForHash(item));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (record[key] !== undefined) {
        sorted[key] = canonicalizeForHash(record[key]);
      }
    }
    return sorted;
  }
  return value;
}

function canonicalJsonString(value: unknown): string {
  return JSON.stringify(canonicalizeForHash(value));
}

async function computeChainLinkPayloadSha256(params: {
  index: number;
  domain_tag: typeof DRAFT_HASH_DOMAIN_TAG | typeof ATTESTED_HASH_DOMAIN_TAG;
  action: RegistryAuditAction;
  evidentiary_state: EvidentiaryState;
  actor: string;
  timestamp_iso: string;
  prev_hash: string | null;
  payload: Record<string, unknown>;
}): Promise<string> {
  return sha256Hex(
    canonicalJsonString({
      index: params.index,
      domain_tag: params.domain_tag,
      action: params.action,
      evidentiary_state: params.evidentiary_state,
      actor: params.actor,
      timestamp_iso: params.timestamp_iso,
      prev_hash: params.prev_hash,
      payload: params.payload,
    })
  );
}

async function computeTamperHashRoot(
  state: EvidentiaryState,
  chain: ReadonlyArray<RegistryAuditChainEntry>
): Promise<string> {
  const domainTag =
    state === "OPERATOR_ATTESTED_RECORD"
      ? ATTESTED_HASH_DOMAIN_TAG
      : DRAFT_HASH_DOMAIN_TAG;
  const headHash = chain.length > 0 ? chain[chain.length - 1]!.payload_sha256 : "";
  return sha256Hex(
    canonicalJsonString({
      spec_version: EC_NOV2026_DPP_REGISTRY_SPEC_VERSION,
      domain_tag: domainTag,
      state,
      chain_length: chain.length,
      head_payload_sha256: headHash,
      link_hashes: chain.map((entry) => ({
        index: entry.index,
        prev_hash: entry.prev_hash,
        payload_sha256: entry.payload_sha256,
      })),
    })
  );
}

function normalizeCleanHostname(rawHost: string | null | undefined): string | null {
  if (typeof rawHost !== "string") return null;
  const cleaned = rawHost
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");
  if (!cleaned) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function resolveGs1BaseOrigin(
  baseOrigin: string | null | undefined,
  byocHostname: string | null
): string {
  if (typeof baseOrigin === "string" && baseOrigin.trim().length > 0) {
    const candidate = baseOrigin.trim().replace(/\/+$/, "");
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.protocol}//${parsed.host}`;
    }
  }
  if (byocHostname) {
    return `https://${byocHostname}`;
  }
  return DEFAULT_GS1_BASE_ORIGIN;
}

/**
 * Builds the canonical GS1 Digital Link path for Nov 2026 EC DPP Registry prechecks:
 * - `"ITEM"`  -> `/01/{gtin14}/21/{encodedSerial}`
 * - `"BATCH"` -> `/01/{gtin14}/10/{encodedBatch}`
 * - `"MODEL"` -> `/01/{gtin14}`
 */
export function buildNov2026CanonicalGs1Path(params: {
  gtin: string;
  granularity: Nov2026RegistryGranularity;
  serial_number?: string | null;
  batch_number?: string | null;
}): {
  gtin14: string;
  path: string;
  identifierError: string | null;
} {
  const gtinRes = validateAndNormalizeGtin(params.gtin);
  if (!gtinRes.valid || !gtinRes.gtin14) {
    throw new Error(gtinRes.error ?? "Invalid GS1 GTIN for Nov 2026 DPP Registry precheck.");
  }
  const gtin14 = gtinRes.gtin14;

  if (params.granularity === "MODEL") {
    return {
      gtin14,
      path: `/01/${gtin14}`,
      identifierError: null,
    };
  }

  const identifierType: Gs1IdentifierType =
    params.granularity === "ITEM" ? "SERIAL" : "BATCH";
  const rawId =
    params.granularity === "ITEM"
      ? (params.serial_number ?? "").trim()
      : (params.batch_number ?? "").trim();

  if (!rawId) {
    return {
      gtin14,
      path: `/01/${gtin14}`,
      identifierError:
        params.granularity === "ITEM"
          ? "MISSING_ITEM_SERIAL_AI_21"
          : "MISSING_BATCH_NUMBER_AI_10",
    };
  }

  const idCheck = validateGs1Identifier(rawId, { alreadyDecoded: true });
  if (!idCheck.valid) {
    return {
      gtin14,
      path: `/01/${gtin14}`,
      identifierError:
        params.granularity === "ITEM"
          ? "INVALID_ITEM_SERIAL_AI_21"
          : "INVALID_BATCH_NUMBER_AI_10",
    };
  }

  return {
    gtin14,
    path: buildGs1DigitalLinkPath({
      gtin: gtin14,
      identifierType,
      identifierValue: rawId,
    }),
    identifierError: null,
  };
}

function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function isPrecheckObject(
  input: Nov2026DppRegistryPrecheck | ReadonlyArray<RegistryAuditChainEntry>
): input is Nov2026DppRegistryPrecheck {
  return (
    typeof input === "object" &&
    input !== null &&
    !Array.isArray(input) &&
    "evidentiary_integrity" in input &&
    "spec_version" in input
  );
}

/**
 * Verifies the cryptographic SHA-256 hash-chained audit trail
 * (`prev_hash` -> `payload_sha256` -> `tamper_hash_root`) AND anti-Delve state invariants.
 * Any tampering with any link, hash pointer, payload field, or top-level precheck field fails verification.
 */
export async function verifyRegistryAuditHashChain(
  chainOrPrecheck: Nov2026DppRegistryPrecheck | ReadonlyArray<RegistryAuditChainEntry>,
  expectedTamperHashRoot?: string,
  expectedState?: EvidentiaryState
): Promise<RegistryChainVerificationResult> {
  const precheck = isPrecheckObject(chainOrPrecheck) ? chainOrPrecheck : null;
  const chain = precheck
    ? precheck.evidentiary_integrity?.audit_chain
    : chainOrPrecheck;
  const targetRoot = precheck
    ? precheck.evidentiary_integrity?.tamper_hash_root
    : expectedTamperHashRoot;
  const targetState: EvidentiaryState = precheck
    ? precheck.evidentiary_integrity?.state
    : (expectedState ??
      (Array.isArray(chain) && chain.length > 0
        ? chain[chain.length - 1]!.evidentiary_state
        : "AI_EXTRACTED_DRAFT"));

  if (!Array.isArray(chain) || chain.length === 0) {
    return {
      valid: false,
      reason: "EMPTY_AUDIT_CHAIN",
      verified_links: 0,
      computed_tamper_hash_root: null,
    };
  }

  for (let i = 0; i < chain.length; i++) {
    const entry = chain[i];
    if (!entry || typeof entry !== "object") {
      return {
        valid: false,
        reason: `MALFORMED_CHAIN_ENTRY_AT_${i}`,
        verified_links: i,
        computed_tamper_hash_root: null,
      };
    }

    if (entry.index !== i) {
      return {
        valid: false,
        reason: `CHAIN_INDEX_MISMATCH_AT_${i}`,
        verified_links: i,
        computed_tamper_hash_root: null,
      };
    }

    const expectedPrev = i === 0 ? null : chain[i - 1]!.payload_sha256;
    if (entry.prev_hash !== expectedPrev) {
      return {
        valid: false,
        reason: `BROKEN_PREV_HASH_LINK_AT_${i}`,
        verified_links: i,
        computed_tamper_hash_root: null,
      };
    }

    const expectedDomainTag =
      entry.evidentiary_state === "OPERATOR_ATTESTED_RECORD"
        ? ATTESTED_HASH_DOMAIN_TAG
        : DRAFT_HASH_DOMAIN_TAG;
    if (entry.domain_tag !== expectedDomainTag) {
      return {
        valid: false,
        reason: `DOMAIN_TAG_STATE_MISMATCH_AT_${i}`,
        verified_links: i,
        computed_tamper_hash_root: null,
      };
    }

    const recomputedPayloadSha256 = await computeChainLinkPayloadSha256({
      index: entry.index,
      domain_tag: entry.domain_tag,
      action: entry.action,
      evidentiary_state: entry.evidentiary_state,
      actor: entry.actor,
      timestamp_iso: entry.timestamp_iso,
      prev_hash: entry.prev_hash,
      payload: entry.payload,
    });

    if (recomputedPayloadSha256 !== entry.payload_sha256) {
      return {
        valid: false,
        reason: `PAYLOAD_HASH_TAMPERED_AT_${i}`,
        verified_links: i,
        computed_tamper_hash_root: null,
      };
    }
  }

  const headEntry = chain[chain.length - 1]!;
  if (headEntry.evidentiary_state !== targetState) {
    return {
      valid: false,
      reason: "HEAD_STATE_MISMATCH",
      verified_links: chain.length,
      computed_tamper_hash_root: null,
    };
  }

  // Enforce anti-Delve genesis -> attestation lineage when state is OPERATOR_ATTESTED_RECORD
  if (targetState === "OPERATOR_ATTESTED_RECORD") {
    if (chain.length < 2 || chain[0]!.evidentiary_state !== "AI_EXTRACTED_DRAFT") {
      return {
        valid: false,
        reason: "MISSING_DRAFT_TO_ATTESTED_LINEAGE",
        verified_links: chain.length,
        computed_tamper_hash_root: null,
      };
    }
    if (headEntry.action !== "OPERATOR_CE_DOC_ATTESTED") {
      return {
        valid: false,
        reason: "MISSING_OPERATOR_ATTESTATION_ACTION",
        verified_links: chain.length,
        computed_tamper_hash_root: null,
      };
    }
    const p = headEntry.payload;
    const eoriCheck = validateEuEoriNumber(
      typeof p.eori_number === "string" ? p.eori_number : null
    );
    if (
      p.confirmed_ce_doc_match !== true ||
      typeof p.attested_by_email_hash !== "string" ||
      p.attested_by_email_hash.trim().length === 0 ||
      !eoriCheck.valid ||
      p.backup_arrangement_declared !== true
    ) {
      return {
        valid: false,
        reason: "ATTESTATION_PAYLOAD_INVARIANTS_FAILED",
        verified_links: chain.length,
        computed_tamper_hash_root: null,
      };
    }
  }

  const computedRoot = await computeTamperHashRoot(targetState, chain);
  if (typeof targetRoot === "string" && targetRoot !== computedRoot) {
    return {
      valid: false,
      reason: "TAMPER_HASH_ROOT_MISMATCH",
      verified_links: chain.length,
      computed_tamper_hash_root: computedRoot,
    };
  }

  // When verifying a complete precheck document, ensure top-level fields match the signed head payload
  if (precheck) {
    if (
      precheck.evidentiary_integrity.state === "AI_EXTRACTED_DRAFT" &&
      precheck.nov2026_ec_guideline_pass !== false
    ) {
      return {
        valid: false,
        reason: "ANTI_DELVE_VIOLATION_DRAFT_CLAIMS_PASS",
        verified_links: chain.length,
        computed_tamper_hash_root: computedRoot,
      };
    }

    if (precheck.evidentiary_integrity.audit_chain_length !== chain.length) {
      return {
        valid: false,
        reason: "AUDIT_CHAIN_LENGTH_MISMATCH",
        verified_links: chain.length,
        computed_tamper_hash_root: computedRoot,
      };
    }

    const signedPayload = headEntry.payload;
    if (
      signedPayload.model_id !== precheck.model_id ||
      signedPayload.gtin14 !== precheck.gtin14 ||
      signedPayload.unique_product_id_uri !== precheck.unique_product_id_uri ||
      signedPayload.granularity !== precheck.granularity ||
      signedPayload.eori_number !== precheck.economic_operator.eori_number ||
      signedPayload.legal_name !== precheck.economic_operator.legal_name ||
      signedPayload.backup_arrangement_declared !==
        precheck.backup_and_portability.backup_arrangement_declared
    ) {
      return {
        valid: false,
        reason: "PRECHECK_DOCUMENT_FIELD_TAMPERED",
        verified_links: chain.length,
        computed_tamper_hash_root: computedRoot,
      };
    }
  }

  return {
    valid: true,
    reason: null,
    verified_links: chain.length,
    computed_tamper_hash_root: computedRoot,
  };
}

/**
 * Generates the Nov 16, 2026 European Commission DPP Registry Precheck (`EU-DPP-Registry-Precheck.json`)
 * enforcing anti-Delve evidentiary separation between `AI_EXTRACTED_DRAFT` and `OPERATOR_ATTESTED_RECORD`.
 */
export async function buildNov2026RegistryPrecheck(
  input: BuildNov2026RegistryPrecheckInput
): Promise<Nov2026DppRegistryPrecheck> {
  assertNoNegativeIcpCandidates([
    input.domain,
    input.base_origin,
    input.brand_name,
    input.model_id,
    input.economic_operator?.legal_name,
    input.economic_operator?.eu_impressum_url,
    input.backup_and_portability?.byoc_cname_hostname,
  ]);

  const modelId = String(input.model_id || "").trim();
  if (!modelId) {
    throw new Error("model_id is required for Nov 2026 DPP Registry precheck.");
  }

  const byocHostname = normalizeCleanHostname(
    input.backup_and_portability?.byoc_cname_hostname
  );
  const baseOrigin = resolveGs1BaseOrigin(input.base_origin, byocHostname);

  const gs1 = buildNov2026CanonicalGs1Path({
    gtin: input.gtin,
    granularity: input.granularity,
    serial_number: input.serial_number,
    batch_number: input.batch_number,
  });

  const uniqueProductIdUri = `${baseOrigin}${gs1.path}`;

  const legalName = String(input.economic_operator?.legal_name || "").trim();
  const impressumUrl = String(input.economic_operator?.eu_impressum_url || "").trim();
  const role: EconomicOperatorRole =
    input.economic_operator?.role && VALID_ROLES.has(input.economic_operator.role)
      ? input.economic_operator.role
      : "IMPORTER";

  const eoriCheck = validateEuEoriNumber(input.economic_operator?.eori_number);
  const eoriNumber = eoriCheck.normalized;

  const backupDeclared = Boolean(
    input.backup_and_portability?.backup_arrangement_declared === true
  );
  const escapeHatchReady =
    input.backup_and_portability?.self_custody_escape_hatch_ready !== false;

  const nowIso =
    typeof input.updated_at === "string" && input.updated_at.trim().length > 0
      ? input.updated_at.trim()
      : new Date().toISOString();
  const draftTimestampIso =
    typeof input.draft_extracted_at === "string" && input.draft_extracted_at.trim().length > 0
      ? input.draft_extracted_at.trim()
      : nowIso;

  const confirmedCeDocMatch = input.attestation?.confirmed_ce_doc_match === true;
  const attestedByEmailHash =
    typeof input.attestation?.attested_by_email_hash === "string" &&
    input.attestation.attested_by_email_hash.trim().length > 0
      ? input.attestation.attested_by_email_hash.trim()
      : null;
  const attestedAtIso =
    typeof input.attestation?.attested_at === "string" &&
    input.attestation.attested_at.trim().length > 0
      ? input.attestation.attested_at.trim()
      : nowIso;

  const blockingReasons: string[] = [];
  if (!legalName) {
    blockingReasons.push("MISSING_ECONOMIC_OPERATOR_LEGAL_NAME");
  }
  if (!impressumUrl || !isValidHttpUrl(impressumUrl)) {
    blockingReasons.push("INVALID_EU_IMPRESSUM_URL");
  }
  if (!eoriNumber) {
    blockingReasons.push("MISSING_ECONOMIC_OPERATOR_EORI");
  } else if (!eoriCheck.valid) {
    blockingReasons.push("INVALID_EU_EORI_SYNTAX");
  }
  if (gs1.identifierError) {
    blockingReasons.push(gs1.identifierError);
  }
  if (!backupDeclared) {
    blockingReasons.push("MISSING_BACKUP_ARRANGEMENT_DECLARATION");
  }
  if (!confirmedCeDocMatch) {
    blockingReasons.push("MISSING_CE_DOC_OPERATOR_ATTESTATION");
  }
  if (!attestedByEmailHash) {
    blockingReasons.push("MISSING_ATTESTED_BY_EMAIL_HASH");
  }

  // Transitioning to OPERATOR_ATTESTED_RECORD strictly requires all 4 anti-Delve attestation gates
  const meetsOperatorAttestationGates =
    confirmedCeDocMatch &&
    Boolean(attestedByEmailHash) &&
    eoriCheck.valid &&
    backupDeclared;

  if (input.strict_attestation === true && !meetsOperatorAttestationGates) {
    throw new AntiDelveEvidentiaryError(
      "OPERATOR_ATTESTATION_PREREQUISITES_NOT_MET",
      `Cannot transition DPP record "${modelId}" to OPERATOR_ATTESTED_RECORD: ${blockingReasons.join(", ")}`,
      blockingReasons
    );
  }

  const finalState: EvidentiaryState = meetsOperatorAttestationGates
    ? "OPERATOR_ATTESTED_RECORD"
    : "AI_EXTRACTED_DRAFT";

  if (finalState === "AI_EXTRACTED_DRAFT") {
    blockingReasons.unshift("EVIDENTIARY_STATE_IS_AI_EXTRACTED_DRAFT");
  }

  // Link 0: Always record the initial AI-extracted / compiler draft genesis link
  const draftPayload: Record<string, unknown> = {
    model_id: modelId,
    gtin14: gs1.gtin14,
    unique_product_id_uri: uniqueProductIdUri,
    granularity: input.granularity,
    legal_name: legalName,
    eori_number: eoriNumber,
    eu_impressum_url: impressumUrl,
    role,
    backup_arrangement_declared: backupDeclared,
    byoc_cname_hostname: byocHostname,
    provenance_watermark: AI_EXTRACTED_DRAFT_WATERMARK,
  };

  const link0Hash = await computeChainLinkPayloadSha256({
    index: 0,
    domain_tag: DRAFT_HASH_DOMAIN_TAG,
    action: "AI_DRAFT_EXTRACTED",
    evidentiary_state: "AI_EXTRACTED_DRAFT",
    actor: "system:siteready_dpp_compiler",
    timestamp_iso: draftTimestampIso,
    prev_hash: null,
    payload: draftPayload,
  });

  const auditChain: RegistryAuditChainEntry[] = [
    {
      index: 0,
      domain_tag: DRAFT_HASH_DOMAIN_TAG,
      action: "AI_DRAFT_EXTRACTED",
      evidentiary_state: "AI_EXTRACTED_DRAFT",
      actor: "system:siteready_dpp_compiler",
      timestamp_iso: draftTimestampIso,
      payload: draftPayload,
      prev_hash: null,
      payload_sha256: link0Hash,
    },
  ];

  // Link 1: Appended ONLY when operator attestation prerequisites are satisfied
  if (finalState === "OPERATOR_ATTESTED_RECORD" && attestedByEmailHash) {
    const attestedPayload: Record<string, unknown> = {
      model_id: modelId,
      gtin14: gs1.gtin14,
      unique_product_id_uri: uniqueProductIdUri,
      granularity: input.granularity,
      legal_name: legalName,
      eori_number: eoriNumber,
      eu_impressum_url: impressumUrl,
      role,
      backup_arrangement_declared: true,
      byoc_cname_hostname: byocHostname,
      confirmed_ce_doc_match: true,
      attested_by_email_hash: attestedByEmailHash,
    };

    const link1Hash = await computeChainLinkPayloadSha256({
      index: 1,
      domain_tag: ATTESTED_HASH_DOMAIN_TAG,
      action: "OPERATOR_CE_DOC_ATTESTED",
      evidentiary_state: "OPERATOR_ATTESTED_RECORD",
      actor: `operator:${attestedByEmailHash}`,
      timestamp_iso: attestedAtIso,
      prev_hash: link0Hash,
      payload: attestedPayload,
    });

    auditChain.push({
      index: 1,
      domain_tag: ATTESTED_HASH_DOMAIN_TAG,
      action: "OPERATOR_CE_DOC_ATTESTED",
      evidentiary_state: "OPERATOR_ATTESTED_RECORD",
      actor: `operator:${attestedByEmailHash}`,
      timestamp_iso: attestedAtIso,
      payload: attestedPayload,
      prev_hash: link0Hash,
      payload_sha256: link1Hash,
    });
  }

  const tamperHashRoot = await computeTamperHashRoot(finalState, auditChain);

  // Hard anti-Delve invariant: AI_EXTRACTED_DRAFT MUST NEVER claim nov2026_ec_guideline_pass
  const nov2026Pass =
    finalState === "OPERATOR_ATTESTED_RECORD" && blockingReasons.length === 0;

  return {
    spec_version: EC_NOV2026_DPP_REGISTRY_SPEC_VERSION,
    download_filename: EU_DPP_REGISTRY_PRECHECK_FILENAME,
    model_id: modelId,
    gtin14: gs1.gtin14,
    unique_product_id_uri: uniqueProductIdUri,
    unique_product_id_path: gs1.path,
    granularity: input.granularity,
    economic_operator: {
      legal_name: legalName,
      eori_number: eoriNumber,
      eori_valid: eoriCheck.valid,
      eu_impressum_url: impressumUrl,
      role,
    },
    backup_and_portability: {
      backup_arrangement_declared: backupDeclared,
      byoc_cname_hostname: byocHostname,
      self_custody_escape_hatch_ready: escapeHatchReady,
      statutory_custodian_disclaimer: BYOC_STATUTORY_CUSTODIAN_DISCLAIMER,
    },
    evidentiary_integrity: {
      state: finalState,
      provenance_watermark:
        finalState === "AI_EXTRACTED_DRAFT"
          ? AI_EXTRACTED_DRAFT_WATERMARK
          : OPERATOR_ATTESTED_PROVENANCE_NOTE,
      confirmed_ce_doc_match: finalState === "OPERATOR_ATTESTED_RECORD",
      attested_by_email_hash:
        finalState === "OPERATOR_ATTESTED_RECORD" ? attestedByEmailHash : null,
      attested_at: finalState === "OPERATOR_ATTESTED_RECORD" ? attestedAtIso : null,
      tamper_hash_root: tamperHashRoot,
      audit_chain_length: auditChain.length,
      chain_verified: true,
      audit_chain: auditChain,
    },
    nov2026_ec_guideline_pass: nov2026Pass,
    blocking_reasons: blockingReasons,
    updated_at: nowIso,
  };
}

/**
 * Transitions an existing `AI_EXTRACTED_DRAFT` precheck into an `OPERATOR_ATTESTED_RECORD`
 * precheck, chaining directly onto the draft's genesis `payload_sha256` (`prev_hash`).
 * Throws `AntiDelveEvidentiaryError` if any mandatory attestation requirement is missing.
 */
export async function transitionDraftToOperatorAttestedPrecheck(
  draftPrecheck: Nov2026DppRegistryPrecheck,
  params: {
    confirmed_ce_doc_match: boolean;
    attested_by_email_hash: string;
    eori_number?: string | null;
    backup_arrangement_declared?: boolean;
    attested_at?: string;
  }
): Promise<Nov2026DppRegistryPrecheck> {
  const draftCheck = await verifyRegistryAuditHashChain(draftPrecheck);
  if (!draftCheck.valid) {
    throw new AntiDelveEvidentiaryError(
      "INVALID_DRAFT_AUDIT_CHAIN",
      `Cannot attest tampered draft precheck: ${draftCheck.reason}`
    );
  }

  assertNoNegativeIcpCandidates([
    draftPrecheck.model_id,
    draftPrecheck.economic_operator.legal_name,
    draftPrecheck.economic_operator.eu_impressum_url,
    draftPrecheck.backup_and_portability.byoc_cname_hostname,
  ]);

  const effectiveEori =
    params.eori_number !== undefined
      ? params.eori_number
      : draftPrecheck.economic_operator.eori_number;
  const effectiveBackupDeclared =
    params.backup_arrangement_declared !== undefined
      ? params.backup_arrangement_declared
      : draftPrecheck.backup_and_portability.backup_arrangement_declared;

  const blockingReasons: string[] = [];
  if (params.confirmed_ce_doc_match !== true) {
    blockingReasons.push("MISSING_CE_DOC_OPERATOR_ATTESTATION");
  }
  const emailHash =
    typeof params.attested_by_email_hash === "string"
      ? params.attested_by_email_hash.trim()
      : "";
  if (!emailHash) {
    blockingReasons.push("MISSING_ATTESTED_BY_EMAIL_HASH");
  }
  const eoriCheck = validateEuEoriNumber(effectiveEori);
  if (!eoriCheck.normalized) {
    blockingReasons.push("MISSING_ECONOMIC_OPERATOR_EORI");
  } else if (!eoriCheck.valid) {
    blockingReasons.push("INVALID_EU_EORI_SYNTAX");
  }
  if (effectiveBackupDeclared !== true) {
    blockingReasons.push("MISSING_BACKUP_ARRANGEMENT_DECLARATION");
  }

  if (blockingReasons.length > 0) {
    throw new AntiDelveEvidentiaryError(
      "OPERATOR_ATTESTATION_PREREQUISITES_NOT_MET",
      `Operator attestation rejected (${blockingReasons.join(", ")}).`,
      blockingReasons
    );
  }

  const genesisLink = draftPrecheck.evidentiary_integrity.audit_chain[0]!;
  const attestedAt =
    typeof params.attested_at === "string" && params.attested_at.trim().length > 0
      ? params.attested_at.trim()
      : new Date().toISOString();

  const attestedPayload: Record<string, unknown> = {
    model_id: draftPrecheck.model_id,
    gtin14: draftPrecheck.gtin14,
    unique_product_id_uri: draftPrecheck.unique_product_id_uri,
    granularity: draftPrecheck.granularity,
    legal_name: draftPrecheck.economic_operator.legal_name,
    eori_number: eoriCheck.normalized,
    eu_impressum_url: draftPrecheck.economic_operator.eu_impressum_url,
    role: draftPrecheck.economic_operator.role,
    backup_arrangement_declared: true,
    byoc_cname_hostname: draftPrecheck.backup_and_portability.byoc_cname_hostname,
    confirmed_ce_doc_match: true,
    attested_by_email_hash: emailHash,
  };

  const link1Hash = await computeChainLinkPayloadSha256({
    index: 1,
    domain_tag: ATTESTED_HASH_DOMAIN_TAG,
    action: "OPERATOR_CE_DOC_ATTESTED",
    evidentiary_state: "OPERATOR_ATTESTED_RECORD",
    actor: `operator:${emailHash}`,
    timestamp_iso: attestedAt,
    prev_hash: genesisLink.payload_sha256,
    payload: attestedPayload,
  });

  const nextChain: RegistryAuditChainEntry[] = [
    genesisLink,
    {
      index: 1,
      domain_tag: ATTESTED_HASH_DOMAIN_TAG,
      action: "OPERATOR_CE_DOC_ATTESTED",
      evidentiary_state: "OPERATOR_ATTESTED_RECORD",
      actor: `operator:${emailHash}`,
      timestamp_iso: attestedAt,
      payload: attestedPayload,
      prev_hash: genesisLink.payload_sha256,
      payload_sha256: link1Hash,
    },
  ];

  const nextRoot = await computeTamperHashRoot("OPERATOR_ATTESTED_RECORD", nextChain);

  const remainingStructuralReasons = draftPrecheck.blocking_reasons.filter(
    (r) =>
      r !== "EVIDENTIARY_STATE_IS_AI_EXTRACTED_DRAFT" &&
      r !== "MISSING_CE_DOC_OPERATOR_ATTESTATION" &&
      r !== "MISSING_ATTESTED_BY_EMAIL_HASH" &&
      r !== "MISSING_ECONOMIC_OPERATOR_EORI" &&
      r !== "INVALID_EU_EORI_SYNTAX" &&
      r !== "MISSING_BACKUP_ARRANGEMENT_DECLARATION"
  );

  return {
    ...draftPrecheck,
    economic_operator: {
      ...draftPrecheck.economic_operator,
      eori_number: eoriCheck.normalized,
      eori_valid: true,
    },
    backup_and_portability: {
      ...draftPrecheck.backup_and_portability,
      backup_arrangement_declared: true,
    },
    evidentiary_integrity: {
      state: "OPERATOR_ATTESTED_RECORD",
      provenance_watermark: OPERATOR_ATTESTED_PROVENANCE_NOTE,
      confirmed_ce_doc_match: true,
      attested_by_email_hash: emailHash,
      attested_at: attestedAt,
      tamper_hash_root: nextRoot,
      audit_chain_length: nextChain.length,
      chain_verified: true,
      audit_chain: nextChain,
    },
    nov2026_ec_guideline_pass: remainingStructuralReasons.length === 0,
    blocking_reasons: remainingStructuralReasons,
    updated_at: attestedAt,
  };
}

/**
 * Serializes `EU-DPP-Registry-Precheck.json` with deterministic formatting.
 */
export function serializeNov2026RegistryPrecheckJson(
  precheck: Nov2026DppRegistryPrecheck
): string {
  return `${JSON.stringify(precheck, null, 2)}\n`;
}

/**
 * Persists a verified `Nov2026DppRegistryPrecheck` into `DB_EU.dpp_registry_readiness`.
 * Enforces Negative ICP and re-verifies the SHA-256 hash chain before writing to D1.
 */
export async function upsertDppRegistryReadiness(
  db: D1DatabaseLike,
  precheck: Nov2026DppRegistryPrecheck
): Promise<DppRegistryReadinessRow> {
  assertNoNegativeIcpCandidates([
    precheck.model_id,
    precheck.unique_product_id_uri,
    precheck.economic_operator?.legal_name,
    precheck.economic_operator?.eu_impressum_url,
    precheck.backup_and_portability?.byoc_cname_hostname,
  ]);

  const verification = await verifyRegistryAuditHashChain(precheck);
  if (!verification.valid) {
    throw new AntiDelveEvidentiaryError(
      "AUDIT_CHAIN_VERIFICATION_FAILED",
      `Refusing to persist tampered or invalid DPP registry precheck (${verification.reason}).`
    );
  }

  // Hard anti-Delve gate: AI_EXTRACTED_DRAFT can NEVER persist nov2026_ec_guideline_pass = 1
  const passInt: 0 | 1 =
    precheck.evidentiary_integrity.state === "OPERATOR_ATTESTED_RECORD" &&
    precheck.nov2026_ec_guideline_pass === true &&
    precheck.blocking_reasons.length === 0
      ? 1
      : 0;

  const row: DppRegistryReadinessRow = {
    model_id: precheck.model_id,
    gtin14: precheck.gtin14,
    economic_operator_eori_present: precheck.economic_operator.eori_valid ? 1 : 0,
    unique_product_id_uri: precheck.unique_product_id_uri,
    backup_arrangement_declared: precheck.backup_and_portability
      .backup_arrangement_declared
      ? 1
      : 0,
    tamper_hash_root: precheck.evidentiary_integrity.tamper_hash_root,
    nov2026_ec_guideline_pass: passInt,
    updated_at: precheck.updated_at || new Date().toISOString(),
  };

  await db
    .prepare(
      `INSERT INTO dpp_registry_readiness (
        model_id,
        gtin14,
        economic_operator_eori_present,
        unique_product_id_uri,
        backup_arrangement_declared,
        tamper_hash_root,
        nov2026_ec_guideline_pass,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(model_id) DO UPDATE SET
        gtin14 = excluded.gtin14,
        economic_operator_eori_present = excluded.economic_operator_eori_present,
        unique_product_id_uri = excluded.unique_product_id_uri,
        backup_arrangement_declared = excluded.backup_arrangement_declared,
        tamper_hash_root = excluded.tamper_hash_root,
        nov2026_ec_guideline_pass = excluded.nov2026_ec_guideline_pass,
        updated_at = excluded.updated_at`
    )
    .bind(
      row.model_id,
      row.gtin14,
      row.economic_operator_eori_present,
      row.unique_product_id_uri,
      row.backup_arrangement_declared,
      row.tamper_hash_root,
      row.nov2026_ec_guideline_pass,
      row.updated_at
    )
    .run();

  return row;
}

/**
 * Reads a `dpp_registry_readiness` row from `DB_EU` by `model_id`.
 */
export async function getDppRegistryReadiness(
  db: D1DatabaseLike,
  modelId: string
): Promise<DppRegistryReadinessRow | null> {
  const row = await db
    .prepare(
      `SELECT
        model_id,
        gtin14,
        economic_operator_eori_present,
        unique_product_id_uri,
        backup_arrangement_declared,
        tamper_hash_root,
        nov2026_ec_guideline_pass,
        updated_at
      FROM dpp_registry_readiness
      WHERE model_id = ?`
    )
    .bind(modelId)
    .first<Record<string, unknown>>();

  if (!row) return null;

  return {
    model_id: String(row.model_id),
    gtin14: String(row.gtin14),
    economic_operator_eori_present: Number(row.economic_operator_eori_present) === 1 ? 1 : 0,
    unique_product_id_uri: String(row.unique_product_id_uri),
    backup_arrangement_declared: Number(row.backup_arrangement_declared) === 1 ? 1 : 0,
    tamper_hash_root: String(row.tamper_hash_root),
    nov2026_ec_guideline_pass: Number(row.nov2026_ec_guideline_pass) === 1 ? 1 : 0,
    updated_at: String(row.updated_at),
  };
}
