export default {
  id: "stepfun",
  priority: 120,
  alias: "stepfun",
  display: {
    name: "Stepfun",
    icon: "smart_toy",
    color: "#2563EB",
    textIcon: "ST",
    website: "https://www.stepfun.com",
    notice: {
      apiKeyUrl: "https://platform.stepfun.com/interface-key",
    },
  },
  category: "freeTier",
  authType: "apikey",
  transport: {
    baseUrl: "https://api.stepfun.com/v1/chat/completions",
    validateUrl: "https://api.stepfun.com/v1/models",
  },
  models: [
    {
      id: "step-5-preview",
      name: "Step 5 Preview",
      contextLength: 1024000,
      supportsVision: true,
    },
    {
      id: "step-3.7-flash",
      name: "Step 3.7 Flash",
      contextLength: 262144,
    },
    {
      id: "step-3.5-flash",
      name: "Step 3.5 Flash",
      contextLength: 262144,
    },
    {
      id: "step-3.5-flash-2603",
      name: "Step 3.5 Flash 2603",
      contextLength: 262144,
    },
    {
      id: "step-1o-turbo-vision",
      name: "Step 1o Turbo Vision",
      contextLength: 32768,
    },
    { id: "step-1v", name: "Step 1V" },
  ],
};

