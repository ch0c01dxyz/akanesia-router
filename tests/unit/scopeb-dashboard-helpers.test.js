import { describe, expect, it } from "vitest";
import {
  cacheHitRate,
  mergeRecentCacheTokens,
} from "@/app/(dashboard)/dashboard/usage/components/tokenDisplay.js";
import {
  buildImportCandidates,
  comboNamesForModel,
} from "@/app/(dashboard)/dashboard/providers/utils.js";
import {
  formatDisplayDateTime,
  isValidTimeZone,
} from "@/shared/components/displayTime.js";

describe("cacheHitRate", () => {
  it("computes cache-read share of prompt tokens", () => {
    expect(cacheHitRate(1000, 250)).toBe(25);
    expect(cacheHitRate(3, 1)).toBe(33);
  });

  it("clamps legacy rows where cache exceeds prompt", () => {
    expect(cacheHitRate(100, 400)).toBe(100);
  });

  it("returns null when there is no cache or no prompt", () => {
    expect(cacheHitRate(1000, 0)).toBeNull();
    expect(cacheHitRate(0, 10)).toBeNull();
    expect(cacheHitRate(undefined, undefined)).toBeNull();
  });
});

describe("mergeRecentCacheTokens", () => {
  const live = [
    { timestamp: "2026-12-17T10:00:00Z", model: "a/m", promptTokens: 100, completionTokens: 5 },
    { timestamp: "2026-12-17T10:01:00Z", model: "a/m", promptTokens: 50, completionTokens: 5 },
  ];
  const period = [
    { timestamp: "2026-12-17T10:00:00Z", model: "a/m", promptTokens: 100, completionTokens: 5, cachedTokens: 80 },
  ];

  it("fills cachedTokens from the period payload for the same request", () => {
    const merged = mergeRecentCacheTokens(live, period);
    expect(merged[0].cachedTokens).toBe(80);
    expect(merged[1].cachedTokens).toBe(0);
  });

  it("keeps live data untouched without a fallback", () => {
    expect(mergeRecentCacheTokens(live, [])).toBe(live);
    expect(mergeRecentCacheTokens([], period)).toEqual([]);
  });
});

describe("buildImportCandidates", () => {
  it("normalizes ids, dedupes, drops blanks, marks existing", () => {
    const candidates = buildImportCandidates(
      [{ id: "gpt-4o" }, { name: "gpt-4o" }, { model: "o3" }, { id: "" }, null, "mini"],
      ["o3"]
    );
    expect(candidates).toEqual([
      { id: "gpt-4o", exists: false },
      { id: "o3", exists: true },
      { id: "mini", exists: false },
    ]);
  });

  it("handles empty payloads", () => {
    expect(buildImportCandidates(undefined, undefined)).toEqual([]);
    expect(buildImportCandidates([], ["x"])).toEqual([]);
  });
});

describe("comboNamesForModel", () => {
  const combos = [
    { name: "utama", models: ["cc/claude-sonnet-4-5", "cx/gpt-5"] },
    { name: "hemat", models: ["cc/claude-sonnet-4-5(high)"] },
    { name: "lain", models: ["zz/model"] },
    { name: "kosong", models: [] },
  ];

  it("matches alias spellings and thinking suffixes", () => {
    expect(comboNamesForModel(combos, ["cc/claude-sonnet-4-5"])).toEqual(["utama", "hemat"]);
    expect(comboNamesForModel(combos, ["claude/claude-sonnet-4-5", "cc/claude-sonnet-4-5"]))
      .toEqual(["utama", "hemat"]);
  });

  it("returns empty when the model is in no combo", () => {
    expect(comboNamesForModel(combos, ["cc/opus"])).toEqual([]);
    expect(comboNamesForModel(combos, [])).toEqual([]);
    expect(comboNamesForModel(undefined, ["cc/opus"])).toEqual([]);
  });
});

describe("display time zone", () => {
  it("validates IANA names", () => {
    expect(isValidTimeZone("Asia/Jakarta")).toBe(true);
    expect(isValidTimeZone("Bukan/Zona")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });

  it("formats in the chosen zone and falls back on invalid zone", () => {
    const iso = "2026-12-17T00:00:00Z";
    const jakarta = formatDisplayDateTime(iso, "Asia/Jakarta", { hour: "2-digit", hour12: false });
    const utc = formatDisplayDateTime(iso, "UTC", { hour: "2-digit", hour12: false });
    expect(jakarta).toContain("07");
    expect(utc).toContain("00");
    expect(formatDisplayDateTime(iso, "Bukan/Zona")).toBe(formatDisplayDateTime(iso, ""));
    expect(formatDisplayDateTime("", "Asia/Jakarta")).toBe("");
    expect(formatDisplayDateTime("bukan-tanggal", "Asia/Jakarta")).toBe("bukan-tanggal");
  });
});
