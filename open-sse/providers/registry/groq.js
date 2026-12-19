export default {
  id: "groq",
  priority: 60,
  hasFree: true,
  alias: "groq",
  display: {
    name: "Groq",
    icon: "speed",
    color: "#F55036",
    textIcon: "GQ",
    website: "https://groq.com",
    notice: {
      apiKeyUrl: "https://console.groq.com/keys",
    },
  },
  category: "apikey",
  transport: {
    baseUrl: "https://api.groq.com/openai/v1/chat/completions",
    validateUrl: "https://api.groq.com/openai/v1/models",
    // No dedicated quota endpoint; rate-limit info rides on x-ratelimit-*
    // response headers, always included. Reuse the models list (already
    // used as validateUrl) so reading usage never costs tokens.
    usage: {
      url: "https://api.groq.com/openai/v1/models",
    },
  },
  models: [
    // Decommissioned on Groq (free/developer tier) and therefore NOT listed:
    // llama-4-maverick 2026-03-09, llama-4-scout + qwen3-32b 2026-07-17,
    // llama-3.3-70b-versatile 2026-08-16, qwen3.6-27b 2026-09-14,
    // groq/compound 2026-09-21 (console.groq.com/docs/deprecations via OmniRoute).
    { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B" },
    { id: "whisper-large-v3", name: "Whisper Large v3", params: ["language","response_format","temperature","prompt"], kind: "stt" },
    { id: "whisper-large-v3-turbo", name: "Whisper Large v3 Turbo", params: ["language","response_format","temperature","prompt"], kind: "stt" },
    { id: "distil-whisper-large-v3-en", name: "Distil Whisper Large v3 EN", params: ["language","response_format","temperature","prompt"], kind: "stt" },
    { id: "allam-2-7b", name: "Allam 2 7B" },
    { id: "openai/gpt-oss-20b", name: "GPT OSS 20B" },
    { id: "qwen/qwen3.8-27b", name: "Qwen 3.8 27B" },
    { id: "openai/gpt-oss-safeguard-20b", name: "GPT OSS Safeguard 20B" },

  ],
  serviceKinds: ["llm","imageToText","stt"],
  sttConfig: {
    baseUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
    authType: "apikey",
    authHeader: "bearer",
    format: "openai",
  },
  features: {
    usage: true,
    usageApikey: true,
  },
};
