// Scope B item 18: transcription via multipart `url` instead of `file` —
// SSRF-safe download (fetchPublic), content/size validation, then the same
// STT path as an upload.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const fx = vi.hoisted(() => ({ settings: { requireApiKey: false }, keys: {} }));
const mocks = vi.hoisted(() => ({ getProviderCredentials: vi.fn() }));

vi.mock("@/lib/localDb", () => ({
  getSettings: async () => fx.settings,
  getCustomModels: async () => [],
  getModelAliases: async () => ({}),
  getComboByName: async () => null,
  getProviderNodes: async () => [],
  getCombos: async () => [],
  getProviderConnections: async () => [],
  getProviderConnectionById: async () => null,
}));
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({}) }));
vi.mock("@/lib/db/repos/combosRepo.js", () => ({ getCombos: async () => [] }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({ getApiKeyByKey: async (k) => fx.keys[k] || null }));
vi.mock("@/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: false })),
  extractApiKey: (request) => {
    const a = request.headers.get("Authorization");
    return a?.startsWith("Bearer ") ? a.slice(7) : request.headers.get("x-api-key");
  },
  isValidApiKey: async (k) => k === "sk-good",
}));

const { handleStt, fetchAudioFromUrl } = await import("../../src/sse/handlers/stt.js");

const sttRequest = (fields, key) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return new Request("http://localhost/v1/audio/transcriptions", {
    method: "POST",
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    body: fd,
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  fx.settings = { requireApiKey: false };
  fx.keys = {};
  mocks.getProviderCredentials.mockResolvedValue({ connectionId: "c1", connectionName: "mock", apiKey: "provider-key" });
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    const u = String(url);
    if (u === "https://example.com/audio/hello.mp3") {
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200, headers: { "Content-Type": "audio/mpeg", "Content-Length": "4" },
      });
    }
    if (u.includes("api.openai.com/v1/audio/transcriptions")) {
      return new Response(JSON.stringify({ text: "hello transcript" }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("not found", { status: 404 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("transcription via url", () => {
  it("downloads the audio and transcribes through the upload path", async () => {
    const res = await handleStt(sttRequest({
      model: "openai/whisper-1",
      url: "https://example.com/audio/hello.mp3",
    }));
    expect(res.status).toBe(200);
    expect((await res.json()).text).toBe("hello transcript");
    // upstream transcription received a multipart file, not the url
    const upstream = vi.mocked(fetch).mock.calls.find(([u]) => String(u).includes("api.openai.com"));
    expect(upstream).toBeTruthy();
    const sentFile = upstream[1].body.get("file");
    expect(sentFile.name).toBe("hello.mp3");
    expect(sentFile.type).toBe("audio/mpeg");
    expect(upstream[1].body.get("url")).toBeNull();
  });

  it("rejects internal/metadata URLs without fetching them", async () => {
    for (const url of [
      "http://127.0.0.1:20127/audio.mp3",
      "http://169.254.169.254/latest/meta-data",
      "http://localhost/audio.mp3",
      "file:///etc/passwd",
    ]) {
      const res = await handleStt(sttRequest({ model: "openai/whisper-1", url }));
      expect(res.status).toBe(400);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects non-audio content and oversize downloads", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("<html>hi</html>", {
      status: 200, headers: { "Content-Type": "text/html" },
    }));
    await expect(fetchAudioFromUrl("https://example.com/page"))
      .rejects.toMatchObject({ status: 400 });

    vi.mocked(fetch).mockResolvedValueOnce(new Response(new Uint8Array(4), {
      status: 200,
      headers: { "Content-Type": "audio/mpeg", "Content-Length": String(26 * 1024 * 1024) },
    }));
    await expect(fetchAudioFromUrl("https://example.com/big.mp3"))
      .rejects.toMatchObject({ status: 413 });
  });

  it("missing both file and url → 400; auth still enforced before download", async () => {
    const res = await handleStt(sttRequest({ model: "openai/whisper-1" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("file (or url)");

    fx.settings = { requireApiKey: true };
    const denied = await handleStt(sttRequest({
      model: "openai/whisper-1", url: "https://example.com/audio/hello.mp3",
    }));
    expect(denied.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("file upload still works unchanged", async () => {
    const res = await handleStt(sttRequest({
      model: "openai/whisper-1",
      file: new File([new Uint8Array([1, 2])], "a.wav", { type: "audio/wav" }),
    }));
    expect(res.status).toBe(200);
    expect((await res.json()).text).toBe("hello transcript");
  });
});
