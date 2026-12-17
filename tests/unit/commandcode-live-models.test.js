import { describe, expect, it, vi } from "vitest";

import {
  COMMANDCODE_MODELS_URL,
  parseCommandCodeModels,
  resolveCommandCodeModels,
} from "../../open-sse/services/commandcodeModels.js";

const routeDb = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getCombos: vi.fn(async () => []),
  getCustomModels: vi.fn(async () => []),
  getModelAliases: vi.fn(async () => ({})),
}));

vi.mock("@/lib/localDb", () => routeDb);
vi.mock("@/lib/disabledModelsDb", () => ({
  getDisabledModels: vi.fn(async () => ({})),
}));

const { buildModelsList, invalidateModelsCache } = await import("../../src/app/api/v1/models/route.js");

// CommandCode live catalog (fa73c938): katalog publik vendor, entri `hidden`
// disembunyikan (alias free/stealth yang CLI-nya sendiri tidak tampilkan).
// Gagal fetch / non-2xx → null agar pemanggil fallback ke registry statis.

const catalog = {
  catalogVersion: "catalog-abc123",
  object: "list",
  refreshAfterSeconds: 900,
  data: [
    {
      id: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5",
      context_length: 1000000,
      inputModalities: ["text", "image"],
      reasoningEfforts: ["low", "medium", "high"],
      display: { label: "Claude Sonnet 5.5", description: "best combo of speed & intelligence" },
    },
    {
      id: "deepseek/deepseek-v4.1-flash-fast",
      name: "DeepSeek V4.1 Flash Fast",
      context_length: 1000000,
      maxOutputTokens: 262144,
      inputModalities: ["text"],
      reasoningEfforts: null,
      display: { label: "DeepSeek V4.1 Flash Fast (latest)", description: "High throughput V4.1 Flash" },
    },
    {
      id: "stealth/glyph-cluster:free",
      hidden: true,
      context_length: 256000,
      inputModalities: ["text"],
      reasoningEfforts: ["high"],
      display: { label: "Glyph Cluster" },
    },
  ],
};

describe("parseCommandCodeModels", () => {
  it("memetakan display copy + capability flags, membuang entri hidden", () => {
    const models = parseCommandCodeModels(catalog);
    expect(models.map((m) => m.id)).toEqual([
      "claude-sonnet-5-5",
      "deepseek/deepseek-v4.1-flash-fast",
    ]);
    const sonnet = models[0];
    expect(sonnet).toMatchObject({
      name: "Claude Sonnet 5.5",
      description: "best combo of speed & intelligence",
      contextLength: 1000000,
      isVL: true,
      isReasoning: true,
    });
    const flash = models[1];
    expect(flash).toMatchObject({ name: "DeepSeek V4.1 Flash Fast (latest)", maxOutputTokens: 262144, isVL: false, isReasoning: false });
  });

  it("data bukan array / kosong → []", () => {
    expect(parseCommandCodeModels(null)).toEqual([]);
    expect(parseCommandCodeModels({})).toEqual([]);
    expect(parseCommandCodeModels({ data: [{ hidden: true, id: "x" }] })).toEqual([]);
  });
});

describe("resolveCommandCodeModels", () => {
  it("GET katalog dengan header identitas CLI dari registry", async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, headers: options?.headers });
      return { ok: true, json: async () => catalog };
    };
    const result = await resolveCommandCodeModels(fetchImpl);
    expect(result.models).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(COMMANDCODE_MODELS_URL);
    expect(calls[0].headers["x-command-code-version"]).toBe("1.96.1");
    expect(calls[0].headers["x-cli-environment"]).toBe("cli");
    expect(JSON.stringify(calls[0].headers)).not.toContain("user_");
  });

  it("non-2xx / throw / katalog kosong → null (fallback statis)", async () => {
    expect(await resolveCommandCodeModels(async () => ({ ok: false, json: async () => ({}) }))).toBe(null);
    expect(await resolveCommandCodeModels(async () => { throw new Error("down"); })).toBe(null);
    expect(await resolveCommandCodeModels(async () => ({ ok: true, json: async () => ({ data: [] }) }))).toBe(null);
  });
});

describe("/v1/models commandcode live resolver (fa73c938)", () => {
  it("mengiklankan id katalog live sebagai cmc/<id>", async () => {
    // Stub SETELAH import route di atas: proxyFetch menimpa globalThis.fetch saat import.
    vi.stubGlobal("fetch", async (url) => {
      if (String(url) !== COMMANDCODE_MODELS_URL) return new Response("unexpected url", { status: 404 });
      return Response.json(catalog);
    });
    try {
      routeDb.getProviderConnections.mockResolvedValue([{
        id: 1,
        provider: "commandcode",
        isActive: true,
        apiKey: "user_test",
        providerSpecificData: {},
      }]);
      invalidateModelsCache();
      const models = await buildModelsList(["llm"]);
      const ids = models.filter((m) => m.id.startsWith("cmc/")).map((m) => m.id);
      expect(ids).toContain("cmc/claude-sonnet-5-5");
      expect(ids).toContain("cmc/deepseek/deepseek-v4.1-flash-fast");
      expect(ids).not.toContain("cmc/stealth/glyph-cluster:free");
      const sonnet = models.find((m) => m.id === "cmc/claude-sonnet-5-5");
      expect(sonnet.name).toBe("Claude Sonnet 5.5");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("katalog gagal → fallback ke registry statis", async () => {
    // Stub SETELAH import route di atas: proxyFetch menimpa globalThis.fetch saat import.
    vi.stubGlobal("fetch", async () => new Response("boom", { status: 500 }));
    try {
      routeDb.getProviderConnections.mockResolvedValue([{
        id: 1,
        provider: "commandcode",
        isActive: true,
        apiKey: "user_test",
        providerSpecificData: {},
      }]);
      invalidateModelsCache();
      const models = await buildModelsList(["llm"]);
      const ids = models.filter((m) => m.id.startsWith("cmc/")).map((m) => m.id);
      // Registry statis tetap tampil (mis. id katalog statis pertama).
      expect(ids.length).toBeGreaterThan(0);
      expect(ids).toContain("cmc/deepseek/deepseek-v4-pro");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
