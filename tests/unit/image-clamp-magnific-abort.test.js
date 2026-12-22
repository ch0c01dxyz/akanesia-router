import { describe, it, expect, vi, afterEach } from "vitest";
import sdwebui from "open-sse/handlers/imageProviders/sdwebui.js";
import segmind from "open-sse/handlers/imageProviders/segmind.js";
import comfyui from "open-sse/handlers/imageProviders/comfyui.js";
import magnific from "open-sse/handlers/imageProviders/magnific.js";
import { clampImageCount } from "open-sse/handlers/imageProviders/_base.js";

describe("clamp jumlah image", () => {
  it("clampImageCount membatasi 1..10 dan menolak nilai rusak", () => {
    expect(clampImageCount(999)).toBe(10);
    expect(clampImageCount(3)).toBe(3);
    expect(clampImageCount(0)).toBe(1);
    expect(clampImageCount(-5)).toBe(1);
    expect(clampImageCount("bukan angka")).toBe(1);
    expect(clampImageCount(undefined)).toBe(1);
  });

  it("SDWebUI batch_size ter-clamp", () => {
    expect(sdwebui.buildBody("m", { prompt: "x", n: 999 }).batch_size).toBe(10);
    expect(sdwebui.buildBody("m", { prompt: "x" }).batch_size).toBe(1);
  });

  it("Segmind & ComfyUI tidak meneruskan n sama sekali (satu image)", () => {
    expect(segmind.buildBody("m", { prompt: "x", n: 999 })).not.toHaveProperty("n");
    expect(comfyui.buildBody("m", { prompt: "x", n: 999 })).toEqual({ prompt: "x" });
  });
});

describe("abort poll Magnific", () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  it("signal abort menghentikan polling sebelum fetch status berikutnya", async () => {
    global.fetch = vi.fn();
    const controller = new AbortController();
    const submit = new Response(JSON.stringify({ data: { task_id: "t-1" } }), {
      headers: { "Content-Type": "application/json" },
    });
    const promise = magnific.parseResponse(submit, { headers: {}, signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toThrow();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
