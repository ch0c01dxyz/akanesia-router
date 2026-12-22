// Scope B gabungan delta OmniRoute 20+21 Des 2026 — area core engine.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  parseTryAgainInMs,
  isContextOverflowError,
  isTransportCutError,
} from "../../open-sse/config/errorConfig.js";
import { checkFallbackError } from "../../open-sse/services/accountFallback.js";
import { parseUpstreamError, errorResponse } from "../../open-sse/utils/error.js";
import { redactUrl } from "../../src/lib/requestReplayBuffer.js";
import { repairUnpairedSurrogates } from "../../open-sse/utils/repairUnpairedSurrogates.js";
import { dropDuplicateToolResults } from "../../open-sse/translator/concerns/toolCall.js";
import { classifyStreamErrorFrame } from "../../open-sse/utils/streamHelpers.js";
import { createPassthroughStreamWithLogger } from "../../open-sse/utils/stream.js";
import { parseSSEToOpenAIResponse } from "../../open-sse/handlers/chatCore/sseToJsonHandler.js";
import { geminiToOpenAIRequest } from "../../open-sse/translator/request/gemini-to-openai.js";
import { antigravityToOpenAIRequest } from "../../open-sse/translator/request/antigravity-to-openai.js";
import { openaiToGeminiRequest } from "../../open-sse/translator/request/openai-to-gemini.js";
import { openaiResponsesToOpenAIRequest } from "../../open-sse/translator/request/openai-responses.js";
import { clampTimerMs, MAX_TIMER_TIMEOUT_MS } from "../../open-sse/config/runtimeConfig.js";
import { handleComboChat } from "../../open-sse/services/combo.js";
import {
  recordProxyTransportFailure,
  recordProxyTransportSuccess,
  resetDirectDispatchersForTests,
} from "../../open-sse/utils/proxyFetch.js";
import { createGuardedLookup } from "../../src/shared/utils/ssrfGuard.js";
import { writeFileAtomicSync, copyFileAtomicSync } from "../../src/lib/db/atomicFile.js";

describe("retry hint 'Try again in N seconds'", () => {
  it("mem-parse satuan ms/s/menit dan menolak prosa tanpa angka", () => {
    expect(parseTryAgainInMs("Try again in 42 seconds")).toBe(42000);
    expect(parseTryAgainInMs("Please try again in 6ms")).toBe(6);
    expect(parseTryAgainInMs("try again in 1.5s")).toBe(1500);
    expect(parseTryAgainInMs("try again in 7m12s")).toBe(7 * 60000 + 12000);
    expect(parseTryAgainInMs("try again in a moment")).toBeNull();
  });

  it("cooldown 429 mengikuti hint (di-cap), bukan backoff generik", () => {
    expect(checkFallbackError(429, "Rate limited. Try again in 42 seconds", 3))
      .toEqual({ shouldFallback: true, cooldownMs: 42000 });
    expect(checkFallbackError(429, "Try again in 9999 minutes", 0).cooldownMs)
      .toBe(30 * 60 * 1000);
  });

  it("parseUpstreamError mengangkat hint jadi resetsAtMs", async () => {
    const res = new Response(JSON.stringify({ error: { message: "Try again in 30 seconds" } }), {
      status: 429, headers: { "Content-Type": "application/json" },
    });
    const parsed = await parseUpstreamError(res);
    expect(parsed.resetsAtMs).toBeGreaterThan(Date.now() + 25000);
    expect(parsed.resetsAtMs).toBeLessThanOrEqual(Date.now() + 30000);
  });
});

