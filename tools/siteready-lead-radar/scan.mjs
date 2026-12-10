#!/usr/bin/env node
/**
 * SiteReady Lead Radar Entrypoint (`siteready-ai/tools/siteready-lead-radar/scan.mjs`)
 *
 * Routes `--mode eu-energy` directly to `runEuEnergyRadar` (`eu-energy-runner.mjs`),
 * enforcing the deterministic Negative ICP Enterprise Exclusion Gate (<5ms) before
 * launching Playwright or JSDOM + axe-core WCAG 2.2 AA diagnostics.
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { runEuEnergyRadar } from "./eu-energy-runner.mjs";

export async function runScanCli(rawArgs = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: rawArgs,
    options: {
      mode: { type: "string", default: "eu-energy" },
      domain: { type: "string", default: "" },
      "fixture-smb": { type: "boolean", default: false },
      csv: { type: "string", default: "" },
      "dry-run": { type: "boolean", default: false },
      out: { type: "string", default: "" },
      "skipped-log": { type: "string", default: "" },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: false,
  });

  if (values.help) {
    process.stdout.write(
      [
        "Usage: node tools/siteready-lead-radar/scan.mjs --mode eu-energy [options]",
        "",
        "Options:",
        "  --mode eu-energy       Run Enterprise-Excluded EU SMB Energy & Battery DPP Radar",
        "  --domain <domain>      Target domain (enterprise denylist checked in <5ms first)",
        "  --fixture-smb          Run 3-Cut diagnostic against built-in German SMB E-bike/battery fixture",
        "  --csv <path>           Batch qualify & audit CSV targets",
        "  --dry-run              Fast offline pre-flight/fixture check without external R2 writes",
        "  --out <path>           Write JSON report to file instead of stdout",
        "",
      ].join("\n")
    );
    return null;
  }

  if (values.mode === "eu-energy") {
    return runEuEnergyRadar({
      mode: "eu-energy",
      domain: typeof values.domain === "string" && values.domain ? values.domain : undefined,
      fixtureSmb: Boolean(values["fixture-smb"]),
      csvPath: typeof values.csv === "string" && values.csv ? values.csv : undefined,
      dryRun: Boolean(values["dry-run"]),
      skippedLogPath:
        typeof values["skipped-log"] === "string" && values["skipped-log"]
          ? values["skipped-log"]
          : undefined,
    });
  }

  throw new Error(`Unsupported mode "${values.mode}". Supported in siteready-ai: --mode eu-energy`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runScanCli()
    .then((report) => {
      if (!report) return;
      const outIdx = process.argv.indexOf("--out");
      const outPath = outIdx !== -1 ? process.argv[outIdx + 1] : "";
      const serialized = `${JSON.stringify(report, null, 2)}\n`;
      if (outPath) {
        const resolved = path.resolve(outPath);
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, serialized, "utf8");
      } else {
        process.stdout.write(serialized);
      }
    })
    .catch((err) => {
      process.stderr.write(`SiteReady Lead Radar error: ${err?.message || err}\n`);
      process.exit(1);
    });
}
