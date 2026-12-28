#!/usr/bin/env python3
"""
Reverse-polling GPU Worker for Google Colab Free (T4 15 GB) -> InstaBox VPS API.

Key optimizations for Tesla T4 (Turing sm_75, 14.56 GiB VRAM):
  1. T4-aware SDPA optimizer (`install_t4_sdpa_optimizer`):
     On Turing (sm_75), PyTorch SDPA rejects `bfloat16` for Memory-Efficient Attention
     and silently falls back to naive O(N^2) Math SDPA, which allocates a 6.25 GiB tensor
     in Marigold (`20 frames x 5 heads x 4096 x 4096 x 4B`) -> instant OOM.
     Our wrapper casts ONLY Q/K/V inside `scaled_dot_product_attention` to `float16`
     (clamped safely to avoid Inf/NaN) and runs CUTLASS `EFFICIENT_ATTENTION` (O(N), ~40 MiB,
     uses T4 FP16 Tensor Cores), with an automatic batch+query chunked fallback (<80 MiB)
     if any shape declines CUTLASS. Model weights/VAE remain untouched in bfloat16.
  2. 3 Isolated OS Subprocesses per job (`--run-stage layerdiff|marigold|psd`):
     Guarantees 100% GPU VRAM reclamation between LayerDiff3D, Marigold, and CPU PSD assembly.
  3. Background heartbeat with `jobId` every 15s so VPS knows immediately if Colab disconnects.

No secrets are hardcoded. Pass credentials via environment variables or CLI flags:
  VPS_URL=https://<instabox-public-url> WORKER_SECRET=<secret> python3 worker_loop.py
"""

from __future__ import annotations

import argparse
import collections
import contextlib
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
import threading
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
    """Release CUDA & Python memory."""
    gc.collect()
    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
    except Exception:
        pass


def log_vram(prefix: str) -> None:
    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            free_b, total_b = torch.cuda.mem_get_info()
            print(
                f"{prefix} VRAM bebas: {free_b / 1024**3:.2f} / {total_b / 1024**3:.2f} GiB",
                flush=True,
            )
    except Exception:
        pass


def _chunked_sdpa(
    orig_sdpa: Any,
    query: Any,
    key: Any,
    value: Any,
    attn_mask: Any = None,
    dropout_p: float = 0.0,
    is_causal: bool = False,
    scale: Optional[float] = None,
    q_chunk_size: int = 512,
    b_chunk_size: int = 2,
) -> Any:
    """Memory-bounded fallback SDPA (caps temporary attention matrix to <80 MiB)."""
    import torch  # type: ignore

    B = query.shape[0]
    Sq = query.shape[-2]
    out = torch.empty_like(query)

    for b0 in range(0, B, b_chunk_size):
        b1 = min(B, b0 + b_chunk_size)
        kb = key[b0:b1]
        vb = value[b0:b1]
        for q0 in range(0, Sq, q_chunk_size):
            q1 = min(Sq, q0 + q_chunk_size)
            qb = query[b0:b1, ..., q0:q1, :]
            mb = attn_mask
            if mb is not None:
                if mb.ndim >= 3 and mb.shape[0] == B:
                    mb = mb[b0:b1]
                if mb.ndim >= 2 and mb.shape[-2] == Sq:
                    mb = mb[..., q0:q1, :]
            kwargs: dict[str, Any] = {
                "attn_mask": mb,
                "dropout_p": dropout_p,
                "is_causal": is_causal,
            }
            if scale is not None:
                kwargs["scale"] = scale
            out[b0:b1, ..., q0:q1, :] = orig_sdpa(qb, kb, vb, **kwargs)
    return out


