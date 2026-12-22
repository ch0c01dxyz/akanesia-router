import { describe, it, expect } from "vitest";
import {
  getProviderModels,
  getModelUpstreamId,
  getModelTargetFormat,
  isValidModel,
} from "../../open-sse/config/providerModels.js";
import REGISTRY from "../../open-sse/providers/registry/index.js";
import { stripUnsupportedParams } from "../../open-sse/translator/concerns/paramSupport.js";
import { DefaultExecutor } from "../../open-sse/executors/default.js";

const ids = (alias) => getProviderModels(alias).map((m) => m.id);

describe("Scope B provider catalog retirements", () => {
  it("logfare and tencent-aistudio-web are hidden, not deleted", () => {
    for (const id of ["logfare", "tencent-aistudio-web"]) {
      const entry = REGISTRY.find((r) => r.id === id);
      expect(entry).toBeTruthy();
      expect(entry.hidden).toBe(true);
    }
  });

  it("agnes seed drops retired agnes-2.5-flash, keeps UNKNOWN pro seeds", () => {
    expect(ids("agnes")).not.toContain("agnes-2.5-flash");
    expect(ids("agnes")).toContain("agnes-3.0-flash");
    expect(ids("agnes")).toContain("agnes-2.5-pro");
  });

  it("anthropic catalog uses dashed ids and drops retired 4.5", () => {
    const a = ids("anthropic");
    for (const id of ["claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5-20251001"]) {
      expect(a).toContain(id);
    }
    for (const id of ["claude-opus-4.8", "claude-opus-4.5", "claude-sonnet-4.5", "claude-haiku-4.5"]) {
      expect(a).not.toContain(id);
    }
    const sonnet55 = getProviderModels("anthropic").find((m) => m.id === "claude-sonnet-5-5");
    expect(sonnet55.contextLength).toBe(1000000);
  });

  it("old dotted combo ids still resolve to the dashed upstream id", () => {
    expect(isValidModel("anthropic", "claude-opus-4.8")).toBe(true);
    expect(getModelUpstreamId("anthropic", "claude-opus-4.8")).toBe("claude-opus-4-8");
    expect(getModelUpstreamId("anthropic", "claude-haiku-4.5")).toBe("claude-haiku-4-5-20251001");
    // Retired 4.5 has no dashed entry: stays invalid, fails loudly.
    expect(isValidModel("anthropic", "claude-opus-4.5")).toBe(false);
  });

  it("claude (cc) catalog drops retired dated 4.5 ids", () => {
    expect(ids("cc")).not.toContain("claude-opus-4-5-20251101");
    expect(ids("cc")).not.toContain("claude-sonnet-4-5-20250929");
  });

  it("mai-code-2-flash in, mai-1.1 alias redirects to it", () => {
    expect(ids("gh")).toContain("mai-code-2-flash");
    expect(getModelUpstreamId("gh", "mai-code-1.1-flash")).toBe("mai-code-2-flash");
    expect(ids("ghe-copilot")).toContain("mai-code-2-flash");
    expect(getModelTargetFormat("ghe-copilot", "mai-code-2-flash")).toBe("openai-responses");
  });

  it("adaptive-only Claude strips top_p/top_k on any host spelling", () => {
    for (const model of [
      "claude-opus-4-8", "claude-opus-4.8", "claude-sonnet-5-5",
      "claude-fable-5", "claude-haiku-5-5", "anthropic/claude-opus-5-5",
    ]) {
      const body = { temperature: 0.7, top_p: 0.9, top_k: 40, max_tokens: 10 };
      stripUnsupportedParams("github", model, body);
      expect(body).toEqual({ max_tokens: 10 });
    }
    for (const model of ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5-20251001"]) {
      const body = { top_p: 0.9, top_k: 40 };
      stripUnsupportedParams("anthropic", model, body);
      expect(body).toEqual({ top_p: 0.9, top_k: 40 });
    }
  });

  it("MiniMax M4 media flags + opencode-go entry", () => {
    const cc = getProviderModels("cmd").find((m) => m.id === "minimax/minimax-m4");
    expect(cc.supportsVision).toBe(true);
    expect(cc.supportsVideo).toBe(true);
    const go = getProviderModels("opencode-go").find((m) => m.id === "minimax-m4");
    expect(go.supportsVision).toBe(true);
    expect(go.supportsVideo).toBe(true);
  });

  it("Command Code DeepSeek V4.1 / SubQ vision flags", () => {
    for (const id of ["deepseek/deepseek-v4.1-flash", "subquadratic/subq-savant-1.4"]) {
      expect(getProviderModels("cmd").find((m) => m.id === id).supportsVision).toBe(true);
    }
  });

  it("opencode-go glm-5.2 effort suffix reaches the wire id", () => {
    expect(ids("opencode-go")).toContain("glm-5.2-high");
    expect(ids("opencode-go")).toContain("glm-5.2-max");
    expect(getModelUpstreamId("opencode-go", "glm-5.2", { reasoning_effort: "high" })).toBe("glm-5.2-high");
    expect(getModelUpstreamId("opencode-go", "glm-5.2-max")).toBe("glm-5.2-max");
  });

  it("xai sends one stable x-grok-conv-id per conversation", () => {
    const ex = new DefaultExecutor("xai");
    const creds = { apiKey: "k", connectionId: "c1" };
    const body = { messages: [{ role: "user", content: "hi" }] };
    const h1 = ex.buildHeaders(creds, true, null, "grok-4.7", body);
    const h2 = ex.buildHeaders(creds, true, null, "grok-4.7", {
      messages: [...body.messages, { role: "assistant", content: "yo" }, { role: "user", content: "again" }],
    });
    expect(h1["x-grok-conv-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(h2["x-grok-conv-id"]).toBe(h1["x-grok-conv-id"]);
    const none = ex.buildHeaders(creds, true, null, "grok-4.7", {});
    expect(none["x-grok-conv-id"]).toBeUndefined();
  });
});
