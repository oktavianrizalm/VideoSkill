---
name: studio-reel
description: Edit a talking-head footage into a vertical 9:16 Instagram reel in the aslaniedits style - background removed to a clean studio, kinetic type (scramble text, lime highlight chips, big words behind the head, pixel bursts), whoosh/pop SFX and a music bed - rendered with HyperFrames. Use when the user gives footage of a person (recorded or AI-generated) and asks for a reel, "edit seperti contoh", "buat reel", "hapus background jadi studio", or names the studio-editor / VideoSkill / bahan folder.
---

# Studio Reel (aslaniedits style)

The user records (or generates) footage of a person anywhere. You:
1. remove the background so the person stands in a plain studio,
2. build all the motion graphics in the style of the reference reels,
3. add SFX + music, render a 1080x1920 MP4 (or 1920x1080 if requested in `brief.md`).

Everything lives in the repo folder (`VideoSkill` / `studio-editor`). This file sits at
`<repo>/.agents/skills/studio-reel/SKILL.md`; it is usually reached
through a link (`~/.claude/skills/studio-reel`,
`~/.gemini/config/skills/studio-reel`). The setup script writes the folder's
path to `~/.studio-editor-path`: read that file first (fallback on Mac:
`cd "$(dirname "$(realpath ~/.claude/skills/studio-reel/SKILL.md)")/../../.." && pwd`).
If `.venv/` or `models/*.pth` is missing there, run the setup first:
`./setup.sh` on Mac, `powershell -ExecutionPolicy Bypass -File setup.ps1` on Windows.
Reply to the user in Bahasa Indonesia.

## Mac or Windows

The commands below use `PY` for the venv Python:
- Mac (Apple Silicon): `PY` = `.venv/bin/python` - GPU Apple (MPS), mlx-whisper.
- Windows: `PY` = `.venv\Scripts\python.exe` (in Git Bash also `.venv/Scripts/python.exe`)
  - GPU NVIDIA (CUDA) if present, otherwise CPU; faster-whisper.
  - On CPU, background removal takes roughly 3-8 min per 15 s: tell the user,
    and use `--model mobilenetv3` if they want it faster.
Write `PY` out in full in every command (shells do not expand it for you).
`ffmpeg`, `node` and HyperFrames commands are the same on both.

## Style references (look at them before designing)

- Default reference reel 1: https://www.instagram.com/p/DfZivEts0Fz/
- Default reference reel 2: https://www.instagram.com/aslaniedits/reel/Dfp71y-s_R-/
- Custom project reference: check `bahan/<nama-project>/brief.md` (Instagram URL) and `bahan/<nama-project>/referensi/` (local `.mp4` fallback if Instagram requires login).
- Finished example made with this skill (open it, it is the house style):
  `output/pmb-itpln_v1.mp4`
- Its editable source (copy scene files from here, do not start blank):
  `projects/pmb-itpln/` (`index.html`, `compositions/*.html`, `SPEC.md`)

Open the Instagram links with the browser tool and play them at 0.5x, taking
screenshots every ~0.5 s: Instagram frames often do not update when seeking.
If the Instagram link asks for login or fails to load, inspect any `.mp4` inside
`bahan/<nama-project>/referensi/` instead (extract key frames with `ffmpeg`).
Imitate the *style* (layout, motion, rhythm). Never copy their logo, their
music, or their exact text.

Full style rules: [references/style.md](references/style.md).
Reusable scene catalogue: [references/scenes.md](references/scenes.md).

## Tools already installed

| Need | Tool |
| --- | --- |
| All-in-one local prep | `scripts/prep-project.ps1 bahan/<nama-project>` (Win) or `./scripts/prep-project.sh bahan/<nama-project>` (Mac) |
| Background removal | `PY scripts/matte.py` (RobustVideoMatting; CUDA, MPS or CPU, picked automatically) |
| Word timestamps | `PY scripts/transcribe.py` (whisper-large-v3-turbo: mlx-whisper on Mac, faster-whisper on Windows) |
| Compose + render | HyperFrames 0.10.15 - read the `hyperframes` skill first. CLI: `node ~/.claude/skills/hyperframes/scripts/plugin-cli.mjs <cmd>` |
| SFX | `projects/pmb-itpln/assets/sfx/` or `~/.claude/skills/media-use/audio/assets/sfx/*.mp3` (Pixabay, free) |
| Music | `bahan/<nama-project>/musik/` (preferred) or `music/` |
| Video/audio ops | `ffmpeg`, `ffprobe` |

Below, `HF` means `node ~/.claude/skills/hyperframes/scripts/plugin-cli.mjs`
(zsh will not run it from a shell variable: write the full command each time).
Run every command from the repo root unless it says otherwise.

## Pipeline

### Alur cepat via `bahan/<nama-project>/` (Disarankan)

