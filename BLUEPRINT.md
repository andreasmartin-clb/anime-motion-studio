# Blueprint Pengembangan: Web App Image Layer Splitter + Auto-ZIP + Instant 2D Motion

Dokumen ini adalah rencana teknis lengkap dan bertahap yang siap diserahkan langsung ke AI coding agent (**Antigravity**) untuk membangun website *mobile-first* yang fokus pada **3 fungsi inti saja**:
1. **Memisahkan 1 gambar karakter** menjadi beberapa bagian/layer transparan (menggunakan `See-through`).
2. **Auto-ZIP** untuk mengemas seluruh potongan gambar yang sudah terpisah menjadi satu file `.zip` secara otomatis.
3. **Instant 2D Motion** untuk langsung menggerakkan gambar yang sudah terpisah menjadi animasi 2D (ekspor video WebM/MP4/Green Screen).

**Batasan Ruang Lingkup (Explicit Non-Goals):**
- **TIDAK butuh fitur VTuber sama sekali** (tidak ada webcam face-tracking, tidak ada audio lip-sync/gerak mulut bicara, tidak ada integrasi Live2D/VTube Studio, dan tidak perlu ekspor Spine/game runtime). Fokus murni pada **ilustrasi statis -> animasi 2D loop/video**.

---

## 1. Gambaran Besar & Arsitektur Sistem (Rp 0 Biaya GPU + VPS InstaBox)

Sistem menggunakan pola **3-Tier Hybrid** yang disesuaikan dengan spesifikasi VPS **`instabox.sh`** milik user (**Debian 13 Linux, 4 vCPU, 8 GiB RAM, 20 GiB persistent `/data` disk, tanpa GPU**):

| Komponen | Lokasi Eksekusi | Tanggung Jawab Utama | Stack Utama |
| :--- | :--- | :--- | :--- |
| **Frontend App** | Browser HP / Desktop | Upload gambar/PSD/ZIP, Layer Inspector, Auto-ZIP, WebGL 2D Motion (Otomatis / Per Bagian / Manual Rig), Export Video | Vite, React, TypeScript, Tailwind CSS, `ag-psd`, `fflate`, WebGL (adaptasi `StretchyStudio`) |
| **VPS Orchestrator** | `instabox.sh` (Debian 13, 4 vCPU / 8 GiB / 20 GiB `/data`) | Serve static `frontend/dist` + `/api/*` di **1 port tunggal (`3000`)**, Async Job Queue SQLite, temp storage TTL 1 jam, fallback HF Space, opsional native `ffmpeg` MP4 converter | Node.js (Fastify/Express), `better-sqlite3`, `@gradio/client`, `systemd`, InstaBox Public Port (HTTPS otomatis) |
| **GPU Worker (Gratis)** | Google Colab Free (T4 15 GB) + Fallback HF Space | Menjalankan model `See-through` (NF4 quantized ~8 GB VRAM) untuk memecah 1 gambar menjadi `.psd` berlapis | Python 3.12, PyTorch CUDA, `shitagaki-lab/see-through` |

### Penyesuaian Khusus VPS `instabox.sh` (Wajib Diikuti Antigravity)
1. **Semua File & DB Wajib di `/data/`:** InstaBox menggunakan disk persisten 20 GiB di `/data` (home default `/data/home`). Simpan seluruh repo, database SQLite, dan folder temp di `/data/home/anime-motion-studio/` agar data aman saat VM di-*suspend* atau *restart*.
2. **Single-Port Serving + InstaBox Public Port (Tanpa Caddy/Nginx Rumit):** InstaBox menyediakan fitur bawaan **Public Port** (`publish_port`) yang langsung mengubah port lokal menjadi **URL HTTPS publik**. Cukup jalankan `vps-api` pada **1 port (`PORT=3000`)** yang sekaligus melayani file statis `frontend/dist` dan route `/api/*`—tidak perlu setup Caddy, Certbot, atau port 80/443.
3. **Wajib `systemd` Service:** Karena InstaBox mendukung `systemd` dan tier gratisnya bisa melakukan *auto-suspend* saat idle, daftarkan `vps-api` sebagai `systemd` service (`Restart=always`) agar langsung aktif otomatis setiap kali mesin *resume*.
4. **Hemat Disk 20 GiB:** Karena kapasitas `/data` hanya 20 GiB, `cleanup.ts` wajib agresif menghapus file input & `.psd` temp berusia >30–60 menit dan membatasi total folder temp maksimal 2 GB.
5. **Bonus 4 vCPU / 8 GiB RAM:** Spesifikasi CPU InstaBox cukup kencang untuk menyediakan endpoint opsional `POST /api/convert-mp4` memakai native `ffmpeg` (Linux) sebagai alternatif jika HP user terlalu lemah untuk menjalankan `ffmpeg.wasm` di browser.

