# Analisa Kompatibilitas Upstream 9router v0.5.112 → v0.5.128

**Basis:** upstream `~/workspace/9router` master `1f3117cd` (v0.5.128) vs akanesia-router HEAD `1d6ad394`. Range: `1fe586bb` .. `1f3117cd` — **144 commit**. Read-only, dibuat 2026-12-05.

**Ringkasan:** SUDAH ADA **4** · PORTABLE **115** · JANGAN PORT **11** · TIDAK RELEVAN **14**.

---

## 1. SUDAH ADA (4)

- `94f141dd` fix(transport): undici tetap 7.x — lokal sudah `undici ^7.30.1` + `engines >= 24`.
- `8650b046` fix(tray): tray gagal start sudah dilaporkan lokal via log stderr; hanya callback `onReady/onError` + timeout handshake 3 dtk yang belum ada.
- `597ee684` fix(qoder): inti sudah ada (`routableQoderModels()` sudah sertakan model `enable:false`); sisa helper `applyQoderModelNames` untuk sinkron display name belum ada.
- `3a936d13` fix(combos): SearXNG di picker Web Search sudah setara via `NO_AUTH_PROVIDER_IDS` di `ModelSelectModal.js`.

---

## 2. PORTABLE (115)

### 2a. Mendesak — upstream melaporkan kerusakan aktif

- `e3b0ec5f` fix(web-fetch): migrasi Firecrawl scrape v1 → v2 — **kecil**; v1 dimatikan 10 Desember.
- `aaf9b65f` fix(codex): advertise Codex CLI 0.167.1 — **kecil**, 1 baris; backend menolak `gpt-6.1-sol` dengan CLI 0.159.0 (HTTP 400 sejak 2026-11-10).
- `7ef6df56` fix(opencode-go): pakai endpoint inference saat ini — **kecil**, ~6 file string swap; endpoint lama `/zen/go/v1` kini 403 untuk personal/Teams key.

### 2b. Kecil — registry / kapabilitas / satu baris