describe("context overflow + transport cut: failover tanpa cooldown", () => {
  it("mengenali wording overflow, bukan echo validasi/TPM", () => {
    expect(isContextOverflowError(400, "The prompt is longer than the model's context length")).toBe(true);
    expect(isContextOverflowError(400, "input exceeds the context length")).toBe(true);
    expect(isContextOverflowError(400, "context length must be an integer")).toBe(false);
    expect(isContextOverflowError(429, "tokens per minute exceeded, context length")).toBe(false);
    expect(checkFallbackError(400, "prompt is too long", 0))
      .toMatchObject({ shouldFallback: true, cooldownMs: 0 });
  });

  it("stall/idle/bare-terminated bukan kegagalan akun; prosa provider tetap", () => {
    expect(isTransportCutError(504, "stream stall timeout")).toBe(true);
    expect(isTransportCutError(502, "terminated")).toBe(true);
    expect(isTransportCutError(502, "Agent execution terminated due to error")).toBe(false);
    expect(isTransportCutError(502, "[502]: fetch failed (cause: ECONNRESET)")).toBe(false);
    expect(checkFallbackError(504, "stream_idle_timeout", 2))
      .toMatchObject({ shouldFallback: true, cooldownMs: 0 });
  });
});

describe("redaksi credential di log", () => {
  it("query token/key/sig + userinfo tidak lolos redactUrl", () => {
    const out = redactUrl("https://user:s3cret@host.example/v1?accessToken=abc123&ctoken=xyz&key=k1&sig=s1&model=m");
    expect(out).not.toContain("s3cret");
    expect(out).not.toContain("abc123");
    expect(out).not.toContain("xyz");
    expect(out).toContain("model=m");
  });

  it("errorResponse membuang Content-Length basi", async () => {
    const res = errorResponse(429, "slow down", { "Content-Length": "5", "retry-after": "3" });
    expect(res.headers.get("content-length")).toBeNull();
    expect(res.headers.get("retry-after")).toBe("3");
    expect((await res.json()).error.message).toBe("slow down");
  });
});

describe("lone surrogate body Claude", () => {
  it("mengganti surrogate yatim, mempertahankan emoji berpasangan", () => {
    const body = { messages: [{ role: "user", content: "halo \uD83D dunia 😀 \uDE00" }] };
    repairUnpairedSurrogates(body);
    expect(body.messages[0].content).toBe("halo \uFFFD dunia 😀 \uFFFD");
    expect(JSON.stringify(body)).not.toContain("\\ud83d");
  });
});

describe("tool result duplikat", () => {
  it("membuang jawaban kedua, slot baru untuk id yang dipakai ulang", () => {
    const body = { messages: [
      { role: "assistant", tool_calls: [{ id: "c1", type: "function", function: { name: "f", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: "pertama" },
      { role: "tool", tool_call_id: "c1", content: "replay" },
      { role: "assistant", tool_calls: [{ id: "c1", type: "function", function: { name: "f", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: "kedua" },
    ] };
    dropDuplicateToolResults(body);
    expect(body.messages.filter((m) => m.role === "tool").map((m) => m.content))
      .toEqual(["pertama", "kedua"]);
  });

  it("placeholder kosong diganti hasil asli terlambat (Claude blocks)", () => {
    const body = { messages: [
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "f", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "" }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "asli" }] },
    ] };
    dropDuplicateToolResults(body);
    const blocks = body.messages.flatMap((m) => Array.isArray(m.content) ? m.content : [])
      .filter((b) => b.type === "tool_result");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].content).toBe("asli");
  });
});

