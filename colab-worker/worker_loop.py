#!/usr/bin/env python3
"""
Reverse-polling GPU Worker for Google Colab Free (T4 15 GB) -> InstaBox VPS API.

Runs `shitagaki-lab/see-through` NF4 quantized inference (`inference_psd_quantized.py`)
with `--no_group_offload` (fixes upstream Issue #52 CUBLAS_STATUS_ALLOC_FAILED crash on
bitsandbytes 4-bit NF4; peak VRAM is ~6.7 GB, well within Colab T4's 15 GB).

No secrets are hardcoded. Pass credentials via environment variables or CLI flags:
  VPS_URL=https://<instabox-public-url> WORKER_SECRET=<secret> python3 worker_loop.py
"""

from __future__ import annotations

import argparse
import collections
import gc
import glob
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Optional

try:
    import requests
except ImportError:
    requests = None  # type: ignore[assignment]


def clear_cuda_cache() -> None:
    """Release CUDA & Python memory after every job to prevent T4 15 GB OOM."""
    gc.collect()
    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
    except Exception:
        pass


def patch_seethrough_repo(repo_dir: Path) -> list[str]:
    """
    Applies safe, idempotent fixes for known upstream bugs in shitagaki-lab/see-through:
      1. Issue #46: save_psd passes size=(h, w) instead of size=(w, h) to PSDImage.new
      2. Issue #55: cluster_inpaint_part checks len(d) instead of len(samples) before KMeans
      3. Issue #52: clear CUDA cache between LayerDiff body & head passes to keep VRAM low
      4. Ensure `assets` symlink points to `common/assets`
    """
    applied: list[str] = []

    assets_link = repo_dir / "assets"
    common_assets = repo_dir / "common" / "assets"
    if not assets_link.exists() and common_assets.exists():
        try:
            assets_link.symlink_to(common_assets)
            applied.append("assets_symlink")
        except OSError:
            pass

    io_utils = repo_dir / "common" / "utils" / "io_utils.py"
    if io_utils.exists():
        txt = io_utils.read_text(encoding="utf-8")
        old = "psd_image = PSDImage.new(mode=mode, size=(h, w), depth=8)"
        new = "psd_image = PSDImage.new(mode=mode, size=(w, h), depth=8)"
        if old in txt:
            io_utils.write_text(txt.replace(old, new, 1), encoding="utf-8")
            applied.append("fix_save_psd_wh_issue46")

    torchcv = repo_dir / "common" / "utils" / "torchcv.py"
    if torchcv.exists():
        txt = torchcv.read_text(encoding="utf-8")
        old_block = (
            "    if len(d) > max_nsamples:\n"
            "        shuffle_ids = list(range(len(d)))\n"
        )
        new_block = (
            "    if len(samples) > max_nsamples:\n"
            "        shuffle_ids = list(range(len(samples)))\n"
        )
        if old_block in txt:
            torchcv.write_text(txt.replace(old_block, new_block, 1), encoding="utf-8")
            applied.append("fix_kmeans_samples_issue55")

    quant_script = repo_dir / "inference" / "scripts" / "inference_psd_quantized.py"
    if quant_script.exists():
        txt = quant_script.read_text(encoding="utf-8")
        # Auto-heal previous 8-space indent bug if repo already existed in Colab
        broken_snip = "        torch.cuda.empty_cache()\n    # Head pass"
        fixed_snip = "    torch.cuda.empty_cache()\n    # Head pass"
        if broken_snip in txt:
            txt = txt.replace(broken_snip, fixed_snip)
            quant_script.write_text(txt, encoding="utf-8")
            applied.append("heal_head_pass_indent")
        elif fixed_snip not in txt and "    # Head pass" in txt:
            txt = txt.replace("    # Head pass", fixed_snip, 1)
            quant_script.write_text(txt, encoding="utf-8")
            applied.append("clear_cache_before_head_pass")

    return applied


