# Ledger Port Besar 2026-12-05

**Basis:** 9router v0.5.112→v0.5.128 (`UPSTREAM-9ROUTER-v0.5.128.md`, 115 PORTABLE) + OmniRoute delta (`OMNIROUTE-DELTA-2026-12-05.md`). Egar menyetujui SEMUA scope, termasuk long_context haiku-5-5. Koordinator: Merlin (subagent). **JANGAN commit/push** — parent yang verifikasi + commit + push di akhir.

**Aturan file bersama:**
- `open-sse/providers/capabilities.js` + `pricing.js` → HANYA agen W1-C.
- `open-sse/providers/registry/**` → HANYA agen W1-B. `registry/index.js` + `adapters.manifest.js` auto-generated — JANGAN diedit manual; koordinator regenerasi sentral setelah semua kerja registry selesai.
- `open-sse/executors/base.js` → HANYA agen W2-A (hook antigravity429Guard).
- `open-sse/providers/shared.js` (CLAUDE_CLI_VERSION) → HANYA agen W2-D.
- `src/shared/constants/providers.js` → HANYA agen W1-B (wave 1).

## Wave 1 (paralel)

| Agen | Area | Status |
|---|---|---|
| W1-A | Urgent + executor/utils kecil | ⏳ berjalan |
| W1-B | Registry only (9router + OmniRoute) | ⏳ berjalan |
| W1-C | capabilities.js + pricing.js only | ⏳ berjalan |
| W1-D | Translator/streaming/systemone | ⏳ berjalan |
| W1-E | Dashboard/CLI/misc | ⏳ berjalan |

## Wave 2 (setelah Wave 1 terverifikasi)

| Agen | Area | Status |
|---|---|---|
| W2-A | Bundle Antigravity (berurutan 7 commit) + 2ed59a16 + 8a833631 + 90e72931 + cdcd09cc + a3039ab1 | ⏳ menunggu |
| W2-B | Bundle Hydrogen/Kiro (setelah W2-A) | ⏳ menunggu |
| W2-C | Cloudflare systemone + proxy-pools multipart | ⏳ menunggu |
| W2-D | Fingerprint Claude 85e9243f bertahap (a) lalu (b) + 43bc940e + 82d298f2 + f4f5f183 | ⏳ menunggu |
| W2-E | Fitur OmniRoute (IP-bucket cooldown, STRICT_ZERO_COST, error rules, effort tiers /v1/models, health sweep pacing, GLM-5.3 effort z.ai, 7abc190d) | ⏳ menunggu |
| W2-F | Medium 9router (Alibaba, OpenDesign/DeepRelay, synthetic.new, clinepass, commandcode live, sensenova intl, nvidia harden, opencode retry, proxyFetch keep-alive, codex SSE/quota/native-image, DPI, trustedOrigins, azure, elevenlabs, tts, dsb.) | ⏳ menunggu |

## Deps (koordinator, di akhir)

- `e180e752`: bump next 16.4.6, node-forge ^1.4.3, vitest ^4.1.12 — setelah semua kerja kode selesai, sebelum verifikasi akhir.

## Ported

_(diisi per wave)_

## Skipped (dengan alasan)

- SUDAH ADA (bukan bagian dari 115 PORTABLE, tidak dikerjakan): `94f141dd` (undici 7.x sudah), `8650b046` (tray stderr sudah; sisa onReady/onError + handshake 3 dtk tidak dikerjakan), `597ee684` (inti qoder sudah; sisa helper applyQoderModelNames tidak dikerjakan), `3a936d13` (SearXNG setara via NO_AUTH_PROVIDER_IDS).
- JANGAN PORT (sesuai laporan): semua RTK (5 commit), token-saver REA `fdd942de`, commit klaster haiku `8aef7480` utuh, GPT-6, muse-spark-1.2, bulk 118 varian effort Cursor, semua web-lane, `agnes-cn`/`alibaba-cn`, `gitlawb/gmi`, bump undici 8, wilayah Tier C.

## Verifikasi

_(diisi setelah tiap wave: ESLint + vitest terfokus + build; akhir: suite penuh + stash A/B + npm start 20127)_

## Verifikasi Wave 1 (koordinator, 2026-12-05)

