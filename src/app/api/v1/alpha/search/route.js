import { handleAlphaSearch } from "@/sse/handlers/alphaSearch.js";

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
 * POST /v1/alpha/search - Codex native (standalone) web search endpoint
 */
export async function POST(request) {
  return await handleAlphaSearch(request);
}
