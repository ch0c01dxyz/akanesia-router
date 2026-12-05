import crypto from "node:crypto";
import { DefaultExecutor } from "./default.js";
import { resolveSessionId } from "../utils/sessionManager.js";
import { isMuseSparkModel, isOpencodeFreeTierModel } from "../providers/models/helpers.js";
import { applyFingerprintTools } from "../utils/opencodeFingerprint.js";
import { effectiveMaxTokens } from "../utils/tokenBudget.js";
import { isFamilyQuota429, recordFamilyRejection, recordGateRejection } from "../utils/opencodeGateCooldown.js";
import {
  normalizeResponsesInput,
  clampResponsesCallId,
  coerceResponsesArguments,
  coerceResponsesOutput,
} from "../translator/formats/responsesApi.js";
import { MEMORY_CONFIG } from "../config/runtimeConfig.js";

const SESSION_HEADER = "x-opencode-session";
const SESSION_FIELD = "_opencodeZenSession";
const MAX_SESSION_LENGTH = 256;

const RESPONSES_BASE_URL = "https://opencode.ai/inference/v1/responses";
const MAX_TOOL_NAME_LEN = 128;
const OPENCODE_UA = "opencode/latest/2.0.29/cli";
export const OPENCODE_SESSION_RE = /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/;
const BASE62_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function hasValidOpencodeVersion(ua) {
  const s = String(ua || "");
  // v2 format: opencode/latest/<version>/cli
  if (/opencode\/latest\/[\d.]+\/cli/i.test(s)) return true;
  const m = s.match(/opencode\/(\d+)\.(\d+)(?:\.(\d+))?/i);
  if (!m) return false;
  const major = parseInt(m[1], 10);
  const minor = parseInt(m[2], 10);
  return major > 1 || (major === 1 && minor >= 17);
}

function unstableRandom() {
  const bytes = crypto.randomBytes(14);
  let randomPart = "";
  for (let i = 0; i < 14; i++) {
    randomPart += BASE62_CHARS[bytes[i] % 62];
  }
  return randomPart;
}

export function generateSessionId(timestamp = Date.now()) {
  const current = BigInt(timestamp) * 0x1000n + 1n;
  const value = ~current;
  const time = Array.from({ length: 6 }, (_, index) =>
    Number((value >> BigInt(40 - 8 * index)) & 0xffn)
      .toString(16)
      .padStart(2, "0")
  ).join("");
  return `ses_${time}${unstableRandom()}`;
}

// Session affinity cache for translated (non-OpenCode) sessions: same input key
// must map to the same Zen session across a multi-turn conversation, otherwise
// upstream treats each turn as a new conversation. Bounded + TTL-evicted.
const translatedZenSessions = new Map();
const MAX_TRANSLATED_SESSIONS = 1000;
const translatedZenSessionCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of translatedZenSessions) {
    if (now - entry.lastUsed > (MEMORY_CONFIG?.sessionTtlMs || 1800000)) {
      translatedZenSessions.delete(key);
    }
  }
}, MEMORY_CONFIG?.sessionCleanupIntervalMs || 300000);
if (translatedZenSessionCleanup.unref) translatedZenSessionCleanup.unref();

export function translateSessionId(sessionId, clientTool = "") {
  if (typeof sessionId === "string" && OPENCODE_SESSION_RE.test(sessionId.trim())) {
    return sessionId.trim();
  }
  const key = `opencode-zen:ses:${clientTool || "generic"}:${sessionId || ""}`;
  const existing = translatedZenSessions.get(key);
  if (existing) {
    existing.lastUsed = Date.now();
    translatedZenSessions.delete(key);
    translatedZenSessions.set(key, existing);
    return existing.sessionId;
  }
  const id = generateSessionId();
  if (translatedZenSessions.size >= MAX_TRANSLATED_SESSIONS) {
    translatedZenSessions.delete(translatedZenSessions.keys().next().value);
  }
  translatedZenSessions.set(key, { sessionId: id, lastUsed: Date.now() });
  return id;
}

