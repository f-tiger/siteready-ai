import { describe, expect, it } from "vitest";
import {
  MAX_HTML_BYTES,
  UrlGuardError,
  guardedFetchHtml,
  isBlockedIp,
  validateOutboundUrl,
} from "../src/url-guard.js";

const publicDnsLookup = async () => [{ address: "93.184.216.34", family: 4 }];

describe("url-guard SSRF & resource protection", () => {
  it("blocks non-HTTP(S) schemes", async () => {
    const blockedSchemes = [
      "file:///etc/passwd",
      "ftp://example.com/file.txt",
      "javascript:alert(1)",
      "data:text/html,<h1>Hi</h1>",
      "gopher://127.0.0.1:70/",
    ];

    for (const url of blockedSchemes) {
      await expect(validateOutboundUrl(url, { lookupFn: publicDnsLookup })).rejects.toMatchObject({
        code: "BLOCKED_SCHEME",
      });
    }
  });

  it("blocks localhost and private/link-local IPv4 & IPv6 ranges", async () => {
    const blockedUrls = [
      "http://localhost",
      "http://localhost:3000/admin",
      "http://sub.localhost/test",
      "http://127.0.0.1",
      "http://127.255.255.254",
      "http://10.0.0.1",
      "http://10.255.0.5",
      "http://172.16.0.1",
      "http://172.31.255.255",
      "http://192.168.0.1",
      "http://192.168.1.100",
      "http://169.254.169.254/latest/meta-data/",
      "http://0.0.0.0",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[fc00::1]/",
      "http://[fe80::1]/",
    ];

    for (const url of blockedUrls) {
      await expect(validateOutboundUrl(url, { lookupFn: publicDnsLookup })).rejects.toMatchObject({
        code: "BLOCKED_HOST",
      });
    }
  });

  it("identifies blocked IPv4 and IPv6 literals via isBlockedIp", () => {
    expect(isBlockedIp("127.0.0.1")).toBe(true);
    expect(isBlockedIp("10.1.2.3")).toBe(true);
    expect(isBlockedIp("172.16.0.1")).toBe(true);
    expect(isBlockedIp("172.32.0.1")).toBe(false);
    expect(isBlockedIp("192.0.0.1")).toBe(true);
    expect(isBlockedIp("192.0.2.1")).toBe(true);
    expect(isBlockedIp("192.168.1.1")).toBe(true);
    expect(isBlockedIp("169.254.169.254")).toBe(true);
    expect(isBlockedIp("198.18.0.1")).toBe(true);
    expect(isBlockedIp("198.51.100.5")).toBe(true);
    expect(isBlockedIp("203.0.113.9")).toBe(true);
    expect(isBlockedIp("224.0.0.1")).toBe(true);
    expect(isBlockedIp("240.0.0.1")).toBe(true);
    expect(isBlockedIp("255.255.255.255")).toBe(true);
    expect(isBlockedIp("::1")).toBe(true);
    expect(isBlockedIp("::127.0.0.1")).toBe(true);
    expect(isBlockedIp("::7f00:1")).toBe(true);
    expect(isBlockedIp("::ffff:169.254.169.254")).toBe(true);
    expect(isBlockedIp("::ffff:7f00:1")).toBe(true);
    expect(isBlockedIp("64:ff9b::127.0.0.1")).toBe(true);
    expect(isBlockedIp("64:ff9b::169.254.169.254")).toBe(true);
    expect(isBlockedIp("64:ff9b::93.184.216.34")).toBe(false);
    expect(isBlockedIp("2002:7f00:0001::1")).toBe(true);
    expect(isBlockedIp("2002:a9fe:a9fe::1")).toBe(true);
    expect(isBlockedIp("2001:db8::1")).toBe(true);
    expect(isBlockedIp("ff02::1")).toBe(true);
    expect(isBlockedIp("93.184.216.34")).toBe(false);
    expect(isBlockedIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("blocks hostnames whose DNS resolves to a private IP (DNS rebinding guard)", async () => {
    const privateLookup = async () => [{ address: "169.254.169.254", family: 4 }];
    await expect(
      validateOutboundUrl("https://evil.example.com", { lookupFn: privateLookup })
    ).rejects.toMatchObject({
      code: "BLOCKED_IP",
    });
  });

  it("re-validates redirect targets and blocks redirects to internal hosts", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      });

    await expect(
      guardedFetchHtml("https://example.com", undefined, {
        fetchFn: mockFetch,
        lookupFn: publicDnsLookup,
      })
    ).rejects.toMatchObject({
      code: "BLOCKED_HOST",
    });
  });

  it("enforces 1.5MB max HTML body size on declared Content-Length", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response("<html></html>", {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-length": String(MAX_HTML_BYTES + 1),
        },
      });

    await expect(
      guardedFetchHtml("https://example.com", undefined, {
        fetchFn: mockFetch,
        lookupFn: publicDnsLookup,
      })
    ).rejects.toMatchObject({
      code: "BODY_TOO_LARGE",
    });
  });

  it("enforces 1.5MB max HTML body size when streaming without Content-Length", async () => {
    const chunk = new Uint8Array(600_000).fill(65); // 600 KB
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.enqueue(chunk); // 1.8 MB total > 1.5 MiB
        controller.close();
      },
    });

    const mockFetch: typeof fetch = async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/html" },
      });

    await expect(
      guardedFetchHtml("https://example.com", undefined, {
        fetchFn: mockFetch,
        lookupFn: publicDnsLookup,
      })
    ).rejects.toMatchObject({
      code: "BODY_TOO_LARGE",
    });
  });

  it("enforces timeout abort", async () => {
    const mockFetch: typeof fetch = async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });

    await expect(
      guardedFetchHtml(
        "https://example.com",
        { timeoutMs: 25 },
        { fetchFn: mockFetch, lookupFn: publicDnsLookup }
      )
    ).rejects.toMatchObject({
      code: "TIMEOUT",
    });
  });

  it("allows valid public HTTPS HTML pages", async () => {
    const html = "<!doctype html><html lang='en'><head><title>OK</title></head><body><h1>Hello</h1></body></html>";
    const mockFetch: typeof fetch = async () =>
      new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });

    const result = await guardedFetchHtml("https://example.com/start", undefined, {
      fetchFn: mockFetch,
      lookupFn: publicDnsLookup,
    });

    expect(result).toBeInstanceOf(Object);
    expect(result.status).toBe(200);
    expect(result.origin).toBe("https://example.com");
    expect(result.html).toContain("<h1>Hello</h1>");
    expect(result.byteLength).toBe(Buffer.byteLength(html, "utf8"));
  });

  it("rejects non-HTML content types", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response('{"ok":true}', {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    await expect(
      guardedFetchHtml("https://example.com/api", undefined, {
        fetchFn: mockFetch,
        lookupFn: publicDnsLookup,
      })
    ).rejects.toBeInstanceOf(UrlGuardError);
  });
});
