import { CLAUDE_API_HEADERS, KIMI_CODING_BASE_URL } from "../shared.js";

export default {
  id: "kimi-coding-apikey",
  priority: 151,
  alias: "kmca",
  uiAlias: "kmca",
  display: {
    name: "Kimi for Coding (API Key)",
    icon: "code",
    color: "#7C3AED",
    textIcon: "KC",
    website: "https://www.kimi.com/code",
    notice: {
      text: "Kimi for Coding via API key — endpoint Anthropic-compatible yang sama dengan kimi-coding, tanpa OAuth.",
      apiKeyUrl: "https://www.kimi.com/code",
    },
  },
  category: "apikey",
  transport: {
    baseUrl: KIMI_CODING_BASE_URL,
    format: "claude",
    urlSuffix: "?beta=true",
    headers: { ...CLAUDE_API_HEADERS },
    auth: {
      combined: true,
      header: "x-api-key",
      scheme: "raw",
    },
  },
  models: [
    { id: "k3", name: "Kimi K3" },
    { id: "kimi-for-coding", name: "Kimi K2.8 Preview" },
    { id: "kimi-for-coding-highspeed", name: "Kimi K2.8 Preview (High Speed)" },
  ],
  features: {
    usage: true,
    usageApikey: true,
  },
};
