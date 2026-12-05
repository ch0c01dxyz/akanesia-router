# Analisa Delta Provider/Model OmniRoute vs akanesia-router

**Cakupan:** OmniRoute ref `origin/release/v3.8.51` @ `2f42a9ac1` vs akanesia-router HEAD `1d6ad394`. Metode: ekstrak 274 file registry OmniRoute langsung dari ref (`git show`, working tree tidak disentuh), bandingkan dengan 345 file `open-sse/providers/registry/` kita; konstanta model bersama (shared.ts, agyModels.ts, dsb.) ikut di-resolve. **Read-only, dibuat 2026-12-05.**

**Angka kasar:** 15 provider benar-benar baru, ~550 ID model baru di 54 provider yang sudah ada, ~1.210 ID model hanya ada di kita. Catatan metodologi: angka "hanya di kita" sebagian artefak ekstraksi — registry programatik OmniRoute (devin, lmarena) tidak bisa di-expand penuh dari teks statis — jadi angka itu bukan bukti penghapusan.

---

## (a) Provider baru di OmniRoute

| Provider | Jenis / endpoint | Model kunci | Rekomendasi |
|---|---|---|---|
| `agnes-cn` | API key, endpoint China `api.agnes-ai.cn` | agnes-2.5-flash, **agnes-3.0-flash** | **TUNDA** — hanya relevan bila ada pengguna kunci China; agnes-3.0-flash patut dicatat |
| `alibaba-cn` | API key, DashScope domestik `dashscope.aliyuncs.com` | qwen3.8-max, qwen3.7-max/plus, qwen3.6-plus, glm-5.2, deepseek-v4-pro/flash, kimi-k2.7-code | **TUNDA** — duplikat isi `alibaba` (intl) kita; hanya untuk kunci domestik |
| `blackbox/web` | Web lane `app.blackbox.ai` | gpt-4, gpt-3.5-turbo, claude-3-opus/sonnet, gemini-pro | **SKIP** — model usang + web lane |
| `claude/web` | Web lane `claude.ai` (executor `claude-web`) | claude-fable-5, opus-5, opus-4.8/4.7/4.6, sonnet-5/4-6, haiku-4-5 | **SKIP** — butuh executor web + session cookie; modelnya sudah ter-cover via provider `claude`/`anthropic` |
| `deepseek/web` | Web lane `chat.deepseek.com` | deepseek-v4-pro/flash + varian think/search, DeepSeek-R1, V3.2 | **SKIP** — web lane; V4 tersedia via API provider lain |
| `doubao/web` | Web lane `dola.com` | dola-pro (1 model) | **SKIP** |
| `gemini/web` | Web lane `gemini.google.com/app` | gemini-3.1-pro, gemini-3.7-flash, gemini-3.1-flash-lite | **SKIP** — web lane |
| `gitlab-duo` | **OAuth**, GitLab Duo | claude-sonnet-4-6, claude-haiku-4-5 | **PORT (menengah)** — satu-satunya provider OAuth baru; butuh executor + flow OAuth GitLab |
| `gitlawb/gmi` | API key, agregator `opengateway.gitlawb.com` | 0 model terdaftar (passthrough) | **SKIP** — agregator tak dikenal, tanpa katalog |
| `glm/t` (`glmt`) | API key, z.ai coding PaaS `api.z.ai/api/coding/paas/v4` (executor `glm`) | glm-5.3 (+varian high/low/max/flash), glm-5.2, glm-5.1/5/5-turbo, glm-4.7/4.6/4.5 | **PORT (layak)** — executor `glm` sudah ada di kita; ini varian endpoint coding z.ai |
| `kimi/coding` | **OAuth**, Kimi for Coding | kimi-for-coding, kimi-for-coding-highspeed, k3 | **PORT (layak)** — jalur resmi Kimi coding; butuh executor + OAuth baru |
| `kimi/coding-apikey` | API key, varian kimi-coding | 0 model (passthrough) | **PORT bersama kimi/coding** bila dikerjakan |
| `kimi/web` | Web lane `kimi.ai` | k2d6, k3 | **SKIP** — web lane |
| `volcengine/agent-plan` | Plan subscription Volcengine | doubao-seed-2.1-turbo/2.0-lite/mini, deepseek-v4-flash/pro, kimi-k3, glm-5-2, minimax-m3, kimi-k2.6/2.7-code | **PORT (layak)** — model-model baru (doubao-seed-2.x, minimax-m3) |
| `volcengine/coding-plan` | Plan subscription Volcengine | doubao-seed-2.0-lite/2.1-turbo, deepseek-v4-flash/pro, glm-5.2, kimi-k2.7-code, minimax-m3/m2.7 | **PORT (layak)** — sama seperti agent-plan |