def create_valid_mock_psd(output_path: Path, source_image: Optional[Path] = None) -> None:
    """
    Create a valid PSD file for mock/offline testing.
    If `psd_tools` + `Pillow` + `source_image` are available, writes a real multi-layer
    RGBA PSD (back hair / topwear / head / front hair) matching See-through's `save_psd`
    format so the browser Layer Inspector & WebGL2 Motion can be tested end-to-end!
    """
    if source_image is not None and source_image.exists():
        try:
            import numpy as np  # type: ignore
            from PIL import Image  # type: ignore
            from psd_tools import PSDImage  # type: ignore

            img = Image.open(source_image).convert("RGBA")
            # Keep mock PSD reasonably sized for fast verification
            max_side = 768
            if max(img.width, img.height) > max_side:
                scale = max_side / max(img.width, img.height)
                img = img.resize(
                    (max(16, int(img.width * scale)), max(16, int(img.height * scale))),
                    Image.Resampling.LANCZOS,
                )
            w, h = img.size
            arr = np.array(img)

            # Slice into 4 clean non-empty semantic mock layers for full UI/WebGL verification
            psd = PSDImage.new(mode="RGBA", size=(w, h), depth=8)
            bands = [
                ("back hair", 0, int(h * 0.65), 0, w),
                ("topwear", int(h * 0.45), h, 0, w),
                ("head", int(h * 0.05), int(h * 0.50), int(w * 0.15), int(w * 0.85)),
                ("front hair", 0, int(h * 0.40), int(w * 0.10), int(w * 0.90)),
            ]
            for name, y1, y2, x1, x2 in bands:
                crop = arr[y1:y2, x1:x2].copy()
                if crop.size == 0:
                    continue
                psd.create_pixel_layer(Image.fromarray(crop), name=name, top=y1, left=x1, opacity=255)
            psd.save(str(output_path))
            return
        except Exception:
            pass

    # Minimal 1x1 RGB 8-bit PSD fallback if psd_tools isn't installed
    header = struct.pack(">4sH6sHIIHH", b"8BPS", 1, b"\x00" * 6, 3, 1, 1, 8, 3)
    body = struct.pack(">IIIH", 0, 0, 0, 0) + b"\xff\x80\x40"
    output_path.write_bytes(header + body)


def find_generated_psd(search_dir: Path) -> Optional[Path]:
    """Locate the newest .psd file generated inside the See-through output directory."""
    candidates = [Path(p) for p in glob.glob(str(search_dir / "**" / "*.psd"), recursive=True)]
    if not candidates:
        return None
    candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return candidates[0]


def http_headers(secret: str, worker_id: str) -> dict[str, str]:
    return {
        "X-Worker-Secret": secret,
        "X-Worker-Id": worker_id,
    }


def poll_next_job(vps_url: str, secret: str, worker_id: str, timeout: int = 20) -> Optional[dict[str, Any]]:
    url = f"{vps_url.rstrip('/')}/api/worker/next-job"
    headers = http_headers(secret, worker_id)
    if requests is not None:
        resp = requests.get(url, headers=headers, timeout=timeout)
        if resp.status_code == 204:
            return None
        resp.raise_for_status()
        return resp.json()

    req = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status == 204:
            return None
        return json.loads(resp.read().decode("utf-8"))


def download_input_image(vps_url: str, input_url: str, secret: str, worker_id: str, dest: Path) -> None:
    full_url = f"{vps_url.rstrip('/')}{input_url}"
    headers = http_headers(secret, worker_id)
    if requests is not None:
        with requests.get(full_url, headers=headers, stream=True, timeout=60) as resp:
            resp.raise_for_status()
            with dest.open("wb") as f:
                for chunk in resp.iter_content(chunk_size=65536):
                    if chunk:
                        f.write(chunk)
        return

    req = urllib.request.Request(full_url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=60) as resp:
        dest.write_bytes(resp.read())


def upload_psd_result(vps_url: str, job_id: str, psd_path: Path, secret: str, worker_id: str) -> None:
    url = f"{vps_url.rstrip('/')}/api/worker/complete/{job_id}"
    headers = http_headers(secret, worker_id)
    if requests is not None:
        with psd_path.open("rb") as f:
            resp = requests.post(
                url,
                headers=headers,
                files={"psd": (psd_path.name, f, "application/octet-stream")},
                timeout=180,
            )
        resp.raise_for_status()
        return

    boundary = f"----KomaMotionBoundary{int(time.time() * 1000)}"
    psd_bytes = psd_path.read_bytes()
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="psd"; filename="{psd_path.name}"\r\n'
        f"Content-Type: application/octet-stream\r\n\r\n"
    ).encode("utf-8") + psd_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
    req_headers = {
        **headers,
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "Content-Length": str(len(body)),
    }
    req = urllib.request.Request(url, data=body, headers=req_headers, method="POST")
    with urllib.request.urlopen(req, timeout=180) as resp:
        if resp.status >= 400:
            raise RuntimeError(f"Upload PSD failed with HTTP {resp.status}")


def report_job_failure(vps_url: str, job_id: str, error_msg: str, secret: str, worker_id: str) -> None:
    url = f"{vps_url.rstrip('/')}/api/worker/fail/{job_id}"
    headers = {**http_headers(secret, worker_id), "Content-Type": "application/json"}
    payload = {"error": error_msg[:900]}
    try:
        if requests is not None:
            requests.post(url, headers=headers, json=payload, timeout=20)
        else:
            data = json.dumps(payload).encode("utf-8")
            req = urllib.request.Request(url, data=data, headers=headers, method="POST")
            urllib.request.urlopen(req, timeout=20).close()
    except Exception as exc:
        print(f"[worker] warning: failed reporting failure for {job_id}: {exc}", flush=True)


