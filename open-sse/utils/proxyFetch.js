import { Readable } from "stream";
import {
  MEMORY_CONFIG,
  FRESH_RETRY_KEEPALIVE_TIMEOUT_MS,
  STALE_SOCKET_ERROR_CODES,
  NON_STALE_SOCKET_ERROR_CODES,
  STALE_SOCKET_ERROR_SUBSTRINGS,
  resolveKeepAliveTimeouts,
  isFreshSocketReplayEnabled,
} from "../config/runtimeConfig.js";
import { ensureClaudeCliVersion, applyClaudeCliVersion } from "./claudeCliVersion.js";
import { dbg } from "./debugLog.js";
import { redactUrl } from "../../src/lib/requestReplayBuffer.js";

const proxyDispatchers = new Map();
const directDispatchers = new Map();

export function resetDirectDispatchersForTests() {
  directDispatchers.clear();
  proxyDispatchers.clear();
  proxyFailureStreaks.clear();
}

// Dispatcher proxy ter-cache bisa beracun (tunnel mati diam-diam): setelah
// kegagalan transport berulang, evict+close agar request berikut membuat
// dispatcher segar, bukan menabrak tunnel yang sama terus.
const PROXY_EVICT_THRESHOLD = 3;
const PROXY_FAILURE_WINDOW_MS = 60_000;
const proxyFailureStreaks = new Map();

export function recordProxyTransportSuccess(proxyUrl) {
  const normalized = normalizeProxyUrl(proxyUrl);
  if (normalized) proxyFailureStreaks.delete(normalized);
}

/** Catat kegagalan transport proxy; true bila dispatcher di-evict. */
export function recordProxyTransportFailure(proxyUrl, now = Date.now()) {
  const normalized = normalizeProxyUrl(proxyUrl);
  if (!normalized) return false;
  const recent = (proxyFailureStreaks.get(normalized) || [])
    .filter((ts) => now - ts <= PROXY_FAILURE_WINDOW_MS);
  recent.push(now);
  if (recent.length < PROXY_EVICT_THRESHOLD) {
    proxyFailureStreaks.set(normalized, recent);
    return false;
  }
  proxyFailureStreaks.delete(normalized);
  for (const [key, dispatcher] of [...proxyDispatchers.entries()]) {
    if (key.startsWith(`${normalized}::`)) {
      proxyDispatchers.delete(key);
      // close() undici graceful: request yang masih memakai dispatcher
      // ini selesai dulu. Kegagalan close tidak boleh mengganggu.
      try { dispatcher?.close?.()?.catch?.(() => {}); } catch { /* abaikan */ }
    }
  }
  return true;
}

const TRANSPORT_FAILURE_CODES = new Set([
  "ECONNRESET", "ETIMEDOUT", "EPIPE", "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT",
]);

function isProxyTransportFailure(error) {
  if (!error || error.name === "AbortError") return false;
  const code = error?.cause?.code || error?.code || "";
  if (TRANSPORT_FAILURE_CODES.has(code)) return true;
  const msg = `${error?.message || ""} ${error?.cause?.message || ""}`.toLowerCase();
  return msg.includes("socket hang up") || msg.includes("other side closed");
}

export function isStaleSocketError(error) {
  if (!error || error.name === "AbortError" || isTlsCertError(error)) return false;
  const code = error?.cause?.code || error?.code || "";
  if (NON_STALE_SOCKET_ERROR_CODES.has(code)) return false;
  if (STALE_SOCKET_ERROR_CODES.has(code)) return true;
  const msg = `${error?.message || ""} ${error?.cause?.message || ""}`.toLowerCase();
  return STALE_SOCKET_ERROR_SUBSTRINGS.some((sub) => msg.includes(sub));
}

// Transport fetch: the global fetch as captured at import. Callers (and tests)
// stub it before importing, so a foreign capture is honoured as-is — handing
// it an undici dispatcher it cannot honour would be meaningless. A native
// capture, or our own patched fetch left over from a previous import of this
// module, means nobody stubbed it: use this package's own undici copy, whose
// dispatchers the bundled-in-Node fetch may reject as foreign.
const capturedFetch = globalThis.fetch;
const useUndiciTransport =
  typeof capturedFetch !== "function" ||
  Function.prototype.toString.call(capturedFetch).includes("[native code]") ||
  capturedFetch.__proxyFetchPatched === true;
