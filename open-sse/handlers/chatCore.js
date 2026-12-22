import { detectFormat, getTargetFormat, resolveTransport } from "../services/provider.js";
import { AntigravityInlineDataError, UnsupportedRequestFeatureError } from "../translator/errors.js";
import { translateRequest, ensureTranslatorsFor, ensureTranslatorsForRequest } from "../translator/index.js";
import { applyThinking, extractThinking, stripThinkingSuffix } from "../translator/concerns/thinkingUnified.js";
import { FORMATS } from "../translator/formats.js";
import { normalizeClaudePassthrough, anchorClaudeCache } from "../translator/formats/claude.js";
import { createStreamController } from "../utils/streamHandler.js";
import { refreshWithRetry } from "../services/tokenRefresh.js";
import { createRequestLogger } from "../utils/requestLogger.js";
import { isNoLogRequest } from "../utils/noLog.js";
import { getModelTargetFormat, getModelSupportedFormats, getModelStrip, getModelUpstreamId, getModelType, PROVIDER_ID_TO_ALIAS } from "../config/providerModels.js";
import { PROVIDERS } from "../config/providers.js";
import { createErrorResult, parseUpstreamError, formatProviderError } from "../utils/error.js";
import { redactCustomHeaders } from "@/shared/utils/customHeaders.js";
import { upstreamResponseHeaders } from "../utils/upstreamHeaders.js";
import { HTTP_STATUS, TOKEN_SAVER_HEADER, MAX_TIMER_TIMEOUT_MS } from "../config/runtimeConfig.js";
import { handleBypassRequest } from "../utils/bypassHandler.js";
import { trackPendingRequest, appendRequestLog, saveRequestDetail } from "@/lib/usageDb.js";
import { getExecutor } from "../executors/index.js";
import { captureReplayEntry, kumpulkanSecretValues, redactUrl } from "@/lib/requestReplayBuffer.js";
import { supportsGrokCliReasoningEffort } from "../config/grokCli.js";
import { buildRequestDetail, extractRequestConfig } from "./chatCore/requestDetail.js";
import { handleForcedSSEToJson } from "./chatCore/sseToJsonHandler.js";
import { handleNonStreamingResponse } from "./chatCore/nonStreamingHandler.js";
import { handleStreamingResponse, buildOnStreamComplete } from "./chatCore/streamingHandler.js";
import { detectClientTool, isNativePassthrough } from "../utils/clientDetector.js";
import { dedupeTools } from "../utils/toolDeduper.js";

/**
 * Deteksi error abort klien, termasuk varian undici.
 * - Standard: error.name === "AbortError"
 * - Undici: TypeError "terminated" (fetch dibatalkan via AbortController)
 */
export function isAbortError(err) {
  if (!err) return false;
  if (err.name === "AbortError") return true;
  if (err.name === "TypeError" && err.message === "terminated") return true;
  return false;
}

// Release the deadline at response headers so healthy long-running streams survive.
export async function executeUpstream(executor, options, deadline, clientSignal) {
  const controller = new AbortController();
  const signals = [options.signal, clientSignal].filter(Boolean);
  let timer;
  if (deadline) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new DOMException("Upstream connection budget exhausted", "TimeoutError");
    timer = setTimeout(() => controller.abort(new DOMException("Upstream connection budget exhausted", "TimeoutError")), Math.min(remaining, MAX_TIMER_TIMEOUT_MS));
    signals.push(controller.signal);
  }
  try {
    return await executor.execute({ ...options, signal: signals.length ? AbortSignal.any(signals) : undefined });
  } finally {
    clearTimeout(timer);
  }
}
import { takeRenamedToolNames } from "../utils/opencodeFingerprint.js";
import { injectCaveman } from "../rtk/caveman.js";
import { injectPonytail } from "../rtk/ponytail.js";
import { compressMessages, formatRtkLog } from "../rtk/index.js";
import { compressWithHeadroom, formatHeadroomLog, formatHeadroomSizeLog, isHeadroomPhantomSavings } from "../rtk/headroom.js";
import { compressWithPxpipe } from "../rtk/pxpipe.js";
import { getCapabilitiesForModel } from "../providers/capabilities.js";
import { stripUnsupportedModalities } from "../translator/concerns/modality.js";
import { providerLogLabel as providerLabelForLog } from "../utils/providerLogLabel.js";
import { autoDisableSuspendedAccount, isSuspensionSignal } from "../utils/accountSuspension.js";
import { bacaBodyTerbatas } from "../utils/bacaBodyTerbatas.js";
import { prefetchRemoteImages } from "../translator/concerns/prefetch.js";
import { defaultClaudeToolType, shouldDefaultClaudeToolType } from "../translator/concerns/toolCall.js";
import { resolveSessionId } from "../utils/sessionManager.js";

