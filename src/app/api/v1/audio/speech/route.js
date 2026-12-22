import { handleTts } from "@/sse/handlers/tts.js";
import { withBodyCap, MAX_MEDIA_BODY_BYTES } from "../../_shared/bodyCap.js";

export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

/** POST /v1/audio/speech - OpenAI-compatible TTS endpoint */
export const POST = withBodyCap(async (request) => {
  return await handleTts(request);
}, MAX_MEDIA_BODY_BYTES);
