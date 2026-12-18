"""Konversi media siap-pakai untuk HyperFrames (0 token AI):
- Auto-crop & center subjek jika video landscape -> 9:16 (1080x1920)
- Encode assets/person.webm, assets/person_last.png, assets/voice.m4a
- Siapkan assets/music/bgm.mp3 (fade in 0.3s, fade out 2.0s)
- Resize foto besar di assets/photos/ agar lebar maks 1080px (<2MB)
"""
import argparse
import os
import subprocess
import sys


def run(cmd):
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if r.returncode != 0:
        print(r.stdout[-1200:], file=sys.stderr)
        sys.exit(r.returncode)
    return r.stdout


def probe_video(path):
    out = run([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height:format=duration",
        "-of", "csv=p=0:s=,", path
    ]).strip().splitlines()
    parts = [p for p in ",".join(out).split(",") if p.strip()]
    w, h = int(parts[0]), int(parts[1])
    dur = float(parts[2]) if len(parts) > 2 else 0.0
    return w, h, dur


def detect_subject_crop(alpha_mov, w, h):
    """Cari pusat horizontal subjek dari bagian atas alpha channel agar sofa/kursi di bawah tidak bikin crop melebar ke 1920px."""
    if w <= h:
        return f"scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:oh-ih:color=0x00000000"
    try:
        import av
        import numpy as np
        c = av.open(alpha_mov)
        xs_all = []
        upper_h = int(h * 0.58)
        for idx, frame in enumerate(c.decode(video=0)):
            if idx % 24 == 0:
                arr = frame.to_ndarray(format="rgba")
                ys, xs = np.where(arr[:upper_h, :, 3] > 20)
                if len(xs):
                    xs_all.append((int(xs.min()), int(xs.max())))
            if len(xs_all) >= 5:
                break
        if xs_all:
            min_x = min(a for a, _ in xs_all)
            max_x = max(b for _, b in xs_all)
            cx = (min_x + max_x) // 2
            person_w = max_x - min_x
            # Jaga crop_w di kisaran 72%-86% dari tinggi frame (mis. 780-920px untuk 1080p)
            crop_w = max(int(h * 0.72), min(int(h * 0.86), person_w + 300))
            crop_w = min(w, crop_w + (crop_w % 2))
            x0 = max(0, min(w - crop_w, cx - crop_w // 2))
            scaled_h = int(round(h * 1080 / crop_w))
            if scaled_h % 2:
                scaled_h += 1
            if scaled_h <= 1920:
                pad_y = 1920 - scaled_h
                return f"crop={crop_w}:{h}:{x0}:0,scale=1080:{scaled_h},pad=1080:1920:0:{pad_y}:color=0x00000000"
            return f"crop={crop_w}:{h}:{x0}:0,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920"
    except Exception as e:
        print(f"Warn: gagal deteksi crop otomatis ({e}), pakai center crop", file=sys.stderr)
    crop_w = int(h * 0.75)
    crop_w -= crop_w % 2
    x0 = (w - crop_w) // 2
    scaled_h = int(round(h * 1080 / crop_w))
    scaled_h += scaled_h % 2
    pad_y = max(0, 1920 - scaled_h)
    return f"crop={crop_w}:{h}:{x0}:0,scale=1080:{scaled_h},pad=1080:1920:0:{pad_y}:color=0x00000000"


def optimize_photos(photos_dir):
    if not os.path.isdir(photos_dir):
        return
    try:
        from PIL import Image
    except ImportError:
        return
    for name in os.listdir(photos_dir):
        p = os.path.join(photos_dir, name)
        if not os.path.isfile(p):
            continue
        ext = os.path.splitext(name)[1].lower()
        if ext not in (".jpg", ".jpeg", ".png", ".webp"):
            continue
        try:
            size_mb = os.path.getsize(p) / (1024 * 1024)
            with Image.open(p) as im:
                if im.width <= 1200 and size_mb <= 1.8:
                    continue
                if im.width > 1200:
                    nh = int(round(im.height * 1080 / im.width))
                    im = im.resize((1080, nh), Image.LANCZOS)
                if ext in (".jpg", ".jpeg"):
                    if im.mode in ("RGBA", "P"):
                        im = im.convert("RGB")
                    im.save(p, quality=88, optimize=True)
                elif ext == ".png":
                    im.save(p, optimize=True)
                else:
                    im.save(p, quality=88)
                print(f"Optimized photo: {name}")
        except Exception as e:
            print(f"Warn: gagal resize {name}: {e}", file=sys.stderr)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--footage", required=True)
    ap.add_argument("--alpha", default="")
    ap.add_argument("--project-dir", required=True)
    ap.add_argument("--bgm", default="")
    ap.add_argument("--keep-original", action="store_true")
    args = ap.parse_args()

    assets = os.path.join(args.project_dir, "assets")
    os.makedirs(assets, exist_ok=True)
    os.makedirs(os.path.join(assets, "music"), exist_ok=True)

    voice_out = os.path.join(assets, "voice.m4a")
    if not os.path.exists(voice_out):
        print("Extracting voice.m4a...")
        run(["ffmpeg", "-y", "-v", "error", "-i", args.footage, "-vn", "-c:a", "aac", "-b:a", "192k", voice_out])

    person_out = os.path.join(assets, "person.webm")
    last_out = os.path.join(assets, "person_last.png")

    if not args.keep_original and args.alpha and os.path.exists(args.alpha):
        w, h, _ = probe_video(args.alpha)
        vf = detect_subject_crop(args.alpha, w, h)
        if not os.path.exists(last_out):
            print("Extracting person_last.png...")
            run(["ffmpeg", "-y", "-v", "error", "-sseof", "-0.05", "-i", args.alpha, "-vf", vf, "-frames:v", "1", last_out])
        if not os.path.exists(person_out):
            print("Encoding person.webm (VP9 + alpha)...")
            run([
                "ffmpeg", "-y", "-v", "error", "-i", args.alpha, "-vf", vf,
                "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "4M", "-g", "25",
                "-auto-alt-ref", "0", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-threads", "16",
                "-an", person_out
            ])

    if args.bgm and os.path.exists(args.bgm):
        bgm_out = os.path.join(assets, "music", "bgm.mp3")
        if not os.path.exists(bgm_out):
            _, _, mdur = probe_video(args.bgm) if False else (0, 0, 0)
            dur_str = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", args.bgm]).strip()
            mdur = float(dur_str) if dur_str else 30.0
            fade_out_st = max(0.5, mdur - 2.0)
            print("Preparing bgm.mp3...")
            run([
                "ffmpeg", "-y", "-v", "error", "-i", args.bgm,
                "-af", f"afade=t=in:st=0:d=0.3,afade=t=out:st={fade_out_st:.2f}:d=2.0",
                "-c:a", "libmp3lame", "-b:a", "192k", bgm_out
            ])

    optimize_photos(os.path.join(assets, "photos"))
    print("OK -> prep_media selesai")


if __name__ == "__main__":
    main()