Jika user meminta misalnya `"Buatkan video dari bahan/<nama-project> pakai /studio-reel"`:
1. **Baca paket bahan** di `bahan/<nama-project>/`:
   - `brief.md`: baca rasio (`9:16` / `16:9`), **Batas Durasi Maksimal (detik)** (`asli` atau angka detik, mis. `15`, `30`, `45`, `60`), **Mode Latar Belakang** (`remove-all` / `keep-lower` / `keep-original` / `waist-up`), warna brand/latar, link referensi Instagram, teks wajib, CTA penutup, dan preferensi tambahan user.
     - **Aturan Batas Durasi Maksimal:** jika bukan `asli` dan durasi footage asli + `1.68` detik hold CTA melebihi batas maksimal, JANGAN potong asal-asalan. Baca `work/<slug>_summary.txt` dan `work/<slug>.json`, pertahankan poin-poin wajib di `brief.md` (*Hook*, *Teks/Angka Penting*, argumen inti, dan *CTA Penutup*), buang jeda diam/filler/pengulangan terlebih dahulu pada batas kata/kalimat yang bersih, lalu tulis `segments: [{"in": <detik>, "out": <detik>}, ...]` di `projects/<slug>/beats.json` sehingga `total(out - in) + 1.68 <= batas_maksimal`. `build-scenes.mjs` akan otomatis menyambung segmen dengan `data-media-start` dan memetakan `atWord`/`backAtWord` ke timeline baru.
     - `remove-all` (default): latar studio polos `#F5F5F2` + `person.webm`.
     - `keep-lower`: `person.webm` sudah berisi orang + sofa/kursi bagian bawah utuh dengan tembok atas transparan; tempatkan teks besar di area atas (belakang kepala).
     - `keep-original`: pertahankan latar & kursi asli dari footage (`person.mp4`/footage asli sebagai layer latar); jangan hapus ruangan/kursinya.
     - `waist-up`: crop/zoom `person.webm` ke setengah badan ke atas (pinggang/dada ke atas) agar posisi duduk tidak terlihat melayang.
   - `video/`: footage utama orang bicara.
   - `foto/`: foto pendukung / logo / B-roll (salin ke `projects/<slug>/assets/photos/` jika belum ada).
   - `musik/`: lagu latar proyek (prioritaskan ini dibanding `music/` global).
   - `referensi/`: video contoh gaya lokal `.mp4` dan/atau `links.txt` berisi link Instagram/Reels referensi (gunakan `.mp4` lokal jika link Instagram meminta login).
2. **Cek apakah prep lokal sudah dijalankan** (`work/<slug>_prep.json`, `work/<slug>_transcript.txt`, `work/<slug>_alpha.mov`, `projects/<slug>/`):
   - **Jika sudah ada:** JANGAN ulangi `transcribe.py` atau `matte.py` agar hemat waktu & kuota AI. Baca `work/<slug>_summary.txt` (ringkasan kalimat hemat token) atau `work/<slug>_transcript.txt` (jika user mengoreksi typo di sana). Jika `mediaReady: true` di `_prep.json`, `person.webm`, `voice.m4a`, `person_last.png`, `bgm.mp3`, dan foto yang sudah di-resize sudah siap di `projects/<slug>/assets/` (tidak perlu konversi ulang). Cek `work/<slug>_matte_check.jpg` untuk memverifikasi hasil hapus latar.
   - **Jika belum ada:** jalankan `powershell -ExecutionPolicy Bypass -File scripts/prep-project.ps1 bahan/<nama-project>` (Windows) atau `./scripts/prep-project.sh bahan/<nama-project>` (Mac).
3. **Buat scene cepat & hemat token:** tulis `projects/<slug>/beats.json` (daftar beat dengan `start`, `end`, `backWord`, `slam`, `line`, `photo`, `chips`, `atWord`/`at`, `burst`, `igHandle`) lalu jalankan `node scripts/build-scenes.mjs <slug>` untuk men-generate seluruh `compositions/*.html` + `index.html` dengan resolusi timestamp kata otomatis dari `work/<slug>.json`. Setelah itu jalankan `check --json --safe-zone reels`, `snapshot`, dan preview.

### Alur manual / legacy (`footage/<slug>.mp4`)

Use a slug `YYYY-MM-DD_topik` (example `2026-12-05_pmb-itpln`) or `<nama-project>` for every file.

### 1. Footage in
Footage goes in `bahan/<nama-project>/video/` (preferred) or `footage/<slug>.mp4`. Check it:
`ffprobe -v error -show_entries stream=codec_type,width,height,r_frame_rate:format=duration <footage>`
Best footage: vertical, person framed waist-up or wider, steady, even light,
plain wall behind. Clean audio matters more than resolution.

