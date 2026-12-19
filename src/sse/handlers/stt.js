import {
  extractApiKey, isValidApiKey,
  getProviderCredentials, markAccountUnavailable,
} from "../services/auth.js";
import { getSettings, getCustomModels } from "@/lib/localDb";
import { getModelInfo } from "../services/model.js";
import { getKeyAccessContext, enforceKeyAccessResolved } from "../services/keyAccess.js";
import { handleSttCore } from "open-sse/handlers/sttCore.js";
import { errorResponse, unavailableResponse } from "open-sse/utils/error.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { fetchPublic } from "@/shared/utils/ssrfGuard.js";
import * as log from "../utils/logger.js";

// Transcription-by-URL download cap: the OpenAI Whisper upload limit.
const MAX_URL_AUDIO_BYTES = 25 * 1024 * 1024;
const URL_AUDIO_TIMEOUT_MS = 30000;
const AUDIO_EXT_BY_TYPE = {
  "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg",
  "audio/flac": "flac", "audio/webm": "webm", "audio/aac": "aac",
  "audio/opus": "opus", "video/mp4": "mp4", "video/webm": "webm",
};
const AUDIO_EXTS = new Set(["mp3", "mp4", "m4a", "wav", "ogg", "flac", "webm", "aac", "opus", "mpeg", "mpga"]);

/**
 * Download audio for transcription-by-URL (multipart field `url` instead of
 * `file`). SSRF-safe via fetchPublic (literal + DNS + redirect targets
 * re-validated, internal URLs rejected), http(s) only, audio content types
 * only, byte-capped while streaming. Returns a File the existing STT path
 * consumes unchanged. Throws {status, message} on rejection.
 */
export async function fetchAudioFromUrl(rawUrl, signal) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw { status: HTTP_STATUS.BAD_REQUEST, message: "Invalid url" };
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw { status: HTTP_STATUS.BAD_REQUEST, message: "url must be a public http(s) URL" };
  }
  const timeout = AbortSignal.timeout(URL_AUDIO_TIMEOUT_MS);
  const fetchSignal = signal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([signal, timeout]) : timeout;
  let res;
  try {
    res = await fetchPublic(parsed.toString(), { signal: fetchSignal });
  } catch (err) {
    const blocked = String(err?.message || "").startsWith("Blocked URL");
    throw {
      status: blocked ? HTTP_STATUS.BAD_REQUEST : HTTP_STATUS.BAD_GATEWAY,
      message: blocked ? err.message : "Failed to fetch audio from url",
    };
  }
  if (!res.ok) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw { status: HTTP_STATUS.BAD_GATEWAY, message: `Failed to fetch audio from url: ${res.status}` };
  }
  const contentType = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const isAudio = contentType.startsWith("audio/")
    || contentType === "application/octet-stream"
    || contentType === "video/mp4" || contentType === "video/webm";
  if (!isAudio) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw { status: HTTP_STATUS.BAD_REQUEST, message: `url does not point to audio content (${contentType || "unknown content type"})` };
  }
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_URL_AUDIO_BYTES) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw { status: 413, message: `Audio from url exceeds ${MAX_URL_AUDIO_BYTES} bytes` };
  }
  if (!res.body) throw { status: HTTP_STATUS.BAD_GATEWAY, message: "Failed to fetch audio from url: empty body" };
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_URL_AUDIO_BYTES) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw { status: 413, message: `Audio from url exceeds ${MAX_URL_AUDIO_BYTES} bytes` };
    }
    chunks.push(value);
  }
  if (total === 0) throw { status: HTTP_STATUS.BAD_REQUEST, message: "Audio from url is empty" };

  const base = decodeURIComponent(parsed.pathname.split("/").pop() || "");
  const ext = base.includes(".") ? base.split(".").pop().toLowerCase() : "";
  const filename = AUDIO_EXTS.has(ext)
    ? base.replace(/[^\w.-]+/g, "_")
    : `audio.${AUDIO_EXT_BY_TYPE[contentType] || "wav"}`;
  const type = contentType === "application/octet-stream"
    ? (ext === "mp3" || ext === "mpeg" || ext === "mpga" ? "audio/mpeg" : `audio/${ext || "wav"}`)
    : contentType;
  return new File(chunks, filename, { type });
}

// Providers requiring credentials for STT
const CREDENTIALED_PROVIDERS = new Set(
  Object.entries(AI_PROVIDERS)
    .filter(([, p]) => p.serviceKinds?.includes("stt") && !p.noAuth && p.sttConfig?.authType !== "none")
    .map(([id]) => id)
);

// Custom-model transport marker: models registered through
// /api/models/custom may pin a specialized STT transport (e.g.
// "gemini-live"). The engine dispatches on the marker itself, so the app
// layer only resolves it — same getModelInfo-style provider+model pairing,
// restricted to type "stt" records.
async function resolveCustomModelTransport(provider, model) {
  try {
    const customModels = await getCustomModels();
    const hit = customModels.find((c) => c && c.type === "stt"
      && c.providerAlias === provider && c.id === model
      && typeof c.transport === "string" && c.transport.trim());
    return hit ? hit.transport.trim() : null;
  } catch {
    return null; // DB unreadable → built-in registry marker still applies
  }
}

