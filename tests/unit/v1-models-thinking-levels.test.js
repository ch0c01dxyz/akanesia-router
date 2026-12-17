import { describe, expect, it, vi } from "vitest";
import { getThinkingLevels } from "../../open-sse/providers/thinkingLevels.js";

const db = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getCombos: vi.fn(async () => []),
  getCustomModels: vi.fn(async () => []),
  getModelAliases: vi.fn(async () => ({})),
}));

vi.mock("@/lib/localDb", () => db);
vi.mock("@/lib/disabledModelsDb", () => ({
  getDisabledModels: vi.fn(async () => ({})),
}));

const { buildModelsList, invalidateModelsCache } = await import("../../src/app/api/v1/models/route.js");

async function listFor(providerId, modelId) {
  db.getProviderConnections.mockResolvedValue([{
    id: 1,
    provider: providerId,
    isActive: true,
    apiKey: "test-key",
    providerSpecificData: { enabledModels: [modelId] },
  }]);
  invalidateModelsCache();
  const models = await buildModelsList(["llm"]);
  return models.find((m) => m.id.endsWith(`/${modelId}`));
}

describe("/v1/models thinking_levels (7abc190d)", () => {
  it("publishes the same levels the dashboard picker uses", async () => {
    const entry = await listFor("claude", "claude-haiku-5-5");
    expect(entry).toBeDefined();
    expect(entry.thinking_levels).toEqual(getThinkingLevels("claude", "claude-haiku-5-5"));
    expect(entry.thinking_levels.length).toBeGreaterThan(0);
  });

  it("omits the field for models without reasoning", async () => {
    const entry = await listFor("openai", "gpt-4o");
    expect(entry).toBeDefined();
    expect(getThinkingLevels("openai", "gpt-4o")).toBe(null);
    expect(entry).not.toHaveProperty("thinking_levels");
  });
});

describe("/v1/models capabilities.effort_tiers", () => {
  it("publishes the synced tier set without 'none'", async () => {
    const entry = await listFor("claude", "claude-haiku-5-5");
    expect(entry).toBeDefined();
    // thinkingFormat haiku-5-5 = "claude-budget" (keputusan Egar di origin):
    // set level budget penuh tanpa "none".
    expect(entry.capabilities.effort_tiers).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(entry.capabilities.effort_tiers).not.toContain("none");
  });

  it("omits effort_tiers for models without reasoning", async () => {
    const entry = await listFor("openai", "gpt-4o");
    expect(entry).toBeDefined();
    expect(entry.capabilities?.effort_tiers).toBeUndefined();
  });

  it("excludes codex/glm/kimi — they keep their own -{effort} suffix mechanism", async () => {
    for (const [provider, model] of [["codex", "gpt-5.6"], ["glm", "glm-5.3"], ["kimi", "kimi-k3"]]) {
      const entry = await listFor(provider, model);
      expect(entry).toBeDefined();
      // thinking_levels tetap dipublikasi (picker membutuhkannya) …
      expect(getThinkingLevels(provider, model)).not.toBe(null);
      // … tapi effort_tiers tidak pernah muncul dari jalur ini.
      expect(entry.capabilities?.effort_tiers).toBeUndefined();
    }
  });
});