function toolNameOf(tool) {
  if (!tool || typeof tool !== "object" || Array.isArray(tool)) return "";
  const fn = tool.function && typeof tool.function === "object" && !Array.isArray(tool.function) ? tool.function : null;
  const raw = typeof tool.name === "string" ? tool.name : (typeof fn?.name === "string" ? fn.name : "");
  return raw.trim();
}

function normalizeSession(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized || normalized.length > MAX_SESSION_LENGTH) return null;
  return normalized;
}

function nativeSession(headers) {
  if (!headers || typeof headers !== "object") return null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === SESSION_HEADER) {
      const normalized = normalizeSession(value);
      if (normalized && OPENCODE_SESSION_RE.test(normalized)) return normalized;
    }
  }
  return null;
}

function translatedSession(sessionId, clientTool) {
  return translateSessionId(sessionId, clientTool);
}

// Strip the thinking suffix "model(level)" so checks hit the base id.
function baseModelId(model) {
  return String(model || "").replace(/\([^()]+\)\s*$/, "").trim();
}

function isResponsesModel(model) {
  return isMuseSparkModel(baseModelId(model));
}

// Flatten Chat Completions tool declarations into the Responses flat shape and
// drop hosted/nameless tools the /responses endpoint rejects.
function normalizeResponsesTools(body) {
  if (!Array.isArray(body.tools)) return;
  const validNames = new Set();
  body.tools = body.tools.filter((tool) => {
    if (!tool || typeof tool !== "object" || Array.isArray(tool)) return false;
    const fn = tool.function && typeof tool.function === "object" && !Array.isArray(tool.function) ? tool.function : null;
    const rawName = typeof tool.name === "string" ? tool.name : (typeof fn?.name === "string" ? fn.name : "");
    const name = rawName.trim();
    if (!name) return false;
    const description = typeof tool.description === "string" ? tool.description : (typeof fn?.description === "string" ? fn.description : "");
    let parameters = (tool.parameters && typeof tool.parameters === "object" && !Array.isArray(tool.parameters))
      ? tool.parameters
      : (fn?.parameters && typeof fn.parameters === "object" && !Array.isArray(fn.parameters) ? fn.parameters : { type: "object", properties: {} });
    // Mirror the request translator: {type:"object"} without properties is rejected
    // by strict Responses backends, so fill in the empty properties map.
    if (parameters.type === "object" && !parameters.properties) parameters = { ...parameters, properties: {} };
    for (const k of Object.keys(tool)) delete tool[k];
    tool.type = "function";
    tool.name = name.slice(0, MAX_TOOL_NAME_LEN);
    if (description) tool.description = description;
    tool.parameters = parameters;
    validNames.add(tool.name);
    return true;
  });
  if (body.tool_choice && typeof body.tool_choice === "object" && !Array.isArray(body.tool_choice)) {
    if (body.tool_choice.type === "function") {
      const n = typeof body.tool_choice.name === "string" ? body.tool_choice.name.trim() : "";
      if (!n || !validNames.has(n)) delete body.tool_choice;
    }
  }
}

// Last line of defense for native Responses clients (sourceFormat === targetFormat
// skips translation): coerce items in place so malformed tool payloads 400 here
// with a clear shape instead of upstream as InputValidationError.
function sanitizeResponsesItems(body) {
  if (!Array.isArray(body.input)) return;
  body.input = body.input.filter((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return true;
    // Strip prior-turn reasoning items: Muse Spark contributor models route to
    // an upstream Console backend where encrypted_content cannot be validated across
    // rotated accounts or sessions, causing 400 "reasoning encrypted_content was not issued to this caller".
    if (item.type === "reasoning") return false;
    delete item.encrypted_content;
    delete item.reasoning_encrypted_content;
    if (item.type === "function_call") {
      if (!item.name || typeof item.name !== "string" || item.name.trim() === "") return false;
      item.name = item.name.trim().slice(0, MAX_TOOL_NAME_LEN);
      item.call_id = clampResponsesCallId(item.call_id);
      item.arguments = coerceResponsesArguments(item.arguments);
      return true;
    }
    if (item.type === "function_call_output") {
      item.call_id = clampResponsesCallId(item.call_id);
      item.output = coerceResponsesOutput(item.output);
      return true;
    }
    return true;
  });
}

