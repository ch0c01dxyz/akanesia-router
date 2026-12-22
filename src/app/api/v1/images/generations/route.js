import { handleImageGeneration } from "@/sse/handlers/imageGeneration.js";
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

/** POST /v1/images/generations - OpenAI-compatible image generation endpoint */
export const POST = withBodyCap(async (request) => {
  return await handleImageGeneration(request);
}, MAX_MEDIA_BODY_BYTES);
