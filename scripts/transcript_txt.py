"""Ringkas transkrip whisper (work/<slug>.json) jadi teks yang mudah dibaca.

  python scripts/transcript_txt.py work/<slug>.json      -> work/<slug>_transcript.txt

Tiap baris: [mulai-selesai] kalimat, lalu kata@detik di bawahnya (untuk menyusun beat).
"""
import json
import os
import sys

src = sys.argv[1]
d = json.load(open(src, encoding="utf-8"))
lines = [f"# {os.path.basename(src)}  bahasa={d.get('language', '?')}"]
for s in d["segments"]:
    w = s.get("words", [])
    a = w[0]["start"] if w else s.get("start", 0)
    b = w[-1]["end"] if w else s.get("end", 0)
    lines.append(f"[{a:6.2f}-{b:6.2f}] {s.get('text', '').strip()}")
    lines.append("    " + " ".join(f"{x['word'].strip()}@{x['start']:.2f}" for x in w))
out = os.path.splitext(src)[0] + "_transcript.txt"
open(out, "w", encoding="utf-8").write("\n".join(lines) + "\n")
print(f"OK -> {out}")