export class OpenCodeZenExecutor extends DefaultExecutor {
  constructor() {
    super("opencode-zen");
  }

  buildUrl(model, stream, urlIndex = 0, credentials = null) {
    // Muse Spark lives on /responses even when a stale runtimeTransport leaks in.
    // All other ids (incl. -free chat models) ride the registry transport
    // (/inference/v1/chat/completions) — forcing them onto /responses answers
    // 400 ModelProtocolUnsupported (live-probed 2026-10-17).
    if (isResponsesModel(model)) return RESPONSES_BASE_URL;
    return super.buildUrl(model, stream, urlIndex, credentials);
  }

  prepareRequestCredentials({ body, credentials, providerSessionId, clientTool } = {}) {
    const sourceCredentials = credentials || {};
    const native = nativeSession(sourceCredentials.rawHeaders);
    const resolved = normalizeSession(providerSessionId) || resolveSessionId({
      headers: sourceCredentials.rawHeaders,
      body,
      connectionId: sourceCredentials.connectionId,
      scope: "opencode-zen",
    });

    const sessionId = native || translatedSession(resolved, clientTool);
    return {
      ...sourceCredentials,
      [SESSION_FIELD]: sessionId,
    };
  }

  async execute(args) {
    const credentials = this.prepareRequestCredentials(args);
    const result = await super.execute({ ...args, credentials });
    // P4: catat penolakan gate untuk cooldown tracker (bedakan throttled vs broken).
    if (result?.response?.status === 403) recordGateRejection("opencode-zen");
    // #10920: 429 kehabisan kuota (header remaining == 0) mendinginkan
    // SELURUH bucket keluarga+egress, bukan cuma koneksi ini.
    if (isFamilyQuota429(result?.response?.status, result?.response?.headers)) {
      recordFamilyRejection("opencode-zen");
    }
    return result;
  }

  buildHeaders(credentials, stream = true, url, model) {
    const headers = super.buildHeaders(credentials || {}, stream, url, model);
    const raw = credentials?.rawHeaders || {};
    const lower = {};
    for (const [k, v] of Object.entries(raw)) lower[k.toLowerCase()] = v;
    const downstreamUa = lower["user-agent"] || "";
    // Free-tier gate: spoof the official client UA (v2 format).
    headers["User-Agent"] = hasValidOpencodeVersion(downstreamUa) ? downstreamUa : OPENCODE_UA;
    headers["x-opencode-client"] = lower["x-opencode-client"] || "cli";

    const prepared = credentials?.[SESSION_FIELD];
    const session = prepared || this.prepareRequestCredentials({ credentials })[SESSION_FIELD];
    // MITM capture: x-opencode-project is a 40-hex hash (SHA-1), not "global".
    const projectHash = session
      ? crypto.createHash("sha1").update(String(session)).digest("hex")
      : "0000000000000000000000000000000000000000";
    headers["x-opencode-project"] = lower["x-opencode-project"] || projectHash;
    // MITM capture: Accept is */*.
    headers["Accept"] = "*/*";

    // v2 gate: mirror the session across four headers; x-opencode-request is
    // rejected with 403 and is no longer sent.
    headers[SESSION_HEADER] = session;
    headers["x-opencode-session-id"] = session;
    headers["x-session-affinity"] = session;
    headers["x-session-id"] = session;
    if (isOpencodeFreeTierModel(model)) {
      // Free-tier models are gated behind the attested free-tier identity even
      // on the keyed lane: a real oc_sk_* key answers 403 FreeTierError, while
      // `Bearer public` + session ids succeed. Paid models keep the
      // connection key untouched.
      headers["Authorization"] = "Bearer public";
    }
    return headers;
  }

