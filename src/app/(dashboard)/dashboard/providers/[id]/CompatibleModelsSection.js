"use client";

import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Button } from "@/shared/components";
import { getProviderCustomModelRows } from "@/shared/utils/providerCustomModels";
import { buildImportCandidates, comboNamesForModel } from "../utils";

// Model dianggap Free bila id-nya mengandung "-free" atau ":free".
const isFreeById = (id) => /-free|:free/.test(id || "");

function CompatibleModelRow({ modelId, fullModel, copied, onCopy, onDeleteAlias, onTest, testResult, isTesting, isFree, onToggleFree, comboNames = [] }) {
  const testStatus = testResult ? (testResult.ok ? "ok" : "error") : null;
  const borderColor = testStatus === "ok"
    ? "border-green-500/40"
    : testStatus === "error"
    ? "border-red-500/40"
    : "border-border";

  const iconColor = testStatus === "ok"
    ? "#22c55e"
    : testStatus === "error"
    ? "#ef4444"
    : undefined;

  return (
    <div className={`flex items-center gap-3 p-3 rounded-lg border ${borderColor} hover:bg-sidebar/50`}>
      <span
        className="material-symbols-outlined text-base text-text-muted"
        style={iconColor ? { color: iconColor } : undefined}
      >
        {testStatus === "ok" ? "check_circle" : testStatus === "error" ? "cancel" : "smart_toy"}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{modelId}</p>
        <div className="flex items-center gap-1 mt-1">
          <code className="text-xs text-text-muted font-mono bg-sidebar px-1.5 py-0.5 rounded">{fullModel}</code>
          <div className="relative group/btn">
            <button
              onClick={() => onCopy(fullModel, `model-${modelId}`)}
              className="p-0.5 hover:bg-sidebar rounded text-text-muted hover:text-primary"
            >
              <span className="material-symbols-outlined text-sm">
                {copied === `model-${modelId}` ? "check" : "content_copy"}
              </span>
            </button>
            <span className="pointer-events-none absolute top-5 left-1/2 -translate-x-1/2 text-[10px] text-text-muted whitespace-nowrap opacity-0 group-hover/btn:opacity-100 transition-opacity">
              {copied === `model-${modelId}` ? "Copied!" : "Copy"}
            </span>
          </div>
          <div className="relative group/btn">
            <button
              onClick={() => onToggleFree(modelId)}
              className="p-0.5 hover:bg-sidebar rounded text-text-muted hover:text-primary"
              style={isFree ? { color: "#22c55e" } : undefined}
              title={isFree ? "Move to Premium" : "Move to Free"}
            >
              <span className="material-symbols-outlined text-sm">sell</span>
            </button>
            <span className="pointer-events-none absolute top-5 left-1/2 -translate-x-1/2 text-[10px] text-text-muted whitespace-nowrap opacity-0 group-hover/btn:opacity-100 transition-opacity">
              {isFree ? "Move to Premium" : "Move to Free"}
            </span>
          </div>
          {onTest && (
            <div className="relative group/btn">
              <button
                onClick={onTest}
                disabled={isTesting}
                className="p-0.5 hover:bg-sidebar rounded text-text-muted hover:text-primary transition-colors"
              >
                <span className="material-symbols-outlined text-sm" style={isTesting ? { animation: "spin 1s linear infinite" } : undefined}>
                  {isTesting ? "progress_activity" : "science"}
                </span>
              </button>
              <span className="pointer-events-none absolute top-5 left-1/2 -translate-x-1/2 text-[10px] text-text-muted whitespace-nowrap opacity-0 group-hover/btn:opacity-100 transition-opacity">
                {isTesting ? "Testing..." : "Test"}
              </span>
            </div>
          )}
        </div>
        {comboNames.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {comboNames.map((name) => (
              <span key={name} className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary" title={`Dipakai di combo ${name}`}>
                Combo: {name}
              </span>
            ))}
          </div>
        )}
        {testStatus === "error" && !isTesting && (
          <p role="status" className="mt-1 break-words text-xs text-red-500">{testResult.error}</p>
        )}
      </div>
      <button
        onClick={onDeleteAlias}
        className="p-1 hover:bg-red-50 rounded text-red-500"
        title="Remove model"
      >
        <span className="material-symbols-outlined text-sm">delete</span>
      </button>
    </div>
  );
}

const MODEL_TABS = [
  { id: "all", label: "All" },
  { id: "premium", label: "Premium" },
  { id: "free", label: "Free" },
];

