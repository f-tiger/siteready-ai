"use client";

import React, { useMemo, useState } from "react";
import {
  type BatteryPassportPayload,
  HttpsVaultUrlSchema,
  type RegulatoryMode,
  canTransitionToPublished,
  listBlockingFieldsForPublish,
} from "@/lib/dpp/schema";
import {
  EU_DPP_REGISTRY_PRECHECK_FILENAME,
  buildNov2026RegistryPrecheck,
  serializeNov2026RegistryPrecheckJson,
} from "@/lib/dpp/nov2026-registry-pack";
import {
  buildItColleagueDnsCnameTicket,
  generatePrintHousePreflightPdfBytes,
  normalizeShortlinkSlug,
} from "@/lib/dpp/pre-gtin-resolver";
import {
  TRILINGUAL_DPP_FIELD_CATALOG,
  type TrilingualRegulatoryFieldSpec,
  createInitialWorkspaceDraftPayload,
} from "./trilingual-catalog";

export interface WorkspaceClientProps {
  initialPayload?: BatteryPassportPayload;
}

interface GenericSlotRecord {
  value: unknown;
  visibility_tier: string;
  confidence_score: number | null;
  missing_reason: string | null;
  operator_confirmed: boolean;
  external_vault_url?: string | null;
}

function getSlotFromPayload(
  payload: BatteryPassportPayload,
  spec: TrilingualRegulatoryFieldSpec
): GenericSlotRecord {
  const groupObj = payload[spec.group] as unknown as Record<string, GenericSlotRecord>;
  return groupObj[spec.fieldKey]!;
}

function formatDePreviewValue(slot: GenericSlotRecord, supportsExternalVault: boolean): string | null {
  if (slot.value !== null && slot.value !== undefined) {
    if (typeof slot.value === "string") {
      return slot.value.trim().length > 0 ? slot.value : null;
    }
    if (typeof slot.value === "number") {
      return Number.isFinite(slot.value) ? String(slot.value) : null;
    }
    if (typeof slot.value === "object") {
      return Object.entries(slot.value as Record<string, unknown>)
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join(" · ");
    }
  }
  if (
    supportsExternalVault &&
    typeof slot.external_vault_url === "string" &&
    HttpsVaultUrlSchema.safeParse(slot.external_vault_url).success
  ) {
    return `NDA-geschützter Nachweis hinterlegt (HTTPS External Vault: ${slot.external_vault_url})`;
  }
  return null;
}

