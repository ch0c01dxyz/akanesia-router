// Decoder audio bersama untuk STT (diport dari upstream codexSttAudio.js,
// HANYA decoder-nya — jalur Codex STT tidak ikut dibawa). Dipakai Gemini Live
// untuk mengubah kontainer unggahan (wav/mp3/...) menjadi PCM s16le mono.
//
// ffmpeg adalah binary eksternal: di mesin tanpa ffmpeg (mis. Windows tanpa
// instalasi ffmpeg) spawn gagal ENOENT dan di sini diubah menjadi error 503
// yang jelas — bukan crash. Audio PCM mentah 16 kHz melewati decoder ini
// sama sekali (lihat geminiLiveStt.js), jadi jalur itu tetap jalan tanpa ffmpeg.
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_SECONDS = 120;

function failure(status, message) { return Object.assign(new Error(message), { status }); }

export async function decodePcmAudio(file, signal, sampleRate) {
  if (file.size > MAX_AUDIO_BYTES) throw failure(413, "Audio melebihi batas ukuran");
  signal?.throwIfAborted();
  const maxPcmBytes = MAX_AUDIO_SECONDS * sampleRate * 2;
  const directory = await mkdtemp(join(tmpdir(), "akanesia-stt-"));
  try {
    const input = join(directory, "input");
    await writeFile(input, Buffer.from(await file.arrayBuffer()), { mode: 0o600 });
    return await new Promise((resolve, reject) => {
      const child = spawn("ffmpeg", [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1",
        "-protocol_whitelist", "file,pipe", "-format_whitelist", "wav,mp3,mov,matroska,webm,ogg,flac,aac",
        "-i", input, "-map", "0:a:0", "-vn", "-t", String(MAX_AUDIO_SECONDS + 0.01),
        "-threads", "1", "-ac", "1", "-ar", String(sampleRate), "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1",
      ], { stdio: ["ignore", "pipe", "ignore"], signal, timeout: 15000, killSignal: "SIGKILL" });
      const chunks = [];
      let size = 0;
      let tooLong = false;
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > maxPcmBytes) { tooLong = true; child.kill("SIGKILL"); }
        else chunks.push(chunk);
      });
      child.on("error", (error) => {
        if (error.code === "ENOENT") {
          reject(failure(503, "ffmpeg tidak ditemukan di server: transkripsi format audio ini memerlukan ffmpeg (pasang ffmpeg dan pastikan ada di PATH), atau kirim audio PCM mentah 16 kHz (audio/pcm;rate=16000)"));
        } else if (signal?.aborted || error.name === "AbortError") {
          reject(failure(504, "Transkripsi dibatalkan"));
        } else {
          reject(failure(504, "Konversi audio kehabisan waktu"));
        }
      });
      child.on("close", (code) => {
        if (tooLong) reject(failure(400, `Durasi audio melebihi ${MAX_AUDIO_SECONDS} detik`));
        else if (code !== 0 || size === 0) reject(failure(400, "Audio tidak valid atau formatnya tidak didukung"));
        else resolve(Buffer.concat(chunks, size));
      });
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