### Pola Koneksi: Reverse-Polling (Colab -> InstaBox VPS)
1. InstaBox mem-publish port `3000` menjadi URL HTTPS publik (misal `https://<instabox-public-url>`).
2. Google Colab Free menjalankan *loop* `GET https://<instabox-public-url>/api/worker/next-job` (header `X-Worker-Secret`) setiap 3 detik.
3. Jika ada job baru, Colab mengunduh gambar input, menjalankan `See-through` (NF4 quantized), lalu mengunggah hasil `.psd` ke `POST https://<instabox-public-url>/api/worker/complete/:jobId`.
4. VPS memantau *heartbeat* Colab. Jika Colab offline lebih dari 30 detik, VPS otomatis mengalihkan job ke fallback **Hugging Face Space API** (`24yearsold/see-through-demo`) atau memberi tombol upload `.psd` manual.

---

## 2. Referensi Open-Source & Lisensi

| Repositori / Space | Peran di Proyek | Lisensi | Catatan Implementasi |
| :--- | :--- | :--- | :--- |
| [shitagaki-lab/see-through](https://github.com/shitagaki-lab/see-through) | Engine AI pemisah hingga 23 layer semantik + inpainting + depth | Apache-2.0 | Jalankan `inference_psd_quantized.py` (NF4, ~8 GB VRAM) di Colab T4; gunakan `heuristic_partseg.py` jika opsi split kiri/kanan aktif. Terbaik untuk gambar gaya anime/ilustrasi 2D. |
| [24yearsold/see-through-demo](https://huggingface.co/spaces/24yearsold/see-through-demo) | Fallback API gratis berbasis Gradio ZeroGPU | Demo Publik | Dipanggil via `@gradio/client`. Kuota free tier terbatas (~1–2x/hari, disarankan resolusi 768 agar tidak timeout). |
| [MangoLion/stretchystudio](https://github.com/MangoLion/stretchystudio) | Dasar kode WebGL mesh deformation & rigging 2D | MIT | Ambil **hanya** core rendering (`src/renderer/`), mesh triangulation (`src/mesh/`), dan PSD IO (`src/io/`). Abaikan modul ekspor Spine/Live2D/audio sync yang tidak diperlukan. |

---

## 3. Struktur Direktori Monorepo (`/data/home/anime-motion-studio/`)

```text
/data/home/anime-motion-studio/
├── frontend/                   # Vite + React + TS + Tailwind (Mobile-first UI)
│   ├── src/
│   │   ├── components/
│   │   │   ├── uploader/       # Upload Gambar / PSD / ZIP + status polling job
│   │   │   ├── inspector/      # Canvas preview, checklist layer, tombol Auto-ZIP
│   │   │   ├── motion/         # Viewport WebGL 2D Motion + 3 mode kontrol
│   │   │   └── export/         # Modal export ZIP & Video (WebM/MP4 + Green Screen)
│   │   ├── engine/
│   │   │   ├── psdParser.ts    # Parsing PSD di browser via ag-psd
│   │   │   ├── zipPacker.ts    # Pack PNG bernomor + manifest.json via fflate
│   │   │   ├── layerMapper.ts  # Auto-mapping layer See-through ke grup gerak
│   │   │   ├── meshGen.ts      # Triangulasi mesh 2D per layer (adaptasi StretchyStudio)
│   │   │   ├── webglRenderer.ts# Rendering VAO/EBO + vertex deformation + eye clipping
│   │   │   ├── physics.ts      # Simulasi angin rambut/baju, breathing, sway, inersia
│   │   │   └── rigAssistant.ts # Heuristik auto-rig + manual tap bahu/siku/tangan
│   │   └── store/              # Zustand store (layers, motion params, rig state, job state)
│   └── package.json
├── vps-api/                    # Backend Orchestrator + Static Server (PORT=3000)
│   ├── data/                   # SQLite DB & temp storage (auto-cleanup TTL 60 menit, max 2 GB)
│   ├── src/
│   │   ├── server.ts           # Serve frontend/dist + /api/* di 1 port (3000) + CORS + rate limit
│   │   ├── db.ts               # SQLite job queue & worker heartbeat
│   │   ├── routes/
│   │   │   ├── jobs.ts         # POST /api/jobs, GET /api/jobs/:id, GET /api/jobs/:id/psd
│   │   │   ├── worker.ts       # GET /api/worker/next-job, POST /api/worker/complete/:id
│   │   │   └── convert.ts      # POST /api/convert-mp4 (opsional native ffmpeg 4-vCPU)
│   │   ├── providers/
│   │   │   └── hfFallback.ts   # Fallback @gradio/client ke 24yearsold/see-through-demo
│   │   └── cleanup.ts          # Cron pembersih file temp > 60 menit / > 2 GB
│   └── package.json
├── colab-worker/               # Notebook & skrip GPU Worker untuk Google Colab Free
│   ├── colab_worker.ipynb      # Notebook 1-click Run All di Colab T4
│   └── worker_loop.py          # Reverse-polling loop menjalankan See-through NF4
└── deploy/                     # Skrip deploy khusus Debian 13 InstaBox
    ├── anime-motion.service    # Unit systemd (auto-start saat VM resume)
    └── setup-instabox.sh       # Install Node.js 22, ffmpeg, build frontend & enable systemd
```

---

## 4. Konvensi Data (Kontrak Layer & Auto-ZIP)

### Pemetaan Layer Standar `See-through` untuk Gerak 2D
Engine `frontend/src/engine/layerMapper.ts` otomatis membaca tag layer hasil `See-through` dan mengelompokkannya ke hierarki animasi 2D:
- **Rambut & Kain (Simulasi Angin / Gelombang)**: `front hair`, `back hair`, `neckwear`, `tail`, `wings`
- **Kepala & Wajah (Angguk / Miring / Sway)**: `head`, `face`, `headwear`, `ears`, `earwear`, `nose`, `eyewear`, `mouth`
- **Mata (Kedip Halus Opsional + Eye Clipping)**: `eyewhite`, `irides`, `eyelash`, `eyebrow`
- **Tubuh & Lengan (Breathing & Ayunan)**: `neck`, `topwear`, `handwear`, `bottomwear`, `legwear`, `footwear`, `objects`

### Format Output Auto-ZIP
Saat user klik **Unduh ZIP**, `zipPacker.ts` menyatukan semua layer yang terpisah menjadi 1 arsip secara client-side:
- Penamaan urut z-index dari belakang ke depan: `001_back_hair.png`, `002_footwear.png`, ..., `015_front_hair.png`.
- Mode **Original Canvas**: semua PNG berukuran kanvas penuh (langsung pas posisinya saat dibuka ulang di editor lain seperti Alight Motion / CapCut).
- Mode **Trimmed**: setiap PNG di-crop mepet ke piksel non-transparan.
- File **`manifest.json`** di dalam ZIP menyimpan ukuran kanvas, urutan z-index, dan posisi `(x, y, width, height)` tiap layer agar ZIP bisa diimpor ulang langsung ke halaman 2D Motion.

---

## 5. Tahapan Eksekusi (Roadmap untuk Antigravity)

Kerjakan **satu fase dalam satu waktu**. Pastikan kriteria verifikasi tiap fase lulus sebelum lanjut ke fase berikutnya.

### Fase 1: Pondasi Frontend + PSD/Layer Inspector + Auto-ZIP (Client-Side)
**Tujuan:** Membangun UI *mobile-first* yang bisa membaca file `.psd` hasil split, menampilkan semua potongan gambar, dan mengemasnya otomatis menjadi satu file `.zip` 100% di browser.

**Scope Teknis:**
1. Inisialisasi `frontend/` dengan Vite + React + TypeScript + Tailwind CSS + Zustand.
2. Buat halaman **Layer Splitter & PSD-to-ZIP** dengan desain *mobile-first* (tombol sentuh lega, bottom navigation bar).
3. Implementasikan `psdParser.ts` menggunakan `ag-psd` untuk membaca `.psd` (RGB 8-bit, batas aman 64 MB) menjadi daftar layer RGBA lengkap dengan offset `(left, top)` dan dimensi.
4. Buat komponen **Layer Inspector**:
   - Preview kanvas gabungan (latar checkerboard transparan + kontrol zoom/fit).
   - Daftar layer dengan thumbnail, ukuran piksel, checkbox pilih/batal pilih, toggle visibility (ikon mata), dan filter pencarian nama layer.
   - Pilihan mode ekspor: **Original Canvas** vs **Trimmed**.
5. Implementasikan `zipPacker.ts` via `fflate` untuk membungkus semua layer terpilih menjadi PNG bernomor (`001_<nama>.png`) + `manifest.json` lalu otomatis mengunduh `.zip`.
6. Tambahkan tombol **"Animasikan 2D"** yang langsung meneruskan data layer di memori (Zustand) ke modul Motion 2D tanpa download-upload ulang.

**Kriteria Verifikasi Fase 1:**
- Upload `.psd` multi-layer menampilkan preview dan seluruh potongan layer dengan benar di HP maupun desktop.
- Toggle visibility langsung memperbarui preview kanvas secara real-time.
- Unduh ZIP (mode `Original Canvas` dan `Trimmed`) menghasilkan file `.zip` valid berisi PNG transparan bernomor + `manifest.json`.

**Prompt untuk Antigravity (Fase 1):**
> Bangun Fase 1 dari blueprint `antigravity-blueprint-anime-motion.md`. Fokus hanya pada fitur Layer Inspector & Auto-ZIP (tanpa fitur VTuber). Inisialisasi `frontend/` (Vite + React + TypeScript + Tailwind CSS + Zustand + `ag-psd` + `fflate`). Buat UI *mobile-first* untuk upload `.psd` (maks 64 MB), preview kanvas (zoom/fit + checkerboard), daftar layer (thumbnail, dimensi, checkbox, toggle mata, search), pilihan mode `Original Canvas` vs `Trimmed`, tombol Unduh ZIP berisi PNG bernomor + `manifest.json`, dan tombol placeholder "Animasikan 2D" yang mengirim layer ke store. Pastikan build lulus tanpa error TypeScript.

---

### Fase 2: VPS Orchestrator API (Single-Port untuk InstaBox) + Async Queue + HF Fallback
**Tujuan:** Membangun backend ringan di VPS `instabox.sh` (Debian 13, 4 vCPU, 8 GiB RAM, 20 GiB `/data`) yang melayani `frontend/dist` sekaligus `/api/*` di 1 port (`3000`), mengatur antrean split 1-per-1, menjaga disk tidak penuh, dan otomatis fallback ke HF Space jika Colab offline.

**Scope Teknis:**
1. Inisialisasi `vps-api/` (Node.js + TypeScript + Fastify/Express + `better-sqlite3` + `multer` + `@gradio/client`).
2. Konfigurasikan server pada **1 port (`PORT=3000`, bind `0.0.0.0`)** agar langsung kompatibel dengan fitur **InstaBox Public Port** (`publish_port`). Sajikan `../frontend/dist` sebagai static files (SPA fallback ke `index.html`) dan seluruh API di bawah `/api/*`.
3. Simpan SQLite DB & temp uploads di path konfigurabel (default `/data/home/anime-motion-studio/vps-api/data` atau `./data` saat dev lokal). Buat tabel `jobs` (`id`, `status`: `queued|processing|done|failed`, `provider`: `colab|hf`, `resolution`, `seed`, `split_lr`, `input_path`, `output_psd_path`, `error_message`, `created_at`, `updated_at`) dan tabel `workers` (`id`, `last_heartbeat`, `status`).
4. Endpoint publik:
   - `POST /api/jobs`: terima upload gambar (PNG/JPG/WebP, maks 10 MB), `resolution` (default `768`, opsi `1024`), `seed`, `split_lr`, dan opsional `hf_token`.
   - `GET /api/jobs/:id`: status job & posisi antrean.
   - `GET /api/jobs/:id/psd`: unduh file `.psd` hasil split.
   - `GET /api/status`: cek apakah Colab GPU worker sedang online atau mode fallback HF yang aktif.
5. Endpoint worker (dilindungi header `X-Worker-Secret`):
   - `GET /api/worker/next-job`: catat heartbeat, ambil 1 job `queued` tertua -> ubah ke `processing`.
   - `POST /api/worker/complete/:id`: terima upload `.psd` dari Colab -> ubah ke `done`.
   - `POST /api/worker/fail/:id`: catat error -> ubah ke `failed`.
6. Implementasikan `hfFallback.ts`: jika Colab offline >30 detik, otomatis kirim job ke `24yearsold/see-through-demo` via `@gradio/client`.
7. Implementasikan `cleanup.ts` yang berjalan tiap 10 menit untuk menghapus file temp berusia >60 menit dan menjaga total folder temp selalu di bawah 2 GB (penting untuk disk 20 GiB InstaBox).
8. Sambungkan halaman Upload Gambar di `frontend/` ke `/api/jobs` dengan polling tiap 3 detik; saat `done`, frontend otomatis mengambil `.psd` dan membuka **Layer Inspector (Fase 1)**.

**Kriteria Verifikasi Fase 2:**
- Server berjalan di `0.0.0.0:3000` dan melayani frontend sekaligus seluruh endpoint `/api/*`.
- Upload gambar dari frontend masuk antrean SQLite, polling berjalan mulus, dan otomatis membuka Layer Inspector saat selesai.
- Saat Colab offline, backend otomatis mencoba fallback HF Space atau mengembalikan pesan kuota yang jelas.
- Cleanup otomatis menghapus file temp melewati TTL & batas 2 GB.

**Prompt untuk Antigravity (Fase 2):**
> Lanjutkan ke Fase 2 sesuai blueprint (target VPS `instabox.sh` Debian 13, 4 vCPU, 8 GiB RAM, 20 GiB `/data`). Bangun `vps-api/` (Node.js + TypeScript + Fastify/Express + `better-sqlite3` + `@gradio/client`) yang bind di `0.0.0.0:3000` untuk sekaligus melayani static `frontend/dist` dan `/api/*` agar tinggal di-publish lewat InstaBox Public Port. Implementasikan endpoint publik (`/api/jobs`, `/api/jobs/:id`, `/api/jobs/:id/psd`, `/api/status`), endpoint worker reverse-polling dengan auth `X-Worker-Secret`, auto-fallback ke HF Space `24yearsold/see-through-demo` jika Colab offline >30 detik, dan `cleanup.ts` (TTL 60 menit + cap 2 GB). Sambungkan tab Upload Gambar di `frontend/` agar polling otomatis dan langsung meload `.psd` ke Layer Inspector Fase 1.

---

### Fase 3: Google Colab Free GPU Worker (`See-through` NF4)
**Tujuan:** Menyediakan notebook Google Colab siap pakai (1 klik *Run All*) yang menjalankan `shitagaki-lab/see-through` NF4 quantized di GPU T4 gratis dan menarik job dari VPS InstaBox.

**Scope Teknis:**
1. Buat `colab-worker/worker_loop.py` dan `colab-worker/colab_worker.ipynb`.
2. Di notebook: cek GPU (`nvidia-smi`), clone `https://github.com/shitagaki-lab/see-through`, install dependensi + `bitsandbytes` (`requirements-inference-bnb.txt`), serta form input `VPS_URL` (URL HTTPS Public Port InstaBox) dan `WORKER_SECRET`.
3. Di `worker_loop.py`:
   - Loop polling `GET {VPS_URL}/api/worker/next-job` setiap 3 detik.
   - Unduh gambar input, jalankan `inference/scripts/inference_psd_quantized.py --srcp <img_path> --save_to_psd --resolution <res>`.
   - Jika `split_lr=true`, jalankan `inference/scripts/heuristic_partseg.py` untuk memisahkan bagian kiri-kanan.
   - Panggil `torch.cuda.empty_cache()` setelah setiap job agar VRAM T4 tidak bocor.
   - Upload `.psd` hasil ke `POST {VPS_URL}/api/worker/complete/{job_id}` atau kirim error ke `/fail/{job_id}`.

**Kriteria Verifikasi Fase 3:**
- `worker_loop.py` lolos tes mock lokal terhadap `vps-api` (heartbeat tercatat, job ditarik, `.psd` dummy terkirim balik).
- Notebook bersih tanpa hardcoded secret.

**Prompt untuk Antigravity (Fase 3):**
> Lanjutkan ke Fase 3 sesuai blueprint. Buat `colab-worker/` berisi `worker_loop.py` dan `colab_worker.ipynb` untuk menjalankan `shitagaki-lab/see-through` NF4 quantized (`inference_psd_quantized.py` + opsi `heuristic_partseg.py` jika `split_lr=true`) di Google Colab Free (T4 15 GB). Gunakan pola reverse-polling ke URL HTTPS Public Port InstaBox (`vps-api`) dengan header `X-Worker-Secret`, bersihkan cache VRAM antar job (`torch.cuda.empty_cache()`), tambahkan error handling timeout/OOM, dan buatkan skrip uji mock lokal terhadap `vps-api`.

---

### Fase 4: Instant 2D Motion Engine (WebGL — Mode Otomatis & Per Bagian)
**Tujuan:** Menggerakkan potongan layer gambar menjadi animasi 2D organik 60 FPS langsung di browser HP, mengadaptasi core mesh deformation WebGL dari `MangoLion/stretchystudio` (MIT) **tanpa** fitur VTuber/face-tracking/lip-sync.

**Scope Teknis:**
1. Adaptasi hanya bagian core animasi 2D dari `MangoLion/stretchystudio` (MIT) ke `frontend/src/engine/`:
   - `layerMapper.ts`: auto-mapping layer hasil `See-through` (atau import ZIP/PSD) ke hierarki gerak (Tubuh -> Leher -> Kepala -> Rambut Depan/Belakang, Mata, Lengan).
   - `meshGen.ts`: triangulasi mesh 2D ringan per layer agar rambut, kain, dan lengan melengkung luwes (organic warp), bukan rotasi kaku.
   - `webglRenderer.ts`: render layer berurutan sesuai z-index di WebGL (VAO/EBO) dengan vertex deformation + eye clipping (agar iris tidak bocor saat kedip).
   - `physics.ts`: mesin animasi prosedural loop halus:
     - **Angin & Rambut/Kain**: `windIntensity`, `windDirection`, `waveLoop`, `turbulence`, `hairStiffness`, `flexibility`, `damping`, `inertia`, serta toggle **Batasi rambut di tepi wajah**.
     - **Tubuh, Kepala & Lengan**: *breathing* (napas/naik-turun halus), angguk/miring ringan, ayunan lengan.
     - **Mata**: kedip otomatis berkala (opsional, bisa dimatikan).
2. Buat UI **Motion 2D** *mobile-first* dengan bottom tab (`Gerak`, `Layer`, `Rig`, `Video`) dan mode switch (**Otomatis** | **Per Bagian** | **Manual**):
   - **Tab Otomatis**: 4 preset gerak instan (`Santai`, `Angin`, `Kuat`, `Tenang`) + slider fisika angin & loop.
   - **Tab Per Bagian**: override cepat per bagian (`Rambut`: Ikuti pola/Semilir/Tertiup/Diam, `Kepala`: Ikuti pola/Angguk/Miring/Diam, `Mata`: Kedip/Diam, `Lengan`: Ikuti pola/Santai/Lentur/Diam) + Undo/Redo.
   - Playback bar (`Putar/Jeda`, scrubber timeline, `Ke awal`, ganti `Latar`: transparan / green screen `#00FF00` / warna solid).

**Kriteria Verifikasi Fase 4:**
- Layer dari Fase 1 (atau upload `.zip`/`.psd`) langsung bergerak otomatis dalam <2 detik pada 60 FPS di WebGL.
- Mengubah preset di tab Otomatis & Per Bagian langsung terlihat mulus tanpa *memory leak* WebGL.
- Tidak ada kode/UI VTuber, webcam, atau audio lip-sync.

**Prompt untuk Antigravity (Fase 4):**
> Lanjutkan ke Fase 4 sesuai blueprint. Bangun engine WebGL 2D Motion di `frontend/src/engine/` mengadaptasi core mesh triangulation, vertex deformation, dan eye clipping dari `MangoLion/stretchystudio` (MIT). Fokus murni pada animasi 2D gambar (JANGAN buat fitur VTuber, webcam tracking, lip-sync mulut bicara, atau ekspor Spine/Live2D). Buat `layerMapper.ts`, `physics.ts` (breathing, hair/cloth wind physics dengan slider intensitas angin, gelombang/loop, arah, turbulensi, kekakuan, kelenturan, redaman, inersia, batas tepi wajah, sway kepala/lengan, dan kedip mata opsional), serta UI Motion 2D *mobile-first* untuk mode **Otomatis** dan **Per Bagian** lengkap dengan playback bar dan pemilih latar transparan / green screen.

---

### Fase 5: Asisten Manual Rig + Export Video + Deploy ke `instabox.sh`
**Tujuan:** Menambahkan penyesuaian sendi manual jika auto-rig meleset, fitur ekspor animasi ke video (WebM di browser + opsi MP4 cepat memakai `ffmpeg` native di 4 vCPU InstaBox), dan skrip deploy 1-klik untuk Debian 13 InstaBox.

**Scope Teknis:**
1. **Tab Manual (`rigAssistant.ts`)**:
   - Overlay visual di atas canvas WebGL dengan toggle `Bone`, `Mesh`, `Pivot`, dan `Batas`.
   - **Asisten Rig**: pilih layer (misal `handwear` / lengan) lalu tap 3 titik (*bahu -> siku -> pergelangan*), plus tombol `Pasang ulang` dan `Lepas bahu 1/2`.
   - Simpan/muat pengaturan rig ke file `.rig.json`.
2. **Tab Video & Export (`frontend/src/components/export/` & `vps-api/src/routes/convert.ts`)**:
   - Rekam animasi langsung dari canvas WebGL memakai `canvas.captureStream(30/60)` + `MediaRecorder` ke format **WebM** (latar transparan atau green screen `#00FF00`).
   - Untuk opsi **MP4 (H.264)** yang ringan di HP: kirim file WebM hasil rekaman ke endpoint `POST /api/convert-mp4` di VPS InstaBox agar dikonversi cepat menggunakan native `ffmpeg` (memanfaatkan 4 vCPU / 8 GiB RAM tanpa membuat browser HP lag oleh `ffmpeg.wasm`), lalu hapus file temp segera setelah streaming selesai.
   - Pilihan durasi loop (3–10 detik) dan resolusi (720p / 1080p).
3. **Konfigurasi Deploy InstaBox (`deploy/`)**:
   - `deploy/setup-instabox.sh`: skrip setup untuk Debian 13 (`/data/home/anime-motion-studio`) yang mengecek/install Node.js 22 & `ffmpeg`, menjalankan `npm ci && npm run build` di `frontend/` dan `vps-api/`, lalu memasang `systemd` service.
   - `deploy/anime-motion.service`: unit `systemd` (`WorkingDirectory=/data/home/anime-motion-studio/vps-api`, `Restart=always`, `EnvironmentFile=/data/home/anime-motion-studio/vps-api/.env`) supaya langsung menyala tiap kali mesin InstaBox *resume*.
   - `.env.example` (`PORT=3000`, `DATA_DIR=/data/home/anime-motion-studio/vps-api/data`, `WORKER_SECRET`, `TEMP_TTL_MINUTES=60`, `MAX_TEMP_MB=2048`, `DEFAULT_HF_TOKEN`).
   - Dokumentasi singkat di README untuk mengaktifkan port `3000` via **InstaBox Public Port** (`publish_port`) sehingga langsung dapat URL HTTPS tanpa setup Caddy/SSL manual.

**Kriteria Verifikasi Fase 5:**
- Mode Manual Rig bisa menggeser sendi bahu-siku-pergelangan dan langsung mengubah deformasi gerak lengan.
- Export Video menghasilkan file WebM di browser dan konversi MP4 H.264 lewat `/api/convert-mp4` berjalan cepat tanpa menyisakan sampah di disk 20 GiB.
- `bash deploy/setup-instabox.sh` berjalan bersih di Debian 13 InstaBox dan service otomatis aktif kembali setelah restart/resume.

**Prompt untuk Antigravity (Fase 5):**
> Lanjutkan ke Fase 5 (final) sesuai blueprint (target VPS `instabox.sh` Debian 13, 4 vCPU, 8 GiB RAM, 20 GiB `/data`). Implementasikan tab **Manual Rig** (`rigAssistant.ts`) dengan toggle `Bone`, `Mesh`, `Pivot`, `Batas`, wizard tap 3 titik (bahu -> siku -> pergelangan), dan simpan/muat `.rig.json`. Implementasikan tab **Video & Export** memakai `MediaRecorder` (WebM) di browser + endpoint `POST /api/convert-mp4` di `vps-api` menggunakan native `ffmpeg` (hapus temp langsung setelah stream) agar konversi MP4 cepat tanpa membebani HP. Terakhir, buat `deploy/setup-instabox.sh`, `deploy/anime-motion.service` (systemd di `/data/home/anime-motion-studio`), dan `.env.example` yang siap di-publish lewat InstaBox Public Port (`PORT=3000`).

---

## 6. Catatan Operasional & Performa HP untuk Antigravity

- **Batas Tekstur WebGL Mobile:** Resize tekstur layer di memori WebGL maksimal `1024x1024` saat dibuka di HP agar tidak memicu OOM/reload tab pada HP RAM 3–4 GB.
- **Cleanup Memori WebGL:** Wajib panggil `gl.deleteTexture` dan `gl.deleteBuffer` setiap kali user mengganti gambar/project baru.
- **Kewaspadaan Auto-Suspend InstaBox Free:** Jika memakai tier gratis InstaBox (ada batas auto-suspend saat idle), pastikan semua state antrean disimpan di SQLite `/data/` dan service berjalan lewat `systemd` agar langsung siap saat VM bangun kembali.
- **Eksekusi Bertahap:** Simpan file ini sebagai `BLUEPRINT.md` di root workspace Antigravity, lalu jalankan prompt **satu fase per sesi** (Fase 1 -> Fase 5).
