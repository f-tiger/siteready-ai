import { describe, expect, it } from "vitest";
import { signUnlockToken, verifyUnlockToken } from "../lib/unlock-token";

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
