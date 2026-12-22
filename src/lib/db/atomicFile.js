// Publikasi file atomik: tulis ke temp di direktori yang sama, fsync,
// lalu rename menimpa tujuan. Crash/power-loss di tengah tulis tidak
// meninggalkan file tujuan yang terpotong/korup.
import fs from "node:fs";
import path from "node:path";

let counter = 0;

export function tempPathFor(filePath) {
  counter += 1;
  return `${filePath}.tmp-${process.pid}-${Date.now()}-${counter}`;
}

function fsyncDirBestEffort(filePath) {
  // Windows tidak mendukung fsync direktori; rename di sana sudah
  // mengganti file tujuan secara atomik dari sudut pandang pembaca.
  if (process.platform === "win32") return;
  let fd = null;
  try {
    fd = fs.openSync(path.dirname(filePath), "r");
    fs.fsyncSync(fd);
  } catch {
    // Best-effort: file sudah terpublikasi; kegagalan fsync direktori
    // hanya melemahkan jaminan durabilitas, bukan kebenaran isi.
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* abaikan */ }
    }
  }
}

/** Rename temp -> tujuan + fsync direktori (best-effort). */
export function publishAtomicSync(tmpPath, filePath) {
  fs.renameSync(tmpPath, filePath);
  fsyncDirBestEffort(filePath);
}

/** Tulis buffer ke filePath secara atomik, mempertahankan mode file lama. */
export function writeFileAtomicSync(filePath, buffer) {
  let existingMode;
  try {
    existingMode = fs.statSync(filePath).mode & 0o777;
  } catch {
    existingMode = undefined;
  }
  const tmpPath = tempPathFor(filePath);
  let fd = null;
  try {
    fd = existingMode !== undefined
      ? fs.openSync(tmpPath, "w", existingMode)
      : fs.openSync(tmpPath, "w");
    if (existingMode !== undefined) fs.fchmodSync(fd, existingMode);
    fs.writeFileSync(fd, buffer);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    publishAtomicSync(tmpPath, filePath);
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* abaikan */ }
    }
    try { fs.rmSync(tmpPath, { force: true }); } catch { /* abaikan */ }
    throw err;
  }
}

/** Salin file ke tujuan secara atomik (tujuan hanya muncul saat lengkap). */
export function copyFileAtomicSync(srcPath, destPath) {
  const tmpPath = tempPathFor(destPath);
  try {
    fs.copyFileSync(srcPath, tmpPath);
    const fd = fs.openSync(tmpPath, "r");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    publishAtomicSync(tmpPath, destPath);
  } catch (err) {
    try { fs.rmSync(tmpPath, { force: true }); } catch { /* abaikan */ }
    throw err;
  }
}
