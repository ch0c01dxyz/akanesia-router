import { describe, expect, it, vi } from "vitest";
import { setCatalogSource } from "../../open-sse/providers/capabilities.js";

const db = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getCombos: vi.fn(),
  getCustomModels: vi.fn(async () => []),
  getModelAliases: vi.fn(async () => ({})),
}));

vi.mock("@/lib/localDb", () => db);
vi.mock("@/lib/disabledModelsDb", () => ({
  getDisabledModels: vi.fn(async () => ({})),
}));

const { buildModelsList, invalidateModelsCache } = await import("../../src/app/api/v1/models/route.js");

// Seat combo "model(max)" adalah thinking override, bukan id model lain:
// capabilities + window combo harus di-resolve dari model dasarnya.
// Tanpa strip, "claude-haiku-5-5(max)" jatuh ke fallback generik
// (contextWindow 200k) padahal "claude-haiku-5-5" eksak = 1M.
async function comboEntry(seat) {
  db.getProviderConnections.mockResolvedValue([{
    id: 1,
    provider: "claude",
    isActive: true,
    apiKey: "test-key",
    providerSpecificData: { enabledModels: ["claude-haiku-5-5"] },
  }]);
  db.getCombos.mockResolvedValue([{ name: "max-seat-combo", models: [seat] }]);
  setCatalogSource(null);
  invalidateModelsCache();
  const models = await buildModelsList(["llm"]);
  return models.find((m) => m.id === "max-seat-combo");
}

describe("/v1/models combo-seat (max) striping", () => {
  it("seat 'cc/claude-haiku-5-5(max)' mempublikasikan window model dasar (1M)", async () => {
    const entry = await comboEntry("cc/claude-haiku-5-5(max)");
    expect(entry).toBeDefined();
    expect(entry.context_length).toBe(1000000);
    expect(entry.max_completion_tokens).toBe(128000);
    expect(entry.capabilities.contextWindow).toBe(1000000);
    expect(entry.capabilities.maxOutput).toBe(128000);
  });

  it("seat tanpa suffix memberi hasil yang sama (kontrol)", async () => {
    const entry = await comboEntry("cc/claude-haiku-5-5");
    expect(entry).toBeDefined();
    expect(entry.context_length).toBe(1000000);
    expect(entry.capabilities.contextWindow).toBe(1000000);
  });
});
