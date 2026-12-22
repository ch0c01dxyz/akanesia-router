export default {
  id: "agnes",
  priority: 120,
  alias: "agnes",
  aliases: [
    "agnes-ai",
  ],
  uiAlias: "agnes",
  display: {
    name: "Agnes AI",
    icon: "auto_awesome",
    color: "#7C3AED",
    textIcon: "AG",
    website: "https://agnes-ai.com",
    notice: {
      text: "OpenAI-compatible gateway from Agnes AI, offering free API credits on sign-up. Accepts a bearer token or an x-api-key header.",
      apiKeyUrl: "https://platform.agnes-ai.com",
    },
  },
  category: "freeTier",
  authType: "apikey",
  transport: {
    baseUrl: "https://apihub.agnes-ai.com/v1/chat/completions",
    validateUrl: "https://apihub.agnes-ai.com/v1/models",
  },
  // Seed agar dashboard punya daftar awal sebelum key disimpan dan /v1/models
  // menjawab dengan daftar yang bisa dipakai. Katalog live di
  // apihub.agnes-ai.com/v1/models butuh token (401 "Token not provided"),
  // jadi id ini set awal kurasi bukan dump terverifikasi —
  // passthroughModels di bawah tetap menerima id apapun yang dimiliki akun.
  models: [
    // agnes-2.5-flash retired (OmniRoute 7aea8a9e27); agnes-2.5-pro/-beta
    // statusnya UNKNOWN, dipertahankan sampai katalog live membuktikan.
    { id: "agnes-2.5-pro", name: "Agnes 2.5 Pro" },
    { id: "agnes-2.5-pro-beta", name: "Agnes 2.5 Pro Beta" },
    { id: "agnes-3.0-flash", name: "Agnes 3.0 Flash" },
  ],
  passthroughModels: true,
};
