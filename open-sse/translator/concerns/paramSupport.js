import { getCapabilitiesForModel } from "../../providers/capabilities.js";

// Strip request params a given provider/model rejects upstream (e.g. HTTP 400).
// Config-driven: add a rule instead of scattering `delete body.x` across executors.

// Each rule: optional provider, regex match on model, list of params to drop.
// A param is removed only when it is present (!== undefined).
// Adaptive-only Claude (Opus 4.7+, Sonnet 5+, Fable 5+, Haiku 5.5) answer
// 400 to temperature/top_p/top_k on every host (OmniRoute 399d9283bc).
// Dotted and dashed spellings, vendor-prefixed ids included.
export function isAdaptiveOnlyClaude(model) {
  const m = String(model || "").toLowerCase()
    .match(/claude-(opus|sonnet|fable|haiku)-(\d+)(?:[.-](\d+))?/);
  if (!m) return false;
  const major = Number(m[2]);
  const minor = Number(m[3] || 0);
  if (m[1] === "opus") return major > 4 || (major === 4 && minor >= 7);
  if (m[1] === "haiku") return major > 5 || (major === 5 && minor >= 5);
  return major >= 5;
}

const STRIP_RULES = [
  // All Claude models: temperature deprecated/rejected upstream (Anthropic 400). #1748
  { match: /claude/i, drop: ["temperature"] },
  { match: isAdaptiveOnlyClaude, drop: ["top_p", "top_k"] },
  // GitHub Copilot gpt-5.4: temperature unsupported.
  { provider: "github", match: /gpt-5\.4/i, drop: ["temperature"] },
  // GitHub Copilot Claude (except opus/sonnet 4.6): thinking + reasoning_effort rejected. #713
  { provider: "github", match: (m) => /claude/i.test(m) && !/claude.*(opus|sonnet).*4\.6/i.test(m), drop: ["thinking", "reasoning_effort"] },
  // Cloudflare Workers AI: content must be plain string, rejects OpenAI content-part array (#1926)
  { provider: "cloudflare-ai", flattenContent: true },
  { provider: "volcengine-ark", match: /glm-5/i, clampToModelMaxOutput: true },
  // VolcEngine Ark caps the Kimi family at max_tokens <= 32768, but the model's
  // advertised ceiling is far higher (Kimi-K2.7-Code resolves to maxOutput 262144),
  // so clampToModelMaxOutput alone leaves it uncapped and the request 400s with
  // "integer above maximum value, expected <= 32768". Pin an explicit endpoint cap;
  // min() with the model ceiling still applies if a variant's own limit is lower.
  { provider: "volcengine-ark", match: /kimi/i, maxOutputCap: 32768, clampToModelMaxOutput: true },
  // Strict OpenAI-compatible validators reject unknown assistant-message fields.
  // Clients that talk to reasoning models (e.g. Hermes) echo the prior turn's
  // reasoning back on every assistant message; Groq answers 400 and Mistral 422
  // ("extra_forbidden") on it, which knocks these providers out of every
  // multi-turn combo. Providers that *require* the field (DeepSeek, Kimi) are
  // handled by reasoningContentInjector and are not listed here.
  { provider: "groq", dropMessageFields: ["reasoning_content", "reasoning", "reasoning_details"] },
  { provider: "mistral", dropMessageFields: ["reasoning_content", "reasoning", "reasoning_details"] },
  { provider: "cerebras", dropMessageFields: ["reasoning_content", "reasoning", "reasoning_details"] },
  // NVIDIA NIM treats `reasoning` and `reasoning_content` as aliases for one
  // field; sending both makes its deserializer report a duplicate field. Keep
  // the OpenAI canonical spelling on assistant history.
  // Also strip unsupported client metadata, Anthropic beta, thinking budget, and OpenAI extra params.
  {
    provider: "nvidia",
    drop: [
      "client_metadata",
      "prompt_cache_key",
      "service_tier",
      "anthropic_beta",
      "thinking_budget",
      "user_id",
      "custom_field",
    ],
    renameMessageFields: { reasoning: "reasoning_content" },
  },
  // OpenCode Go's relay rejects `response_format` for its deepseek family with HTTP
  // 400 — both json_schema and json_object — while glm / kimi / mimo / minimax /
  // qwen / grok / gpt on the same relay accept it. Measured 2026-10-13.
  { provider: "opencode-go", match: /^deepseek/i, drop: ["response_format"] },
  // The OpenCode Go upstream rejects stop sequences for Muse Ember 1.1 Free.
  { provider: "opencode-go", match: /^muse-ember-1\.1-free(?:\([^()]+\))?$/i, drop: ["stop"] },
];

// Test a rule's match (regex or predicate) against the model id.
function matches(rule, model) {
  if (!rule.match) return true;
  return typeof rule.match === "function" ? rule.match(model) : rule.match.test(model);
}

function clampNumber(body, key, ceiling) {
  if (typeof body[key] === "number" && Number.isFinite(body[key]) && body[key] > ceiling) {
    body[key] = ceiling;
  }
}

// Remove unsupported params from body in place; returns body.
export function stripUnsupportedParams(provider, model, body) {
  if (!model || !body || typeof body !== "object") return body;
  for (const rule of STRIP_RULES) {
    if (rule.provider && rule.provider !== provider) continue;
    if (!matches(rule, model)) continue;
    for (const key of rule.drop || []) {
      if (body[key] !== undefined) delete body[key];
    }
    // Per-message field drop (assistant turns only — that is where clients replay reasoning).
    // Rename first (keeps an explicit target value if the client already sent one).
    if ((rule.renameMessageFields || rule.dropMessageFields) && Array.isArray(body.messages)) {
      for (const msg of body.messages) {
        if (!msg || msg.role !== "assistant") continue;
        for (const [from, to] of Object.entries(rule.renameMessageFields || {})) {
          if (msg[from] === undefined) continue;
          const existing = msg[to];
          if (existing === undefined || existing === null || (typeof existing === "string" && !existing.trim())) {
            msg[to] = msg[from];
          }
          delete msg[from];
        }
        for (const key of rule.dropMessageFields || []) {
          if (msg[key] !== undefined) delete msg[key];
        }
      }
    }
    // CF Workers AI oneOf root schema only accepts content as plain string (#1926)
    if (rule.flattenContent && Array.isArray(body.messages)) {
      for (const msg of body.messages) {
        if (msg && Array.isArray(msg.content)) {
          msg.content = msg.content
            .map(b => (b?.type === "text" && typeof b.text === "string") ? b.text : "")
            .join("");
        }
      }
    }
    if (rule.clampToModelMaxOutput || Number.isFinite(rule.maxOutputCap)) {
      const modelCeiling = getCapabilitiesForModel(provider, model).maxOutput;
      const candidates = [];
      if (rule.clampToModelMaxOutput && Number.isFinite(modelCeiling) && modelCeiling > 0) {
        candidates.push(modelCeiling);
      }
      if (Number.isFinite(rule.maxOutputCap) && rule.maxOutputCap > 0) {
        candidates.push(rule.maxOutputCap);
      }
      if (candidates.length > 0) {
        const ceiling = Math.min(...candidates);
        clampNumber(body, "max_tokens", ceiling);
        clampNumber(body, "max_completion_tokens", ceiling);
        clampNumber(body, "max_output_tokens", ceiling);
      }
    }
  }
  return body;
}
