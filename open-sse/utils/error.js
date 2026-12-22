import {
  ERROR_TYPES,
  DEFAULT_ERROR_MESSAGES,
  MAX_RATE_LIMIT_COOLDOWN_MS,
  isAccountVerificationError,
  parseTryAgainInMs,
} from "../config/errorConfig.js";
import { bacaBodyTerbatas } from "./bacaBodyTerbatas.js";
import { upstreamRetryResetMs } from "./upstreamHeaders.js";

/**
 * Build OpenAI-compatible error response body
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 * @returns {object} Error response object
 */
export function buildErrorBody(statusCode, message, errorCode = null) {
  const errorInfo = (isAccountVerificationError(statusCode, message)
    ? { type: "permission_error", code: "email_verification_required" } : ERROR_TYPES[statusCode]) ||
    (statusCode >= 500
      ? { type: "server_error", code: "internal_server_error" }
      : { type: "invalid_request_error", code: "" });
  // Salin: ERROR_TYPES adalah objek config bersama, jangan dimutasi.
  const info = errorCode ? { ...errorInfo, code: errorCode } : errorInfo;

  return {
    error: {
      message: message || DEFAULT_ERROR_MESSAGES[statusCode] || "An error occurred",
      type: info.type,
      code: info.code
    }
  };
}

/**
 * Create error Response object (for non-streaming)
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 * @returns {Response} HTTP Response object
 */
export function errorResponse(statusCode, message, extraHeaders = null, errorCode = null) {
  // Body error dibangun ulang di sini: Content-Length warisan upstream
  // (bila pemanggil meneruskannya) tidak lagi cocok dan bisa membuat
  // klien hang/terpotong — buang selalu.
  const safeExtra = extraHeaders
    ? Object.fromEntries(Object.entries(extraHeaders).filter(([k]) => k.toLowerCase() !== "content-length"))
    : null;
  return new Response(JSON.stringify(buildErrorBody(statusCode, message, errorCode)), {
    status: statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      ...safeExtra
    }
  });
}

/**
 * Write error to SSE stream (for streaming)
 * @param {WritableStreamDefaultWriter} writer - Stream writer
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 */
export async function writeStreamError(writer, statusCode, message) {
  const errorBody = buildErrorBody(statusCode, message);
  const encoder = new TextEncoder();
  await writer.write(encoder.encode(`data: ${JSON.stringify(errorBody)}\n\n`));
}

/**
 * Parse upstream provider error response
 * @param {Response} response - Fetch response from provider
 * @param {object} [executor] - Optional executor with parseError() override for provider-specific parsing
 * @returns {Promise<{statusCode: number, message: string, resetsAtMs?: number}>}
 */
export async function parseUpstreamError(response, executor = null) {
  // Baca terbatas 16 KB (bukan response.text() tanpa batas): body error yang
  // besar dari upstream jahat/rusak bisa menyebabkan memory exhaustion.
  const bodyText = await bacaBodyTerbatas(response);
  let json = null;
  try { json = JSON.parse(bodyText); } catch { /* non-JSON upstream error */ }
  const retryable = [401, 402, 403, 404, 409, 429].includes(response.status) || response.status >= 500;
  const retryResetMs = retryable ? upstreamRetryResetMs(response.headers, json) : null;

  // Let executor-specific parser extract provider-specific fields (e.g. codex resetsAtMs)
  if (executor && typeof executor.parseError === "function") {
    try {
      const parsed = executor.parseError(response, bodyText);
      if (parsed && typeof parsed === "object") {
        const msg = parsed.message || DEFAULT_ERROR_MESSAGES[response.status] || `Upstream error: ${response.status}`;
        const hintMs = response.status === 429 ? parseTryAgainInMs(msg) : null;
        return { statusCode: parsed.status || response.status, message: msg,
          resetsAtMs: parsed.resetsAtMs ?? retryResetMs
            ?? (hintMs !== null ? Date.now() + Math.min(hintMs, MAX_RATE_LIMIT_COOLDOWN_MS) : undefined) };
      }
    } catch { /* fall through to default parsing */ }
  }

  let message = "";
  try {
    message = json.error?.message || json.message || json.error || bodyText;
  } catch {
    message = bodyText;
  }

  const messageStr = typeof message === "string" ? message : JSON.stringify(message);
  const finalMessage = messageStr || DEFAULT_ERROR_MESSAGES[response.status] || `Upstream error: ${response.status}`;

  // 429 tanpa Retry-After tapi berprosa "Try again in N seconds": pakai
  // jeda itu (di-cap cooldown rate-limit generik) sebagai resetsAtMs.
  let resetsAtMs = retryResetMs;
  if (!resetsAtMs && response.status === 429) {
    const hintMs = parseTryAgainInMs(finalMessage);
    if (hintMs !== null) resetsAtMs = Date.now() + Math.min(hintMs, MAX_RATE_LIMIT_COOLDOWN_MS);
  }

  return { statusCode: response.status, message: finalMessage,
    ...(resetsAtMs ? { resetsAtMs } : {}) };
}

/**
 * Create error result for chatCore handler
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 * @param {number} [resetsAtMs] - Optional precise cooldown expiry (ms epoch) for provider-specific quota errors
 * @returns {{ success: false, status: number, error: string, response: Response, resetsAtMs?: number }}
 */
export function createErrorResult(statusCode, message, resetsAtMs, extraHeaders = null, errorCode = null) {
  return {
    success: false,
    status: statusCode,
    error: errorCode ? `${message} (${errorCode})` : message,
    resetsAtMs,
    response: errorResponse(statusCode, message, {
      ...(resetsAtMs > Date.now() ? { "retry-after": String(Math.ceil((resetsAtMs - Date.now()) / 1000)) } : {}),
      ...extraHeaders,
    }, errorCode)
  };
}

/**
 * Create unavailable response when all accounts are rate limited
 * @param {number} statusCode - Original error status code
 * @param {string} message - Error message (without retry info)
 * @param {string} retryAfter - ISO timestamp when earliest account becomes available
 * @param {string} retryAfterHuman - Human-readable retry info e.g. "reset after 30s"
 * @returns {Response}
 */
export function unavailableResponse(statusCode, message, retryAfter, retryAfterHuman, extraHeaders = null) {
  const retryAfterSec = Math.max(Math.ceil((new Date(retryAfter).getTime() - Date.now()) / 1000), 1);
  const msg = `${message} (${retryAfterHuman})`;
  return new Response(
    JSON.stringify({ error: { message: msg } }),
    {
      status: statusCode,
      headers: {
        ...extraHeaders,
        "Content-Type": "application/json",
        // Intentionally mis-cased to prevent duplicate headers
        "retry-after": String(retryAfterSec)
      }
    }
  );
}

/**
 * Format provider error with context
 * @param {Error} error - Original error
 * @param {string} provider - Provider name
 * @param {string} model - Model name
 * @param {number|string} statusCode - HTTP status code or error code
 * @returns {string} Formatted error message
 */
export function formatProviderError(error, provider, model, statusCode) {
  const code = statusCode || error.code || "FETCH_FAILED";
  const message = error.message || "Unknown error";
  // Expose low-level cause (e.g. UND_ERR_SOCKET, ECONNRESET, ETIMEDOUT) for diagnosing fetch failures
  const causeCode = error.cause?.code;
  const causeMsg = error.cause?.message;
  const causeStr = causeCode || causeMsg ? ` (cause: ${[causeCode, causeMsg].filter(Boolean).join(": ")})` : "";
  return `[${code}]: ${message}${causeStr}`;
}
