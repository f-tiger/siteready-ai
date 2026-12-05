import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: __dirname,
    include: ["**/*.e2e.test.ts"],
    environment: "node",
    globalSetup: ["./global-setup.ts"],
    // next dev compiles routes on first hit; the flow is sequential by design.
    testTimeout: 120_000,
    hookTimeout: 150_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
