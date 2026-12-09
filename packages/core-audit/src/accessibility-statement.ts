import type { SiteAuditReport, WcagRuleId } from "./types.js";

export interface AccessibilityStatementDoc {
  lang: "de" | "en";
  title: string;
  filenameHtml: string;
  filenameMarkdown: string;
  html: string;
  markdown: string;
}

export interface BilingualAccessibilityStatements {
  domain: string;
  origin: string;
  auditedDateUtc: string;
  standardReference: "BFSG § 14 / Directive (EU) 2019/882 (EAA) / EN 301 549 v4.1.1 / WCAG 2.2 AA";
  conformanceKey:
    | "partially_conformant_automated_passed"
    | "partially_conformant_remediation_pending";
  passedChecks: number;
  totalChecks: number;
  errorCount: number;
  warningCount: number;
  de: AccessibilityStatementDoc;
  en: AccessibilityStatementDoc;
}

const RULE_LABELS: Record<WcagRuleId, { de: string; en: string }> = {
  "html-lang": {
    de: "WCAG 3.1.1 Sprache der Seite (gültiges lang-Attribut auf <html>)",
    en: "WCAG 3.1.1 Language of Page (valid lang attribute on <html>)",
  },
  "img-alt": {
    de: "WCAG 1.1.1 Nicht-Text-Inhalte (Alternativtexte für informative Grafiken)",
    en: "WCAG 1.1.1 Non-text Content (alt attributes on informative images)",
  },
  "heading-hierarchy": {
    de: "WCAG 1.3.1 Info und Beziehungen (logische Überschriftenstruktur ohne Ebenensprünge)",
    en: "WCAG 1.3.1 Info and Relationships (logical heading hierarchy without skipped levels)",
  },
  "form-labels": {
    de: "WCAG 4.1.2 Name, Rolle, Wert (programmatisch verknüpfte Formularbeschriftungen)",
    en: "WCAG 4.1.2 Name, Role, Value (programmatically associated form control labels)",
  },
  "landmark-roles": {
    de: "WCAG 1.3.6 / 2.4.1 Seitenregionen (semantische Hauptregion <main>)",
    en: "WCAG 1.3.6 / 2.4.1 Landmark Regions (semantic primary <main> region)",
  },
  "link-text": {
    de: "WCAG 2.4.4 Linkzweck im Kontext (zugängliche Namen für alle Hyperlinks)",
    en: "WCAG 2.4.4 Link Purpose in Context (accessible names on all hyperlinks)",
  },
};

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeMdText(raw: string): string {
  return String(raw)
    .replace(/[\r\n]+/g, " ")
    .replace(/([[\]()#`<>])/g, "\\$1")
    .trim();
}

function extractDomain(report: SiteAuditReport): { domain: string; origin: string } {
  try {
    const parsed = new URL(report.origin || report.url);
    return {
      domain: parsed.hostname.toLowerCase(),
      origin: parsed.origin,
    };
  } catch {
    return {
      domain: "example.com",
      origin: "https://example.com",
    };
  }
}

function extractIsoDate(auditedAt: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(auditedAt || "").trim());
  return match ? match[1] : new Date().toISOString().slice(0, 10);
}

function renderStandaloneHtml(params: {
  lang: "de" | "en";
  title: string;
  bodyInnerHtml: string;
}): string {
  return [
    "<!DOCTYPE html>",
    `<html lang="${params.lang}">`,
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${escapeHtml(params.title)}</title>`,
    "  <style>",
    "    :root { color-scheme: light dark; }",
    "    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; line-height: 1.65; max-width: 780px; margin: 0 auto; padding: 2rem 1.25rem 3.5rem; color: #0f172a; background: #ffffff; }",
    "    @media (prefers-color-scheme: dark) { body { color: #e2e8f0; background: #090d16; } a { color: #93c5fd; } .notice { background: #111827; border-color: #334155; } code { background: #1e293b; } }",
    "    h1 { font-size: 1.85rem; line-height: 1.25; margin-bottom: 0.75rem; }",
    "    h2 { font-size: 1.25rem; margin-top: 2rem; margin-bottom: 0.6rem; }",
    "    p, ul { margin: 0.65rem 0; }",
    "    li { margin: 0.35rem 0; }",
    "    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; padding: 0.12rem 0.35rem; border-radius: 4px; background: #f1f5f9; }",
    "    .notice { padding: 1rem 1.15rem; border-radius: 10px; border: 1px solid #cbd5e1; background: #f8fafc; font-size: 0.94rem; margin: 1.25rem 0; }",
    "  </style>",
    "</head>",
    "<body>",
    "  <main>",
    params.bodyInnerHtml,
    "  </main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/**
 * Deterministically builds ready-to-publish German (BFSG § 14 / Barrierefreiheitserklärung)
 * and English (EU EAA Directive 2019/882) statutory accessibility statements aligned with
 * EN 301 549 v4.1.1 (2026-12-16) and WCAG 2.2 Level AA, preserving honest ~35% automated
 * DOM coverage disclosures without fabricating manual audit results.
 */
export function generateAccessibilityStatements(
  report: SiteAuditReport
): BilingualAccessibilityStatements {
  const { domain, origin } = extractDomain(report);
  const auditedDateUtc = extractIsoDate(report.auditedAt);
  const { passedChecks, totalChecks, issueCounts, ruleSummaries, issues } = report.wcag;
  const errorCount = issueCounts.errors;
  const warningCount = issueCounts.warnings;
  const hasAutomatedIssues = errorCount + warningCount > 0;
  const conformanceKey = hasAutomatedIssues
    ? "partially_conformant_remediation_pending"
    : "partially_conformant_automated_passed";

  const passedRules = ruleSummaries.filter((r) => r.passed);

  // ---------------- GERMAN (BFSG § 14 / EN 301 549 v4.1.1) ----------------
  const deTitle = `Erklärung zur Barrierefreiheit gemäß § 14 BFSG — ${domain}`;
  const deConformanceText = hasAutomatedIssues
    ? `Teilweise vereinbar mit den Anforderungen des Barrierefreiheitsstärkungsgesetzes (BFSG § 14 i. V. m. BFSGV), der harmonisierten europäischen Norm EN 301 549 v4.1.1 (Stand Dezember 2026) sowie den Web Content Accessibility Guidelines (WCAG) 2.2 Stufe AA (${passedChecks}/${totalChecks} automatisierte DOM-Prüfregeln bestanden; ${errorCount} Fehler und ${warningCount} Hinweise befinden sich in technischer Behebung).`
    : `Teilweise vereinbar / in abschließender manueller Prüfung gemäß § 14 BFSG i. V. m. BFSGV, EN 301 549 v4.1.1 (Stand Dezember 2026) und WCAG 2.2 Stufe AA (alle ${passedChecks}/${totalChecks} automatisierten DOM-Basisprüfungen ohne Fehler bestanden; ergänzende manuelle Prüfungen mit assistiven Technologien sind erforderlich).`;

  const dePassedMd =
    passedRules.length > 0
      ? passedRules
          .map((r) => `- **Bestanden**: ${ sanitizeMdText(RULE_LABELS[r.ruleId]?.de || r.wcagCriterion) }`)
          .join("\n")
      : "- Keine der 6 automatisierten DOM-Regeln wurde bisher vollständig ohne Befund abgeschlossen.";

  const deIssuesMd =
    issues.length > 0
      ? issues
          .map((iss) => {
            const sev = iss.severity === "error" ? "Fehler" : "Hinweis";
            const sel = iss.selectorHint ? ` (Selektor: \`${sanitizeMdText(iss.selectorHint)}\`)` : "";
            return `- **[${sev}] ${sanitizeMdText(iss.wcagCriterion)}** (\`${iss.ruleId}\`): ${sanitizeMdText(iss.message)}${sel}`;
          })
          .join("\n")
      : "- Bei der automatisierten DOM-Prüfung der Startseite wurden keine Verstöße in den 6 maschinell prüfbaren Kernregeln festgestellt. Nicht maschinell prüfbare Kriterien (z. B. vollständige Tastaturbedienbarkeit, Fokusreihenfolge, Farbkontraste in dynamischen Zuständen, Untertitel und Screenreader-Ausgabe) bedürfen weiterhin einer manuellen Überprüfung.";

  const deMarkdown = [
    `# ${sanitizeMdText(deTitle)}`,
    "",
    `Diese Erklärung zur Barrierefreiheit gilt für das digitale Angebot unter **${sanitizeMdText(origin)}** (\`${sanitizeMdText(domain)}\`) gemäß **§ 14 Barrierefreiheitsstärkungsgesetz (BFSG)** in Verbindung mit Anlage 3 BFSG, der Richtlinie (EU) 2019/882 (European Accessibility Act) sowie der Norm **EN 301 549 v4.1.1** und **WCAG 2.2 Konformitätsstufe AA**.`,
    "",
    "## 1. Allgemeine Beschreibung der Dienstleistung",
    "",
    `Über ${sanitizeMdText(origin)} stellt **[Name / Rechtsform des Anbieters eintragen]** digitale Informationen und elektronische Dienstleistungen im Webbrowser bereit. Die Benutzeroberfläche ist auf die Nutzung mit gängigen Browsern, Tastatursteuerung und unterstützenden Technologien (Screenreadern) ausgelegt.`,
    "",
    "## 2. Stand der Vereinbarkeit mit den Anforderungen",
    "",
    deConformanceText,
    "",
    "### Bestandene automatisierte WCAG 2.2 AA DOM-Prüfungen",
    "",
    dePassedMd,
    "",
    "### Bekannte Barrieren und geplante Behebung",
    "",
    deIssuesMd,
    "",
    "## 3. Erstellung dieser Erklärung und Methodikhinweis (~35 % Abdeckung)",
    "",
    `- **Datum der automatisierten DOM-Prüfung (UTC)**: \`${auditedDateUtc}\``,
    `- **Prüfwerkzeug**: Deterministische statische DOM-Analyse (SiteReady AI Core Audit — WCAG 2.2 AA / EN 301 549 v4.1.1 Zuordnung)`,
    "- **Wichtiger Hinweis zum Prüfumfang (keine Rechtsberatung)**: Automatisierte DOM-Prüfungen decken technisch nur **ca. 35 %** der maschinell testbaren WCAG-2.2-AA-Erfolgskriterien ab. Sie ersetzen keine manuelle Prüfung mit Screenreadern (NVDA, VoiceOver, JAWS), reiner Tastaturnavigation sowie keine juristische Einzelfallprüfung nach dem BFSG.",
    "",
    "## 4. Feedback und Kontaktangaben",
    "",
    "Sind Ihnen Mängel beim barrierefreien Zugang zu Inhalten auf unserer Website aufgefallen? Bitte kontaktieren Sie uns:",
    "",
    "- **Verantwortliche Stelle**: `[Unternehmensname und Anschrift eintragen]`",
    `- **E-Mail für Barrierefreiheit**: \`barrierefreiheit@${sanitizeMdText(domain)}\``,
    "- **Kontaktformular / Telefon**: `[Link oder Telefonnummer eintragen]`",
    "",
    "## 5. Marktüberwachungsbehörde und Durchsetzungsverfahren",
    "",
    "Zuständige Marktüberwachungsbehörde nach dem Barrierefreiheitsstärkungsgesetz (§§ 14, 28 BFSG) in Deutschland ist:",
    "",
    "- **Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF)**",
    "- Sitz: Magdeburg, Sachsen-Anhalt (Postanschrift / Kontakt über das Ministerium für Arbeit, Soziales, Gesundheit und Gleichstellung des Landes Sachsen-Anhalt bzw. das offizielle MLBF-Portal).",
    "- Bei Streitigkeiten nach dem Behindertengleichstellungsgesetz (soweit anwendbar) besteht zudem die Möglichkeit eines Schlichtungsverfahrens bei der **Schlichtungsstelle nach § 16 BGG** (`https://www.schlichtungsstelle-bgg.de`).",
    "",
  ].join("\n");

  const dePassedHtml =
    passedRules.length > 0
      ? `    <ul>\n${passedRules
          .map(
            (r) =>
              `      <li><strong>Bestanden:</strong> ${escapeHtml(RULE_LABELS[r.ruleId]?.de || r.wcagCriterion)}</li>`
          )
          .join("\n")}\n    </ul>`
      : "    <p>Keine der 6 automatisierten DOM-Regeln wurde bisher vollständig ohne Befund abgeschlossen.</p>";

  const deIssuesHtml =
    issues.length > 0
      ? `    <ul>\n${issues
          .map((iss) => {
            const sev = iss.severity === "error" ? "Fehler" : "Hinweis";
            const sel = iss.selectorHint
              ? ` (Selektor: <code>${escapeHtml(iss.selectorHint)}</code>)`
              : "";
            return `      <li><strong>[${sev}] ${escapeHtml(iss.wcagCriterion)}</strong> (<code>${escapeHtml(iss.ruleId)}</code>): ${escapeHtml(iss.message)}${sel}</li>`;
          })
          .join("\n")}\n    </ul>`
      : "    <p>Bei der automatisierten DOM-Prüfung wurden keine Verstöße in den 6 maschinell prüfbaren Kernregeln festgestellt. Nicht maschinell prüfbare Kriterien (Tastaturfokus, dynamische Kontraste, Screenreader-Interaktion) bedürfen weiterhin manueller Prüfung.</p>";

  const deHtml = renderStandaloneHtml({
    lang: "de",
    title: deTitle,
    bodyInnerHtml: [
      `    <h1>${escapeHtml(deTitle)}</h1>`,
      `    <p>Diese Erklärung zur Barrierefreiheit gilt für das digitale Angebot unter <a href="${escapeHtml(origin)}">${escapeHtml(origin)}</a> (<code>${escapeHtml(domain)}</code>) gemäß <strong>§ 14 Barrierefreiheitsstärkungsgesetz (BFSG)</strong> i. V. m. Anlage 3 BFSG, Richtlinie (EU) 2019/882 (EAA), <strong>EN 301 549 v4.1.1</strong> und <strong>WCAG 2.2 Stufe AA</strong>.</p>`,
      "    <h2>1. Allgemeine Beschreibung der Dienstleistung</h2>",
      `    <p>Über ${escapeHtml(origin)} stellt <strong>[Name / Rechtsform des Anbieters eintragen]</strong> digitale Informationen und elektronische Dienstleistungen im Webbrowser bereit. Die Oberfläche ist auf die Nutzung mit modernen Browsern, Tastatursteuerung und assistiven Technologien ausgelegt.</p>`,
      "    <h2>2. Stand der Vereinbarkeit mit den Anforderungen</h2>",
      `    <p>${escapeHtml(deConformanceText)}</p>`,
      "    <h3>Bestandene automatisierte WCAG 2.2 AA DOM-Prüfungen</h3>",
      dePassedHtml,
      "    <h3>Bekannte Barrieren und geplante Behebung</h3>",
      deIssuesHtml,
      '    <div class="notice">',
      "      <strong>3. Erstellung dieser Erklärung &amp; Methodikhinweis (~35 % Abdeckung):</strong>",
      `      <p>Automatisierte DOM-Prüfung durchgeführt am <code>${escapeHtml(auditedDateUtc)}</code> (UTC) mit SiteReady AI Core Audit. Automatisierte DOM-Checks decken technisch ca. <strong>35 %</strong> der maschinell testbaren WCAG-2.2-AA-Regeln ab, stellen keine Rechtsberatung dar und ersetzen keine manuelle Prüfung mit Screenreadern und Tastatur nach EN 301 549 v4.1.1.</p>`,
      "    </div>",
      "    <h2>4. Feedback und Kontaktangaben</h2>",
      "    <p>Wenn Ihnen Barrieren auf unserer Website auffallen, melden Sie diese bitte an:</p>",
      "    <ul>",
      "      <li><strong>Verantwortliche Stelle:</strong> <code>[Unternehmensname und Anschrift eintragen]</code></li>",
      `      <li><strong>E-Mail:</strong> <a href="mailto:barrierefreiheit@${escapeHtml(domain)}">barrierefreiheit@${escapeHtml(domain)}</a></li>`,
      "      <li><strong>Telefon / Formular:</strong> <code>[Kontaktweg eintragen]</code></li>",
      "    </ul>",
      "    <h2>5. Zuständige Marktüberwachungsbehörde</h2>",
      "    <p>Zuständige Behörde nach §§ 14, 28 BFSG in Deutschland ist die <strong>Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF)</strong> mit Sitz in Magdeburg (Sachsen-Anhalt). Soweit anwendbar, kann zudem die Schlichtungsstelle nach § 16 BGG kontaktiert werden.</p>",
    ].join("\n"),
  });

  // ---------------- ENGLISH (EAA Directive 2019/882 / EN 301 549 v4.1.1) ----------------
  const enTitle = `EAA & BFSG § 14 Accessibility Statement — ${domain}`;
  const enConformanceText = hasAutomatedIssues
    ? `Partially conformant with Directive (EU) 2019/882 (European Accessibility Act), German BFSG § 14, harmonized standard EN 301 549 v4.1.1 (December 2026), and WCAG 2.2 Level AA (${passedChecks}/${totalChecks} automated DOM checks passed; ${errorCount} error(s) and ${warningCount} warning(s) identified for engineering remediation).`
    : `Partially conformant / pending manual assistive-technology verification under Directive (EU) 2019/882 (EAA), German BFSG § 14, EN 301 549 v4.1.1 (December 2026), and WCAG 2.2 Level AA (all ${passedChecks}/${totalChecks} automated baseline DOM checks passed with 0 errors; manual verification for non-machine-testable criteria remains required).`;

  const enPassedMd =
    passedRules.length > 0
      ? passedRules
          .map((r) => `- **Passed**: ${sanitizeMdText(RULE_LABELS[r.ruleId]?.en || r.wcagCriterion)}`)
          .join("\n")
      : "- None of the 6 automated baseline DOM checks passed without findings yet.";

  const enIssuesMd =
    issues.length > 0
      ? issues
          .map((iss) => {
            const sev = iss.severity.toUpperCase();
            const sel = iss.selectorHint ? ` (Selector: \`${sanitizeMdText(iss.selectorHint)}\`)` : "";
            return `- **[${sev}] ${sanitizeMdText(iss.wcagCriterion)}** (\`${iss.ruleId}\`): ${sanitizeMdText(iss.message)}${sel}`;
          })
          .join("\n")
      : "- Zero violations were detected across the 6 automated DOM rules on the audited page. Criteria requiring human judgment (keyboard trap testing, focus order, dynamic color contrast, captions, and live screen-reader announcements) still require manual review.";

  const enMarkdown = [
    `# ${sanitizeMdText(enTitle)}`,
    "",
    `This Accessibility Statement applies to the digital service published at **${sanitizeMdText(origin)}** (\`${sanitizeMdText(domain)}\`), prepared in accordance with **Directive (EU) 2019/882 (European Accessibility Act — EAA)**, **German BFSG § 14** (Annex 3), **EN 301 549 v4.1.1**, and **WCAG 2.2 Level AA**.`,
    "",
    "## 1. General Service Description",
    "",
    `At ${sanitizeMdText(origin)}, **[Insert Legal Entity / Service Provider Name]** provides web-based digital content and electronic services designed to operate with standards-compliant browsers, keyboard navigation, and assistive technologies.`,
    "",
    "## 2. Conformance Status",
    "",
    enConformanceText,
    "",
    "### Passed Automated WCAG 2.2 AA DOM Checks",
    "",
    enPassedMd,
    "",
    "### Known Non-Accessible Content & Remediation Scope",
    "",
    enIssuesMd,
    "",
    "## 3. Preparation Date & Methodology Scope (~35% Coverage Disclaimer)",
    "",
    `- **Automated DOM Audit Date (UTC)**: \`${auditedDateUtc}\``,
    "- **Evaluation Method**: Deterministic static DOM inspection (SiteReady AI Core Audit mapped to WCAG 2.2 AA & EN 301 549 v4.1.1 Clause 9)",
    "- **Scope & Legal Disclaimer**: Automated DOM checks cover approximately **~35%** of machine-testable WCAG 2.2 AA rules. This document is not legal advice and must be supplemented with manual keyboard, contrast, and assistive-technology (NVDA, VoiceOver, JAWS) testing.",
    "",
    "## 4. Feedback & Accessibility Contact",
    "",
    "If you encounter accessibility barriers on this website or require content in an accessible alternative format, please contact us:",
    "",
    "- **Service Provider**: `[Insert Company Name & Postal Address]`",
    `- **Accessibility Email**: \`accessibility@${sanitizeMdText(domain)}\``,
    "- **Support Form / Phone**: `[Insert Contact URL or Phone Number]`",
    "",
    "## 5. Market Surveillance & Enforcement Procedure",
    "",
    "If you do not receive a satisfactory response within a reasonable period, you may contact the competent national EAA market surveillance authority. For services offered in Germany under BFSG §§ 14, 28:",
    "",
    "- **Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF)** — Magdeburg, Saxony-Anhalt, Germany.",
    "- Where applicable in your EU Member State, you may also notify your national EAA enforcement or consumer conciliation body.",
    "",
  ].join("\n");

  const enPassedHtml =
    passedRules.length > 0
      ? `    <ul>\n${passedRules
          .map(
            (r) =>
              `      <li><strong>Passed:</strong> ${escapeHtml(RULE_LABELS[r.ruleId]?.en || r.wcagCriterion)}</li>`
          )
          .join("\n")}\n    </ul>`
      : "    <p>None of the 6 automated baseline DOM checks passed without findings yet.</p>";

  const enIssuesHtml =
    issues.length > 0
      ? `    <ul>\n${issues
          .map((iss) => {
            const sev = iss.severity.toUpperCase();
            const sel = iss.selectorHint
              ? ` (Selector: <code>${escapeHtml(iss.selectorHint)}</code>)`
              : "";
            return `      <li><strong>[${sev}] ${escapeHtml(iss.wcagCriterion)}</strong> (<code>${escapeHtml(iss.ruleId)}</code>): ${escapeHtml(iss.message)}${sel}</li>`;
          })
          .join("\n")}\n    </ul>`
      : "    <p>Zero violations were detected across the 6 automated DOM rules on the audited page. Non-machine-testable criteria (keyboard focus order, dynamic contrast, screen-reader announcements) still require manual review.</p>";

  const enHtml = renderStandaloneHtml({
    lang: "en",
    title: enTitle,
    bodyInnerHtml: [
      `    <h1>${escapeHtml(enTitle)}</h1>`,
      `    <p>This Accessibility Statement applies to <a href="${escapeHtml(origin)}">${escapeHtml(origin)}</a> (<code>${escapeHtml(domain)}</code>), prepared in alignment with <strong>Directive (EU) 2019/882 (European Accessibility Act)</strong>, <strong>German BFSG § 14</strong>, <strong>EN 301 549 v4.1.1</strong>, and <strong>WCAG 2.2 Level AA</strong>.</p>`,
      "    <h2>1. General Service Description</h2>",
      `    <p>At ${escapeHtml(origin)}, <strong>[Insert Legal Entity / Service Provider Name]</strong> provides web-based digital content and electronic services designed for modern browsers, keyboard navigation, and assistive technologies.</p>`,
      "    <h2>2. Conformance Status</h2>",
      `    <p>${escapeHtml(enConformanceText)}</p>`,
      "    <h3>Passed Automated WCAG 2.2 AA DOM Checks</h3>",
      enPassedHtml,
      "    <h3>Known Non-Accessible Content &amp; Remediation Scope</h3>",
      enIssuesHtml,
      '    <div class="notice">',
      "      <strong>3. Preparation Date &amp; Methodology Scope (~35% Coverage Disclaimer):</strong>",
      `      <p>Automated DOM audit executed on <code>${escapeHtml(auditedDateUtc)}</code> (UTC) using SiteReady AI Core Audit. Automated DOM checks cover approximately <strong>~35%</strong> of machine-testable WCAG 2.2 AA criteria, are not legal advice, and must be paired with manual screen-reader and keyboard testing under EN 301 549 v4.1.1.</p>`,
      "    </div>",
      "    <h2>4. Feedback &amp; Accessibility Contact</h2>",
      "    <p>If you experience any accessibility barriers, please contact us:</p>",
      "    <ul>",
      "      <li><strong>Service Provider:</strong> <code>[Insert Company Name &amp; Postal Address]</code></li>",
      `      <li><strong>Email:</strong> <a href="mailto:accessibility@${escapeHtml(domain)}">accessibility@${escapeHtml(domain)}</a></li>`,
      "      <li><strong>Contact Form / Phone:</strong> <code>[Insert Contact Channel]</code></li>",
      "    </ul>",
      "    <h2>5. Market Surveillance &amp; Enforcement</h2>",
      "    <p>For services offered in Germany under BFSG §§ 14, 28, the competent market surveillance body is the <strong>Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF)</strong> in Magdeburg, Germany, or the competent EAA enforcement authority in your EU Member State.</p>",
    ].join("\n"),
  });

  return {
    domain,
    origin,
    auditedDateUtc,
    standardReference:
      "BFSG § 14 / Directive (EU) 2019/882 (EAA) / EN 301 549 v4.1.1 / WCAG 2.2 AA",
    conformanceKey,
    passedChecks,
    totalChecks,
    errorCount,
    warningCount,
    de: {
      lang: "de",
      title: deTitle,
      filenameHtml: "barrierefreiheitserklaerung.html",
      filenameMarkdown: "barrierefreiheitserklaerung.md",
      html: deHtml,
      markdown: deMarkdown,
    },
    en: {
      lang: "en",
      title: enTitle,
      filenameHtml: "accessibility-statement.html",
      filenameMarkdown: "accessibility-statement.md",
      html: enHtml,
      markdown: enMarkdown,
    },
  };
}