- Index registry diregenerasi: `node scripts/generate-registry-index.mjs` → 347 entri; `adapters.manifest.js` ikut ter-update. 95 file berubah (1625+/486−) saat itu.
- ESLint semua file tersentuh: 9 error, 50 warning — 0 error baru (9 error dashboard identik di HEAD, dibuktikan `git stash push --keep-index` + ESLint + `git stash pop`).
- Vitest terfokus (22 file, 262 test): 261 lolos, 1 gagal pre-existing (`openai-to-claude.test.js` "omits empty Read pages tool argument" — gagal juga di HEAD).
- Perbaikan koordinator saat verifikasi (bukan agen):
  - `open-sse/services/accountFallback.js`: tambah `requestScoped: true` pada return cabang 400 (flag upstream `5cdcddf5`; inert lokal, tak ada consumer).
  - `tests/unit/opencode-fingerprint.test.js`: ekspektasi `terminal` → `run_command` (alias dari `95dafae3`).
  - `tests/unit/opencode-go-muse-spark-responses.test.js`: URL zen basi → inference; ekspektasi max_output_tokens 2048 → 6144 (floor token-budget P1, berlaku sejak Okt 2026).
  - `tests/unit/account-fallback-4xx.test.js`: ekspektasi tambah `requestScoped: true`.
  - `tests/unit/ollama-ndjson-stream-guard.test.js`: tambah `ensureTranslatorsForRequest(CLAUDE, OLLAMA)` — akar masalah: translator lokal lazy-load (upstream static import); test tidak me-load pasangan ollama:openai + openai:claude sehingga chunk lolos mentah. BUKAN bug produksi (chatCore memanggil ensureTranslatorsForRequest). File debug `zz-dbg-ollama.test.js` dihapus.
  - `open-sse/providers/capabilities.js`: pin Mistral Large 4 ke 1M dari `213558f1` (bagian capabilities; `PROVIDER_CAPABILITIES.mistral`: large-latest/large-4/large-4-0 → contextWindow 1048576).
- `npm run build` HIJAU.

## Verifikasi Wave 2a (koordinator, 2026-12-05)

- Agen: W1.5 (gap), W2-A (Antigravity), W2-C (Cloudflare systemone), W2-D (fingerprint Claude), W2-E (fitur OmniRoute). 169 file berubah (4554+/1132−) saat itu; index registry diregenerasi (347 entri).
- ESLint semua file berubah (213 file): 17 error, 56 warning — dibuktikan IDENTIK di HEAD via `git stash push -u` + ESLint 11 file dashboard + `git stash pop` (17 error HEAD = 17 error kini). 0 error baru.
- Perbaikan koordinator saat verifikasi:
  - `open-sse/providers/shared.js`: `ANTIGRAVITY_IDE_VERSION` 2.24.0→2.33.0 (hunk `05fa58b8` yang yatim — W2-A tidak menyentuhnya karena milik W2-D, W2-D tidak mengerjakannya karena brief-nya hanya CLAUDE_CLI_VERSION). 5 test Antigravity yang gagal karena ini kini lolos.
  - Snapshot `tests/translator/__snapshots__/golden-url-header.test.js.snap`: 10 entri baru ditulis untuk 5 provider registry baru W1-B (glmt, kimi-coding, kimi-coding-apikey, volcengine-agent-plan, volcengine-coding-plan); nilai URL terverifikasi cocok registry (z.ai, kimi.com, volces.com). Kegagalan golden kembali ke 13 = set HEAD.
- Vitest terfokus Wave 2a: semua lolos kecuali pre-existing yang dibuktikan di HEAD via stash A/B penuh: `claude-header-forwarding` 1 (gotScraping routing), `combo-caps-resolver` 2, `openai-to-claude` 1 (Read pages), golden-url-header 13 (snapshot usang/region).
- `npm run build` HIJAU.
- Catatan wave: W2-D (b) rewrite cloaking mendarat sebagai file utuh upstream (fungsi baru belum ter-wire — wiring `85e9243f` di default.js/chatCore/auth.js jadi W2-D2 setelah W2-B); W2-E membuat `open-sse/services/commandcodeModels.js` sehingga blokir build W2-D teratasi; W2-E SKIP STRICT_ZERO_COST + health sweep (prasyarat tidak ada) + GLM-5.3 effort z.ai (sudah ada lokal); W1.5 SKIP blok test "reasoning follows protocol" (butuh `d07e5bc3` → dilipat ke W2-B).

## Verifikasi Wave 2b (koordinator, 2026-12-05)

