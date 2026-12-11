import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";

export const E2E_PORT = Number(process.env.E2E_PORT ?? 3123);
export const E2E_BASE_URL = `http://localhost:${E2E_PORT}`;
export const E2E_WEBHOOK_SECRET = "whsec_e2e_local_only";
/** Sentinel value — the E2E suite asserts it never reaches any HTML/JS served to browsers. */
export const E2E_API_KEY_SENTINEL = "creem_e2e_sentinel_must_never_leak";

let server: ChildProcess | null = null;

async function waitForServer(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${E2E_BASE_URL}/robots.txt`);
      if (res.ok) return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`next dev did not become ready on ${E2E_BASE_URL}: ${String(lastErr)}`);
}

/**
 * Boots `next dev` for apps/web in Creem NON-PRODUCTION MOCK MODE
 * (CREEM_MOCK_MODE + CREEM_TEST_MODE, NODE_ENV=development). No real payment
 * is ever created; outbound site scans still go through the real url-guard.
 */
export default async function setup() {
  const webDir = path.resolve(__dirname, "../../apps/web");
  const nextBin = path.join(webDir, "node_modules/.bin/next");

  server = spawn(nextBin, ["dev", "-p", String(E2E_PORT)], {
    cwd: webDir,
    env: {
      ...process.env,
      NODE_ENV: "development",
      NEXT_TELEMETRY_DISABLED: "1",
      SITEReady_MCP_TELEMETRY_URL: "disabled",
      CREEM_MOCK_MODE: "true",
      CREEM_TEST_MODE: "true",
      CREEM_API_KEY: E2E_API_KEY_SENTINEL,
      CREEM_PRODUCT_ID: "prod_e2e_starter",
      CREEM_PRODUCT_ID_STARTER: "",
      CREEM_PRODUCT_ID_PRO: "prod_e2e_pro",
      CREEM_PRODUCT_ID_AGENCY: "prod_e2e_agency",
      CREEM_WEBHOOK_SECRET: E2E_WEBHOOK_SECRET,
      UNLOCK_TOKEN_SECRET: "",
      APP_URL: E2E_BASE_URL,
    },
    stdio: process.env.E2E_VERBOSE ? "inherit" : "ignore",
    detached: true,
  });

  await waitForServer(120_000);

  return async () => {
    if (server?.pid) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        server.kill("SIGTERM");
      }
    }
    server = null;
  };
}
