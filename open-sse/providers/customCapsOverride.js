// Sisi baca dari capabilities yang dideklarasikan user untuk custom model.
//
// "Add custom model" di halaman provider menyimpan satu checkbox per
// capability di samping modelnya (kv scope `customModels`). Tidak ada yang
// membacanya kembali di jalur request: getCapabilitiesForModel hanya tahu
// tabel statis, katalog tersinkron, dan heuristik nama, jadi model yang belum
// terkatalog tetap text-only seberapa pun user mencentangnya. Capacity adapter
// lalu menaruh model pool di depan request, dan chatCore membuang gambarnya
// sebelum sampai ke endpoint user sendiri.
//
// getCapabilitiesForModel sinkron dan berjalan per request, jadi reader ini
// menyimpan salinan tabel yang sudah diparsing dan membacanya ulang setelah
// salinan itu lebih tua dari TTL_MS. Pembacaan ulang async dan tidak pernah
// memblokir: lookup memakai salinan yang ada dan melihat perubahan begitu
// pembacaan baru selesai.

import { getCustomModels, getProviderNodes } from "@/lib/db/index.js";

// Batas atas berapa lama checkbox yang dicentang sampai ke request berikutnya.
const TTL_MS = 5000;

const EMPTY = { providers: new Map(), prefixes: new Map() };
let cache = EMPTY;
let loadedAt = 0;
let reloading = null;

async function read() {
  const [customModels, nodes] = await Promise.all([getCustomModels(), getProviderNodes()]);

  // Hanya `true` eksplisit yang merupakan deklarasi. Modal menyimpan semua
  // checkbox, jadi `vision: false` yang tidak disentuh berarti "tidak diatur",
  // bukan "tidak ada gambar".
  const providers = new Map();
  for (const custom of Object.values(customModels || {})) {
    if (typeof custom?.providerAlias !== "string" || typeof custom?.id !== "string") continue;
    const caps = {};
    for (const [key, value] of Object.entries(custom.caps || {})) {
      if (value === true) caps[key] = true;
    }
    if (Object.keys(caps).length === 0) continue;
    if (!providers.has(custom.providerAlias)) providers.set(custom.providerAlias, new Map());
    providers.get(custom.providerAlias).set(custom.id, caps);
  }

  // chatCore bertanya dengan id provider-node, capacity adapter dengan prefix
  // buatan user milik node itu, jadi indeks baris yang sama di bawah keduanya.
  const prefixes = new Map();
  for (const node of nodes || []) {
    const models = typeof node?.prefix === "string" ? providers.get(node.id) : null;
    if (models) prefixes.set(node.prefix, models);
  }

  return { providers, prefixes };
}

function refresh() {
  if (reloading) return reloading;
  // Pembacaan yang gagal mempertahankan salinan sebelumnya. loadedAt tetap
  // bergerak agar lookup berikutnya mencoba lagi setelah TTL_MS, bukan di
  // setiap panggilan.
  reloading = read().then(
    (next) => { cache = next; loadedAt = Date.now(); reloading = null; },
    () => { loadedAt = Date.now(); reloading = null; }
  );
  return reloading;
}

/**
 * Capabilities yang dideklarasikan user untuk provider + model ini.
 * @param {string} provider - id provider-node, atau prefix node tersebut
 * @param {string} model - id model seperti tersimpan di custom model
 * @returns {object|null} `{ [capability]: true }`, atau null bila tidak ada deklarasi
 */
export function getDeclaredCaps(provider, model) {
  if (!provider || !model) return null;
  if (Date.now() - loadedAt > TTL_MS) refresh();
  const byModel = cache.providers.get(provider) || cache.prefixes.get(provider);
  return byModel?.get(model) || null;
}

// Baca ulang tabel sekarang, bukan menunggu salinannya kedaluwarsa. Tidak
// pernah reject: pembacaan yang gagal mempertahankan salinan sebelumnya.
export function reloadCustomCaps() {
  // Pembacaan yang mulai sebelum tabel berubah akan membuat perubahan itu
  // tidak terlihat sampai salinannya kedaluwarsa, jadi susul dengan yang baru.
  return reloading ? reloading.then(() => reloadCustomCaps()) : refresh();
}

// Serahkan reader ke capabilities.js. Modul itu juga di-bundle ke browser,
// jadi tidak bisa mengimpor file ini langsung — server yang mendorongnya.
export async function installCustomCapsSource() {
  const { setCustomCapsSource } = await import("./capabilities.js");
  setCustomCapsSource({ getDeclaredCaps });
  await refresh();
}
