#!/usr/bin/env node
/**
 * Round-8 Official MCP Registry Schema-Safe Keyless OIDC Auto-Publisher
 * (`tools/seo/publish-mcp-registry.mjs`)
 *
 * Enforces:
 * 1. Official 2026 MCP Registry schema limits (`name === "io.github.f-tiger/siteready-ai"`,
 *    `title.length <= 100`, `description.length <= 100`, `remotes[0].type === "streamable-http"`),
 *    plus cross-file ownership verification against `package.json` (`mcpName`) & `README.md` (`mcp-name`).
 * 2. Immutable Registry Version Collision Guard (`resolveImmutableRegistryVersionDecision`):
 *    auto-bumps patch semver (`1.1.0` -> `1.1.1`) when `localVersion` already exists in the
 *    MCP Registry and `toolsHash` changed; skips cleanly (`ALREADY_PUBLISHED`, exit `0`) when unchanged.
 * 3. Live Edge Pre-Flight Verification (`AGENTS.md` MCP release rule): probes `POST /api/mcp`
 *    `tools/list` on production before publishing to the official registry.
 * 4. Keyless GitHub OIDC (`mcp-publisher login github-oidc` + `mcp-publisher publish`), D1
 *    `mcp_registry_releases` persistence, and concise Telegram release notification, degrading
 *    cleanly to dry-run validation when unauthenticated locally.
 */

import { execFile as execFileCb } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFileCb);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "../..");

export const OFFICIAL_MCP_SERVER_NAME = "io.github.f-tiger/siteready-ai";
export const OFFICIAL_MCP_REGISTRY_V01_URL =
  "https://registry.modelcontextprotocol.io/v0.1/servers";
export const OFFICIAL_MCP_REGISTRY_V0_URL =
  "https://registry.modelcontextprotocol.io/v0/servers";

const DEFAULT_PROD_BASE_URL = "https://siteready.agiscorecard.com";
const PROBE_USER_AGENT = "FleetAnalyticsProbe/1.0 SiteReadyAI-McpRegistryPublisher/1.1";

const NEGATIVE_ICP_TOKEN_RE =
  /(?:^|[^a-z0-9])(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunshare|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)(?:$|[^a-z0-9])/i;

/**
 * Canonical remote MCP tool descriptors hashed to detect tool-surface changes
 * across immutable MCP Registry releases.
 */
const CANONICAL_REMOTE_MCP_TOOLS = Object.freeze([
  {
    name: "audit_site_readiness",
    required: ["url"],
    properties: ["url"],
  },
  {
    name: "preview_llms_txt",
    required: ["url"],
    properties: ["url"],
  },
  {
    name: "get_fix_pack_options",
    required: [],
    properties: ["url"],
  },
  {
    name: "search_verified_eu_energy_skus",
    required: [],
    properties: ["category", "min_capacity_kwh", "chemistry"],
  },
  {
    name: "verify_eu_battery_gs1_dpp",
    required: ["gtin"],
    properties: [
      "gtin",
      "battery_category",
      "capacity_kwh",
      "nominal_voltage_v",
      "is_lmt",
      "serial_or_batch",
      "brand_or_domain",
      "qr_size_mm",
      "cmyk_color",
    ],
  },
  {
    name: "generate_german_bfsg_accessibility_statement",
    required: ["domain_or_url"],
    properties: [
      "domain_or_url",
      "operator_name",
      "contact_email",
      "contact_url_or_phone",
      "service_description",
      "passed_automated_checks",
      "known_barriers",
      "audit_date_utc",
    ],
  },
  {
    name: "query_agentic_hardware_catalog",
    required: [],
    properties: [
      "sub_vertical",
      "category",
      "min_kwh",
      "max_kwh",
      "max_price_eur",
      "chemistry",
      "require_vde_4105",
      "require_verified_dpp",
      "tenant_or_domain",
      "brand_or_domain",
      "query",
    ],
  },
]);

function containsNegativeIcpToken(text) {
  const s = String(text || "");
  if (s.includes("\u601d\u683c")) return true;
  return NEGATIVE_ICP_TOKEN_RE.test(s.toLowerCase());
}

