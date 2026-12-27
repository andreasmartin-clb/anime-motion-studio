# KomaMotion — Image Layer Splitter + Auto-ZIP + Instant 2D Motion

Web app *mobile-first* yang fokus pada **3 fungsi inti** (tanpa fitur VTuber/face-tracking/lip-sync):
1. **Image Layer Splitter**: Memecah 1 ilustrasi karakter menjadi hingga 23 layer transparan (`See-through` NF4 di Google Colab Free T4 + fallback HF Space).
2. **Auto-ZIP**: Mengemas potongan layer terpilih menjadi PNG bernomor urut z-index (`001_back_hair.png`, ...) + `manifest.json` 100% di browser.
3. **Instant 2D Motion**: Menggerakkan layer secara langsung pada 60 FPS di WebGL2 (angin rambut/kain, breathing, sway kepala/lengan, kedip opsional, Manual 3-Point Rig, dan ekspor video WebM / MP4 H.264 + Green Screen).

---

## Arsitektur Monorepo

- `frontend/` — Vite + React + TypeScript + Tailwind CSS + Zustand + `ag-psd` + `fflate` + WebGL2 engine.
- `vps-api/` — Express 5 + SQLite (`better-sqlite3`) single-port (`0.0.0.0:3000`) yang menyajikan `frontend/dist` sekaligus `/api/*`, antrean reverse-polling Colab, fallback `@gradio/client`, native `ffmpeg` MP4 converter, dan cron auto-cleanup (TTL 60 menit, cap 2 GB).
- `colab-worker/` — Notebook 1-klik `colab_worker.ipynb` + `worker_loop.py` untuk Google Colab Free T4.
- `deploy/` — `setup-instabox.sh` & `anime-motion.service` khusus VPS `instabox.sh` (Debian 13, 4 vCPU, 8 GiB RAM, 20 GiB `/data`).

---

## Deploy 1-Klik di VPS `instabox.sh` (Debian 13)

1. Simpan / clone repo ke disk persisten `/data`:
   ```bash
   cd /data/home
   # clone atau salin folder anime-motion-studio ke /data/home/anime-motion-studio
   cd /data/home/anime-motion-studio
   ```
2. Jalankan skrip setup:
   ```bash
   bash deploy/setup-instabox.sh
   ```
   Skrip otomatis mengecek/memasang Node.js 22 & `ffmpeg`, membangun `frontend/dist` dan `vps-api/dist`, membuat `.env` dengan `WORKER_SECRET` acak, serta mengaktifkan `systemd` service (`anime-motion.service`) agar otomatis hidup lagi saat VM InstaBox *resume* dari auto-suspend.
3. **Publikasikan Port `3000` (InstaBox Public Port):**
   - Aktifkan fitur **Public Port** (`publish_port`) InstaBox untuk port lokal **`3000`**.
   - InstaBox akan langsung memberikan URL **HTTPS publik** (misal `https://<id>.instabox.sh`) tanpa perlu memasang Caddy, Nginx, atau Certbot SSL.

---

## Menghubungkan GPU Gratis (Google Colab T4)

1. Ambil nilai `WORKER_SECRET` dari VPS Anda:
   ```bash
   grep WORKER_SECRET /data/home/anime-motion-studio/vps-api/.env
   ```
2. Buka `colab-worker/colab_worker.ipynb` di Google Colab (`Runtime -> Change runtime type -> T4 GPU`).
3. Unggah `colab-worker/worker_loop.py` ke `/content/worker_loop.py` (atau clone repo Anda di Colab).
4. Isi `VPS_URL` dengan URL HTTPS Public Port InstaBox dan `WORKER_SECRET`, lalu jalankan **Run All**.
5. Status di header aplikasi akan berubah menjadi **GPU T4 Online**. Jika Colab dimatikan (>30 detik), backend otomatis mengalihkan ke fallback **HF Space (`24yearsold/see-through-demo`)**.

---

## Pengembangan Lokal

```bash
# Terminal 1: Backend API (PORT=3000)
cd vps-api && npm run dev

# Terminal 2: Frontend Vite (proxy /api -> localhost:3000)
cd frontend && npm run dev
```
