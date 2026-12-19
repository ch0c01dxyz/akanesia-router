import { FORMATS } from "../formats.js";
import { fromOpenAIFinish } from "./finishReason.js";
import { CLAUDE_BLOCK, MODEL_FALLBACK, RESPONSES_ITEM, ROLE } from "../schema/index.js";

/**
 * Upstream selesai menjawab tetapi argumen tool-call-nya tidak bisa menjadi
 * objek `tool_use.input` Claude. Ini kegagalan kualitas respons (502
 * terstruktur), bukan bukti koneksi/akun tidak tersedia — jangan cooldown.
 */
export class MalformedToolCallArgumentsError extends SyntaxError {
  constructor(options) {
    super("Upstream returned malformed tool-call arguments", options);
    this.code = "malformed_tool_call_arguments";
  }
}

function parseToolArguments(value) {
  if (!value) return {};
  if (typeof value === "object" && !Array.isArray(value)) return value;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (err) {
    throw new MalformedToolCallArgumentsError({ cause: err });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new MalformedToolCallArgumentsError();
  }
  return parsed;
}

/**
 * True bila body OpenAI non-streaming membawa argumen tool-call malformed
 * (string non-kosong yang bukan JSON objek). Tool custom/freeform dikecualikan:
 * argumennya memang teks bebas. Dipakai jalur passthrough OpenAI agar error
 * yang sama tidak lolos ke klien sebagai tool call rusak.
 */
export function hasMalformedToolCallArguments(responseBody, customToolNames = null) {
  for (const choice of responseBody?.choices || []) {
    for (const toolCall of choice?.message?.tool_calls || []) {
      const fn = toolCall?.function || {};
      if (customToolNames?.has?.(fn.name) || customToolNames?.includes?.(fn.name)) continue;
      const args = fn.arguments ?? toolCall?.arguments;
      if (args == null || args === "") continue;
      try {
        parseToolArguments(args);
      } catch {
        return true;
      }
    }
  }
  return false;
}

export function openAICompletionToClaudeMessage(responseBody) {
  if (!responseBody?.choices?.[0]) return responseBody;
  const choice = responseBody.choices[0];
  const message = choice.message || {};
  const content = [];

  // `reasoning` (string) is the vendor alias some OpenAI-compatible upstreams use (SenseNova, OpenRouter).
  const reasoning = message.reasoning_content
    || message.provider_specific_fields?.reasoning_content
    || (typeof message.reasoning === "string" ? message.reasoning : "");
  if (reasoning) {
    // Klien Claude ketat mewajibkan field signature pada blok thinking hasil
    // translasi; kosong = tidak ada signature Anthropic asli untuk diteruskan.
    content.push({ type: CLAUDE_BLOCK.THINKING, thinking: reasoning, signature: "" });
  }
  if (typeof message.content === "string" && message.content.length > 0) {
    content.push({ type: CLAUDE_BLOCK.TEXT, text: message.content });
  }
  for (const toolCall of message.tool_calls || []) {
    const fn = toolCall.function || {};
    content.push({
      type: CLAUDE_BLOCK.TOOL_USE,
      id: toolCall.id || `toolu_${Date.now()}_${content.length}`,
      name: fn.name || toolCall.name || "",
      input: parseToolArguments(fn.arguments || toolCall.arguments),
    });
  }
  if (content.length === 0) content.push({ type: CLAUDE_BLOCK.TEXT, text: "" });

  const usage = responseBody.usage || {};
  return {
    id: String(responseBody.id || `msg_${Date.now()}`).replace(/^chatcmpl-/, ""),
    type: RESPONSES_ITEM.MESSAGE,
    role: ROLE.ASSISTANT,
    model: responseBody.model || MODEL_FALLBACK,
    content,
    stop_reason: fromOpenAIFinish(choice.finish_reason, FORMATS.CLAUDE),
    stop_sequence: null,
    usage: {
      input_tokens: usage.prompt_tokens || usage.input_tokens || 0,
      output_tokens: usage.completion_tokens || usage.output_tokens || 0,
    },
  };
}
