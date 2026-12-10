import type { Metadata } from "next";
import React from "react";
import { WorkspaceClient } from "./WorkspaceClient";
import { createInitialWorkspaceDraftPayload } from "./trilingual-catalog";

export const metadata: Metadata = {
  title: "EU Battery DPP Trilingual Engineer Workspace — Regulation (EU) 2023/1542",
  description:
    "Side-by-side Chinese, English, and German regulatory verification workspace for EU Battery Digital Product Passports (Regulation (EU) 2023/1542 Annex VI & Annex XIII), CMYK K100 QR print packs, and Self-Custody Escape Hatch bundles.",
};

export default function WorkspacePage() {
  const initialDraft = createInitialWorkspaceDraftPayload();
  return <WorkspaceClient initialPayload={initialDraft} />;
}
