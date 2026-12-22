import { handleEmbeddings } from "@/sse/handlers/embeddings.js";
import { withBodyCap, MAX_JSON_BODY_BYTES } from "../_shared/bodyCap.js";

/**
 * Handle CORS preflight
 */
export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "*"
    }
  });
}

/**
 * POST /v1/embeddings - OpenAI-compatible embeddings endpoint
 */
export const POST = withBodyCap(async (request) => {
  return await handleEmbeddings(request);
}, MAX_JSON_BODY_BYTES);
