/**
 * Shared usage helpers (cross-provider)
 */

import { PROVIDERS } from "../../providers/index.js";
import { proxyAwareFetch } from "../../utils/proxyFetch.js";

// usage endpoints: single source from registry transport.usage
export const U = (id) => PROVIDERS[id]?.usage || {};

/**
 * Parse reset date/time to ISO string
 * Handles multiple formats: Unix timestamp (ms), ISO date string, etc.
 */
export function parseResetTime(resetValue) {
  if (!resetValue) return null;

  try {
    // If it's already a Date object
    if (resetValue instanceof Date) {
      return resetValue.toISOString();
    }

    // Unix timestamps from provider APIs may be seconds or milliseconds.
    if (typeof resetValue === 'number') {
      return new Date(resetValue < 1e12 ? resetValue * 1000 : resetValue).toISOString();
    }

    // If it's a numeric string, treat it like a Unix timestamp too.
    if (typeof resetValue === 'string') {
      if (/^\d+$/.test(resetValue)) {
        const timestamp = Number(resetValue);
        return new Date(timestamp < 1e12 ? timestamp * 1000 : timestamp).toISOString();
      }
      return new Date(resetValue).toISOString();
    }

    return null;
  } catch (error) {
    console.warn(`Failed to parse reset time: ${resetValue}`, error);
    return null;
  }
}

export function toFiniteNumber(value, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function normalizeCloudCodeProjectId(project) {
  if (typeof project === "string") return project.trim() || null;
  if (project && typeof project === "object" && typeof project.id === "string") {
    return project.id.trim() || null;
  }
  return null;
}

/**
 * Antigravity quota RPCs live on the runtime host list: daily first, then
 * production (OmniRoute 316d899c4b — production-only broke accounts only the
 * daily host serves, daily-only breaks the reverse). Retry once on the
 * production host when the daily host errors; auth failures are not retried.
 */
export async function fetchAntigravityQuota(url, opts, ms = 10000, proxyOptions = null) {
  const prodUrl = typeof url === "string" && url.includes("daily-cloudcode-pa.googleapis.com")
    ? url.replace("daily-cloudcode-pa.googleapis.com", "cloudcode-pa.googleapis.com")
    : null;
  try {
    const response = await fetchWithTimeout(url, opts, ms, proxyOptions);
    if (response.ok || !prodUrl || response.status === 401 || response.status === 403) {
      return response;
    }
    return await fetchWithTimeout(prodUrl, opts, ms, proxyOptions);
  } catch (error) {
    if (!prodUrl) throw error;
    return fetchWithTimeout(prodUrl, opts, ms, proxyOptions);
  }
}

export async function fetchWithTimeout(url, opts, ms = 10000, proxyOptions = null) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ms);
  try {
    return await proxyAwareFetch(url, { ...opts, signal: controller.signal }, proxyOptions);
  } finally {
    clearTimeout(timeoutId);
  }
}
