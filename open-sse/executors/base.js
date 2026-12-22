import { HTTP_STATUS, RETRY_CONFIG, DEFAULT_RETRY_CONFIG, resolveRetryEntry, FETCH_CONNECT_TIMEOUT_MS, clampTimerMs } from "../config/runtimeConfig.js";
import { shouldRefreshCredentials } from "../services/oauthCredentialManager.js";
import { proxyAwareFetch } from "../utils/proxyFetch.js";
import { dbg } from "../utils/debugLog.js";
import { ANTHROPIC_API_VERSION, OPENAI_COMPAT_BASE, ANTHROPIC_COMPAT_BASE } from "../providers/shared.js";
import { resolveOpenAICompatibleApiType } from "../services/provider.js";
import { applyCustomHeaders } from "../../src/shared/utils/customHeaders.js";
import { injectReasoningContent } from "../utils/reasoningContentInjector.js";
import { assertPublicUrlResolved } from "../../src/shared/utils/ssrfGuard.js";
import { redactUrl } from "../../src/lib/requestReplayBuffer.js";
import { gzipSync } from "node:zlib";
import { setTimeout as delay } from "node:timers/promises";

// Header kredensial yang tidak boleh ikut menyeberang origin saat redirect.
const CREDENTIAL_HEADER_RE = /^(authorization|x-api-key|api-key|x-goog-api-key|cookie|x-auth-token|x-access-token)$/i;
const MAX_REDIRECT_HOPS = 5;

/**
 * Fetch dispatch chat dengan guard redirect.
 *
 * URL awal berasal dari konfigurasi (registry provider / baseUrl node yang
 * diatur user) sehingga dipercaya apa adanya — provider LAN sah (Ollama
 * lokal, node custom 192.168.x) tidak diblokir. Redirect adalah URL dari
 * upstream, jadi tiap hop lintas-origin wajib lolos cek publik+DNS
 * (assertPublicUrlResolved) dan header kredensial dilepas sebelum menyeberang.
 * Hop se-origin mengikuti konfigurasi awal. Method/body dipertahankan di
 * semua hop (semantik API, sama seperti fetchPublic existing).
 */
export async function fetchWithRedirectGuard(url, init, proxyOptions = null, fetchFn = proxyAwareFetch) {
  const initialOrigin = new URL(url).origin;
  let currentUrl = url;
  let headers = init.headers;
  for (let hop = 0; ; hop++) {
    const response = await fetchFn(currentUrl, { ...init, headers, redirect: "manual" }, proxyOptions);
    const isRedirect = response && response.status >= 300 && response.status < 400;
    const location = isRedirect ? response.headers?.get?.("location") : null;
    if (!location) return response;
    if (hop >= MAX_REDIRECT_HOPS) throw new Error("Blocked URL: too many redirects");
    const nextUrl = new URL(location, currentUrl);
    if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
      throw new Error("Blocked URL: redirect protocol not allowed");
    }
    if (nextUrl.origin !== initialOrigin) {
      await assertPublicUrlResolved(nextUrl.toString());
      headers = Object.fromEntries(
        Object.entries(headers || {}).filter(([name]) => !CREDENTIAL_HEADER_RE.test(name)),
      );
    }
    void response.body?.cancel?.().catch(() => {});
    currentUrl = nextUrl.toString();
  }
}

const GZIP_MIN_BYTES = 4096;

/**
 * Gzip body request hanya ke api.anthropic.com (origin resmi Anthropic
 * menerima Content-Encoding: gzip). Di bawah ambang, host lain, sudah
 * ter-encode, hasil tidak lebih kecil, atau kompres gagal → body polos.
 */
export function maybeGzipAnthropicBody(url, bodyStr, headers) {
  const plain = { body: bodyStr, headers };
  try {
    if (new URL(url).hostname !== "api.anthropic.com") return plain;
  } catch {
    return plain;
  }
  if (typeof bodyStr !== "string" || Buffer.byteLength(bodyStr) < GZIP_MIN_BYTES) return plain;
  if (Object.keys(headers || {}).some((name) => name.toLowerCase() === "content-encoding")) return plain;
  try {
    const gzipped = gzipSync(bodyStr, { level: 3 });
    if (gzipped.length >= Buffer.byteLength(bodyStr)) return plain;
    return {
      body: gzipped,
      headers: { ...headers, "Content-Encoding": "gzip", "Content-Length": String(gzipped.length) },
    };
  } catch {
    return plain;
  }
}

