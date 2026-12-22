import { handleVideoCreate } from "@/sse/handlers/videoGeneration.js";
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

/** POST /v1/videos/extensions - async video extension (xAI Grok Imagine) */
export const POST = withBodyCap(async (request) => {
  return await handleVideoCreate(request, "extensions");
}, MAX_MEDIA_BODY_BYTES);
