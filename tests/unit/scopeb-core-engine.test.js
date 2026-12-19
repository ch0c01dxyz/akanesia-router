/**
 * Scope B core engine: klasifikasi error request-scoped/concurrency,
 * signature thinking hasil translasi, argumen tool malformed, echo
 * reasoning DeepSeek, guard redirect SSRF, gzip Anthropic, no-log header,
 * mutasi translateRequest, Retry-After negatif.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { gunzipSync } from "node:zlib";

const dbMocks = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  updateProviderConnection: vi.fn(),
  getSettings: vi.fn(async () => ({})),
}));

vi.mock("@/lib/localDb", () => dbMocks);
vi.mock("@/lib/network/connectionProxy", () => ({
  pickProxyPoolId: vi.fn(),
  resolveConnectionProxyConfig: vi.fn(),
}));
vi.mock("@/shared/constants/providers.js", () => ({
  FREE_PROVIDERS: {},
  resolveProviderId: (provider) => provider,
}));
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn() }));

const { markAccountUnavailable } = await import("../../src/sse/services/auth.js");
const { classifyQuotaError, ERROR_CLASSES } = await import("../../open-sse/config/quotaErrorClasses.js");
const {
  isConcurrencyLimit429,
  isContentPolicyRefusal,
  isRequestLargerThanRateLimit,
} = await import("../../open-sse/config/errorConfig.js");
const { openAICompletionToClaudeMessage, MalformedToolCallArgumentsError, hasMalformedToolCallArguments } =
  await import("../../open-sse/translator/concerns/claudeMessage.js");
const { openaiToClaudeResponse } = await import("../../open-sse/translator/response/openai-to-claude.js");
const { injectReasoningContent } = await import("../../open-sse/utils/reasoningContentInjector.js");
const { fetchWithRedirectGuard, maybeGzipAnthropicBody } = await import("../../open-sse/executors/base.js");
const { isNoLogRequest } = await import("../../open-sse/utils/requestLogger.js");
const { upstreamRetryResetMs } = await import("../../open-sse/utils/upstreamHeaders.js");
const { assertSearchOverridePublic } = await import("../../open-sse/handlers/search/callers.js");

describe("klasifikasi error (item 6/7/8)", () => {
  it("429 concurrency bukan quota", () => {
    expect(isConcurrencyLimit429(429, "Too many concurrent requests")).toBe(true);
    expect(isConcurrencyLimit429(429, "insufficient_quota")).toBe(false);
    expect(classifyQuotaError(429, "Too many concurrent requests")).toBe(ERROR_CLASSES.RATE_LIMITED);
  });

  it("429 per-menit berkode insufficient_quota tetap rate_limited", () => {
    expect(classifyQuotaError(429, "insufficient_quota: requests per minute exceeded"))
      .toBe(ERROR_CLASSES.RATE_LIMITED);
    expect(classifyQuotaError(429, "insufficient_quota: billing hard limit"))
      .toBe(ERROR_CLASSES.QUOTA_EXHAUSTED);
  });

  it("refusal cyber_policy/content_policy request-scoped", () => {
    expect(isContentPolicyRefusal(400, "cyber_policy")).toBe(true);
    expect(isContentPolicyRefusal(403, "content_policy_violation")).toBe(true);
    expect(isContentPolicyRefusal(429, "content_policy_violation")).toBe(false);
    expect(classifyQuotaError(400, "cyber_policy")).toBe(ERROR_CLASSES.POLICY_REFUSAL);
  });

  it("413 request lebih besar dari batas akun", () => {
    const overshoot = "Request too large: Limit 8000, Requested 36955";
    expect(isRequestLargerThanRateLimit(413, overshoot)).toBe(true);
    expect(isRequestLargerThanRateLimit(413, "Limit 8000, Requested 100")).toBe(false);
    expect(classifyQuotaError(413, `rate_limit_exceeded quota ${overshoot}`))
      .toBe(ERROR_CLASSES.PAYLOAD_ERROR);
  });
});

describe("markAccountUnavailable guard (item 5/6/7/8 + clamp reset)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getSettings.mockResolvedValue({});
    dbMocks.getProviderConnections.mockResolvedValue([
      { id: "conn-a", provider: "openai", name: "conn-a", backoffLevel: 3 },
    ]);
  });

  it("refusal 403: tanpa rotasi, tanpa lock", async () => {
    const res = await markAccountUnavailable("conn-a", 403, "content_policy_violation", "openai", "gpt-x");
    expect(res).toEqual({ shouldFallback: false, cooldownMs: 0 });
    expect(dbMocks.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("413 overshoot: seketika, tanpa lock", async () => {
    const res = await markAccountUnavailable("conn-a", 413, "Limit 8000, Requested 36955", "groq", "llama");
    expect(res).toEqual({ shouldFallback: false, cooldownMs: 0 });
    expect(dbMocks.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("429 concurrency: failover tanpa lock/backoff", async () => {
    const res = await markAccountUnavailable("conn-a", 429, "Too many concurrent requests", "openai", "gpt-x");
    expect(res).toEqual({ shouldFallback: true, cooldownMs: 0 });
    expect(dbMocks.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("argumen tool malformed 502: failover tanpa lock", async () => {
    const res = await markAccountUnavailable(
      "conn-a", 502, "Upstream returned malformed tool-call arguments (malformed_tool_call_arguments)", "openai", "gpt-x");
    expect(res).toEqual({ shouldFallback: true, cooldownMs: 0 });
    expect(dbMocks.updateProviderConnection).not.toHaveBeenCalled();
  });

  it("reset terverifikasi 5 jam tidak dipotong 30 menit; 30 hari di-cap 7 hari", async () => {
    const now = Date.now();
    const fiveHours = await markAccountUnavailable("conn-a", 429, "usage_limit_reached", "codex", "gpt-x", now + 5 * 3600e3);
    expect(fiveHours.cooldownMs).toBeGreaterThan(4.9 * 3600e3);
    expect(fiveHours.cooldownMs).toBeLessThanOrEqual(5 * 3600e3);

    vi.clearAllMocks();
    dbMocks.getProviderConnections.mockResolvedValue([{ id: "conn-a", provider: "codex", backoffLevel: 0 }]);
    const thirtyDays = await markAccountUnavailable("conn-a", 429, "x", "codex", "gpt-x", now + 30 * 24 * 3600e3);
    expect(thirtyDays.cooldownMs).toBe(7 * 24 * 3600e3);
  });
});

describe("signature thinking + argumen malformed (item 4/5)", () => {
  it("non-streaming: blok thinking membawa signature kosong", () => {
    const msg = openAICompletionToClaudeMessage({
      id: "chatcmpl-1", model: "m",
      choices: [{ message: { reasoning_content: "berpikir", content: "halo" }, finish_reason: "stop" }],
    });
    expect(msg.content[0]).toEqual({ type: "thinking", thinking: "berpikir", signature: "" });
  });

  it("streaming: content_block_start thinking membawa signature kosong", () => {
    const state = {};
    const events = openaiToClaudeResponse(
      { id: "chatcmpl-1", model: "m", choices: [{ delta: { reasoning_content: "pikir" } }] },
      state,
    );
    const start = events.find((e) => e.type === "content_block_start");
    expect(start.content_block).toEqual({ type: "thinking", thinking: "", signature: "" });
  });

  it("argumen tool malformed melempar error berkode, bukan {}", () => {
    expect(() => openAICompletionToClaudeMessage({
      choices: [{
        message: { content: "", tool_calls: [{ id: "c1", function: { name: "Read", arguments: "{rusak" } }] },
        finish_reason: "tool_calls",
      }],
    })).toThrowError(MalformedToolCallArgumentsError);
    try {
      openAICompletionToClaudeMessage({
        choices: [{ message: { tool_calls: [{ function: { name: "Read", arguments: "[1,2]" } }] } }],
      });
      expect.unreachable();
    } catch (err) {
      expect(err.code).toBe("malformed_tool_call_arguments");
    }
  });

  it("hasMalformedToolCallArguments: custom tool dikecualikan, kosong lolos", () => {
    const body = { choices: [{ message: { tool_calls: [{ function: { name: "freeform", arguments: "teks bebas" } }] } }] };
    expect(hasMalformedToolCallArguments(body)).toBe(true);
    expect(hasMalformedToolCallArguments(body, new Set(["freeform"]))).toBe(false);
    expect(hasMalformedToolCallArguments(
      { choices: [{ message: { tool_calls: [{ function: { name: "x", arguments: "" } }] } }] })).toBe(false);
  });
});

describe("echo reasoning DeepSeek (item 3)", () => {
  it("alias reasoning asli dipromosikan, bukan placeholder", () => {
    const out = injectReasoningContent({
      provider: "openai-compatible-x", model: "deepseek-v4-flash",
      body: { messages: [{ role: "assistant", content: "", reasoning: "cot asli", tool_calls: [{ id: "1" }] }] },
    });
    expect(out.messages[0].reasoning_content).toBe("cot asli");
    expect(out.messages[0]).not.toHaveProperty("reasoning");
  });

  it("bentuk Claude (content array) tidak disuntik field reasoning_content", () => {
    const out = injectReasoningContent({
      provider: "deepseek", model: "deepseek-v4-flash",
      body: { messages: [{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }] }] },
    });
    expect(out.messages[0]).not.toHaveProperty("reasoning_content");
  });
});

describe("guard redirect SSRF dispatch (item 9)", () => {
  const redirectTo = (location) => ({
    status: 307,
    headers: new Headers({ location }),
    body: { cancel: async () => {} },
  });
  const ok = { status: 200, headers: new Headers(), body: null };

  it("redirect lintas-origin ke metadata IP diblokir", async () => {
    const fetchFn = vi.fn(async () => redirectTo("http://169.254.169.254/latest/meta-data/"));
    await expect(fetchWithRedirectGuard("https://api.example.com/v1/chat", { headers: {} }, null, fetchFn))
      .rejects.toThrow(/Blocked URL/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("redirect se-origin LAN sah tetap diikuti dengan kredensial", async () => {
    const calls = [];
    const fetchFn = vi.fn(async (url, init) => {
      calls.push({ url, headers: init.headers });
      return calls.length === 1 ? redirectTo("/v1/chat/completions") : ok;
    });
    const res = await fetchWithRedirectGuard(
      "http://192.168.1.10:11434/v1/chat",
      { headers: { Authorization: "Bearer x" } }, null, fetchFn);
    expect(res.status).toBe(200);
    expect(calls[1].url).toBe("http://192.168.1.10:11434/v1/chat/completions");
    expect(calls[1].headers.Authorization).toBe("Bearer x");
  });

  it("redirect lintas-origin publik melepas header kredensial", async () => {
    const calls = [];
    const fetchFn = vi.fn(async (url, init) => {
      calls.push({ url, headers: init.headers });
      return calls.length === 1 ? redirectTo("https://93.184.216.34/v1/chat") : ok;
    });
    await fetchWithRedirectGuard(
      "https://api.example.com/v1/chat",
      { headers: { Authorization: "Bearer x", "x-api-key": "k", "Content-Type": "application/json" } },
      null, fetchFn);
    expect(calls[1].headers).toEqual({ "Content-Type": "application/json" });
  });
});

describe("search override DNS (item 9)", () => {
  it("override ke host internal ditolak, tanpa override lolos", async () => {
    await expect(assertSearchOverridePublic({ providerOptions: { baseUrl: "http://127.0.0.1:8080" } }))
      .rejects.toThrow(/Blocked URL/);
    await expect(assertSearchOverridePublic({})).resolves.toBeUndefined();
  });
});

describe("gzip Anthropic (item 21)", () => {
  const bigBody = JSON.stringify({ messages: [{ role: "user", content: "halo ".repeat(2000) }] });

  it("body besar ke api.anthropic.com ter-gzip dan bisa dibuka lagi", () => {
    const { body, headers } = maybeGzipAnthropicBody("https://api.anthropic.com/v1/messages", bigBody, { "Content-Type": "application/json" });
    expect(headers["Content-Encoding"]).toBe("gzip");
    expect(Number(headers["Content-Length"])).toBe(body.length);
    expect(gunzipSync(body).toString()).toBe(bigBody);
  });

  it("host lain / body kecil tetap polos", () => {
    expect(maybeGzipAnthropicBody("https://api.openai.com/v1/chat", bigBody, {}).body).toBe(bigBody);
    expect(maybeGzipAnthropicBody("https://api.anthropic.com/v1/messages", "{}", {}).body).toBe("{}");
  });
});

describe("no-log header (item 17) + Retry-After negatif (item 9)", () => {
  it("x-9router-no-log dan alias Omni dikenali, nilai off tidak", () => {
    expect(isNoLogRequest({ "x-9router-no-log": "1" })).toBe(true);
    expect(isNoLogRequest({ "x-omniroute-no-log": "true" })).toBe(true);
    expect(isNoLogRequest({ "x-9router-no-log": "0" })).toBe(false);
    expect(isNoLogRequest({})).toBe(false);
    expect(isNoLogRequest(new Headers({ "x-9router-no-log": "yes" }))).toBe(true);
  });

  it("Retry-After negatif diabaikan", () => {
    const headers = new Headers({ "retry-after": "-30" });
    expect(upstreamRetryResetMs(headers, null, 1_000_000)).toBeNull();
    expect(upstreamRetryResetMs(new Headers({ "retry-after": "30" }), null, 1_000_000))
      .toBe(1_030_000);
  });
});

describe("mutasi translateRequest (item 9)", () => {
  it("body pemanggil tidak berubah setelah translasi same-format + strip", async () => {
    const { translateRequest, ensureTranslatorsForRequest } = await import("../../open-sse/translator/index.js");
    await ensureTranslatorsForRequest("openai", "openai");
    const body = {
      model: "m",
      messages: [
        { role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,x" } }, { type: "text", text: "hi" }] },
        { role: "assistant", content: "", tool_calls: [{ type: "function", function: { name: "Read", arguments: "{}" } }] },
      ],
    };
    const snapshot = structuredClone(body);
    const out = translateRequest("openai", "openai", "m", body, true, null, "openai", null, ["image"]);
    expect(body).toEqual(snapshot);
    expect(out.messages[0].content).toEqual([{ type: "text", text: "hi" }]);
  });
});