  transformRequest(model, body, stream, credentials) {
    const out = super.transformRequest(model, body);
    // Muse Spark rides /responses (Responses body shaping). Everything else
    // (free + paid chat models) keeps the OpenAI chat body — forcing Responses
    // shaping onto /chat/completions answers 400 "Unrecognized request
    // argument supplied: input" (upstream #4842, live-probed 2026-10-17).
    if (!isResponsesModel(model || body?.model)) {
      // Chat lane keeps the OpenAI body but must still carry the fingerprint
      // tools (chat-shaped) + stream:true — the free-tier gate 403s without
      // them (live-probed: tools absent → 403 FreeTierError).
      if (out && typeof out === "object") {
        out.stream = true;
        if (out.tool_choice === "none") delete out.tool_choice;
        // P1: reasoning token-budget floor untuk chat lane.
        if (typeof out.max_tokens === "number") {
          out.max_tokens = effectiveMaxTokens(out.max_tokens, this.provider, model || body?.model, out);
        }
        applyFingerprintTools(out, false);
      }
      return out;
    }
    // Free-tier gate: upstream 403s stream:false even when everything else is valid.
    if (out && typeof out === "object") out.stream = true;
    // MITM capture (opencode2 v2.0.29): ALL free models go to /responses;
    // the real CLI sends NO tools array. Do NOT inject fingerprint fakes.
    if (out && typeof out === "object") {
      if (out.tool_choice === "none") delete out.tool_choice;
      const normalized = normalizeResponsesInput(out.input);
      if (normalized) out.input = normalized;
      if (!Array.isArray(out.input) || out.input.length === 0) {
        out.input = [{ type: "message", role: "user", content: [{ type: "input_text", text: "..." }] }];
      }
      // Responses names the output cap max_output_tokens, not max_tokens.
      if (out.max_output_tokens === undefined) {
        if (out.max_completion_tokens !== undefined) out.max_output_tokens = out.max_completion_tokens;
        else if (out.max_tokens !== undefined) out.max_output_tokens = out.max_tokens;
      }
      delete out.max_tokens;
      delete out.max_completion_tokens;
      // P1: reasoning token-budget floor — model reasoning butuh budget jawaban +
      // budget thinking agar tidak kosong dengan finish_reason "length".
      if (typeof out.max_output_tokens === "number") {
        out.max_output_tokens = effectiveMaxTokens(out.max_output_tokens, this.provider, model || body?.model, out);
      }
      // OpenCode Zen menolak max_output_tokens < 16 (400 invalid_request_error).
      if (typeof out.max_output_tokens === "number") {
        out.max_output_tokens = Math.min(Math.max(out.max_output_tokens, 16), 65536);
      }
      if (out.reasoning_effort !== undefined && out.reasoning === undefined) {
        out.reasoning = { effort: out.reasoning_effort, summary: "auto" };
      }
      if (out.reasoning && typeof out.reasoning === "object" && !Array.isArray(out.reasoning)) {
        if (!out.reasoning.summary) out.reasoning.summary = "auto";
      }
      delete out.reasoning_effort;
      out.stream = true;
      out.store = false;
      const sessionId = credentials?.[SESSION_FIELD];
      if (!out.prompt_cache_key && sessionId) out.prompt_cache_key = sessionId;
      if (!out.include) out.include = ["reasoning.encrypted_content"];
      normalizeResponsesTools(out);
      sanitizeResponsesItems(out);
      // PR #83 (opencode2api): inject genuine tool definitions. Chat-shaped
      // tools only make sense on /responses; /chat/completions needs
      // {function:{...}} (upstream 400: "tools[0].function must be an object").
      applyFingerprintTools(out, Boolean(isResponsesModel(model || body?.model)));
    }
    return out;
  }
}
