#!/usr/bin/env bash
set -euo pipefail

# One-click setup & deploy script for InstaBox (Debian 13, 4 vCPU, 8 GiB RAM, 20 GiB /data)
APP_ROOT="${APP_ROOT:-/data/home/anime-motion-studio}"
SERVICE_NAME="anime-motion.service"

echo "==> [1/6] Memeriksa lokasi proyek di ${APP_ROOT}"
if [ ! -d "${APP_ROOT}/frontend" ] || [ ! -d "${APP_ROOT}/vps-api" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  echo "    Menggunakan direktori repo saat ini: ${SCRIPT_DIR}"
  APP_ROOT="${SCRIPT_DIR}"
fi

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

echo "==> [2/6] Memeriksa & memasang dependensi sistem (curl, build-essential, python3, ffmpeg)"
$SUDO apt-get update -qq
$SUDO apt-get install -y -qq curl ca-certificates gnupg build-essential python3 ffmpeg

echo "==> [3/6] Memeriksa Node.js 22"
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
  if [ "${NODE_MAJOR}" -ge 22 ]; then
    NEED_NODE=0
    echo "    Node.js sudah terpasang: $(node -v)"
  fi
fi

if [ "${NEED_NODE}" -eq 1 ]; then
  echo "    Memasang Node.js 22 LTS (NodeSource)..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
  $SUDO apt-get install -y -qq nodejs
fi

echo "==> [4/6] Build frontend (Vite + React + TS)"
cd "${APP_ROOT}/frontend"
npm ci
npm run build

echo "==> [5/6] Build vps-api (Express + SQLite + native ffmpeg converter)"
cd "${APP_ROOT}/vps-api"
npm ci --ignore-scripts=false || npm ci
npm rebuild better-sqlite3 || true
npm run build

mkdir -p "${APP_ROOT}/vps-api/data"

if [ ! -f "${APP_ROOT}/vps-api/.env" ]; then
  echo "    Membuat ${APP_ROOT}/vps-api/.env dari .env.example..."
  cp "${APP_ROOT}/vps-api/.env.example" "${APP_ROOT}/vps-api/.env"
  RANDOM_SECRET="$(openssl rand -hex 24 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(24))')"
  sed -i "s|^DATA_DIR=.*|DATA_DIR=${APP_ROOT}/vps-api/data|" "${APP_ROOT}/vps-api/.env"
  sed -i "s|^WORKER_SECRET=.*|WORKER_SECRET=${RANDOM_SECRET}|" "${APP_ROOT}/vps-api/.env"
  echo "    Generated WORKER_SECRET disimpan di ${APP_ROOT}/vps-api/.env"
fi

echo "==> [6/6] Memasang & mengaktifkan systemd service (${SERVICE_NAME})"
NODE_BIN="$(command -v node)"
SERVICE_TMP="/tmp/${SERVICE_NAME}"
sed \
  -e "s|/data/home/anime-motion-studio|${APP_ROOT}|g" \
  -e "s|/usr/bin/node|${NODE_BIN}|g" \
  "${APP_ROOT}/deploy/anime-motion.service" > "${SERVICE_TMP}"

if [ "$(id -u)" -ne 0 ]; then
  # Add User= line if running as non-root user
  sed -i "/^Type=simple/a User=$(whoami)" "${SERVICE_TMP}"
fi

$SUDO mv "${SERVICE_TMP}" "/etc/systemd/system/${SERVICE_NAME}"
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now "${SERVICE_NAME}"
$SUDO systemctl restart "${SERVICE_NAME}"

echo ""
echo "=================================================================="
echo " KomaMotion BERHASIL AKTIF di http://0.0.0.0:3000"
echo "=================================================================="
echo " Cek status service : systemctl status ${SERVICE_NAME} --no-pager"
echo " Lihat WORKER_SECRET: grep WORKER_SECRET ${APP_ROOT}/vps-api/.env"
echo " Publikasi HTTPS    : Aktifkan InstaBox Public Port untuk port 3000"
echo "                      (publish_port 3000) — tanpa perlu Caddy/SSL."
echo "=================================================================="