export default function CompatibleModelsSection({ providerId, providerStorageAlias, providerDisplayAlias, modelAliases, customModels, copied, onCopy, onDeleteAlias, onAddCustomModel, onRefreshCustomModels, onDeleteCustomModel, connections, isAnthropic, combos = [] }) {
  const [newModel, setNewModel] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [selectedImportIds, setSelectedImportIds] = useState(() => new Set());
  const [testingModelId, setTestingModelId] = useState(null);
  const [modelTestResults, setModelTestResults] = useState({});
  const [checkingModels, setCheckingModels] = useState(false);
  const [checkResult, setCheckResult] = useState(null);
  const [activeTab, setActiveTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Override kategori Free/Premium per model (manual via ikon tag).
  // Hanya untuk penataan tampilan — tidak mengubah id/nama asli model.
  const freeOverrideKey = `akanesia:model-free-overrides:${providerStorageAlias}`;
  const [freeOverrides, setFreeOverrides] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(freeOverrideKey) || "{}");
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(freeOverrideKey, JSON.stringify(freeOverrides));
    } catch {
      // abaikan (storage penuh / mode privat)
    }
  }, [freeOverrideKey, freeOverrides]);

  const isEffectiveFree = (id) =>
    freeOverrides[id] !== undefined ? freeOverrides[id] : isFreeById(id);

  const handleToggleFree = (id) => {
    setFreeOverrides((prev) => {
      const effective = prev[id] !== undefined ? prev[id] : isFreeById(id);
      return { ...prev, [id]: !effective };
    });
  };

  // Auto-scroll list ke bawah saat import berjalan agar model yang baru
  // ditambahkan terlihat. Hanya aktif selama importing; mati saat selesai.
  const listRef = useRef(null);

  const handleTestModel = async (modelId) => {
    if (testingModelId) return;
    setTestingModelId(modelId);
    try {
      const res = await fetch("/api/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${providerStorageAlias}/${modelId}` }),
      });
      const data = await res.json();
      const ok = res.ok && data.ok === true;
      const error = ok ? null : data.error || `Tes model gagal (HTTP ${res.status})`;
      setModelTestResults((prev) => ({ ...prev, [modelId]: { ok, error } }));
    } catch {
      setModelTestResults((prev) => ({ ...prev, [modelId]: { ok: false, error: "Tes model gagal" } }));
    } finally {
      setTestingModelId(null);
    }
  };

  const allModels = getProviderCustomModelRows({
    customModels,
    modelAliases,
    providerAlias: providerStorageAlias,
    type: "llm",
  });

  useEffect(() => {
    if (importing && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [importing, allModels.length]);

  const handleAdd = async () => {
    if (!newModel.trim() || adding) return;
    const modelId = newModel.trim();
    if (allModels.some((model) => model.id === modelId)) {
      alert("Model already exists for this provider.");
      return;
    }

    setAdding(true);
    try {
      await onAddCustomModel(modelId);
      setNewModel("");
    } catch (error) {
      console.log("Error adding model:", error);
    } finally {
      setAdding(false);
    }
  };

  // Pratinjau dulu: ambil daftar /models, tandai yang sudah ada, biarkan
  // user memilih model baru mana saja yang diimpor (default: semua baru).
  const handleImport = async () => {
    if (importing || loadingPreview) return;
    const activeConnection = connections.find((conn) => conn.isActive !== false);
    if (!activeConnection) return;

    setLoadingPreview(true);
    try {
      const res = await fetch(`/api/providers/${activeConnection.id}/models`);
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "Failed to import models");
        return;
      }
      const candidates = buildImportCandidates(data.models || [], allModels.map((entry) => entry.id));
      if (candidates.length === 0) {
        alert("No models returned from /models.");
        return;
      }
      setImportPreview(candidates);
      setSelectedImportIds(new Set(candidates.filter((c) => !c.exists).map((c) => c.id)));
    } catch (error) {
      console.log("Error loading import preview:", error);
    } finally {
      setLoadingPreview(false);
    }
  };

  const toggleImportSelection = (id) => {
    setSelectedImportIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleConfirmImport = async () => {
    if (importing || selectedImportIds.size === 0) return;
    // Bersihkan pencarian agar model yang baru diimpor terlihat saat auto-scroll.
    setSearchQuery("");
    setImporting(true);
    try {
      let importedCount = 0;
      for (const modelId of selectedImportIds) {
        try {
          const res = await fetch("/api/models/custom", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ providerAlias: providerStorageAlias, id: modelId, type: "llm" }),
          });
          if (res.ok) {
            importedCount += 1;
          } else {
            const errData = await res.json().catch(() => ({}));
            alert(errData.error || "Failed to add custom model");
          }
        } catch (error) {
          console.log("Error adding model:", error);
        }
      }
      if (importedCount > 0 && onRefreshCustomModels) {
        await onRefreshCustomModels();
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("customModelChanged"));
      }
      if (importedCount === 0) {
        alert("No new models were added.");
      }
      setImportPreview(null);
      setSelectedImportIds(new Set());
    } catch (error) {
      console.log("Error importing models:", error);
    } finally {
      setImporting(false);
    }
  };

  const handleCheckModels = async () => {
    if (checkingModels) return;
    setCheckingModels(true);
    setCheckResult(null);
    try {
      const res = await fetch("/api/providers/check-models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "provider", providerId: providerId || providerStorageAlias, forceRefresh: true }),
      });
      const data = await res.json();
      setCheckResult(data);
    } catch (error) {
      setCheckResult({ error: error?.message || "Model check request failed" });
    } finally {
      setCheckingModels(false);
    }
  };

  const canImport = connections.some((conn) => conn.isActive !== false);

  // Filter gabungan: tab kategori (All/Premium/Free) + pencarian teks.
  const searchLower = searchQuery.trim().toLowerCase();
  const visibleModels = allModels.filter(({ id }) => {
    if (activeTab !== "all") {
      const free = isEffectiveFree(id);
      if (activeTab === "free" ? !free : free) return false;
    }
    if (searchLower && !(id || "").toLowerCase().includes(searchLower)) return false;
    return true;
  });

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">
        Add {isAnthropic ? "Anthropic" : "OpenAI"}-compatible models manually or import them from the /models endpoint.
      </p>

      <div className="flex items-end gap-2 flex-wrap">
        <div className="flex-1 min-w-[240px]">
          <label htmlFor="new-compatible-model-input" className="text-xs text-text-muted mb-1 block">Model ID</label>
          <input
            id="new-compatible-model-input"
            type="text"
            value={newModel}
            onChange={(e) => setNewModel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
            placeholder={isAnthropic ? "claude-3-opus-20240229" : "gpt-4o"}
            className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-primary"
          />
        </div>
        <Button size="sm" icon="add" onClick={handleAdd} disabled={!newModel.trim() || adding}>
          {adding ? "Adding..." : "Add"}
        </Button>
        <Button size="sm" variant="secondary" icon="download" onClick={handleImport} disabled={!canImport || importing || loadingPreview}>
          {loadingPreview ? "Memuat pratinjau..." : "Import from /models"}
        </Button>
        <Button size="sm" variant="secondary" icon="fact_check" onClick={handleCheckModels} disabled={checkingModels} title="Check available models for this provider">
          {checkingModels ? "Checking..." : "Check Models"}
        </Button>
      </div>

      {/* Pratinjau impor: pilih model baru yang mau ditambahkan */}
      {importPreview && (
        <div className="rounded-lg border border-border p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">
              Pratinjau impor: {importPreview.filter((c) => !c.exists).length} model baru,{" "}
              {importPreview.filter((c) => c.exists).length} sudah ada
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className="text-xs text-primary hover:underline"
                onClick={() => setSelectedImportIds(new Set(importPreview.filter((c) => !c.exists).map((c) => c.id)))}
              >
                Pilih semua baru
              </button>
              <button
                type="button"
                className="text-xs text-text-muted hover:underline"
                onClick={() => setSelectedImportIds(new Set())}
              >
                Kosongkan pilihan
              </button>
            </div>
          </div>
          <div className="flex max-h-64 flex-col gap-1 overflow-y-auto pr-1">
            {importPreview.map((candidate) => (
              <label
                key={candidate.id}
                htmlFor={`import-candidate-${candidate.id}`}
                className={`flex items-center gap-2 rounded px-2 py-1 text-sm ${candidate.exists ? "text-text-muted" : "hover:bg-sidebar/50"}`}
              >
                <input
                  id={`import-candidate-${candidate.id}`}
                  type="checkbox"
                  checked={selectedImportIds.has(candidate.id)}
                  disabled={candidate.exists || importing}
                  onChange={() => toggleImportSelection(candidate.id)}
                />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{candidate.id}</span>
                {candidate.exists && (
                  <span className="shrink-0 rounded bg-sidebar px-1.5 py-0.5 text-[10px] text-text-muted">Sudah ada</span>
                )}
              </label>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" icon="download" onClick={handleConfirmImport} disabled={importing || selectedImportIds.size === 0}>
              {importing ? "Mengimpor..." : `Impor ${selectedImportIds.size} model terpilih`}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setImportPreview(null); setSelectedImportIds(new Set()); }} disabled={importing}>
              Batal
            </Button>
          </div>
        </div>
      )}

      {/* Tab kategori model: All / Premium / Free */}
      <div className="grid grid-cols-3 gap-2">
        {MODEL_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-2 text-sm rounded-lg border transition-colors ${
                isActive
                  ? "bg-primary text-white border-primary font-medium"
                  : "border-border text-text-muted hover:text-text-main hover:border-primary/50 bg-background"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {checkResult && (() => {
        const item = (checkResult.results || [])[0];
        return (
          <div className="rounded-lg border border-border bg-black/[0.02] dark:bg-white/[0.02] p-3 text-xs">
            <div className="flex items-center justify-between mb-2">
              <span className="font-medium text-sm">Model check result</span>
              <button onClick={() => setCheckResult(null)} className="text-text-muted hover:text-text-main" aria-label="Close">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            {checkResult.error && !item ? (
              <p className="text-red-400">{checkResult.error}</p>
            ) : item ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <span className={`material-symbols-outlined text-[16px] ${item.ok ? "text-emerald-500" : item.skipped ? "text-amber-500" : "text-red-500"}`}>
                    {item.ok ? "check_circle" : item.skipped ? "pause_circle" : "error"}
                  </span>
                  <span className="font-medium">{item.name || item.provider}</span>
                  {item.latencyMs !== undefined && <span className="text-text-muted font-mono">{item.latencyMs}ms</span>}
                  <span className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${item.ok ? "bg-emerald-500/15 text-emerald-400" : item.skipped ? "bg-amber-500/15 text-amber-400" : "bg-red-500/15 text-red-400"}`}>
                    {item.ok ? `${item.modelCount ?? 0} models` : item.skipped ? "skipped" : "error"}
                  </span>
                </div>
                {!item.ok && !item.skipped && item.error && <p className="text-red-400 break-words">{item.error}</p>}
                {item.autoDisabled && (
                  <p className="text-red-400 font-medium">⛔ Akun terdeteksi suspend — koneksi dinonaktifkan otomatis.</p>
                )}
                {item.skipped && item.reason && <p className="text-amber-400/80">{item.reason}</p>}
                {item.ok && item.models && item.models.length > 0 && (
                  <div className="max-h-48 overflow-y-auto mt-1">
                    {item.models.map((m) => (
                      <code key={m} className="block truncate py-0.5 font-mono text-text-muted">{m}</code>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-text-muted">No result returned.</p>
            )}
          </div>
        );
      })()}

      {!canImport && (
        <p className="text-xs text-text-muted">
          Add a connection to enable importing models.
        </p>
      )}

      {allModels.length > 0 && (
        <>
          <div className="relative">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-base text-text-muted">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari model..."
              aria-label="Cari model"
              className="w-full pl-9 pr-9 py-2 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-primary"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-text-muted hover:text-text-main"
                aria-label="Hapus pencarian"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            )}
          </div>
          {searchLower && (
            <p className="text-xs text-text-muted">
              Menampilkan {visibleModels.length} dari {allModels.length} model
            </p>
          )}
          <div ref={listRef} className="flex flex-col gap-3 max-h-[480px] overflow-y-auto pr-1">
            {visibleModels.length > 0 ? (
              visibleModels.map(({ id, alias, source }) => (
              <CompatibleModelRow
                key={`${source}-${providerStorageAlias}/${id}`}
                modelId={id}
                fullModel={`${providerDisplayAlias}/${id}`}
                copied={copied}
                onCopy={onCopy}
                onDeleteAlias={() => source === "custom" ? onDeleteCustomModel(id) : onDeleteAlias(alias)}
                onTest={connections.length > 0 ? () => handleTestModel(id) : undefined}
                testResult={modelTestResults[id]}
                isTesting={testingModelId === id}
                isFree={isEffectiveFree(id)}
                onToggleFree={handleToggleFree}
                comboNames={comboNamesForModel(combos, [`${providerDisplayAlias}/${id}`, `${providerStorageAlias}/${id}`])}
              />
              ))
            ) : (
              <p className="text-sm text-text-muted text-center py-6">
                Tidak ada model yang cocok dengan &ldquo;{searchQuery.trim()}&rdquo;.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

CompatibleModelsSection.propTypes = {
  providerId: PropTypes.string,
  providerStorageAlias: PropTypes.string.isRequired,
  providerDisplayAlias: PropTypes.string.isRequired,
  modelAliases: PropTypes.object.isRequired,
  customModels: PropTypes.arrayOf(PropTypes.object),
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  onDeleteAlias: PropTypes.func.isRequired,
  onAddCustomModel: PropTypes.func.isRequired,
  onDeleteCustomModel: PropTypes.func.isRequired,
  connections: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    isActive: PropTypes.bool,
  })).isRequired,
  isAnthropic: PropTypes.bool,
  combos: PropTypes.arrayOf(PropTypes.object),
};