**Koreksi atas dugaan awal:** `tinycms`, `vertex-partner`, `perplexity-agent`, `perplexity-web`, `glm-cn`, `minimax-cn`, `opencode-go`, `opencode-zen`, dan `nous` (dulu `nous-research`) **sudah ada di kita** — bukan temuan baru. Demikian juga `tabitoken`, `hcnsec`, `cloudflare-playground`, `logfare`, dan `cursor-api` sudah di-port sebelumnya.

---

## (b) Model baru di provider yang sudah ada

Total ~550 ID baru di 54 provider. Dikelompokkan per tema (bukan daftar mentah):

**Claude generasi baru — PORT (prioritas tinggi)**
- `anthropic` +11: claude-fable-5-1, claude-fable-5, claude-opus-5, opus-4.8/4.7/4.6/4.5, claude-sonnet-5, sonnet-4.6/4.5, claude-haiku-4.5. Registry `anthropic.js` kita masih sangat tertinggal (hanya 3 model).
- Juga di `claude` +6, `vertex` +23, `vertex-partner` +14, `bedrock` +6 (claude-opus/sonnet-4.5/4.6/4.7, haiku-4.5), `github` +23.
- Catatan: butuh entri capabilities (thinking format, effort) — jangan port mentah sebagai ID saja.

**GPT 5.5 / 5.6 — PORT selektif; GPT-6 — TUNDA**
- `openai` +7: gpt-5.6, gpt-5.6-sol/terra/luna, gpt-5.5-pro, gpt-5.4-pro, gpt-4o-2024-11-20.
- `codex` +39: varian effort gpt-5.6-sol/terra/luna + **gpt-6-astra/sol/luna** (12 ID). GPT-6 belum terverifikasi keberadaannya — **jangan port sebelum verifikasi live**.
- `github` +23, `kilocode` +15, `command-code` +18 juga membawa gpt-5.5/5.6.

**Gemini 3.x — PORT**
- `vertex` +23, `github` +23: gemini-3.7-flash, 3.6-flash, 3.5-flash, 3.1-pro, 3.1-flash-lite, 2.5-pro/flash-lite. `gemini` +1 (3.1-flash-lite).

**GLM 5.x — PORT (dengan satu koreksi penting)**
- `glm` +13, `glm/cn` +11: glm-5.3-high/low/max, glm-5.3-flash-high/low/max, glm-5.2-high/max, glm-5.0, glm-5.0-turbo, glm-5v-turbo, glm-4.7-flash, glm-4.6, glm-4.5/4.5v/4.5-air.
- **GLM-5.4 TIDAK ADA di ref ini** — tidak ditemukan satu pun kemunculannya. Jangan port GLM-5.4 dari sumber ini (sumber 9router yang lebih baru memilikinya — lihat `UPSTREAM-9ROUTER-v0.5.128.md`).
- Terkait: CHANGELOG mencatat dukungan GLM-5.3 (`reasoning_effort` → tier UX 5.2) di provider z.ai — relevan untuk `zai.js` kita yang sudah punya glm-5.3.

**Kimi K3 — PORT**
- kimi-k3 muncul di `cline`, `nvidia`, `qoder`, `volcengine/*`, `perplexity/agent`, `tinycms`; varian effort kimi-k3-max/high/low di `cursor` dan `opencode/go`; k2d6 di `kimi/web`. Kimi-k3 sudah ada di 10 provider kita (llm7, tokenrouter, moonshot, dsb.) — tambahkan ke provider yang belum punya.

