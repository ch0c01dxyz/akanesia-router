// Batas ukuran body request untuk route media + JSON non-chat (pola Omni
// 185cb06d40/55de377473, nilai disesuaikan lokal):
// - Media 128 MB: sama dengan plafon rewrite /v1 yang sudah berlaku
//   (proxyClientMaxBodySize "128mb" di next.config.mjs), jadi video edit /
//   upload audio sah yang hari ini lolos lewat /v1 tidak ikut terputus;
//   yang ditutup adalah jalur langsung /api/v1 + body chunked tanpa
//   Content-Length yang sebelumnya dibuffer tanpa batas oleh handler.
// - JSON (embeddings, count_tokens) 50 MB: jauh di atas payload teks sah,
//   sejalan batas LLM Omni.
// Body dibaca dengan penghitung byte (chunked ikut terhitung), lalu request
// dibangun ulang dari buffer agar handler hilir (json/formData/arrayBuffer)
// tidak berubah. Signal klien diteruskan agar abort tetap terasa hilir.
export const MAX_MEDIA_BODY_BYTES = 128 * 1024 * 1024;
export const MAX_JSON_BODY_BYTES = 50 * 1024 * 1024;

export function bodyTooLargeResponse(limit) {
  return new Response(
    JSON.stringify({
      error: {
        message: `Request body too large. Maximum allowed: ${Math.round(limit / (1024 * 1024))} MB`,
        type: "payload_too_large",
        code: "PAYLOAD_TOO_LARGE",
      },
    }),
    { status: 413, headers: { "Content-Type": "application/json" } }
  );
}

/**
 * Baca body request dengan cap; kembalikan Request baru berbodi buffer,
 * atau Response 413 bila cap terlampaui (header maupun byte terbaca).
 */
export async function capRequestBody(request, limit) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    return bodyTooLargeResponse(limit);
  }
  if (!request.body) return request;

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return bodyTooLargeResponse(limit);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  return new Request(request.url, {
    method: request.method,
    headers,
    body: total > 0 ? body : undefined,
    signal: request.signal,
  });
}

/** Bungkus handler POST route dengan cap body. */
export function withBodyCap(handler, limit) {
  return async (request, context) => {
    const capped = await capRequestBody(request, limit);
    if (capped instanceof Response) return capped;
    return handler(capped, context);
  };
}
