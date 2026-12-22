import { describe, it, expect } from "vitest";
import {
  capRequestBody,
  withBodyCap,
  MAX_MEDIA_BODY_BYTES,
  MAX_JSON_BODY_BYTES,
} from "@/app/api/v1/_shared/bodyCap.js";

function jsonRequest(body, headers = {}) {
  return new Request("http://localhost/api/v1/images/generations", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
  });
}

describe("capRequestBody", () => {
  it("nilai cap: media 128MB (plafon rewrite /v1 existing), JSON 50MB", () => {
    expect(MAX_MEDIA_BODY_BYTES).toBe(128 * 1024 * 1024);
    expect(MAX_JSON_BODY_BYTES).toBe(50 * 1024 * 1024);
  });

  it("body di bawah cap diteruskan utuh dan bisa dibaca handler", async () => {
    const capped = await capRequestBody(jsonRequest(JSON.stringify({ prompt: "halo" })), 1024);
    expect(capped).toBeInstanceOf(Request);
    expect(await capped.json()).toEqual({ prompt: "halo" });
    expect(capped.headers.get("content-type")).toContain("application/json");
  });

  it("Content-Length di atas cap ditolak 413 terstruktur tanpa membaca body", async () => {
    const res = await capRequestBody(
      jsonRequest("{}", { "Content-Length": String(2048) }),
      1024
    );
    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body.error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(body.error.type).toBe("payload_too_large");
  });

  it("body chunked tanpa Content-Length dihitung dari byte terbaca", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(600)));
        controller.enqueue(new TextEncoder().encode("y".repeat(600)));
        controller.close();
      },
    });
    const req = new Request("http://localhost/api/v1/embeddings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: stream,
      duplex: "half",
    });
    const res = await capRequestBody(req, 1024);
    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBe(413);
  });

  it("multipart diteruskan byte-preserving (boundary utuh untuk formData)", async () => {
    const form = new FormData();
    form.set("model", "whisper-1");
    form.set("file", new Blob(["audio-bytes"], { type: "audio/mpeg" }), "a.mp3");
    const req = new Request("http://localhost/api/v1/audio/transcriptions", {
      method: "POST",
      body: form,
    });
    const capped = await capRequestBody(req, 1024 * 1024);
    const parsed = await capped.formData();
    expect(parsed.get("model")).toBe("whisper-1");
    expect(await parsed.get("file").text()).toBe("audio-bytes");
  });

  it("withBodyCap: handler tidak dipanggil saat 413", async () => {
    let called = false;
    const POST = withBodyCap(async () => {
      called = true;
      return new Response("ok");
    }, 8);
    const res = await POST(jsonRequest(JSON.stringify({ prompt: "lebih dari delapan byte" })));
    expect(res.status).toBe(413);
    expect(called).toBe(false);
  });
});
