// Decoder PCM bersama (Gemini Live): tanpa binary ffmpeg di PATH harus
// menghasilkan error 503 yang jelas, bukan crash — kasus mesin Windows
// tanpa ffmpeg. PCM mentah melewati decoder (dijaga gemini-live-stt.test.js).
import { describe, it, expect, afterEach } from "vitest";
import { decodePcmAudio } from "../../open-sse/handlers/codexSttAudio.js";

const originalPath = process.env.PATH;
afterEach(() => { process.env.PATH = originalPath; });

describe("decodePcmAudio tanpa ffmpeg", () => {
  it("menolak dengan 503 berisi panduan ffmpeg / PCM mentah", async () => {
    process.env.PATH = "/nonexistent-akanesia-test";
    const file = new File([new Uint8Array([1, 2, 3, 4])], "a.wav", { type: "audio/wav" });
    await expect(decodePcmAudio(file, undefined, 16000)).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining("ffmpeg tidak ditemukan"),
    });
    await expect(decodePcmAudio(file, undefined, 16000)).rejects.toThrow(/audio\/pcm;rate=16000/);
  });

  it("menolak file melebihi batas ukuran sebelum spawn", async () => {
    const file = { size: 26 * 1024 * 1024, arrayBuffer: async () => new ArrayBuffer(0) };
    await expect(decodePcmAudio(file, undefined, 16000)).rejects.toMatchObject({ status: 413 });
  });
});
