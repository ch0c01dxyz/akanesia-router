import { PROVIDER_MODELS, PROVIDER_ID_TO_ALIAS, getModelKind } from "@/shared/constants/models";
import {
  ALIAS_TO_ID,
  AI_PROVIDERS,
  FREE_PROVIDERS,
  getProviderAlias,
  isAnthropicCompatibleProvider,
  isOpenAICompatibleProvider,
} from "@/shared/constants/providers";
import { getProviderConnections, getCombos, getCustomModels, getModelAliases, getSettings } from "@/lib/localDb";
import { filterModelsByVisibility } from "@/lib/modelVisibility.js";
import { getKeyAccessContext, filterModelsListForKey } from "@/sse/services/keyAccess.js";
import { getDisabledModels } from "@/lib/disabledModelsDb";
import { resolveKiroModels } from "open-sse/services/kiroModels.js";
import { resolveKimchiModels } from "open-sse/services/kimchiModels.js";
import { resolveQoderModels, routableQoderModels } from "open-sse/services/qoderModels.js";
import { resolveCopilotModels } from "open-sse/services/copilotModels.js";
import { resolveClinepassModels, resolveClineModels } from "open-sse/services/clinepassModels.js";
import { resolveGrokCliModels } from "open-sse/services/grokCliModels.js";
import { resolveCursorModels } from "open-sse/services/cursorModels.js";
import { resolveZedModels } from "open-sse/shared/zedAuth.js";
import { resolveCommandCodeModels } from "open-sse/services/commandcodeModels.js";
import { resolveMiniMaxModels } from "open-sse/services/minimaxModels.js";
import { updateProviderCredentials } from "@/sse/services/tokenRefresh";
import { isReservedProviderPrefix } from "@/sse/services/model.js";
import { koneksiPunyaKredensial, cariKoneksiBerkredensial, ROUTE_MASKING_OWNED_BY, ROUTE_MASK_NAME_REGEX } from "@/lib/routeMasking.js";
import { getOrBuildModelsCache, invalidateModelsCache } from "@/lib/modelsCache.js";
export { invalidateModelsCache };
import { fetchCompatibleModels } from "@/lib/compatibleModelsFetch.js";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { capabilitiesFromServiceKind, getCapabilitiesForModel, aggregateComboCapabilities } from "open-sse/providers/capabilities.js";
import { getThinkingLevels } from "open-sse/providers/thinkingLevels.js";
import { getAzureDeploymentPool } from "open-sse/providers/azureDeployment.js";
import { collapseProviderPrefix } from "@/lib/modelIdPrefix.js";
import { mapPool } from "@/lib/mapPool.js";

// Qoder shares one live resolver across intl (qoder) and CN (qoder-cn); the
// credentials carry the provider id so qoderModels picks the right region's
// catalog endpoint.
async function resolveQoderLiveModels(conn, provider) {
  const result = await resolveQoderModels({
    provider,
    accessToken: conn.accessToken,
    // PAT (pt-...) connections keep the token in apiKey; without it the live
    // catalog silently fails and /v1/models falls back to the static list.
    apiKey: conn.apiKey,
    refreshToken: conn.refreshToken,
    email: conn.email,
    displayName: conn.displayName,
    providerSpecificData: conn.providerSpecificData || {}
  });
  // Visible + hidden (enable:false) catalog keys — chat routes all of them.
  const models = routableQoderModels(result);
  if (!models.length) return null;
  return { models: models.map((m) => ({ id: m.id, name: m.name })) };
}

// Seat combo memakai alias UI; registry model juga punya alias transport.
// Override capability dan limit katalog di-key berdasarkan provider id.
const ALIAS_TO_PROVIDER_ID = {
  ...Object.fromEntries(
    Object.entries(PROVIDER_ID_TO_ALIAS).map(([id, alias]) => [alias, id])
  ),
  ...ALIAS_TO_ID,
};

function comboSeatCapabilities(seat) {
  const slash = seat.indexOf("/");
  if (slash <= 0) return null;
  const alias = seat.slice(0, slash);
  // Seat thinking override "model(max)" — strip sebelum lookup agar entri
  // capabilities eksak ketemu (getCapabilitiesForModel tidak men-strip;
  // "claude-haiku-5-5(max)" jatuh ke fallback generik 200k, bukan 1M).
  const model = seat.slice(slash + 1).replace(/\([^()]+\)\s*$/, "").trim();
  return getCapabilitiesForModel(ALIAS_TO_PROVIDER_ID[alias] || alias, model);
}