**DeepSeek V4 — PORT**
- deepseek-v4-pro/flash (+varian think/search) di `deepseek/web`, `fireworks`, `qoder`, `tokenrouter`, `vertex`, `volcengine/*`, `opencode` (versi `-free`). `deepseek` +1: deepseek-flash.

**Qwen 3.5–3.8 — PORT**
- qwen3.8-max, qwen3.7-max/plus, qwen3.6-plus/27b/35b-a3b di `alibaba/cn`, `groq`, `siliconflow`, `kilocode`, `qoder`, `command-code`.

**MiniMax M2.5 / M2.7 / M3 — PORT**
- minimax-m3, minimax-m2.7, minimax-m2.5-highspeed di `kiro`, `qoder`, `volcengine/*`, `codebuddy-cn`, `cline`.

**Lainnya, PORT selektif**
- `nvidia` +11: kimi-k3, deepseek-v4-pro/flash-0813/0731, nemotron-3-super/nano/lightning, gemma-4-31b-it, gpt-oss-120b.
- `xai` +5: grok-4.3, grok-4.20-0309 (reasoning/non-reasoning), grok-build-0.1; `grok-cli` +2 (grok-4.6).
- `opencode` +6: deepseek-v4-flash-free, hy3-free, north-mini-code-free — **PORT**; tapi **muse-spark-1.2 / 1.2-contributor-free / muse-spark-1.3 (non-contributor) — TUNDA**, dulu dihapus dari kita karena tidak free, perlu verifikasi live dulu. `opencode/go` +28 sebagian besar varian effort model yang sudah dikenal (glm-5.2-high/max, kimi-k3-max, mimo-v2.5-high/max, muse-spark-1.2/1.3-contributor-minimal…xhigh, grok-4.5-low/medium/high, hy3-none/low/high, ox-alpha-free) — port seperlunya. `opencode/zen` +2: hy3-free, laguna-s-2.1-free — **PORT**.
- `siliconflow` +55: mayoritas model open-weight (Qwen3/3.5, GLM-4.5–5V, Kimi K2, DeepSeek V3, ERNIE-4.5, Hunyuan) — **PORT sebagian**, pilih yang relevan.
- `mistral` +3 (medium-3-5, small-latest, devstral-latest), `cohere` +3, `together` +2, `tencent` +4, `openrouter` +1 (`auto`), `api-airforce` +7, `bazaarlink` +9, `byteplus` +3, `cerebras` +1, `cloudflare-ai` +1, `kiro` +2, `llm7` +4, `mlx` +1, `nous` +1 (Hermes-4-70B), `huggingface` +5, `dahl` +1, `kilo-gateway` +2, `aihorde` +1 (Cydonia-24B-v4.3) — **PORT** (kecil, murah).

**SKIP (bulk varian effort)**
- `cursor` +118: hampir semuanya varian thinking-effort (`-thinking-max/xhigh/high/medium/low`, `-fast`) dari model yang sudah ada. Jangan port sebagai 118 ID mentah — pola ini sebaiknya di-generate dari mekanisme effort yang sudah ada, kecuali Combo Builder memang butuh daftar eksplisit.
- `grok-web` +3 (`expert`, `heavy`, `grok-420-computer-use-sa`) — web lane, skip.

---

## (c) Ringkasan rekomendasi

