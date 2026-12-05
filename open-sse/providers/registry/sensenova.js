export default {
  id: "sensenova",
  priority: 120,
  alias: "sensenova",
  display: {
    name: "Sensenova",
    icon: "smart_toy",
    color: "#16A34A",
    textIcon: "SE",
    website: "https://token.sensenova.cn",
    notice: {
      text: "For China accounts (token.sensenova.cn). International accounts (platform.sensenova.ai) use SenseNova (Intl).",
      apiKeyUrl: "https://token.sensenova.cn",
    },
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://token.sensenova.cn/v1/chat/completions",
    validateUrl: "https://token.sensenova.cn/v1/models",
    quirks: {
      // SenseNova streams thinking as `reasoning`, not reasoning_content. The lift is
      // additive and a no-op when the upstream already sends reasoning_content.
      reasoningAliasFields: true,
    },
  },
  models: [
    {
      id: "sensenova-6.7-flash-lite",
      name: "SenseNova 6.7 Flash-Lite",
      contextLength: 262144,
      maxOutputTokens: 65536,
      supportsVision: true,
      toolCalling: true,
    },
    { id: "sensenova-6.8-flash", name: "SenseNova 6.8 Flash" },
    { id: "sensenova-6.8-flash-lite", name: "SenseNova 6.8 Flash Lite" },
    {
      id: "sensenova-u1.5-lite",
      name: "SenseNova U1.5 Lite",
      kind: "image",
      capabilities: ["text2img", "edit"],
      params: ["n", "size", "output_format", "response_format", "watermark", "prompt_extend"],
    },
    {
      id: "sensenova-u1.5-fast",
      name: "SenseNova U1.5 Fast",
      kind: "image",
      capabilities: ["text2img"],
      params: ["n", "size", "output_format", "response_format", "watermark", "prompt_extend"],
    },
    { id: "deepseek-flash", name: "DeepSeek V4.1 Flash" },
    {
      id: "deepseek-v4-flash",
      name: "DeepSeek V4 Flash",
      contextLength: 1048576,
      maxOutputTokens: 65536,
      supportsReasoning: true,
      supportedThinkingEfforts: ["none","low","medium","high","xhigh"],
      supportsXHighEffort: true,
      interleavedField: "reasoning_content",
    },
    { id: "glm-5.3", name: "GLM-5.3" },
    {
      id: "glm-5.2",
      name: "GLM 5.2",
      contextLength: 1048576,
      maxOutputTokens: 65536,
      supportsReasoning: true,
      interleavedField: "reasoning_content",
    },
    { id: "kimi-k3", name: "Kimi K3" },
  ],
  serviceKinds: ["llm", "image", "imageToText"],
  imageConfig: {
    baseUrl: "https://token.sensenova.cn/v1/images/generations",
    bodyFields: [
      "model",
      "prompt",
      "n",
      "size",
      "output_format",
      "response_format",
      "watermark",
      "prompt_extend",
    ],
  },
};