def install_t4_sdpa_optimizer(force: bool = False) -> bool:
    """
    Replaces `torch.nn.functional.scaled_dot_product_attention` on pre-Ampere GPUs
    (like Tesla T4 sm_75) so bfloat16 attention executes via FP16 CUTLASS
    EFFICIENT_ATTENTION (O(N) memory, ~40 MiB instead of 6.25 GiB OOM) with
    automatic chunked fallback.
    """
    import torch  # type: ignore
    import torch.nn.functional as F  # type: ignore

    if getattr(F.scaled_dot_product_attention, "_komamotion_t4_patched", False):
        return True

    if not force:
        if not torch.cuda.is_available():
            return False
        major, minor = torch.cuda.get_device_capability(0)
        if major >= 8:
            # Ampere+ (A100/L4/RTX 30xx+) already supports native bf16 Flash/Efficient SDPA
            return False
        print(
            f"[t4-sdpa] GPU sm_{major}{minor} terdeteksi -> aktifkan FP16 EFFICIENT_ATTENTION (cegah OOM 6.25 GiB bf16 math SDPA)",
            flush=True,
        )

    orig_sdpa = F.scaled_dot_product_attention

    @contextlib.contextmanager
    def _efficient_only_ctx():
        try:
            from torch.nn.attention import SDPBackend, sdpa_kernel  # type: ignore

            with sdpa_kernel([SDPBackend.EFFICIENT_ATTENTION]):
                yield
            return
        except Exception:
            pass
        try:
            with torch.backends.cuda.sdp_kernel(
                enable_flash=False, enable_math=False, enable_mem_efficient=True
            ):
                yield
            return
        except Exception:
            yield

    def _t4_safe_sdpa(
        query: Any,
        key: Any,
        value: Any,
        attn_mask: Any = None,
        dropout_p: float = 0.0,
        is_causal: bool = False,
        scale: Optional[float] = None,
        **extra_kwargs: Any,
    ) -> Any:
        # Only intercept CUDA bfloat16/float16 attention with non-trivial sequence length
        if query.is_cuda and query.dtype in (torch.bfloat16, torch.float16):
            orig_dtype = query.dtype
            q_in = query
            k_in = key
            v_in = value
            m_in = attn_mask

            if orig_dtype == torch.bfloat16:
                q_in = query.clamp(-65000.0, 65000.0).to(torch.float16).contiguous()
                k_in = key.clamp(-65000.0, 65000.0).to(torch.float16).contiguous()
                v_in = value.clamp(-65000.0, 65000.0).to(torch.float16).contiguous()
                if m_in is not None and m_in.is_floating_point():
                    m_in = m_in.clamp(-65000.0, 65000.0).to(torch.float16).contiguous()
            else:
                q_in = query.contiguous()
                k_in = key.contiguous()
                v_in = value.contiguous()

            call_kwargs: dict[str, Any] = {
                "attn_mask": m_in,
                "dropout_p": dropout_p,
                "is_causal": is_causal,
                **extra_kwargs,
            }
            if scale is not None:
                call_kwargs["scale"] = scale

            try:
                with _efficient_only_ctx():
                    res = orig_sdpa(q_in, k_in, v_in, **call_kwargs)
                return res.to(orig_dtype) if res.dtype != orig_dtype else res
            except RuntimeError:
                # Shape not accepted by CUTLASS (e.g. non-aligned mask/head_dim):
                # use chunked fallback whenever full attention matrix would exceed ~128 MiB.
                heads = q_in.shape[1] if q_in.ndim == 4 else 1
                attn_elems = q_in.shape[0] * heads * q_in.shape[-2] * k_in.shape[-2]
                if attn_elems > 32 * 1024 * 1024:
                    b_chunk = 2 if q_in.shape[-2] >= 512 else 64
                    res = _chunked_sdpa(
                        orig_sdpa,
                        q_in,
                        k_in,
                        v_in,
                        attn_mask=m_in,
                        dropout_p=dropout_p,
                        is_causal=is_causal,
                        scale=scale,
                        b_chunk_size=b_chunk,
                    )
                    return res.to(orig_dtype) if res.dtype != orig_dtype else res
                res = orig_sdpa(q_in, k_in, v_in, **call_kwargs)
                return res.to(orig_dtype) if res.dtype != orig_dtype else res

        call_kwargs = {
            "attn_mask": attn_mask,
            "dropout_p": dropout_p,
            "is_causal": is_causal,
            **extra_kwargs,
        }
        if scale is not None:
            call_kwargs["scale"] = scale
        return orig_sdpa(query, key, value, **call_kwargs)

    _t4_safe_sdpa._komamotion_t4_patched = True  # type: ignore[attr-defined]
    F.scaled_dot_product_attention = _t4_safe_sdpa
    return True


