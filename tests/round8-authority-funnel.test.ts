import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

interface BridgeSurfaceEntry {
  id: string;
  upstream_path: string;
  mirror_path: string;
  mirror_mode: "full" | "excerpt";
  verbatim_substrings?: string[];
  sha256: string;
  ga4_id: string | null;
}

interface Round8AuthorityManifest {
  schema_version: string;
  generated_at: string;
  canonical_siteready_origin: string;
  required_agiscorecard_dofollow_targets: string[];
  required_getecoback_bridge_targets: string[];
  forbidden_negative_icp_tokens: string[];
  surfaces: BridgeSurfaceEntry[];
}

interface ParsedAnchor {
  href: string;
  rel: string;
  rawTag: string;
}

const SITEREADY_ROOT = path.resolve(__dirname, "..");
const BRIDGE_DIR = path.join(
  SITEREADY_ROOT,
  "bridges/round8-authority-funnel"
);
const MANIFEST_PATH = path.join(BRIDGE_DIR, "manifest.json");
const SIBLING_AGI_SITE_ROOT = path.resolve(SITEREADY_ROOT, "../agi-site");

const HAS_MOUNTED_AGI_SITE = fs.existsSync(
  path.join(
    SIBLING_AGI_SITE_ROOT,
    "sites/getecoback/site/eu-batteriepass-geprueft.html"
  )
);

function loadManifest(): Round8AuthorityManifest {
  expect(fs.existsSync(MANIFEST_PATH)).toBe(true);
  return JSON.parse(
    fs.readFileSync(MANIFEST_PATH, "utf8")
  ) as Round8AuthorityManifest;
}

function resolveAuthoritySurfaceContent(
  manifest: Round8AuthorityManifest,
  upstreamRelPath: string,
  options?: { forceStandaloneFallback?: boolean }
): { content: string; source: "agi-site" | "bridge-mirror" } {
  const entry = manifest.surfaces.find(
    (s) => s.upstream_path === upstreamRelPath
  );
  if (!entry) {
    throw new Error(`Missing manifest surface for ${upstreamRelPath}`);
  }

  const upstreamAbs = path.join(SIBLING_AGI_SITE_ROOT, entry.upstream_path);
  if (!options?.forceStandaloneFallback && fs.existsSync(upstreamAbs)) {
    return {
      content: fs.readFileSync(upstreamAbs, "utf8"),
      source: "agi-site",
    };
  }

  const mirrorAbs = path.join(BRIDGE_DIR, entry.mirror_path);
  expect(fs.existsSync(mirrorAbs)).toBe(true);
  return {
    content: fs.readFileSync(mirrorAbs, "utf8"),
    source: "bridge-mirror",
  };
}

function parseHtmlAnchors(html: string): ParsedAnchor[] {
  const anchors: ParsedAnchor[] = [];
  const anchorTagRe = /<a\b([^>]*)>/gi;
  let match: RegExpExecArray | null = null;
  while ((match = anchorTagRe.exec(html)) !== null) {
    const attrs = match[1];
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    if (!hrefMatch) continue;
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const href = (hrefMatch[1] ?? hrefMatch[2] ?? "").replace(/&amp;/g, "&");
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? "").toLowerCase();
    anchors.push({
      href,
      rel,
      rawTag: match[0],
    });
  }
  return anchors;
}

function expectDofollowAnchorToTarget(
  anchors: readonly ParsedAnchor[],
  expectedHref: string,
  contextLabel: string
): void {
  const matching = anchors.filter((a) => a.href === expectedHref);
  expect(
    matching.length,
    `Expected at least one <a href="${expectedHref}"> in ${contextLabel}`
  ).toBeGreaterThan(0);

  for (const anchor of matching) {
    const relTokens = anchor.rel.split(/\s+/).filter(Boolean);
    expect(
      relTokens.includes("nofollow"),
      `Expected dofollow link (no rel="nofollow") for ${expectedHref} in ${contextLabel}, got: ${anchor.rawTag}`
    ).toBe(false);
    expect(
      relTokens.includes("sponsored"),
      `Expected non-sponsored editorial authority link for ${expectedHref} in ${contextLabel}, got: ${anchor.rawTag}`
    ).toBe(false);
  }
}

function assertZeroNegativeIcpTokens(text: string, contextLabel: string): void {
  expect(text, `Forbidden token "思格" in ${contextLabel}`).not.toContain("思格");
  const wordGiantRe =
    /\b(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)\b/i;
  expect(
    wordGiantRe.test(text),
    `Forbidden Negative ICP enterprise brand matched in ${contextLabel}`
  ).toBe(false);
}

