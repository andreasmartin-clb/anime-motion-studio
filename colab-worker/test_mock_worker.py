#!/usr/bin/env python3
"""
Local mock integration test for Phase 3 (`worker_loop.py` <-> `vps-api`).
Starts vps-api on a temporary port, runs worker_loop.py --mock to register heartbeat,
enqueues a test PNG job, lets worker_loop.py --mock --once claim & complete it,
and verifies the resulting PSD can be downloaded via /api/jobs/:id/psd.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VPS_API_DIR = ROOT / "vps-api"
WORKER_SCRIPT = ROOT / "colab-worker" / "worker_loop.py"
TEST_PORT = 3108
TEST_SECRET = "mock-phase3-secret-999"
BASE_URL = f"http://127.0.0.1:{TEST_PORT}"


def wait_for_health(timeout: float = 10.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{BASE_URL}/api/health", timeout=2) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError("vps-api did not become healthy in time")


def submit_png_job() -> dict:
    tiny_png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
    boundary = "----Phase3MockTestBoundary"
    parts = [
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="image"; filename="sample.png"\r\n'
        f"Content-Type: image/png\r\n\r\n".encode()
        + tiny_png
        + b"\r\n",
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="resolution"\r\n\r\n768\r\n'.encode(),
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="seed"\r\n\r\n77\r\n'.encode(),
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="split_lr"\r\n\r\ntrue\r\n'.encode(),
        f"--{boundary}--\r\n".encode(),
    ]
    body = b"".join(parts)
    req = urllib.request.Request(
        f"{BASE_URL}/api/jobs",
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        assert resp.status == 202, f"Expected 202, got {resp.status}"
        return json.loads(resp.read().decode())


def main() -> int:
    tmp_data = Path(tempfile.mkdtemp(prefix="komamotion_p3_"))
    env = {
        **os.environ,
        "PORT": str(TEST_PORT),
        "DATA_DIR": str(tmp_data),
        "WORKER_SECRET": TEST_SECRET,
        "ENABLE_HF_FALLBACK": "false",
    }

    srv = subprocess.Popen(
        ["node", "dist/server.js"],
        cwd=str(VPS_API_DIR),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    try:
        wait_for_health()

        # 1. First poll registers heartbeat (queue empty)
        r1 = subprocess.run(
            [
                sys.executable,
                str(WORKER_SCRIPT),
                "--vps-url",
                BASE_URL,
                "--worker-secret",
                TEST_SECRET,
                "--mock",
                "--once",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        print(r1.stdout.strip())

        with urllib.request.urlopen(f"{BASE_URL}/api/status") as resp:
            status = json.loads(resp.read().decode())
            assert status["colabOnline"] is True, f"Worker heartbeat not recorded: {status}"

        # 2. Enqueue job -> should route to colab
        job = submit_png_job()
        assert job["provider"] == "colab", f"Expected colab provider, got {job}"

        # 3. Worker pulls job and uploads mock PSD
        r2 = subprocess.run(
            [
                sys.executable,
                str(WORKER_SCRIPT),
                "--vps-url",
                BASE_URL,
                "--worker-secret",
                TEST_SECRET,
                "--mock",
                "--once",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        print(r2.stdout.strip())

        # 4. Verify job status is done & PSD downloadable
        with urllib.request.urlopen(f"{BASE_URL}/api/jobs/{job['id']}") as resp:
            final_job = json.loads(resp.read().decode())
            assert final_job["status"] == "done", f"Expected done, got {final_job}"

        with urllib.request.urlopen(f"{BASE_URL}/api/jobs/{job['id']}/psd") as resp:
            psd_bytes = resp.read()
            assert psd_bytes[:4] == b"8BPS", "Downloaded PSD missing 8BPS signature"

        print(f"PHASE 3 MOCK WORKER VERIFICATION PASSED (job={job['id']}, psd_bytes={len(psd_bytes)})")
        return 0
    finally:
        srv.terminate()
        try:
            srv.wait(timeout=5)
        except subprocess.TimeoutExpired:
            srv.kill()
        shutil.rmtree(tmp_data, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
