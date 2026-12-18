"""Transkrip footage dengan waktu per kata (untuk menyamakan teks dengan suara).

Pakai:
  python scripts/transcribe.py footage/take1.mp4            -> work/take1.json
  --language id     (default Indonesia; "auto" = deteksi otomatis)
  --model turbo     (turbo = whisper-large-v3-turbo; small/base lebih cepat di CPU)

Mac Apple Silicon memakai mlx-whisper (GPU Apple). Windows/Linux memakai
faster-whisper (GPU NVIDIA kalau ada, kalau tidak CPU). Hasilnya format yang sama:
{"text": ..., "segments": [{"start", "end", "text", "words": [{"word", "start", "end", "probability"}]}]}
"""
import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MLX_MODELS = {"turbo": "mlx-community/whisper-large-v3-turbo",
              "small": "mlx-community/whisper-small-mlx",
              "base": "mlx-community/whisper-base-mlx"}
FW_MODELS = {"turbo": "large-v3-turbo", "small": "small", "base": "base"}


def with_mlx(path, lang, model):
    import mlx_whisper
    r = mlx_whisper.transcribe(path, path_or_hf_repo=MLX_MODELS.get(model, model),
                               language=lang, word_timestamps=True)
    return {"text": r["text"], "segments": [
        {"start": s["start"], "end": s["end"], "text": s["text"],
         "words": [{k: w[k] for k in ("word", "start", "end", "probability")} for w in s.get("words", [])]}
        for s in r["segments"]]}


def add_cuda12_dlls():
    """Windows: ctranslate2 (faster-whisper) butuh DLL CUDA 12 (cublas64_12, cudnn64_9),
    sedangkan torch di .venv membawa CUDA 13. DLL CUDA 12 dipasang lewat pip
    (nvidia-cublas-cu12, nvidia-cudnn-cu12) ke site-packages/nvidia/*/bin."""
    if os.name != "nt":
        return
    import site
    for sp in site.getsitepackages():
        base = os.path.join(sp, "nvidia")
        if not os.path.isdir(base):
            continue
        for pkg in os.listdir(base):
            b = os.path.join(base, pkg, "bin")
            if os.path.isdir(b):
                os.add_dll_directory(b)
                os.environ["PATH"] = b + os.pathsep + os.environ.get("PATH", "")


def with_faster_whisper(path, lang, model):
    add_cuda12_dlls()
    # Jangan import torch di sini: torch memuat DLL CUDA 13 miliknya dan bisa bentrok.
    import ctranslate2
    from faster_whisper import WhisperModel
    try:
        cuda = ctranslate2.get_cuda_device_count() > 0
    except Exception:
        cuda = False
    m = WhisperModel(FW_MODELS.get(model, model), device="cuda" if cuda else "cpu",
                     compute_type="float16" if cuda else "int8")
    print("faster-whisper on", "cuda" if cuda else "cpu", file=sys.stderr)
    segs, _ = m.transcribe(path, language=lang, word_timestamps=True)
    out = []
    for s in segs:
        out.append({"start": s.start, "end": s.end, "text": s.text, "words": [
            {"word": w.word, "start": w.start, "end": w.end, "probability": w.probability}
            for w in (s.words or [])]})
    return {"text": "".join(s["text"] for s in out), "segments": out}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("input")
    p.add_argument("--language", default="id")
    p.add_argument("--model", default="turbo")
    p.add_argument("--out", help="default work/<nama>.json")
    p.add_argument("--backend", choices=["auto", "mlx", "faster-whisper"], default="auto")
    a = p.parse_args()

    backend = a.backend
    if backend == "auto":
        try:
            import mlx_whisper  # noqa: F401
            backend = "mlx"
        except ImportError:
            backend = "faster-whisper"
    lang = None if a.language == "auto" else a.language   # auto = deteksi otomatis
    r = (with_mlx if backend == "mlx" else with_faster_whisper)(a.input, lang, a.model)

    out = a.out or os.path.join(ROOT, "work", os.path.splitext(os.path.basename(a.input))[0] + ".json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(r, f, ensure_ascii=False, indent=1)
    n = sum(len(s["words"]) for s in r["segments"])
    print(f"OK ({backend}, {n} kata) -> {out}")


if __name__ == "__main__":
    main()