- `5cfa866f` fix(commandcode): seed `zai-org/GLM-5.4` di registry — **kecil**, 1 baris + test.
- `25ec5b68` fix(capabilities): GLM-5.4 (1M context, thinking tak bisa dimatikan) — **kecil**; lokal belum punya GLM-5.4 sama sekali.
- `a7cbf256` fix(nvidia): `minimax-m3.1-flash` + `thinkingFormat: openai` — **kecil**; tanpa ini pola global minimax mengirim objek `thinking` yang ditolak NIM 422.
- `53e2553b` fix(capabilities): fallback Command Code `maxOutput` 384000 → 200000 — **kecil**; gateway menolak `max_tokens` > 200k.
- `60a1b365` feat(commandcode): tambah `gemini-4-carbon` + `claude-fable-5-2` — **kecil**, 2 baris registry; bukan klaster haiku.
- `12e7930e` fix(claude): retire Fable 5.1 dari katalog — **kecil**; lokal masih mengiklankan `claude-fable-5-1` (caps/pricing 5.1 tetap dipertahankan sesuai upstream).
- `10b0afa4` feat(claude): tambah Claude Fable 5.2 + iklan Claude Code 2.1.290 — **kecil-sedang**; lokal belum ada `fable-5-2` sama sekali.
- `4c7804ef` fix(pricing): tarif `gemini-4-*` riil ($2/$10) — **kecil**, 1 pola `PATTERN_PRICING`.
- `5e54377b` fix(xiaomi-tokenplan): update model list — **kecil**, 1 file (`mimo-v2.6-pro/flash`, `mimo-v2.5-asr`).
- `b9c34543` feat(sensenova): tambah `sensenova-6.8-flash` + `glm-5.3` — **kecil**, 2 baris registry.
- `896ef10c` feat(codex-image): tambah GPT Image 2.6 — **kecil**, registry + `imageProviders/codex.js`.
- `7d32657c` fix(kimi): kenali context limit Kimi K3.1 Code (`k3.1-pro`, `k3.1-pro-highspeed`) — **kecil**.
- `ba3bba47` fix(nvidia): iklankan tools + window 1M Nemotron 3 Ultra — **kecil**, 1 entri caps.
- `374e17b8` feat(codex): tambah GPT 6.2 Sol dan Astra — **kecil** registry, **prasyarat wajib** bump `CODEX_CLI_VERSION` 0.159.0 → ≥0.166.0 (lihat `aaf9b65f`).
- `3f10b90c` fix(kiro): `auto` vision-capable + resolve alias di capacity adapter — **kecil**.
- `82d298f2` fix(claude): tool native CC jangan disuffix saat cloaking — **kecil**.
- `f597cd2d` fix(translator): tutup tool call Claude tanpa input dengan `"{}"` — **kecil**.
- `25e67940` fix(zed): tolak output acak fallback PKCS#1 v1.5 — **kecil**.
- `201f4700` fix(cli): default Sonnet CLI → `claude-sonnet-5-5` — **kecil**; model lama pensiun 30 Nov 2026 (404), bukan klaster haiku.
- `4bdec1c8` fix(nvidia): coerce tool schema + drop minimax thinking — **kecil**.
- `cdcd09cc` fix(antigravity): strip `~optional` dari tool schema — **kecil**, 1 string.
- `a3039ab1` fix(dedupe): drop `tool_reference` blocks penama tool yang di-strip — **kecil**.
- `e3139a43` fix(runtime): install runtime lokal saat npm hook global — **kecil**, 1 flag `--global=false`.
- `626a0684` fix(thinking): pertahankan budget thinking DeepSeek eksplisit di compat node — **kecil**.
- `333d249d` fix(kiro): hentikan splice region tak terlayani ke hostname — **kecil**, allowlist region.
- `7ba1d1ca` fix(gemini): MIME konkret untuk remote image — **kecil** (lokal masih `image/*`, Antigravity 400).
- `cff5328b` fix(thinking): pertahankan intent di tool-result turn OpenAI — **kecil**.
- `0cf07ccf` fix(fal): validasi API key baru lewat katalog model — **kecil**.
- `f4f5f183` fix(claude): rename `tool_reference` saat cloaking — **kecil**.
- `7372d38d` fix(translator): selalu emit `is_error` bool untuk wire Zed — **kecil** (+ update snapshot).
- `f8fd61aa` fix(ui): hubungkan label ke input via `htmlFor` — **kecil**, 1 baris, a11y.
- `97b2c545` fix(compat): berhenti iklankan zstd bila runtime tak bisa decode — **kecil**; lokal masih hardcode zstd di 2 tempat.
- `bf5c4192` fix(validate): kirim `x-opencode-session` saat validasi opencode-go — **kecil**, 1 header.
- `ef55a10c` fix(qoder): signing upload image dengan panjang multipart — **kecil**.
- `6e3c16a1` fix(usage): format token miliaran/triliunan (B/T) di grafik — **kecil**.
- `3ecbfbed` fix(i18n): simpan bahasa dashboard di browser — **kecil**.
- `95dafae3` fix(opencode): alias tool name mengandung "terminal" di free tier — **kecil**; free tier jawab 429 tanpa alias.
- `78b84935` feat(opencode-go): tambah Jev System One (`jev-1.14`, kind `systemone`) — **kecil**; tidak mengubah default Smart Router (tetap drex-max); `systemoneCore.js` lokal belum punya lane opencode-go.
- `a63ed187` fix(stream): kecualikan NDJSON Ollama dari non-SSE guard — **kecil**; deep-scan `1d6ad394` memperbaiki NDJSON di `ollamaTransform.js` tapi guard ini luput.
- `bcab1426` fix(tls): default kurva ECDH `X25519:P-256:P-384` — **kecil**; lokal belum punya konstanta itu.
- `df51ed77` fix(oauth): try/catch error jaringan/parse di `refreshKiroToken` — **kecil**.
- `84fac8ce` fix(codebuddy): util `codebuddyStream.js` (satu `[DONE]`) — **kecil**.

### 2c. Kecil–sedang — translator / streaming / executor

