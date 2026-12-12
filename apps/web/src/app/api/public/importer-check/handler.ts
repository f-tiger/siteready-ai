import { NextResponse } from "next/server";
import { type DppCloudflareEnv, resolveDppEnv } from "@/lib/dpp/runtime";
import {
  type ImporterBatchSupplierResult,
  type ImporterEdgeLiteSnapshot,
  type ImporterLiteAuditFn,
  type ImporterSupplierRawEntry,
  MAX_IMPORTER_BATCH_CHECKS_PER_HOUR,
  MAX_IMPORTER_SUPPLIERS_PER_BATCH,
  PLAN_C_IMPORTER_PRIORITY_BOOST,
  buildImporterBuyerDemandPack,
  classifyImporterSupplierEntry,
  enforceImporterKvRateLimit,
  extractClientIpForRateLimit,
  generateImporterPoComplianceRiderPdf,
  resolveSmbSupplierDppStatusInDb,
  runSelfContainedEdgeLiteHtmlCheck,
} from "@/lib/gtm/importer-demand-generator";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";

export interface ImporterCheckRouteContext {
  params?: Promise<Record<string, string>>;
  liteAuditFn?: ImporterLiteAuditFn;
  fetchFn?: typeof fetch;
  env?: Partial<DppCloudflareEnv>;
}

const NO_STORE_JSON_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Zero-Server-Email-Relay": "true",
};

function resolveOriginFromRequest(req: Request, env: DppCloudflareEnv): string {
  if (env.APP_URL && env.APP_URL.trim()) {
    return env.APP_URL.trim().replace(/\/+$/, "");
  }
  try {
    return new URL(req.url).origin || DEFAULT_SITE_ORIGIN;
  } catch {
    return DEFAULT_SITE_ORIGIN;
  }
}

function normalizeImporterCountry(raw: unknown): string {
  if (typeof raw !== "string") return "DE";
  const cleaned = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(cleaned) ? cleaned : "DE";
}

function unwrapContextOptions(
  context?: ImporterCheckRouteContext | ImporterLiteAuditFn
): ImporterCheckRouteContext {
  if (typeof context === "function") {
    return { liteAuditFn: context };
  }
  return context ?? {};
}

export async function handlePublicImporterCheckGet(
  req: Request,
  context?: ImporterCheckRouteContext
): Promise<Response> {
  const opts = unwrapContextOptions(context);
  const env = await resolveDppEnv(opts.env);
  const url = new URL(req.url);
  const riderPdfFlag = url.searchParams.get("rider_pdf")?.trim();

  if (riderPdfFlag === "1" || riderPdfFlag === "true") {
    const clientIp = extractClientIpForRateLimit(req);
    const rl = await enforceImporterKvRateLimit(
      env,
      clientIp,
      MAX_IMPORTER_BATCH_CHECKS_PER_HOUR
    );
    if (!rl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: "RATE_LIMIT_EXCEEDED",
          message:
            "Hourly supplier BOM check & PO rider download limit reached (20/hour). Please retry shortly.",
          limit_per_hour: rl.limit,
          retry_after_seconds: rl.retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            ...NO_STORE_JSON_HEADERS,
            "Retry-After": String(rl.retryAfterSeconds),
          },
        }
      );
    }

    const rawDomain = url.searchParams.get("domain")?.trim() ?? "";
    const rawSku = url.searchParams.get("sku")?.trim() || null;
    const importerCountry = normalizeImporterCountry(
      url.searchParams.get("importer_country")
    );

    const classified = classifyImporterSupplierEntry({
      domain: rawDomain,
      sku: rawSku ?? undefined,
    });

    if (!classified.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: classified.errorCode ?? "INVALID_DOMAIN",
          message: classified.errorMessage ?? "Valid public SMB supplier domain is required.",
        },
        { status: 400, headers: NO_STORE_JSON_HEADERS }
      );
    }

    if (classified.isBlockedGiant) {
      return NextResponse.json(
        {
          ok: false,
          error: "GIANT_INFO_ONLY",
          is_blocked_giant: true,
          dpp_status: "GIANT_INFO_ONLY",
          message:
            "Tier-1 / listed enterprise brands manage internal EU compliance portals directly; PO demand packs are restricted to SMB / Mid-Market OEMs.",
        },
        { status: 403, headers: NO_STORE_JSON_HEADERS }
      );
    }

    const baseOrigin = resolveOriginFromRequest(req, env);
    const pdfBytes = await generateImporterPoComplianceRiderPdf({
      supplierDomain: classified.supplierDomain,
      queriedSku: classified.queriedBrandOrSku,
      importerCountry,
      baseOrigin,
    });

    const pdfArrayBuffer = pdfBytes.buffer.slice(
      pdfBytes.byteOffset,
      pdfBytes.byteOffset + pdfBytes.byteLength
    ) as ArrayBuffer;

    return new Response(pdfArrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="Purchase-Order-EU-Battery-Compliance-Rider.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Supplier-Domain": classified.supplierDomain,
        "X-Zero-Server-Email-Relay": "true",
      },
    });
  }

  return NextResponse.json(
    {
      ok: true,
      endpoint: "/api/public/importer-check",
      regulation: "Regulation (EU) 2023/1542 Art. 41, Art. 13(6), Art. 77 & § 14 BFSG",
      effective_date: "2027-02-18",
      max_suppliers_per_batch: MAX_IMPORTER_SUPPLIERS_PER_BATCH,
      max_batch_checks_per_hour: MAX_IMPORTER_BATCH_CHECKS_PER_HOUR,
      zero_server_email_relay: true,
    },
    { status: 200, headers: NO_STORE_JSON_HEADERS }
  );
}

