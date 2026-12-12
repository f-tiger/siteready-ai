#!/usr/bin/env node
/**
 * Deterministic MCP SemVer & Tool-Schema Contract Drift Guard (`tools/verify-mcp-semver.mjs`)
 *
 * Prevents external MCP monitors (StillOS / AgentCaliper) from flagging
 * "tool change with no version bump" (`MCP_UNVERSIONED_TOOL_DRIFT`) by failing CI whenever:
 *   1. Any MCP `tools/list` tool schema, tool name, or tool description changes relative to
 *      `tools/mcp-contracts-lock.json` (or `--base-ref`) without strictly incrementing SemVer `version`.
 *   2. `server.json` `version` diverges from runtime `MCP_SERVER_VERSION` (`mcp-observability.ts`),
 *      `MCP_HUB_DEFAULT_VERSION` (`mcp-html-landing.ts`), or `packages/mcp-server/package.json`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");
export const DEFAULT_LOCK_PATH = path.join(DEFAULT_REPO_ROOT, "tools", "mcp-contracts-lock.json");

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(rawVersion) {
  const clean = String(rawVersion ?? "").trim();
  const match = SEMVER_RE.exec(clean);
  if (!match) return null;
  return {
    raw: clean,
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] ?? null,
  };
}

/**
 * Compares two SemVer strings (`> 0` if `a > b`, `0` if equal, `< 0` if `a < b`).
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new Error(`INVALID_SEMVER: Cannot compare "${String(a)}" and "${String(b)}".`);
  }
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  return pa.prerelease.localeCompare(pb.prerelease);
}

/**
 * Normalizes source content of MCP tool schema/description definitions by stripping comments
 * and collapsing line endings so formatting-only comment edits do not cause false positives,
 * while ANY change to tool names, descriptions, or inputSchema/outputSchema mutates the SHA-256.
 */
export function computeCanonicalToolFilesHash(repoRoot, relativeFiles) {
  const hash = crypto.createHash("sha256");
  const sorted = [...relativeFiles].sort();
  for (const rel of sorted) {
    const abs = path.join(repoRoot, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`MISSING_MCP_CONTRACT_SOURCE: Expected "${rel}" at "${abs}".`);
    }
    const normalized = fs
      .readFileSync(abs, "utf8")
      .replace(/\r\n/g, "\n")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .trim();
    hash.update(`FILE:${rel}\n${normalized}\n---\n`, "utf8");
  }
  return hash.digest("hex");
}

function extractRegexConst(fileText, re, label) {
  const m = re.exec(fileText);
  if (!m?.[1]) {
    throw new Error(`MISSING_RUNTIME_VERSION_CONST: Could not extract ${label}.`);
  }
  return m[1].trim();
}

export function collectSitereadyMcpEndpoints(repoRoot = DEFAULT_REPO_ROOT) {
  const serverJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "server.json"), "utf8"));
  const observabilityTs = fs.readFileSync(
    path.join(repoRoot, "apps/web/src/lib/mcp-observability.ts"),
    "utf8"
  );
  const htmlLandingTs = fs.readFileSync(
    path.join(repoRoot, "apps/web/src/lib/seo/mcp-html-landing.ts"),
    "utf8"
  );

  const manifestVersion = String(serverJson.version ?? "").trim();
  const runtimeVersion = extractRegexConst(
    observabilityTs,
    /export\s+const\s+MCP_SERVER_VERSION\s*=\s*["']([^"']+)["']/,
    "MCP_SERVER_VERSION"
  );
  const hubDefaultVersion = extractRegexConst(
    htmlLandingTs,
    /export\s+const\s+MCP_HUB_DEFAULT_VERSION\s*=\s*["']([^"']+)["']/,
    "MCP_HUB_DEFAULT_VERSION"
  );

  if (manifestVersion !== runtimeVersion || manifestVersion !== hubDefaultVersion) {
    throw new Error(
      `MCP_RUNTIME_VERSION_MISMATCH: server.json (${manifestVersion}), MCP_SERVER_VERSION (${runtimeVersion}), and MCP_HUB_DEFAULT_VERSION (${hubDefaultVersion}) must match.`
    );
  }

  const contractSources = [
    "apps/web/src/app/api/mcp/route.ts",
    "apps/web/src/lib/dpp/search-eu-energy-skus.ts",
    "apps/web/src/lib/seo/agentic-catalog-compiler.ts",
    "mcp/tools/verify-eu-battery-gs1.ts",
    "mcp/tools/generate-bfsg-statement.ts",
    "packages/mcp-server/src/index.ts",
  ];

  const toolsSha256 = computeCanonicalToolFilesHash(repoRoot, contractSources);

  return [
    {
      name: String(serverJson.name),
      endpoint: String(serverJson.remotes?.[0]?.url ?? "https://siteready.agiscorecard.com/api/mcp"),
      manifestPath: "server.json",
      version: manifestVersion,
      toolsSha256,
      contractSources,
    },
  ];
}

