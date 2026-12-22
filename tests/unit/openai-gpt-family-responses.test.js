import { describe, it, expect } from "vitest";
import {
  getModelTargetFormat,
  isOpenAIResponsesFamilyModel,
  getProviderModels,
} from "../../open-sse/config/providerModels.js";
import { DefaultExecutor } from "../../open-sse/executors/default.js";

describe("OpenAI GPT-6/5.6+ Responses routing", () => {
  it("routes catalogued and uncatalogued family ids to Responses", () => {
    for (const id of ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6", "gpt-7-future"]) {
      expect(getModelTargetFormat("openai", id)).toBe("openai-responses");
    }
  });

  it("leaves older and non-chat ids on Chat Completions", () => {
    for (const id of ["gpt-5.5", "gpt-5.4", "gpt-4o", "gpt-6-image-1", "gpt-5.6-audio-preview"]) {
      expect(isOpenAIResponsesFamilyModel(id)).toBe(false);
      expect(getModelTargetFormat("openai", id)).not.toBe("openai-responses");
    }
    // Family rule is scoped to the openai provider only.
    expect(getModelTargetFormat("openrouter", "gpt-6.2-sol")).not.toBe("openai-responses");
  });

  it("executor URL follows the Responses body", () => {
    const ex = new DefaultExecutor("openai");
    expect(ex.buildUrl("gpt-6.3-astra", true, 0, {})).toBe("https://api.openai.com/v1/responses");
    expect(ex.buildUrl("gpt-5.6-sol", true, 0, {})).toBe("https://api.openai.com/v1/responses");
    expect(ex.buildUrl("gpt-5.5", true, 0, {})).toBe(
      "https://api.openai.com/v1/chat/completions"
    );
  });

  it("gpt-6.3-astra is catalogued on openai (cx/ prefixed entry pre-exists)", () => {
    expect(getProviderModels("openai").some((m) => m.id === "gpt-6.3-astra")).toBe(true);
  });
});
