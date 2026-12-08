import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SiteHeader } from "@/components/SiteChrome";
import {
  FLOW_COOKIE,
  HEADER_VERSION,
  HOST,
  HUB,
  SESSION_COOKIE,
  VERSION,
  handleFleetAccountRequest,
  publicReturnPath,
  randomToken,
} from "@/lib/fleet-account";

describe("SiteReady Fleet Account integration", () => {
  it("allows clean public paths and rejects private/unlock/report/external paths", () => {
    expect(publicReturnPath("/")).toBe("/");
    expect(publicReturnPath("/wcag-checker")).toBe("/wcag-checker");
    expect(publicReturnPath("/llms-txt-generator")).toBe("/llms-txt-generator");
    expect(publicReturnPath("/pricing")).toBe("/pricing");
    for (const bad of [
      "https://evil.example/x",
      "//evil.example/x",
      "/unlock",
      "/unlock/token",
      "/report",
      "/report?checkout_id=123",
      "/auth/account",
      "/api/scan",
      "/checkout",
    ]) {
      expect(publicReturnPath(bad)).toBeNull();
    }
  });

  it("renders integrated Fleet header on public pages and omits it on privatePage", () => {
    const pubHtml = renderToStaticMarkup(<SiteHeader />);
    expect(pubHtml).toContain(`data-fleet-header="${HEADER_VERSION}"`);
    expect(pubHtml).toContain('href="/auth/account?next=%2F&amp;lang=en"');
    expect(pubHtml).toContain('src="/auth/nav.js"');
    expect(pubHtml).not.toContain('<nav class="fleet-account-entry"');

    const privHtml = renderToStaticMarkup(<SiteHeader privatePage />);
    expect(privHtml).not.toContain("data-fleet-header=");
    expect(privHtml).not.toContain("/auth/account");
    expect(privHtml).not.toContain("/auth/nav.js");
  });

  it("serves anonymous /auth/status with no-store and zero upstream hub calls", async () => {
    const fetcher = vi.fn();
    const res = await handleFleetAccountRequest(
      new Request(`https://${HOST}/auth/status`),
      ["status"],
      fetcher as unknown as typeof fetch
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(await res.json()).toEqual({ ok: true, user: null });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("serves private /auth/account with version header, data-fleet-start, noindex, and zero GA4", async () => {
    const res = await handleFleetAccountRequest(
      new Request(`https://${HOST}/auth/account?next=%2Fwcag-checker&lang=en`),
      ["account"]
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Fleet-Account-Version")).toBe(VERSION);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("X-Robots-Tag")).toContain("noindex");
    const html = await res.text();
    expect(html).toContain("data-fleet-start");
    expect(html).toContain('href="/wcag-checker"');
    expect(html).not.toContain("googletagmanager");
  });

  it("executes PKCE S256 redirect, callback state verification, hub exchange, and CSRF-guarded logout", async () => {
    const start = await handleFleetAccountRequest(
      new Request(`https://${HOST}/auth/google?next=%2Fpricing&lang=en`),
      ["google"]
    );
    expect(start.status).toBe(303);
    const target = new URL(start.headers.get("Location")!);
    expect(target.origin).toBe(HUB);
    expect(target.pathname).toBe("/en/account");
    expect(target.searchParams.get("fleet")).toBe(HOST);
    const flowCookie = start.headers.get("Set-Cookie")!.split(";")[0];
    expect(flowCookie.startsWith(`${FLOW_COOKIE}=`)).toBe(true);

    const sessionToken = randomToken();
    const code = randomToken();
    const hubMock = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.action === "exchange") {
        expect(body.host).toBe(HOST);
        expect(body.code).toBe(code);
        return Response.json({ ok: true, token: sessionToken });
      }
      if (body.action === "session") {
        return Response.json({ ok: true, user: { id: "u1", username: "MakerOne", email: "m@example.test" } });
      }
      return Response.json({ ok: true });
    });

    const badCb = await handleFleetAccountRequest(
      new Request(`https://${HOST}/auth/callback?code=${code}&state=wrong`, {
        headers: { Cookie: flowCookie },
      }),
      ["callback"],
      hubMock as unknown as typeof fetch
    );
    expect(badCb.status).toBe(400);

    const goodCb = await handleFleetAccountRequest(
      new Request(
        `https://${HOST}/auth/callback?code=${code}&state=${target.searchParams.get("state")}`,
        { headers: { Cookie: flowCookie } }
      ),
      ["callback"],
      hubMock as unknown as typeof fetch
    );
    expect(goodCb.status).toBe(303);
    expect(goodCb.headers.get("Location")).toBe("/pricing");
    const setCookie = goodCb.headers.get("Set-Cookie") || "";
    expect(setCookie).toContain(`${SESSION_COOKIE}=${sessionToken}`);

    const authedStatus = await handleFleetAccountRequest(
      new Request(`https://${HOST}/auth/status`, {
        headers: { Cookie: `${SESSION_COOKIE}=${sessionToken}` },
      }),
      ["status"],
      hubMock as unknown as typeof fetch
    );
    expect(await authedStatus.json()).toEqual({ ok: true, user: { username: "MakerOne" } });

    const csrfLogout = await handleFleetAccountRequest(
      new Request(`https://${HOST}/auth/logout`, {
        method: "POST",
        headers: { Origin: "https://evil.example", Cookie: `${SESSION_COOKIE}=${sessionToken}` },
      }),
      ["logout"],
      hubMock as unknown as typeof fetch
    );
    expect(csrfLogout.status).toBe(403);

    const validLogout = await handleFleetAccountRequest(
      new Request(`https://${HOST}/auth/logout`, {
        method: "POST",
        headers: { Origin: `https://${HOST}`, Cookie: `${SESSION_COOKIE}=${sessionToken}` },
      }),
      ["logout"],
      hubMock as unknown as typeof fetch
    );
    expect(validLogout.status).toBe(200);
  });
});