- `9ae6e147` fix(stream): satu sentinel `[DONE]` di passthrough — **kecil**, risiko kecil-sedang; lokal eksplisit mempertahankan quirk duplikasi `[DONE]` di `stream.js:53-54` (upstream menautkan ke OpenCode #5592).
- `213558f1` fix(mistral): `text_delta` string + pin Large 4 ke 1M — **kecil-sedang** (jalur streaming translator).
- `ef2af4de` fix(translator): pertahankan semua hasil tool Gemini paralel + follow-up — **kecil**; lokal masih `return` di `functionResponse` pertama.
- `a6d3cdbf` fix(codex-image): tangani kegagalan image tool upstream — **kecil**.
- `93bec5d8` fix(fetch): hormati format output Jina/Tavily — **kecil**.
- `3ca04639` fix(codebuddy-intl): teruskan system prompt klien + sanitasi identitas agen — **kecil**.
- `633c82f5` fix(opencode-go): Claude reasoning di transport Messages — **kecil**.
- `befb210b` fix(gemini): tulis ulang sanitizer skema (allowlist proto Gemini) — **sedang**, risiko sedang; rewrite 338 baris, perlu test skema.
- `a61b5a6f` fix(translator): pertahankan cache marker Claude untuk DashScope — **sedang**.
- `971ae638` fix(translator): jaga billing header klien keluar dari system prompt Claude yang di-cache — **kecil**; separuh sudah ada lokal (`stripAnthropicBillingHeader`), sisa pemindahan helper + stripping di join system.
- `4e548583` fix(models): context limit combo seat + window model gratis OpenCode — **kecil-sedang**; `comboSeatCapabilities` lokal tak strip suffix `(max)`, entri gratis (`longcat-2.5-free`, `iceman-free`, `jev-1.13-free`, `hy4-flash-free`, `tidepool-alpha-free`, dll.) belum ada di `capabilities.js`; default Smart Router tetap `drex-max`.
- `a0cf3dd6` fix(models): publikasikan limit untuk custom catalog gateway — **kecil-sedang**; lokal `CATALOG_VERSION = 2` (upstream 3), bump memaksa rebuild katalog saat sync berikutnya.
- `7abc190d` feat(models): expose `thinking_levels` + generate opencode effort variants — **kecil**; `getThinkingLevels` sudah ada lokal, tinggal expose di `/v1/models`.
- `35b920c6` fix(systemone): unwrap envelope `{ result }` Cloudflare — **kecil**, 6 baris + test; lokal membaca `usage` langsung tanpa unwrap.
- `ecb4d49e` fix(cloudflare-ai): prune model pensiun + tambah pengganti aktif — **kecil**, registry saja.
- `f5f3d396` fix(proxy-pools): upload worker Cloudflare sebagai multipart rakitan manual — **kecil**; `FormData` native gagal diserialisasi fetch undici (415).
- `3ae3a417` fix(minimax): timeout response-header per-region + deteksi connect-timeout — **kecil**.
- `402230ed` fix(synthetic): validasi key lewat `/v2/quotas` — **kecil**; lokal masih `/openai/v1/models` (publik, tak bedakan key salah).
- `ec165e1c` fix(stt): pakai undici FormData agar multipart terserialisasi — **kecil**; lokal pakai global `FormData` (polyfill Next.js bisa gagal jadi `[object FormData]`).
- `ce1e0c3c` fix(quota): tangkap reset Claude yang terlewat antar tick auto-ping — **kecil-sedang**.
- `fe0d1a29` fix(usage): tampilkan `output_tokens` Claude di detail request — **kecil**.

### 2d. Sedang — provider / layanan baru

- `dbe446d0` fix(providers): Alibaba Token Plan dual-endpoint + akuntansi usage — **sedang**, risiko sedang; `qwencloud.js` baru belum ada + perbaikan `mergeUsage`.
- `db83e88b` feat(providers): tambah OpenDesign Go + DeepRelay — **sedang-besar**; 4 file baru (registry + usage service); sekaligus mengisi kekosongan `services/usage/synthetic.js` lokal.
- `ebe398a9` feat(providers): tambah synthetic.new — **kecil-sedang**; gabungkan dengan `db83e88b` (butuh `services/usage/synthetic.js` + wiring).
- `850eb573` fix(dashboard): tipe custom model eksplisit — **kecil-sedang**; lokal masih menurunkan tipe dari `caps.stt`.
- `201e81fb` fix(usage): tampilkan MiniMax desktop lease usage — **kecil-sedang**; perlu passthrough `authType` di `usage.js`.
- `12256f72` feat(proxy-pools): filter status + Shift+click range selection — **kecil-sedang**, UI-only.
- `5f925cf9` feat(clinepass): quota tracker — **sedang**; perlu `services/usage/clinepass.js` + wiring + verifikasi live.
- `fa73c938` fix(providers): resolve CommandCode dari katalog live — **sedang**; perlu `services/commandcodeModels.js` + verifikasi live + fail-open.
- `14b27dc7` fix(sensenova): provider internasional (`token.sensenova.ai`) — **sedang**; perlu verifikasi live intl + regresi CN.
- `2275bc0d` fix(nvidia): harden NIM — **sedang**; caps Nemotron 3.5/3-nano baru + rule `degraded` + hardening `paramSupport.js`.
- `989b1eec` fix(opencode): retry free-lane overload 429 + drop session ditolak — **sedang**, risiko sedang; **tidak bentrok** dengan cooldown/P4 lokal (upstream tak pernah retry 429 kuota); perlu abortable karena retry ~20 dtk.
- `43bc940e` feat(claude): live model list via OAuth + auto-update versi Claude CLI — **sedang**; `CLAUDE_CLI_VERSION` lokal masih hardcoded `2.1.280`.
- `69d51c0c` fix(cli-tools): sertakan no-auth/alias/custom model di Add All — **sedang**.
- `b114fa9f` feat(commandcode): align data bridge CLI v1.88.5 + CLI auto-import — **sedang**.
- `963787f7` fix(proxyFetch): berhenti reuse socket keep-alive mati — **sedang**, risiko sedang; menyentuh jalur fetch semua provider, kill-switch `FETCH_FRESH_RETRY=off` ikut di-port.
- `8a833631` feat(antigravity): kuota Gemini 4 Argon terpisah — **sedang**.
- `9506a59c` perf(cli): potong startup launcher ~2.5x — **sedang**, CLI-only, risiko rendah.
- `783c9325` fix(codex-image): native OAuth image generation aman — **sedang**, risiko sedang; butuh live-test koneksi Codex.
- `736be957` fix(transport): survive DPI-shaped networks — **sedang**, risiko sedang, **SEBAGIAN SAJA**: port bagian DPI (kurva ECDH, happy eyeballs, hapus `--dns-result-order=ipv4first`); bagian bump undici 8 JANGAN di-port (sudah dibatalkan `94f141dd`, tetap 7.x); manfaat DPI terbukti untuk ISP Vietnam, belum tentu relevan untuk jaringan Egar — perlu keputusan eksplisit.
- `84b88962` feat(dashboard): tombol Reconnect OAuth di tempat — **sedang**, risiko kecil; murni penambahan.
- `bb4d86d4` fix(search): endpoint internal diizinkan via `trustedOrigins` — **sedang**, risiko kecil-sedang; menyentuh SSRF guard yang baru diperkeras di `1d6ad394`, perlu review hati-hati.
- `2ed59a16` fix(antigravity): service `antigravity429Guard.js` + hook `beforeUpstreamFetch` di `executors/base.js` — **sedang**, risiko sedang; menyentuh `base.js` semua executor.
- `6677f5ab` fix(codex): tahan handshake SSE agar overload bisa fail-over sebelum stream ter-commit — **sedang**.
- `64052a99` fix(codex): service `codexQuotaRecovery.js` (pemulihan lock usage) — **sedang**.
- `90e72931` fix(antigravity): lampiran inline text jangan dilabeli gambar — **sedang**.
- `0641ab75` fix(azure): mode deployment-pool opt-in — **sedang**, risiko kecil; mode lama tak berubah.
- `4a9d3ae2` fix(quota): koneksi Ollama Cloud tanpa data kuota = `unknown` (bukan depleted) — **sedang**.
- `9fb84c94` fix(cli-tools): katalog live commandcode + claude di picker — **sedang**.
- `1ca07616` fix(cli-tools): konfigurasi model Pi — **sedang**.
- `72ad720c` feat(elevenlabs): refresh TTS (model v4, daftar live, field voice) — **sedang**, 10 file.
- `a851a89c` feat(nvidia): model embedding live + dukungan `input_type` — **sedang**; lokal masih berisi `nv-embedqa-e5-v5` yang sudah dihapus upstream.
- `46f488b1` fix(cloudflare-ai): tambah `clef`, `clef-omni`, `clairic` System One + `custom upstreamModelId` — **sedang**, risiko sedang; bersinggungan dengan fitur custom model lokal (Tier B), cek `aliasRepo` saat port.
- `a4069daf` fix(tts): daftar voice publik tanpa self-fetch auth dashboard — **kecil**; bug yang sama ada lokal (API-key eksternal gagal 401 internal bila login aktif).

### 2e. Sedang–besar — klaster Antigravity + Gemini 4 Hydrogen / Kiro (port sebagai paket berurutan)

**Antigravity bundle** (berbagi `appConstants.js`/`antigravity.js`/fingerprint; urut: `05fa58b8` → `6b8b7ceb` → `e37cb78e` → `bb399170` → `c779db2b` → `46acf3c6` → `0e6fb267`):
- `05fa58b8` fix(antigravity): bump fingerprint ke Hub 2.33.0 — **kecil**; lokal masih 2.24.0.
- `6b8b7ceb` fix(antigravity): samakan identitas klien + bentuk UA — **kecil-sedang**; konstanta masih duplikat, pindah ke modul MITM sebagai single source.
- `e37cb78e` feat(antigravity): awali generation request dengan identity prompt resmi 2.33.0 — **kecil**.
- `bb399170` fix(antigravity): strip 7 baris prompt Hermes pemicu fake 429 — **kecil**.
- `c779db2b` fix(antigravity): rewrite header OpenClaw + katalog live — **kecil-sedang**; saat port pakai konstanta hasil `05fa58b8`/`6b8b7ceb`, jangan hardcode 2.24.0.
- `46acf3c6` fix(antigravity): strip fingerprint Claude Code/Codex/ZCode + buang system part kosong — **kecil**.
- `0e6fb267` fix(antigravity): restore thought signature Gemini dari SQLite sebelum dispatch — **kecil**.

**Hydrogen / Kiro bundle** (urut: `109e4816` → `ada236da` → `767d7aeb` → `1da78e2b`; `bc3a88b9` ikut sebagai test `109e4816`):
- `109e4816` feat(antigravity): Gemini 4 Hydrogen + long decode (CONTINUATION s.d. 1M output) + recovery prompt-rejection — **sedang-besar**, risiko sedang; util baru 231 baris + refactor tier fallback; bare-alias default `medium` dikoreksi ke `high` oleh `767d7aeb`/`1da78e2b`.
- `ada236da` fix(kiro): identifikasi sebagai Kiro IDE 1.4.154 di semua call + tier Hydrogen — **sedang** (19 file), risiko sedang; bagian Hydrogen tumpang tindih dengan `109e4816`, dedup saat port.
- `767d7aeb` fix(antigravity): koreksi id Gemini 4 + Claude 5.5 dan thinking tier (tambah tier `max`, keluarga Neon, alias `ag`) — **sedang**, risiko sedang; **bukan klaster haiku** (tidak menyentuh `claude-haiku-5-5`), tapi menyentuh `thinkingUnified.js` yang terkait isu terbuka `thinkingFormat: "anthropic"` haiku-5-5 — uji hati-hati.
- `1da78e2b` fix(kiro): identitas IDE Kiro di token refresh — **kecil**, bergantung pada `ada236da`.
- `0957919c` feat(kiro): fallback CreateResponse (`/v1/responses`) saat 429 `USER_REQUEST_RATE_EXCEEDED` — **sedang**, risiko sedang; terkontrol env `NINEROUTER_KIRO_CREATE_RESPONSE=auto|off|always` (default auto), hanya akun dalam eksperimen `create_response_api`.

### 2f. Besar — fingerprint Claude

- `85e9243f` fix(claude): selaraskan fingerprint OAuth dengan CLI — **besar**, risiko sedang-tinggi; lokal tertinggal jauh (`claudeCloaking.js` 224 baris vs upstream 1070 pasca-commit, beta header masih berisi flag lama, `CLAUDE_CLI_VERSION` 2.1.280→2.1.337, pin device-id + account uuid per koneksi, klasifikasi 429). Saran port bertahap: (a) versi + beta header (kecil), (b) rewrite cloaking + pinning device/akun (besar, wajib uji live). Catatan: regex commit ini menyebut `haiku-5-5`/`sonnet-5-5` untuk beta mid-conversation-system, tapi tidak mengubah capability haiku — bukan pelanggaran pembekuan.

### 2g. Kecil — pricing / deps

- `f87e3d0b` fix(pricing): tarif Claude sesuai models.dev — **sedang**; Sonnet 5.5 cache-read 0.20→0.10, Fable 5.1 1.00→0.25, baris Opus 5/4.8/4.7 + Mythos 5.x, cache 1 jam 2x, tier long-context, sync katalog schema v3. **Carve-out: sub-bagian `long_context` untuk `claude-haiku-5-5` menyentuh klaster haiku-5-5 yang dibekukan — port sisa commit ini dulu, bagian haiku minta keputusan Egar.**
- `e180e752` chore(deps): bump next 16.4.6, node-forge ^1.4.3, vitest ^4.1.12 — **kecil**; verifikasi lockfile + build setelah bump.

---

## 3. JANGAN PORT (11)

- `590f766b` fix(rtk): perbaikan filter git-status — RTK lokal di-quarantine/fail-open, aturan Egar.
- `fbd1af41` test(rtk): test pytest/go-test + BOM — test untuk kode RTK yang tidak di-port; ikut quarantine RTK.
- `68e4d26e` feat(rtk): filter pytest + go test baru — RTK quarantine; file `goTest.js`/`pytest.js` bahkan belum ada lokal.
- `7f621680` feat(rtk): normalisasi upstream-safe + exempt hasil Read — RTK quarantine.
- `7fa30cc3` fix(rtk): hentikan filter lossy membuang konten — RTK quarantine; jenis perubahan perilaku RTK yang paling dilarang.
- `fdd942de` feat(token-saver): tambah REA allow prompt toggle — **keputusan tertutup token-saver**; strip security-policy prompt + inject panduan reverse-engineering REA via `rtk/systemInject.js`.
- `8aef7480` feat(providers): tambah Fable 5.2, Haiku 5.5, Gemini 4 Carbon — **klaster haiku-5-5 tertutup**; bagian haiku mengubah `thinkingFormat` global `claude-budget` → `claude-adaptive`, bertentangan dengan entri lokal dan pertanyaan thinkingFormat yang menunggu Egar; bagian Fable 5.2 & Gemini 4 Carbon sudah tercakup di `10b0afa4` / `60a1b365` / `4c7804ef` — port ketiganya saja, bukan commit ini.
- `33d4997e` fix(chatgpt-web): kirim auth header saat download gambar — prasyarat tidak ada; `imageGenHttp.js` belum ada lokal (modul image-gen chatgpt-web belum pernah di-port).
- `a76c2afc` fix(opencode): bawa proxy terpilih lewat transport wreq-js — prasyarat tidak ada; lokal tak punya `services/opencodeTlsClient.js` maupun transport wreq-js.
- `85c91c4e` fix(codex-image): kirim GPT Image edits ke endpoint native — prasyarat tidak ada; lokal hanya jalur Responses API, tanpa jalur native `images/generations`.
- `5bb041ed` fix(codex-image): fallback ke gpt-5.6-terra — prasyarat tidak ada; lokal tak punya mekanisme `adapter.buildFallbackBody` + drift model (lokal `gpt-5.6-sol`, upstream `gpt-6-sol`).

---

## 4. TIDAK RELEVAN (14)

- `1f3117cd` docs(changelog): release v0.5.128 + bump versi — versi lokal sengaja tetap 1.5.0.
- `d6da33fc` docs(readme): perbaiki referensi provider gratis — hanya README upstream.
- `fc84b7ab` chore(gitbook): bump next di folder `gitbook/` — docs site upstream, bukan gateway.
- `5ae63d22` # v0.5.123 — version bump + changelog saja.
- `bc3a88b9` test(antigravity): penyesuaian ekspektasi test Hydrogen — file test tidak ada lokal karena `109e4816` belum di-port; ikut paket `109e4816` bila di-port.
- `c0feb3a0` chore(i18n): terjemahkan string Vietnam → Inggris — kosmetik, tanpa perubahan perilaku; UI lokal berbahasa Indonesia.
- `d1970ac9` Bump version — bump upstream 0.5.116→0.5.119.
- `1855aa44` # v0.5.119 — CHANGELOG saja.
- `54a88d04` # v0.5.119 — CHANGELOG + bump `cli/package.json` saja.
- `0760c302` fix(muse-web): normalisasi input cookie JSON — provider `muse-web` tidak ada di akanesia-router.
- `1339107e` 0.5.116 — bump `package.json` saja.
- `eaeb54a6` # v0.5.116 — changelog + bump versi CLI saja.
- `64a23dc2` fix(cli): ship deepseek-pow-hash.js — lokal tak punya fitur PoW DeepSeek sama sekali.
- `f0938ea7` fix(runtime): named exports saat load CJS dari runtime dir — lokal tak punya `lazyRuntime.js` maupun loader CJS runtime-dir.

---

## 5. Rekomendasi urutan port (bila Egar menyetujui)

**Batch kecil dulu (independen, risiko rendah):** `e3b0ec5f` (Firecrawl v1 mati 10 Des — paling mendesak), `aaf9b65f`, `7ef6df56`, lalu deretan satu-baris: `5cfa866f`, `25ec5b68`, `a7cbf256`, `53e2553b`, `25e67940`, `a63ed187`, `201f4700`, `9ae6e147`, `4c7804ef`, `60a1b365`, `12e7930e`, `10b0afa4`, `0cf07ccf`, `ec165e1c`, `f4f5f183`, `7372d38d`, `97b2c545`, `402230ed`, `5e54377b`, `f8fd61aa`.

**Bundle berurutan:** Antigravity (`05fa58b8` → `6b8b7ceb` → `e37cb78e` → `bb399170` → `c779db2b` → `46acf3c6` → `0e6fb267`), lalu Hydrogen/Kiro (`109e4816` → `ada236da` → `767d7aeb` → `1da78e2b` + `0957919c`), lalu Cloudflare (`ecb4d49e` + `46f488b1` + `35b920c6` + `f5f3d396`).

**Butuh keputusan Egar sebelum port:** sub-bagian `long_context` haiku-5-5 di `f87e3d0b`; urutan port `85e9243f` (fingerprint Claude besar, uji live wajib); bagian DPI di `736be957` (manfaat terbukti untuk ISP Vietnam, belum tentu relevan untuk jaringan Egar; bagian undici-8-nya dikeluarkan).

**Butuh live-test di mesin Egar setelah port:** `dbe446d0` (akuntansi Alibaba), `5f925cf9` (ClinePass), `fa73c938` (katalog live CommandCode), `14b27dc7` (key SenseNova intl), `201e81fb` (MiniMax lease), `2275bc0d` (NIM Nvidia), `989b1eec` (retry opencode), `963787f7` (keep-alive), `783c9325` (Codex native image), `43bc940e` (Claude OAuth live list), `85e9243f` (fingerprint Claude).

**Tidak diverifikasi dalam analisa read-only ini:** perilaku live (katalog live Antigravity/ElevenLabs/Nvidia, penerimaan backend GPT 6.2 setelah bump identitas Codex, klaim upstream berbasis fixture 2026-11-13).