def run_streaming_subprocess(
    cmd: list[str],
    cwd: Path,
    env: dict[str, str],
    timeout_sec: int,
) -> tuple[int, str]:
    """Stream subprocess output live to Colab logs while retaining the last 40 lines for error reports."""
    tail: collections.deque[str] = collections.deque(maxlen=40)
    start = time.monotonic()

    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )

    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            clean = line.rstrip("\r\n")
            if clean:
                print(f"  | {clean}", flush=True)
                tail.append(clean)
            if time.monotonic() - start > timeout_sec:
                proc.kill()
                raise subprocess.TimeoutExpired(cmd, timeout_sec)
        rc = proc.wait(timeout=max(1, int(timeout_sec - (time.monotonic() - start))))
    except Exception:
        proc.kill()
        raise

    return rc, "\n".join(tail)


def run_seethrough_inference(
    repo_dir: Path,
    input_image: Path,
    save_dir: Path,
    resolution: int,
    seed: int,
    split_lr: bool,
    job_timeout_sec: int,
    inference_steps: int = 18,
) -> Path:
    script = repo_dir / "inference" / "scripts" / "inference_psd_quantized.py"
    if not script.exists():
        raise FileNotFoundError(
            f"Script See-through tidak ditemukan di {script}. Pastikan repo shitagaki-lab/see-through sudah di-clone."
        )

    applied = patch_seethrough_repo(repo_dir)
    if applied:
        print(f"[worker] applied upstream see-through patches: {', '.join(applied)}", flush=True)

    # IMPORTANT (Upstream Issue #52):
    # Always pass `--no_group_offload` with NF4! Diffusers group offload crashes bitsandbytes
    # 4-bit CLIP/UNet with `CUBLAS_STATUS_ALLOC_FAILED` / illegal memory access.
    # Without group offload, NF4 peaks at ~6.7 GB VRAM (fits easily on Colab T4 15 GB).
    # 18 DPM-Solver++ steps + 512 depth resolution runs ~2x faster on T4 with sharp layers.
    cmd = [
        sys.executable,
        "-u",
        str(script),
        "--srcp",
        str(input_image),
        "--save_dir",
        str(save_dir),
        "--save_to_psd",
        "--resolution",
        str(resolution),
        "--resolution_depth",
        "512",
        "--num_inference_steps",
        str(inference_steps),
        "--seed",
        str(seed),
        "--quant_mode",
        "nf4",
        "--no_group_offload",
        "--no_cpu_offload",
    ]
    if split_lr:
        cmd.append("--tblr_split")

    env = os.environ.copy()
    extra_paths = [str(repo_dir / "common"), str(repo_dir)]
    existing_pp = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = os.pathsep.join(extra_paths + ([existing_pp] if existing_pp else []))
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
    env["PYTHONUNBUFFERED"] = "1"

    print(f"[worker] running: {' '.join(cmd)}", flush=True)
    rc, tail = run_streaming_subprocess(cmd, cwd=repo_dir, env=env, timeout_sec=job_timeout_sec)

    if rc != 0:
        if "OutOfMemoryError" in tail or "CUDA out of memory" in tail:
            raise RuntimeError(
                "GPU Colab T4 kehabisan VRAM (CUDA OOM). Coba turunkan resolusi ke 768px lalu ulangi."
            )
        raise RuntimeError(f"See-through inference gagal (exit {rc}): {tail[-750:]}")

    psd_path = find_generated_psd(save_dir)
    if psd_path is None:
        raise RuntimeError("Inference selesai tetapi file .psd output tidak ditemukan.")

    return psd_path


def send_heartbeat(vps_url: str, secret: str, worker_id: str, status: str = "busy") -> None:
    url = f"{vps_url.rstrip('/')}/api/worker/heartbeat"
    headers = {**http_headers(secret, worker_id), "Content-Type": "application/json"}
    try:
        if requests is not None:
            requests.post(url, headers=headers, json={"status": status}, timeout=10)
        else:
            data = json.dumps({"status": status}).encode("utf-8")
            req = urllib.request.Request(url, data=data, headers=headers, method="POST")
            urllib.request.urlopen(req, timeout=10).close()
    except Exception:
        pass