| Kategori | Keputusan |
|---|---|
| Provider baru `glm/t`, `kimi/coding` (+apikey), `volcengine/*-plan`, `gitlab-duo` | **PORT** — 6 entri, nilai nyata |
| Provider baru `agnes-cn`, `alibaba-cn` | **TUNDA** — hanya untuk kunci China |
| Provider baru `*/web` (blackbox, claude, deepseek, doubao, gemini, kimi) + `gitlawb/gmi` | **SKIP** |
| Claude 4.5–5 / Fable 5, Gemini 3.x, GPT 5.5/5.6, GLM 5.x, Kimi K3, DeepSeek V4, Qwen 3.5–3.8, MiniMax M2.5/M2.7/M3, Grok 4.5/4.6 | **PORT** — dengan entri capabilities |
| GPT-6 (codex), muse-spark-1.2 (opencode) | **TUNDA** — verifikasi live dulu |
| GLM-5.4 | **TIDAK ADA di ref** — jangan port dari sini |
| Cursor +118 varian effort | **SKIP** bulk — generate dari pola, bukan daftar |
| Model hanya-di-kita (~1.210 ID) | Bukan aksi port; tapi periksa `opencode` −13 (mimo-v2.6-flash-free, big-pickle, beam-free, glm-5.3-flash-free, jev-1.13-free, dsb.) — OmniRoute sudah menghapusnya, kemungkinan mati upstream; refresh katalog P2 kita akan mengonfirmasi |

---

## (d) Fitur non-registry menonjol (CHANGELOG [Unreleased], pasca v3.8.51 2026-09-29)

1. **STRICT_ZERO_COST** — mode `freeAccessPolicy: "strict"` (opt-in, default off): kandidat auto-combo diverifikasi keras terhadap live quota + economic safety per koneksi sebelum dispatch; koneksi multi-akun dipersempit ke yang terverifikasi `SAFE`. Relevan sebagai penguat routing free kita (di luar Tier C, ini safety routing).
2. **Cooldown IP-bucket keluarga opencode** (#10920): bila satu koneksi opencode kena 429 (`quota_exhausted`/`rate_limit_exceeded`) dan kuota di-bucket per egress IP, **semua** koneksi keluarga itu yang berbagi IP di-cool-down bersama — satu panggilan gagal terjamin per episode, bukan N. Sangat relevan dengan bridge + direct lanes kita (kita baru punya cooldown tracker 30 dtk per-lane).
3. **GLM-5.3 + reasoning-effort mapping di provider z.ai** (#10896): `reasoning_effort` dipetakan ke tier UX 5.2 yang sudah ada. Relevan — `zai.js` kita sudah punya glm-5.3, tinggal mapping effort-nya.
4. **Pacing credential health sweep** (#8443): `provider_connections.healthCheckInterval` (menit, 0 = tidak pernah) + default global `CREDENTIAL_HEALTH_CHECK_INTERVAL`; interval yang sama juga mengatur refresh OAuth. Relevan untuk Proxy Relay Health Monitor kita.
5. **Per-provider error rules via settings** (#11104): operator bisa deklarasi aturan error per provider di `settings.providerErrorRules` (substring case-insensitive, maks 50 aturan) tanpa patch katalog — dikonsultasi sebelum registry bawaan. Relevan untuk klasifikasi error/kuota kita.
6. **Reasoning-effort tiers di `/v1/models`** (`capabilities.effort_tiers`, learned set) + alias effort Muse Spark 1.2 di opencode-go Combo Builder — relevan dengan mekanisme suffix effort kita.

**Sudah di-port sebelumnya (bukan temuan baru):** Cloudflare AI Playground (`cfp`), Logfare, `cursor-api`, TabiToken/HCNSec multi-protocol, AI Horde key validation via `/v2/find_user`.

**Sengaja TIDAK direkomendasikan:** RTK/Caveman di worker-thread pool (aturan Egar — jangan sentuh RTK/Ponytail); `maxGlobalAttempts` combo configurable (#11134) — menyentuh ketahanan combo, masuk wilayah Tier C, perlu keputusan Egar dulu; fitur Radar/MCP feed, video bridge (FFmpeg broker), dan dashboard Essentials/Traffic Inspector — besar, di luar scope delta ini.

---

**Catatan akhir:** temuan terbesar bukan satu provider, melainkan generasi model baru yang serentak (Claude 5/Fable 5, GPT 5.6, Gemini 3.6/3.7, GLM 5.3, Kimi K3, DeepSeek V4, Qwen 3.8, MiniMax M3) — registry `anthropic.js` kita yang hanya berisi 3 model adalah yang paling tertinggal dan paling murah diperbaiki.