function canonicalizeValue(val) {
  if (Array.isArray(val)) {
    return val.map(canonicalizeValue);
  }
  if (val && typeof val === "object") {
    const sorted = {};
    for (const key of Object.keys(val).sort()) {
      sorted[key] = canonicalizeValue(val[key]);
    }
    return sorted;
  }
  return val;
}

/**
 * Computes a deterministic SHA-256 hex digest of an array of MCP tool definitions.
 */
export function computeMcpToolsSchemaHash(tools) {
  const list = Array.isArray(tools) ? [...tools] : [...CANONICAL_REMOTE_MCP_TOOLS];
  const sortedTools = list
    .map((t) => canonicalizeValue(t))
    .sort((a, b) => String(a?.name || "").localeCompare(String(b?.name || "")));
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(sortedTools), "utf8")
    .digest("hex");
}

/**
 * Increments the patch component of a strict `MAJOR.MINOR.PATCH` semantic version string.
 */
export function bumpPatchSemver(version) {
  const trimmed = String(version || "").trim();
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid semantic version "${trimmed}"; expected MAJOR.MINOR.PATCH.`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]) + 1;
  return `${major}.${minor}.${patch}`;
}

/**
 * Validates `server.json` against Official 2026 MCP Registry schema constraints
 * (`<= 100` character limits on `title` and `description`, `streamable-http` remote,
 * exact `io.github.f-tiger/siteready-ai` identifier, and Negative ICP cleanliness).
 */
export function validateOfficialServerJsonManifest(manifest, context = {}) {
  const errors = [];

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return {
      valid: false,
      errors: ["server.json manifest must be a JSON object."],
      name: null,
      version: null,
      titleLength: 0,
      descriptionLength: 0,
    };
  }

  const schemaUrl = typeof manifest.$schema === "string" ? manifest.$schema.trim() : "";
  if (!schemaUrl.startsWith("https://static.modelcontextprotocol.io/schemas/")) {
    errors.push(
      `$schema must reference https://static.modelcontextprotocol.io/schemas/... (got "${schemaUrl}").`
    );
  }

  const name = typeof manifest.name === "string" ? manifest.name.trim() : "";
  if (name !== OFFICIAL_MCP_SERVER_NAME) {
    errors.push(`name must equal "${OFFICIAL_MCP_SERVER_NAME}" (got "${name}").`);
  }

  const title = typeof manifest.title === "string" ? manifest.title : "";
  if (!title.trim()) {
    errors.push("title must be a non-empty string.");
  } else if (title.length > 100) {
    errors.push(`title exceeds Official MCP Registry 100-char limit (length=${title.length}).`);
  }

  const description = typeof manifest.description === "string" ? manifest.description : "";
  if (!description.trim()) {
    errors.push("description must be a non-empty string.");
  } else if (description.length > 100) {
    errors.push(
      `description exceeds Official MCP Registry 100-char limit (length=${description.length}).`
    );
  }

  const version = typeof manifest.version === "string" ? manifest.version.trim() : "";
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    errors.push(`version must be strict MAJOR.MINOR.PATCH semver (got "${version}").`);
  }

  const websiteUrl = typeof manifest.websiteUrl === "string" ? manifest.websiteUrl.trim() : "";
  if (!websiteUrl.startsWith("https://")) {
    errors.push(`websiteUrl must be an https:// URL (got "${websiteUrl}").`);
  }

  const repoUrl =
    manifest.repository && typeof manifest.repository === "object"
      ? String(manifest.repository.url || "").trim()
      : "";
  const repoSource =
    manifest.repository && typeof manifest.repository === "object"
      ? String(manifest.repository.source || "").trim()
      : "";
  if (repoUrl !== "https://github.com/f-tiger/siteready-ai" || repoSource !== "github") {
    errors.push(
      'repository must be { "url": "https://github.com/f-tiger/siteready-ai", "source": "github" }.'
    );
  }

  const remotes = Array.isArray(manifest.remotes) ? manifest.remotes : [];
  const primaryRemote = remotes[0];
  const remoteType =
    primaryRemote && typeof primaryRemote === "object"
      ? String(primaryRemote.type || "").trim()
      : "";
  const remoteUrl =
    primaryRemote && typeof primaryRemote === "object"
      ? String(primaryRemote.url || "").trim()
      : "";

  if (remotes.length === 0 || remoteType !== "streamable-http") {
    errors.push(
      `remotes[0].type must equal "streamable-http" (got "${remoteType || "missing"}").`
    );
  }
  if (!remoteUrl.startsWith("https://") || !remoteUrl.endsWith("/api/mcp")) {
    errors.push(`remotes[0].url must be an https://.../api/mcp endpoint (got "${remoteUrl}").`);
  }

  if (
    containsNegativeIcpToken(title) ||
    containsNegativeIcpToken(description) ||
    containsNegativeIcpToken(websiteUrl)
  ) {
    errors.push("server.json contains prohibited Negative ICP enterprise brand/domain tokens.");
  }

  if (context.packageJson && typeof context.packageJson === "object") {
    if (context.packageJson.mcpName !== OFFICIAL_MCP_SERVER_NAME) {
      errors.push(
        `package.json mcpName ("${context.packageJson.mcpName || ""}") does not match "${OFFICIAL_MCP_SERVER_NAME}".`
      );
    }
  }

  if (typeof context.readmeText === "string") {
    const markerRe = new RegExp(
      `mcp-name:\\s*${OFFICIAL_MCP_SERVER_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`
    );
    if (!markerRe.test(context.readmeText)) {
      errors.push(
        `README.md is missing required ownership comment <!-- mcp-name: ${OFFICIAL_MCP_SERVER_NAME} -->.`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    name,
    version,
    titleLength: title.length,
    descriptionLength: description.length,
    websiteUrl,
    remoteType,
    remoteUrl,
  };
}

/**
 * Resolves immutable MCP Registry version collisions:
 * - If `localVersion` is NOT in `publishedVersions`: `{ action: "PUBLISH_CURRENT", nextVersion: localVersion }`
 * - If `localVersion` IS in `publishedVersions` AND `localToolsHash === lastPublishedToolsHash`:
 *   `{ action: "ALREADY_PUBLISHED", nextVersion: localVersion }`
 * - If `localVersion` IS in `publishedVersions` AND tools hash changed (or unknown):
 *   auto-bumps patch semver (`1.1.0` -> `1.1.1` -> ...) until free of all `publishedVersions`.
 */
export function resolveImmutableRegistryVersionDecision(input = {}) {
  const localVersion = String(input.localVersion || "").trim();
  if (!/^\d+\.\d+\.\d+$/.test(localVersion)) {
    throw new Error(`Invalid localVersion "${localVersion}"; expected MAJOR.MINOR.PATCH.`);
  }

  const publishedVersions = Array.isArray(input.publishedVersions)
    ? input.publishedVersions.map((v) => String(v || "").trim()).filter(Boolean)
    : [];
  const publishedSet = new Set(publishedVersions);

  const localToolsHash =
    typeof input.localToolsHash === "string" && input.localToolsHash.trim()
      ? input.localToolsHash.trim()
      : null;
  const lastPublishedToolsHash =
    typeof input.lastPublishedToolsHash === "string" && input.lastPublishedToolsHash.trim()
      ? input.lastPublishedToolsHash.trim()
      : null;

  if (!publishedSet.has(localVersion)) {
    return {
      action: "PUBLISH_CURRENT",
      nextVersion: localVersion,
      localVersion,
      bumped: false,
      collisionDetected: false,
      toolsChanged: !lastPublishedToolsHash || localToolsHash !== lastPublishedToolsHash,
      reason: "local_version_not_yet_published",
    };
  }

  if (localToolsHash && lastPublishedToolsHash && localToolsHash === lastPublishedToolsHash) {
    return {
      action: "ALREADY_PUBLISHED",
      nextVersion: localVersion,
      localVersion,
      bumped: false,
      collisionDetected: true,
      toolsChanged: false,
      reason: "immutable_version_already_published_with_identical_tools_hash",
    };
  }

  let candidate = bumpPatchSemver(localVersion);
  while (publishedSet.has(candidate)) {
    candidate = bumpPatchSemver(candidate);
  }

  return {
    action: "BUMP_AND_PUBLISH",
    nextVersion: candidate,
    localVersion,
    bumped: true,
    collisionDetected: true,
    toolsChanged: true,
    reason: "immutable_version_collision_auto_bumped_patch",
  };
}

/**
 * Probes live `POST ${prodBaseUrl}/api/mcp` (`tools/list`) to verify production Edge
 * exposes the expected MCP tools before publishing to the official MCP Registry.
 */
export async function checkLiveProductionMcpEndpoint(options = {}) {
  const prodBaseUrl = String(options.prodBaseUrl || DEFAULT_PROD_BASE_URL)
    .trim()
    .replace(/\/+$/, "");
  const endpointUrl = `${prodBaseUrl}/api/mcp`;
  const fetchFn = options.fetchImpl || globalThis.fetch;
  const expectedTools = Array.isArray(options.expectedTools)
    ? options.expectedTools.map((t) => String(t).trim()).filter(Boolean)
    : [];

  try {
    const res = await fetchFn(endpointUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": PROBE_USER_AGENT,
        "x-probe": "1",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      }),
    });

    const status = Number(res?.status ?? 0);
    const bodyText = typeof res?.text === "function" ? await res.text() : "";
    let parsed = null;
    try {
      parsed = bodyText ? JSON.parse(bodyText) : await res?.json?.();
    } catch {
      parsed = null;
    }

    const rawTools = Array.isArray(parsed?.result?.tools) ? parsed.result.tools : [];
    const exposedTools = rawTools
      .map((t) => (t && typeof t.name === "string" ? t.name : null))
      .filter(Boolean);
    const exposedSet = new Set(exposedTools);
    const missingTools = expectedTools.filter((t) => !exposedSet.has(t));

    return {
      ok: status === 200 && exposedTools.length > 0 && missingTools.length === 0,
      status,
      endpointUrl,
      toolCount: exposedTools.length,
      exposedTools,
      missingTools,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      endpointUrl,
      toolCount: 0,
      exposedTools: [],
      missingTools: expectedTools,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function extractPublishedVersionsFromRegistryPayload(payload, targetServerName) {
  const versions = [];
  const rawList = Array.isArray(payload?.servers)
    ? payload.servers
    : Array.isArray(payload)
      ? payload
      : [];

  for (const entry of rawList) {
    if (!entry || typeof entry !== "object") continue;
    const serverObj =
      entry.server && typeof entry.server === "object" ? entry.server : entry;
    const name = typeof serverObj.name === "string" ? serverObj.name.trim() : "";
    const version = typeof serverObj.version === "string" ? serverObj.version.trim() : "";
    if (name === targetServerName && version) {
      versions.push(version);
    }
    if (Array.isArray(serverObj.versions)) {
      for (const v of serverObj.versions) {
        const verStr = typeof v === "string" ? v.trim() : String(v?.version || "").trim();
        if (name === targetServerName && verStr) {
          versions.push(verStr);
        }
      }
    }
  }

  return [...new Set(versions)];
}

async function queryOfficialMcpRegistryVersions(fetchFn, serverName = OFFICIAL_MCP_SERVER_NAME) {
  const queryParam = `search=${encodeURIComponent(serverName)}`;
  const candidateUrls = [
    `${OFFICIAL_MCP_REGISTRY_V01_URL}?${queryParam}`,
    `${OFFICIAL_MCP_REGISTRY_V0_URL}?${queryParam}`,
  ];

  let lastError = null;
  for (const url of candidateUrls) {
    try {
      const res = await fetchFn(url, {
        method: "GET",
        headers: {
          accept: "application/json",
          "user-agent": PROBE_USER_AGENT,
        },
      });
      const status = Number(res?.status ?? 0);
      if (status !== 200) {
        lastError = `HTTP ${status} from ${url}`;
        continue;
      }
      const text = typeof res.text === "function" ? await res.text() : "";
      const payload = text ? JSON.parse(text) : await res.json();
      const versions = extractPublishedVersionsFromRegistryPayload(payload, serverName);
      return {
        ok: true,
        registryUrlUsed: url,
        versions,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    registryUrlUsed: null,
    versions: [],
    error: lastError || "unreachable_registry",
  };
}

async function loadDbPublishedReleases(db, serverName) {
  if (!db || typeof db.prepare !== "function") {
    return { versions: [], lastPublishedToolsHash: null };
  }
  try {
    const res = await db
      .prepare(
        `SELECT version, tools_hash, registry_status, published_at
         FROM mcp_registry_releases
         WHERE server_name = ?
           AND registry_status IN ('PUBLISHED', 'ALREADY_PUBLISHED')
         ORDER BY published_at DESC`
      )
      .bind(serverName)
      .all();
    const rows = Array.isArray(res?.results) ? res.results : [];
    const versions = rows
      .map((r) => (typeof r.version === "string" ? r.version.trim() : ""))
      .filter(Boolean);
    const lastPublishedToolsHash =
      rows.length > 0 && typeof rows[0].tools_hash === "string"
        ? rows[0].tools_hash
        : null;
    return { versions, lastPublishedToolsHash };
  } catch {
    return { versions: [], lastPublishedToolsHash: null };
  }
}

async function upsertReleaseIntoDb(db, release) {
  await db
    .prepare(
      `INSERT INTO mcp_registry_releases (
         version,
         server_name,
         tools_hash,
         registry_status,
         published_at
       ) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(version) DO UPDATE SET
         server_name = excluded.server_name,
         tools_hash = excluded.tools_hash,
         registry_status = excluded.registry_status,
         published_at = excluded.published_at`
    )
    .bind(
      release.version,
      release.server_name,
      release.tools_hash,
      release.registry_status,
      release.published_at
    )
    .run();
}

async function locateOrDownloadMcpPublisher({
  env,
  execFn,
  fetchFn,
  explicitBin,
  allowDownload,
}) {
  const candidates = [
    explicitBin,
    env.MCP_PUBLISHER_BIN,
    "mcp-publisher",
    "/tmp/mcp-publisher",
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      await execFn(bin, ["--version"], { timeout: 5000 });
      return { available: true, binaryPath: bin, downloaded: false };
    } catch {
      // try next candidate
    }
  }

  if (!allowDownload) {
    return { available: false, binaryPath: null, downloaded: false };
  }

  const arch = os.arch() === "arm64" ? "arm64" : "amd64";
  const platform = os.platform() === "darwin" ? "darwin" : "linux";
  const tarballUrl = `https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_${platform}_${arch}.tar.gz`;
  const tmpDir = "/tmp/mcp-publisher-dl";
  const tarPath = path.join(tmpDir, "mcp-publisher.tar.gz");
  const targetBin = "/tmp/mcp-publisher";

  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    const res = await fetchFn(tarballUrl, {
      method: "GET",
      headers: { "user-agent": PROBE_USER_AGENT },
    });
    if (!res?.ok) {
      return {
        available: false,
        binaryPath: null,
        downloaded: false,
        error: `Failed to download ${tarballUrl} (HTTP ${res?.status ?? 0})`,
      };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(tarPath, buf);
    await execFn("tar", ["-xzf", tarPath, "-C", tmpDir], { timeout: 10000 });
    const extractedBin = path.join(tmpDir, "mcp-publisher");
    fs.copyFileSync(extractedBin, targetBin);
    fs.chmodSync(targetBin, 0o755);
    return { available: true, binaryPath: targetBin, downloaded: true };
  } catch (err) {
    return {
      available: false,
      binaryPath: null,
      downloaded: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * End-to-end Schema-Safe Official MCP Registry Release Orchestrator.
 */
export async function publishMcpRegistryRelease(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const checkSync = Boolean(options.checkSync);
  const env = options.env || process.env;
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const serverJsonPath = path.resolve(
    options.serverJsonPath || path.join(repoRoot, "server.json")
  );
  const packageJsonPath = path.resolve(
    options.packageJsonPath || path.join(repoRoot, "package.json")
  );
  const readmePath = path.resolve(options.readmePath || path.join(repoRoot, "README.md"));
  const prodBaseUrl = String(
    options.prodBaseUrl || env.PROD_BASE_URL || DEFAULT_PROD_BASE_URL
  )
    .trim()
    .replace(/\/+$/, "");

  const fetchFn = options.fetchImpl || globalThis.fetch;
  const execFn = options.execFileImpl || execFileAsync;
  const db = options.db || null;
  const nowIso = options.nowIso || new Date().toISOString();

  // 1. Load & validate local server.json + package.json + README.md invariants
  const manifest = options.manifest
    ? structuredClone(options.manifest)
    : JSON.parse(fs.readFileSync(serverJsonPath, "utf8"));
  const packageJson = options.packageJson
    ? options.packageJson
    : fs.existsSync(packageJsonPath)
      ? JSON.parse(fs.readFileSync(packageJsonPath, "utf8"))
      : null;
  const readmeText =
    typeof options.readmeText === "string"
      ? options.readmeText
      : fs.existsSync(readmePath)
        ? fs.readFileSync(readmePath, "utf8")
        : null;

  const manifestValidation = validateOfficialServerJsonManifest(manifest, {
    packageJson,
    readmeText,
  });

  if (!manifestValidation.valid) {
    return {
      ok: false,
      dryRun,
      checkSync,
      action: "MANIFEST_VALIDATION_FAILED",
      registryStatus: "MANIFEST_INVALID",
      manifestValidation,
      errors: manifestValidation.errors,
    };
  }

  const localVersion = manifest.version;
  const localToolsHash = computeMcpToolsSchemaHash(
    options.tools || CANONICAL_REMOTE_MCP_TOOLS
  );

  // 2. Gather historical releases from local D1 / SQLite adapter (if present)
  const dbHistory = await loadDbPublishedReleases(db, OFFICIAL_MCP_SERVER_NAME);

  // 3. Zero-network deterministic `--dry-run` path
  if (dryRun) {
    const publishedVersions = Array.isArray(options.publishedVersions)
      ? options.publishedVersions
      : dbHistory.versions;
    const lastPublishedToolsHash =
      options.lastPublishedToolsHash !== undefined
        ? options.lastPublishedToolsHash
        : dbHistory.lastPublishedToolsHash;

    const decision = resolveImmutableRegistryVersionDecision({
      localVersion,
      publishedVersions,
      localToolsHash,
      lastPublishedToolsHash,
    });

    const report = {
      ok: true,
      dryRun: true,
      checkSync,
      serverName: OFFICIAL_MCP_SERVER_NAME,
      localVersion,
      nextVersion: decision.nextVersion,
      action: decision.action,
      bumped: decision.bumped,
      toolsHash: localToolsHash,
      registryStatus: "DRY_RUN_VALIDATED",
      manifestValidation,
      decision,
      networkCalls: 0,
      nowIso,
    };

    if (options.outPath) {
      const resolvedOut = path.resolve(String(options.outPath));
      fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
      fs.writeFileSync(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    }

    return report;
  }

  // 4. Live Registry Version Query & Immutable Version Collision Decision
  const registryLookup = Array.isArray(options.publishedVersions)
    ? {
        ok: true,
        registryUrlUsed: "injected_override",
        versions: options.publishedVersions,
      }
    : await queryOfficialMcpRegistryVersions(fetchFn, OFFICIAL_MCP_SERVER_NAME);

  const combinedPublishedVersions = [
    ...new Set([...registryLookup.versions, ...dbHistory.versions]),
  ];
  const lastPublishedToolsHash =
    options.lastPublishedToolsHash !== undefined
      ? options.lastPublishedToolsHash
      : dbHistory.lastPublishedToolsHash;

  const decision = resolveImmutableRegistryVersionDecision({
    localVersion,
    publishedVersions: combinedPublishedVersions,
    localToolsHash,
    lastPublishedToolsHash,
  });

  // 5. Live Production `/api/mcp` Pre-Flight Verification (`AGENTS.md` rule)
  const expectedLiveTools = Array.isArray(options.expectedLiveTools)
    ? options.expectedLiveTools
    : [
        "audit_site_readiness",
        "preview_llms_txt",
        "get_fix_pack_options",
        "verify_eu_battery_gs1_dpp",
        "generate_german_bfsg_accessibility_statement",
      ];

  const liveEndpointCheck = await checkLiveProductionMcpEndpoint({
    prodBaseUrl,
    fetchImpl: fetchFn,
    expectedTools: expectedLiveTools,
  });

  if (checkSync) {
    return {
      ok: manifestValidation.valid && liveEndpointCheck.ok,
      dryRun: false,
      checkSync: true,
      serverName: OFFICIAL_MCP_SERVER_NAME,
      localVersion,
      nextVersion: decision.nextVersion,
      action: decision.action,
      bumped: decision.bumped,
      toolsHash: localToolsHash,
      registryLookup,
      liveEndpointCheck,
      manifestValidation,
      decision,
      nowIso,
    };
  }

  // 6. Short-circuit cleanly when identical immutable version + toolsHash is already live
  if (decision.action === "ALREADY_PUBLISHED") {
    const alreadyRelease = {
      version: decision.nextVersion,
      server_name: OFFICIAL_MCP_SERVER_NAME,
      tools_hash: localToolsHash,
      registry_status: "ALREADY_PUBLISHED",
      published_at: nowIso,
    };
    let persistence = { persisted: false, target: "none" };
    if (db) {
      await upsertReleaseIntoDb(db, alreadyRelease);
      persistence = { persisted: true, target: "local_db" };
    }
    return {
      ok: true,
      dryRun: false,
      checkSync: false,
      serverName: OFFICIAL_MCP_SERVER_NAME,
      localVersion,
      nextVersion: decision.nextVersion,
      action: "ALREADY_PUBLISHED",
      bumped: false,
      toolsHash: localToolsHash,
      registryStatus: "ALREADY_PUBLISHED",
      registryLookup,
      liveEndpointCheck,
      persistence,
      nowIso,
    };
  }

  // 7. Authentication Check — degrade cleanly to unauthenticated dry-run locally!
  const isGithubOidc = Boolean(
    (env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) ||
      options.authMode === "github-oidc"
  );
  const isPreAuthenticated = Boolean(
    options.authMode === "authenticated" || env.MCP_REGISTRY_TOKEN
  );

  if (!isGithubOidc && !isPreAuthenticated) {
    return {
      ok: true,
      dryRun: false,
      degradedToDryRun: true,
      serverName: OFFICIAL_MCP_SERVER_NAME,
      localVersion,
      nextVersion: decision.nextVersion,
      action: decision.action,
      bumped: decision.bumped,
      toolsHash: localToolsHash,
      registryStatus: "UNAUTHENTICATED_DRY_RUN",
      registryLookup,
      liveEndpointCheck,
      manifestValidation,
      decision,
      nowIso,
    };
  }

  // Enforce AGENTS.md pre-publish rule: live production Edge MUST expose expected tools before publishing
  if (!liveEndpointCheck.ok) {
    return {
      ok: false,
      dryRun: false,
      serverName: OFFICIAL_MCP_SERVER_NAME,
      localVersion,
      nextVersion: decision.nextVersion,
      action: "ABORTED_LIVE_ENDPOINT_PREFLIGHT",
      bumped: decision.bumped,
      toolsHash: localToolsHash,
      registryStatus: "LIVE_ENDPOINT_PREFLIGHT_FAILED",
      liveEndpointCheck,
      registryLookup,
      nowIso,
    };
  }

  // 8. Locate or download `mcp-publisher`, validate, OIDC login, and publish
  const publisherBin = await locateOrDownloadMcpPublisher({
    env,
    execFn,
    fetchFn,
    explicitBin: options.mcpPublisherBin,
    allowDownload: !options.execFileImpl,
  });

  if (!publisherBin.available || !publisherBin.binaryPath) {
    return {
      ok: false,
      dryRun: false,
      serverName: OFFICIAL_MCP_SERVER_NAME,
      localVersion,
      nextVersion: decision.nextVersion,
      action: "MCP_PUBLISHER_BINARY_MISSING",
      registryStatus: "PUBLISHER_BINARY_UNAVAILABLE",
      publisherBin,
      nowIso,
    };
  }

  const shouldWriteManifestBump =
    decision.bumped && options.writeServerJsonOnBump !== false && !options.manifest;
  if (shouldWriteManifestBump) {
    const bumpedManifest = { ...manifest, version: decision.nextVersion };
    fs.writeFileSync(
      serverJsonPath,
      `${JSON.stringify(bumpedManifest, null, 2)}\n`,
      "utf8"
    );
  }

  const cliSteps = [];
  try {
    await execFn(publisherBin.binaryPath, ["validate"], {
      cwd: repoRoot,
      timeout: 15000,
    });
    cliSteps.push("validate");
  } catch {
    // Older mcp-publisher builds validate inside `publish`; continue to login/publish
  }

  if (isGithubOidc) {
    await execFn(publisherBin.binaryPath, ["login", "github-oidc"], {
      cwd: repoRoot,
      timeout: 20000,
    });
    cliSteps.push("login:github-oidc");
  }

  await execFn(publisherBin.binaryPath, ["publish"], {
    cwd: repoRoot,
    timeout: 30000,
  });
  cliSteps.push("publish");

  const postPublishVerify = await queryOfficialMcpRegistryVersions(
    fetchFn,
    OFFICIAL_MCP_SERVER_NAME
  );

  // 9. Persist release row into `mcp_registry_releases` & send concise Telegram FYI
  const releaseRecord = {
    version: decision.nextVersion,
    server_name: OFFICIAL_MCP_SERVER_NAME,
    tools_hash: localToolsHash,
    registry_status: "PUBLISHED",
    published_at: nowIso,
  };

  let persistence = { persisted: false, target: "none" };
  if (db) {
    await upsertReleaseIntoDb(db, releaseRecord);
    persistence = { persisted: true, target: "local_db" };
  } else {
    const gtmAdminToken = String(env.GTM_ADMIN_TOKEN || "").trim();
    if (gtmAdminToken) {
      try {
        const telRes = await fetchFn(`${prodBaseUrl}/api/internal/gtm-telemetry`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${gtmAdminToken}`,
            "content-type": "application/json",
            "user-agent": PROBE_USER_AGENT,
          },
          body: JSON.stringify({
            action: "log_mcp_registry_release",
            release: releaseRecord,
          }),
        });
        persistence = {
          persisted: Boolean(telRes?.ok),
          target: "remote_gtm_telemetry",
          status: Number(telRes?.status ?? 0),
        };
      } catch (err) {
        persistence = {
          persisted: false,
          target: "remote_gtm_telemetry",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  let telegramSent = false;
  const botToken = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(env.TELEGRAM_CRO_CHAT_ID || env.TELEGRAM_CHAT_ID || "").trim();
  if (botToken && chatId) {
    const tgText = [
      `[SiteReady MCP Registry] Published ${OFFICIAL_MCP_SERVER_NAME}@${decision.nextVersion}`,
      `Action: ${decision.action} (toolsHash=${localToolsHash.slice(0, 12)})`,
      `Live tools verified: ${liveEndpointCheck.exposedTools.length}`,
      `Endpoint: ${prodBaseUrl}/api/mcp`,
    ].join("\n");
    try {
      const tgRes = await fetchFn(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: tgText,
            disable_web_page_preview: true,
          }),
        }
      );
      telegramSent = Boolean(tgRes?.ok);
    } catch {
      telegramSent = false;
    }
  }

  const finalReport = {
    ok: true,
    dryRun: false,
    checkSync: false,
    serverName: OFFICIAL_MCP_SERVER_NAME,
    localVersion,
    nextVersion: decision.nextVersion,
    action: decision.action,
    bumped: decision.bumped,
    toolsHash: localToolsHash,
    registryStatus: "PUBLISHED",
    cliSteps,
    verifiedInRegistry: postPublishVerify.versions.includes(decision.nextVersion),
    liveEndpointCheck,
    persistence,
    telegramSent,
    release: releaseRecord,
    nowIso,
  };

  if (options.outPath) {
    const resolvedOut = path.resolve(String(options.outPath));
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, `${JSON.stringify(finalReport, null, 2)}\n`, "utf8");
  }

  return finalReport;
}

function parseCliArgs(argv) {
  let dryRun = false;
  let checkSync = false;
  let outPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--check-sync") {
      checkSync = true;
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--out=")) {
      outPath = arg.slice("--out=".length);
    }
  }
  return { dryRun, checkSync, outPath };
}

async function main() {
  const { dryRun, checkSync, outPath } = parseCliArgs(process.argv.slice(2));
  const report = await publishMcpRegistryRelease({ dryRun, checkSync, outPath });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok) {
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch((err) => {
    console.error("[publish-mcp-registry] fatal:", err);
    process.exit(1);
  });
}
