/**
 * Anthropic mem-parse body Claude dengan serde_json. JSON.stringify menulis
 * lone UTF-16 surrogate sebagai `\ud800`, dan serde_json menolak escape itu
 * sebagai 400 "unexpected end of hex escape" — turn berhenti. Pasangan
 * surrogate (emoji) sah dan dipertahankan; yang yatim diganti U+FFFD.
 */

const HAS_SURROGATE = /[\uD800-\uDFFF]/;

function repairString(value) {
  if (!HAS_SURROGATE.test(value)) return value;
  return value.toWellFormed();
}

function isPlainObject(value) {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function walk(value, seen) {
  if (Array.isArray(value)) {
    if (seen.has(value)) return;
    seen.add(value);
    for (let index = 0; index < value.length; index += 1) {
      const item = value[index];
      if (typeof item === "string") {
        const repaired = repairString(item);
        if (repaired !== item) value[index] = repaired;
      } else {
        walk(item, seen);
      }
    }
    return;
  }

  if (value === null || typeof value !== "object") return;
  if (!isPlainObject(value) || seen.has(value)) return;
  seen.add(value);

  for (const key of Object.keys(value)) {
    const item = value[key];
    if (typeof item === "string") {
      const repaired = repairString(item);
      if (repaired !== item) value[key] = repaired;
    } else {
      walk(item, seen);
    }
  }
}

/** Ganti lone surrogate di nilai string (in-place). Key/Buffer/instance kelas utuh. */
export function repairUnpairedSurrogates(value) {
  walk(value, new WeakSet());
  return value;
}
