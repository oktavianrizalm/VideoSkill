"""Hapus latar footage dengan RobustVideoMatting.

Pakai:
  .venv/bin/python scripts/matte.py footage/take1.mp4 work/take1_alpha.mov
  --model resnet50|mobilenetv3   (default resnet50: lebih rapi, lebih lambat)
  --downsample 0.25              (0.25 untuk 1080p/4K, 0.4 kalau orangnya kecil di frame)

Jalan di Mac (GPU Apple), Windows/Linux (GPU NVIDIA) atau CPU.
Hasil: ProRes 4444 dengan alpha (latar transparan), siap ditaruh di atas
latar studio di HyperFrames.
"""
import argparse
import os
import shutil
import subprocess
import sys

import torch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "models", "RobustVideoMatting"))

from inference import convert_video  # noqa: E402
from model import MattingNetwork  # noqa: E402


def main():
    p = argparse.ArgumentParser()
    p.add_argument("input")
    p.add_argument("output")
    p.add_argument("--model", default="resnet50", choices=["resnet50", "mobilenetv3"])
    p.add_argument("--downsample", type=float, default=0.25)
    p.add_argument("--chunk", type=int, default=4)
    p.add_argument(
        "--keep-below",
        type=float,
        default=0.0,
        help="Pertahankan latar asli di bawah batas persentase tinggi frame (0.0-1.0, mis. 0.62 untuk pertahankan sofa/kursi dan hapus tembok atas saja).",
    )
    a = p.parse_args()

    # NVIDIA (Windows/Linux) -> Apple GPU (Mac) -> CPU (lambat, tapi jalan)
    if torch.cuda.is_available():
        device = "cuda"
    elif torch.backends.mps.is_available():
        device = "mps"
    else:
        device = "cpu"
    print("device:", device)
    net = MattingNetwork(a.model).eval().to(device)
    net.load_state_dict(torch.load(os.path.join(ROOT, "models", f"rvm_{a.model}.pth"), map_location=device))

    tmp_dir = a.output + ".frames"
    convert_video(
        net,
        input_source=a.input,
        output_type="png_sequence",
        output_composition=tmp_dir,
        downsample_ratio=a.downsample,
        seq_chunk=a.chunk,
        device=device,
    )

    fps = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=r_frame_rate", "-of", "csv=p=0", a.input],
        capture_output=True, text=True).stdout.strip() or "30"
    if 0.05 < a.keep_below < 0.98:
        # Pertahankan bagian bawah video asli (mis. sofa/kursi) tetap opaque,
        # sementara bagian atas tetap memakai alpha RVM (tembok atas dihapus).
        ratio = round(a.keep_below, 4)
        h_ratio = round(1.0 - ratio, 4)
        fc = (
            f"[0:v]format=yuva444p10le[rvm];"
            f"[1:v]format=yuva444p10le,crop=iw:round(ih*{h_ratio}):0:round(ih*{ratio})[bot];"
            f"[rvm][bot]overlay=0:round(H*{ratio}):shortest=1:format=auto[out]"
        )
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error",
             "-framerate", fps, "-i", os.path.join(tmp_dir, "%04d.png"),
             "-i", a.input,
             "-filter_complex", fc, "-map", "[out]",
             "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", a.output],
            check=True)
    else:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-framerate", fps,
             "-i", os.path.join(tmp_dir, "%04d.png"),
             "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", a.output],
            check=True)
    shutil.rmtree(tmp_dir, ignore_errors=True)
    print("OK ->", a.output)


if __name__ == "__main__":
    main()
