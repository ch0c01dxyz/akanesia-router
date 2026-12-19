// Scope B item 11: embeddings upstream HTTP 200 error envelopes must not
// pass as success (OmniRoute fbd9f23c81).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../open-sse/executors/index.js", () => ({
  getExecutor: vi.fn(() => ({ refreshCredentials: vi.fn().mockResolvedValue(null) })),
  hasSpecializedExecutor: vi.fn(() => false),
}));
vi.mock("../../open-sse/services/tokenRefresh.js", () => ({
  refreshWithRetry: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({ default: vi.fn() }));

import { handleEmbeddingsCore } from "../../open-sse/handlers/embeddingsCore.js";

const options = (onRequestSuccess = vi.fn()) => ({
  body: { model: "text-embedding-ada-002", input: "hello" },
  modelInfo: { provider: "openai", model: "text-embedding-ada-002" },
  credentials: { apiKey: "sk-test" },
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  onRequestSuccess,
});
const ok200 = (body) => new Response(JSON.stringify(body), {
  status: 200, headers: { "Content-Type": "application/json" },
});

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("embeddings HTTP 200 error envelope", () => {
  it.each([
    [{ error: { message: "quota exceeded", code: "insufficient_quota" } }, "quota exceeded"],
    [{ error: "model overloaded" }, "model overloaded"],
    [{ response: { error: { message: "nested failure" } } }, "nested failure"],
    [{ errors: [{ message: "batch item rejected" }] }, "batch item rejected"],
    [{ errors: ["plain string failure"] }, "plain string failure"],
  ])("%j → structured 502, no success callback", async (payload, message) => {
    vi.mocked(fetch).mockResolvedValueOnce(ok200(payload));
    const onRequestSuccess = vi.fn();
    const result = await handleEmbeddingsCore(options(onRequestSuccess));
    expect(result.success).toBe(false);
    expect(result.status).toBe(502);
    expect(result.error).toContain(message);
    expect(onRequestSuccess).not.toHaveBeenCalled();
    const body = await result.response.json();
    expect(body.error.message).toContain(message);
  });

  it("normal success (error: null / errors: []) still passes", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(ok200({
      object: "list",
      data: [{ object: "embedding", index: 0, embedding: [0.1] }],
      model: "text-embedding-ada-002",
      usage: { prompt_tokens: 1, total_tokens: 1 },
      error: null,
      errors: [],
    }));
    const result = await handleEmbeddingsCore(options());
    expect(result.success).toBe(true);
    expect(result.response.status).toBe(200);
  });
});