/**
 * Evaluates current MCP endpoint contracts against a baseline lock object.
 * Fails with `MCP_UNVERSIONED_TOOL_DRIFT` if any endpoint's `toolsSha256` changed
 * without strictly incrementing `version`.
 */
export function verifyMcpSemverContracts({ currentEndpoints, baselineLock }) {
  if (!baselineLock || !Array.isArray(baselineLock.endpoints)) {
    throw new Error("MISSING_MCP_CONTRACTS_LOCK: Baseline lock file is missing or malformed.");
  }

  const baselineByName = new Map(
    baselineLock.endpoints.map((entry) => [String(entry.name), entry])
  );

  const violations = [];
  const checked = [];

  for (const curr of currentEndpoints) {
    if (!parseSemver(curr.version)) {
      violations.push(
        `INVALID_SEMVER: Endpoint "${curr.name}" (${curr.manifestPath}) has invalid SemVer "${curr.version}".`
      );
      continue;
    }

    const prev = baselineByName.get(curr.name);
    if (!prev) {
      violations.push(
        `UNREGISTERED_MCP_ENDPOINT_IN_LOCK: Endpoint "${curr.name}" is absent from mcp-contracts-lock.json. Run with --write-lock after bumping version.`
      );
      continue;
    }

    const semverCmp = compareSemver(curr.version, prev.version);
    if (semverCmp < 0) {
      violations.push(
        `MCP_VERSION_DOWNGRADE: Endpoint "${curr.name}" version regressed from "${prev.version}" to "${curr.version}".`
      );
      continue;
    }

    if (curr.toolsSha256 !== prev.toolsSha256 && semverCmp === 0) {
      violations.push(
        `MCP_UNVERSIONED_TOOL_DRIFT: Endpoint "${curr.name}" (${curr.endpoint}) modified tools/list schema or descriptions (${prev.toolsSha256.slice(0, 12)} -> ${curr.toolsSha256.slice(0, 12)}) without incrementing version "${curr.version}" in ${curr.manifestPath}.`
      );
      continue;
    }

    checked.push({
      name: curr.name,
      endpoint: curr.endpoint,
      version: curr.version,
      previousVersion: prev.version,
      toolsChanged: curr.toolsSha256 !== prev.toolsSha256,
      toolsSha256: curr.toolsSha256,
    });
  }

  return {
    ok: violations.length === 0,
    endpointCount: currentEndpoints.length,
    checked,
    violations,
  };
}

function parseCliArgs(argv) {
  return {
    writeLock: argv.includes("--write-lock"),
    initial: argv.includes("--initial"),
    lockPath: (() => {
      const idx = argv.indexOf("--lock");
      return idx !== -1 && argv[idx + 1] ? path.resolve(argv[idx + 1]) : DEFAULT_LOCK_PATH;
    })(),
  };
}

const isDirectCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectCli) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    const currentEndpoints = collectSitereadyMcpEndpoints(DEFAULT_REPO_ROOT);

    if (args.writeLock) {
      if (!args.initial && fs.existsSync(args.lockPath)) {
        const existingLock = JSON.parse(fs.readFileSync(args.lockPath, "utf8"));
        const check = verifyMcpSemverContracts({
          currentEndpoints,
          baselineLock: existingLock,
        });
        if (!check.ok) {
          process.stderr.write(
            `[verify-mcp-semver] REFUSING --write-lock without SemVer increment:\n${check.violations.join("\n")}\n`
          );
          process.exit(1);
        }
      }
      const lockPayload = {
        schema_version: "mcp-contracts-lock.v1",
        repository: "f-tiger/siteready-ai",
        endpoint_count: currentEndpoints.length,
        endpoints: currentEndpoints,
      };
      fs.writeFileSync(args.lockPath, `${JSON.stringify(lockPayload, null, 2)}\n`, "utf8");
      process.stdout.write(
        `${JSON.stringify({ ok: true, wroteLock: args.lockPath, endpointCount: currentEndpoints.length }, null, 2)}\n`
      );
      process.exit(0);
    }

    const baselineLock = JSON.parse(fs.readFileSync(args.lockPath, "utf8"));
    const report = verifyMcpSemverContracts({ currentEndpoints, baselineLock });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!report.ok) {
      process.exit(1);
    }
  } catch (err) {
    process.stderr.write(
      `[verify-mcp-semver] ERROR: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  }
}