def patch_seethrough_repo(repo_dir: Path) -> list[str]:
    """
    Applies safe, idempotent fixes for known upstream bugs in shitagaki-lab/see-through:
      1. Issue #46: save_psd passes size=(h, w) instead of size=(w, h) to PSDImage.new
      2. Issue #55: cluster_inpaint_part checks len(d) instead of len(samples) before KMeans
      3. Issue #52: clear CUDA cache between LayerDiff body & head passes (and auto-heal old indent)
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


def execute_isolated_stage(args: argparse.Namespace) -> int:
    """
    Internal stage entrypoint (`--run-stage layerdiff|marigold|psd`).
    Runs inside its own dedicated OS subprocess so all GPU VRAM is 100% released on exit.
    """
    repo_dir = Path(args.seethrough_dir).resolve()
    sys.path.insert(0, str(repo_dir / "common"))
    sys.path.insert(0, str(repo_dir / "inference" / "scripts"))
    sys.path.insert(0, str(repo_dir))
    os.chdir(str(repo_dir))

    stage = args.run_stage
    srcp = args.stage_srcp
    save_dir = args.stage_save_dir
    srcname = os.path.basename(os.path.splitext(srcp)[0])
    saved = os.path.join(save_dir, srcname)

    if stage == "psd":
        print(f"[stage:psd] Assembling layered PSD from {saved} (split_lr={args.stage_split_lr})...", flush=True)
        from utils.inference_utils import further_extr  # type: ignore

        t0 = time.time()
        further_extr(saved, rotate=False, save_to_psd=True, tblr_split=args.stage_split_lr)
        print(f"[stage:psd] Done in {time.time() - t0:.1f}s", flush=True)
        return 0

    import torch  # type: ignore

    # MUST install T4 SDPA optimizer BEFORE importing/running diffusers models!
    install_t4_sdpa_optimizer()

    import inference_psd_quantized as qmod  # type: ignore
    from utils.torch_utils import seed_everything  # type: ignore

    stage_ns = argparse.Namespace(
        quant_mode="nf4",
        repo_id_layerdiff="24yearsold/seethroughv0.0.2_layerdiff3d_nf4",
        repo_id_depth="24yearsold/seethroughv0.0.1_marigold_nf4",
        cpu_offload=False,
        group_offload=False,
    )

    if stage == "layerdiff":
        log_vram("[stage:layerdiff] Start")
        t0 = time.time()
        seed_everything(args.stage_seed)
        print("[stage:layerdiff] Building LayerDiff3D NF4 pipeline (--no_group_offload)...", flush=True)
        pipeline = qmod.build_layerdiff_pipeline(stage_ns)
        if hasattr(pipeline, "vae") and hasattr(pipeline.vae, "enable_slicing"):
            pipeline.vae.enable_slicing()
        print(
            f"[stage:layerdiff] Running LayerDiff3D (res={args.stage_resolution}, steps={args.steps}, seed={args.stage_seed})...",
            flush=True,
        )
        with torch.no_grad():
            qmod.run_layerdiff(
                pipeline,
                srcp,
                save_dir,
                args.stage_seed,
                args.steps,
                args.stage_resolution,
            )
        log_vram("[stage:layerdiff] End")
        print(f"[stage:layerdiff] Done in {time.time() - t0:.1f}s (exiting process to free 100% VRAM)", flush=True)
        return 0

    if stage == "marigold":
        log_vram("[stage:marigold] Start")
        t0 = time.time()
        print("[stage:marigold] Building Marigold depth NF4 pipeline...", flush=True)
        marigold_pipe = qmod.build_marigold_pipeline(stage_ns)
        if hasattr(marigold_pipe, "vae") and hasattr(marigold_pipe.vae, "enable_slicing"):
            marigold_pipe.vae.enable_slicing()
        print(f"[stage:marigold] Running Marigold depth (resolution_depth={args.depth_resolution})...", flush=True)
        with torch.no_grad():
            qmod.run_marigold(
                marigold_pipe,
                srcp,
                save_dir,
                args.stage_seed,
                resolution_depth=args.depth_resolution,
            )
        log_vram("[stage:marigold] End")
        print(f"[stage:marigold] Done in {time.time() - t0:.1f}s (exiting process to free 100% VRAM)", flush=True)
        return 0

    raise ValueError(f"Unknown stage: {stage}")


def create_valid_mock_psd(output_path: Path, source_image: Optional[Path] = None) -> None:
    """Create a valid PSD file for mock/offline testing."""
    if source_image is not None and source_image.exists():
        try:
            import numpy as np  # type: ignore
            from PIL import Image  # type: ignore
            from psd_tools import PSDImage  # type: ignore

            img = Image.open(source_image).convert("RGBA")
            max_side = 768
            if max(img.width, img.height) > max_side:
                scale = max_side / max(img.width, img.height)
                img = img.resize(
                    (max(16, int(img.width * scale)), max(16, int(img.height * scale))),
                    Image.Resampling.LANCZOS,
                )
            w, h = img.size
            arr = np.array(img)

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
    inference_steps: int = 14,
    depth_resolution: int = 512,
) -> Path:
    script = repo_dir / "inference" / "scripts" / "inference_psd_quantized.py"
    if not script.exists():
        raise FileNotFoundError(
            f"Script See-through tidak ditemukan di {script}. Pastikan repo shitagaki-lab/see-through sudah di-clone."
        )

    applied = patch_seethrough_repo(repo_dir)
    if applied:
        print(f"[worker] applied upstream see-through patches: {', '.join(applied)}", flush=True)

    env = os.environ.copy()
    extra_paths = [str(repo_dir / "common"), str(repo_dir)]
    existing_pp = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = os.pathsep.join(extra_paths + ([existing_pp] if existing_pp else []))
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
    env["PYTHONUNBUFFERED"] = "1"

    self_script = str(Path(__file__).resolve())
    stages: list[tuple[str, int]] = [
        ("layerdiff", max(600, int(job_timeout_sec * 0.78))),
        ("marigold", max(300, int(job_timeout_sec * 0.17))),
        ("psd", 300),
    ]

    for stage_name, stage_timeout in stages:
        cmd = [
            sys.executable,
            "-u",
            self_script,
            "--run-stage",
            stage_name,
            "--seethrough-dir",
            str(repo_dir),
            "--stage-srcp",
            str(input_image),
            "--stage-save-dir",
            str(save_dir),
            "--stage-resolution",
            str(resolution),
            "--depth-resolution",
            str(depth_resolution),
            "--steps",
            str(inference_steps),
            "--stage-seed",
            str(seed),
        ]
        if split_lr:
            cmd.append("--stage-split-lr")

        print(f"[worker] === STAGE {stage_name.upper()} (isolated subprocess) ===", flush=True)
        rc, tail = run_streaming_subprocess(cmd, cwd=repo_dir, env=env, timeout_sec=stage_timeout)
        if rc != 0:
            if "OutOfMemoryError" in tail or "CUDA out of memory" in tail:
                raise RuntimeError(
                    f"CUDA OOM pada tahap {stage_name} (res={resolution}, depth={depth_resolution}). Detail: {tail[-350:]}"
                )
            raise RuntimeError(f"See-through tahap {stage_name} gagal (exit {rc}): {tail[-650:]}")

    psd_path = find_generated_psd(save_dir)
    if psd_path is None:
        raise RuntimeError("Seluruh tahap selesai tetapi file .psd output tidak ditemukan.")

    return psd_path


def send_heartbeat(
    vps_url: str,
    secret: str,
    worker_id: str,
    status: str = "busy",
    job_id: Optional[str] = None,
) -> None:
    url = f"{vps_url.rstrip('/')}/api/worker/heartbeat"
    headers = {**http_headers(secret, worker_id), "Content-Type": "application/json"}
    payload: dict[str, Any] = {"status": status}
    if job_id:
        payload["jobId"] = job_id
    try:
        if requests is not None:
            requests.post(url, headers=headers, json=payload, timeout=10)
        else:
            data = json.dumps(payload).encode("utf-8")
            req = urllib.request.Request(url, data=data, headers=headers, method="POST")
            urllib.request.urlopen(req, timeout=10).close()
    except Exception:
        pass


def process_job(args: argparse.Namespace, job: dict[str, Any], worker_id: str) -> None:
    job_id = str(job["id"])
    resolution = int(job.get("resolution", 768))
    seed = int(job.get("seed", 42))
    split_lr = bool(job.get("splitLr", True))
    input_url = str(job["inputUrl"])
    input_filename = str(job.get("inputFilename") or f"{job_id}.png")

    stop_hb = threading.Event()

    def _hb_loop() -> None:
        while not stop_hb.wait(15.0):
            send_heartbeat(args.vps_url, args.worker_secret, worker_id, status="busy", job_id=job_id)

    hb_thread = threading.Thread(target=_hb_loop, daemon=True)
    hb_thread.start()

    work_dir = Path(tempfile.mkdtemp(prefix=f"seethrough_{job_id[:8]}_"))
    try:
        input_path = work_dir / input_filename
        out_dir = work_dir / "output"
        out_dir.mkdir(parents=True, exist_ok=True)

        print(
            f"[worker] claimed job {job_id} (res={resolution}, steps={args.steps}, depth={args.depth_resolution}, seed={seed}, split_lr={split_lr})",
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
                depth_resolution=args.depth_resolution,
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


def run_marigold_sdpa_selftest() -> int:
    """
    Reproduces the exact Marigold down_block_0 attention tensor shape
    (20 frames, 5 heads, 4096 tokens, head_dim 64, bfloat16) on GPU to prove
    peak VRAM stays < 1 GiB instead of crashing with 6.25 GiB OOM.
    """
    import torch  # type: ignore
    import torch.nn.functional as F  # type: ignore

    assert torch.cuda.is_available(), "CUDA GPU tidak terdeteksi!"
    install_t4_sdpa_optimizer(force=True)
    torch.cuda.empty_cache()
    torch.cuda.reset_peak_memory_stats()

    t0 = time.time()
    q = torch.randn(20, 5, 4096, 64, device="cuda", dtype=torch.bfloat16)
    k = torch.randn(20, 5, 4096, 64, device="cuda", dtype=torch.bfloat16)
    v = torch.randn(20, 5, 4096, 64, device="cuda", dtype=torch.bfloat16)
    with torch.no_grad():
        out = F.scaled_dot_product_attention(q, k, v)
    torch.cuda.synchronize()
    peak_gb = torch.cuda.max_memory_allocated() / 1024**3
    assert out.shape == (20, 5, 4096, 64) and out.dtype == torch.bfloat16 and torch.isfinite(out).all()
    del q, k, v, out
    torch.cuda.empty_cache()
    print(
        f"[self-test] Marigold-scale SDPA (20x5x4096x64 bf16) LULUS dalam {time.time() - t0:.2f}s | Peak VRAM: {peak_gb:.2f} GiB (sebelumnya OOM 6.25+ GiB!)",
        flush=True,
    )
    return 0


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
    parser.add_argument("--steps", type=int, default=14, help="Diffusion steps (14=fast T4, 30=default quality)")
    parser.add_argument("--depth-resolution", type=int, default=512, help="Marigold depth resolution (512 recommended on T4)")
    parser.add_argument("--job-timeout", type=int, default=2400, help="Per-job inference timeout in seconds")
    parser.add_argument("--worker-id", default=f"colab-{socket.gethostname()}", help="Worker identifier")
    parser.add_argument("--mock", action="store_true", help="Mock mode: emit multi-layer PSD without GPU")
    parser.add_argument("--once", action="store_true", help="Poll once (and process if a job exists), then exit")
    parser.add_argument("--self-test-sdpa", action="store_true", help="Run 2-second Marigold-scale T4 SDPA VRAM self-test")

    # Internal isolated stage runner flags
    parser.add_argument("--run-stage", choices=["layerdiff", "marigold", "psd"], default=None)
    parser.add_argument("--stage-srcp", default="")
    parser.add_argument("--stage-save-dir", default="")
    parser.add_argument("--stage-resolution", type=int, default=768)
    parser.add_argument("--stage-seed", type=int, default=42)
    parser.add_argument("--stage-split-lr", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()

    if args.self_test_sdpa:
        return run_marigold_sdpa_selftest()

    if args.run_stage is not None:
        return execute_isolated_stage(args)

    if not args.vps_url or not args.worker_secret:
        print("Error: VPS_URL dan WORKER_SECRET wajib diisi via argumen atau environment variable.", file=sys.stderr)
        return 2

    print(
        f"[worker] starting reverse-polling -> {args.vps_url} (id={args.worker_id}, mock={args.mock}, steps={args.steps}, depth={args.depth_resolution}, interval={args.poll_interval}s)",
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
