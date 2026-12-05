/**
 * Gate cooldown tracker untuk OpenCode direct lanes (P4, diadopsi dari
 * opencode-free-bridge).
 *
 * Saat upstream melempar 403 beruntun (IP throttling / penalti), retry agresif
 * hanya memperpanjang penalti. Modul ini mencatat timestamp penolakan gate
 * per scope; consumer (readiness checker, log diagnostik) memakai statusnya
 * untuk membedakan "throttled" dari "broken".
 *
 * Catatan: executor kita tidak me-retry 403 secara otomatis (retryConfig hanya
 * 429/5xx), jadi modul ini bersifat observasional — titik penekanan untuk
 * logika retry masa depan.
 */

const COOLDOWN_MS = 30_000; // 30 detik, sesuai opencode-free-bridge

// scope -> timestamp penolakan terakhir (ms epoch)
const lastRejection = new Map();

/** Catat penolakan gate (403) untuk sebuah scope. */
export function recordGateRejection(scope = "opencode-direct") {
  lastRejection.set(scope, Date.now());
}

/** True bila scope sedang dalam masa cooldown (403 dalam 30 detik terakhir). */
export function isGateCoolingDown(scope = "opencode-direct") {
  const t = lastRejection.get(scope);
  if (!t) return false;
  return Date.now() - t < COOLDOWN_MS;
}

/** Status cooldown untuk diagnostik: { coolingDown, lastRejectionMsAgo }. */
export function getGateCooldownStatus(scope = "opencode-direct") {
  const t = lastRejection.get(scope);
  if (!t) return { coolingDown: false, lastRejectionMsAgo: null };
  const ago = Date.now() - t;
  return { coolingDown: ago < COOLDOWN_MS, lastRejectionMsAgo: ago };
}

/** Reset state (untuk test). */
export function resetGateCooldown(scope = "opencode-direct") {
  lastRejection.delete(scope);
}

export const GATE_COOLDOWN_MS = COOLDOWN_MS;

// ─── Cooldown IP-bucket keluarga opencode (#10920) ──────────────────────────
// Kuota free-tier opencode di-bucket per egress IP, bukan per akun: bila satu
// koneksi keluarga itu kena 429 kehabisan kuota, semua koneksi keluarga yang
// berbagi IP yang sama berbagi budget yang sama — satu panggilan gagal
// terjamin per episode, bukan N. Tracker ini mencatat penolakan per
// keluarga+egress (bukan per koneksi), agar readiness checker / log
// diagnostik bisa membedakan "keluarga sedang dingin" dari "satu akun rusak".
// Sama seperti tracker 403 di atas, modul ini observasional: tidak ada
// consumer routing yang membacanya hari ini.
// Egress IP lokal tidak diketahui executor (tanpa proxy, semua koneksi keluar
// lewat IP yang sama) — pemanggil yang tidak tahu IP memakai sentinel
// "direct" (best-effort, sesuai referensi: unknown IP tetap di-cool-down
// bersama). Pemanggil yang tahu IP-nya (mis. via proxy per-koneksi) boleh
// mengoper egressKey eksplisit.

export const OPENCODE_FAMILY = ["opencode", "opencode-go", "opencode-zen"];
export const DIRECT_EGRESS = "direct";

const familyRejection = new Map(); // `${family}|${egressKey}` -> timestamp ms

export function isOpencodeFamily(provider) {
  return typeof provider === "string" && OPENCODE_FAMILY.includes(provider.toLowerCase());
}

function familyBucketKey(provider, egressKey) {
  const egress = typeof egressKey === "string" && egressKey.trim() !== "" ? egressKey.trim() : DIRECT_EGRESS;
  return `${String(provider).toLowerCase()}|${egress}`;
}

/** Catat penolakan kuota 429 untuk satu bucket keluarga+egress. */
export function recordFamilyRejection(provider, egressKey = DIRECT_EGRESS) {
  if (!isOpencodeFamily(provider)) return;
  familyRejection.set(familyBucketKey(provider, egressKey), Date.now());
}

/** True bila bucket keluarga+egress sedang dalam masa cooldown (30 detik). */
export function isFamilyCoolingDown(provider, egressKey = DIRECT_EGRESS) {
  if (!isOpencodeFamily(provider)) return false;
  const t = familyRejection.get(familyBucketKey(provider, egressKey));
  return t !== undefined && Date.now() - t < COOLDOWN_MS;
}

/** Status cooldown bucket untuk diagnostik. */
export function getFamilyCooldownStatus(provider, egressKey = DIRECT_EGRESS) {
  const t = familyRejection.get(familyBucketKey(provider, egressKey));
  if (t === undefined) return { coolingDown: false, lastRejectionMsAgo: null };
  const ago = Date.now() - t;
  return { coolingDown: ago < COOLDOWN_MS, lastRejectionMsAgo: ago };
}

/** Reset state bucket (untuk test). */
export function resetFamilyCooldown(provider, egressKey = DIRECT_EGRESS) {
  familyRejection.delete(familyBucketKey(provider, egressKey));
}

// Sinyal 429 kehabisan kuota ala aturan opencode referensi: header
// x-ratelimit-remaining-requests/tokens == "0". Body tidak dibaca —
// response di titik ini masih streaming, membacanya akan merusak stream.
export function isFamilyQuota429(status, headers) {
  if (Number(status) !== 429 || !headers) return false;
  const get = typeof headers.get === "function"
    ? (name) => headers.get(name)
    : (name) => headers[name] ?? headers[name.toLowerCase()];
  return get("x-ratelimit-remaining-requests") === "0" || get("x-ratelimit-remaining-tokens") === "0";
}