export async function handleStt(request) {
  let formData;
  try {
    formData = await request.formData();
  } catch {
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid multipart form data");
  }

  const modelStr = formData.get("model");
  log.request("POST", `/v1/audio/transcriptions | ${modelStr}`);

  const settings = await getSettings();
  if (settings.requireApiKey) {
    const apiKey = extractApiKey(request);
    if (!apiKey) return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Missing API key");
    const valid = await isValidApiKey(apiKey);
    if (!valid) return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Invalid API key");
  }

  if (!modelStr) return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing model");
  const urlField = formData.get("url");
  if (!formData.get("file") && !(typeof urlField === "string" && urlField.trim())) {
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing required field: file (or url)");
  }

  const modelInfo = await getModelInfo(modelStr);
  if (!modelInfo.provider) return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid model format");

  const { provider, model } = modelInfo;

  // Per-key access control: checked before any credential lookup (and before
  // downloading a caller-supplied URL for a key that may not call this model).
  const keyAccessDenied = await enforceKeyAccessResolved(await getKeyAccessContext(request), modelStr, provider, model);
  if (keyAccessDenied) return keyAccessDenied;

  // Transcription via url: download (SSRF-safe, capped) into the same `file`
  // field the upload path uses, so every STT transport works unchanged.
  if (!formData.get("file")) {
    try {
      formData.set("file", await fetchAudioFromUrl(urlField.trim(), request.signal));
    } catch (err) {
      return errorResponse(err.status || HTTP_STATUS.BAD_GATEWAY, err.message || "Failed to fetch audio from url");
    }
    formData.delete("url");
  }

  log.info("ROUTING", `Provider: ${provider}, Model: ${model}`);

  const modelTransport = await resolveCustomModelTransport(provider, model);

  // noAuth providers
  if (!CREDENTIALED_PROVIDERS.has(provider)) {
    const result = await handleSttCore({ provider, model, formData, sttConfig: AI_PROVIDERS[provider]?.sttConfig, transport: modelTransport, signal: request.signal });
    if (result.success) return result.response;
    return errorResponse(result.status || HTTP_STATUS.BAD_GATEWAY, result.error || "STT failed");
  }

  // Credentialed — fallback loop
  const excludeConnectionIds = new Set();
  const isXai = provider === "xai";
  let lastError = null;
  let lastStatus = null;

  while (true) {
    const credentials = isXai
      ? await getProviderCredentials(provider, excludeConnectionIds, model, { authType: "apikey" })
      : await getProviderCredentials(provider, excludeConnectionIds, model);

    if (!credentials || credentials.allRateLimited) {
      if (credentials?.allRateLimited) {
        const msg = lastError || credentials.lastError || "Unavailable";
        const status = lastStatus || Number(credentials.lastErrorCode) || HTTP_STATUS.SERVICE_UNAVAILABLE;
        return unavailableResponse(status, `[${provider}/${model}] ${msg}`, credentials.retryAfter, credentials.retryAfterHuman);
      }
      if (excludeConnectionIds.size === 0) return errorResponse(HTTP_STATUS.BAD_REQUEST, `No credentials for provider: ${provider}`);
      return errorResponse(lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE, lastError || "All accounts unavailable");
    }

    log.info("AUTH", `\x1b[32mUsing ${provider} account: ${credentials.connectionName}\x1b[0m`);

    const psd = credentials.providerSpecificData || {};
    const proxyOptions = {
      connectionProxyEnabled: psd.connectionProxyEnabled === true,
      connectionProxyUrl: psd.connectionProxyUrl || "",
      connectionNoProxy: psd.connectionNoProxy || "",
      vercelRelayUrl: psd.vercelRelayUrl || "",
      strictProxy: psd.connectionProxyStrict === true,
      proxyPoolId: psd.connectionProxyPoolId || "",
      proxyConfigError: psd.connectionProxyConfigError || "",
    };
    const result = await handleSttCore({ provider, model, formData, credentials, sttConfig: AI_PROVIDERS[provider]?.sttConfig, transport: modelTransport, signal: request.signal, proxyOptions });

    if (result.success) return result.response;

    // Error permintaan klien xAI bukan kegagalan akun: jangan tandai akun
    // unavailable / fallback ke akun lain untuk request yang sama-sama invalid.
    if (isXai && [400, 413, 415, 422, 504].includes(result.status)) {
      return result.response || errorResponse(result.status, result.error);
    }

    const { shouldFallback } = await markAccountUnavailable(credentials.connectionId, result.status, result.error, provider, model);
    if (shouldFallback) {
      excludeConnectionIds.add(credentials.connectionId);
      lastError = result.error;
      lastStatus = result.status;
      continue;
    }
    return result.response || errorResponse(result.status, result.error);
  }
}
