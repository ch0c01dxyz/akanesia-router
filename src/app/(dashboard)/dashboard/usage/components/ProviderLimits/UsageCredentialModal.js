"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Input, Modal } from "@/shared/components";

// Kredensial tambahan yang dideklarasikan provider untuk membaca kuota
// (registry `usageCredential`). Write-only: nilai tersimpan tidak pernah
// kembali dari server, jadi field kosong mempertahankan nilai lama. Parent
// hanya me-mount ini saat dialog terbuka, state selalu mulai kosong.
export default function UsageCredentialModal({
  isOpen,
  connection,
  credential,
  onClose,
  onSaved,
}) {
  const [values, setValues] = useState(() => {
    const initial = {};
    for (const field of credential?.fields || []) initial[field.key] = "";
    return initial;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const fields = credential?.fields || [];

  const handleSave = async () => {
    if (!connection?.id) return;
    const providerSpecificData = {};
    for (const field of fields) {
      const value = (values[field.key] || "").trim();
      if (!value) {
        if (field.required) {
          setError(`${field.label} wajib diisi.`);
          return;
        }
        continue;
      }
      providerSpecificData[field.key] = value;
    }
    if (Object.keys(providerSpecificData).length === 0) {
      setError("Isi nilai untuk disimpan.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/providers/${connection.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerSpecificData }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error || `Gagal menyimpan (HTTP ${res.status}).`);
        return;
      }
      onSaved?.();
      onClose?.();
    } catch {
      setError("Gagal menyimpan. Periksa apakah gateway dapat dijangkau.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={credential?.title || "Kredensial"}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button onClick={handleSave} loading={saving}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {credential?.prompt && (
          <p className="text-xs leading-relaxed text-text-muted">{credential.prompt}</p>
        )}
        {fields.map((field) => (
          <Input
            key={field.key}
            label={field.label}
            type={field.secret ? "password" : "text"}
            placeholder={field.placeholder}
            hint={field.hint}
            value={values[field.key] || ""}
            onChange={(event) =>
              setValues((prev) => ({ ...prev, [field.key]: event.target.value }))
            }
            autoComplete="off"
            spellCheck={false}
            disabled={saving}
            required={field.required}
          />
        ))}
        {error && <p className="text-xs text-red-500">{error}</p>}
        {credential?.helpUrl && (
          <a
            href={credential.helpUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            {credential.helpLabel || "Di mana mendapatkan key ini"}
            <span className="material-symbols-outlined text-[14px]">open_in_new</span>
          </a>
        )}
      </div>
    </Modal>
  );
}

UsageCredentialModal.propTypes = {
  isOpen: PropTypes.bool,
  connection: PropTypes.object,
  credential: PropTypes.shape({
    title: PropTypes.string,
    prompt: PropTypes.string,
    helpUrl: PropTypes.string,
    helpLabel: PropTypes.string,
    fields: PropTypes.arrayOf(
      PropTypes.shape({
        key: PropTypes.string.isRequired,
        label: PropTypes.string.isRequired,
        placeholder: PropTypes.string,
        hint: PropTypes.string,
        secret: PropTypes.bool,
        required: PropTypes.bool,
      })
    ),
  }),
  onClose: PropTypes.func,
  onSaved: PropTypes.func,
};