/**
 * BaseExecutor - Base class for provider executors
 */
export class BaseExecutor {
  constructor(provider, config) {
    this.provider = provider;
    this.config = config;
    this.noAuth = config?.noAuth || false;
  }

  getProvider() {
    return this.provider;
  }

  getBaseUrls() {
    return this.config.baseUrls || (this.config.baseUrl ? [this.config.baseUrl] : []);
  }

  getFallbackCount() {
    return this.getBaseUrls().length || 1;
  }

  buildUrl(model, stream, urlIndex = 0, credentials = null) {
    if (this.provider?.startsWith?.("openai-compatible-")) {
      const baseUrl = credentials?.providerSpecificData?.baseUrl || OPENAI_COMPAT_BASE;
      const normalized = baseUrl.replace(/\/$/, "");
      const path = resolveOpenAICompatibleApiType(this.provider, credentials) === "responses" ? "/responses" : "/chat/completions";
      return `${normalized}${path}`;
    }
    if (this.provider?.startsWith?.("anthropic-compatible-")) {
      const baseUrl = credentials?.providerSpecificData?.baseUrl || ANTHROPIC_COMPAT_BASE;
      const normalized = baseUrl.replace(/\/$/, "");
      return `${normalized}/messages`;
    }
    const baseUrls = this.getBaseUrls();
    return baseUrls[urlIndex] || baseUrls[0] || this.config.baseUrl;
  }

  buildHeaders(credentials, stream = true) {
    const headers = {
      "Content-Type": "application/json",
      ...this.config.headers
    };

    if (this.provider?.startsWith?.("anthropic-compatible-")) {
      // Anthropic-compatible providers use x-api-key header
      if (credentials.apiKey) {
        headers["x-api-key"] = credentials.apiKey;
      } else if (credentials.accessToken) {
        headers["Authorization"] = `Bearer ${credentials.accessToken}`;
      }
      if (!headers["anthropic-version"]) {
        headers["anthropic-version"] = ANTHROPIC_API_VERSION;
      }
    } else {
      // Standard Bearer token auth for other providers
      if (credentials.accessToken) {
        headers["Authorization"] = `Bearer ${credentials.accessToken}`;
      } else if (credentials.apiKey) {
        headers["Authorization"] = `Bearer ${credentials.apiKey}`;
      }
    }

    if (stream) {
      headers["Accept"] = "text/event-stream";
    }

    return headers;
  }

  // Override in subclass for provider-specific transformations.
  // Default: echo reasoning_content untuk model yang mewajibkannya
  // (DeepSeek/Kimi/MiniMax) agar multi-turn tool tidak 400. Idempoten;
  // DefaultExecutor/OpenCode yang memanggil injector sendiri tidak berubah.
  transformRequest(model, body, stream, credentials) {
    return injectReasoningContent({ provider: this.provider, model, body });
  }

  shouldRetry(status, urlIndex, fallbackCount = this.getFallbackCount()) {
    return status === HTTP_STATUS.RATE_LIMITED && urlIndex + 1 < fallbackCount;
  }

  // Override in subclass for provider-specific refresh
  async refreshCredentials(credentials, log, proxyOptions = null) {
    return null;
  }

  needsRefresh(credentials) {
    return shouldRefreshCredentials(this.provider, credentials);
  }

  parseError(response, bodyText) {
    return { status: response.status, message: bodyText || `HTTP ${response.status}` };
  }

