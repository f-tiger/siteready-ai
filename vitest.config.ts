import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: {
    jsx: "automatic",
  },
  resolve: {
    alias: [
      { find: /^@\/(.*)$/, replacement: path.resolve(__dirname, "./apps/web/src/$1") },
      {
        find: "@siteready/core-audit",
        replacement: path.resolve(__dirname, "./packages/core-audit/src/index.ts"),
      },
      {
        find: "next/server",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/next/server.js"),
      },
      {
        find: "next/navigation",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/next/navigation.js"),
      },
      {
        find: "next/headers",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/next/headers.js"),
      },
      {
        find: "next/link",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/next/link.js"),
      },
      {
        find: "react-dom/server",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/react-dom/server.node.js"),
      },
      {
        find: "react/jsx-dev-runtime",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/react/jsx-dev-runtime.js"),
      },
      {
        find: "react/jsx-runtime",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/react/jsx-runtime.js"),
      },
      {
        find: /^react$/,
        replacement: path.resolve(__dirname, "./apps/web/node_modules/react/index.js"),
      },
      {
        find: /^react-dom$/,
        replacement: path.resolve(__dirname, "./apps/web/node_modules/react-dom/index.js"),
      },
      {
        find: "lucide-react",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/lucide-react"),
      },
      {
        find: "pdf-lib",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/pdf-lib"),
      },
      {
        find: "fflate",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/fflate"),
      },
      {
        find: "uqr",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/uqr"),
      },
      {
        find: "zod",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/zod"),
      },
      {
        find: "@opennextjs/cloudflare",
        replacement: path.resolve(__dirname, "./apps/web/node_modules/@opennextjs/cloudflare"),
      },
    ],
  },
  test: {
    environment: "node",
    include: ["tests/*.test.{ts,tsx}"],
  },
});
