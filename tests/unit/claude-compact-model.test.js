// Model compact Claude Code: preferensi per-klien lewat header ANTHROPIC_CUSTOM_HEADERS,
// dengan snapshot restore agar pengaturan lama kembali saat override dihapus.
import { describe, it, expect } from "vitest";
import {
  CLAUDE_COMPACT_HEADER,
  isValidClaudeCompactModel,
  readCompactHeaders,
  claudeCompactConfig,
} from "../../src/shared/constants/cliTools.js";

describe("isValidClaudeCompactModel", () => {
  it("accepts provider/model, combo names and [1m] marker", () => {
    expect(isValidClaudeCompactModel("cc/claude-sonnet-5")).toBe(true);
    expect(isValidClaudeCompactModel("combo-hemat")).toBe(true);
    expect(isValidClaudeCompactModel("cc/claude-sonnet-5[1m]")).toBe(true);
  });

  it("rejects empty, header-breaking and marker-only values", () => {
    expect(isValidClaudeCompactModel("")).toBe(false);
    expect(isValidClaudeCompactModel("[1m]")).toBe(false);
    expect(isValidClaudeCompactModel("a,b")).toBe(false);
    expect(isValidClaudeCompactModel("a\nb")).toBe(false);
    expect(isValidClaudeCompactModel(null)).toBe(false);
  });
});

describe("compact header roundtrip", () => {
  it("keeps other custom headers and snapshots previous preferences once", () => {
    const settings = {
      env: { ANTHROPIC_CUSTOM_HEADERS: "x-other: 1", CLAUDE_CODE_GATEWAY_HINT_HEADERS: "0" },
      precomputeCompactionEnabled: true,
    };
    const cfg = claudeCompactConfig("cc/claude-haiku-4-5", settings);
    expect(cfg.env.CLAUDE_CODE_GATEWAY_HINT_HEADERS).toBe("1");
    expect(cfg.precomputeCompactionEnabled).toBe(false);
    expect(cfg._9routerCompactRestore).toEqual({ hints: "0", precompute: true });
    expect(readCompactHeaders(cfg.env)).toEqual({
      model: "cc/claude-haiku-4-5",
      other: "x-other: 1",
    });

    // Re-applying with a different model must not overwrite the original snapshot.
    const again = claudeCompactConfig("combo-hemat", { ...settings, ...cfg, env: cfg.env });
    expect(again._9routerCompactRestore).toEqual({ hints: "0", precompute: true });
    expect(readCompactHeaders(again.env).model).toBe("combo-hemat");
    expect(again.env.ANTHROPIC_CUSTOM_HEADERS).toContain(`${CLAUDE_COMPACT_HEADER}: combo-hemat`);
  });

  it("reads no model from missing or unrelated headers", () => {
    expect(readCompactHeaders(undefined)).toEqual({ model: "", other: "" });
    expect(readCompactHeaders({ ANTHROPIC_CUSTOM_HEADERS: "x-other: 1" })).toEqual({
      model: "",
      other: "x-other: 1",
    });
  });
});
