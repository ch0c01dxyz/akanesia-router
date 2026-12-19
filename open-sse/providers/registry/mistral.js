export default {
  id: "mistral",
  priority: 80,
  alias: "mistral",
  display: {
    name: "Mistral",
    icon: "air",
    color: "#FF7000",
    textIcon: "MI",
    website: "https://mistral.ai",
    notice: {
      apiKeyUrl: "https://console.mistral.ai/api-keys",
    },
  },
  category: "apikey",
  transport: {
    baseUrl: "https://api.mistral.ai/v1/chat/completions",
    validateUrl: "https://api.mistral.ai/v1/models",
    quirks: {
      dropClientMetadata: true,
    },
  },
  models: [
    { id: "mistral-large-latest", name: "Mistral Large 3" },
    { id: "codestral-latest", name: "Codestral" },
    { id: "mistral-medium-latest", name: "Mistral Medium 3" },
    { id: "mistral-medium-3-5", name: "Mistral Medium 3.5" },
    { id: "mistral-small-latest", name: "Mistral Small Latest" },
    { id: "devstral-latest", name: "Devstral Latest" },

    { id: "mistral-large-4", name: "Mistral Large 4", contextLength: 1048576 },
    { id: "ministral-14b-latest", name: "Ministral 3 14B", contextLength: 262144 },
    { id: "ministral-8b-latest", name: "Ministral 3 8B", contextLength: 262144 },
    { id: "ministral-3b-latest", name: "Ministral 3 3B", contextLength: 262144 },
    { id: "voxtral-small-latest", name: "Voxtral Small", contextLength: 32768 },
    { id: "labs-leanstral-1-5-1", name: "Leanstral 1.5.1 (Labs)", contextLength: 262144, targetFormat: "openai-responses" },
    { id: "mistral-embed", name: "Mistral Embed", kind: "embedding" },
  ],
  serviceKinds: ["llm","imageToText","embedding"],
  embeddingConfig: { baseUrl: "https://api.mistral.ai/v1/embeddings", authType: "apikey", authHeader: "bearer" },
};