- Agen: W2-B (Hydrogen/Kiro + thinking: `109e4816`, `ada236da`, `767d7aeb`, `1da78e2b`+`0957919c`, `626a0684`, `3f10b90c`, `df51ed77`, `d07e5bc3`). Index registry diregenerasi (347 entri).
- ESLint semua file berubah (246 file): 17 error (file+baris IDENTIK dengan Wave 2a), 57 warning — 0 error baru.
- Vitest terfokus W2-B (16 file, 259 test): semua lolos.
- Pre-existing yang dibuktikan di HEAD via stash A/B penuh: `openai-to-kiro.test.js` 19 gagal + `kiro-external-idp.test.js` 1 gagal (identik 20 gagal di HEAD).
- Perbaikan koordinator: blok test upstream `633c82f5` "reasoning follows the selected protocol" di-port ke `tests/unit/opencode-go-transport-routing.test.js` (helper `route()` + `bodyOverrides`/`sentBody` + 7 test baru; prasyarat `d07e5bc3` sudah mendarat di W2-B) — 32/32 lolos. (Klaim W1.5/W2-B soal blok ini saling bertentangan terselesaikan: bloknya memang tidak ada lokal karena W1.5 hanya mem-port helper, bukan describe-nya.)
- `npm run build` HIJAU.
- Catatan: `thinkingFormat: "anthropic"` haiku-5-5 TIDAK diubah (sesuai instruksi); baseline JSON masih menyimpan URL lama `zen/go` untuk opencode-go (stale vs registry `inference/go`) — sengaja tidak disentuh, hanya dicatat.

## Verifikasi Wave 2-D2 (koordinator, 2026-12-05)

- Agen: W2-D2 (wiring `85e9243f`: default.js, chatCore.js, formats/claude.js, usage.js, src/sse/handlers/chat.js, src/sse/services/auth.js + test baru translator-helpers-edge). Index registry diregenerasi (347 entri).
- ESLint semua file berubah: 17 error (IDENTIK Wave 2a/2b), 57 warning — 0 error baru.
- Vitest terfokus W2-D2 (11 file): 15 gagal = 13 golden (set pre-existing HEAD) + 1 claude-header-forwarding + 1 translator-helpers-edge ("hoists mid-conversation system") — ketiganya dibuktikan pre-existing di HEAD via stash A/B penuh.
- Hunk `85e9243f` di `open-sse/services/combo.js` di-SKIP agen sebagai Tier C (ketahanan combo, bukan fingerprint) — keputusan benar, sesuai larangan.
- `npm run build` HIJAU.

## Verifikasi Wave 2-F (koordinator, 2026-12-05)

- Agen: W2-F (medium 9router, 18 item: `dbe446d0`, `db83e88b`, `ebe398a9`, `402230ed`, `5f925cf9`, `fa73c938` verifikasi, `14b27dc7`, `2275bc0d`, `989b1eec`, `963787f7`, `6677f5ab`+`64052a99`, `783c9325`+`a6d3cdbf`, `736be957` DPI saja, `bb4d86d4`, `0641ab75`, `72ad720c`, `a851a89c` non-registry, `a4069daf`). Index registry diregenerasi (351 entri).
- Perbaikan koordinator saat verifikasi:
  - Hunk `0641ab75` di `src/app/api/v1/models/route.js` (publikasi pool Azure di /v1/models) diterapkan sentral + `it.skip` di `tests/unit/azure-deployment-pool.test.js` dibuka (test kini lolos).
  - `tests/unit/sensenova-intl-provider.test.js` 4 gagal diperbaiki: kategori `sensenova` CN `freeTier`→`apikey` (upstream; category hanya drives UI grouping), tambah model `deepseek-flash` ke katalog CN (ada di upstream, hilang lokal), entri caps eksak `sensenova-6.8-flash-lite` 1M/131072 di `MODEL_CAPABILITIES` (upstream; intl tetap 262144/65536 via PROVIDER_CAPABILITIES), test `getExecutor` di-await (lokal async, upstream sync).
  - `image-generation.test.js` NanoBanana timeout dibuktikan pre-existing di HEAD (HEAD: 6 gagal di file itu, kini 1).
  - ESLint: 20 error di file berubah — 3 "baru" vs Wave 2b (`EmbeddingExampleCard.js:50`, `TtsExampleCard.js:86,143`) dibuktikan pre-existing via stash (HEAD: error sama di baris 40 / 74,131 — hanya geser nomor baris). 0 error baru.