describe("frame error choice-less tengah stream", () => {
  it("mengklasifikasi gateway/FastAPI/error-key, bukan frame informasional", () => {
    expect(classifyStreamErrorFrame({ statusCode: 429, message: "slow down" }))
      .toEqual({ message: "slow down", status: 429 });
    expect(classifyStreamErrorFrame({ detail: [{ msg: "bad input" }] }))
      .toEqual({ message: "bad input", status: 502 });
    expect(classifyStreamErrorFrame({ error: { message: "boom", code: 503 } }))
      .toEqual({ message: "boom", status: 503 });
    expect(classifyStreamErrorFrame({ message: "processing" })).toBeNull();
    expect(classifyStreamErrorFrame({ choices: [{ delta: { content: "hi" } }] })).toBeNull();
    expect(classifyStreamErrorFrame({ candidates: [{ content: { parts: [{ text: "hi" }] } }] })).toBeNull();
  });

  it("stream passthrough gagal eksplisit, bukan [DONE] bersih", async () => {
    const stream = createPassthroughStreamWithLogger("openai", null, "m", null, null, null, null, null);
    const input = [
      'data: {"id":"chatcmpl-12345678","object":"chat.completion.chunk","created":1,"choices":[{"delta":{"role":"assistant","content":"hi"}}]}\n\n',
      'data: {"statusCode":429,"message":"gateway rate limited"}\n\n',
      "data: [DONE]\n\n",
    ].join("");
    const out = new Response(new Blob([input]).stream().pipeThrough(stream));
    await expect(out.text()).rejects.toThrow("gateway rate limited");
  });

  it("parseSSEToOpenAIResponse mengangkat frame choice-less jadi error berstatus", () => {
    const parsed = parseSSEToOpenAIResponse('data: {"statusCode":503,"message":"down"}\n\n', "m");
    expect(parsed.error).toEqual({ message: "down", status: 503 });
  });
});

describe("Gemini translator stop/toolConfig/fileData", () => {
  const tools = [{ functionDeclarations: [{ name: "f", parameters: { type: "object" } }] }];

  it("gemini->openai mempertahankan stopSequences + toolConfig ANY satu nama", () => {
    const out = geminiToOpenAIRequest("m", {
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      generationConfig: { stopSequences: ["END", "STOP"] },
      tools,
      toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["f"] } },
    }, false);
    expect(out.stop).toEqual(["END", "STOP"]);
    expect(out.tool_choice).toEqual({ type: "function", function: { name: "f" } });
  });

  it("antigravity->openai: toolConfig NONE + fileData gambar", () => {
    const out = antigravityToOpenAIRequest("m", {
      request: {
        contents: [{ role: "user", parts: [
          { text: "lihat" },
          { fileData: { mimeType: "image/png", fileUri: "https://example.com/a.png" } },
        ] }],
        generationConfig: { stopSequences: ["END"] },
        tools,
        toolConfig: { functionCallingConfig: { mode: "NONE" } },
      },
    }, false);
    expect(out.stop).toEqual(["END"]);
    expect(out.tool_choice).toBe("none");
    expect(JSON.stringify(out.messages)).toContain("https://example.com/a.png");
  });

  it("openai->gemini mempertahankan stop + tool_choice", () => {
    const out = openaiToGeminiRequest("gemini-2.5-pro", {
      messages: [{ role: "user", content: "hi" }],
      stop: ["END"],
      tools: [{ type: "function", function: { name: "f", parameters: { type: "object" } } }],
      tool_choice: "required",
    }, false, null);
    expect(out.generationConfig.stopSequences).toEqual(["END"]);
    expect(out.toolConfig).toEqual({ functionCallingConfig: { mode: "ANY" } });
  });
});

describe("Responses->Chat field Responses-only", () => {
  const base = { model: "m", input: [{ role: "user", content: "hi" }] };

  it("membuang prompt/previous_response_id/context_management, max_output_tokens jadi max_tokens", () => {
    const out = openaiResponsesToOpenAIRequest("m", {
      ...base, prompt: "teks biasa", previous_response_id: "resp_1",
      context_management: { type: "compaction" }, max_output_tokens: 123,
    }, false, null);
    expect(out.prompt).toBeUndefined();
    expect(out.previous_response_id).toBeUndefined();
    expect(out.context_management).toBeUndefined();
    expect(out.max_tokens).toBe(123);
    expect(out.max_output_tokens).toBeUndefined();
  });

  it("menolak stored prompt object ber-id", () => {
    expect(() => openaiResponsesToOpenAIRequest("m", { ...base, prompt: { id: "pmpt_1" } }, false, null))
      .toThrow(/stored prompt/);
    expect(() => openaiResponsesToOpenAIRequest("m", { prompt: { id: "pmpt_1" } }, false, null))
      .toThrow(/stored prompt/);
  });
});

