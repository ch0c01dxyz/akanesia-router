import { describe, expect, it } from "vitest";

import { getProviderModels, isValidModel } from "../../open-sse/config/providerModels.js";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";

const ids = (provider) => getProviderModels(provider).map((m) => m.id);

describe("Scope B provider/model registry (OmniRoute v3.8.56 sync)", () => {
  it("groq: model decommissioned tidak lagi terdaftar, yang aktif tetap ada", () => {
    for (const id of [
      "llama-3.3-70b-versatile",
      "meta-llama/llama-4-maverick-17b-128e-instruct",
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "groq/compound",
      "qwen/qwen3-32b",
      "qwen/qwen3.6-27b",
    ]) expect(ids("groq")).not.toContain(id);
    expect(ids("groq")).toContain("openai/gpt-oss-120b");
    expect(ids("groq")).toContain("qwen/qwen3.8-27b");
  });

  it("github: retired upstream hilang, model baru masuk, operator-choice dipertahankan", () => {
    for (const id of ["claude-opus-4.7", "claude-opus-4.6", "claude-opus-4.5", "claude-sonnet-4.5",
      "gemini-2.5-pro", "gemini-3.5-flash", "kimi-k2.7-code", "oswe-vscode-prime"])
      expect(ids("gh")).not.toContain(id);
    for (const id of ["gpt-6-astra", "claude-fable-5.1", "claude-sonnet-5.5", "gemini-3.8-flash", "kimi-k3"])
      expect(isValidModel("gh", id)).toBe(true);
    // Bukan retired upstream (annual-plan exception / operator choice di OmniRoute).
    expect(ids("gh")).toContain("claude-sonnet-4.6");
    expect(ids("gh")).toContain("gpt-5.5");
  });

  it("ghe-copilot: tambahan strip-ID masuk tanpa menghapus katalog lama", () => {
    for (const id of ["claude-sonnet-5-5", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-luna", "gpt-6-sol", "gpt-6-astra"])
      expect(isValidModel("ghe-copilot", id)).toBe(true);
    expect(ids("ghe-copilot")).toContain("gpt-5.4");
  });

  it("flagship resmi ter-resolve di anthropic/openai/gemini/vertex/bedrock", () => {
    for (const id of ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"])
      expect(isValidModel("anthropic", id)).toBe(true);
    for (const id of ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna"])
      expect(isValidModel("openai", id)).toBe(true);
    expect(isValidModel("gemini", "gemini-4-carbon")).toBe(true);
    expect(isValidModel("gemini", "gemini-4-neon")).toBe(true);
    expect(isValidModel("vertex", "gemini-4-hydrogen")).toBe(true);
    expect(isValidModel("vertex", "claude-opus-5-5")).toBe(true);
    expect(isValidModel("vertex-partner", "claude-haiku-5-5")).toBe(true);
    // MaaS pindah ke vertex-partner saja.
    expect(ids("vertex")).not.toContain("zai-org/glm-5-maas");
    expect(ids("vertex-partner")).toContain("zai-org/glm-5-maas");
    for (const id of ["us.anthropic.claude-fable-5-2", "us.anthropic.claude-opus-5-5", "us.anthropic.claude-haiku-5-5"])
      expect(isValidModel("br", id)).toBe(true);
  });

  it("kiro GPT-5.6: 12 entri context 1M di registry + capabilities", () => {
    const gpt56 = getProviderModels("kr").filter((m) => m.id.startsWith("gpt-5.6-"));
    expect(gpt56).toHaveLength(12);
    for (const m of gpt56) {
      expect(m.contextLength).toBe(1000000);
      expect(getCapabilitiesForModel("kiro", m.id).contextWindow).toBe(1000000);
    }
  });

  it("batch menengah + cursor opus-5-5 ter-resolve", () => {
    expect(isValidModel("zai", "glm-5.4")).toBe(true);
    expect(isValidModel("mistral", "mistral-large-4")).toBe(true);
    expect(isValidModel("mistral", "ministral-14b-latest")).toBe(true);
    expect(isValidModel("cohere", "command-a-plus-05-2026")).toBe(true);
    expect(isValidModel("inception", "mercury-2.5")).toBe(true);
    expect(isValidModel("stepfun", "step-5-preview")).toBe(true);
    expect(isValidModel("cu", "grok-4.7")).toBe(true);
    const opus = ids("cu").filter((id) => id.startsWith("claude-opus-5-5-"));
    expect(opus).toHaveLength(10);
  });

  it("command code: katalog Omni lengkap di kedua entry, tanpa duplikat", () => {
    for (const provider of ["cmd", "commandcode"]) {
      const list = ids(provider);
      expect(new Set(list).size).toBe(list.length);
      for (const id of ["claude-sonnet-5-5", "gpt-6.2-sol", "deepseek/deepseek-v4.1-flash-ultrafast",
        "moonshotai/Kimi-K3", "minimax/minimax-m4", "Qwen/Qwen4-Max", "google/gemini-4-neon"])
        expect(list).toContain(id);
    }
    expect(ids("cmd")).toHaveLength(113);
    expect(ids("commandcode")).toHaveLength(115);
  });
});