export async function handlePublicImporterCheckPost(
  req: Request,
  context?: ImporterCheckRouteContext | ImporterLiteAuditFn
): Promise<Response> {
  const opts = unwrapContextOptions(context);
  const env = await resolveDppEnv(opts.env);

  // 1. Per-IP KV rate limiting (max 20 batch checks / hour per hashed client IP)
  const clientIp = extractClientIpForRateLimit(req);
  const rl = await enforceImporterKvRateLimit(
    env,
    clientIp,
    MAX_IMPORTER_BATCH_CHECKS_PER_HOUR
  );
  if (!rl.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: "RATE_LIMIT_EXCEEDED",
        message:
          "Maximale Anzahl von 20 BOM-Batch-Prüfungen pro Stunde erreicht. Bitte versuchen Sie es später erneut.",
        limit_per_hour: rl.limit,
        retry_after_seconds: rl.retryAfterSeconds,
      },
      {
        status: 429,
        headers: {
          ...NO_STORE_JSON_HEADERS,
          "Retry-After": String(rl.retryAfterSeconds),
        },
      }
    );
  }

  // 2. Parse & validate JSON payload
  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        {
          ok: false,
          error: "INVALID_JSON_BODY",
          message: "Expected a JSON object with `suppliers` (1..10 entries).",
        },
        { status: 400, headers: NO_STORE_JSON_HEADERS }
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: "INVALID_JSON_BODY",
        message: "Malformed JSON request body.",
      },
      { status: 400, headers: NO_STORE_JSON_HEADERS }
    );
  }

  const rawSuppliers = body.suppliers;
  if (!Array.isArray(rawSuppliers) || rawSuppliers.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "EMPTY_SUPPLIERS_BATCH",
        message: "Field `suppliers` must be a non-empty array of 1 to 10 supplier domains or SKUs.",
      },
      { status: 400, headers: NO_STORE_JSON_HEADERS }
    );
  }

  if (rawSuppliers.length > MAX_IMPORTER_SUPPLIERS_PER_BATCH) {
    return NextResponse.json(
      {
        ok: false,
        error: "BATCH_LIMIT_EXCEEDED",
        max_suppliers: MAX_IMPORTER_SUPPLIERS_PER_BATCH,
        received_suppliers: rawSuppliers.length,
        message: `Batch check accepts at most ${MAX_IMPORTER_SUPPLIERS_PER_BATCH} supplier entries per request.`,
      },
      { status: 400, headers: NO_STORE_JSON_HEADERS }
    );
  }

  const importerCountry = normalizeImporterCountry(body.importer_country);
  const triggerDemandPack = body.trigger_demand_pack !== false;

  // 3. Classify all entries upfront so any SSRF / malformed input fails fast with HTTP 400
  const classifiedList = rawSuppliers.map((item) =>
    classifyImporterSupplierEntry(item as ImporterSupplierRawEntry)
  );
  const firstInvalid = classifiedList.find((c) => !c.ok);
  if (firstInvalid) {
    return NextResponse.json(
      {
        ok: false,
        error: firstInvalid.errorCode ?? "INVALID_SUPPLIER_ENTRY",
        message: firstInvalid.errorMessage ?? "Invalid supplier entry in batch.",
      },
      { status: 400, headers: NO_STORE_JSON_HEADERS }
    );
  }

  const baseOrigin = resolveOriginFromRequest(req, env);
  const nowIso = new Date().toISOString();
  const batchSessionId = `impbatch_${crypto.randomUUID()}`;
  const effectiveLiteAuditFn: ImporterLiteAuditFn =
    opts.liteAuditFn ?? runSelfContainedEdgeLiteHtmlCheck;

  const results: ImporterBatchSupplierResult[] = [];

  for (const item of classifiedList) {
    const checkId = `impchk_${crypto.randomUUID()}`;

    if (item.isBlockedGiant) {
      await env.DB_EU.prepare(
        `INSERT INTO importer_supplier_checks (
           check_id,
           batch_session_id,
           supplier_domain,
           queried_brand_or_sku,
           importer_country,
           is_blocked_giant,
           dpp_status,
           demand_pack_triggered,
           created_at
         ) VALUES (?, ?, ?, ?, ?, 1, 'GIANT_INFO_ONLY', 0, ?)`
      )
        .bind(
          checkId,
          batchSessionId,
          item.supplierDomain,
          item.queriedBrandOrSku,
          importerCountry,
          nowIso
        )
        .run();

      results.push({
        check_id: checkId,
        input: item.rawSummary,
        supplier_domain: item.supplierDomain,
        queried_brand_or_sku: item.queriedBrandOrSku,
        is_blocked_giant: true,
        dpp_status: "GIANT_INFO_ONLY",
        status_label_de: "Enterprise-Hersteller (Eigene Konzern-Compliance)",
        summary_de:
          "Tier-1-/börsennotierter Großkonzern: Konzernweite EU-Batteriepass-Nachweise werden direkt über das Hersteller-Händlerportal geführt. Kein KMU-Anforderungs-Paket erforderlich.",
        matched_rule: item.matchedGiantRule,
        verified_passport_url: null,
        edge_lite_snapshot: null,
        demand_pack: null,
      });
      continue;
    }

    const dbStatus = await resolveSmbSupplierDppStatusInDb(
      env.DB_EU,
      item.supplierDomain,
      baseOrigin
    );

    if (dbStatus.dppStatus === "VERIFIED_ACTIVE") {
      await env.DB_EU.prepare(
        `INSERT INTO importer_supplier_checks (
           check_id,
           batch_session_id,
           supplier_domain,
           queried_brand_or_sku,
           importer_country,
           is_blocked_giant,
           dpp_status,
           demand_pack_triggered,
           created_at
         ) VALUES (?, ?, ?, ?, ?, 0, 'VERIFIED_ACTIVE', 0, ?)`
      )
        .bind(
          checkId,
          batchSessionId,
          item.supplierDomain,
          item.queriedBrandOrSku,
          importerCountry,
          nowIso
        )
        .run();

      results.push({
        check_id: checkId,
        input: item.rawSummary,
        supplier_domain: item.supplierDomain,
        queried_brand_or_sku: item.queriedBrandOrSku,
        is_blocked_giant: false,
        dpp_status: "VERIFIED_ACTIVE",
        status_label_de: "Verifiziert Aktiv (Anhang XIII & § 14 BFSG)",
        summary_de:
          "Aktiver EU-Batteriepass-Eintrag (Jahreslizenz / veröffentlichtes Modell in EU-weur D1) bestätigt. Art. 41 Vorabprüfung bestanden.",
        verified_passport_url: dbStatus.verifiedPassportUrl,
        edge_lite_snapshot: null,
        demand_pack: null,
      });
      continue;
    }

    if (dbStatus.dppStatus === "LOCKED_PRE_SHIPMENT") {
      await env.DB_EU.prepare(
        `INSERT INTO importer_supplier_checks (
           check_id,
           batch_session_id,
           supplier_domain,
           queried_brand_or_sku,
           importer_country,
           is_blocked_giant,
           dpp_status,
           demand_pack_triggered,
           created_at
         ) VALUES (?, ?, ?, ?, ?, 0, 'LOCKED_PRE_SHIPMENT', 0, ?)`
      )
        .bind(
          checkId,
          batchSessionId,
          item.supplierDomain,
          item.queriedBrandOrSku,
          importerCountry,
          nowIso
        )
        .run();

      results.push({
        check_id: checkId,
        input: item.rawSummary,
        supplier_domain: item.supplierDomain,
        queried_brand_or_sku: item.queriedBrandOrSku,
        is_blocked_giant: false,
        dpp_status: "LOCKED_PRE_SHIPMENT",
        status_label_de: "Stufe 1: Pre-Shipment GS1/QR Reserviert ($79 Lock)",
        summary_de:
          "Permanente GS1-/QR-URI für den Kartondruck reserviert. Vollständige Anhang-XIII-Labordaten müssen vor EU-Zollfreigabe hinterlegt werden.",
        verified_passport_url: dbStatus.verifiedPassportUrl,
        edge_lite_snapshot: null,
        demand_pack: null,
      });
      continue;
    }

    const existingAttr = await env.DB_EU.prepare(
      `SELECT domain, edge_lite_snapshot_json FROM lead_channel_attribution WHERE domain = ?`
    )
      .bind(item.supplierDomain)
      .first<{ domain: string; edge_lite_snapshot_json: string | null }>()
      .catch(() => null);

    let liteSnapshot: ImporterEdgeLiteSnapshot | null = null;
    let snapshotJsonToCache: string | null = existingAttr?.edge_lite_snapshot_json ?? null;

    if (snapshotJsonToCache) {
      try {
        liteSnapshot = JSON.parse(snapshotJsonToCache) as ImporterEdgeLiteSnapshot;
      } catch {
        liteSnapshot = null;
      }
    }

    if (!snapshotJsonToCache) {
      liteSnapshot = await effectiveLiteAuditFn(item.supplierDomain, {
        timeoutMs: 2_200,
        fetchFn: opts.fetchFn,
      });
      snapshotJsonToCache = JSON.stringify(liteSnapshot);
    }

    const demandTriggeredInt = triggerDemandPack ? 1 : 0;

    await env.DB_EU.prepare(
      `INSERT INTO importer_supplier_checks (
         check_id,
         batch_session_id,
         supplier_domain,
         queried_brand_or_sku,
         importer_country,
         is_blocked_giant,
         dpp_status,
         demand_pack_triggered,
         created_at
       ) VALUES (?, ?, ?, ?, ?, 0, 'MISSING_HIGH_RISK', ?, ?)`
    )
      .bind(
        checkId,
        batchSessionId,
        item.supplierDomain,
        item.queriedBrandOrSku,
        importerCountry,
        demandTriggeredInt,
        nowIso
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO lead_channel_attribution (
         domain,
         first_touch_channel,
         last_touch_channel,
         priority_score,
         importer_check_count,
         tool_self_check_count,
         edge_lite_snapshot_json,
         updated_at
       ) VALUES (?, 'PLAN_C_IMPORTER', 'PLAN_C_IMPORTER', ?, 1, 0, ?, ?)
       ON CONFLICT(domain) DO UPDATE SET
         first_touch_channel = COALESCE(lead_channel_attribution.first_touch_channel, 'PLAN_C_IMPORTER'),
         last_touch_channel = 'PLAN_C_IMPORTER',
         importer_check_count = COALESCE(lead_channel_attribution.importer_check_count, 0) + 1,
         priority_score = MAX(COALESCE(lead_channel_attribution.priority_score, 0), 0) + ?,
         edge_lite_snapshot_json = COALESCE(lead_channel_attribution.edge_lite_snapshot_json, excluded.edge_lite_snapshot_json),
         updated_at = excluded.updated_at`
    )
      .bind(
        item.supplierDomain,
        PLAN_C_IMPORTER_PRIORITY_BOOST,
        snapshotJsonToCache,
        nowIso,
        PLAN_C_IMPORTER_PRIORITY_BOOST
      )
      .run();

    const demandPack = buildImporterBuyerDemandPack({
      supplierDomain: item.supplierDomain,
      queriedSku: item.queriedBrandOrSku,
      importerCountry,
      recipientEmail: item.supplierEmailHint,
      baseOrigin,
    });

    results.push({
      check_id: checkId,
      input: item.rawSummary,
      supplier_domain: item.supplierDomain,
      queried_brand_or_sku: item.queriedBrandOrSku,
      is_blocked_giant: false,
      dpp_status: "MISSING_HIGH_RISK",
      status_label_de: "Fehlend — Hohes Art. 41 Haftungs- & Zollrisiko",
      summary_de:
        "Kein verifizierter EU-Batteriepass oder Pre-Shipment-GS1-QR-Eintrag gefunden. Nutzen Sie das käuferseitige PO-Anforderungs-Paket vor Bestellfreigabe.",
      verified_passport_url: null,
      edge_lite_snapshot: liteSnapshot,
      demand_pack: demandPack,
    });
  }

  const counts = {
    total: results.length,
    verified_active: results.filter((r) => r.dpp_status === "VERIFIED_ACTIVE").length,
    locked_pre_shipment: results.filter((r) => r.dpp_status === "LOCKED_PRE_SHIPMENT").length,
    missing_high_risk: results.filter((r) => r.dpp_status === "MISSING_HIGH_RISK").length,
    giant_info_only: results.filter((r) => r.dpp_status === "GIANT_INFO_ONLY").length,
  };

  return NextResponse.json(
    {
      ok: true,
      batch_session_id: batchSessionId,
      importer_country: importerCountry,
      checked_at: nowIso,
      zero_server_email_relay: true,
      counts,
      results,
      disclaimer_de:
        "Hinweis: Automatisierte DOM-Prüfungen decken ca. 35 % der maschinell prüfbaren WCAG-2.2-AA-Regeln ab und stellen keine Rechtsberatung dar. SiteReady AI agiert ausschließlich als technischer BYOC-Compliance-Compiler.",
    },
    { status: 200, headers: NO_STORE_JSON_HEADERS }
  );
}
