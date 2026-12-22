import { handleStt } from "@/sse/handlers/stt.js";
import { withBodyCap, MAX_MEDIA_BODY_BYTES } from "../../_shared/bodyCap.js";

// Allow large audio uploads — 5min for processing large files
export const maxDuration = 300;

export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

/** POST /v1/audio/transcriptions - OpenAI Whisper compatible STT */
export const POST = withBodyCap(async (request) => {
  return await handleStt(request);
}, MAX_MEDIA_BODY_BYTES);
