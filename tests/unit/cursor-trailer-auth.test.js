import { describe, it, expect } from "vitest";

import { CursorExecutor } from "../../open-sse/executors/cursor.js";
import { buildCursorHeaders } from "../../open-sse/utils/cursorChecksum.js";
import cursorRegistry from "../../open-sse/providers/registry/cursor.js";

// Port sebagian 0518d09c: trailer auth AgentService + guard token terenkripsi
// + model Grok/Composer. Refresh sesi/DPoP/cursorSession.js tidak di-port.
const credentials = {
  accessToken: "test-token",
  providerSpecificData: { machineId: "a".repeat(64) },
};

function trailerFrame(payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const header = Buffer.alloc(5);
  header[0] = 0x02; // COMPRESS_FLAG.TRAILER
  header.writeUInt32BE(body.length, 1);
  return Buffer.concat([header, body]);
}

describe("Cursor trailer auth error", () => {
  it("surfaces ERROR_NOT_LOGGED_IN trailer as 401 instead of an empty turn", async () => {
    const executor = new CursorExecutor();
    const frame = trailerFrame({
      error: {
        code: "unauthenticated",
        message: "Error",
        details: [{ debug: { error: "ERROR_NOT_LOGGED_IN", details: { detail: "login expired" } } }],
      },
    });
    let reads = 0;
    executor.openAgentHttp2Stream = () => ({
      responseHeaders: Promise.resolve({ ":status": 200 }),
      write() {},
      end() {},
      close() {},
      async read() {
        reads += 1;
        return reads === 1 ? { value: frame, done: false } : { value: undefined, done: true };
      },
    });

    const result = await executor.executeAgent({
      model: "gpt-5.2",
      body: { messages: [{ role: "user", content: "hi" }] },
      stream: false,
      credentials,
      proxyOptions: null,
    });

    expect(result.response.status).toBe(401);
    const payload = await result.response.json();
    expect(payload.error.message).toContain("ERROR_NOT_LOGGED_IN");
  });
});

describe("Cursor encrypted-token guard", () => {
  const encrypted = "cursor-safe-storage:v1:Zm9v";

  it("buildCursorHeaders menolak token yang masih terenkripsi", () => {
    expect(() => buildCursorHeaders(encrypted, "a".repeat(64))).toThrow(/masih terenkripsi/u);
  });

  it("execute() mengembalikan 400 tanpa membuka koneksi", async () => {
    const executor = new CursorExecutor();
    const result = await executor.execute({
      model: "gpt-5.2",
      body: { messages: [{ role: "user", content: "hi" }] },
      stream: false,
      credentials: { accessToken: encrypted, providerSpecificData: { machineId: "a".repeat(64) } },
    });
    expect(result.response.status).toBe(400);
    const payload = await result.response.json();
    expect(payload.error.message).toMatch(/masih terenkripsi/u);
  });
});

describe("Cursor registry models", () => {
  it("memuat Grok 4.7/4.6/4.5 dan Composer", () => {
    const ids = cursorRegistry.models.map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining([
      "grok-4.7", "grok-4.6", "grok-4.5", "grok-composer-2.5", "grok-composer-2",
    ]));
  });
});
