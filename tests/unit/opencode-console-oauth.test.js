// OpenCode Console device sign-in: mode auth kedua untuk Go dan Zen.
// Token hasil sign-in dipakai sebagai bearer inference; bridge opencode2 lokal
// tidak disentuh jalur ini.
import { describe, it, expect, vi, afterEach } from "vitest";
import opencodeConsole from "../../src/lib/oauth/providers/opencode-console.js";
import { getProvider } from "../../src/lib/oauth/providers/index.js";
import { AI_PROVIDERS } from "../../src/shared/constants/providers.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("opencode-go/zen registry (oauth + apikey)", () => {
  it("keeps API-key mode and adds Console sign-in to both", () => {
    for (const id of ["opencode-go", "opencode-zen"]) {
      expect(AI_PROVIDERS[id].authModes).toEqual(["oauth", "apikey"]);
      expect(AI_PROVIDERS[id].hasOAuth).toBe(true);
      expect(getProvider(id)).toBe(opencodeConsole);
    }
    expect(opencodeConsole.flowType).toBe("device_code");
    expect(opencodeConsole.config.clientId).toBe("opencode-cli");
  });
});

describe("OpenCode Console device flow", () => {
  it("requests a device code and absolutizes the verification URL", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      device_code: "dev-1",
      user_code: "ABCD",
      verification_uri: "/console/device?user_code=ABCD",
      expires_in: 600,
      interval: 5,
    }));
    vi.stubGlobal("fetch", fetchMock);

    const data = await opencodeConsole.requestDeviceCode(opencodeConsole.config);

    expect(fetchMock.mock.calls[0][0]).toBe("https://opencode.ai/console/auth/device/code");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      client_id: "opencode-cli",
      supports_org_scope: true,
    });
    expect(data.device_code).toBe("dev-1");
    expect(data.verification_uri).toBe("https://opencode.ai/console/device?user_code=ABCD");
  });

  it("polls, enriches identity/org, and maps tokens", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const href = String(url);
      if (href.endsWith("/auth/device/token")) {
        return jsonResponse({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, org_id: "org-2" });
      }
      if (href.endsWith("/api/user")) return jsonResponse({ id: "u1", email: "u@example.com" });
      if (href.endsWith("/api/orgs")) return jsonResponse([{ id: "org-1", name: "A" }, { id: "org-2", name: "B" }]);
      throw new Error(`unexpected ${href}`);
    }));

    const result = await opencodeConsole.pollToken(opencodeConsole.config, "dev-1");
    expect(result.ok).toBe(true);
    const tokens = opencodeConsole.mapTokens(result.data);
    expect(tokens.accessToken).toBe("at-1");
    expect(tokens.refreshToken).toBe("rt-1");
    expect(tokens.email).toBe("u@example.com");
    expect(tokens.providerSpecificData).toMatchObject({
      authMethod: "oauth",
      accountId: "u1",
      orgId: "org-2",
      orgName: "B",
    });
  });

  it("surfaces a pending poll as an error payload, not a throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      jsonResponse({ error: "authorization_pending" }, 400)));

    const result = await opencodeConsole.pollToken(opencodeConsole.config, "dev-1");
    expect(result).toEqual({
      ok: true,
      data: { error: "authorization_pending", error_description: undefined },
    });
  });
});