describe("cap timeout anti-overflow", () => {
  it("clampTimerMs membatasi ke 2^31-1", () => {
    expect(clampTimerMs(3_000_000_000)).toBe(MAX_TIMER_TIMEOUT_MS);
    expect(clampTimerMs(5000)).toBe(5000);
  });
});

describe("combo skipped-target diagnostics", () => {
  it("kegagalan akhir menyebut target yang di-skip + alasan", async () => {
    const log = { info() {}, warn() {}, debug() {}, error() {} };
    const res = await handleComboChat({
      body: { messages: [] },
      models: ["a/m1", "a/m1", "b/m2", "c/m3", "d/m4"],
      comboName: "test-skip-diag",
      comboStrategy: "fallback",
      maxFallbacks: 1,
      log,
      handleSingleModel: async () => new Response(
        JSON.stringify({ error: { message: "upstream down" } }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      ),
    });
    const body = await res.json();
    expect(body.error.message).toContain("skipped:");
    expect(body.error.message).toContain("a/m1 (sudah dicoba)");
    expect(body.error.message).toContain("d/m4 (batas fallback)");
  });
});

describe("evict dispatcher proxy", () => {
  it("evict setelah 3 kegagalan dalam jendela, sukses me-reset streak", () => {
    resetDirectDispatchersForTests();
    const url = "http://127.0.0.1:7890";
    expect(recordProxyTransportFailure(url, 1000)).toBe(false);
    expect(recordProxyTransportFailure(url, 2000)).toBe(false);
    recordProxyTransportSuccess(url);
    expect(recordProxyTransportFailure(url, 3000)).toBe(false);
    expect(recordProxyTransportFailure(url, 4000)).toBe(false);
    expect(recordProxyTransportFailure(url, 5000)).toBe(true);
    resetDirectDispatchersForTests();
  });
});

describe("DNS pinning guarded lookup", () => {
  const lookupWith = (addresses) => createGuardedLookup(async () => addresses);
  const call = (lookup, host) => new Promise((resolve) => {
    lookup(host, { all: true }, (err, list) => resolve({ err, list }));
  });

  it("menolak resolusi ke alamat internal (rebinding), meloloskan publik", async () => {
    const bad = await call(lookupWith([{ address: "169.254.169.254", family: 4 }]), "evil.example");
    expect(bad.err?.message).toContain("internal host");
    const mixed = await call(lookupWith([
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]), "evil.example");
    expect(mixed.err).toBeTruthy();
    const good = await call(lookupWith([{ address: "93.184.216.34", family: 4 }]), "example.com");
    expect(good.err).toBeNull();
    expect(good.list).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("fail-closed saat resolusi gagal", async () => {
    const lookup = createGuardedLookup(async () => { throw new Error("ENOTFOUND"); });
    const { err } = await call(lookup, "nope.example");
    expect(err?.message).toBe("ENOTFOUND");
  });
});

describe("persist atomik", () => {
  it("writeFileAtomicSync + copyFileAtomicSync tanpa sisa temp, mode dipertahankan", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scopeb-atomic-"));
    try {
      const dest = path.join(dir, "data.sqlite");
      fs.writeFileSync(dest, "lama", { mode: 0o640 });
      writeFileAtomicSync(dest, Buffer.from("baru"));
      expect(fs.readFileSync(dest, "utf8")).toBe("baru");
      if (process.platform !== "win32") {
        expect(fs.statSync(dest).mode & 0o777).toBe(0o640);
      }
      const copy = path.join(dir, "backup.sqlite");
      copyFileAtomicSync(dest, copy);
      expect(fs.readFileSync(copy, "utf8")).toBe("baru");
      expect(fs.readdirSync(dir).filter((f) => f.includes(".tmp-"))).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