### 2. Transcribe (the voice is the clock)
```
PY scripts/transcribe.py <footage> --language id --out work/<slug>.json
```
Writes `work/<slug>.json` -> `segments[].words[] {word,start,end}`
(`--model small` is faster on a CPU, a little less accurate). Every
on-screen word must land on its spoken time. If whisper hears a misspoken word,
tell the user; the on-screen text uses the correct spelling (always respect manual edits in `work/<slug>_transcript.txt`).

### 3. Remove background
```
PY scripts/matte.py <footage> work/<slug>_alpha.mov --model resnet50 --downsample 0.25
```
(~1-2 min per 15 s on Apple Silicon or an NVIDIA GPU, several minutes on CPU. Use `--downsample 0.4` when the person is
small in frame.) Check alpha coverage correctly with ffmpeg `alphaextract`
(pyav reports full alpha by mistake).

### 4. Make the project
If `prep-project` already created `projects/<slug>/`, reuse it. Otherwise:
```
cp -R template projects/<topik>
```
(PowerShell: `Copy-Item -Recurse template projects\<topik>`.)
Set `id`/`name` in `projects/<topik>/meta.json`. Then convert media into
`projects/<topik>/assets/`:
```
ffmpeg -y -i work/<slug>_alpha.mov -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 6M -g 25 -auto-alt-ref 0 -an projects/<topik>/assets/person.webm
ffmpeg -y -i <footage> -vn -c:a aac -b:a 192k projects/<topik>/assets/voice.m4a
ffmpeg -y -sseof -0.05 -i work/<slug>_alpha.mov -frames:v 1 projects/<topik>/assets/person_last.png
```
Copy the SFX you need into `assets/sfx/` (whoosh, whoosh-short,
whoosh-cinematic, pop, typing, riser, impact-bass-1, sparkle).
Copy any supporting images/logos from `bahan/<nama-project>/foto/` into `assets/photos/`.
Copy the scene files you will reuse from `projects/pmb-itpln/compositions/`.

### 5. Write SPEC.md, then the scenes
Write `projects/<topik>/SPEC.md` first (beats with exact seconds from the
transcript, colours from `brief.md`, type sizes, placement of `foto/` assets) - use `projects/pmb-itpln/SPEC.md` as the model.
Then build `index.html` + `compositions/*.html` following
[references/style.md](references/style.md) and the HyperFrames contract.
Root length = footage length + ~1.6 s freeze on `person_last.png` so the CTA
can be read.

### 6. Music
Check `bahan/<nama-project>/musik/` (or `work/<slug>_bgm_full.*`) first, then fallback to `music/`.
If a track exists: trim the strongest 20-30 s, copy to `assets/music/bgm.mp3`, add
`<audio id="bgm" class="clip" data-start="0" data-duration="<root length>" data-track-index="6" src="assets/music/bgm.mp3" data-volume="0.14">`
and fade it in 0.3 s / out 1.2 s with ffmpeg `afade` when trimming. Voice
stays at 1.0. If no track is provided, ask the user for a track; do not spend
credits on generated music without asking.

### 7. Check, look, render
From `projects/<topik>/`:
```
node ~/.claude/skills/hyperframes/scripts/plugin-cli.mjs check --json --safe-zone reels
node ~/.claude/skills/hyperframes/scripts/plugin-cli.mjs snapshot --at 0.5,2.7,5,7.8,9.9,11.5,14
node ~/.claude/skills/hyperframes/scripts/plugin-cli.mjs preview --background
```
Fix every error, read every warning, LOOK at the snapshots (big word not
hidden by the head, nothing over the face, text inside the reels safe zone).
Give the user the preview link. When they approve:
```
node ~/.claude/skills/hyperframes/scripts/plugin-cli.mjs render --fps 30 --output ../../output/<topik>_v1.mp4
```
Target loudness -14 LUFS, true peak <= -1 dB (check with
`ffmpeg -i out.mp4 -af loudnorm=print_format=summary -f null -` or run `scripts/render.ps1`).
Stop the preview at the end: `... preview --stop`.

## Rules that bit us before

- Host element id must equal its `data-composition-id`; register
  `window.__timelines["<id>"]` after the tweens; wrap each scene script in an IIFE.
- Deterministic only: no `Math.random`, no `Date.now`. Scramble text uses a
  hash of (letter index, frame) - see `references/scenes.md`.
- Never negative `z-index` inside a scene (check flags it); use
  `isolation:isolate` on the parent for a highlight behind a word.
- SFX clip duration must not exceed the file (whoosh files are 0.57 s).
- A line just behind the middle of a word reads as a strikethrough: put
  underlines at the bottom of the word.
- Script claims: keep marketing copy safe, no overclaiming (e.g. never promise
  "pasti langsung kerja"). Ask the user when unsure.
- AI-generated faces: only with the person's consent.
