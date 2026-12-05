import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import {
  DIRECT_EGRESS,
  getFamilyCooldownStatus,
  isFamilyCoolingDown,
  isFamilyQuota429,
  isOpencodeFamily,
  recordFamilyRejection,
  resetFamilyCooldown,
  recordGateRejection,
  isGateCoolingDown,
  resetGateCooldown,
} from "../../open-sse/utils/opencodeGateCooldown.js";

// Cooldown IP-bucket keluarga opencode (#10920): 429 kehabisan kuota pada
// satu koneksi mendinginkan SELURUH bucket keluarga+egress (kuota free-tier
// di-bucket per egress IP), bukan cuma koneksi itu.

describe("opencode family IP-bucket cooldown (#10920)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    for (const p of ["opencode", "opencode-go", "opencode-zen"]) resetFamilyCooldown(p);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keluarga opencode dikenali, provider lain tidak", () => {
    expect(isOpencodeFamily("opencode-go")).toBe(true);
    expect(isOpencodeFamily("OPENCODE-ZEN")).toBe(true);
    expect(isOpencodeFamily("anthropic")).toBe(false);
    expect(isOpencodeFamily(null)).toBe(false);
  });

  it("record satu koneksi → seluruh bucket keluarga dingin 30 dtk", () => {
    recordFamilyRejection("opencode-go");
    expect(isFamilyCoolingDown("opencode-go")).toBe(true);
    // Bucket yang sama (sentinel direct) ikut dingin; provider keluarga lain tidak.
    expect(isFamilyCoolingDown("opencode-go", DIRECT_EGRESS)).toBe(true);
    expect(isFamilyCoolingDown("opencode-zen")).toBe(false);
    const status = getFamilyCooldownStatus("opencode-go");
    expect(status.coolingDown).toBe(true);
    expect(status.lastRejectionMsAgo).toBe(0);
  });

  it("bucket dibedakan per egress key", () => {
    recordFamilyRejection("opencode-go", "1.2.3.4");
    expect(isFamilyCoolingDown("opencode-go", "1.2.3.4")).toBe(true);
    expect(isFamilyCoolingDown("opencode-go", "5.6.7.8")).toBe(false);
    expect(isFamilyCoolingDown("opencode-go")).toBe(false);
  });

  it("cooldown kedaluwarsa setelah 30 dtk", () => {
    recordFamilyRejection("opencode-zen");
    vi.advanceTimersByTime(29_999);
    expect(isFamilyCoolingDown("opencode-zen")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isFamilyCoolingDown("opencode-zen")).toBe(false);
    expect(getFamilyCooldownStatus("opencode-zen").coolingDown).toBe(false);
  });

  it("provider di luar keluarga tidak pernah dicatat", () => {
    recordFamilyRejection("anthropic");
    expect(isFamilyCoolingDown("anthropic")).toBe(false);
    expect(getFamilyCooldownStatus("anthropic").lastRejectionMsAgo).toBe(null);
  });

  it("reset mengosongkan bucket", () => {
    recordFamilyRejection("opencode");
    resetFamilyCooldown("opencode");
    expect(isFamilyCoolingDown("opencode")).toBe(false);
  });
});

describe("isFamilyQuota429 — sinyal header kehabisan kuota", () => {
  const headers = (obj) => new Map(Object.entries(obj));

  it("429 + x-ratelimit-remaining-requests: 0 → true", () => {
    expect(isFamilyQuota429(429, headers({ "x-ratelimit-remaining-requests": "0" }))).toBe(true);
    expect(isFamilyQuota429(429, { "x-ratelimit-remaining-tokens": "0" })).toBe(true);
    // Headers object (fetch) juga didukung.
    expect(isFamilyQuota429(429, new Headers({ "x-ratelimit-remaining-requests": "0" }))).toBe(true);
  });

  it("429 biasa / status lain / header tersisa → false", () => {
    expect(isFamilyQuota429(429, headers({ "x-ratelimit-remaining-requests": "5" }))).toBe(false);
    expect(isFamilyQuota429(429, {})).toBe(false);
    expect(isFamilyQuota429(403, headers({ "x-ratelimit-remaining-requests": "0" }))).toBe(false);
    expect(isFamilyQuota429(429, null)).toBe(false);
  });
});

describe("tracker 403 per-scope tetap utuh", () => {
  it("record + expiry 30 dtk tidak berubah", () => {
    vi.useFakeTimers();
    try {
      recordGateRejection("opencode-go");
      expect(isGateCoolingDown("opencode-go")).toBe(true);
      vi.advanceTimersByTime(30_000);
      expect(isGateCoolingDown("opencode-go")).toBe(false);
    } finally {
      resetGateCooldown("opencode-go");
      vi.useRealTimers();
    }
  });
});
