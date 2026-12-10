import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BatteryPassportPayload } from "@/lib/dpp/schema";
import { WorkspaceClient } from "./WorkspaceClient";
import WorkspacePage from "./page";

/**
 * Pure SSR markup renderer for verifying the Trilingual Engineer Workspace
 * (`中文释义 | EN Regulatory Field | DE Public View`) and `canTransitionToPublished` button gate.
 */
export function renderWorkspacePageSsrHtml(initialPayload?: BatteryPassportPayload): string {
  if (initialPayload) {
    return renderToStaticMarkup(React.createElement(WorkspaceClient, { initialPayload }));
  }
  return renderToStaticMarkup(React.createElement(WorkspacePage));
}
