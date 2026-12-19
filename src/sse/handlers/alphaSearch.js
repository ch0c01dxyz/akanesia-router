import { extractApiKey, isValidApiKey } from "../services/auth.js";
import { getSettings, getProviderConnections } from "@/lib/localDb";
import { AI_PROVIDERS } from "@/shared/constants/providers.js";
import { handleSearch } from "./search.js";
import { errorResponse } from "open-sse/utils/error.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import * as log from "../utils/logger.js";

// POST /v1/alpha/search — Codex standalone web-search adapter (OmniRoute
// ce22e1869f). Codex sends a "commands" envelope with no provider choice, so
// this picks the cheapest search provider that actually has an active
// connection (dedicated search APIs first, chat-based search last) and falls
// back to the no-auth SearXNG provider when none is configured. Every query
// is delegated to handleSearch, so gateway auth, per-key access control,
// combo handling and account fallback stay exactly the /v1/search behaviour.

const RESPONSE_LENGTH_MAX_RESULTS = { short: 3, medium: 5, long: 10 };
const UNSUPPORTED_COMMAND_KEYS = ["open", "click", "find", "screenshot"];
const MAX_QUERIES = 10;

// Recency (days) → the shared time_range vocabulary of /v1/search.
function recencyToTimeRange(recency) {
  if (typeof recency !== "number" || !Number.isFinite(recency) || recency <= 0) return undefined;
  if (recency <= 1) return "day";
  if (recency <= 7) return "week";
  if (recency <= 31) return "month";
  return "year";
}

async function candidateProviders(explicitProvider) {
  if (explicitProvider) return [explicitProvider];
  let connected = new Set();
  try {
    const connections = await getProviderConnections({ isActive: true });
    connected = new Set(connections.map((c) => c.provider));
  } catch {
    // DB unreadable → only the no-auth fallback below remains.
  }
  const capable = Object.values(AI_PROVIDERS)
    .filter((p) => (p.searchConfig || p.searchViaChat) && !p.noAuth)
    .filter((p) => connected.has(p.id) || (p.credentialFallback && connected.has(p.credentialFallback)))
    .sort((a, b) => (a.searchConfig?.costPerQuery ?? Infinity) - (b.searchConfig?.costPerQuery ?? Infinity));
  if (capable.length) return capable.map((p) => p.id);
  // Last resort: free no-auth search, mirroring OmniRoute's duckduckgo-free.
  return AI_PROVIDERS.searxng ? ["searxng"] : [];
}

function searchRequest(request, provider, item, maxResults) {
  return new Request(new URL("/v1/search", request.url), {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify({
      provider,
      query: item.q,
      max_results: maxResults,
      search_type: "web",
      time_range: recencyToTimeRange(item.recency),
      domain_filter: Array.isArray(item.domains) && item.domains.length ? item.domains : undefined,
    }),
    signal: request.signal,
  });
}

export async function handleAlphaSearch(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid JSON body");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid JSON body");
  }

  // Auth first (handleSearch re-checks per query): never read the connection
  // list or touch a provider for an unauthenticated caller.
  const settings = await getSettings();
  if (settings.requireApiKey) {
    const apiKey = extractApiKey(request);
    if (!apiKey) return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Missing API key");
    if (!(await isValidApiKey(apiKey))) return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Invalid API key");
  }

  const commands = (body.commands && typeof body.commands === "object") ? body.commands : {};
  for (const key of UNSUPPORTED_COMMAND_KEYS) {
    if (Array.isArray(commands[key]) && commands[key].length > 0) {
      return errorResponse(HTTP_STATUS.BAD_REQUEST, `Unsupported operation for /v1/alpha/search: ${key}`);
    }
  }
  const queries = commands.search_query;
  if (!Array.isArray(queries) || queries.length === 0) {
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "commands.search_query must contain at least one query");
  }
  if (queries.length > MAX_QUERIES) {
    return errorResponse(HTTP_STATUS.BAD_REQUEST, `commands.search_query must contain at most ${MAX_QUERIES} queries`);
  }
  for (const item of queries) {
    if (!item || typeof item.q !== "string" || !item.q.trim()) {
      return errorResponse(HTTP_STATUS.BAD_REQUEST, "commands.search_query[].q is required");
    }
    if (item.domains !== undefined
      && (!Array.isArray(item.domains) || item.domains.some((d) => typeof d !== "string" || !d.trim()))) {
      return errorResponse(HTTP_STATUS.BAD_REQUEST, "commands.search_query[].domains must be an array of strings");
    }
  }
  const responseLength = body.response_length ?? "medium";
  if (!(responseLength in RESPONSE_LENGTH_MAX_RESULTS)) {
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "response_length must be one of: short, medium, long");
  }
  const maxResults = RESPONSE_LENGTH_MAX_RESULTS[responseLength];
  const explicitProvider = typeof body.provider === "string" && body.provider.trim()
    ? body.provider.trim() : null;

  const candidates = await candidateProviders(explicitProvider);
  if (!candidates.length) {
    return errorResponse(HTTP_STATUS.BAD_REQUEST,
      "No credentials configured for any search provider. Add an API key for a search provider in the dashboard.");
  }

  log.request("POST", `/v1/alpha/search | ${queries.length} quer${queries.length === 1 ? "y" : "ies"}`);

  // First query selects the provider: walk candidates until one succeeds
  // (403 = restricted key may not use it, 400 = no credentials, upstream
  // errors fall through to the next configured provider). The rest of the
  // batch sticks to the winner, like OmniRoute's single-provider batch.
  const results = [];
  let queriesUsed = 0;
  let searchCostUsd = 0;
  let provider = null;
  let lastErrorResponse = null;

  for (const item of queries) {
    const attempts = provider ? [provider] : candidates;
    let data = null;
    for (const candidate of attempts) {
      const res = await handleSearch(searchRequest(request, candidate, item, maxResults));
      if (res.ok) {
        data = await res.json().catch(() => null);
        if (data && Array.isArray(data.results)) {
          provider = candidate;
          break;
        }
        lastErrorResponse = errorResponse(HTTP_STATUS.BAD_GATEWAY, "Search provider returned an invalid response");
        continue;
      }
      lastErrorResponse = res;
      // Auth failures are caller problems, not provider problems: stop.
      if (res.status === HTTP_STATUS.UNAUTHORIZED) return res;
    }
    if (!data) return lastErrorResponse
      || errorResponse(HTTP_STATUS.BAD_GATEWAY, "Search failed");
    queriesUsed += data.usage?.queries_used || 1;
    searchCostUsd += data.usage?.search_cost_usd || 0;
    for (const r of data.results) {
      results.push({ title: r.title || "", url: r.url || "", snippet: r.snippet || "" });
    }
  }

  return new Response(JSON.stringify({
    encrypted_output: null,
    output: results.map((r) => `${r.title} — ${r.url} — ${r.snippet}`).join("\n"),
    results,
    usage: { queries_used: queriesUsed, search_cost_usd: searchCostUsd },
  }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
}