/**
 * Core chat handler - shared between SSE and Worker
 * @param {object} options.body - Request body
 * @param {object} options.modelInfo - { provider, model }
 * @param {object} options.credentials - Provider credentials
 * @param {string} options.sourceFormatOverride - Override detected source format (e.g. "openai-responses")
 */
/**
 * Remove translator-internal continuity fields from the outbound upstream
 * body. The Responses→Chat request translator stashes reasoning
 * `encrypted_content` on assistant messages so a later openai→responses
 * round-trip can restore the store=false continuity blob; that stash must
 * never reach an upstream provider. Chat-native proxies reject the unknown
 * assistant-message field and answer every turn with a literal "400" body
 * (observed with multi-turn Codex sessions via OpenAI-compatible nodes).
 */
export function stripContinuityFields(body) {
  if (!body || !Array.isArray(body.messages)) return body;
  for (const msg of body.messages) {
    if (msg && typeof msg === "object") {
      delete msg.encrypted_content;
      delete msg.reasoning_encrypted_content;
    }
  }
  return body;
}

export async function handleChatCore({ body, modelInfo, credentials, log, onCredentialsRefreshed, onRequestSuccess, onDisconnect, clientRawRequest, connectionId, userAgent, apiKey, ccFilterNaming, rtkEnabled, headroomEnabled, headroomUrl, headroomCompressUserMessages, headroomTimeoutMs, cavemanEnabled, cavemanLevel, ponytailEnabled, ponytailLevel, pxpipeEnabled, pxpipeMinChars, pxpipeTimeoutMs, pxpipeTransform, onPxpipeEvent, sourceFormatOverride, providerThinking, providerOverrides, upstreamDeadline, clientSignal }) {
  const { provider, model } = modelInfo;
  // Combo memakai objek body yang sama antar seat; handler ini memutasi body
  // di tempat (strip modalitas, prefetch gambar, token saver). Kerjakan pada
  // salinan agar seat berikut menerima request klien yang utuh.
  try { body = structuredClone(body); } catch { /* body non-cloneable: pakai apa adanya */ }
  // Label provider yang terbaca di log terminal (lihat utils/providerLogLabel.js).
  const providerLogLabel = () => providerLabelForLog(provider, credentials);
  const requestStartTime = Date.now();
  // Stable per-session color so all lines of one CLI conversation share a tag
  const sessionSeed = (() => {
    try {
      return resolveSessionId({ headers: clientRawRequest?.headers, body, connectionId, scope: provider });
    } catch {
      return connectionId || "";
    }
  })();
  const reqTag = log?.tagForSession ? log.tagForSession(sessionSeed) : (log?.nextTag ? log.nextTag() : "");

  const sourceFormat = sourceFormatOverride || detectFormat(body);

  // Translator di-load on-demand (lazy). Bypass memakai translateResponse
  // openai→source, jadi pastikan pasangan response-nya siap sebelum dipanggil.
  await ensureTranslatorsFor([`openai:${sourceFormat}`], "response");

  // Check for bypass patterns (warmup, skip, cc naming)
  const bypassResponse = handleBypassRequest(body, model, userAgent, ccFilterNaming);
  if (bypassResponse) return bypassResponse;

  const alias = PROVIDER_ID_TO_ALIAS[provider] || provider;
  const modelTargetFormat = getModelTargetFormat(alias, model);
  // Multi-endpoint providers: pick transport matching sourceFormat → zero translation.
  // Per-model guard: only use the transport when the model declares support for that
  // sourceFormat — opencode-go models differ in endpoint support (kimi/glm only do
  // /chat/completions), so without this guard a claude-format request would wrongly
  // route kimi to /messages.
  const modelSupportedFormats = getModelSupportedFormats(alias, model);
  const runtimeTransport = resolveTransport(provider, sourceFormat);
  // Per-model guard: when a model declares supportedFormats, only use the
  // sourceFormat-matched transport if that format is declared (opencode-go models
  // differ — kimi/glm only do /chat/completions). Undeclared models keep the
  // upstream default (use the transport), preserving behavior for glm/deepseek/...
  // Bila wire format klien TIDAK termasuk supportedFormats model, fallback ke
  // transport untuk targetFormat yang dideklarasikan model agar URL selalu cocok
  // dengan body yang ditranslasi. Tanpa ini, model Responses-only (mis. Muse
  // Spark: supportedFormats ["openai-responses"]) yang diminta klien OpenAI
  // ditranslasi ke body Responses (`input`) tapi di-POST ke URL Chat Completions
  // default, dan upstream menolaknya: "unknown parameter `input`".
  const modelTargetTransport = modelTargetFormat ? resolveTransport(provider, modelTargetFormat) : null;
  const useTransport = (!modelSupportedFormats || modelSupportedFormats.includes(sourceFormat))
    ? runtimeTransport
    : modelTargetTransport;
  // A source-format-matched endpoint keeps the request lossless. Prefer it
  // over a model-level targetFormat, which is only the fallback for clients
  // whose wire format has no supported transport (for example MiniMax-M3:
  // OpenAI clients should stay on /chat/completions; other clients can fall
  // back to its declared Claude target).
  const targetFormat = useTransport?.format || modelTargetFormat || getTargetFormat(provider, credentials);
  if (useTransport && credentials) credentials.runtimeTransport = useTransport;
  const stripList = getModelStrip(alias, model);

  // Inject provider-level thinking config override (only if client hasn't set)
  // on/off → extended type (body.thinking), none/low/medium/high → effort type (body.reasoning_effort)
  if (providerThinking?.mode && providerThinking.mode !== "auto") {
    const mode = providerThinking.mode;
    if (mode === "on" && !body.thinking) {
      console.log("Injecting provider-level thinking config override: on");
      body = { ...body, thinking: { type: "enabled", budget_tokens: 10000 } };
    } else if (mode === "off" && !body.thinking) {
      body = { ...body, thinking: { type: "disabled" } };
    } else if (!body.reasoning_effort) {
      body = { ...body, reasoning_effort: mode };
    }
  }

  const upstreamModel = getModelUpstreamId(alias, model, body);

  // Per-request opt-out: client can bypass all token savers via header
  const tokenSaverEnabled = clientRawRequest?.headers?.[TOKEN_SAVER_HEADER]?.toLowerCase() !== "off";

  // Cursor's translator rewrites tool_result into user text, so RTK must run on
  // the source body before translation. Every other pair translates the tool
  // shapes 1:1 — keep the post-translate pass there so those providers are
  // untouched (and a retry never re-compresses an already-compressed body).
  const preTranslateRtk = provider === "cursor" || provider === "cursor-api"
    ? compressMessages(body, tokenSaverEnabled && rtkEnabled)
    : null;
  const preTranslateRtkLine = formatRtkLog(preTranslateRtk);
  if (preTranslateRtkLine) console.log(preTranslateRtkLine);

  const clientRequestedStreaming = body.stream === true || sourceFormat === FORMATS.ANTIGRAVITY || sourceFormat === FORMATS.GEMINI || sourceFormat === FORMATS.GEMINI_CLI;
  const providerRequiresStreaming = PROVIDERS[provider]?.forceStream === true;
  let stream = providerRequiresStreaming ? true : (body.stream !== false);

  // Image generation models require non-streaming (Google v1internal:generateContent)
  const modelType = getModelType(alias, model);
  const isImageGenModel = modelType === "imageGen" || /image|imagen|image-generation/i.test(model);
  if (isImageGenModel && (provider === "antigravity" || provider === "gemini-cli")) {
    stream = false;
  }

  // DeepSeek-TUI: interactive TUI panel sends stream:true and needs SSE.
  // Non-interactive mode (-p flag) sends without stream and can't parse SSE.
  // Only force non-streaming when client didn't explicitly request it.
  const detectedTool = detectClientTool(clientRawRequest?.headers || {}, body);
  if (detectedTool === "deepseek-tui" && body.stream !== true) stream = false;

  // Check client Accept header preference for non-streaming requests
  // This fixes AI SDK compatibility where clients send Accept: application/json
  const acceptHeader = clientRawRequest?.headers?.accept || "";
  const clientPrefersJson = acceptHeader.includes("application/json");
  const clientPrefersSSE = acceptHeader.includes("text/event-stream");
  if (clientPrefersJson && !clientPrefersSSE && body.stream !== true && !providerRequiresStreaming) {
    stream = false;
  }

  // x-9router-no-log: payload tidak dicatat ke requestDetails/request
  // log/replay/file log. Usage agregat + audit keamanan tetap jalan.
  const noLog = isNoLogRequest(clientRawRequest?.headers);
  const reqLogger = await createRequestLogger(sourceFormat, targetFormat, model, { noLog });
  if (clientRawRequest) reqLogger.logClientRawRequest(clientRawRequest.endpoint, clientRawRequest.body, clientRawRequest.headers);
  reqLogger.logRawRequest(body);
  log?.debug?.("FORMAT", `${sourceFormat} → ${targetFormat} | stream=${stream}`);

  // Native passthrough: CLI tool and provider are the same ecosystem
  // Skip all translation/normalization — only model and Bearer are swapped
  const clientTool = detectClientTool(clientRawRequest?.headers || {}, body);
  const passthrough = isNativePassthrough(clientTool, provider);

  // Expose raw client headers to translators/executors for session-id resolution
  if (credentials) credentials.rawHeaders = clientRawRequest?.headers || {};

  // Auto-strip media blocks the model can't read (vision/audio/pdf) before translation.
  if (!passthrough) {
    const caps = getCapabilitiesForModel(provider, model);
    if (stripUnsupportedModalities(body, sourceFormat, caps)) {
      log?.debug?.("MODALITY", `stripped unsupported media for ${providerLogLabel()}/${model}`);
    }
    // Convert remote image URLs to base64 for targets that can't fetch URLs.
    try {
      const n = await prefetchRemoteImages(body, sourceFormat, targetFormat, { signal: undefined });
      if (n > 0) log?.debug?.("MODALITY", `prefetched ${n} remote image(s) for ${targetFormat}`);
    } catch (e) { log?.warn?.("MODALITY", `image prefetch failed: ${e.message}`); }
  }

  let translatedBody;
  let toolNameMap;
  let customToolNames;
  if (passthrough) {
    log?.debug?.("PASSTHROUGH", `${clientTool} → ${providerLogLabel()} | native lossless`);
    translatedBody = { ...body, model: stripThinkingSuffix(upstreamModel) };
    if (provider === "codex") {
      const suffixThinking = {};
      applyThinking(sourceFormat, upstreamModel, suffixThinking, provider);
      if (suffixThinking.reasoning_effort) {
        const reasoning = translatedBody.reasoning;
        translatedBody.reasoning = {
          ...(reasoning && typeof reasoning === "object" && !Array.isArray(reasoning) ? reasoning : {}),
          effort: suffixThinking.reasoning_effort,
        };
        delete translatedBody.reasoning_effort;
      }
    }
    // Normalize newer Cowork/CC beta shapes (adaptive thinking, mid-conversation system) the API rejects
    if (clientTool === "claude") normalizeClaudePassthrough(translatedBody, translatedBody.model, provider);
  } else {
    // Pastikan semua translator request+response untuk pasangan format ini
    // sudah ter-load (lazy, cached) sebelum translateRequest sinkron dipakai
    // dan sebelum stream SSE dibuat di bawah.
    await ensureTranslatorsForRequest(sourceFormat, targetFormat);
    try {
      translatedBody = translateRequest(sourceFormat, targetFormat, upstreamModel, body, stream, credentials, provider, reqLogger, stripList, connectionId, clientTool);
    } catch (error) {
      if (error instanceof AntigravityInlineDataError || error instanceof UnsupportedRequestFeatureError) return createErrorResult(HTTP_STATUS.BAD_REQUEST, error.message);
      throw error;
    }
    if (!translatedBody) {
      return createErrorResult(HTTP_STATUS.BAD_REQUEST, `Failed to translate request for ${sourceFormat} → ${targetFormat}`);
    }
    toolNameMap = translatedBody._toolNameMap;
    delete translatedBody._toolNameMap;
    // Translator menyerahkan array; konsumen memakai .has() → normalisasi Set.
    customToolNames = translatedBody._customToolNames
      ? new Set(translatedBody._customToolNames)
      : undefined;
    delete translatedBody._customToolNames;
    translatedBody.model = stripThinkingSuffix(upstreamModel);
    stripContinuityFields(translatedBody);
  }

  // Normalisasi tool: dedup built-in ekuivalen MCP (klien Claude) + dedup nama
  // sama untuk model DeepSeek (upstream menolak nama tool duplikat di semua endpoint).
  if (Array.isArray(translatedBody.tools)) {
    const { tools: deduped, stripped } = dedupeTools(translatedBody.tools, { clientTool, model, messages: translatedBody.messages });
    if (stripped.length > 0) {
      translatedBody.tools = deduped;
      log?.debug?.("TOOLDEDUP", `stripped ${stripped.length}: ${stripped.slice(0, 3).join(", ")}${stripped.length > 3 ? "..." : ""}`);
    }
  }

  // Token savers: applied at the final body just before dispatch
  // Covers both passthrough (source shape) and translated (target shape) flows
  const finalFormat = passthrough ? sourceFormat : targetFormat;

  // Request line: one correlated summary (fmt + thinking + counts + account)
  if (log?.line) {
    const clientModel = clientRawRequest?.body?.model || `${providerLogLabel()}/${model}`;
    const msgN = translatedBody.messages?.length || translatedBody.input?.length || translatedBody.contents?.length || body.messages?.length || body.input?.length || 0;
    const toolN = translatedBody.tools?.length || body.tools?.length || 0;
    const fmtStr = passthrough ? `FMT: ${sourceFormat} (passthrough)` : `FMT: ${sourceFormat}→${targetFormat}`;
    const showThinking = provider !== "grok-cli" || supportsGrokCliReasoningEffort(model);
    const think = showThinking ? log.fmtThink?.(extractThinking(translatedBody)) : null;
    const acc = credentials?.connectionName || credentials?.connectionId?.slice(0, 8) || "-";
    const parts = [
      `POST ${clientModel} → ${providerLogLabel()}/${model}`,
      fmtStr,
      stream ? "STREAM" : "JSON",
      `${msgN} MSG`,
    ];
    if (toolN) parts.push(`${toolN} TOOL`);
    if (think) parts.push(`THINK:${think}`);
    parts.push(`ACC:${acc}`);
    log.line(reqTag, "▶", parts.join(" · "));
  }

  // TTS models don't support tool messages/function calling
  if (getModelType(alias, model) === "tts" && translatedBody.messages) {
    translatedBody.messages = translatedBody.messages.filter(msg => msg.role !== "tool");
    delete translatedBody.tools;
  }

  // Claude tool schema requires `type` to be explicitly set; strict gateways (e.g., MiniMax)
  // reject legacy payloads that omit it with HTTP 400. Default to "custom" when missing.
  // Provider-scoped via quirks (shouldDefaultClaudeToolType): only gateways that declare
  // requireClaudeToolType get the explicit type. Applying it unconditionally breaks
  // Claude-format endpoints that only accept the legacy typeless tool shape — DeepSeek's
  // Anthropic-compatible endpoint 400s with "unknown variant `custom`" (#3905).
  if (shouldDefaultClaudeToolType(provider, finalFormat, translatedBody.tools, PROVIDERS)) {
    translatedBody.tools = defaultClaudeToolType(translatedBody.tools);
  }

  // RTK: compress tool_result content. Skipped when already done pre-translate.
  const rtkStats = preTranslateRtk || compressMessages(translatedBody, tokenSaverEnabled && rtkEnabled);

  // Headroom: optional external proxy compression; fail open if proxy is absent.
  const headroomDiagnostics = {};
  const headroomStats = await compressWithHeadroom(translatedBody, { enabled: tokenSaverEnabled && headroomEnabled, url: headroomUrl, model: upstreamModel, format: finalFormat, compressUserMessages: headroomCompressUserMessages, timeoutMs: headroomTimeoutMs, diagnostics: headroomDiagnostics });
  const headroomLine = formatHeadroomLog(headroomStats);
  const headroomSizeLine = formatHeadroomSizeLog(headroomDiagnostics);
  if (headroomLine) {
    log?.info?.("HEADROOM", `${headroomLine}${headroomSizeLine ? ` | ${headroomSizeLine}` : ""}`);
    if (isHeadroomPhantomSavings(headroomStats, headroomDiagnostics)) {
      log?.warn?.("HEADROOM", `reported token delta, but messages and outbound JSON shrank <5% | ${formatHeadroomSizeLog(headroomDiagnostics)}`);
    }
  } else if (tokenSaverEnabled && headroomEnabled) log?.warn?.("HEADROOM", `skipped: ${headroomDiagnostics.reason || "compression unavailable"}${headroomDiagnostics.endpoint ? ` (${headroomDiagnostics.endpoint})` : ""}`);

  // Token-saver flags accumulator for the single "⚙" log line below.
  const xf = [];

  if (rtkStats?.hits?.length) xf.push(`RTK:${rtkStats.hits.length}`);

  // Caveman: inject terse-style system prompt
  if (tokenSaverEnabled && cavemanEnabled && cavemanLevel) {
    injectCaveman(translatedBody, finalFormat, cavemanLevel);
    xf.push(`CAVEMAN:${cavemanLevel}`);
  }

  // Ponytail: inject lazy-senior-dev system prompt
  if (tokenSaverEnabled && ponytailEnabled && ponytailLevel) {
    injectPonytail(translatedBody, finalFormat, ponytailLevel);
    xf.push(`PONYTAIL:${ponytailLevel}`);
  }

  // PXPIPE: image bulky context (Claude-format bodies only), last saver before dispatch
  let pxpipeSummary = null;
  if (pxpipeEnabled) {
    const pxpipeResult = await compressWithPxpipe(translatedBody, {
      enabled: true, format: finalFormat, model: upstreamModel,
      minChars: pxpipeMinChars, timeoutMs: pxpipeTimeoutMs, transform: pxpipeTransform,
    });
    pxpipeSummary = pxpipeResult.summary;
    if (pxpipeResult.body) translatedBody = pxpipeResult.body;
    if (pxpipeSummary?.applied) xf.push(`PXPIPE:${pxpipeSummary.imageCount}img`);
    try { onPxpipeEvent?.({ provider, model, connectionId, ...pxpipeSummary }); } catch { /* stats must not break requests */ }
  }

  if (xf.length && log?.line) log.line(reqTag, "⚙", xf.join(" · "));

  // Pin cache breakpoints to the final body — every saver above can reshape
  // system/tools/messages, and a stale anchor costs a full prefix rewrite.
  if (passthrough && clientTool === "claude") anchorClaudeCache(translatedBody);

  const executor = await getExecutor(provider);
  // Handle per-request agar request konkuren model/akun sama tidak saling
  // menghapus; fail-open — kegagalan tracking tidak boleh menggagalkan request.
  let pending = null;
  try { pending = trackPendingRequest(model, provider, connectionId, true); } catch { /* abaikan */ }
  const trackDone = () => { try { pending?.finish(); } catch { /* abaikan */ } };
  const trackFailed = () => { try { pending?.finish(true); } catch { /* abaikan */ } };
  const trackTouch = () => { try { pending?.touch(); } catch { /* abaikan */ } };
  if (!noLog) appendRequestLog({ model, provider, connectionId, status: "PENDING" }).catch(() => { });

  const msgCount = translatedBody.messages?.length || translatedBody.input?.length || translatedBody.contents?.length || translatedBody.request?.contents?.length || 0;
  log?.debug?.("REQUEST", `${providerLogLabel().toUpperCase()} | ${model} | ${msgCount} msgs`);

  const streamController = createStreamController({
    onDisconnect,
    onFinish: trackDone,
    onActivity: trackTouch,
    log, provider: providerLogLabel(), model, reqTag
  });

  const proxyOptions = {
    connectionProxyEnabled: credentials?.providerSpecificData?.connectionProxyEnabled === true,
    connectionProxyUrl: credentials?.providerSpecificData?.connectionProxyUrl || "",
    connectionNoProxy: credentials?.providerSpecificData?.connectionNoProxy || "",
    vercelRelayUrl: credentials?.providerSpecificData?.vercelRelayUrl || "",
    // Flag strict dari pool + id pool (untuk proxyIntended) + error config
    // (untuk fail-closed 500 + Console Log bila pool rusak/DB error).
    strictProxy: credentials?.providerSpecificData?.connectionProxyStrict === true,
    proxyPoolId: credentials?.providerSpecificData?.connectionProxyPoolId || "",
    proxyConfigError: credentials?.providerSpecificData?.connectionProxyConfigError || "",
  };

  if (proxyOptions.vercelRelayUrl) {
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    const poolId = credentials?.providerSpecificData?.connectionProxyPoolId || "none";
    log?.info?.("PROXY", `${providerLogLabel().toUpperCase()} | ${model} | conn=${connectionName} | pool=${poolId} | vercel-relay=${redactUrl(proxyOptions.vercelRelayUrl)}`);
  } else if (proxyOptions.connectionProxyEnabled && proxyOptions.connectionProxyUrl) {
    let maskedProxyUrl = proxyOptions.connectionProxyUrl;
    try {
      const parsed = new URL(proxyOptions.connectionProxyUrl);
      const host = parsed.hostname || "";
      const port = parsed.port ? `:${parsed.port}` : "";
      const protocol = parsed.protocol || "http:";
      maskedProxyUrl = `${protocol}//${host}${port}`;
    } catch {
      // Keep raw if URL parsing fails
    }

    const poolId = credentials?.providerSpecificData?.connectionProxyPoolId || "none";
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    log?.info?.("PROXY", `${providerLogLabel().toUpperCase()} | ${model} | conn=${connectionName} | pool=${poolId} | url=${maskedProxyUrl}`);
  }

  if (proxyOptions.connectionProxyEnabled && proxyOptions.connectionNoProxy) {
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    log?.debug?.("PROXY", `${providerLogLabel().toUpperCase()} | ${model} | conn=${connectionName} | no_proxy=${proxyOptions.connectionNoProxy}`);
  }

  // Execute request
  let providerResponse, providerUrl, providerHeaders, finalBody;
  // Most executors return their registry format. Cursor AgentService is an
  // exception: it is decoded by the executor into OpenAI-compatible output.
  let providerResponseFormat = targetFormat;
  try {
    const result = await executeUpstream(executor, {
      model,
      body: translatedBody,
      stream,
      clientRequestedStreaming,
      credentials,
      providerSessionId: sessionSeed,
      clientTool,
      signal: streamController.signal,
      log,
      proxyOptions,
      providerOverrides,
    }, upstreamDeadline, clientSignal);
    providerResponse = result.response;
    providerUrl = result.url;
    providerHeaders = result.headers;
    finalBody = result.transformedBody;
    providerResponseFormat = result.responseFormat || targetFormat;
    const renamedToolNames = takeRenamedToolNames(translatedBody);
    if (renamedToolNames?.size) {
      toolNameMap = new Map([...(toolNameMap || []), ...renamedToolNames]);
    }
    // Ide #8: redact value custom header di request log (jangan bocorkan secret).
    // Masking standar requestLogger memang dimatikan untuk testing, tapi custom
    // header tetap wajib di-redact karena value-nya bisa berisi API key.
    reqLogger.logTargetRequest(providerUrl, redactCustomHeaders(providerHeaders, credentials), finalBody);
  } catch (error) {
    if (clientSignal?.aborted) {
      trackDone();
      streamController.handleError(new DOMException("Request aborted", "AbortError"));
      return createErrorResult(HTTP_STATUS.CLIENT_CLOSED_REQUEST, "Request aborted");
    }
    if (upstreamDeadline && Date.now() >= upstreamDeadline) {
      trackDone();
      return createErrorResult(HTTP_STATUS.GATEWAY_TIMEOUT, "Upstream connection and fallback budget exhausted");
    }
    trackFailed();
    if (!noLog) appendRequestLog({ model, provider, connectionId, status: `FAILED ${isAbortError(error) ? 499 : HTTP_STATUS.BAD_GATEWAY}` }).catch(() => { });
    if (!noLog) saveRequestDetail(buildRequestDetail({
      provider, model, connectionId,
      latency: { ttft: 0, total: Date.now() - requestStartTime },
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
      request: extractRequestConfig(body, stream),
      providerRequest: translatedBody || null,
      response: { error: error.message || String(error), status: isAbortError(error) ? 499 : 502, thinking: null },
      pxpipe: pxpipeSummary,
      status: "error"
    })).catch(() => { });

    // Ide #7: simpan request upstream yang gagal ke replay buffer.
    // Fail-open: kegagalan capture tidak boleh mengganggu request.
    // Abort klien (499) bukan kegagalan upstream -> tidak di-capture.
    if (!noLog && !isAbortError(error)) {
      try {
        captureReplayEntry({
          provider, model, connectionId,
          method: "POST",
          url: providerUrl,
          status: HTTP_STATUS.BAD_GATEWAY,
          // Executor melempar = tidak ada respons dari upstream sama sekali
          // (network error, connect timeout, dsb.) → kesalahan di sisi gateway.
          errorOrigin: "gateway",
          latencyMs: Date.now() - requestStartTime,
          // Redact custom header ide #8 dulu (buffer juga me-redact header
          // standar sebagai lapis kedua).
          requestHeaders: redactCustomHeaders(providerHeaders, credentials),
          requestBody: translatedBody,
          error: error.message || String(error),
          // Redact nilai secret aktual bila muncul di free-text.
          secretValues: kumpulkanSecretValues(credentials),
        });
      } catch { /* abaikan: capture tidak boleh mengganggu request */ }
    }

    if (isAbortError(error)) {
      streamController.handleError(error);
      return createErrorResult(499, "Request aborted");
    }
    const errMsg = formatProviderError(error, provider, model, HTTP_STATUS.BAD_GATEWAY);
    if (log?.errorLine) {
      log.errorLine(reqTag, "✗", `ERROR 502 · ${providerLogLabel()}/${model} · ${Date.now() - requestStartTime}ms\n    ${errMsg}${error.stack ? `\n    ${error.stack}` : ""}`);
    }
    return createErrorResult(HTTP_STATUS.BAD_GATEWAY, errMsg);
  }

  // Handle 401/403 - try token refresh (skip for noAuth providers)
  if (!executor.noAuth && (providerResponse.status === HTTP_STATUS.UNAUTHORIZED || providerResponse.status === HTTP_STATUS.FORBIDDEN)) {
    // Intip dulu sinyal suspend (bounded, via clone agar body tetap bisa dibaca
    // parseUpstreamError nanti): akun yang jelas ter-suspend tidak perlu
    // membakar 3x refresh sia-sia — langsung ke auto-disable di bawah.
    let skipRefresh = false;
    try {
      const peekText = await bacaBodyTerbatas(providerResponse.clone());
      skipRefresh = isSuspensionSignal(providerResponse.status, peekText);
      if (skipRefresh && log?.warn) log.warn("TOKEN", `${providerLogLabel().toUpperCase()} | skip refresh: akun terdeteksi suspend`);
    } catch { /* abaikan — anggap bukan suspend, lanjut refresh normal */ }
    if (!skipRefresh) {
      try {
        // Mutate credentials after each successful refresh: rotating refresh_token
        // providers (xAI/grok-cli) issue a new RT on every refresh; without this,
        // refreshWithRetry's 2nd/3rd attempt reuses the already-consumed RT →
        // invalid_grant → auth_failed retryable=false.
        const newCredentials = await refreshWithRetry(async () => {
          const result = await executor.refreshCredentials(credentials, log);
          if (result?.refreshToken && result.refreshToken !== credentials.refreshToken) {
            if (result.accessToken) credentials.accessToken = result.accessToken;
            credentials.refreshToken = result.refreshToken;
          }
          return result;
        }, 3, log);
        if (newCredentials?.accessToken || newCredentials?.copilotToken) {
          if (log?.line) log.line(reqTag, "🔑", `TOKEN REFRESHED · ${providerLogLabel()}/${model}`);
          Object.assign(credentials, newCredentials);
          if (onCredentialsRefreshed) {
            try { await onCredentialsRefreshed(newCredentials); } catch (e) { log?.warn?.("TOKEN", `onCredentialsRefreshed failed: ${e.message}`); }
          }
          try {
            const retryResult = await executeUpstream(executor, {
              model,
              body: translatedBody,
              stream,
              clientRequestedStreaming,
              credentials,
              providerSessionId: sessionSeed,
              clientTool,
              signal: streamController.signal,
              log,
              proxyOptions,
              providerOverrides,
            }, upstreamDeadline, clientSignal);
            if (retryResult.response.ok) {
              providerResponse = retryResult.response;
              providerUrl = retryResult.url;
              providerResponseFormat = retryResult.responseFormat || targetFormat;
            }
          } catch { log?.warn?.("TOKEN", `${providerLogLabel().toUpperCase()} | retry after refresh failed`); }
        } else {
          log?.warn?.("TOKEN", `${providerLogLabel().toUpperCase()} | refresh failed`);
        }
      } catch (e) {
        log?.warn?.("TOKEN", `${provider.toUpperCase()} | refresh threw: ${e.message}`);
      }
    }
  }

  // Provider returned error
  if (!providerResponse.ok) {
    const { statusCode, message, resetsAtMs } = await parseUpstreamError(providerResponse, executor)
      .finally(trackFailed);
    if (!noLog) appendRequestLog({ model, provider, connectionId, status: `FAILED ${statusCode}` }).catch(() => { });
    if (!noLog) saveRequestDetail(buildRequestDetail({
      provider, model, connectionId,
      latency: { ttft: 0, total: Date.now() - requestStartTime },
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
      request: extractRequestConfig(body, stream),
      providerRequest: finalBody || translatedBody || null,
      response: { error: message, status: statusCode, thinking: null },
      pxpipe: pxpipeSummary,
      status: "error"
    })).catch(() => { });

    // Ide #7: simpan request upstream yang gagal ke replay buffer (fail-open).
    try {
      if (!noLog) captureReplayEntry({
        provider, model, connectionId,
        method: "POST",
        url: providerUrl,
        status: statusCode,
        // Upstream mengembalikan HTTP error (parseUpstreamError memakai
        // response.status asli) → kesalahan di sisi server provider.
        errorOrigin: "provider",
        latencyMs: Date.now() - requestStartTime,
        // Redact custom header ide #8 dulu (buffer juga me-redact header
        // standar sebagai lapis kedua).
        requestHeaders: redactCustomHeaders(providerHeaders, credentials),
        requestBody: translatedBody,
        responseText: message,
        error: message,
        // Redact nilai secret aktual bila muncul di free-text.
        secretValues: kumpulkanSecretValues(credentials),
      });
    } catch { /* abaikan: capture tidak boleh mengganggu request */ }

    const errMsg = formatProviderError(new Error(message), provider, model, statusCode);
    // Auto-disable: akun terdeteksi suspend oleh upstream (403/423 + "suspend").
    // Fail-open — tidak boleh mengganggu alur error normal.
    try {
      await autoDisableSuspendedAccount({
        connectionId, provider, model, status: statusCode, message, credentials, log,
      });
    } catch {
      // abaikan
    }
    if (log?.errorLine) {
      const urlStr = providerUrl ? `\n    URL: ${redactUrl(providerUrl)}` : "";
      log.errorLine(reqTag, "✗", `ERROR ${statusCode} · ${providerLogLabel()}/${model} · ${Date.now() - requestStartTime}ms${urlStr}\n    ${errMsg}`);
    }
    reqLogger.logError(new Error(message), finalBody || translatedBody);
    return createErrorResult(statusCode, errMsg, resetsAtMs, upstreamResponseHeaders(providerResponse.headers));
  }

  const sharedCtx = { provider, model, body, stream, translatedBody, finalBody, requestStartTime, connectionId, apiKey, clientRawRequest, onRequestSuccess, pxpipe: pxpipeSummary, reqTag, log, noLog };
  const appendLog = noLog ? () => {} : (extra) => appendRequestLog({ model, provider, connectionId, ...extra }).catch(() => { });
  trackTouch();

  // Provider forced streaming but client wants JSON. Wire Responses selalu
  // streaming ke upstream (openaiToOpenAIResponsesRequest mem-pin stream:true),
  // jadi klien OpenAI/native non-stream di belakang upstream Responses juga harus
  // lewat jalur ini — handleForcedSSEToJson mengembalikan null bila body bukan SSE.
  if (!clientRequestedStreaming && (providerRequiresStreaming || providerResponseFormat === FORMATS.OPENAI_RESPONSES)) {
    const result = await handleForcedSSEToJson({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, customToolNames, toolNameMap, trackDone, appendLog });
    if (result) { streamController.handleComplete(); return result; }
  }

  // True non-streaming response
  if (!stream) {
    const result = await handleNonStreamingResponse({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, reqLogger, toolNameMap, customToolNames, trackDone, appendLog });
    streamController.handleComplete();
    return result;
  }

  // Streaming response
  const { onStreamComplete, streamDetailId } = buildOnStreamComplete({ ...sharedCtx });
  try {
    return await handleStreamingResponse({
      ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, userAgent,
      reqLogger, toolNameMap, customToolNames, streamController, streamDetailId, credentials,
      onStreamComplete, onTerminal: trackDone,
    });
  } catch (error) {
    trackFailed();
    throw error;
  }
}

export function isTokenExpiringSoon(expiresAt, bufferMs = 5 * 60 * 1000) {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() - Date.now() < bufferMs;
}