describe("Round-8 Track R8-3: Mother-Domain Crawl-Budget & Authority Funnel (agiscorecard.com + getecoback.com -> siteready.agiscorecard.com)", () => {
  const REQUIRED_SITEREADY_TARGETS = [
    "https://siteready.agiscorecard.com/eu-battery",
    "https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker",
    "https://siteready.agiscorecard.com/eu-battery/tools/bfsg-statement-generator",
    "https://siteready.agiscorecard.com/llms-full.txt",
    "https://siteready.agiscorecard.com/api/mcp",
  ] as const;

  it("maintains zero-drift parity between bridges/round8-authority-funnel/ snapshots and ../agi-site when mounted", () => {
    const manifest = loadManifest();
    expect(manifest.schema_version).toBe("round8-authority-funnel.v1");
    expect(manifest.surfaces.length).toBe(9);

    for (const surface of manifest.surfaces) {
      const mirrorAbs = path.join(BRIDGE_DIR, surface.mirror_path);
      expect(fs.existsSync(mirrorAbs)).toBe(true);
      const mirrorContent = fs.readFileSync(mirrorAbs, "utf8");
      const actualSha = crypto
        .createHash("sha256")
        .update(mirrorContent, "utf8")
        .digest("hex");
      expect(actualSha).toBe(surface.sha256);

      if (HAS_MOUNTED_AGI_SITE) {
        const upstreamAbs = path.join(
          SIBLING_AGI_SITE_ROOT,
          surface.upstream_path
        );
        expect(fs.existsSync(upstreamAbs)).toBe(true);
        const upstreamContent = fs.readFileSync(upstreamAbs, "utf8");

        if (surface.mirror_mode === "full") {
          expect(upstreamContent).toBe(mirrorContent);
        } else {
          expect(surface.verbatim_substrings?.length).toBeGreaterThanOrEqual(4);
          for (const snippet of surface.verbatim_substrings ?? []) {
            expect(upstreamContent).toContain(snippet);
          }
        }
      }
    }
  });

  for (const mode of ["auto-mounted-or-fallback", "standalone-ci-fallback"] as const) {
    const forceFallback = mode === "standalone-ci-fallback";

    it(`exposes dofollow SSR <a href> & Markdown authority links on agiscorecard.com (/ai-tools, /zh/ai-tools, /for-agents) with GA4 G-FZXLMBB5QB intact [${mode}]`, () => {
      const manifest = loadManifest();

      const agiHtmlPages = [
        "sites/agiscorecard/ai-tools.html",
        "sites/agiscorecard/zh/ai-tools.html",
        "sites/agiscorecard/for-agents.html",
      ] as const;

      for (const relPath of agiHtmlPages) {
        const resolved = resolveAuthoritySurfaceContent(manifest, relPath, {
          forceStandaloneFallback: forceFallback,
        });
        if (forceFallback) {
          expect(resolved.source).toBe("bridge-mirror");
        } else if (HAS_MOUNTED_AGI_SITE) {
          expect(resolved.source).toBe("agi-site");
        }

        const anchors = parseHtmlAnchors(resolved.content);
        for (const targetUrl of REQUIRED_SITEREADY_TARGETS) {
          expectDofollowAnchorToTarget(anchors, targetUrl, `${relPath} [${mode}]`);
        }

        // Mandatory GA4 preservation: G-FZXLMBB5QB intact and never replaced with another ID
        expect(resolved.content).toContain("G-FZXLMBB5QB");
        const allGaIds = new Set(
          resolved.content.match(/\bG-[A-Z0-9]{8,}\b/g) ?? []
        );
        expect([...allGaIds]).toEqual(["G-FZXLMBB5QB"]);

        // Honest ~35% automated WCAG 2.2 AA check disclaimer & zero Negative ICP enterprise endorsement
        expect(resolved.content).toContain("35%");
        assertZeroNegativeIcpTokens(resolved.content, `${relPath} [${mode}]`);
      }

      const agiMarkdownMirrors = [
        "sites/agiscorecard/ai-tools.md",
        "sites/agiscorecard/zh/ai-tools.md",
        "sites/agiscorecard/for-agents.md",
      ] as const;

      for (const mdPath of agiMarkdownMirrors) {
        const resolvedMd = resolveAuthoritySurfaceContent(manifest, mdPath, {
          forceStandaloneFallback: forceFallback,
        });
        for (const targetUrl of REQUIRED_SITEREADY_TARGETS) {
          expect(
            resolvedMd.content,
            `Expected Markdown link to ${targetUrl} in ${mdPath}`
          ).toContain(`(${targetUrl})`);
        }
        assertZeroNegativeIcpTokens(resolvedMd.content, `${mdPath} [${mode}]`);
      }
    });

    it(`exposes dofollow SSR topic bridge links on getecoback.com/ and /en/ with GA4 G-E2V0Q9SJ9V intact [${mode}]`, () => {
      const manifest = loadManifest();

      for (const ecoHome of [
        "sites/getecoback/site/index.html",
        "sites/getecoback/site/en/index.html",
      ] as const) {
        const resolved = resolveAuthoritySurfaceContent(manifest, ecoHome, {
          forceStandaloneFallback: forceFallback,
        });

        const bridgeMatch =
          /<!--EB_EU_BATTERIEPASS_BRIDGE-->([\s\S]*?)<!--\/EB_EU_BATTERIEPASS_BRIDGE-->/.exec(
            resolved.content
          );
        expect(
          bridgeMatch,
          `Missing EB_EU_BATTERIEPASS_BRIDGE marker in ${ecoHome}`
        ).not.toBeNull();

        const bridgeHtml = bridgeMatch![1];
        const bridgeAnchors = parseHtmlAnchors(bridgeHtml);

        // Verify both /eu-batteriepass-geprueft and /eu-batteriepass-geprueft.html plus SiteReady EU Battery & GS1 QR checker
        expectDofollowAnchorToTarget(
          bridgeAnchors,
          "/eu-batteriepass-geprueft",
          `${ecoHome} bridge [${mode}]`
        );
        expectDofollowAnchorToTarget(
          bridgeAnchors,
          "/eu-batteriepass-geprueft.html",
          `${ecoHome} bridge [${mode}]`
        );
        expectDofollowAnchorToTarget(
          bridgeAnchors,
          "https://siteready.agiscorecard.com/eu-battery",
          `${ecoHome} bridge [${mode}]`
        );
        expectDofollowAnchorToTarget(
          bridgeAnchors,
          "https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker",
          `${ecoHome} bridge [${mode}]`
        );

        assertZeroNegativeIcpTokens(bridgeHtml, `${ecoHome} bridge [${mode}]`);

        // Verify getecoback.com GA4 tag G-E2V0Q9SJ9V & shared consent.mjs loader
        expect(resolved.content).toContain("G-E2V0Q9SJ9V");
        expect(resolved.content).toContain('/analytics-assets/consent.mjs');
        expect(resolved.content).toContain('data-ga4-id="G-E2V0Q9SJ9V"');
        expect(resolved.content).toContain('data-ga4-host="getecoback.com"');
      }
    });

    it(`renders getecoback.com/eu-batteriepass-geprueft.html with Dataset + ItemList JSON-LD, <th scope="col">, 0,34 €/kWh neutral formula, GA4 G-E2V0Q9SJ9V, and 0 Negative ICP giant tokens [${mode}]`, () => {
      const manifest = loadManifest();
      const resolved = resolveAuthoritySurfaceContent(
        manifest,
        "sites/getecoback/site/eu-batteriepass-geprueft.html",
        { forceStandaloneFallback: forceFallback }
      );
      const html = resolved.content;

      // 1. GA4 & canonical verification
      expect(html).toContain(
        '<link rel="canonical" href="https://getecoback.com/eu-batteriepass-geprueft.html">'
      );
      expect(html).toContain("G-E2V0Q9SJ9V");
      expect(html).toContain('/analytics-assets/consent.mjs');
      expect(html).toContain('data-ga4-id="G-E2V0Q9SJ9V"');
      expect(html).toContain('data-ga4-host="getecoback.com"');
      const allGaIds = new Set(html.match(/\bG-[A-Z0-9]{8,}\b/g) ?? []);
      expect([...allGaIds]).toEqual(["G-E2V0Q9SJ9V"]);

      // 2. Semantic WCAG 2.2 AA table markup & 0,34 €/kWh sort-neutral payback formula disclosure
      expect(html).toContain("<table");
      expect(html).toContain('aria-label="Objektiver EUR/kWh-Vergleich');
      expect(html).toContain('<th scope="col">');
      expect(html).toContain("0,34 €/kWh");
      expect(html).toContain('data-dpp-sort-neutral="true"');
      expect(html).toContain("100 % Sortierneutralität");
      expect(html).toContain("~35 %");

      // 3. Dofollow canonical links to SiteReady AI EU Battery Hub, free checkers, llms-full.txt & /api/mcp
      const anchors = parseHtmlAnchors(html);
      for (const targetUrl of REQUIRED_SITEREADY_TARGETS) {
        expectDofollowAnchorToTarget(
          anchors,
          targetUrl,
          `eu-batteriepass-geprueft.html [${mode}]`
        );
      }

      // 4. Schema.org @graph Dataset + ItemList JSON-LD validation
      const ldMatch =
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i.exec(html);
      expect(ldMatch).not.toBeNull();
      const parsedLd = JSON.parse(ldMatch![1]) as {
        "@context": string;
        "@graph": Array<Record<string, unknown>>;
      };
      expect(parsedLd["@context"]).toBe("https://schema.org");
      expect(Array.isArray(parsedLd["@graph"])).toBe(true);

      const datasetNode = parsedLd["@graph"].find(
        (node) => node["@type"] === "Dataset"
      );
      const itemListNode = parsedLd["@graph"].find(
        (node) => node["@type"] === "ItemList"
      ) as
        | {
            itemListOrder?: string;
            numberOfItems?: number;
            itemListElement?: Array<Record<string, unknown>>;
          }
        | undefined;

      expect(datasetNode).toBeDefined();
      expect(datasetNode?.inLanguage).toBe("de-DE");
      expect(datasetNode?.isAccessibleForFree).toBe(true);
      expect(String(datasetNode?.isBasedOn)).toContain(
        "https://siteready.agiscorecard.com"
      );

      expect(itemListNode).toBeDefined();
      expect(itemListNode?.itemListOrder).toBe(
        "https://schema.org/ItemListOrderAscending"
      );
      expect(Number(itemListNode?.numberOfItems ?? 0)).toBeGreaterThanOrEqual(4);
      expect(itemListNode?.itemListElement?.length).toBe(
        itemListNode?.numberOfItems
      );

      // 5. Hard Negative ICP Enterprise Exclusion (0 giant tokens anywhere in HTML or JSON-LD)
      assertZeroNegativeIcpTokens(html, `eu-batteriepass-geprueft.html [${mode}]`);
    });
  }

  it("resolves /eu-batteriepass-geprueft -> 301 -> /eu-batteriepass-geprueft.html -> HTTP 200 through EcoBack edge worker when ../agi-site is mounted", async () => {
    if (!HAS_MOUNTED_AGI_SITE) {
      return;
    }

    const ecoSiteDir = path.join(SIBLING_AGI_SITE_ROOT, "sites/getecoback/site");
    const ecoWorkerPath = path.join(
      SIBLING_AGI_SITE_ROOT,
      "sites/getecoback/src/worker.js"
    );
    const workerMod = (await import(pathToFileURL(ecoWorkerPath).href)) as {
      default: {
        fetch: (
          req: Request,
          env: { ASSETS: { fetch: (r: Request) => Promise<Response> } },
          ctx: { waitUntil: () => void; passThroughOnException: () => void }
        ) => Promise<Response>;
      };
    };

    const env = {
      ASSETS: {
        async fetch(req: Request): Promise<Response> {
          const reqPath = decodeURIComponent(new URL(req.url).pathname);
          const absFile = path.join(ecoSiteDir, reqPath);
          if (
            reqPath.endsWith("/") ||
            !fs.existsSync(absFile) ||
            fs.statSync(absFile).isDirectory()
          ) {
            return new Response("not found", { status: 404 });
          }
          return new Response(fs.readFileSync(absFile), {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        },
      },
    };
    const ctx = {
      waitUntil() {},
      passThroughOnException() {},
    };

    const bareRes = await workerMod.default.fetch(
      new Request("https://getecoback.com/eu-batteriepass-geprueft", {
        headers: { "user-agent": "getecoback-ci", accept: "text/html" },
        redirect: "manual",
      }),
      env,
      ctx
    );
    expect(bareRes.status).toBe(301);
    expect(bareRes.headers.get("location")).toBe(
      "https://getecoback.com/eu-batteriepass-geprueft.html"
    );

    const htmlRes = await workerMod.default.fetch(
      new Request("https://getecoback.com/eu-batteriepass-geprueft.html", {
        headers: { "user-agent": "getecoback-ci", accept: "text/html" },
        redirect: "manual",
      }),
      env,
      ctx
    );
    expect(htmlRes.status).toBe(200);
    const body = await htmlRes.text();
    expect(body).toContain(
      "EU-Batterieverordnung 2027 (VO (EU) 2023/1542) &amp; BFSG Geprüfte Speicher-Marken"
    );
  });
});
