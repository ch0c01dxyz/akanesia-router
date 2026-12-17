// Port 0856cacc: tracking request konkuren untuk topology live.
// Setiap request memegang handle sendiri; selesai satu tidak menghapus yang lain.
import { describe, it, expect, vi, afterEach } from "vitest";
import { trackPendingRequest, getActiveProviders, statsEmitter } from "../../src/lib/db/repos/usageRepo.js";
import { createPassthroughStreamWithLogger } from "../../open-sse/utils/stream.js";

let seq = 0;
const uniq = () => `prov-${++seq}-${Date.now()}`;

afterEach(() => {
  vi.useRealTimers();
});

describe("trackPendingRequest konkuren", () => {
  it("dua request model/akun sama independen; activity hanya di awal & akhir grup", () => {
    const provider = uniq();
    const events = [];
    const onActivity = () => events.push(getActiveProviders().includes(provider));
    statsEmitter.on("activity", onActivity);
    try {
      const a = trackPendingRequest("m1", provider, "c1", true);
      const b = trackPendingRequest("m1", provider, "c1", true);
      expect(global._pendingRequests.byModel[`m1 (${provider})`]).toBe(2);
      expect(getActiveProviders()).toContain(provider);

      a.finish();
      expect(global._pendingRequests.byModel[`m1 (${provider})`]).toBe(1);
      expect(getActiveProviders()).toContain(provider);

      // finish idempoten: panggilan kedua tidak mengurangi hitungan b
      a.finish();
      expect(global._pendingRequests.byModel[`m1 (${provider})`]).toBe(1);

      b.finish();
      expect(global._pendingRequests.byModel[`m1 (${provider})`]).toBeUndefined();
      expect(global._pendingRequests.byAccount.c1).toBeUndefined();
      expect(getActiveProviders()).not.toContain(provider);
      // emit saat grup lahir (aktif) dan saat grup kosong (tidak aktif), bukan di tengah
      expect(events).toEqual([true, false]);
    } finally {
      statsEmitter.off("activity", onActivity);
    }
  });

  it("pemanggil lama start/stop tanpa handle tetap berpasangan", () => {
    const provider = uniq();
    trackPendingRequest("m2", provider, "c2", true);
    trackPendingRequest("m2", provider, "c2", true);
    trackPendingRequest("m2", provider, "c2", false);
    expect(global._pendingRequests.byModel[`m2 (${provider})`]).toBe(1);
    trackPendingRequest("m2", provider, "c2", false, true);
    expect(global._pendingRequests.byModel[`m2 (${provider})`]).toBeUndefined();
    expect(global._lastErrorProvider.provider).toBe(provider);
  });

  it("stop tanpa start tidak membuat hitungan negatif / error highlight", () => {
    const provider = uniq();
    trackPendingRequest("m3", provider, "c3", false, true);
    expect(global._pendingRequests.byModel[`m3 (${provider})`]).toBeUndefined();
    expect(getActiveProviders()).not.toContain(provider);
  });

  it("touch memperpanjang batas idle 15 menit; tanpa aktivitas akhirnya dibersihkan", () => {
    vi.useFakeTimers();
    const provider = uniq();
    const handle = trackPendingRequest("m4", provider, "c4", true);
    vi.advanceTimersByTime(14 * 60 * 1000);
    handle.touch();
    vi.advanceTimersByTime(14 * 60 * 1000);
    expect(getActiveProviders()).toContain(provider);
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(getActiveProviders()).not.toContain(provider);
    expect(global._pendingRequests.byModel[`m4 (${provider})`]).toBeUndefined();
  });
});

describe("onTerminal stream passthrough", () => {
  it("[DONE] memanggil onTerminal tanpa menunggu flush", async () => {
    const onTerminal = vi.fn();
    const ts = createPassthroughStreamWithLogger("test-provider", null, "test-model", "conn-1", {}, null, null, onTerminal);
    const writer = ts.writable.getWriter();
    const reader = ts.readable.getReader();
    const chunk = 'data: {"id":"chatcmpl-12345678","object":"chat.completion.chunk","created":1,"choices":[{"delta":{"content":"halo"}}]}\n\ndata: [DONE]\n\n';
    // TransformStream backpressure: tulis tanpa await, baca hingga [DONE] terlihat
    writer.write(new TextEncoder().encode(chunk));
    let out = "";
    while (!out.includes("[DONE]")) {
      const { done, value } = await reader.read();
      if (done) break;
      out += new TextDecoder().decode(value);
    }
    expect(onTerminal).toHaveBeenCalledTimes(1);
    const closing = writer.close();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out += new TextDecoder().decode(value);
    }
    await closing;
    // flush -> finalizeStream memanggil lagi; handle finish idempoten di sisi tracking
    expect(onTerminal.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(out).toContain("halo");
    expect(out.match(/\[DONE\]/g)).toHaveLength(1);
  });
});
