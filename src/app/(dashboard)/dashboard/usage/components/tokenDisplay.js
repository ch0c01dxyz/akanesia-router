// Compact token counts for usage chart axes (issue #5670): K/M/B/T units with
// 999.95+ boundary promotion (999,950,000 -> 1.0B) so labels never clip the YAxis.
const COMPACT_TOKEN_UNITS = [
  { value: 1e12, suffix: "T" },
  { value: 1e9, suffix: "B" },
  { value: 1e6, suffix: "M" },
  { value: 1e3, suffix: "K" },
];

export function fmtCompactTokens(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num === 0) return "0";
  const abs = Math.abs(num);
  const sign = num < 0 ? "-" : "";

  for (let i = 0; i < COMPACT_TOKEN_UNITS.length; i++) {
    const { value, suffix } = COMPACT_TOKEN_UNITS[i];
    if (abs >= value) {
      const scaled = abs / value;
      if (Number(scaled.toFixed(1)) >= 1000 && i > 0) {
        const upper = COMPACT_TOKEN_UNITS[i - 1];
        return `${sign}${(abs / upper.value).toFixed(1)}${upper.suffix}`;
      }
      return `${sign}${scaled.toFixed(1)}${suffix}`;
    }
  }

  if (Math.round(abs) >= 1000) {
    return `${sign}1.0K`;
  }
  return String(num);
}

// Token-count helpers shared by the request-details table and drawer (#3890).
// Translators store usage in either OpenAI field names (completion_tokens) or
// Claude field names (output_tokens); the table must read both.
export function getCachedTokens(tokens) {
  return tokens?.cached_tokens || tokens?.cache_read_input_tokens || 0;
}

export function getCacheCreationTokens(tokens) {
  return tokens?.cache_creation_input_tokens || 0;
}

export function getInputTokens(tokens) {
  const prompt = tokens?.prompt_tokens || tokens?.input_tokens || 0;
  // Canonical storage keeps prompt cache-inclusive. Legacy Claude rows may have
  // stored prompt cache-exclusive; fall back to cache when it's larger so old
  // rows don't under-report input.
  const cache = getCachedTokens(tokens);
  return prompt < cache ? cache : prompt;
}

// Cache hit rate (%) for one request: cache-read tokens over prompt tokens.
// Prompt storage is cache-inclusive, so the ratio is meaningful; clamp at
// 100 for legacy rows where cache can exceed the recorded prompt. Returns
// null when there is nothing to divide by (caller renders "—").
export function cacheHitRate(promptTokens, cachedTokens) {
  const prompt = Number(promptTokens) || 0;
  const cached = Number(cachedTokens) || 0;
  if (prompt <= 0 || cached <= 0) return null;
  return Math.min(100, Math.round((cached / prompt) * 100));
}

// The live usage stream's recentRequests omits cachedTokens (only the period
// stats payload carries it), so fill it in from the period payload for the
// same request instead of showing a blank cache column after the first SSE
// message. Requests newer than the period fetch simply keep no cache data.
export function mergeRecentCacheTokens(recent, fallback) {
  if (!Array.isArray(recent) || !Array.isArray(fallback) || fallback.length === 0) {
    return recent || [];
  }
  const keyOf = (r) => `${r.timestamp}|${r.model}|${r.promptTokens || 0}|${r.completionTokens || 0}`;
  const cachedByKey = new Map();
  for (const r of fallback) {
    if (r.cachedTokens) cachedByKey.set(keyOf(r), r.cachedTokens);
  }
  if (cachedByKey.size === 0) return recent;
  return recent.map((r) =>
    r.cachedTokens ? r : { ...r, cachedTokens: cachedByKey.get(keyOf(r)) || 0 }
  );
}

export function getOutputTokens(tokens) {
  // Translators store usage in either OpenAI field names
  // (completion_tokens) or Claude field names (output_tokens) — issue #3890.
  return tokens?.completion_tokens || tokens?.output_tokens || 0;
}
