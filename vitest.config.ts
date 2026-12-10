import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: {
    jsx: "automatic",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./apps/web/src"),
      "@siteready/core-audit": path.resolve(__dirname, "./packages/core-audit/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/*.test.{ts,tsx}"],
  },
});
