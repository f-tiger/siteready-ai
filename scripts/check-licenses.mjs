import { execSync } from "node:child_process";

const ALLOWED_TOKENS = new Set([
  "MIT",
  "Apache-2.0",
  "ISC",
  "BSD",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "MPL-2.0",
  "CC0-1.0",
  "Unlicense",
  "BlueOak-1.0.0",
  "Python-2.0",
  "Zlib",
  "CC-BY-4.0",
]);

const FORBIDDEN_RE = /\b(A?GPL|LGPL|SSPL|EUPL)\b/i;

function isAllowedExpression(expr) {
  if (!expr || typeof expr !== "string") return false;
  if (FORBIDDEN_RE.test(expr)) return false;

  // Handle OR expressions: valid if at least one branch is fully allowed
  const orBranches = expr.replace(/[()]/g, "").split(/\s+OR\s+/i);
  for (const branch of orBranches) {
    const andTokens = branch
      .split(/\s+AND\s+/i)
      .map((s) => s.trim())
      .filter(Boolean);
    if (andTokens.length > 0 && andTokens.every((t) => ALLOWED_TOKENS.has(t))) {
      return true;
    }
  }
  return false;
}

const raw = execSync("pnpm licenses list --json", { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
const parsed = JSON.parse(raw);

const violations = [];
let totalPackages = 0;

for (const [licenseExpr, pkgs] of Object.entries(parsed)) {
  const pkgList = Array.isArray(pkgs) ? pkgs : [];
  totalPackages += pkgList.length;
  if (!isAllowedExpression(licenseExpr)) {
    for (const pkg of pkgList) {
      violations.push({
        name: pkg.name,
        versions: pkg.versions,
        license: licenseExpr,
      });
    }
  }
}

console.log(`Checked ${totalPackages} packages across ${Object.keys(parsed).length} license groups.`);
if (violations.length > 0) {
  console.error("Disallowed licenses detected:");
  console.error(JSON.stringify(violations, null, 2));
  process.exit(1);
}

console.log("License check passed: 0 GPL/AGPL packages, all licenses allowlisted.");
