export default {
  id: "anthropic",
  priority: 30,
  alias: "anthropic",
  display: {
    name: "Anthropic",
    icon: "smart_toy",
    color: "#D97757",
    textIcon: "AN",
    website: "https://console.anthropic.com",
    notice: {
      apiKeyUrl: "https://console.anthropic.com/settings/keys",
    },
  },
  category: "apikey",
  transport: {
    baseUrl: "https://api.anthropic.com/v1/messages",
    format: "claude",
    headers: {
      "anthropic-version": "2023-06-01",
      "Anthropic-Beta": "claude-code-20250219,interleaved-thinking-2025-05-14",
    },
  },
  models: [
    { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4" },
    { id: "claude-opus-4-20250514", name: "Claude Opus 4" },
    { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet" },
    { id: "claude-fable-5-1", name: "Claude Fable 5.1" },
    { id: "claude-fable-5", name: "Claude Fable 5" },
    { id: "claude-opus-5", name: "Claude Opus 5" },
    // ID strip resmi API Claude (OmniRoute 6f2ba41086); ID bertitik lama
    // tetap ter-resolve via fallback findModel. Opus/Sonnet 4.5 retired
    // (API 404) — dibuang.
    { id: "claude-opus-4-8", name: "Claude Opus 4.8", contextLength: 1000000, maxOutputTokens: 128000, supportsVision: true },
    { id: "claude-opus-4-7", name: "Claude Opus 4.7", contextLength: 1000000, maxOutputTokens: 128000, supportsVision: true },
    { id: "claude-opus-4-6", name: "Claude Opus 4.6", contextLength: 1000000, maxOutputTokens: 128000, supportsVision: true },
    { id: "claude-sonnet-5", name: "Claude Sonnet 5" },
    { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", contextLength: 1000000, maxOutputTokens: 128000, supportsVision: true },
    { id: "claude-haiku-4-5-20251001", name: "Claude Haiku 4.5", supportsVision: true },

    { id: "claude-fable-5-2", name: "Claude Fable 5.2", contextLength: 1000000, unsupportedParams: ["temperature", "top_p", "top_k"] },
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", contextLength: 1000000, unsupportedParams: ["temperature", "top_p", "top_k"] },
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", contextLength: 1000000, unsupportedParams: ["temperature", "top_p", "top_k"] },
    { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", contextLength: 1000000, unsupportedParams: ["temperature", "top_p", "top_k"] },
  ],
  serviceKinds: ["llm","imageToText"],
};
