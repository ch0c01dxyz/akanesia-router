// Nace Drex — decision models served on the System One protocol by console.nace.ai.
// Same request/response as the other /v1/systemone lanes: a state plus typed questions
// (noul / choice / score) in, calibrated probabilities out. The lane forwards the body and
// the JSON reply untouched, so a score answer's `legend` array and every `confidence` reach
// the client as Drex returns them; no image rewriting is done here. Catalog per official
// docs 2026-12-17: drex-max-v2 + drex-max-v1.2 active, drex-latest aliases drex-max-v2;
// drex-max / drex-v2.0 retired (served by drex-max-v1.2 upstream).
// Docs: https://console.nace.ai/docs/drex/reference/models
export default {
  id: "nace",
  priority: 48,
  alias: "nace",
  aliases: ["drex"],
  uiAlias: "nace",
  display: {
    name: "Nace Drex",
    icon: "psychology",
    color: "#1D1D16",
    textIcon: "DX",
    website: "https://console.nace.ai",
    notice: {
      text: "Drex decision models on the System One protocol (noul / choice / score questions, calibrated probabilities). drex-latest follows the newest Drex Max. Paste a console.nace.ai API key.",
      apiKeyUrl: "https://console.nace.ai/dashboard/api-keys",
    },
  },
  category: "apikey",
  authType: "apikey",
  models: [
    { id: "drex-max-v2", name: "Drex Max v2", kind: "systemone" },
    { id: "drex-max-v1.2", name: "Drex Max v1.2", kind: "systemone" },
    { id: "drex-latest", name: "Drex Latest", kind: "systemone" },
  ],
  serviceKinds: ["systemone"],
  systemoneConfig: {
    baseUrl: "https://console.nace.ai/v1/systemone",
    // A saved host (providerSpecificData.baseUrl) is joined with this path.
    path: "/v1/systemone",
    authType: "apikey",
    authHeader: "bearer",
  },
};
