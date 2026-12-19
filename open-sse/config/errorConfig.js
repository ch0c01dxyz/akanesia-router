// OpenAI-compatible error types mapping (client-facing)
export const ERROR_TYPES = {
  400: { type: "invalid_request_error", code: "bad_request" },
  401: { type: "authentication_error", code: "invalid_api_key" },
  402: { type: "billing_error", code: "payment_required" },
  403: { type: "permission_error", code: "permission_denied" },
  404: { type: "invalid_request_error", code: "model_not_found" },
  406: { type: "invalid_request_error", code: "model_not_supported" },
  429: { type: "rate_limit_error", code: "rate_limit_exceeded" },
  500: { type: "server_error", code: "internal_server_error" },
  502: { type: "server_error", code: "bad_gateway" },
  503: { type: "server_error", code: "service_unavailable" },
  504: { type: "server_error", code: "gateway_timeout" }
};

// Default error messages per status code (client-facing)
export const DEFAULT_ERROR_MESSAGES = {
  400: "Bad request",
  401: "Invalid API key provided",
  402: "Payment required",
  403: "Access denied by upstream provider",
  404: "Model not found",
  406: "Model not supported",
  429: "Rate limit exceeded",
  500: "Internal server error",
  502: "Bad gateway - upstream provider error",
  503: "Service temporarily unavailable",
  504: "Gateway timeout"
};

// Exponential backoff config for rate limits
export const BACKOFF_CONFIG = {
  base: 2000,
  max: 5 * 60 * 1000,
  maxLevel: 15
};

// Default cooldown for transient/unknown errors
export const TRANSIENT_COOLDOWN_MS = 30 * 1000;

// Hard cap for provider-reported rate limit cooldown (e.g. codex resets_at can be 5-6h)
export const MAX_RATE_LIMIT_COOLDOWN_MS = 30 * 60 * 1000;

// Cap for a verified reset timestamp (resetsAtMs dari executor/Retry-After):
// jendela kuota nyata bisa 5 jam (Codex) sampai 7 hari (Claude), jadi cap
// generik 30 menit di atas membuat akun terkunci ulang berulang (relock-loop)
// sebelum reset sebenarnya. Cap ini hanya pengaman dari timestamp rusak/jahat
// yang mengunci akun bertahun-tahun.
export const MAX_VERIFIED_RESET_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

// --- Klasifikasi request-scoped / contention (Scope B core) ---
// Error-error ini TIDAK boleh mengunci akun/model: akunnya sehat, yang salah
// adalah request ini (refusal, request kegedean) atau akun sedang sibuk
// (concurrency). Dipakai markAccountUnavailable (src/sse/services/auth.js)
// sebelum aturan cooldown generik.

const CONCURRENCY_PATTERNS = [
  /too many (?:concurrent|simultaneous|parallel) (?:requests?|connections?|sessions?|calls?)/i,
  /concurrent (?:requests?|connections?|sessions?) limit/i,
  /concurrency limit/i,
  /max(?:imum)? concurrency/i,
  /parallel requests? limit/i,
  /simultaneous requests? limit/i,
  /high concurrency usage/i,
  // GLM/z.ai code 1302: konkurensi API terlalu tinggi
  /并发数?过高/,
];

/** 429 batas konkurensi (akun sibuk), bukan kuota habis. Kuota eksplisit menang. */
export function isConcurrencyLimit429(status, errorText) {
  if (Number(status) !== 429) return false;
  const text = String(errorText ?? "");
  if (!CONCURRENCY_PATTERNS.some((pat) => pat.test(text))) return false;
  return !/insufficient_quota|quota_exceeded|credit_balance_exhausted/i.test(text);
}

/** Refusal kebijakan konten: request-scoped, jangan cooldown/fallback akun. */
export function isContentPolicyRefusal(status, errorText) {
  const code = Number(status);
  if (code !== 400 && code !== 403 && code !== 422) return false;
  return /cyber_policy|content[_ ]policy|policy[_ ]violation/i.test(String(errorText ?? ""));
}

const RATE_LIMIT_OVERSHOOT_RE = /\blimit:?\s*(\d+),\s*requested:?\s*(\d+)/i;

