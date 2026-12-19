/**
 * Header no-log per-request: `x-9router-no-log: 1` (alias OmniRoute
 * `x-omniroute-no-log` diterima). Bila aktif, payload request tidak dicatat
 * ke requestDetails/request log/replay/file log; statistik usage agregat
 * (token) dan log keamanan/audit tetap berjalan.
 */
export function isNoLogRequest(headers) {
  if (!headers) return false;
  const get = typeof headers.get === "function"
    ? (name) => headers.get(name)
    : (name) => headers[name] ?? headers[name.toLowerCase()];
  for (const name of ["x-9router-no-log", "x-omniroute-no-log"]) {
    const value = get(name);
    if (value != null && /^(1|true|yes|on)$/i.test(String(value).trim())) return true;
  }
  return false;
}

