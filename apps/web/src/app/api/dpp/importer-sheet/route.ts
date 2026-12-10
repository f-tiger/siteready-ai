import { WCAG_AUTOMATED_DISCLAIMER, auditWcagHtml } from "@siteready/core-audit";
import { escapeHtml, handleGs1PassportRequest } from "@/app/(dpp)/_lib/dpp-view";
import { buildGs1DigitalLinkPath, validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import { type DppModelRow, resolveDppEnv } from "@/lib/dpp/runtime";
import {
  buildCookieFreeDppHeaders,
  extractEffectiveRequestHost,
  verifyTenantHostForGtin,
} from "@/lib/dpp/tenant-host";

export const dynamic = "force-dynamic";

interface BilingualCheckItem {
  id:
    | "gs1_mod10_check_digit"
    | "jsonld_live_schema"
    | "gdpr_zero_cookie_headers"
    | "wcag_22_aa_semantic_structure";
  passed: boolean;
  title_en: string;
  title_de: string;
  summary_en: string;
  summary_de: string;
  evidence: Record<string, unknown>;
}

function renderImporterSheetHtml(report: {
  gtin14: string;
  gs1SamplePath: string;
  overallReady: boolean;
  generatedAt: string;
  regulatoryMode: string;
  passportStatus: string;
  euOperatorName: string;
  checks: BilingualCheckItem[];
  disclaimer: string;
}): string {
  const rowsHtml = report.checks
    .map((c) => {
      const badge = c.passed ? "PASS / BESTANDEN" : "FAIL / NICHT BESTANDEN";
      const badgeColor = c.passed ? "#065f46" : "#991b1b";
      const badgeBg = c.passed ? "#ecfdf5" : "#fef2f2";
      return `<tr>
        <td><strong>${escapeHtml(c.title_en)}</strong><br /><span lang="de" style="color:#334155;">${escapeHtml(c.title_de)}</span></td>
        <td><span style="display:inline-block;padding:4px 8px;border-radius:6px;font-weight:700;color:${badgeColor};background:${badgeBg};">${badge}</span></td>
        <td>${escapeHtml(c.summary_en)}<br /><span lang="de" style="color:#334155;">${escapeHtml(c.summary_de)}</span></td>
      </tr>`;
    })
    .join("");

  return [
    `<!DOCTYPE html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8" />`,
    `<meta name="viewport" content="width=device-width, initial-scale=1" />`,
    `<title>EU Battery DPP Importer Readiness Proof (${escapeHtml(report.gtin14)}) | EN / DE</title>`,
    `<style>`,
    `body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #ffffff; margin: 0; padding: 24px 16px; line-height: 1.5; }`,
    `.sheet { max-width: 960px; margin: 0 auto; }`,
    `a { min-height: 28px; min-width: 28px; display: inline-flex; align-items: center; color: #1e3a8a; font-weight: 600; }`,
    `a:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 2px; }`,
    `table { width: 100%; border-collapse: collapse; margin-top: 16px; }`,
    `th, td { border: 1px solid #cbd5e1; padding: 10px 12px; text-align: left; vertical-align: top; }`,
    `th { background: #f1f5f9; font-weight: 700; }`,
    `</style>`,
    `</head>`,
    `<body>`,
    `<div class="sheet">`,
    `<header>`,
    `<p style="font-weight:700;color:#1e3a8a;margin:0;">Regulation (EU) 2023/1542 · Importer &amp; Dealer Technical Readiness Sheet (EN / DE)</p>`,
    `<h1>GS1 GTIN-14 ${escapeHtml(report.gtin14)} — ${report.overallReady ? "READY / BEREIT" : "INCOMPLETE / UNVOLLSTÄNDIG"}</h1>`,
    `<p><strong>EU Economic Operator / EU-Wirtschaftsakteur:</strong> ${escapeHtml(report.euOperatorName)} · <strong>Mode:</strong> ${escapeHtml(report.regulatoryMode)} · <strong>Status:</strong> ${escapeHtml(report.passportStatus)}</p>`,
    `<p><strong>Canonical GS1 Digital Link:</strong> <a href="${escapeHtml(report.gs1SamplePath)}">${escapeHtml(report.gs1SamplePath)}</a></p>`,
    `</header>`,
    `<main>`,
    `<section aria-labelledby="readiness-checks-heading">`,
    `<h2 id="readiness-checks-heading">4-Point Technical Verification / 4-Punkte-Prüfnachweis</h2>`,
    `<table>`,
    `<caption>Importer Technical Readiness Checks (EN / DE)</caption>`,
    `<thead><tr><th scope="col">Criterion / Prüfkriterium</th><th scope="col">Result / Ergebnis</th><th scope="col">Verification Detail / Prüfbefund</th></tr></thead>`,
    `<tbody>${rowsHtml}</tbody>`,
    `</table>`,
    `</section>`,
    `</main>`,
    `<footer style="margin-top:24px;border-top:2px solid #cbd5e1;padding-top:16px;font-size:0.875rem;color:#334155;">`,
    `<p>${escapeHtml(report.disclaimer)}</p>`,
    `<p lang="de">Hinweis: Automatisierte DOM-Prüfungen decken ca. 35 % der maschinell prüfbaren WCAG-2.2-AA-Kriterien ab und stellen keine Rechtsberatung dar. SiteReady AI agiert ausschließlich als technischer Compliance-Compiler (Cloudflare EU-Central D1 weur / R2 eu).</p>`,
    `</footer>`,
    `</div>`,
    `</body>`,
    `</html>`,
  ].join("");
}

/**
 * Bilingual EN/DE Importer & Dealer Readiness Proof (`GET /api/dpp/importer-sheet?gtin=...&format=json|html`).
 * Verifies:
 * (a) GS1 Mod-10 check-digit pass
 * (b) JSON-LD live schema readiness
 * (c) Zero-cookie GDPR header check
 * (d) WCAG 2.2 AA semantic structure check
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const rawGtin = url.searchParams.get("gtin")?.trim() ?? "";
  const formatParam = url.searchParams.get("format")?.trim().toLowerCase();
  const acceptHeader = req.headers.get("accept") ?? "";
  const wantHtml =
    formatParam === "html" ||
    (!formatParam && acceptHeader.includes("text/html") && !acceptHeader.includes("application/json"));

  if (!rawGtin) {
    return new Response(
      JSON.stringify({
        error: "MISSING_GTIN",
        message_en: "Query parameter ?gtin= is required.",
        message_de: "Der Abfrageparameter ?gtin= ist erforderlich.",
      }),
      {
        status: 400,
        headers: buildCookieFreeDppHeaders({
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        }),
      }
    );
  }

  // (a) GS1 Mod-10 check-digit check
  const gtinCheck = validateAndNormalizeGtin(rawGtin);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    return new Response(
      JSON.stringify({
        overallReady: false,
        error: "INVALID_GS1_MOD10_GTIN",
        mod10Check: {
          passed: false,
          input: rawGtin,
          expectedCheckDigit: gtinCheck.expectedCheckDigit,
          actualCheckDigit: gtinCheck.actualCheckDigit,
          error: gtinCheck.error,
        },
        message_en: "GTIN failed official GS1 Modulo-10 check-digit verification.",
        message_de: "Die GTIN hat die offizielle GS1-Modulo-10-Prüfziffernprüfung nicht bestanden.",
      }),
      {
        status: 400,
        headers: buildCookieFreeDppHeaders({
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        }),
      }
    );
  }

  const env = await resolveDppEnv();
  const hostHeader = extractEffectiveRequestHost(req);
  const hostCheck = await verifyTenantHostForGtin(env.DB_EU, gtinCheck.gtin14, hostHeader);
  if (!hostCheck.allowed) {
    return new Response(
      JSON.stringify({
        error: "NOT_FOUND",
        reason: hostCheck.reason,
      }),
      {
        status: 404,
        headers: buildCookieFreeDppHeaders({
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        }),
      }
    );
  }

  const modelRow = await env.DB_EU.prepare(
    `SELECT m.*, t.eu_operator_name
     FROM dpp_models m
     JOIN dpp_tenants t ON t.tenant_id = m.tenant_id
     WHERE m.gtin14 = ?`
  )
    .bind(gtinCheck.gtin14)
    .first<DppModelRow & { eu_operator_name: string }>();

  if (!modelRow) {
    return new Response(JSON.stringify({ error: "GTIN_NOT_FOUND" }), {
      status: 404,
      headers: buildCookieFreeDppHeaders({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      }),
    });
  }

  const identifierType = modelRow.regulatory_mode === "BATCH_QR" ? "BATCH" : "SERIAL";
  const sampleId = identifierType === "BATCH" ? "BATCH-VERIFY-01" : "SN-VERIFY-01";
  const gs1SamplePath = buildGs1DigitalLinkPath({
    gtin: gtinCheck.gtin14,
    identifierType,
    identifierValue: sampleId,
  });

  const origin = `${url.protocol}//${hostHeader || url.host}`;

  // (b) Live JSON-LD content-negotiation verification
  const jsonLdReq = new Request(`${origin}${gs1SamplePath}`, {
    method: "GET",
    headers: {
      Host: hostHeader || url.host,
      Accept: "application/ld+json",
    },
  });
  const jsonLdRes = await handleGs1PassportRequest(
    jsonLdReq,
    {
      gtin: gtinCheck.gtin14,
      identifierType,
      identifierValue: sampleId,
    },
    env
  );
  const jsonLdContentType = jsonLdRes.headers.get("content-type") ?? "";
  let jsonLdDoc: Record<string, unknown> = {};
  let jsonLdParseOk = false;
  try {
    jsonLdDoc = (await jsonLdRes.json()) as Record<string, unknown>;
    jsonLdParseOk =
      jsonLdRes.status === 200 &&
      jsonLdContentType.includes("application/ld+json") &&
      Boolean(jsonLdDoc["@context"]) &&
      jsonLdDoc.gtin14 === gtinCheck.gtin14 &&
      !("legitimate_interest_fields" in jsonLdDoc) &&
      !("authority_fields" in jsonLdDoc);
  } catch {
    jsonLdParseOk = false;
  }

  // (c) & (d) Live HTML zero-cookie GDPR header check + WCAG 2.2 AA semantic structure check
  const htmlReq = new Request(`${origin}${gs1SamplePath}?lang=de`, {
    method: "GET",
    headers: {
      Host: hostHeader || url.host,
      Accept: "text/html",
      "Accept-Language": "de-DE,de;q=0.9,en;q=0.8",
    },
  });
  const htmlRes = await handleGs1PassportRequest(
    htmlReq,
    {
      gtin: gtinCheck.gtin14,
      identifierType,
      identifierValue: sampleId,
    },
    env
  );
  const renderedHtml = await htmlRes.text();
  const setCookieHeader = htmlRes.headers.get("set-cookie");
  const jsonLdSetCookie = jsonLdRes.headers.get("set-cookie");
  const cspHeader = htmlRes.headers.get("content-security-policy") ?? "";
  const nosniffHeader = htmlRes.headers.get("x-content-type-options") ?? "";
  const zeroTrackingScripts =
    !renderedHtml.toLowerCase().includes("googletagmanager") &&
    !renderedHtml.toLowerCase().includes("google-analytics") &&
    !renderedHtml.toLowerCase().includes("fonts.googleapis.com");

  const gdprPassed =
    setCookieHeader === null &&
    jsonLdSetCookie === null &&
    cspHeader.includes("default-src 'self'") &&
    cspHeader.includes("frame-ancestors 'none'") &&
    nosniffHeader.toLowerCase() === "nosniff" &&
    zeroTrackingScripts;

  const wcagAudit = auditWcagHtml(renderedHtml);
  const hasSemanticTags =
    renderedHtml.includes("<header") &&
    renderedHtml.includes("<main") &&
    renderedHtml.includes("<section") &&
    renderedHtml.includes("<footer") &&
    renderedHtml.includes('scope="col"') &&
    renderedHtml.includes(":focus-visible");

  const wcagPassed =
    wcagAudit.issueCounts.errors === 0 &&
    wcagAudit.passedChecks === wcagAudit.totalChecks &&
    hasSemanticTags;

  const checks: BilingualCheckItem[] = [
    {
      id: "gs1_mod10_check_digit",
      passed: true,
      title_en: "GS1 Digital Link & Modulo-10 Check Digit",
      title_de: "GS1 Digital Link & Modulo-10-Prüfziffer",
      summary_en: `Canonical GTIN-14 (${gtinCheck.gtin14}) passed GS1 Mod-10 check digit (${gtinCheck.actualCheckDigit}).`,
      summary_de: `Kanonische GTIN-14 (${gtinCheck.gtin14}) hat die GS1-Modulo-10-Prüfung bestanden (Prüfziffer ${gtinCheck.actualCheckDigit}).`,
      evidence: {
        gtin14: gtinCheck.gtin14,
        inputLength: gtinCheck.inputLength,
        checkDigit: gtinCheck.actualCheckDigit,
        canonicalGs1Path: gs1SamplePath,
      },
    },
    {
      id: "jsonld_live_schema",
      passed: jsonLdParseOk,
      title_en: "JSON-LD Machine-Readable Schema Readiness",
      title_de: "Maschinenlesbare JSON-LD-Schemabereitschaft",
      summary_en:
        "Accept: application/ld+json resolves valid GS1 + EU 2023/1542 JSON-LD with Tier 2/3 secrets redacted.",
      summary_de:
        "Accept: application/ld+json liefert gültiges GS1- & EU-2023/1542-JSON-LD ohne Preisgabe geschützter Stufe-2/3-Daten.",
      evidence: {
        httpStatus: jsonLdRes.status,
        contentType: jsonLdContentType,
        viewerTier: jsonLdDoc.viewer_tier ?? null,
        d1Jurisdiction: "weur",
        r2Jurisdiction: "eu",
      },
    },
    {
      id: "gdpr_zero_cookie_headers",
      passed: gdprPassed,
      title_en: "Zero-Cookie GDPR & Strict CSP Header Verification",
      title_de: "DSGVO-Cookie-Freiheit & strikte CSP-Sicherheitsheader",
      summary_en:
        "Zero Set-Cookie headers, zero GA4/Google Fonts beacons, strict CSP (frame-ancestors 'none') & nosniff active.",
      summary_de:
        "Keine Set-Cookie-Header, keine GA4-/Google-Fonts-Tracker, strikte CSP (frame-ancestors 'none') & nosniff aktiv.",
      evidence: {
        setCookie: setCookieHeader,
        contentSecurityPolicy: cspHeader,
        xContentTypeOptions: nosniffHeader,
        zeroThirdPartyTrackers: zeroTrackingScripts,
      },
    },
    {
      id: "wcag_22_aa_semantic_structure",
      passed: wcagPassed,
      title_en: "WCAG 2.2 AA Automated Semantic DOM Check",
      title_de: "Automatisierte semantische WCAG-2.2-AA-Strukturprüfung",
      summary_en: `Passed ${wcagAudit.passedChecks}/${wcagAudit.totalChecks} automated WCAG 2.2 AA DOM checks with semantic landmarks and <th scope="col">.`,
      summary_de: `${wcagAudit.passedChecks}/${wcagAudit.totalChecks} automatisierten WCAG-2.2-AA-DOM-Prüfungen bestanden inkl. semantischer Landmarks und <th scope="col">.`,
      evidence: {
        passedChecks: wcagAudit.passedChecks,
        totalChecks: wcagAudit.totalChecks,
        errors: wcagAudit.issueCounts.errors,
        warnings: wcagAudit.issueCounts.warnings,
        hasSemanticLandmarksAndFocusVisible: hasSemanticTags,
      },
    },
  ];

  const overallReady = checks.every((c) => c.passed);
  const generatedAt = new Date().toISOString();

  const reportPayload = {
    schema: "siteready-eu-dpp-importer-readiness-v1",
    bilingualLanguages: ["EN", "DE"],
    overallReady,
    generatedAt,
    gtin14: gtinCheck.gtin14,
    regulatoryMode: modelRow.regulatory_mode,
    passportStatus: modelRow.status,
    euOperatorName: modelRow.eu_operator_name,
    gs1SamplePath,
    checks,
    disclaimer: WCAG_AUTOMATED_DISCLAIMER,
  };

  if (wantHtml) {
    const html = renderImporterSheetHtml(reportPayload);
    return new Response(html, {
      status: 200,
      headers: buildCookieFreeDppHeaders({
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      }),
    });
  }

  return new Response(JSON.stringify(reportPayload, null, 2), {
    status: 200,
    headers: buildCookieFreeDppHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    }),
  });
}