def process_job(args: argparse.Namespace, job: dict[str, Any], worker_id: str) -> None:
    import threading

    job_id = str(job["id"])
    resolution = int(job.get("resolution", 768))
    seed = int(job.get("seed", 42))
    split_lr = bool(job.get("splitLr", True))
    input_url = str(job["inputUrl"])
    input_filename = str(job.get("inputFilename") or f"{job_id}.png")

    stop_hb = threading.Event()

    def _hb_loop() -> None:
        while not stop_hb.wait(15.0):
            send_heartbeat(args.vps_url, args.worker_secret, worker_id, status="busy")

    hb_thread = threading.Thread(target=_hb_loop, daemon=True)
    hb_thread.start()

    work_dir = Path(tempfile.mkdtemp(prefix=f"seethrough_{job_id[:8]}_"))
    try:
        input_path = work_dir / input_filename
        out_dir = work_dir / "output"
        out_dir.mkdir(parents=True, exist_ok=True)

        print(
            f"[worker] claimed job {job_id} (res={resolution}, steps={args.steps}, seed={seed}, split_lr={split_lr})",
            flush=True,
        )
        download_input_image(args.vps_url, input_url, args.worker_secret, worker_id, input_path)

        if args.mock:
            time.sleep(0.2)
            psd_path = out_dir / f"{job_id}.psd"
            create_valid_mock_psd(psd_path, source_image=input_path)
        else:
            psd_path = run_seethrough_inference(
                repo_dir=Path(args.seethrough_dir),
                input_image=input_path,
                save_dir=out_dir,
                resolution=resolution,
                seed=seed,
                split_lr=split_lr,
                job_timeout_sec=args.job_timeout,
                inference_steps=args.steps,
            )

        print(f"[worker] uploading PSD ({psd_path.stat().st_size} bytes) for job {job_id}", flush=True)
        upload_psd_result(args.vps_url, job_id, psd_path, args.worker_secret, worker_id)
        print(f"[worker] job {job_id} completed successfully!", flush=True)
    except subprocess.TimeoutExpired:
        msg = f"Inference timeout melebihi {args.job_timeout} detik di Colab T4."
        print(f"[worker] ERROR: {msg}", flush=True)
        report_job_failure(args.vps_url, job_id, msg, args.worker_secret, worker_id)
    except Exception as exc:
        msg = str(exc)
        print(f"[worker] ERROR on job {job_id}: {msg}", flush=True)
        report_job_failure(args.vps_url, job_id, msg, args.worker_secret, worker_id)
    finally:
        stop_hb.set()
        shutil.rmtree(work_dir, ignore_errors=True)
        clear_cuda_cache()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="KomaMotion Reverse-Polling GPU Worker (See-through NF4)")
    parser.add_argument("--vps-url", default=os.environ.get("VPS_URL", ""), help="URL HTTPS Public Port InstaBox")
    parser.add_argument(
        "--worker-secret",
        default=os.environ.get("WORKER_SECRET", ""),
        help="Shared secret matching X-Worker-Secret on vps-api",
    )
    parser.add_argument(
        "--seethrough-dir",
        default=os.environ.get("SEETHROUGH_DIR", "/content/see-through"),
        help="Path to cloned shitagaki-lab/see-through repository",
    )
    parser.add_argument("--poll-interval", type=float, default=3.0, help="Polling interval in seconds")
    parser.add_argument("--steps", type=int, default=18, help="Diffusion steps (18=fast T4, 30=default quality)")
    parser.add_argument("--job-timeout", type=int, default=1500, help="Per-job inference timeout in seconds")
    parser.add_argument("--worker-id", default=f"colab-{socket.gethostname()}", help="Worker identifier")
    parser.add_argument("--mock", action="store_true", help="Mock mode: emit multi-layer PSD without GPU")
    parser.add_argument("--once", action="store_true", help="Poll once (and process if a job exists), then exit")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if not args.vps_url or not args.worker_secret:
        print("Error: VPS_URL dan WORKER_SECRET wajib diisi via argumen atau environment variable.", file=sys.stderr)
        return 2

    print(
        f"[worker] starting reverse-polling -> {args.vps_url} (id={args.worker_id}, mock={args.mock}, interval={args.poll_interval}s)",
        flush=True,
    )

    announced_online = False
    while True:
        try:
            job = poll_next_job(args.vps_url, args.worker_secret, args.worker_id)
            if not announced_online:
                announced_online = True
                print(
                    f"[worker] TERHUBUNG! GPU T4 ONLINE & standby menunggu gambar. "
                    f"Biarkan cell ini tetap berjalan, lalu buka {args.vps_url} di tab baru.",
                    flush=True,
                )
            if job is not None:
                process_job(args, job, args.worker_id)
            elif args.once:
                print("[worker] no queued jobs; exiting (--once).", flush=True)
                return 0
        except KeyboardInterrupt:
            print("\n[worker] stopped by user.", flush=True)
            return 0
        except Exception as exc:
            print(f"[worker] polling error: {exc}", flush=True)
            if args.once:
                return 1

        if args.once:
            return 0
        time.sleep(args.poll_interval)


if __name__ == "__main__":
    raise SystemExit(main())
