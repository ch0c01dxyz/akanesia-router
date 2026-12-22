// Pemetaan parameter request Gemini <-> OpenAI yang dulu hilang diam-diam:
// generationConfig.stopSequences dan toolConfig.functionCallingConfig.

// OpenAI menerima maks 4 stop sequence; Gemini menerima 5.
const OPENAI_MAX_STOP = 4;
const GEMINI_MAX_STOP = 5;

function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

/** Gemini functionCallingConfig -> OpenAI tool_choice. AUTO/VALIDATED = default OpenAI. */
function geminiToolChoice(toolConfig) {
  const config = asRecord(asRecord(toolConfig)?.functionCallingConfig);
  const mode = typeof config?.mode === "string" ? config.mode.toUpperCase() : "";
  if (mode === "NONE") return "none";
  if (mode !== "ANY") return undefined;
  const names = Array.isArray(config?.allowedFunctionNames) ? config.allowedFunctionNames : [];
  // shortcut: OpenAI menamai satu fungsi; allow-list lebih panjang jadi
  // "required", upgrade ke allowed_tools bila suatu saat dibutuhkan.
  return names.length === 1 && typeof names[0] === "string"
    ? { type: "function", function: { name: names[0] } }
    : "required";
}

/**
 * Teruskan stopSequences sebagai `stop` dan toolConfig sebagai
 * `tool_choice` ke request OpenAI. tool_choice hanya bila ada tools.
 */
export function applyGeminiStopAndToolChoice(result, generationConfig, toolConfig) {
  const sequences = asRecord(generationConfig)?.stopSequences;
  if (Array.isArray(sequences) && sequences.length > 0) {
    result.stop = sequences.filter((s) => typeof s === "string").slice(0, OPENAI_MAX_STOP);
    if (result.stop.length === 0) delete result.stop;
  }
  const choice = result.tools?.length ? geminiToolChoice(toolConfig) : undefined;
  if (choice !== undefined) result.tool_choice = choice;
}

/** Gemini fileData part -> OpenAI content part (gambar via image_url, lain teks penanda). */
export function geminiFileDataToOpenAI(part) {
  const fileData = asRecord(part?.fileData);
  const uri = typeof fileData?.fileUri === "string" ? fileData.fileUri : "";
  if (!uri) return null;
  const mime = typeof fileData.mimeType === "string" ? fileData.mimeType.toLowerCase() : "";
  if (mime.startsWith("image/")) {
    return { type: "image_url", image_url: { url: uri } };
  }
  return { type: "text", text: `[File: ${uri}]` };
}

/** OpenAI `stop` (string|array) -> Gemini stopSequences. */
export function openaiStopToGemini(stop) {
  const list = typeof stop === "string" ? [stop] : Array.isArray(stop) ? stop : [];
  const sequences = list.filter((s) => typeof s === "string" && s.length > 0).slice(0, GEMINI_MAX_STOP);
  return sequences.length > 0 ? sequences : undefined;
}

/** OpenAI tool_choice -> Gemini toolConfig; undefined = default (VALIDATED). */
export function openaiToolChoiceToGemini(toolChoice) {
  if (toolChoice === "none") {
    return { functionCallingConfig: { mode: "NONE" } };
  }
  if (toolChoice === "required") {
    return { functionCallingConfig: { mode: "ANY" } };
  }
  const name = toolChoice?.function?.name || toolChoice?.name;
  if (typeof name === "string" && name) {
    return { functionCallingConfig: { mode: "ANY", allowedFunctionNames: [name] } };
  }
  return undefined;
}