let undiciFetch = null;
async function rawFetch(url, options) {
  if (!useUndiciTransport) return capturedFetch(url, options);
  undiciFetch ??= (await import("undici")).fetch;
  return undiciFetch(url, options);
}

const CLAUDE_UA_PROBE = /claude-cli\/\d/;
function hasClaudeCliHeader(headers) {
  if (!headers) return false;
  const values = headers instanceof Headers ? [...headers.values()] : Array.isArray(headers) ? headers.map((h) => h[1]) : Object.values(headers);
  return values.some((v) => typeof v === "string" && CLAUDE_UA_PROBE.test(v));
}

// DNS cache — use Map to avoid prototype pollution via malformed hostnames
const DNS_CACHE = new Map();
const TLS_CERT_ERRORS = new Set([
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function isTlsCertError(err) {
  const code = err?.cause?.code || err?.code;
  return TLS_CERT_ERRORS.has(code);
}
const MITM_BYPASS_HOSTS = [
  "cloudcode-pa.googleapis.com",
  "daily-cloudcode-pa.googleapis.com",
  "api.individual.githubcopilot.com",
  "q.us-east-1.amazonaws.com",
  "codewhisperer.us-east-1.amazonaws.com",
  "api2.cursor.sh",
];
const GOOGLE_DNS_SERVERS = ["8.8.8.8", "8.8.4.4"];
const HTTPS_PORT = 443;
const HTTP_SUCCESS_MIN = 200;
const HTTP_SUCCESS_MAX = 300;

function normalizeString(value) {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

/**
 * Simpan entri DNS dengan eviksi LRU sederhana.
 * Map menjaga urutan insert: entri yang baru dipakai/ditulis dipindah ke
 * posisi paling baru, dan bila penuh, entri tertua dibuang. Ini menjaga
 * DNS_CACHE tidak tumbuh tanpa batas pada server long-running.
 */
function simpanDnsCache(hostname, entry) {
  DNS_CACHE.delete(hostname);
  DNS_CACHE.set(hostname, entry);
  while (DNS_CACHE.size > MEMORY_CONFIG.dnsCacheMaxSize) {
    DNS_CACHE.delete(DNS_CACHE.keys().next().value);
  }
}

/**
 * Resolve real IP using Google DNS (bypass system DNS)
 */
async function resolveRealIP(hostname) {
  const cached = DNS_CACHE.get(hostname);
  if (cached) {
    if (Date.now() < cached.expiry) {
      simpanDnsCache(hostname, cached); // refresh urutan LRU
      return cached.ip;
    }
    DNS_CACHE.delete(hostname); // kedaluwarsa — resolve ulang
  }

  try {
    const dns = await import("dns");
    const { promisify } = await import("util");
    const resolver = new dns.Resolver();
    resolver.setServers(GOOGLE_DNS_SERVERS);
    const resolve4 = promisify(resolver.resolve4.bind(resolver));
    const addresses = await resolve4(hostname);
    simpanDnsCache(hostname, { ip: addresses[0], expiry: Date.now() + MEMORY_CONFIG.dnsCacheTtlMs });
    return addresses[0];
  } catch (error) {
    console.warn(`[ProxyFetch] DNS resolve failed for ${hostname}:`, error.message);
    return null;
  }
}

/**
 * Check if request should bypass MITM DNS redirect
 */
function shouldBypassMitmDns(url) {
  try {
    const hostname = new URL(url).hostname;
    return MITM_BYPASS_HOSTS.some(host => hostname.includes(host));
  } catch { return false; }
}

function shouldBypassByNoProxy(targetUrl, noProxyValue) {
  const noProxy = normalizeString(noProxyValue);
  if (!noProxy) return false;

  let hostname;
  try { hostname = new URL(targetUrl).hostname.toLowerCase(); } catch { return false; }
  const patterns = noProxy.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean);

  return patterns.some((pattern) => {
    if (pattern === "*") return true;
    if (pattern.startsWith(".")) return hostname.endsWith(pattern) || hostname === pattern.slice(1);
    return hostname === pattern || hostname.endsWith(`.${pattern}`);
  });
}

/**
 * Get proxy URL from environment
 */
function getEnvProxyUrl(targetUrl) {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy;
  if (shouldBypassByNoProxy(targetUrl, noProxy)) return null;

  let protocol;
  try { protocol = new URL(targetUrl).protocol; } catch { return null; }

  if (protocol === "https:") {
    return process.env.HTTPS_PROXY || process.env.https_proxy ||
      process.env.ALL_PROXY || process.env.all_proxy;
  }

  return process.env.HTTP_PROXY || process.env.http_proxy ||
    process.env.ALL_PROXY || process.env.all_proxy;
}

/**
 * Normalize proxy URL (allow host:port)
 */
function normalizeProxyUrl(proxyUrl) {
  const normalizedInput = normalizeString(proxyUrl);
  if (!normalizedInput) return null;

  try {

    new URL(normalizedInput);
    return normalizedInput;
  } catch {
    // Allow "127.0.0.1:7890" style values
    return `http://${normalizedInput}`;
  }
}

export function resolveConnectionProxyUrl(targetUrl, proxyOptions) {
  const enabled = proxyOptions?.enabled === true || proxyOptions?.connectionProxyEnabled === true;
  if (!enabled) return null;

  const proxyUrlRaw = normalizeString(proxyOptions?.url ?? proxyOptions?.connectionProxyUrl);
  if (!proxyUrlRaw) return null;

  const noProxy = normalizeString(proxyOptions?.noProxy ?? proxyOptions?.connectionNoProxy);
  if (noProxy && shouldBypassByNoProxy(targetUrl, noProxy)) return null;

  return normalizeProxyUrl(proxyUrlRaw);
}

// ISP DPI (VN → api.anthropic.com) RSTs Node's default TLS ClientHello curve
// list; a single curve rewrites the fingerprint enough to pass. Empirically:
// default agent = ECONNRESET 100%, X25519 = through 100%.
const TLS_ECDH_CURVE = process.env.NINEROUTER_TLS_ECDH_CURVE || "X25519";

// autoSelectFamilyAttemptTimeout = happy eyeballs (RFC 8305): race both address
// families, fall over in 250ms — replaces the old global ipv4first flag, which fixed
// one broken-family network by breaking the other (see claude-code#20240).
// requestTls must stay TLS-options-only (undici 8 rejects connect-level options there
// with UND_ERR_INVALID_ARG).
const EYEBALLS_CONNECT = { autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 250 };
function buildConnectOptions(insecure) {
  return { ...EYEBALLS_CONNECT, ecdhCurve: TLS_ECDH_CURVE, ...(insecure ? { rejectUnauthorized: false } : {}) };
}

function evictOldest(cacheMap) {
  if (cacheMap.size >= MEMORY_CONFIG.proxyDispatchersMaxSize) {
    cacheMap.delete(cacheMap.keys().next().value);
  }
}

async function getOrCreateDirectAgent(key, insecure, keepAliveTimeout, keepAliveMaxTimeout) {
  const cached = directDispatchers.get(key);
  if (cached) return cached;
  const { Agent } = await import("undici");
  evictOldest(directDispatchers);
  const agent = new Agent({
    connect: buildConnectOptions(insecure),
    // undici default membatasi header respons 16 KB; upstream dengan
    // set-cookie raksasa (~30 KB) gagal UND_ERR_HEADERS_OVERFLOW.
    maxHeaderSize: 128 * 1024,
    keepAliveTimeout,
    keepAliveMaxTimeout,
  });
  directDispatchers.set(key, agent);
  return agent;
}

/**
 * Shared direct dispatcher with capped keep-alive TTL. Prevents undici from
 * reusing idle sockets that upstream edges (NVIDIA NIM, Cloudflare) silently
 * dropped without sending a TCP RST.
 */
export function getDirectDispatcher(insecure = false) {
  const { keepAliveTimeout, keepAliveMaxTimeout } = resolveKeepAliveTimeouts();
  const key = `direct::${insecure ? "insecure" : "secure"}::${keepAliveTimeout}::${keepAliveMaxTimeout}`;
  return getOrCreateDirectAgent(key, insecure, keepAliveTimeout, keepAliveMaxTimeout);
}

/**
 * No-keep-alive retry dispatcher (`keepAliveTimeout: 1ms`) — guarantees a fresh
 * TCP/TLS connection after a poisoned pooled socket or a connect timeout.
 */
export function getFreshRetryDispatcher(insecure = false) {
  const key = `fresh::${insecure ? "insecure" : "secure"}`;
  return getOrCreateDirectAgent(
    key,
    insecure,
    FRESH_RETRY_KEEPALIVE_TIMEOUT_MS,
    FRESH_RETRY_KEEPALIVE_TIMEOUT_MS
  );
}

/**
 * Create proxy or direct dispatcher lazily (undici-compatible).
 * Always returns a dispatcher — the direct path needs the custom Agent too,
 * otherwise the default global agent's ClientHello gets RST-ed by DPI.
 */
async function getDispatcher(proxyUrl, insecure = false, forceFreshSocket = false) {
  const normalized = normalizeProxyUrl(proxyUrl);
  if (!normalized) {
    return forceFreshSocket ? getFreshRetryDispatcher(insecure) : getDirectDispatcher(insecure);
  }

  // Same keep-alive cap as the direct agent: an idle CONNECT tunnel that the proxy or its
  // upstream dropped without a TCP RST must not be reused. forceFreshSocket gets its own
  // no-keep-alive dispatcher so a retry never lands on the poisoned pooled tunnel.
  // Cache dibedakan per (proxy, insecure, keep-alive): dispatcher insecure memakai
  // rejectUnauthorized:false dan tidak boleh dipakai ulang untuk request aman.
  const { keepAliveTimeout, keepAliveMaxTimeout } = forceFreshSocket
    ? { keepAliveTimeout: FRESH_RETRY_KEEPALIVE_TIMEOUT_MS, keepAliveMaxTimeout: FRESH_RETRY_KEEPALIVE_TIMEOUT_MS }
    : resolveKeepAliveTimeouts();
  const key = `${normalized}::${insecure ? "insecure" : "secure"}::${keepAliveTimeout}::${keepAliveMaxTimeout}`;
  if (!proxyDispatchers.has(key)) {
    // Evict oldest entry if max size reached — tutup dispatcher yang
    // di-evict agar socket/timer undici dilepas (hindari kebocoran fd
    // pada server long-running). Kegagalan close tidak boleh mengganggu request.
    if (proxyDispatchers.size >= MEMORY_CONFIG.proxyDispatchersMaxSize) {
      const oldestKey = proxyDispatchers.keys().next().value;
      const oldest = proxyDispatchers.get(oldestKey);
      proxyDispatchers.delete(oldestKey);
      try {
        await oldest?.close?.();
      } catch { /* abaikan */ }
    }
    const { ProxyAgent } = await import("undici");
    const dispatcher = new ProxyAgent({
      uri: normalized,
      maxHeaderSize: 128 * 1024,
      connect: EYEBALLS_CONNECT,
      requestTls: { ecdhCurve: TLS_ECDH_CURVE, ...(insecure ? { rejectUnauthorized: false } : {}) },
      keepAliveTimeout,
      keepAliveMaxTimeout,
    });
    proxyDispatchers.set(key, dispatcher);
  }

  return proxyDispatchers.get(key);
}

function isBodyReplaySafe(body) {
  return !(body && typeof body.getReader === "function" && body.locked);
}

function withDispatcher(options, dispatcher) {
  return dispatcher ? { ...options, dispatcher } : options;
}

// A dispatcher is an undici-only option: attach it when the transport is
// undici's fetch, or when a proxy forces a ProxyAgent. A plain direct call
// through a stubbed/foreign fetch carries none.
const attachDispatcher = (proxyUrl) => Boolean(proxyUrl) || useUndiciTransport;

async function fetchWithTlsFallback(url, options, proxyUrl, forceFreshSocket = false) {
  try {
    // Protocol adapters may need Node's HTTP/1 transport on the direct path.
    // Keep proxy/no-proxy resolution and strict-proxy enforcement here.
    if (!proxyUrl && options.directFetch) return await options.directFetch(url, options);
    // Dispatcher dari pemanggil (mis. guarded lookup anti-rebinding
    // fetchPublic) dihormati pada jalur direct: menggantinya dengan agent
    // biasa akan membuka lagi celah yang sedang ditutup pemanggil.
    const callerDispatcher = !proxyUrl && !forceFreshSocket ? options.dispatcher : undefined;
    const dispatcher = callerDispatcher || (attachDispatcher(proxyUrl)
      ? await getDispatcher(proxyUrl, false, forceFreshSocket)
      : undefined);
    return await rawFetch(url, withDispatcher(options, dispatcher));
  } catch (err) {
    const isStrictSsl = options.strictTls === true || process.env.STRICT_SSL === "true" || process.env.STRICT_SSL === "1";
    if (!isStrictSsl && !options.dispatcher && isTlsCertError(err)) {
      // Body stream yang sudah terkunci tidak bisa di-retry — lempar error asli.
      if (!isBodyReplaySafe(options.body)) {
        throw err;
      }
      // ponytail: fallback agent insecure in-memory untuk sertifikat MITM
      // korporat/antivirus yang self-signed
      console.warn(`[ProxyFetch] TLS cert verification failed (${err.cause?.code || err.code}), retrying with insecure TLS: ${redactUrl(String(url))}`);
      const insecureDispatcher = attachDispatcher(proxyUrl)
        ? await getDispatcher(proxyUrl, true, forceFreshSocket)
        : undefined;
      return await rawFetch(url, withDispatcher(options, insecureDispatcher));
    }

    // Stale keep-alive recovery: a pooled socket (direct, or a CONNECT tunnel through the
    // proxy) died before returning headers. Replay once on the fresh-socket dispatcher
    // instead of waiting out the connect timeout. Gate lokal isFreshSocketReplayEnabled
    // (FETCH_FRESH_RETRY=off) tetap dipertahankan.
    if (
      !forceFreshSocket
      && !options.dispatcher
      && !options.directFetch
      && !options.signal?.aborted
      && isBodyReplaySafe(options.body)
      && isFreshSocketReplayEnabled()
      && isStaleSocketError(err)
    ) {
      dbg("FETCH", `stale keep-alive socket (${err.cause?.code || err.code || err.message}), retrying on fresh socket: ${redactUrl(String(url))}`);
      return await fetchWithTlsFallback(url, options, proxyUrl, true);
    }
    throw err;
  }
}

// ─── MITM-bypass connection pooling ─────────────────────────────────────
// Temuan #6: implementasi lama membuka socket + TLS handshake BARU per
// request (mahal: DNS + TCP + TLS setiap kali). Sekarang satu undici Agent
// di-cache dan dipakai ulang untuk semua origin bypass; logika DNS-bypass
// dipindah ke fungsi `lookup` kustom sehingga koneksi tetap di-pool.
//
// Keamanan dipertahankan: SNI (servername) dan validasi sertifikat tetap
// memakai hostname asli dari URL (perilaku default undici) — TIDAK ADA
// rejectUnauthorized: false. `lookup` hanya mengganti IP tujuan koneksi.
let bypassAgent = null;
let bypassAgentGagal = false;

/**
 * Custom DNS lookup untuk bypass MITM: resolve via Google DNS (bukan DNS
 * sistem), lalu kembalikan IP-nya ke socket. Dipakai sebagai
 * `connect.lookup` pada undici Agent.
 */
function bypassLookup(hostname, _options, callback) {
  resolveRealIP(hostname).then(
    (ip) => {
      if (!ip) {
        callback(new Error(`[ProxyFetch] DNS bypass gagal resolve ${hostname}`));
        return;
      }
      // undici/Node memanggil lookup dengan options.all=true → callback
      // harus menerima array [{ address, family }], bukan argumen tunggal.
      if (_options && _options.all) callback(null, [{ address: ip, family: 4 }]);
      else callback(null, ip, 4);
    },
    (err) => callback(err instanceof Error ? err : new Error(String(err)))
  );
}

async function getBypassAgent() {
  if (bypassAgent) return bypassAgent;
  if (bypassAgentGagal) throw new Error("[ProxyFetch] bypass agent gagal dibuat sebelumnya");
  try {
    const { Agent } = await import("undici");
    bypassAgent = new Agent({
      maxHeaderSize: 128 * 1024,
      // lookup kustom → koneksi ke IP hasil Google DNS, tapi TLS tetap
      // memverifikasi sertifikat terhadap hostname asli (SNI otomatis).
      connect: { lookup: bypassLookup },
    });
    return bypassAgent;
  } catch (err) {
    bypassAgentGagal = true;
    throw err;
  }
}

/**
 * Implementasi lama (satu koneksi per request) — dipertahankan sebagai
 * fallback bila pembuatan pool gagal, agar tidak ada regresi konektivitas.
 */
async function createBypassRequestLegacy(parsedUrl, realIP, options) {
  const httpsModule = await import("https");
  const netModule = await import("net");
  // CJS modules expose exports via .default in ESM dynamic import context
  const https = httpsModule.default ?? httpsModule;
  const net = netModule.default ?? netModule;

  return new Promise((resolve, reject) => {
    const socket = new net.Socket();

    socket.connect(HTTPS_PORT, realIP, () => {
      const reqOptions = {
        socket,
        // SNI + cert hostname are validated against the hostname the caller
        // asked for, not the IP we connected to. This keeps the DNS-bypass
        // (avoiding /etc/hosts MITM) while still rejecting on-path attackers
        // that present a different cert. The MITM_BYPASS_HOSTS targets are
        // all public-CA-issued (Google / GitHub / AWS / Cursor) so default
        // verification works without any extra trust store.
        servername: parsedUrl.hostname,
        path: parsedUrl.pathname + parsedUrl.search,
        method: options.method || "POST",
        headers: {
          ...options.headers,
          Host: parsedUrl.hostname,
        },
      };

      const req = https.request(reqOptions, (res) => {
        const response = {
          ok: res.statusCode >= HTTP_SUCCESS_MIN && res.statusCode < HTTP_SUCCESS_MAX,
          status: res.statusCode,
          statusText: res.statusMessage,
          headers: new Map(Object.entries(res.headers)),
          body: Readable.toWeb(res),
          text: async () => {
            const chunks = [];
            for await (const chunk of res) chunks.push(chunk);
            return Buffer.concat(chunks).toString();
          },
          json: async () => JSON.parse(await response.text()),
        };
        resolve(response);
      });

      req.on("error", reject);
      if (options.body) {
        // Buffer/Uint8Array (mis. body gzip) ditulis apa adanya.
        req.write(
          typeof options.body === "string" || options.body instanceof Uint8Array
            ? options.body
            : JSON.stringify(options.body),
        );
      }
      req.end();
    });

    socket.on("error", reject);
  });
}

/**
 * HTTPS request via pooled undici Agent dengan DNS-bypass (perilaku dan
 * signature identik dengan implementasi lama dari sudut pandang pemanggil).
 */
async function createBypassRequest(parsedUrl, realIP, options) {
  let agent;
  try {
    agent = await getBypassAgent();
  } catch (err) {
    console.warn(`[ProxyFetch] Bypass pool gagal dibuat, fallback ke koneksi langsung: ${err.message}`);
    return createBypassRequestLegacy(parsedUrl, realIP, options);
  }

  // Hostname asli tetap di URL → SNI + validasi sertifikat tidak berubah.
  const targetUrl = `${parsedUrl.protocol}//${parsedUrl.hostname}${parsedUrl.port ? `:${parsedUrl.port}` : ""}${parsedUrl.pathname}${parsedUrl.search}`;
  const body = options.body == null
    ? undefined
    : (typeof options.body === "string" || options.body instanceof Uint8Array
      ? options.body
      : JSON.stringify(options.body));

  const res = await rawFetch(targetUrl, {
    method: options.method || "POST",
    headers: {
      ...options.headers,
      Host: parsedUrl.hostname,
    },
    body,
    signal: options.signal,
    // redirect manual: samakan perilaku lama (https.request tidak follow redirect)
    redirect: "manual",
    dispatcher: agent,
  });

  // Bentuk respons dipertahankan identik dengan implementasi lama.
  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    headers: new Map(res.headers.entries()),
    body: res.body,
    text: () => res.text(),
    json: () => res.json(),
  };
}

export async function proxyAwareFetch(url, options = {}, proxyOptions = null) {
  // Keep the spoofed Claude Code version current (new models require a minimum CLI version).
  // Refresh in the background: the request uses the version already known, so an
  // unreachable npm registry can never add latency to the chat path.
  if (hasClaudeCliHeader(options?.headers)) {
    void ensureClaudeCliVersion(rawFetch);
    options = { ...options, headers: applyClaudeCliVersion(options.headers) };
  }
  const targetUrl = typeof url === "string" ? url : url.toString();

  // Vercel relay: forward request via relay headers
  const vercelRelayUrl = normalizeString(proxyOptions?.vercelRelayUrl);
  if (vercelRelayUrl) {
    const parsed = new URL(targetUrl);
    const baseHeaders = options.headers instanceof Headers
      ? Object.fromEntries(options.headers.entries())
      : { ...(options.headers || {}) };
    const relayHeaders = {
      ...baseHeaders,
      "x-relay-target": `${parsed.protocol}//${parsed.host}`,
      "x-relay-path": `${parsed.pathname}${parsed.search}`,
    };
    return rawFetch(vercelRelayUrl, { ...options, headers: relayHeaders });
  }

  const connectionProxyUrl = resolveConnectionProxyUrl(targetUrl, proxyOptions);
  const envProxyUrl = connectionProxyUrl ? null : normalizeProxyUrl(getEnvProxyUrl(targetUrl));
  const proxyUrl = connectionProxyUrl || envProxyUrl;
  const forceFreshSocket = proxyOptions?.forceFreshSocket === true || options?.forceFreshSocket === true;

  // Konfigurasi proxy rusak (pool tak valid / DB error) padahal proxy
  // dimaksudkan untuk koneksi ini: selalu catat ke Console Log, dan
  // fail-closed (500) bila tidak ada proxy yang bisa dipakai. Kalau
  // fallback legacy masih menyediakan proxy, request diteruskan lewat
  // sana tapi masalah pool tetap tercatat.
  const proxyConfigError = normalizeString(proxyOptions?.proxyConfigError);
  if (proxyConfigError) {
    console.error(`[ProxyFetch] ${proxyConfigError} | target=${redactUrl(targetUrl)}`);
    if (!proxyUrl) {
      throw Object.assign(new Error(`[ProxyFetch] ${proxyConfigError}`), { code: "ERR_PROXY_CONFIG" });
    }
  }

  // noProxy adalah bagian dari konfigurasi proxy provider sendiri: host yang
  // dikecualikan memang dimaksudkan direct, jadi strict tidak boleh me-throw
  // untuknya. Strict hanya mengikat host yang wajib lewat proxy.
  const connNoProxy = normalizeString(proxyOptions?.noProxy ?? proxyOptions?.connectionNoProxy);
  const noProxyExempt = connNoProxy ? shouldBypassByNoProxy(targetUrl, connNoProxy) : false;

  // Mode strict berarti "jangan pernah keluar lewat IP langsung".
  // Gate pada proxy yang *dimaksudkan*: pemanggil seperti executor Qoder memakai
  // strictProxy dengan arti "jangan replay request ini secara langsung bila proxy
  // gagal" (signature COSY yang di-replay mengembalikan 403), bukan "proxy wajib
  // ada". Bila tidak ada yang dikonfigurasi, mereka harus tetap jalan.
  const proxyIntended = proxyOptions?.proxyPoolId
    || proxyOptions?.enabled === true
    || proxyOptions?.connectionProxyEnabled === true
    || !!normalizeString(proxyOptions?.url ?? proxyOptions?.connectionProxyUrl);
  const strictHold = proxyOptions?.strictProxy === true && proxyIntended;

  // MITM DNS bypass: for known MITM-intercepted hosts, resolve real IP to avoid DNS spoof
  if (shouldBypassMitmDns(targetUrl)) {
    if (proxyUrl) {
      // Proxy resolves DNS externally (not affected by /etc/hosts) — use proxy directly
      try {
        return await fetchWithTlsFallback(url, options, proxyUrl, forceFreshSocket);
      } catch (proxyError) {
        if (proxyOptions?.strictProxy === true) {
          throw new Error(`[ProxyFetch] Proxy required but failed (strictProxy=true): ${proxyError.message}`);
        }
        console.warn(`[ProxyFetch] Proxy failed, falling back to direct bypass: ${proxyError.message}`);
      }
    }
    // No proxy — manually resolve real IP to bypass DNS spoof.
    // Ini koneksi langsung ke IP: di bawah strict hold harus ditolak, bukan
    // diam-diam mengekspos alamat asli (#4333). Pengecualian: host yang masuk
    // noProxy memang dimaksudkan direct oleh konfigurasi provider sendiri.
    if (strictHold && !noProxyExempt) {
      throw new Error("[ProxyFetch] Proxy required but none resolved (strictProxy=true)");
    }
    try {
      const parsedUrl = new URL(targetUrl);
      const realIP = await resolveRealIP(parsedUrl.hostname);
      if (realIP) return await createBypassRequest(parsedUrl, realIP, options);
    } catch (error) {
      console.warn(`[ProxyFetch] MITM bypass failed: ${error.message}`);
    }
  }

  if (proxyUrl) {
    try {
      const response = await fetchWithTlsFallback(url, options, proxyUrl, forceFreshSocket);
      recordProxyTransportSuccess(proxyUrl);
      return response;
    } catch (proxyError) {
      if (!options.signal?.aborted && isProxyTransportFailure(proxyError)) {
        recordProxyTransportFailure(proxyUrl);
      }
      // If strictProxy is enabled, fail hard instead of falling back to direct
      if (proxyOptions?.strictProxy === true) {
        throw new Error(`[ProxyFetch] Proxy required but failed (strictProxy=true): ${proxyError.message}`);
      }
      console.warn(`[ProxyFetch] Proxy failed, falling back to direct: ${proxyError.message}`);
      return fetchWithTlsFallback(url, options, null, forceFreshSocket);
    }
  }

  // Sampai di sini dengan proxy terkonfigurasi tapi tidak ter-resolve adalah
  // kasus strict — pool nonaktif atau kosong, atau semua proxy terhapus —
  // jadi tolak daripada diam-diam mengekspos alamat asli (#4333). Blok catch
  // di atas hanya mencakup proxy yang benar-benar sempat dicoba.
  // Host noProxy dikecualikan: direct memang dimaksudkan konfigurasinya.
  if (strictHold && !noProxyExempt) {
    throw new Error("[ProxyFetch] Proxy required but none resolved (strictProxy=true)");
  }

  // got-scraping disabled — use native fetch directly
  // (Re-enable per-host by wrapping with tryGotScrapingFetch when needed)
  return fetchWithTlsFallback(url, options, null, forceFreshSocket);
}

/**
 * Patched global fetch with env-proxy support and MITM DNS bypass
 */
async function patchedFetch(url, options = {}) {
  return proxyAwareFetch(url, options, null);
}
// Tag our own patch so a later re-import (fresh module instance) still
// recognises it as "nobody stubbed fetch" instead of a foreign fetch.
patchedFetch.__proxyFetchPatched = true;

// Idempotency guard — only patch once to avoid wrapping multiple times
if (globalThis.fetch !== patchedFetch) {
  globalThis.fetch = patchedFetch;
}

export default patchedFetch;
