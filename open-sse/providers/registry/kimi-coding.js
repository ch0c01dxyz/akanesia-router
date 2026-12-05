import { CLAUDE_API_HEADERS, KIMI_CODING_BASE_URL } from "../shared.js";

export default {
  id: "kimi-coding",
  priority: 150,
  alias: "kmc",
  uiAlias: "kmc",
  display: {
    name: "Kimi for Coding",
    icon: "code",
    color: "#7C3AED",
    textIcon: "KC",
    website: "https://www.kimi.com/code",
    notice: {
      text: "Kimi for Coding (OAuth) — jalur resmi Kimi Code via endpoint Anthropic-compatible api.kimi.com/coding/v1.",
      apiKeyUrl: "https://www.kimi.com/code",
    },
  },
  category: "oauth",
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
  oauth: {
    clientId: "17e5f671-d194-4dfb-9706-5516cb48c098",
    deviceCodeUrl: "https://auth.kimi.com/api/oauth/device_authorization",
    tokenUrl: "https://auth.kimi.com/api/oauth/token",
    refreshUrl: "https://auth.kimi.com/api/oauth/token",
    refreshLeadMs: 300000,
    authorizeDeviceUrl: "https://www.kimi.com/code/authorize_device",
  },
  features: {
    usage: true,
  },
};
