import { describe, expect, it } from "vitest";

import {
  hasOperatorRuleForProvider,
  matchOperatorProviderErrorRule,
  normalizeOperatorProviderErrorRules,
  MAX_OPERATOR_PROVIDER_ERROR_RULES,
} from "../../open-sse/config/providerErrorRules.js";
import { checkFallbackError } from "../../open-sse/services/accountFallback.js";
import { classifyQuotaError, ERROR_CLASSES } from "../../open-sse/config/quotaErrorClasses.js";

// Aturan error per-provider via settings (#11104 referensi): operator
// deklarasi { status, match, scope, reason?, cooldownMs? } — substring
// case-insensitive (bukan RegExp), dikonsultasi sebelum aturan bawaan.

const RULES = {
  opencode: [
    { status: 429, match: "monthly usage limit reached", scope: "connection", reason: "quota_exhausted", cooldownMs: 3_600_000 },
  ],
  minimax: [
    { status: 429, match: "per-model quota", scope: "model", reason: "quota_exhausted" },
  ],
};

describe("normalizeOperatorProviderErrorRules", () => {
  it("bentuk kanonis: provider lower-case, reason default quota_exhausted", () => {
    const out = normalizeOperatorProviderErrorRules({
      OpenCode: [{ status: "429", match: "  Quota hit ", scope: "connection" }],
    });
    expect(out).toEqual({
      opencode: [{ status: 429, match: "Quota hit", scope: "connection", reason: "quota_exhausted" }],
    });
  });

  it("entri malformed dibuang, bukan dilempar", () => {
    const out = normalizeOperatorProviderErrorRules({
      x: [
        { status: 429, match: "", scope: "model" },
        { status: "bukan-angka", match: "a", scope: "model" },
        { status: 429, match: "a", scope: "salah" },
        { status: 429, match: "a", scope: "model", reason: "alasan-aneh" },
        { status: 429, match: "a", scope: "model", cooldownMs: -5 },
        { status: 429, match: "ok", scope: "model" },
      ],
      y: "bukan-array",
    });
    expect(out).toEqual({ x: [{ status: 429, match: "ok", scope: "model", reason: "quota_exhausted" }] });
  });

  it("total di-cap 50 aturan (first-wins)", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ status: 429, match: `m${i}`, scope: "model" }));
    const out = normalizeOperatorProviderErrorRules({ a: many });
    expect(out.a).toHaveLength(MAX_OPERATOR_PROVIDER_ERROR_RULES);
    expect(out.a[0].match).toBe("m0");
    expect(out.a[49].match).toBe("m49");
  });

  it("input non-objek → {}", () => {
    expect(normalizeOperatorProviderErrorRules(null)).toEqual({});
    expect(normalizeOperatorProviderErrorRules("x")).toEqual({});
    expect(normalizeOperatorProviderErrorRules([])).toEqual({});
  });
});

describe("matchOperatorProviderErrorRule", () => {
  it("cocok status + substring case-insensitive", () => {
    expect(matchOperatorProviderErrorRule("OPENCODE", 429, "Monthly Usage Limit Reached. Resets in 13 days.", RULES))
      .toEqual({ reason: "quota_exhausted", scope: "connection", cooldownMs: 3_600_000 });
  });

  it("status beda / substring tidak ada → null", () => {
    expect(matchOperatorProviderErrorRule("opencode", 400, "monthly usage limit reached", RULES)).toBe(null);
    expect(matchOperatorProviderErrorRule("opencode", 429, "rate limit biasa", RULES)).toBe(null);
    expect(matchOperatorProviderErrorRule("anthropic", 429, "monthly usage limit reached", RULES)).toBe(null);
  });

  it("first match wins dalam satu provider", () => {
    const rules = { p: [
      { status: 429, match: "quota", scope: "model" },
      { status: 429, match: "quota exceeded", scope: "connection" },
    ] };
    expect(matchOperatorProviderErrorRule("p", 429, "quota exceeded", rules).scope).toBe("model");
  });

  it("hasOperatorRuleForProvider", () => {
    expect(hasOperatorRuleForProvider("opencode", RULES)).toBe(true);
    expect(hasOperatorRuleForProvider("Opencode", RULES)).toBe(true);
    expect(hasOperatorRuleForProvider("anthropic", RULES)).toBe(false);
    expect(hasOperatorRuleForProvider("opencode", null)).toBe(false);
  });
});

describe("checkFallbackError + aturan operator", () => {
  it("cooldown + scope yang dideklarasi menang atas aturan bawaan", () => {
    const r = checkFallbackError(429, "monthly usage limit reached", 0, "opencode", RULES);
    expect(r.shouldFallback).toBe(true);
    expect(r.cooldownMs).toBe(3_600_000);
    expect(r.ruleScope).toBe("connection");
    expect(r.ruleReason).toBe("quota_exhausted");
  });

  it("tanpa cooldown dideklarasi → cooldown evaluasi normal dipakai", () => {
    const r = checkFallbackError(429, "per-model quota exhausted", 0, "minimax", RULES);
    expect(r.shouldFallback).toBe(true);
    expect(r.cooldownMs).toBeGreaterThan(0);
    expect(r.ruleScope).toBe("model");
  });

  it("aturan operator pada 400 request-scoped → tetap fallback (operator opt-in)", () => {
    const rules = { p: [{ status: 400, match: "model is unavailable", scope: "model", reason: "model_capacity", cooldownMs: 60_000 }] };
    // Tanpa aturan: 400 ini request-scoped (no fallback).
    expect(checkFallbackError(400, "model is unavailable").shouldFallback).toBe(false);
    const r = checkFallbackError(400, "model is unavailable", 0, "p", rules);
    expect(r.shouldFallback).toBe(true);
    expect(r.cooldownMs).toBe(60_000);
    expect(r.ruleScope).toBe("model");
  });

  it("tanpa aturan operator → perilaku lama tidak berubah", () => {
    expect(checkFallbackError(429, "rate limit").shouldFallback).toBe(true);
    expect(checkFallbackError(400, "nope").shouldFallback).toBe(false);
  });
});

describe("classifyQuotaError + aturan operator", () => {
  it("reason operator memetakan ke kelas dashboard", () => {
    const opts = { provider: "opencode", operatorRules: RULES };
    expect(classifyQuotaError(429, "monthly usage limit reached", opts)).toBe(ERROR_CLASSES.QUOTA_EXHAUSTED);
    expect(classifyQuotaError(429, "per-model quota", { provider: "minimax", operatorRules: RULES }))
      .toBe(ERROR_CLASSES.QUOTA_EXHAUSTED);
    const auth = { provider: "p", operatorRules: { p: [{ status: 403, match: "bad key", scope: "model", reason: "auth_error" }] } };
    expect(classifyQuotaError(403, "bad key", auth)).toBe(ERROR_CLASSES.AUTH_ERROR);
  });

  it("499 tetap ignored walau ada aturan operator yang cocok", () => {
    const opts = { provider: "p", operatorRules: { p: [{ status: 499, match: "x", scope: "model" }] } };
    expect(classifyQuotaError(499, "x", opts)).toBe(ERROR_CLASSES.IGNORED);
  });

  it("tanpa opts → perilaku lama", () => {
    expect(classifyQuotaError(429, "Too Many Requests")).toBe(ERROR_CLASSES.RATE_LIMITED);
  });
});
