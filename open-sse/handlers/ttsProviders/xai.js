import { Buffer } from "node:buffer";
import { HTTP_STATUS } from "../../config/runtimeConfig.js";
import { PROVIDER_MEDIA } from "../../providers/index.js";
import { createErrorResult } from "../../utils/error.js";
import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { parseModelVoice } from "./_base.js";

const { baseUrl, defaultModel, defaultVoice, models } = PROVIDER_MEDIA.xai.ttsConfig;
const AUDIO_TYPES = new Map([
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["pcm", "audio/pcm"],
  ["mulaw", "audio/basic"],
  ["ulaw", "audio/basic"],
  ["alaw", "audio/alaw"],
]);

export default {
  async synthesize(text, model, credentials, responseFormat, { language, options = {} } = {}) {
    if (!credentials?.apiKey) {
      return createErrorResult(HTTP_STATUS.UNAUTHORIZED, "API key Grok diperlukan untuk sintesis suara");
    }

    if (model !== defaultModel && !model?.startsWith(`${defaultModel}/`)) {
      return createErrorResult(HTTP_STATUS.BAD_REQUEST, "Model suara Grok tidak didukung");
    }
    const { voiceId } = parseModelVoice(model, defaultModel, defaultVoice, models);

    const {
      voice,
      voice_id,
      output_format,
      speed,
      optimize_streaming_latency,
      text_normalization,
      with_timestamps,
      replace,
    } = options;
    const codec = output_format?.codec ?? (responseFormat === "json" ? "mp3" : responseFormat);
    const audioType = AUDIO_TYPES.get(codec);
    if (!audioType) {
      return createErrorResult(HTTP_STATUS.BAD_REQUEST, "Format keluaran suara Grok tidak didukung");
    }

    const proxyOptions = credentials.providerSpecificData || {};
    // Field proxy lokal hasil resolve auth.js: connectionProxyStrict /
    // connectionProxyConfigError → nama yang dibaca proxyAwareFetch.
    const upstream = await proxyAwareFetch(baseUrl, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${credentials.apiKey}`,
      },
      body: JSON.stringify({
        text,
        voice_id: voice_id ?? voice ?? voiceId,
        language: language || "auto",
        output_format: { ...output_format, codec },
        speed,
        optimize_streaming_latency,
        text_normalization,
        with_timestamps,
        replace,
      }),
    }, {
      ...proxyOptions,
      proxyPoolId: proxyOptions.connectionProxyPoolId,
      strictProxy: proxyOptions.strictProxy ?? proxyOptions.connectionProxyStrict === true,
      proxyConfigError: proxyOptions.proxyConfigError || proxyOptions.connectionProxyConfigError || "",
    });

    if (!upstream.ok) {
      const error = await upstream.json().catch(() => null);
      const message = error?.error?.message ?? error?.message;
      return createErrorResult(
        upstream.status,
        typeof message === "string" ? message : "Sintesis suara Grok gagal"
      );
    }

    if (responseFormat === "json" && with_timestamps !== true) {
      const audio = Buffer.from(await upstream.arrayBuffer());
      return { base64: audio.toString("base64"), format: codec };
    }

    return {
      success: true,
      response: new Response(upstream.body, {
        headers: {
          "Content-Type": with_timestamps === true ? "application/json" : audioType,
          "Access-Control-Allow-Origin": "*",
        },
      }),
    };
  },
};
