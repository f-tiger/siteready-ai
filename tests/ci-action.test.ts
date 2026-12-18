import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { UrlGuardError, WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import {
  buildGs1DigitalLinkPath,
  validateAndNormalizeGtin,
} from "@/lib/dpp/gs1";
import {
  parseCliArgs,
  runSiteReadyCliAudit,
  verifyDppGs1,
  verifyLlmsTxtV21,
} from "../tools/ci-action/run-siteready-action.mjs";

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>VoltBike GmbH — EU Store</title>
    <meta name="description" content="European commuter e-bikes and certified battery packs." />
  </head>
  <body>
    <nav aria-label="Main">
      <a href="/docs/specs">Battery Specifications</a>
      <a href="/pricing">Pricing Overview</a>
    </nav>
    <main>
      <h1>VoltBike Commuter Series</h1>
      <img src="/bike.jpg" alt="VoltBike step-through frame" />
      <form>
        <label for="email-input">Work Email</label>
        <input id="email-input" type="email" />
      </form>
    </main>
  </body>
</html>`;

const VALID_LLMS_TXT = `# VoltBike GmbH — EU Store
> European commuter e-bikes and certified battery packs.
Base URL: https://voltbike.example
## Documentation
- [Battery Specifications](/docs/specs)
## Product
- [Pricing Overview](/pricing)
`;

const PUBLIC_DNS = async () => [{ address: "93.184.216.34", family: 4 }];
const TMP_DIRS: string[] = [];

afterEach(() => {
  while (TMP_DIRS.length > 0) {
    const dir = TMP_DIRS.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SiteReady AI Reusable GitHub Action (siteready-audit)", () => {
  it("parses INPUT_* environment variables and CLI flags cleanly", () => {
    const parsed = parseCliArgs([], {
      INPUT_URL: "https://voltbike.example",
      INPUT_DPP_GTIN: "4006381333931",
      INPUT_DPP_SERIAL: "SN-2026-01",
      INPUT_REQUIRE_LLMS_TXT: "true",
      INPUT_FAIL_ON_WCAG_ERRORS: "true",
      INPUT_MAX_WCAG_ERRORS: "2",
    });
    expect(parsed.url).toBe("https://voltbike.example");
    expect(parsed.dppGtin).toBe("4006381333931");
    expect(parsed.dppSerial).toBe("SN-2026-01");
    expect(parsed.requireLlmsTxt).toBe(true);
    expect(parsed.failOnWcagErrors).toBe(true);
    expect(parsed.maxWcagErrors).toBe(2);
  });

  it("blocks localhost and private RFC1918 targets via SSRF url-guard", async () => {
    await expect(
      runSiteReadyCliAudit({ url: "http://localhost:3000" })
    ).rejects.toThrow(UrlGuardError);

    await expect(
      runSiteReadyCliAudit({ url: "http://169.254.169.254/latest/meta-data/" })
    ).rejects.toThrow(UrlGuardError);

    await expect(
      runSiteReadyCliAudit(
        { url: "https://internal.example" },
        {
          lookupFn: async () => [{ address: "10.0.1.5", family: 4 }],
        }
      )
    ).rejects.toThrow(UrlGuardError);
  });

  it("audits live HTML + valid Nov 2026 llms.txt v2.1 and emits deep-link Fix-Pack CTAs with ~35% disclaimer", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const target = String(input);
      if (target.endsWith("/llms.txt")) {
        return new Response(VALID_LLMS_TXT, {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      return new Response(SAMPLE_HTML, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    };

    const res = await runSiteReadyCliAudit(
      {
        url: "https://voltbike.example",
        requireLlmsTxt: true,
        failOnWcagErrors: true,
      },
      { fetchFn: mockFetch, lookupFn: PUBLIC_DNS }
    );

    expect(res.passed).toBe(true);
    expect(res.llmsLive.status).toBe("valid_v2_1");
    expect(res.llmsLive.linkCount).toBe(2);
    expect(res.outputs.wcag_errors).toBe("0");
    expect(res.outputs.report_url).toBe(
      "https://siteready.agiscorecard.com/ai-agent-readiness-checker?url=https%3A%2F%2Fvoltbike.example%2F&utm_source=github_action&utm_medium=ci_summary"
    );
    expect(res.outputs.bfsg_report_url).toContain(
      "https://siteready.agiscorecard.com/bfsg-accessibility-checker?url="
    );
    expect(res.summaryMarkdown).toContain(WCAG_AUTOMATED_DISCLAIMER);
    expect(res.summaryMarkdown).toContain("PASS");
  });

  it("fails closed on deprecated ## Optional in /llms.txt or missing HTML landmarks/alt", async () => {
    const invalidLlms = verifyLlmsTxtV21(
      `# VoltBike\n> Summary\nBase URL: https://voltbike.example\n## Optional\n- [Legal](/privacy)\n`,
      "https://voltbike.example"
    );
    expect(invalidLlms.valid).toBe(false);
    expect(invalidLlms.issues.join(" ")).toContain("## Optional");

    const brokenHtml = `<!DOCTYPE html><html><body><img src="/a.jpg"></body></html>`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-action-"));
    TMP_DIRS.push(dir);
    const fixturePath = path.join(dir, "broken.html");
    fs.writeFileSync(fixturePath, brokenHtml, "utf8");

    const res = await runSiteReadyCliAudit({
      url: "https://broken.example",
      htmlFile: fixturePath,
      failOnWcagErrors: true,
    });
    expect(res.passed).toBe(false);
    expect(Number(res.outputs.wcag_errors)).toBeGreaterThan(0);
    expect(res.failureReasons.join(" ")).toContain("fail_on_wcag_errors=true");
  });

  it("maintains exact Modulo-10 GTIN-14 & GS1 Set 82 parity with gs1.ts", () => {
    const gtin = "4006381333931";
    const serial = "BAT2026DE01";
    const appGtin = validateAndNormalizeGtin(gtin);
    const cliDpp = verifyDppGs1({ dppGtin: gtin, dppSerial: serial });

    expect(appGtin.valid).toBe(true);
    expect(cliDpp?.valid).toBe(true);
    expect(cliDpp?.gtin14).toBe(appGtin.gtin14);
    expect(cliDpp?.digitalLinkPath).toBe(
      buildGs1DigitalLinkPath({
        gtin: gtin,
        identifierType: "SERIAL",
        identifierValue: serial,
      })
    );

    // Reject bad check digit and non-Set-82 character
    expect(verifyDppGs1({ dppGtin: "4006381333932" })?.valid).toBe(false);
    expect(
      verifyDppGs1({ dppGtin: gtin, dppSerial: "BAD SERIAL WITH SPACE" })?.valid
    ).toBe(false);
  });
});
