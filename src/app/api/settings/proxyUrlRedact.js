// Kredensial proxy URL tidak boleh ikut terkirim ke dashboard (pola Omni
// be5cf64465): username/password di URL diganti "***", sisanya (skema, host,
// port, path) dipertahankan agar form tetap bisa ditampilkan/diedit.
// Klien yang mengirim balik "***" berarti "pertahankan yang tersimpan" —
// restoreProxyUrlCredentials menukar placeholder itu dengan nilai tersimpan,
// jadi simpan-ulang tanpa mengubah form tidak menimpa kredensial asli.
export const REDACTED_PROXY_CREDENTIAL = "***";

export function redactProxyUrlCredentials(value) {
  if (typeof value !== "string" || !value) return value;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return value;
    if (url.username) url.username = REDACTED_PROXY_CREDENTIAL;
    if (url.password) url.password = REDACTED_PROXY_CREDENTIAL;
    return url.toString();
  } catch {
    return value;
  }
}

export function restoreProxyUrlCredentials(incoming, stored) {
  if (typeof incoming !== "string" || !incoming.includes(REDACTED_PROXY_CREDENTIAL)) {
    return incoming;
  }
  let url;
  try {
    url = new URL(incoming);
  } catch {
    return incoming;
  }
  if (url.username !== REDACTED_PROXY_CREDENTIAL && url.password !== REDACTED_PROXY_CREDENTIAL) {
    return incoming;
  }
  let storedUrl = null;
  try {
    storedUrl = typeof stored === "string" && stored ? new URL(stored) : null;
  } catch {
    storedUrl = null;
  }
  for (const field of ["username", "password"]) {
    if (url[field] !== REDACTED_PROXY_CREDENTIAL) continue;
    const kept = storedUrl?.[field] || "";
    // URL.username/password terbaca percent-encoded; decode dulu agar setter
    // tidak meng-encode ulang "%" menjadi "%25".
    try {
      url[field] = decodeURIComponent(kept);
    } catch {
      url[field] = kept;
    }
  }
  return url.toString();
}
