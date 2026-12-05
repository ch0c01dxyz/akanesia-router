/**
 * Aturan error per-provider yang dideklarasi operator via settings
 * (`settings.providerErrorRules`, #11104 referensi OmniRoute).
 *
 * Operator bisa menambah override scope/cooldown/reason untuk satu provider
 * tanpa patch katalog — dikonsultasi SEBELUM aturan bawaan ERROR_RULES di
 * checkFallbackError dan sebelum aturan generik di classifyQuotaError.
 *
 * Bentuk settings: { [providerId]: [{ status, match, scope, reason?, cooldownMs? }] }
 *   - status: kode HTTP yang cocok (wajib angka).
 *   - match: SUBSTRING case-insensitive dari teks error — BUKAN RegExp,
 *     supaya pola operator tidak bisa memicu ReDoS di hot path klasifikasi.
 *   - scope: "model" | "provider" | "connection" — "model" mengunci model
 *     itu saja (modelLock_<model>), "connection"/"provider" mengunci
 *     seluruh akun (modelLock___all). Lokal: "provider" == "connection"
 *     (satu koneksi = satu akun upstream).
 *   - reason: default "quota_exhausted".
 *   - cooldownMs: opsional; bila tidak ada, dipakai cooldown hasil
 *     evaluasi normal.
 *   - Total dibatasi 50 aturan (sanitasi di normalize...; aturan selebihnya
 *     dibuang) agar hot path tetap aman.
 *
 * Modul ini pure: tanpa I/O, tanpa baca settings sendiri — pemanggil
 * mengoper nilai settings yang sudah dibaca (pola providerRetryDelaySeconds).
 */

// Alasan yang dikenal checkFallbackError/classifyQuotaError. Alasan di luar
// daftar ini ditolak saat sanitasi (fail-closed ke aturan bawaan).
export const OPERATOR_ERROR_REASONS = ["quota_exhausted", "rate_limit_exceeded", "auth_error", "model_capacity"];

export const OPERATOR_ERROR_SCOPES = ["model", "provider", "connection"];

export const MAX_OPERATOR_PROVIDER_ERROR_RULES = 50;

function isValidRule(rule) {
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return false;
  if (!Number.isFinite(Number(rule.status))) return false;
  if (typeof rule.match !== "string" || rule.match.trim() === "") return false;
  if (!OPERATOR_ERROR_SCOPES.includes(rule.scope)) return false;
  if (rule.reason !== undefined && !OPERATOR_ERROR_REASONS.includes(rule.reason)) return false;
  if (
    rule.cooldownMs !== undefined &&
    (!Number.isFinite(Number(rule.cooldownMs)) || Number(rule.cooldownMs) <= 0)
  ) {
    return false;
  }
  return true;
}

/**
 * Sanitasi nilai mentah settings.providerErrorRules → bentuk kanonis
 * { [providerLower]: [{ status, match, scope, reason, cooldownMs? }] }.
 * Entri malformed dibuang (bukan dilempar) — settings ditulis operator dan
 * dibaca di hot path error, jadi input buruk tidak boleh merusak request.
 * Total aturan di-cap 50 (first-wins).
 */
export function normalizeOperatorProviderErrorRules(rules) {
  const out = {};
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) return out;
  let total = 0;
  for (const [provider, list] of Object.entries(rules)) {
    if (total >= MAX_OPERATOR_PROVIDER_ERROR_RULES) break;
    if (typeof provider !== "string" || !Array.isArray(list)) continue;
    const key = provider.toLowerCase();
    const kept = [];
    for (const rule of list) {
      if (total >= MAX_OPERATOR_PROVIDER_ERROR_RULES) break;
      if (!isValidRule(rule)) continue;
      kept.push({
        status: Number(rule.status),
        match: rule.match.trim(),
        scope: rule.scope,
        reason: rule.reason || "quota_exhausted",
        ...(rule.cooldownMs !== undefined ? { cooldownMs: Number(rule.cooldownMs) } : {}),
      });
      total += 1;
    }
    if (kept.length > 0) out[key] = (out[key] || []).concat(kept);
  }
  return out;
}

/**
 * Aturan operator pertama yang cocok (status + substring case-insensitive)
 * untuk provider ini, atau null. `operatorRules` boleh mentah (disanitasi
 * di sini) atau hasil normalizeOperatorProviderErrorRules.
 */
export function matchOperatorProviderErrorRule(provider, status, errorText, operatorRules) {
  if (!provider || !operatorRules || typeof operatorRules !== "object") return null;
  const clean = normalizeOperatorProviderErrorRules(operatorRules);
  const list = clean[String(provider).toLowerCase()];
  if (!list?.length) return null;
  const statusCode = Number(status);
  const lowerText = String(errorText ?? "").toLowerCase();
  for (const rule of list) {
    if (rule.status === statusCode && lowerText.includes(rule.match.toLowerCase())) {
      return { reason: rule.reason, scope: rule.scope, cooldownMs: rule.cooldownMs };
    }
  }
  return null;
}

/** True bila operator mendeklarasi minimal satu aturan untuk provider ini. */
export function hasOperatorRuleForProvider(provider, operatorRules) {
  if (!provider || !operatorRules || typeof operatorRules !== "object") return false;
  const clean = normalizeOperatorProviderErrorRules(operatorRules);
  const list = clean[String(provider).toLowerCase()];
  return Array.isArray(list) && list.length > 0;
}
