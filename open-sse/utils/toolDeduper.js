/**
 * Normalisasi tool sebelum dispatch:
 * - Dedup built-in tool ekuivalen MCP (khusus klien Claude, mengurangi token bloat).
 * - Dedup tool bernama persis sama untuk model DeepSeek — upstream DeepSeek menolak
 *   nama tool duplikat dengan 400 "Tool names must be unique" di semua endpoint
 *   (api.deepseek.com, opencode.go, LiteLLM). Definisi pertama menang; tool_choice
 *   dan referensi riwayat pesan memakai nama/id sehingga tidak ada yang rusak.
 * - tool_reference cleanup: referensi riwayat yang menyebut tool yang di-strip diganti,
 *   agar upstream Claude-compatible yang ketat tidak menolak request.
 */
import { CLAUDE_BLOCK } from "../translator/schema/blocks.js";
import { isDeepSeekModel } from "../providers/models/helpers.js";

const DEDUP_RULES = [
  {
    // Exa MCP present → drop built-in web tools (Exa is preferred).
    triggers: ["mcp__exa__web_search_exa", "mcp__exa__web_fetch_exa"],
    strip: ["WebSearch", "WebFetch", "mcp__workspace__web_fetch"],
  },
  {
    // Tavily MCP present → drop built-in web tools.
    triggers: ["mcp__tavily__tavily_search", "mcp__tavily__tavily_extract"],
    strip: ["WebSearch", "WebFetch", "mcp__workspace__web_fetch"],
  },
  {
    // Browser MCP present → drop Cowork's duplicate Claude_in_Chrome connector.
    triggers: [/^mcp__browsermcp__/],
    strip: [/^mcp__Claude_in_Chrome__/],
  },
];

function getToolName(t) {
  return t?.name || t?.function?.name || "";
}

function matches(name, pattern) {
  if (typeof pattern === "string") return name === pattern;
  return pattern instanceof RegExp ? pattern.test(name) : false;
}

// Claude Code's deferred tool loading returns `tool_reference` blocks inside a
// tool_result. When dedup strips a tool the model already loaded (e.g. WebSearch
// dropped because the Exa MCP is present), a surviving reference names a tool no
// longer in the request — strict Claude-compatible upstreams reject the whole
// request over it (z.ai 400 code 1210, verified live 2026-11-08). Remove such
// references; if nothing remains, leave a text note — an empty content array is
// itself invalid — so the model knows the tool is gone and falls back to the
// MCP equivalent that replaced it.
function cleanStrippedToolReferences(messages, strippedNames) {
  if (!Array.isArray(messages) || strippedNames.size === 0) return 0;
  let cleaned = 0;
  for (const msg of messages) {
    const content = msg?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== CLAUDE_BLOCK.TOOL_RESULT || !Array.isArray(block.content)) continue;
      const removed = block.content.filter(
        (p) => p?.type === CLAUDE_BLOCK.TOOL_REFERENCE && strippedNames.has(p.tool_name)
      );
      if (removed.length === 0) continue;
      cleaned += removed.length;
      const kept = block.content.filter((p) => !removed.includes(p));
      block.content = kept.length
        ? kept
        : [{ type: CLAUDE_BLOCK.TEXT, text: removed.map((p) => `[Tool ${p.tool_name} is unavailable]`).join("\n") }];
    }
  }
  return cleaned;
}

/**
 * @param {Array} tools - array tools yang sudah ditranslasi
 * @param {Object} [opts]
 * @param {string|null} [opts.clientTool] - klien terdeteksi ("claude" | "codex" | ...)
 * @param {string|null} [opts.model] - id model, bisa membawa suffix thinking (level)
 * @param {Array|null} [opts.messages] - translated messages; tool_reference blocks naming a stripped tool are replaced
 * @returns {{ tools: Array, stripped: Array<string> }}
 */
function dedupeTools(tools, opts = {}) {
  if (!Array.isArray(tools) || tools.length === 0) return { tools, stripped: [] };
  const names = tools.map(getToolName);
  const toStrip = new Set();
  const toDrop = new Set(); // indeks tool duplikat bernama sama

  // Dedup built-in berbasis MCP: khusus klien Claude (upstream 7f5bd155 —
  // dulu unconditional untuk semua klien, kini di-gate agar tidak menghapus
  // tool sah di klien non-Claude).
  if (opts.clientTool === "claude") {
    for (const rule of DEDUP_RULES) {
      const hasTrigger = names.some((n) => rule.triggers.some((p) => matches(n, p)));
      if (!hasTrigger) continue;
      for (const n of names) {
        if (rule.strip.some((p) => matches(n, p))) toStrip.add(n);
      }
    }
  }

  // Dedup nama persis: upstream DeepSeek menolak nama tool duplikat. Berlaku untuk
  // setiap klien × provider yang menyajikan model deepseek-* (official API, Console
  // Go, gateway LiteLLM); model non-DeepSeek tidak disentuh.
  if (isDeepSeekModel(opts.model)) {
    const seen = new Set();
    for (let i = 0; i < tools.length; i++) {
      const n = getToolName(tools[i]);
      if (!n) continue;
      if (seen.has(n)) toDrop.add(i);
      else seen.add(n);
    }
  }

  if (toStrip.size === 0 && toDrop.size === 0) return { tools, stripped: [] };
  cleanStrippedToolReferences(opts.messages, toStrip);
  const out = tools.filter((t, i) => !toDrop.has(i) && !toStrip.has(getToolName(t)));
  const stripped = Array.from(toDrop).map((i) => getToolName(tools[i])).concat(Array.from(toStrip));
  return { tools: out, stripped };
}

export { dedupeTools };