  async execute({ model, body, stream, credentials, signal, log, proxyOptions = null, providerOverrides = null, fallbackLimit = null }) {
    // fallbackLimit caps the URL sweep (integrity retries are single-surface by
    // design: a repair attempt must surface its failure, not sweep surfaces).
    const fallbackCount = fallbackLimit > 0 ? Math.min(this.getFallbackCount(), fallbackLimit) : this.getFallbackCount();
    let lastError = null;
    let lastStatus = 0;
    const retryAttemptsByUrl = {};
    const forceFreshSocketByUrl = {};

    // Merge default retry config with provider-specific config
    const retryConfig = { ...DEFAULT_RETRY_CONFIG, ...this.config.retry };

    // Schedule retry via retryConfig[statusKey]. Returns true when caller should `urlIndex--; continue`
    // response (optional) lets a subclass hook compute a dynamic delay (e.g. antigravity Retry-After).
    const tryRetry = async (urlIndex, statusKey, reason, response = null) => {
      const { attempts, delayMs } = resolveRetryEntry(retryConfig[statusKey]);
      if (attempts <= 0 || retryAttemptsByUrl[urlIndex] >= attempts) return false;
      // Hook: subclass may derive delay from the response (headers/body). null → skip retry, use fallback.
      let waitMs = delayMs;
      if (response && this.computeRetryDelay) {
        const dynamic = await this.computeRetryDelay(response, retryAttemptsByUrl[urlIndex] + 1, delayMs);
        if (dynamic === false) return false; // hook vetoes retry (e.g. Retry-After too long)
        if (dynamic != null) waitMs = dynamic;
      }
      retryAttemptsByUrl[urlIndex]++;
      log?.debug?.("RETRY", `${reason} retry ${retryAttemptsByUrl[urlIndex]}/${attempts} after ${waitMs / 1000}s`);
      void response?.body?.cancel().catch(() => {});
      await delay(waitMs, undefined, { signal });
      return true;
    };

    for (let urlIndex = 0; urlIndex < fallbackCount; urlIndex++) {
      signal?.throwIfAborted();
      const url = this.buildUrl(model, stream, urlIndex, credentials);
      const transformedBody = this.transformRequest(model, body, stream, credentials);
      const headers = this.buildHeaders(credentials, stream, url, model, transformedBody);
      // Urutan merge header, dari umum ke spesifik (yang lebih spesifik menang
      // bila nama header sama):
      //   1. header bawaan executor/registry (dari buildHeaders),
      //   2. override per-provider dari settings (providerOverrides.headers),
      //   3. custom header per-node/koneksi (ide #8, dukung placeholder {{key}}).
      // Node-level (#8) PALING SPESIFIK sehingga diterapkan TERAKHIR dan selalu
      // menang atas provider-level. DefaultExecutor.buildHeaders() memang sudah
      // menerapkan #8 di akhirnya, tapi provider-level di bawah ini akan
      // menimpanya — jadi #8 diterapkan ulang di sini setelah provider-level.
      // Untuk executor/koneksi tanpa customHeaders, applyCustomHeaders no-op.
      if (providerOverrides?.headers) Object.assign(headers, providerOverrides.headers);
      applyCustomHeaders(headers, credentials);

      if (!retryAttemptsByUrl[urlIndex]) retryAttemptsByUrl[urlIndex] = 0;

      // Subclass may answer locally instead of sending (e.g. a request the upstream
      // already refused recently — same answer, zero upstream calls).
      if (this.beforeUpstreamFetch) {
        const local = await this.beforeUpstreamFetch(transformedBody, { model, body, stream, credentials, url });
        if (local) return { response: local, url, headers, transformedBody };
      }

      // Abort if upstream doesn't return response headers within connection timeout
      const connectCtrl = new AbortController();
      const timeoutMs = this.config?.timeoutMs || FETCH_CONNECT_TIMEOUT_MS;
      const connectTimer = setTimeout(() => connectCtrl.abort(new Error("fetch connect timeout")), clampTimerMs(timeoutMs));
      const mergedSignal = signal ? AbortSignal.any([signal, connectCtrl.signal]) : connectCtrl.signal;

      try {
        const bodyStr = JSON.stringify(transformedBody);
        const fetchT0 = Date.now();
        dbg("FETCH", `${this.provider.toUpperCase()} → ${redactUrl(url)} | body=${bodyStr.length}B | connectTimeout=${timeoutMs}ms`);
        const effectiveProxyOptions = forceFreshSocketByUrl[urlIndex]
          ? { ...(proxyOptions || {}), forceFreshSocket: true }
          : proxyOptions;
        const { body: fetchBody, headers: fetchHeaders } = maybeGzipAnthropicBody(url, bodyStr, headers);
        const response = await fetchWithRedirectGuard(url, {
          method: "POST",
          headers: fetchHeaders,
          body: fetchBody,
          signal: mergedSignal
        }, effectiveProxyOptions);
        clearTimeout(connectTimer);
        // A falsy fetch result (broken adapter/mock) used to crash below on
        // `response.headers` with a cryptic TypeError; fail as a network error.
        if (!response) throw new Error("fetch returned no response");
        const ct = response.headers?.get?.("content-type") || "";
        const cl = response.headers?.get?.("content-length") || "?";
        dbg("FETCH", `${this.provider.toUpperCase()} ← ${response.status} | ttft=${Date.now() - fetchT0}ms | ct=${ct} | cl=${cl}`);

        // Subclass may veto any further retry/fallback (e.g. a per-request budget on
        // upstream 429s), in which case this response goes back to the caller as-is.
        const retryAllowed = this.beforeUpstreamRetry
          ? await this.beforeUpstreamRetry(response, { model, body, credentials, urlIndex, transformedBody })
          : true;

        if (retryAllowed && await tryRetry(urlIndex, response.status, `status ${response.status}`, response)) {
          // A 502 from an edge is typically a poisoned keep-alive socket — retry fresh.
          if (response.status === HTTP_STATUS.BAD_GATEWAY) forceFreshSocketByUrl[urlIndex] = true;
          urlIndex--; continue;
        }

        if (retryAllowed && this.shouldRetry(response.status, urlIndex, fallbackCount)) {
          void response.body?.cancel().catch(() => {});
          log?.debug?.("RETRY", `${response.status} on ${redactUrl(url)}, trying fallback ${urlIndex + 1}`);
          lastStatus = response.status;
          continue;
        }

        return { response, url, headers, transformedBody };
      } catch (error) {
        clearTimeout(connectTimer);
        lastError = error;
        // connectCtrl hanya di-abort oleh timer kita sendiri (abort dari
        // signal client tidak mempropagasi ke sini), jadi
        // signal.aborted === timer connect-timeout menyala.
        const isConnectTimeout = connectCtrl.signal.aborted;
        dbg("FETCH", `${this.provider.toUpperCase()} ✖ ${error.name}: ${error.message}${isConnectTimeout ? " (connect timeout → fail-fast ke failover akun)" : ""}`);
        // Connect timeout = upstream lambat/tidak responsif, bukan gangguan
        // sesaat. Retry buta ke URL yang sama hanya membakar waktu
        // (4x60s + backoff = 249s, melebihi separuh budget timeout client).
        // Fail-fast: lempar langsung agar caller failover ke akun berikutnya.
        // Error ini membawa reason Error("fetch connect timeout")
        // (name="Error", bukan "AbortError") sehingga chatCore memetakannya
        // ke 502 → failover akun tetap jalan. Client abort asli
        // (AbortError) diteruskan apa adanya → 499.
        if (isConnectTimeout || signal?.aborted || error.name === "AbortError" || error.code === "ERR_PROXY_CONFIG") throw error;

        // Map network/fetch exceptions to 502 retry config; force a fresh socket on retry
        // so a silently-dropped keep-alive socket is never reused from the pool.
        if (await tryRetry(urlIndex, HTTP_STATUS.BAD_GATEWAY, `network "${error.message}"`)) {
          forceFreshSocketByUrl[urlIndex] = true;
          urlIndex--; continue;
        }

        if (urlIndex + 1 < fallbackCount) {
          log?.debug?.("RETRY", `Error on ${redactUrl(url)}, trying fallback ${urlIndex + 1}`);
          continue;
        }
        throw error;
      }
    }

    throw lastError || new Error(`All ${fallbackCount} URLs failed with status ${lastStatus}`);
  }
}

export default BaseExecutor;