// Per-provider live model resolvers. Each receives a connection record and
// returns { models: [{ id, name? }, ...] } | null on failure.
// Adding a provider here makes /v1/models prefer the live catalog for it.
const LIVE_MODEL_RESOLVERS = {
  minimax: (conn) => resolveMiniMaxModels(conn),
  kiro: async (conn) => {
    const result = await resolveKiroModels({
      connectionId: conn.id,
      accessToken: conn.accessToken,
      refreshToken: conn.refreshToken,
      providerSpecificData: conn.providerSpecificData || {}
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  qoder: async (conn) => resolveQoderLiveModels(conn, "qoder"),
  "qoder-cn": async (conn) => resolveQoderLiveModels(conn, "qoder-cn"),
  kimchi: async (conn) => {
    const result = await resolveKimchiModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
      providerSpecificData: conn.providerSpecificData || {}
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  github: async (conn) => {
    const result = await resolveCopilotModels({
      accessToken: conn.accessToken,
      refreshToken: conn.refreshToken,
      providerSpecificData: conn.providerSpecificData || {}
    }, {
      log: console,
      onCredentialsRefreshed: async (refreshed) => {
        await updateProviderCredentials(conn.id, {
          copilotToken: refreshed.copilotToken,
          copilotTokenExpiresAt: refreshed.copilotTokenExpiresAt,
          existingProviderSpecificData: conn.providerSpecificData || {},
        });
      },
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  clinepass: async (conn) => {
    const result = await resolveClinepassModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  cline: async (conn) => {
    const result = await resolveClineModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  "grok-cli": async (conn) => {
    const proxy = await resolveConnectionProxyConfig(conn.providerSpecificData || {});
    const result = await resolveGrokCliModels({
      ...conn,
      connectionId: conn.id,
    }, {
      log: console,
      proxyOptions: {
        connectionProxyEnabled: proxy.connectionProxyEnabled === true,
        connectionProxyUrl: proxy.connectionProxyUrl || "",
        connectionNoProxy: proxy.connectionNoProxy || "",
        vercelRelayUrl: proxy.vercelRelayUrl || "",
        strictProxy: proxy.strictProxy === true,
      },
      onCredentialsRefreshed: async (refreshed) => {
        await updateProviderCredentials(conn.id, {
          ...refreshed,
          existingProviderSpecificData: conn.providerSpecificData || {},
        });
      },
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  cursor: async (conn) => {
    const result = await resolveCursorModels({
      accessToken: conn.accessToken,
      providerSpecificData: conn.providerSpecificData || {},
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  zed: async (conn) => {
    const result = await resolveZedModels({
      accessToken: conn.accessToken,
      providerSpecificData: conn.providerSpecificData || {},
    });
    if (!result?.models?.length) return null;
    return {
      models: result.models
        .filter((m) => !m.isDisabled)
        .map((m) => ({
          id: m.id,
          name: m.name,
          capabilities: m.supportsTools ? { tools: true } : undefined,
        })),
    };
  },
  // CommandCode's catalog is public and account-independent, so no per-connection
  // credentials are needed — the connection only has to exist and be active.
  commandcode: async () => {
    const result = await resolveCommandCodeModels();
    if (!result?.models?.length) return null;
    return { models: result.models.map(({ id, name }) => ({ id, name })) };
  },
};

// Header sent by fetchCompatibleModelIds to detect cross-instance /models fetches
// and break recursive loops between 9router instances connected to each other.
const INTERNAL_MODELS_FETCH_HEADER = "x-9r-internal-models-fetch";

// Provider yang TIDAK pernah dapat capabilities.effort_tiers dari /v1/models:
// mereka punya mekanisme suffix -{effort} sendiri (codex/glm/kimi, lihat
// referensi OmniRoute — glm-cn varian endpoint z.ai yang sama ikut di sini).
const EFFORT_TIERS_EXCLUDED_PROVIDERS = new Set(["codex", "glm", "glm-cn", "kimi"]);

// LLM kind sentinel — combos/models with no explicit kind default to LLM
const LLM_KIND = "llm";

// Map per-model `type` field (in PROVIDER_MODELS) to service kind.
// Models without `type` are treated as LLM.
const MODEL_TYPE_TO_KIND = {
  image: "image",
  tts: "tts",
  embedding: "embedding",
  stt: "stt",
  imageToText: "imageToText",
  video: "video",
};

function modelKind(model) {
  const k = model?.kind || model?.type;
  if (!k) return LLM_KIND;
  return MODEL_TYPE_TO_KIND[k] || LLM_KIND;
}

// For dynamic/unknown model IDs (compatible providers, alias map, custom models)
// fall back to provider-level kind matching when per-model type is unavailable.
function inferKindFromUnknownModelId(modelId) {
  const lower = String(modelId).toLowerCase();
  if (/embed/.test(lower)) return "embedding";
  if (/tts|speech|audio|voice/.test(lower)) return "tts";
  if (/image|imagen|dall-?e|flux|sdxl|sd-|stable-diffusion/.test(lower)) return "image";
  return LLM_KIND;
}

async function fetchCompatibleModelIds(connection) {
  if (!connection?.apiKey) return [];
  // Fetch mentah di src/lib/compatibleModelsFetch.js (satu-satunya tempat).
  const r = await fetchCompatibleModels({
    provider: connection.provider,
    baseUrl: connection.providerSpecificData?.baseUrl,
    apiKey: connection.apiKey,
    extraHeaders: { [INTERNAL_MODELS_FETCH_HEADER]: "1" },
    timeoutMs: 5000,
  });
  return r.ok ? r.models : [];
}

// Koneksi dianggap punya kredensial bila salah satu field kredensial
// (apiKey / accessToken / refreshToken) terisi. Cookie provider menyimpan
// cookie di apiKey. Provider lokal (ollama-local) dan authType tanpa
// koneksiPunyaKredensial kini tinggal di @/lib/routeMasking.js agar dipakai
// bersama oleh /v1/models dan validasi Route-Masking (/api/models/alias).
// Aturan: koneksi tanpa apiKey/accessToken/refreshToken disembunyikan,
// kecuali authType none/free/optional dan ollama-local.

// Provider matches kindFilter when its serviceKinds intersect the requested kinds.
// LLM is the default kind for providers missing serviceKinds.
function providerMatchesKinds(providerId, kindFilter) {
  const provider = AI_PROVIDERS[providerId];
  const kinds = Array.isArray(provider?.serviceKinds) && provider.serviceKinds.length > 0
    ? provider.serviceKinds
    : [LLM_KIND];
  return kindFilter.some((k) => kinds.includes(k));
}

// Combo matches kindFilter when its `kind` field is in the list.
// Combos with no kind are treated as LLM.
function comboMatchesKinds(combo, kindFilter) {
  const kind = combo?.kind || LLM_KIND;
  return kindFilter.includes(kind);
}

// Nama combo bersarang adalah seat yang valid — model selector mengeksposnya dan
// routing chat me-resolve-nya rekursif — tapi seat tanpa slash diperlakukan sebagai
// model literal dan mempublikasikan floor 200k. Expand nama bersarang (dijaga dari
// cycle) agar window yang dipublikasikan adalah nilai min sebenarnya di seluruh rantai.
function comboSeatLimits(combo, combosByName, visiting = new Set()) {
  const name = typeof combo?.name === "string" ? combo.name : null;
  if (name) {
    if (visiting.has(name)) return { contextWindow: undefined, maxOutput: undefined };
    visiting.add(name);
  }

  let contextWindow = Infinity;
  let maxOutput = Infinity;
  try {
    for (const seat of Array.isArray(combo?.models) ? combo.models : []) {
      if (typeof seat !== "string") continue;
      const slash = seat.indexOf("/");
      if (slash <= 0) {
        const nested = combosByName.get(seat);
        if (nested) {
          const nestedLimits = comboSeatLimits(nested, combosByName, visiting);
          if (Number.isFinite(nestedLimits.contextWindow)) contextWindow = Math.min(contextWindow, nestedLimits.contextWindow);
          if (Number.isFinite(nestedLimits.maxOutput)) maxOutput = Math.min(maxOutput, nestedLimits.maxOutput);
          continue;
        }
      }
      const caps = comboSeatCapabilities(seat) || getCapabilitiesForModel(null, seat.replace(/\([^()]+\)\s*$/, "").trim());
      if (Number.isFinite(caps?.contextWindow)) contextWindow = Math.min(contextWindow, caps.contextWindow);
      if (Number.isFinite(caps?.maxOutput)) maxOutput = Math.min(maxOutput, caps.maxOutput);
    }
  } finally {
    if (name) visiting.delete(name);
  }

  return {
    contextWindow: Number.isFinite(contextWindow) ? contextWindow : undefined,
    maxOutput: Number.isFinite(maxOutput) ? maxOutput : undefined,
  };
}

/**
 * Build OpenAI-format models list filtered by service kinds.
 * @param {string[]} kindFilter - List of service kinds to include (e.g. ["llm"], ["webSearch","webFetch"]).
 */
// Cache singkat hasil buildModelsList (temuan pengujian 2026-09-30):
// membangun katalog full (5 query DB berurutan + iterasi 320 provider)
// butuh ~0,5–1 dtk — terlalu mahal untuk setiap request, termasuk lookup
// satu model di [...model]/route.js yang berujung 404. TTL 30 dtk:
// klien OpenAI umumnya me-cache /v1/models sendiri, jadi staleness
// singkat dapat diterima.
export async function buildModelsList(kindFilter, options = {}) {
  const skipDynamicFetch = options.skipDynamicFetch === true;
  return getOrBuildModelsCache(kindFilter, skipDynamicFetch,
    () => buildModelsListUncached(kindFilter, options));
}

async function buildModelsListUncached(kindFilter, options = {}) {
  // When this header is present, the /v1/models request came from another
  // 9router instance's fetchCompatibleModelIds — skip dynamic fetch to break
  // cross-instance recursive loops.
  const skipDynamicFetch = options.skipDynamicFetch === true;
  let connections = [];
  try {
    connections = await getProviderConnections();
    // Hanya koneksi aktif yang benar-benar punya kredensial yang bisa
    // dipakai — tanpa API key/token, modelnya tidak bisa di-chat.
    connections = connections.filter(c => c.isActive !== false && koneksiPunyaKredensial(c));
  } catch (e) {
    console.log("Could not fetch providers, returning all models");
  }

  let combos = [];
  try {
    combos = await getCombos();
  } catch (e) {
    console.log("Could not fetch combos");
  }

  let customModels = [];
  try {
    customModels = await getCustomModels();
  } catch (e) {
    console.log("Could not fetch custom models");
  }

  // Aliases owning a user-declared custom model of a requested kind. A
  // dynamic compatible provider has no registry serviceKinds, so the
  // provider-level kind gate below would skip it even for kinds the user
  // explicitly pinned (e.g. image models added from the Text to Image page).
  const customKindProviders = new Set();
  for (const m of customModels) {
    if (!m?.providerAlias) continue;
    const kind = getModelKind(m) || LLM_KIND;
    if (kindFilter.includes(kind)) customKindProviders.add(m.providerAlias);
  }

  let modelAliases = {};
  try {
    modelAliases = await getModelAliases();
  } catch (e) {
    console.log("Could not fetch model aliases");
  }

  let disabledByAlias = {};
  try {
    disabledByAlias = await getDisabledModels();
  } catch (e) {
    console.log("Could not fetch disabled models");
  }
  const isDisabled = (alias, modelId) => Array.isArray(disabledByAlias[alias]) && disabledByAlias[alias].includes(modelId);

  const activeConnectionByProvider = new Map();
  for (const conn of connections) {
    if (!activeConnectionByProvider.has(conn.provider)) {
      activeConnectionByProvider.set(conn.provider, conn);
    }
  }

  // Include no-auth free providers (e.g. opencode) so their models are exposed in /v1/models
  for (const [id, provider] of Object.entries(FREE_PROVIDERS || {})) {
    if (provider?.noAuth && !activeConnectionByProvider.has(id)) {
      activeConnectionByProvider.set(id, {
        id: "noauth",
        provider: id,
        isActive: true,
      });
    }
  }

  const models = [];
  const combosByName = new Map(
    combos.filter((c) => typeof c?.name === "string").map((c) => [c.name, c]),
  );

  // Lookup map so aggregateComboCapabilities can recursively resolve nested combos
  const comboByName = Object.fromEntries(combos.map((c) => [c.name, c.models]));

  // Combos first (filtered by kind). Web combos expose `kind` so AI knows search vs fetch.
  for (const combo of combos) {
    if (!comboMatchesKinds(combo, kindFilter)) continue;
    const entry = {
      id: combo.name,
      object: "model",
      owned_by: "combo",
      name: combo.name,
    };
    if (combo.kind === "webSearch" || combo.kind === "webFetch") {
      entry.kind = combo.kind;
    } else {
      const comboCaps = aggregateComboCapabilities(combo.models, comboByName, comboSeatCapabilities);
      if (comboCaps) entry.capabilities = comboCaps;
      // Seat mana pun bisa melayani request, jadi satu-satunya window yang bisa
      // dijanjikan combo adalah yang terkecil. Entri combo adalah satu-satunya model
      // di endpoint ini yang tidak mempublikasikan limit sama sekali, sehingga klien
      // menebak dari nama — dan tebakannya ketinggian.
      const { contextWindow, maxOutput } = comboSeatLimits(combo, combosByName);
      if (Number.isFinite(contextWindow)) entry.context_length = contextWindow;
      if (Number.isFinite(maxOutput)) entry.max_completion_tokens = maxOutput;
    }
    models.push(entry);
  }

  if (connections.length === 0) {
    // DB unavailable -> return static models, filtered by per-model kind
    for (const [alias, providerModels] of Object.entries(PROVIDER_MODELS)) {
      const providerId = ALIAS_TO_PROVIDER_ID[alias] || alias;
      if (!providerMatchesKinds(providerId, kindFilter)) continue;
      for (const model of providerModels) {
        if (!kindFilter.includes(modelKind(model))) continue;
        if (isDisabled(alias, model.id) || isDisabled(providerId, model.id)) continue;
        const entry = {
          id: `${alias}/${model.id}`,
          object: "model",
          owned_by: alias,
          name: model.name || model.id,
          capabilities: getCapabilitiesForModel(alias, model.id),
        };
        // Label (no-auth) pada model provider free tanpa kredensial agar user tidak bingung.
        if (FREE_PROVIDERS[providerId]?.noAuth) entry.name = `${model.name || model.id} (no-auth)`;
        models.push(entry);
      }
    }

    for (const customModel of customModels) {
      if (!customModel?.id) continue;
      // Samakan dengan cabang berkoneksi: filter per-kind via getModelKind
      // (dulu custom model non-llm hilang dari /v1/models/{kind} saat nol
      // koneksi). imageToText tetap masuk daftar llm (chat berkemampuan vision).
      const kind = getModelKind(customModel) || LLM_KIND;
      const allowAsLlm = kind === "imageToText" && kindFilter.includes(LLM_KIND);
      if (!kindFilter.includes(kind) && !allowAsLlm) continue;
      const providerAlias = customModel.providerAlias;
      if (!providerAlias) continue;

      const modelId = String(customModel.id).trim();
      if (!modelId) continue;

      models.push({
        id: `${providerAlias}/${modelId}`,
        object: "model",
        owned_by: providerAlias,
        name: modelId,
      });
    }
  } else {
    const compatibleCatalogs = new Map();
    if (!skipDynamicFetch) {
      const dynamicConnections = [...activeConnectionByProvider.values()].filter(conn =>
        (isOpenAICompatibleProvider(conn.provider) || isAnthropicCompatibleProvider(conn.provider))
        && !isReservedProviderPrefix(conn.providerSpecificData?.prefix)
        && (providerMatchesKinds(conn.provider, kindFilter)
          || [conn.provider, conn.providerSpecificData?.prefix, getProviderAlias(conn.provider)]
            .some(alias => customKindProviders.has(alias)))
        && !conn.providerSpecificData?.enabledModels?.length
      );
      await mapPool(dynamicConnections, 8, async conn => {
        compatibleCatalogs.set(conn.provider, await fetchCompatibleModelIds(conn));
      });
    }
    for (const [providerId, conn] of activeConnectionByProvider.entries()) {
      if (!providerMatchesKinds(providerId, kindFilter)) {
        // Still enter when the user pinned custom models of a requested
        // kind for this provider — the per-model kind filter further down
        // stays strict, so nothing of a wrong kind can leak through.
        const staticAliasPeek = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
        const outputAliasPeek = (
          conn?.providerSpecificData?.prefix || getProviderAlias(providerId) || staticAliasPeek
        ).trim();
        if (!customKindProviders.has(providerId)
          && !customKindProviders.has(staticAliasPeek)
          && !customKindProviders.has(outputAliasPeek)) continue;
      }

      // Prefix node kustom yang bertabrakan dengan id/alias provider bawaan
      // tidak bisa di-routing oleh chat (getModelInfo memprioritaskan
      // provider bawaan) — modelnya tampil di list tetapi gagal dipakai
      // dengan "No active credentials". Lewati agar /v1/models hanya
      // menampilkan model yang benar-benar punya koneksi aktif.
      if (isReservedProviderPrefix(conn?.providerSpecificData?.prefix)) continue;

      const staticAlias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
      const outputAlias = (
        conn?.providerSpecificData?.prefix
        || getProviderAlias(providerId)
        || staticAlias
      ).trim();
      const providerModels = PROVIDER_MODELS[staticAlias] || [];
      let enabledModels = conn?.providerSpecificData?.enabledModels;
      if (providerId === "azure") {
        const pooledModels = connections.filter((connection) => connection.provider === providerId)
          .flatMap((connection) => getAzureDeploymentPool(connection.providerSpecificData));
        enabledModels = [...(Array.isArray(enabledModels) ? enabledModels : []), ...pooledModels];
      }
      const hasExplicitEnabledModels =
        Array.isArray(enabledModels) && enabledModels.length > 0;
      const isCompatibleProvider =
        isOpenAICompatibleProvider(providerId) || isAnthropicCompatibleProvider(providerId);

      // Build kind lookup for static models so we can filter even when only IDs are exposed
      const staticModelKindById = new Map(
        providerModels.map((m) => [m.id, modelKind(m)])
      );
      let liveModelKindById = new Map();
      let liveCapabilitiesById = new Map();
      let liveNameById = new Map();

      let rawModelIds = hasExplicitEnabledModels
        ? Array.from(
            new Set(
              enabledModels.filter(
                (modelId) => typeof modelId === "string" && modelId.trim() !== "",
              ),
            ),
          )
        : providerModels.map((model) => model.id);

      if (isCompatibleProvider && rawModelIds.length === 0 && !skipDynamicFetch) {
        rawModelIds = compatibleCatalogs.get(providerId) || [];
      }

      // Config-driven live catalog override (e.g. Kiro returns dynamic
      // -thinking/-agentic variants per account). On failure, fall back to
      // whatever rawModelIds already holds.
      const liveResolver = LIVE_MODEL_RESOLVERS[providerId];
      if (liveResolver && !hasExplicitEnabledModels) {
        try {
          const live = await liveResolver(conn);
          if (live?.models?.length) {
            rawModelIds = live.models.map((m) => m.id);
            liveModelKindById = new Map(
              live.models
                .filter((m) => m?.id)
                .map((m) => [m.id, modelKind(m)])
            );
            liveCapabilitiesById = new Map(
              live.models
                .filter((m) => m?.id && m.capabilities)
                .map((m) => [m.id, m.capabilities])
            );
            liveNameById = new Map(
              live.models
                .filter((m) => m?.id && m?.name)
                .map((m) => [m.id, m.name])
            );
          }
        } catch (err) {
          console.log(`Live model fetch failed for ${providerId}: ${err?.message || err}`);
        }
      }

      const modelIds = rawModelIds
        .map((modelId) => {
          if (modelId.startsWith(`${outputAlias}/`)) {
            modelId = modelId.slice(outputAlias.length + 1);
          } else if (modelId.startsWith(`${staticAlias}/`)) {
            modelId = modelId.slice(staticAlias.length + 1);
          } else if (modelId.startsWith(`${providerId}/`)) {
            modelId = modelId.slice(providerId.length + 1);
          }
          // Compatible nodes only: collapse a stack of the node's own
          // prefixes pasted from a prefixed listing (prefix/prefix/model),
          // so the catalog never publishes a stacked id. Canonical
          // providers keep the single-strip behavior above untouched.
          return isCompatibleProvider
            ? collapseProviderPrefix(modelId, [outputAlias, staticAlias, providerId])
            : modelId;
        })
        .filter((modelId) => typeof modelId === "string" && modelId.trim() !== "");

      const customModelKindById = new Map();
      const customModelIds = customModels
        .filter((m) => {
          if (!m?.id) return false;
          const kind = getModelKind(m) || LLM_KIND;
          // imageToText custom models are vision-capable chat models: expose them
          // both in the default LLM list and in /v1/models/image-to-text.
          if (!kindFilter.includes(kind) && !(kind === "imageToText" && kindFilter.includes(LLM_KIND))) return false;
          const alias = m.providerAlias;
          return alias === staticAlias || alias === outputAlias || alias === providerId;
        })
        .map((m) => {
          let modelId = String(m.id).trim();
          // Same stack collapse as raw ids, scoped to compatible nodes:
          // a stored custom id may already carry the node's prefix.
          if (modelId && isCompatibleProvider) {
            modelId = collapseProviderPrefix(modelId, [outputAlias, staticAlias, providerId]);
          }
          if (modelId) customModelKindById.set(modelId, getModelKind(m) || LLM_KIND);
          return modelId;
        })
        .filter((modelId) => modelId !== "");

      const aliasModelIds = Object.values(modelAliases || {})
        .filter((fullModel) => {
          if (typeof fullModel !== "string" || !fullModel.includes("/")) return false;
          return (
            fullModel.startsWith(`${outputAlias}/`) ||
            fullModel.startsWith(`${staticAlias}/`) ||
            fullModel.startsWith(`${providerId}/`)
          );
        })
        .map((fullModel) => {
          if (fullModel.startsWith(`${outputAlias}/`)) {
            fullModel = fullModel.slice(outputAlias.length + 1);
          } else if (fullModel.startsWith(`${staticAlias}/`)) {
            fullModel = fullModel.slice(staticAlias.length + 1);
          } else if (fullModel.startsWith(`${providerId}/`)) {
            fullModel = fullModel.slice(providerId.length + 1);
          }
          // Same stack collapse as raw ids, scoped to compatible nodes.
          return isCompatibleProvider
            ? collapseProviderPrefix(fullModel, [outputAlias, staticAlias, providerId])
            : fullModel;
        })
        .filter((modelId) => typeof modelId === "string" && modelId.trim() !== "");

      const mergedModelIds = Array.from(new Set([...modelIds, ...customModelIds, ...aliasModelIds]));

      for (const modelId of mergedModelIds) {
        // Resolve kind: prefer custom/live metadata, then static, then ID heuristics.
        const customKind = customModelKindById.get(modelId);
        const liveKind = liveModelKindById.get(modelId);
        const kind = customKind || liveKind || staticModelKindById.get(modelId) || inferKindFromUnknownModelId(modelId);
        // imageToText custom models stay in the LLM list (vision-capable chat models)
        const allowAsLlm = kind === "imageToText" && kindFilter.includes(LLM_KIND);
        if (!kindFilter.includes(kind) && !allowAsLlm) continue;
        if (isDisabled(outputAlias, modelId) || isDisabled(staticAlias, modelId) || isDisabled(providerId, modelId)) continue;

        const model = {
          id: `${outputAlias}/${modelId}`,
          object: "model",
          owned_by: outputAlias,
        };
        // Display name: live catalog name, else registry model name, else the bare id.
        model.name = liveNameById.get(modelId)
          || providerModels.find((m) => m.id === modelId)?.name
          || modelId;
        // Label (no-auth) pada model provider free tanpa kredensial agar user tidak bingung.
        if (FREE_PROVIDERS[providerId]?.noAuth) {
          model.name = `${model.name} (no-auth)`;
        }
        // Live-catalog resolvers (kiro/qoder/github/clinepass) mostly only return
        // { id, name } — no per-model capability data. Fall back to the same
        // pattern-matched capabilities the dashboard uses (useModelCaps.js) so
        // dynamically-discovered LLM models still surface vision/reasoning/search/tools.
        const liveCaps = liveCapabilitiesById.get(modelId);
        const serviceCaps = capabilitiesFromServiceKind(customKind || liveKind);
        const caps = liveCaps || serviceCaps || (kind === LLM_KIND ? getCapabilitiesForModel(providerId, modelId) : null);
        if (caps) model.capabilities = caps;
        // Token limits under the snake_case names the OpenAI/OpenRouter
        // convention uses. `capabilities.contextWindow` is camelCase and nested,
        // so clients matching context_length find nothing, fall back to guessing
        // the window from the model name, and guess high — a 372k model read as
        // 1.05M never reaches its compaction threshold and hard-fails upstream.
        // Emitted at top level because not every client recurses into nested
        // objects; the camelCase `capabilities` block stays for compatibility.
        if (kind === LLM_KIND || allowAsLlm) {
          let contextWindow = caps?.contextWindow;
          let maxOutput = caps?.maxOutput;
          // Live-catalog and service-kind capabilities are usually partial
          // (often just { tools: true }), so fill the gaps from the static
          // table rather than emitting null and leaving clients to guess.
          if (!Number.isFinite(contextWindow) || !Number.isFinite(maxOutput)) {
            const fallback = getCapabilitiesForModel(providerId, modelId);
            if (!Number.isFinite(contextWindow)) contextWindow = fallback.contextWindow;
            if (!Number.isFinite(maxOutput)) maxOutput = fallback.maxOutput;
          }
          if (Number.isFinite(contextWindow)) model.context_length = contextWindow;
          if (Number.isFinite(maxOutput)) model.max_completion_tokens = maxOutput;
          // Selectable reasoning levels (the set the dashboard picker shows) so clients
          // can build their effort selector from the gateway instead of keeping a
          // per-model table. Omitted when the model has no reasoning.
          const thinkingLevels = getThinkingLevels(providerId, modelId);
          if (Array.isArray(thinkingLevels) && thinkingLevels.length > 0) model.thinking_levels = thinkingLevels;
          // Reasoning-effort tiers di capabilities (set tersinkron dari
          // getThinkingLevels, tanpa "none"). Provider codex/glm/kimi
          // dikecualikan — mereka punya mekanisme suffix -{effort} sendiri
          // dan tidak pernah dapat effort_tiers dari jalur ini (referensi).
          if (!EFFORT_TIERS_EXCLUDED_PROVIDERS.has(providerId)) {
            const effortTiers = (thinkingLevels || []).filter((l) => l !== "none");
            if (effortTiers.length > 0) {
              model.capabilities = { ...(model.capabilities || {}), effort_tiers: effortTiers };
            }
          }
        }
        models.push(model);
      }

      // Web search/fetch — provider IS the model, expose as {alias}/search and/or {alias}/fetch with explicit kind
      const providerInfo = AI_PROVIDERS[providerId];
      if (kindFilter.includes("webSearch") && providerInfo?.searchConfig) {
        models.push({
          id: `${outputAlias}/search`,
          object: "model",
          kind: "webSearch",
          owned_by: outputAlias,
        });
      }
      if (kindFilter.includes("webFetch") && providerInfo?.fetchConfig) {
        models.push({
          id: `${outputAlias}/fetch`,
          object: "model",
          kind: "webFetch",
          owned_by: outputAlias,
        });
      }
    }
  }

  const dedupedModels = [];
  const seenModelIds = new Set();
  for (const model of models) {
    if (!model?.id || seenModelIds.has(model.id)) continue;
    seenModelIds.add(model.id);
    dedupedModels.push(model);
  }

  // Route-Masking: tampilkan nama samaran sebagai entri model sendiri agar
  // harness bisa discovery/validasi langsung via /v1/models. Chat tetap
  // me-resolve ke model asli dan respons tetap memakai nama asli.
  if (kindFilter.includes(LLM_KIND)) {
    for (const maskName of Object.keys(modelAliases || {})) {
      if (!maskName || !ROUTE_MASK_NAME_REGEX.test(maskName)) continue;
      const target = modelAliases[maskName];
      const slash = typeof target === "string" ? target.indexOf("/") : -1;
      if (slash <= 0 || slash === target.length - 1) continue;
      // Mask basi (target kehilangan koneksi aktif berkredensial) tidak
      // ditampilkan — syarat fitur: mask hanya untuk model yang bisa dipakai.
      if (!cariKoneksiBerkredensial(target.slice(0, slash), connections)) continue;
      const entry = {
        id: maskName,
        object: "model",
        owned_by: ROUTE_MASKING_OWNED_BY,
      };
      if (seenModelIds.has(maskName)) {
        // Konsisten dengan chat (mask menang atas id asli): ganti entri lama.
        const idx = dedupedModels.findIndex((m) => m?.id === maskName);
        if (idx >= 0) dedupedModels[idx] = entry;
      } else {
        seenModelIds.add(maskName);
        dedupedModels.push(entry);
      }
    }
  }

  // Kurasi operator (modelVisibilityAllowlist/Denylist): exact match pada id
  // penuh. Combo adalah entri list biasa (id = nama combo) sehingga kandidat
  // combo ikut terfilter oleh helper yang sama.
  let visibilitySettings = null;
  try {
    visibilitySettings = await getSettings();
  } catch (e) {
    console.log("Could not fetch settings for model visibility filter");
  }
  return filterModelsByVisibility(dedupedModels, visibilitySettings);
}

/**
 * Handle CORS preflight
 */
export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

/**
 * GET /v1/models - OpenAI compatible models list (LLM/chat models only by default).
 * For other capabilities use /v1/models/{kind} (image, tts, stt, embedding, image-to-text, web).
 */
export async function GET(request) {
  try {
    // Detect cross-instance recursive /models fetch (another 9router fetching our /models)
    const skipDynamicFetch = request?.headers?.get(INTERNAL_MODELS_FETCH_HEADER) === "1";
    const data = await filterModelsListForKey(
      await getKeyAccessContext(request),
      await buildModelsList([LLM_KIND], { skipDynamicFetch })
    );
    return Response.json({ object: "list", data }, {
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  } catch (error) {
    console.log("Error fetching models:", error);
    return Response.json(
      { error: { message: error.message, type: "server_error" } },
      { status: 500 }
    );
  }
}
