import { describe, expect, it } from "vitest";
import { oauthErrorForLog } from "../../open-sse/services/tokenRefresh/providers.js";

describe("oauthErrorForLog (Scope B item 20)", () => {
  it("keeps code + description, drops raw body fields", () => {
    const out = oauthErrorForLog(JSON.stringify({
      error: "invalid_grant",
      error_description: "refresh token expired",
      refresh_token: "rt_1234567890abcdefghijklmnopqrstuvwxyz",
    }));
    expect(out).toContain("invalid_grant");
    expect(out).toContain("refresh token expired");
    expect(out).not.toContain("rt_1234");
  });

  it("redacts long token-like strings in plain text", () => {
    const out = oauthErrorForLog("failed access_token=abcdefghijklmnopqrstuvwxyz0123456789XYZ");
    expect(out).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(out).toContain("[redacted]");
  });

  it("empty body becomes a stable placeholder", () => {
    expect(oauthErrorForLog("")).toBe("oauth_error");
  });
});