- Deps `e180e752` (koordinator): next 16.1.6→^16.4.6 (terinstal 16.5.0), @next/third-parties ^16.2.9→^16.4.6, eslint-config-next 16.1.6→16.4.6, node-forge ^1.3.3→^1.4.3 (terinstal 1.4.4), vitest tests ^4.0.0→^4.1.12 (terinstal 4.1.12 via `--legacy-peer-deps`; `npm install` biasa crash arborist `edgesOut` — bug npm 10.9.4 saat resolve peer vitest). Lockfile root ikut membetulkan nama `9router-app`→`akanesia-router` (basi sejak rename) + undici ^7.19.2→^7.30.1 (transitif next; BUKAN undici 8 — tetap dilarang). `tests/package-lock.json` baru di-ignore (`tests/.gitignore`), tidak ikut commit.

## Verifikasi akhir — triase 38 kegagalan baru + suite penuh A/B (koordinator, 2026-12-05/06)

- Suite penuh pertama pasca-Wave 2-F: HEAD 100 gagal / 4745 lolos (4919 test) vs kini 132 gagal / 5331 lolos (5537 test) → 38 kegagalan BARU nama-per-nama (6 DIPERBAIKI: 5 image Codex + 1 opencode-go caps). Semua 38 ter-reproduksi standalone (bukan flaky beban).
- Triase 4 agen paralel:
  - T-Transport (7): ekspektasi test basi — URL registry opencode-go `/zen/go/v1` → `/inference/go/...` + ID baru `jev-1.14`, `ox-alpha-free` (terverifikasi upstream `7ef6df56`/`78b84935` + OmniRoute). Test diperbarui; `thinkingUnified.js` dinyatakan tidak bersalah. 38/38 lolos.
  - T-Misc (8 unik): Command Code maxOutput fallback 384000→200000 (upstream `53e2553b` + test regresi baru `commandcode-maxoutput-cap.test.js`); hapus 2 model Hermes di `registry/nous.js` (disalin dari provider lain `nous-research`, tidak ada di upstream/live); hapus 7 model mati di `registry/api-airforce.js` (tidak ada di katalog live); `CATALOG_VERSION` test 2→3; headroom test-setup (static import sebelum mock — akar: proxyFetch rawFetch undici). 42/42 lolos.
  - T-Proxy (9): AKAR TUNGGAL — `open-sse/utils/proxyFetch.js` wave memakai fetch undici sendiri sehingga mock `global.fetch` diabaikan total (request nyata → timeout). Perbaikan: transport sadar-mock (capture fetch saat import, pakai bila non-native), dispatcher kondisional, tag `__proxyFetchPatched`. 56/57 lolos (1 sisa pre-existing gotScraping).
  - T-Refresh (14): semua timeout 5000ms, akar yang sama di proxyFetch (diperbaiki agen T-Proxy saat T-Refresh bekerja); T-Refresh tidak meninggalkan perubahan file (eksperimen lazy-import dicabut setelah A/B membuktikan redundan). 25/26 lolos (1 sisa pre-existing Kiro CodeWhisperer).
- ESLint akhir semua file berubah (340 file): 20 error — semuanya pre-existing (17 set dashboard lama + 3 di Embedding/TtsExampleCard yang terbukti sama di HEAD, hanya geser baris). 0 error baru.
- Suite penuh KEDUA (pasca-triase): kini 94 gagal / 5372 lolos (5540 test) vs HEAD 100 gagal / 4745 lolos (4919) → **NOL kegagalan baru** (comm nama-per-nama kosong), **6 DIPERBAIKI** (5 image Codex + 1 opencode-go caps). Bukti nama-per-nama: `docs/merlin/fail-now.txt` vs `docs/merlin/fail-head.txt` (+ output lengkap `suite-now.txt`/`suite-head.txt`).
- `npm run build` HIJAU (pasca-triase, Next 16.5.0).
- Smoke `npm start` port 20127: `/` 307 (redirect normal), `/api/v1/models` 200 (1,1 MB, daftar model valid), `/api/health` 200; server dimatikan, port tertutup, tidak ada proses tersisa.
- Catatan: beberapa eksekusi panjang memunculkan prompt approval runtime yang timeout tanpa jawaban (`userConfirmationRequired: timed_out`) — perintah tetap berjalan dan output terkirim; tidak ada langkah yang tertunda karenanya. Satu insiden stash agen T-Refresh (2 file sempat kembali ke HEAD) sudah dipulihkan dan terverifikasi (diff `providers.js` 224 baris, `base.js` 35 baris utuh).
- Sisa string `/zen/go/v1` di `src/app/api/providers/[id]/test/testUtils.js:856` dan `src/app/api/providers/validate/route.js:445` (hardcode endpoint lama opencode-go) — belum dibersihkan, dicatat sebagai bug laten.
