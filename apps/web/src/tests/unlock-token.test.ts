import { describe, expect, it } from "vitest";
import {
  readCookie,
  signLicenseSession,
  signUnlockToken,
  verifyLicenseSession,
  verifyUnlockToken,
} from "../lib/unlock-token";

describe("stateless unlock token signing & verification", () => {
  const secret = "whsec_stateless_unlock_secret";

  it("signs and verifies a valid stateless unlock token", () => {
    const token = signUnlockToken(
      { checkoutId: "ch_999", targetUrl: "https://example.com" },
      secret,
      { nowEpochSec: 1_700_000_000, ttlSeconds: 3600 }
    );

    const payload = verifyUnlockToken(token, secret, { nowEpochSec: 1_700_000_100 });
    expect(payload).toEqual({
      checkoutId: "ch_999",
      targetUrl: "https://example.com",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });
  });

  it("rejects expired tokens", () => {
    const token = signUnlockToken(
      { checkoutId: "ch_999", targetUrl: "https://example.com" },
      secret,
      { nowEpochSec: 1_700_000_000, ttlSeconds: 60 }
    );

    expect(verifyUnlockToken(token, secret, { nowEpochSec: 1_700_000_061 })).toBeNull();
  });

  it("rejects tampered payload or wrong secret", () => {
    const token = signUnlockToken(
      { checkoutId: "ch_999", targetUrl: "https://example.com" },
      secret,
      { nowEpochSec: 1_700_000_000, ttlSeconds: 3600 }
    );

    const [encoded, sig] = token.split(".");
    const tampered = `${encoded}a.${sig}`;

    expect(verifyUnlockToken(tampered, secret, { nowEpochSec: 1_700_000_010 })).toBeNull();
    expect(verifyUnlockToken(token, "different_secret", { nowEpochSec: 1_700_000_010 })).toBeNull();
  });
});

describe("stateless license session cookie", () => {
  const secret = "whsec_license_session_secret";
  const input = {
    licenseKey: "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY",
    instances: { "example.com": "inst_1", "example.org": "inst_2" },
  };

  it("round-trips key + domain instances and enforces the 30-day expiry", () => {
    const token = signLicenseSession(input, secret, { nowEpochSec: 1_700_000_000 });
    expect(verifyLicenseSession(token, secret, { nowEpochSec: 1_700_000_100 })).toEqual({
      ...input,
      iat: 1_700_000_000,
      exp: 1_700_000_000 + 60 * 60 * 24 * 30,
    });
    expect(
      verifyLicenseSession(token, secret, { nowEpochSec: 1_700_000_000 + 60 * 60 * 24 * 30 + 1 })
    ).toBeNull();
  });

  it("rejects tampering, wrong secrets and cross-token replay in both directions", () => {
    const now = { nowEpochSec: 1_700_000_000 };
    const license = signLicenseSession(input, secret, now);
    const [encoded, sig] = license.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...input, licenseKey: "STOLE-NKEY0-00000-00000-00000", iat: 1, exp: 9_999_999_999 })
    ).toString("base64url");

    expect(verifyLicenseSession(`${forged}.${sig}`, secret, now)).toBeNull();
    expect(verifyLicenseSession(`${encoded}.${"0".repeat(64)}`, secret, now)).toBeNull();
    expect(verifyLicenseSession(license, "other_secret", now)).toBeNull();

    const unlock = signUnlockToken({ checkoutId: "ch_1", targetUrl: "https://example.com" }, secret, now);
    expect(verifyLicenseSession(unlock, secret, now)).toBeNull();
    expect(verifyUnlockToken(license, secret, now)).toBeNull();
  });

  it("readCookie extracts named cookies from a Cookie header", () => {
    const header = "a=1; siteready_license=abc.def; siteready_unlock=x%2Ey";
    expect(readCookie(header, "siteready_license")).toBe("abc.def");
    expect(readCookie(header, "siteready_unlock")).toBe("x.y");
    expect(readCookie(header, "missing")).toBeNull();
    expect(readCookie(null, "a")).toBeNull();
  });
});

