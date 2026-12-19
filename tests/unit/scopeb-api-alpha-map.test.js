// Scope B item 10 (POST /v1/alpha/search) + item 16 (POST /v1/web/map):
// contract, gateway auth, per-key access, validation and SSRF rejection,
// with the upstream search/Firecrawl calls mocked at global fetch.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const fx = vi.hoisted(() => ({
  settings: { requireApiKey: false },
  connections: [{ provider: "tavily" }, { provider: "firecrawl" }],
  keys: {},
}));
const mocks = vi.hoisted(() => ({ getProviderCredentials: vi.fn() }));

vi.mock("@/lib/localDb", () => ({
  getSettings: async () => fx.settings,
  getCombos: async () => [],
  getProviderConnections: async () => fx.connections,
  getModelAliases: async () => ({}),
  getComboByName: async () => null,
  getProviderNodes: async () => [],
  getCustomModels: async () => [],
}));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async (k) => fx.keys[k] || null }));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: false })),
  clearAccountError: vi.fn(),
  extractApiKey: (request) => {
    const a = request.headers.get("Authorization");
    return a?.startsWith("Bearer ") ? a.slice(7) : request.headers.get("x-api-key");
  },
  isValidApiKey: async (k) => k === "sk-good",
}));
vi.mock("@/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: async (_p, c) => c,
  updateProviderCredentials: vi.fn(),
}));

const { handleAlphaSearch } = await import("../../src/sse/handlers/alphaSearch.js");
const { handleWebMap } = await import("../../src/sse/handlers/fetch.js");

const post = (path, body, key) => new Request(`http://localhost${path}`, {
  method: "POST",
  headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
  body: JSON.stringify(body),
});
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" },
});

beforeEach(() => {
  vi.clearAllMocks();
  fx.settings = { requireApiKey: false };
  fx.connections = [{ provider: "tavily" }, { provider: "firecrawl" }];
  fx.keys = {};
  mocks.getProviderCredentials.mockResolvedValue({ connectionId: "c1", connectionName: "mock", apiKey: "provider-key" });
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    const u = String(url);
    if (u.includes("api.tavily.com/search")) {
      return json({ results: [{ title: "T", url: "https://example.com/a", content: "snippet-a" }] });
    }
    if (u.includes("api.firecrawl.dev/v2/map")) {
      return json({ success: true, links: [{ url: "https://example.com/", title: "Home" }] });
    }
    return json({ error: "unexpected url" }, 500);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("POST /v1/alpha/search", () => {
  it("maps commands.search_query to the Codex output/results/usage shape", async () => {
    const res = await handleAlphaSearch(post("/v1/alpha/search", {
      model: "gpt-5-codex",
      commands: { search_query: [{ q: "hello", recency: 3, domains: ["example.com"] }, { q: "world" }] },
      response_length: "short",
    }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.encrypted_output).toBeNull();
    expect(body.results).toHaveLength(2);
    expect(body.results[0]).toEqual({ title: "T", url: "https://example.com/a", snippet: "snippet-a" });
    expect(body.output).toContain("T — https://example.com/a — snippet-a");
    expect(body.usage.queries_used).toBe(2);
    // recency/domains/max_results forwarded to the search provider request
    const [, init] = vi.mocked(fetch).mock.calls[0];
    const sent = JSON.parse(init.body);
    expect(sent.query).toBe("hello");
    expect(sent.max_results).toBe(3);
  });

  it("rejects unsupported commands and empty search_query with 400", async () => {
    for (const body of [
      { commands: { open: [{ ref_id: "x" }], search_query: [{ q: "a" }] } },
      { commands: { search_query: [] } },
      { commands: { search_query: [{ q: "  " }] } },
      { commands: { search_query: [{ q: "a" }] }, response_length: "huge" },
    ]) {
      const res = await handleAlphaSearch(post("/v1/alpha/search", body));
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toBeTruthy();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("enforces gateway API key when requireApiKey is on", async () => {
    fx.settings = { requireApiKey: true };
    const body = { commands: { search_query: [{ q: "a" }] } };
    expect((await handleAlphaSearch(post("/v1/alpha/search", body))).status).toBe(401);
    expect((await handleAlphaSearch(post("/v1/alpha/search", body, "sk-bad"))).status).toBe(401);
    expect((await handleAlphaSearch(post("/v1/alpha/search", body, "sk-good"))).status).toBe(200);
  });

  it("restricted key that may not use any search provider gets 403, no upstream call", async () => {
    fx.keys = { "sk-r": { id: "r", name: "r", access: { restricted: true, allow: ["openai/gpt-4o"] } } };
    const res = await handleAlphaSearch(post("/v1/alpha/search",
      { commands: { search_query: [{ q: "a" }] } }, "sk-r"));
    expect(res.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("POST /v1/web/map", () => {
  it("maps the request to Firecrawl /v2/map and returns links", async () => {
    const res = await handleWebMap(post("/v1/web/map", {
      url: "https://example.com", limit: 100, search: "docs",
      sitemap: "include", include_subdomains: true,
    }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.links[0].url).toBe("https://example.com/");
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toBe("https://api.firecrawl.dev/v2/map");
    expect(JSON.parse(init.body)).toEqual({
      url: "https://example.com", limit: 100, search: "docs",
      sitemap: "include", includeSubdomains: true,
    });
    expect(init.headers.authorization).toBe("Bearer provider-key");
  });

  it("rejects internal URLs (SSRF) and invalid options before any upstream call", async () => {
    for (const body of [
      { url: "http://127.0.0.1/admin" },
      { url: "http://169.254.169.254/latest/meta-data" },
      { url: "ftp://example.com" },
      { url: "https://example.com", limit: 0 },
      { url: "https://example.com", sitemap: "sometimes" },
      { url: "https://example.com", provider: "tavily" },
      {},
    ]) {
      const res = await handleWebMap(post("/v1/web/map", body));
      expect(res.status).toBe(400);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("enforces gateway API key and per-key access", async () => {
    fx.settings = { requireApiKey: true };
    expect((await handleWebMap(post("/v1/web/map", { url: "https://example.com" }))).status).toBe(401);
    fx.settings = { requireApiKey: false };
    fx.keys = { "sk-r": { id: "r", name: "r", access: { restricted: true, allow: ["tavily"] } } };
    const res = await handleWebMap(post("/v1/web/map", { url: "https://example.com" }, "sk-r"));
    expect(res.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("upstream error becomes the local error envelope with its status", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ error: "Insufficient credits" }, 402));
    const res = await handleWebMap(post("/v1/web/map", { url: "https://example.com" }));
    expect(res.status).toBe(402);
    expect((await res.json()).error.message).toContain("Insufficient credits");
  });

  it("no Firecrawl connection → 400 naming the provider", async () => {
    mocks.getProviderCredentials.mockResolvedValue(null);
    const res = await handleWebMap(post("/v1/web/map", { url: "https://example.com" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("firecrawl");
  });
});
