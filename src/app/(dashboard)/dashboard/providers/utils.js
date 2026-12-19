export const STATUS_FILTER_OPTIONS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "none", label: "No connection" },
];

// noAuth providers (e.g. free proxies) are always usable even though they
// never have a stored connection record, so they never fall into "none".
export function getConnectionStatus(stats, isNoAuth = false) {
  if (isNoAuth) return "active";
  if (!stats || stats.total === 0) return "none";
  return stats.allDisabled ? "inactive" : "active";
}

export function matchesStatusFilter(statusFilter, stats, isNoAuth = false) {
  if (statusFilter === "all") return true;
  return getConnectionStatus(stats, isNoAuth) === statusFilter;
}

// Preview candidates for "Import from /models" on a compatible provider:
// normalize the endpoint payload (id/name/model), drop blanks and duplicates,
// and mark models that already exist so the UI can disable their checkbox.
export function buildImportCandidates(models, existingIds) {
  const existing = new Set(existingIds || []);
  const seen = new Set();
  const candidates = [];
  for (const model of models || []) {
    const id = typeof model === "string" ? model : model?.id || model?.name || model?.model;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    candidates.push({ id, exists: existing.has(id) });
  }
  return candidates;
}

// Names of combos that include this model. Combo entries are full model ids
// ("alias/model"), optionally with a thinking suffix ("alias/model(high)");
// candidateIds covers the alias spellings a provider detail page knows
// (display alias, storage alias, provider id).
export function comboNamesForModel(combos, candidateIds) {
  const candidates = new Set((candidateIds || []).filter(Boolean));
  if (candidates.size === 0) return [];
  const names = [];
  for (const combo of combos || []) {
    const hit = (combo?.models || []).some((entry) => {
      if (typeof entry !== "string") return false;
      return candidates.has(entry) || candidates.has(entry.replace(/\([^)]*\)$/, ""));
    });
    if (hit && combo.name && !names.includes(combo.name)) names.push(combo.name);
  }
  return names;
}