/**
 * 413 satu request yang lebih besar dari seluruh batas rate akun
 * (Groq: "Limit 8000, Requested 36955"). Semua akun sibling punya batas sama,
 * rotasi/cooldown tidak membantu. Requested <= Limit adalah jendela terpakai
 * yang masih bisa dilayani akun lain — itu tetap jalur backoff biasa.
 */
export function isRequestLargerThanRateLimit(status, errorText) {
  if (Number(status) !== 413) return false;
  const match = RATE_LIMIT_OVERSHOOT_RE.exec(String(errorText ?? ""));
  return !!match && Number(match[2]) > Number(match[1]);
}

/** Kode error argumen tool malformed dari translator (lihat claudeMessage.js). */
export const MALFORMED_TOOL_CALL_ARGUMENTS_CODE = "malformed_tool_call_arguments";

export function isMalformedToolCallArgumentsError(errorText) {
  return String(errorText ?? "").includes(MALFORMED_TOOL_CALL_ARGUMENTS_CODE);
}

export function isAccountVerificationError(status, text) {
  return Number(status) === 403 && /email_verification_required|verify your email address/i.test(typeof text === "string" ? text : "");
}

// Cooldown durations (ms)
const COOLDOWN = {
  long: 2 * 60 * 1000,
  short: 5 * 1000,
};

/**
 * Unified error classification rules.
 * Checked top-to-bottom: text rules first (by order), then status rules.
 * Each rule: { text?, status?, cooldownMs?, backoff? }
 *   - text: substring match (case-insensitive) on error message
 *   - status: HTTP status code match
 *   - cooldownMs: fixed cooldown duration
 *   - backoff: true = use exponential backoff (rate limit)
 */
export const ERROR_RULES = [
  // --- Text-based rules (checked first, order = priority) ---
  { provider: "codex", text: "model is not supported when using codex with a chatgpt account", cooldownMs: MAX_RATE_LIMIT_COOLDOWN_MS },
  // NVIDIA NIM returns 400 with "degraded" when specific model cluster is unhealthy.
  // Lock only the degraded model (modelScoped: true) without locking the API key.
  { provider: "nvidia", text: "degraded", cooldownMs: 15 * 60 * 1000, modelScoped: true },
  { text: "no credentials",           cooldownMs: COOLDOWN.long },
  { text: "request not allowed",      cooldownMs: COOLDOWN.short },
  { text: "improperly formed request", cooldownMs: COOLDOWN.long },
  { text: "rate limit",               backoff: true },
  { text: "too many requests",        backoff: true },
  // Groq reports a per-minute token quota (TPM) as HTTP 413 with its own
  // `rate_limit_exceeded` code in the body (#5981). Without these rules the 413
  // fell through to the request-scoped branch: no model lock, no backoff, so the
  // fallback strategy retried the same groq member first on every new request
  // for the whole quota window. The provider's own classification is authoritative.
  { text: "rate_limit_exceeded",      backoff: true },
  { text: "tokens per minute",        backoff: true },
  { text: "requests per minute",      backoff: true },
  // Canonical Gemini/OpenAI quota wording (#5982) — "quota exceeded" never
  // matches "You exceeded your current quota", so a quota error surfacing
  // through the all-accounts-locked 503 envelope only got the generic
  // transient cooldown instead of rate-limit backoff.
  { text: "exceeded your current quota", backoff: true },
  { text: "quota exceeded",           backoff: true },
  { text: "capacity",                 backoff: true },
  { text: "overloaded",               backoff: true },

  // --- Status-based rules (fallback when text doesn't match) ---
  { status: 401, cooldownMs: COOLDOWN.long },
  { status: 402, cooldownMs: COOLDOWN.long },
  { status: 403, cooldownMs: COOLDOWN.long },
  { status: 404, cooldownMs: COOLDOWN.long },
  { status: 429, backoff: true },
];

// Backward compat: COOLDOWN_MS object (used by index.js re-export)
export const COOLDOWN_MS = {
  unauthorized: COOLDOWN.long,
  paymentRequired: COOLDOWN.long,
  notFound: COOLDOWN.long,
  transient: TRANSIENT_COOLDOWN_MS,
  requestNotAllowed: COOLDOWN.short,
};