export function WorkspaceClient({ initialPayload }: WorkspaceClientProps) {
  const [payload, setPayload] = useState<BatteryPassportPayload>(
    () => initialPayload ?? createInitialWorkspaceDraftPayload()
  );
  const [licenseKey, setLicenseKey] = useState("");
  const [serialOrBatch, setSerialOrBatch] = useState("SN-2026-0001");
  const [operatorEori, setOperatorEori] = useState("DE123456789012345");
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const blockingFields = useMemo(() => listBlockingFieldsForPublish(payload), [payload]);
  const canPublish = useMemo(() => canTransitionToPublished(payload), [payload]);

  const updateSlot = (
    spec: TrilingualRegulatoryFieldSpec,
    updater: (prev: GenericSlotRecord) => GenericSlotRecord
  ) => {
    setPayload((curr) => {
      const groupObj = {
        ...(curr[spec.group] as unknown as Record<string, GenericSlotRecord>),
      };
      const prevSlot = groupObj[spec.fieldKey]!;
      groupObj[spec.fieldKey] = updater(prevSlot);
      return {
        ...curr,
        [spec.group]: groupObj,
      } as BatteryPassportPayload;
    });
  };

  const handleScalarChange = (spec: TrilingualRegulatoryFieldSpec, rawInput: string) => {
    const isNumericField =
      spec.fieldKey === "battery_mass_kg" ||
      spec.fieldKey === "rated_capacity_ah" ||
      spec.fieldKey === "energy_capacity_kwh" ||
      spec.fieldKey === "nominal_voltage_v" ||
      spec.fieldKey === "carbon_footprint_kg_co2e_per_kwh";

    updateSlot(spec, (prev) => {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        return {
          ...prev,
          value: null,
          operator_confirmed: false,
          missing_reason:
            prev.missing_reason ??
            "Field cleared by engineer — verified documentation required before publication.",
        };
      }

      if (isNumericField) {
        const parsedNum = Number.parseFloat(trimmed);
        if (!Number.isFinite(parsedNum)) {
          return prev;
        }
        return {
          ...prev,
          value: parsedNum,
          missing_reason: null,
        };
      }

      if (spec.fieldKey === "recycled_content_shares_pct") {
        // Expect comma-separated Co,Pb,Li,Ni percentages e.g. "0,0,6,0"
        const parts = trimmed.split(",").map((p) => Number.parseFloat(p.trim()));
        if (parts.length === 4 && parts.every((n) => Number.isFinite(n) && n >= 0 && n <= 100)) {
          return {
            ...prev,
            value: {
              cobalt_pct: parts[0]!,
              lead_pct: parts[1]!,
              lithium_pct: parts[2]!,
              nickel_pct: parts[3]!,
            },
            missing_reason: null,
          };
        }
        return prev;
      }

      if (spec.fieldKey === "disassembly_and_part_numbers") {
        return {
          ...prev,
          value: {
            part_catalog_summary: trimmed,
            tool_sequence: "Insulated Torx T20 -> HV Busbar Disconnect -> Cell Module Lift",
            diagram_svg_or_ref: "ANNEX-XIII-DISASSEMBLY-REV1",
          },
          missing_reason: null,
        };
      }

      return {
        ...prev,
        value: rawInput,
        missing_reason: null,
      };
    });
  };

  const handleUploadAndExtractPdf = async () => {
    if (!selectedPdf) {
      setStatusBanner("Please choose a UN38.3 / datasheet / user manual PDF file first.");
      return;
    }
    if (!licenseKey.trim()) {
      setStatusBanner("Enter your active EU DPP License Key before uploading to BUCKET_EU.");
      return;
    }

    setBusyAction("extract");
    setStatusBanner(null);
    try {
      const signRes = await fetch("/api/dpp/upload-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-license-key": licenseKey.trim(),
        },
        body: JSON.stringify({
          filename: selectedPdf.name,
          contentLength: selectedPdf.size,
          contentType: "application/pdf",
        }),
      });
      const signJson = (await signRes.json()) as {
        ok?: boolean;
        uploadUrl?: string;
        objectKey?: string;
        error?: string;
      };
      if (!signRes.ok || !signJson.uploadUrl || !signJson.objectKey) {
        setStatusBanner(signJson.error ?? `Upload URL request failed (HTTP ${signRes.status}).`);
        return;
      }

      const putRes = await fetch(signJson.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "application/pdf",
        },
        body: selectedPdf,
      });
      const putJson = (await putRes.json()) as { ok?: boolean; error?: string };
      if (!putRes.ok || !putJson.ok) {
        setStatusBanner(putJson.error ?? `EU R2 streaming upload failed (HTTP ${putRes.status}).`);
        return;
      }

      const extractRes = await fetch("/api/dpp/extract-pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-license-key": licenseKey.trim(),
        },
        body: JSON.stringify({
          objectKey: signJson.objectKey,
          gtin: payload.gtin14,
          regulatoryMode: payload.regulatory_mode,
          brandName: payload.brand_name,
          modelName: payload.model_name,
        }),
      });
      const extractJson = (await extractRes.json()) as {
        ok?: boolean;
        passportDraft?: BatteryPassportPayload;
        extractionMode?: string;
        error?: string;
      };
      if (!extractRes.ok || !extractJson.passportDraft) {
        setStatusBanner(extractJson.error ?? `PDF extraction failed (HTTP ${extractRes.status}).`);
        return;
      }

      setPayload(extractJson.passportDraft);
      setStatusBanner(
        `Extracted truthful draft via ${extractJson.extractionMode ?? "compiler"} — review red missing-field alerts and confirm every mandatory slot.`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Unexpected PDF extraction error.");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublishPassport = () => {
    if (!canTransitionToPublished(payload)) {
      return;
    }
    setPayload((curr) => ({
      ...curr,
      status: "PUBLISHED",
    }));
    setStatusBanner(
      `Passport GTIN ${payload.gtin14} transitioned to PUBLISHED after full engineer sign-off and Economic Operator ToS acceptance.`
    );
  };

  const agenticCatalogSlug = useMemo(() => {
    const raw = (payload.tenant_id || payload.brand_name || "demo-tenant").trim().toLowerCase();
    return raw.replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "") || "demo-tenant";
  }, [payload.tenant_id, payload.brand_name]);

  const agenticCatalogFeedHref = `/api/public/agent-catalog/${encodeURIComponent(agenticCatalogSlug)}`;

  const preGtinBrandSlug = useMemo(
    () => normalizeShortlinkSlug(payload.brand_name || "smb-brand") || "smb-brand",
    [payload.brand_name]
  );
  const preGtinSkuSlug = useMemo(
    () => normalizeShortlinkSlug(payload.model_name || "flagship-sku") || "flagship-sku",
    [payload.model_name]
  );
  const operatorDomain = useMemo(() => {
    try {
      const host = new URL(payload.eu_operator_impressum_url).hostname
        .trim()
        .toLowerCase()
        .replace(/^www\./, "");
      return host || `${preGtinBrandSlug}.de`;
    } catch {
      return `${preGtinBrandSlug}.de`;
    }
  }, [payload.eu_operator_impressum_url, preGtinBrandSlug]);

  const preGtinShortlinkPath = `/p/${preGtinBrandSlug}/${preGtinSkuSlug}`;
  const itDnsCnameTicket = useMemo(
    () =>
      buildItColleagueDnsCnameTicket({
        cnameHost: `id.${operatorDomain}`,
      }),
    [operatorDomain]
  );

  const handleDownloadPreGtinPreflightPdf = async () => {
    setBusyAction("pre-gtin-preflight");
    try {
      const pdfBytes = await generatePrintHousePreflightPdfBytes({
        brandSlug: preGtinBrandSlug,
        skuSlug: preGtinSkuSlug,
        cnameHost: null,
      });
      const blob = new Blob([pdfBytes.slice().buffer], { type: "application/pdf" });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `Print-House-CMYK-K100-Preflight-${preGtinBrandSlug}-${preGtinSkuSlug}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);
      setStatusBanner(
        `Exported DeviceCMYK (0 0 0 1) K100 Print-House Preflight Sheet for permanent shortlink ${preGtinShortlinkPath}.`
      );
    } catch (err) {
      setStatusBanner(
        err instanceof Error ? err.message : "Unable to generate Pre-GTIN preflight sheet."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyItCnameTicket = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(itDnsCnameTicket);
      }
      setStatusBanner(`Copied 1-line IT DNS CNAME ticket: ${itDnsCnameTicket}`);
    } catch {
      setStatusBanner(itDnsCnameTicket);
    }
  };

  const handleVerifyLiveStorefrontEmbed = async () => {
    const trimmedKey = licenseKey.trim();
    if (!trimmedKey) {
      setStatusBanner("Enter your paid License Key above to verify live Shopify/WooCommerce embed.");
      return;
    }
    setBusyAction("verify-storefront-embed");
    try {
      const res = await fetch("/api/dpp/storefront-kit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${trimmedKey}`,
        },
        body: JSON.stringify({
          action: "verify_live",
          domain: operatorDomain,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        verified?: boolean;
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setStatusBanner(data.error ?? data.message ?? `Live embed check returned HTTP ${res.status}.`);
        return;
      }
      setStatusBanner(
        data.verified
          ? "Live Storefront Embed Verified: EU DPP link, Agentic Catalog tag, and §14 BFSG footer detected!"
          : "Storefront reachable, but one or more EU DPP / Agentic Catalog markers are not yet live on the page."
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Live embed check failed.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadNov2026RegistryPrecheck = async () => {
    setBusyAction("registry-precheck");
    try {
      const isOperatorAttested =
        canPublish &&
        payload.operator_confirmed &&
        payload.economic_operator_tos_accepted &&
        operatorEori.trim().length >= 5;

      const precheck = await buildNov2026RegistryPrecheck({
        model_id: payload.model_id,
        gtin: payload.gtin14,
        granularity: payload.regulatory_mode === "ITEM_DPP" ? "ITEM" : "BATCH",
        serial_number: payload.regulatory_mode === "ITEM_DPP" ? serialOrBatch : null,
        batch_number: payload.regulatory_mode === "BATCH_QR" ? serialOrBatch : null,
        brand_name: payload.brand_name,
        economic_operator: {
          legal_name: payload.eu_operator_name,
          eori_number: operatorEori.trim() || null,
          eu_impressum_url: payload.eu_operator_impressum_url,
          role: "IMPORTER",
        },
        backup_and_portability: {
          backup_arrangement_declared: Boolean(payload.economic_operator_tos_accepted),
          self_custody_escape_hatch_ready: true,
        },
        attestation: isOperatorAttested
          ? {
              confirmed_ce_doc_match: true,
              attested_by_email_hash: "operator-workspace-signoff-sha256",
            }
          : null,
      });

      const jsonText = serializeNov2026RegistryPrecheckJson(precheck);
      const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = EU_DPP_REGISTRY_PRECHECK_FILENAME;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);

      setStatusBanner(
        `Exported ${EU_DPP_REGISTRY_PRECHECK_FILENAME} (${precheck.evidentiary_integrity.state} · Root SHA-256: ${precheck.evidentiary_integrity.tamper_hash_root.slice(0, 16)}…).`
      );
    } catch (err) {
      setStatusBanner(
        err instanceof Error ? err.message : "Failed to generate EU-DPP-Registry-Precheck.json."
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-8 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-wider text-indigo-300 uppercase">
              Regulation (EU) 2023/1542 · Annex VI &amp; Annex XIII · Trilingual Engineer Workspace
            </p>
            <h1 className="mt-1 text-2xl font-bold text-white sm:text-3xl">
              EU Battery Digital Product Passport — Engineer Verification &amp; Sign-Off
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center rounded-full border px-3.5 py-1 text-xs font-bold ${
                payload.status === "PUBLISHED"
                  ? "border-emerald-400 bg-emerald-950 text-emerald-200"
                  : "border-amber-400 bg-amber-950 text-amber-200"
              }`}
            >
              Status: {payload.status}
            </span>
            <span className="inline-flex items-center rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-200">
              GTIN-14: {payload.gtin14}
            </span>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-4">
          <div>
            <label
              htmlFor="workspace-license-key"
              className="block text-xs font-semibold text-slate-200"
            >
              EU DPP License Key (KV_LICENSES / D1)
            </label>
            <input
              id="workspace-license-key"
              type="password"
              value={licenseKey}
              onChange={(e) => setLicenseKey(e.target.value)}
              placeholder="sr_dpp_live_..."
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-400 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="workspace-regulatory-mode"
              className="block text-xs font-semibold text-slate-200"
            >
              Regulatory Mode (Art. 77 vs Annex VI)
            </label>
            <select
              id="workspace-regulatory-mode"
              value={payload.regulatory_mode}
              onChange={(e) =>
                setPayload((curr) => ({
                  ...curr,
                  regulatory_mode: e.target.value as RegulatoryMode,
                  status: "LOCKED_PRE_SHIPMENT",
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-400 focus:outline-none"
            >
              <option value="ITEM_DPP">ITEM_DPP (&gt;2kWh Storage &amp; LMT E-Bikes)</option>
              <option value="BATCH_QR">BATCH_QR (&le;2kWh Portable Batteries)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="workspace-pdf-upload"
              className="block text-xs font-semibold text-slate-200"
            >
              UN38.3 / Datasheet / Manual PDF (&le;25MB EU R2)
            </label>
            <input
              id="workspace-pdf-upload"
              type="file"
              accept="application/pdf"
              onChange={(e) => setSelectedPdf(e.target.files?.[0] ?? null)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
            />
          </div>

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={handleUploadAndExtractPdf}
              disabled={busyAction === "extract"}
              className="min-h-[38px] min-w-[24px] w-full rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === "extract" ? "Extracting PDF..." : "Stream to R2 EU & Extract"}
            </button>
          </div>
        </div>

        {statusBanner ? (
          <div
            role="status"
            className="mt-4 rounded-lg border border-indigo-400/50 bg-indigo-950/70 px-4 py-2.5 text-sm text-indigo-100"
          >
            {statusBanner}
          </div>
        ) : null}
      </header>

      <main>
        <section aria-labelledby="trilingual-table-heading" className="mb-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="trilingual-table-heading" className="text-lg font-bold text-white">
              Trilingual Regulatory Field Verification (中文释义 | EN Regulatory Field | DE Public View)
            </h2>
            <span className="text-xs font-semibold text-slate-300">
              Blocking items remaining:{" "}
              <strong className={blockingFields.length === 0 ? "text-emerald-300" : "text-red-300"}>
                {blockingFields.length}
              </strong>
            </span>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70 shadow-lg">
            <table className="min-w-full divide-y divide-slate-800 text-left text-sm">
              <caption className="sr-only">
                Regulation (EU) 2023/1542 Annex VI and Annex XIII trilingual verification matrix
              </caption>
              <thead className="bg-slate-950/90 text-xs font-bold tracking-wide text-slate-200 uppercase">
                <tr>
                  <th scope="col" className="px-4 py-3.5">
                    中文释义
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    EN Regulatory Field
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    DE Public View
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Operator Sign-Off
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {TRILINGUAL_DPP_FIELD_CATALOG.map((spec) => {
                  const slot = getSlotFromPayload(payload, spec);
                  const dePreview = formatDePreviewValue(slot, spec.supportsExternalVault);
                  const isMissing = dePreview === null;
                  const isRequiredForMode =
                    payload.regulatory_mode === "ITEM_DPP" ? true : spec.mandatoryInBatchQr;
                  const inputId = `field-val-${spec.id.replace(/\./g, "-")}`;
                  const vaultInputId = `field-vault-${spec.id.replace(/\./g, "-")}`;
                  const confirmId = `field-confirm-${spec.id.replace(/\./g, "-")}`;

                  let scalarDisplayValue = "";
                  if (typeof slot.value === "string" || typeof slot.value === "number") {
                    scalarDisplayValue = String(slot.value);
                  } else if (
                    spec.fieldKey === "recycled_content_shares_pct" &&
                    slot.value &&
                    typeof slot.value === "object"
                  ) {
                    const r = slot.value as {
                      cobalt_pct: number;
                      lead_pct: number;
                      lithium_pct: number;
                      nickel_pct: number;
                    };
                    scalarDisplayValue = `${r.cobalt_pct},${r.lead_pct},${r.lithium_pct},${r.nickel_pct}`;
                  } else if (slot.value && typeof slot.value === "object") {
                    scalarDisplayValue = JSON.stringify(slot.value);
                  }

                  return (
                    <tr
                      key={spec.id}
                      className={
                        isMissing && isRequiredForMode
                          ? "bg-red-950/25"
                          : "hover:bg-slate-800/30"
                      }
                    >
                      <td className="px-4 py-4 align-top">
                        <div className="font-semibold text-white">{spec.zhLabel}</div>
                        <p className="mt-1 text-xs text-slate-300">{spec.zhGuidance}</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <span className="inline-block rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
                            {spec.tier}
                          </span>
                          {isRequiredForMode ? (
                            <span className="inline-block rounded border border-indigo-500/50 bg-indigo-950 px-2 py-0.5 text-[11px] font-semibold text-indigo-200">
                              Mandatory ({payload.regulatory_mode})
                            </span>
                          ) : (
                            <span className="inline-block rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300">
                              Optional in BATCH_QR
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-4 align-top">
                        <label htmlFor={inputId} className="block font-semibold text-slate-100">
                          {spec.enLabel}
                        </label>
                        <span className="text-xs text-slate-400">{spec.annexRef}</span>
                        <input
                          id={inputId}
                          type="text"
                          value={scalarDisplayValue}
                          onChange={(e) => handleScalarChange(spec, e.target.value)}
                          placeholder={
                            spec.fieldKey === "recycled_content_shares_pct"
                              ? "Co,Pb,Li,Ni % (e.g. 0,0,6,0)"
                              : `Enter verified ${spec.enLabel}...`
                          }
                          className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-400 focus:outline-none"
                        />

                        {spec.supportsExternalVault ? (
                          <div className="mt-2.5">
                            <label
                              htmlFor={vaultInputId}
                              className="block text-[11px] font-semibold text-amber-200"
                            >
                              NDA Factory External Vault URL (HTTPS — external_vault_url)
                            </label>
                            <input
                              id={vaultInputId}
                              type="url"
                              name={`external_vault_url_${spec.fieldKey}`}
                              value={slot.external_vault_url ?? ""}
                              onChange={(e) =>
                                updateSlot(spec, (prev) => ({
                                  ...prev,
                                  external_vault_url: e.target.value.trim() || null,
                                }))
                              }
                              placeholder="https://vault.factory-nda.eu/dpp-doc/..."
                              className="mt-1 w-full rounded-lg border border-amber-500/40 bg-slate-950 px-3 py-1.5 text-xs text-amber-100 focus:border-amber-400 focus:outline-none"
                            />
                          </div>
                        ) : null}
                      </td>

                      <td className="px-4 py-4 align-top">
                        <div className="text-xs font-semibold text-slate-300">{spec.deLabel}</div>
                        {isMissing ? (
                          <div
                            role="alert"
                            data-testid={`missing-badge-${spec.fieldKey}`}
                            className="mt-2 rounded-lg border-2 border-red-400 bg-red-950 px-3 py-2 text-xs font-bold text-red-100 shadow-sm"
                          >
                            <span className="block uppercase tracking-wider text-red-200">
                              MISSING / NULL — BLOCKS PUBLISH
                            </span>
                            <span className="mt-1 block font-normal text-white">
                              {slot.missing_reason ??
                                "Missing verified value — laboratory / Economic Operator documentation required."}
                            </span>
                          </div>
                        ) : (
                          <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-100">
                            {dePreview}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-4 align-top">
                        <div className="flex items-start gap-2">
                          <input
                            id={confirmId}
                            type="checkbox"
                            checked={slot.operator_confirmed}
                            disabled={isMissing}
                            onChange={(e) =>
                              updateSlot(spec, (prev) => ({
                                ...prev,
                                operator_confirmed: e.target.checked,
                              }))
                            }
                            className="mt-0.5 h-5 w-5 rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-indigo-400 disabled:opacity-40"
                          />
                          <label htmlFor={confirmId} className="text-xs font-medium text-slate-200">
                            Engineer verified (`operator_confirmed`)
                          </label>
                        </div>
                        {slot.confidence_score !== null ? (
                          <p className="mt-1.5 text-[11px] text-slate-400">
                            AI parse confidence: {(slot.confidence_score * 100).toFixed(0)}%
                          </p>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section
          aria-labelledby="signoff-gate-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl"
        >
          <h2 id="signoff-gate-heading" className="text-lg font-bold text-white">
            Statutory Economic Operator Liability Boundary &amp; Publication Gate
          </h2>

          <div className="mt-4 space-y-4">
            <div className="flex items-start gap-3">
              <input
                id="master-operator-confirmed"
                type="checkbox"
                checked={payload.operator_confirmed}
                onChange={(e) =>
                  setPayload((curr) => ({
                    ...curr,
                    operator_confirmed: e.target.checked,
                  }))
                }
                className="mt-1 h-5 w-5 rounded border-slate-600 bg-slate-950 text-indigo-500"
              />
              <label htmlFor="master-operator-confirmed" className="text-sm text-slate-200">
                <strong>Master Technical Engineer Sign-Off:</strong> I have inspected all{" "}
                <code>中文释义 | EN Regulatory Field | DE Public View</code> values and confirm
                zero unverified or fabricated laboratory figures are present.
              </label>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-950/40 p-4">
              <input
                id="economic-operator-tos-checkbox"
                type="checkbox"
                checked={payload.economic_operator_tos_accepted}
                onChange={(e) =>
                  setPayload((curr) => ({
                    ...curr,
                    economic_operator_tos_accepted: e.target.checked,
                  }))
                }
                className="mt-1 h-5 w-5 rounded border-amber-400 bg-slate-950 text-amber-500"
              />
              <label
                htmlFor="economic-operator-tos-checkbox"
                className="text-sm leading-relaxed text-amber-100"
              >
                <strong>Economic Operator Liability &amp; ToS Disclaimer (Mandatory):</strong>{" "}
                I acknowledge that <strong>{payload.eu_operator_name}</strong> is the sole statutory
                EU Economic Operator under Regulation (EU) 2023/1542 (Articles 38–45 &amp; 77–78).{" "}
                <strong>
                  SiteReady AI operates strictly as a technical compliance compiler and edge mirror
                  (supporting Customer BYOC CNAME routing and standalone Cloudflare Worker .zip
                  Escape Hatch export), NOT as the statutory 10-year EU Economic Operator or legal
                  custodian.
                </strong>
              </label>
            </div>
          </div>

          {blockingFields.length > 0 ? (
            <div className="mt-5 rounded-xl border border-red-500/40 bg-red-950/50 p-4 text-xs text-red-100">
              <strong className="font-bold">
                Publication Locked (`canTransitionToPublished === false`) — {blockingFields.length}{" "}
                blocking requirement(s):
              </strong>
              <p className="mt-1 font-mono text-[11px] text-red-200">
                {blockingFields.join(", ")}
              </p>
            </div>
          ) : (
            <div className="mt-5 rounded-xl border border-emerald-500/40 bg-emerald-950/50 p-4 text-xs text-emerald-100">
              <strong>All mandatory Regulation (EU) 2023/1542 checks satisfied.</strong> Ready to
              transition passport from <code>LOCKED_PRE_SHIPMENT</code> to <code>PUBLISHED</code>.
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="print-pack-serial" className="text-xs font-semibold text-slate-300">
                GS1 {payload.regulatory_mode === "ITEM_DPP" ? "AI(21) Serial" : "AI(10) Batch"}:
              </label>
              <input
                id="print-pack-serial"
                type="text"
                value={serialOrBatch}
                onChange={(e) => setSerialOrBatch(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
              />
              <a
                href={`/api/dpp/qr-print-pack?gtin=${encodeURIComponent(payload.gtin14)}&identifierType=${
                  payload.regulatory_mode === "ITEM_DPP" ? "SERIAL" : "BATCH"
                }&identifierValue=${encodeURIComponent(serialOrBatch)}`}
                className="inline-flex min-h-[36px] min-w-[24px] items-center rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"
              >
                Download CMYK K100 Print Pack (.zip)
              </a>
            </div>

            <button
              type="button"
              data-testid="publish-passport-button"
              disabled={!canPublish}
              onClick={handlePublishPassport}
              className="min-h-[42px] min-w-[24px] rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
            >
              Publish EU Battery Passport
            </button>
          </div>

          <div className="mt-5 rounded-xl border border-indigo-500/35 bg-indigo-950/25 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <label htmlFor="operator-eori-input" className="text-xs font-semibold text-indigo-200">
                EU Operator EORI:
              </label>
              <input
                id="operator-eori-input"
                type="text"
                value={operatorEori}
                onChange={(e) => setOperatorEori(e.target.value.toUpperCase())}
                placeholder="DE123456789012345"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-mono text-white"
              />
              <button
                type="button"
                data-testid="export-nov2026-registry-precheck-button"
                disabled={busyAction === "registry-precheck"}
                onClick={handleDownloadNov2026RegistryPrecheck}
                className="inline-flex min-h-[36px] min-w-[24px] items-center rounded-lg border border-indigo-400/50 bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                Export EU-DPP-Registry-Precheck.json (Nov 2026 EC Spec)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-300 font-semibold">Embeddable Agentic Catalog Feed:</span>
              <a
                href={agenticCatalogFeedHref}
                data-testid="agentic-catalog-feed-link"
                target="_blank"
                rel="noopener"
                className="rounded-lg border border-emerald-400/40 bg-emerald-950/40 px-3 py-1.5 font-mono text-emerald-200 hover:border-emerald-300 underline-offset-4 hover:underline"
              >
                {agenticCatalogFeedHref}
              </a>
            </div>
          </div>

          <div
            data-testid="round10-omnibus-delivery-panel"
            className="mt-5 rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-4 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <strong className="text-emerald-200">
                  Pre-GTIN Permanent Carton Shortlink &amp; Print-House CMYK K100 Preflight:
                </strong>{" "}
                <code className="text-white">{preGtinShortlinkPath}</code>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="export-pre-gtin-preflight-pdf-button"
                  disabled={busyAction === "pre-gtin-preflight"}
                  onClick={handleDownloadPreGtinPreflightPdf}
                  className="inline-flex min-h-[36px] min-w-[24px] items-center rounded-lg border border-emerald-400/50 bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  Download Print-House CMYK K100 Preflight (.pdf)
                </button>
                <button
                  type="button"
                  data-testid="copy-it-dns-cname-ticket-button"
                  onClick={handleCopyItCnameTicket}
                  className="inline-flex min-h-[36px] min-w-[24px] items-center rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 font-semibold text-slate-100 hover:bg-slate-700"
                >
                  Copy DNS CNAME Ticket for IT Colleague
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-emerald-500/20 pt-3">
              <a
                href={`/api/dpp/importer-attestation?brand=${encodeURIComponent(
                  payload.brand_name
                )}&sku=${encodeURIComponent(payload.model_name)}${
                  licenseKey.trim()
                    ? `&license_key=${encodeURIComponent(licenseKey.trim())}`
                    : ""
                }`}
                data-testid="download-importer-attestation-pdf-link"
                className="inline-flex min-h-[36px] min-w-[24px] items-center rounded-lg border border-indigo-400/40 bg-indigo-950/60 px-3.5 py-2 font-semibold text-indigo-100 hover:bg-indigo-900/70"
              >
                Export EU-Importer-Compliance-Attestation.pdf (SHA-256)
              </a>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/dpp/storefront-kit?format=shopify&brand=${encodeURIComponent(
                    preGtinBrandSlug
                  )}&sku=${encodeURIComponent(preGtinSkuSlug)}${
                    licenseKey.trim()
                      ? `&license_key=${encodeURIComponent(licenseKey.trim())}`
                      : ""
                  }`}
                  data-testid="download-shopify-liquid-kit-link"
                  className="inline-flex min-h-[36px] min-w-[24px] items-center rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-semibold text-slate-100 hover:bg-slate-700"
                >
                  60s Shopify Liquid Block (.liquid)
                </a>
                <a
                  href={`/api/dpp/storefront-kit?format=woocommerce&brand=${encodeURIComponent(
                    preGtinBrandSlug
                  )}&sku=${encodeURIComponent(preGtinSkuSlug)}${
                    licenseKey.trim()
                      ? `&license_key=${encodeURIComponent(licenseKey.trim())}`
                      : ""
                  }`}
                  data-testid="download-woocommerce-zip-kit-link"
                  className="inline-flex min-h-[36px] min-w-[24px] items-center rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-semibold text-slate-100 hover:bg-slate-700"
                >
                  60s WooCommerce Plugin (.zip &lt;8KB)
                </a>
                <button
                  type="button"
                  data-testid="verify-live-storefront-embed-button"
                  disabled={busyAction === "verify-storefront-embed"}
                  onClick={handleVerifyLiveStorefrontEmbed}
                  className="inline-flex min-h-[36px] min-w-[24px] items-center rounded-lg border border-emerald-400/40 bg-emerald-950/60 px-3 py-2 font-semibold text-emerald-100 hover:bg-emerald-900/70 disabled:opacity-50"
                >
                  1-Click Live Embed Verify
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
