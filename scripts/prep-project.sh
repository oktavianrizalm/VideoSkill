#!/usr/bin/env bash
# prep-project.sh - Siapkan 1 folder proyek bahan/<nama-project> secara lokal (macOS Apple Silicon, 0 biaya API).
#
# Pemakaian:
#   ./scripts/prep-project.sh bahan/promo-mei
#   ./scripts/prep-project.sh bahan/promo-mei --model mobilenetv3 --language auto
#   ./scripts/prep-project.sh bahan/promo-mei --skip-matte

set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Pemakaian: ./scripts/prep-project.sh bahan/<nama-project> [--slug S] [--language id|en|auto] [--model resnet50|mobilenetv3] [--whisper turbo|small|base] [--downsample 0.25] [--skip-transcribe] [--skip-matte]"
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PROJECT_DIR="$1"
shift

SLUG=""
LANGUAGE=""
MODEL="resnet50"
WHISPER_MODEL="turbo"
BG_MODE=""
KEEP_BELOW="0"
DOWNSAMPLE="0.25"
SKIP_TRANSCRIBE=0
SKIP_MATTE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --slug) SLUG="$2"; shift 2 ;;
    --language) LANGUAGE="$2"; shift 2 ;;
    --model) MODEL="$2"; shift 2 ;;
    --whisper) WHISPER_MODEL="$2"; shift 2 ;;
    --bg-mode) BG_MODE="$2"; shift 2 ;;
    --keep-below) KEEP_BELOW="$2"; shift 2 ;;
    --downsample) DOWNSAMPLE="$2"; shift 2 ;;
    --skip-transcribe) SKIP_TRANSCRIBE=1; shift ;;
    --skip-matte) SKIP_MATTE=1; shift ;;
    *) echo "Argumen tidak dikenal: $1"; exit 1 ;;
  esac
done

if [ ! -d "$PROJECT_DIR" ] && [ -d "$ROOT/bahan/$PROJECT_DIR" ]; then
  PROJECT_DIR="$ROOT/bahan/$PROJECT_DIR"
fi
if [ ! -d "$PROJECT_DIR" ]; then
  echo "GAGAL: Folder proyek tidak ditemukan: $PROJECT_DIR" >&2
  exit 1
fi

RESOLVED_DIR="$(cd "$PROJECT_DIR" && pwd)"
FOLDER_NAME="$(basename "$RESOLVED_DIR")"

if [ -z "$SLUG" ]; then
  SLUG="$(echo "$FOLDER_NAME" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g')"
fi

PY="$ROOT/.venv/bin/python"
if [ ! -x "$PY" ]; then
  echo "GAGAL: Virtualenv Python tidak ditemukan di $PY. Jalankan ./setup.sh terlebih dahulu." >&2
  exit 1
fi

BRIEF_PATH="$RESOLVED_DIR/brief.md"
if [ -z "$LANGUAGE" ]; then
  LANGUAGE="id"
  if [ -f "$BRIEF_PATH" ]; then
    DETECTED="$(grep -E 'Bahasa Transkrip:' "$BRIEF_PATH" | head -n 1 | sed -E 's/.*Bahasa Transkrip:\*\*[[:space:]]*`?([a-zA-Z]+)`?.*/\1/' | tr '[:upper:]' '[:lower:]' || true)"
    if [[ "$DETECTED" =~ ^(id|en|auto)$ ]]; then
      LANGUAGE="$DETECTED"
    fi
  fi
fi
if [ -z "$BG_MODE" ]; then
  BG_MODE="remove-all"
  if [ -f "$BRIEF_PATH" ]; then
    DETECTED_BG="$(grep -E 'Mode Latar Belakang:' "$BRIEF_PATH" | head -n 1 | sed -E 's/.*Mode Latar Belakang:\*\*[[:space:]]*`?([a-z-]+)`?.*/\1/' | tr '[:upper:]' '[:lower:]' || true)"
    if [[ "$DETECTED_BG" =~ ^(remove-all|keep-lower|keep-original|waist-up)$ ]]; then
      BG_MODE="$DETECTED_BG"
    fi
  fi
fi
if [ "$KEEP_BELOW" = "0" ]; then
  KEEP_BELOW="0.62"
  if [ -f "$BRIEF_PATH" ]; then
    DETECTED_KB="$(grep -E 'Batas Pertahankan Bawah' "$BRIEF_PATH" | head -n 1 | sed -E 's/.*:\*\*[[:space:]]*`?([0-9.]+)`?.*/\1/' || true)"
    if [[ "$DETECTED_KB" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
      KEEP_BELOW="$("$PY" -c "v=float('$DETECTED_KB'); v=v/100.0 if v>1 else v; print(v if 0.05<v<0.98 else 0.62)")"
    fi
  fi
else
  KEEP_BELOW="$("$PY" -c "v=float('$KEEP_BELOW'); v=v/100.0 if v>1 else v; print(v if 0.05<v<0.98 else 0.62)")"
fi

VIDEO_DIR="$RESOLVED_DIR/video"
if [ ! -d "$VIDEO_DIR" ]; then
  echo "GAGAL: Subfolder video/ tidak ditemukan di $RESOLVED_DIR" >&2
  exit 1
fi

FOOTAGE="$(find "$VIDEO_DIR" -maxdepth 1 -type f \( -iname '*.mp4' -o -iname '*.mov' -o -iname '*.mkv' -o -iname '*.webm' -o -iname '*.m4v' \) | sort | head -n 1)"
if [ -z "$FOOTAGE" ]; then
  echo "GAGAL: Tidak ada file video (.mp4/.mov/.mkv/.webm) di $VIDEO_DIR" >&2
  exit 1
fi

WORK="$ROOT/work"
PROJ="$ROOT/projects/$SLUG"
mkdir -p "$WORK"

echo ""
echo "== Info proyek & footage"
echo "  Folder  : $RESOLVED_DIR"
echo "  Slug    : $SLUG"
echo "  Footage : $(basename "$FOOTAGE")"
echo "  Bahasa  : $LANGUAGE"
ffprobe -v error -show_entries stream=codec_type,width,height,r_frame_rate:format=duration -of compact "$FOOTAGE"

DUR="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$FOOTAGE" | tr -d '[:space:]')"
WH="$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x "$FOOTAGE" | tr -d '[:space:]')"

if [ "$SKIP_TRANSCRIBE" -eq 0 ]; then
  echo ""
  echo "== 1/4 Transkrip (whisper $WHISPER_MODEL, bahasa: $LANGUAGE)"
  "$PY" scripts/transcribe.py "$FOOTAGE" --language "$LANGUAGE" --model "$WHISPER_MODEL" --out "$WORK/$SLUG.json"
  "$PY" scripts/transcript_txt.py "$WORK/$SLUG.json"
else
  echo ""
  echo "== 1/4 Transkrip dilewati (--skip-transcribe)"
fi

if [ "$SKIP_MATTE" -eq 0 ]; then
  if [ "$BG_MODE" = "keep-original" ]; then
    echo ""
    echo "== 2/4 Mode latar 'keep-original' - melewati hapus latar (ruangan & kursi asli dipertahankan)"
    T1="$("$PY" -c "d=float('$DUR'); print(round(min(5.0, max(0.2, d*0.25)), 2))")"
    MID="$("$PY" -c "d=float('$DUR'); print(round(max(0.5, d/2.0), 2))")"
    ffmpeg -v error -y -ss "$T1" -i "$FOOTAGE" -vf "scale=540:-2" -frames:v 1 "$WORK/${SLUG}_check_a.png"
    ffmpeg -v error -y -ss "$MID" -i "$FOOTAGE" -vf "scale=540:-2" -frames:v 1 "$WORK/${SLUG}_check_b.png"
    if [ -f "$WORK/${SLUG}_check_a.png" ] && [ -f "$WORK/${SLUG}_check_b.png" ]; then
      ffmpeg -v error -y -i "$WORK/${SLUG}_check_a.png" -i "$WORK/${SLUG}_check_b.png" -filter_complex "hstack" "$WORK/${SLUG}_matte_check.jpg"
    fi
    rm -f "$WORK/${SLUG}_check_a.png" "$WORK/${SLUG}_check_b.png"
  else
    echo ""
    if [ "$BG_MODE" = "keep-lower" ]; then
      echo "== 2/4 Hapus tembok atas saja (RVM $MODEL, keep-below $KEEP_BELOW)"
      "$PY" scripts/matte.py "$FOOTAGE" "$WORK/${SLUG}_alpha.mov" --model "$MODEL" --downsample "$DOWNSAMPLE" --keep-below "$KEEP_BELOW"
    else
      echo "== 2/4 Hapus latar (RVM $MODEL, downsample $DOWNSAMPLE)"
      "$PY" scripts/matte.py "$FOOTAGE" "$WORK/${SLUG}_alpha.mov" --model "$MODEL" --downsample "$DOWNSAMPLE"
    fi

    echo ""
    echo "== 3/4 Gambar cek hapus latar"
    T1="$("$PY" -c "d=float('$DUR'); print(round(min(5.0, max(0.2, d*0.25)), 2))")"
    MID="$("$PY" -c "d=float('$DUR'); print(round(max(0.5, d/2.0), 2))")"
    FC="color=c=0xF5F5F2:s=${WH}:r=24[bg];[bg][0:v]overlay=shortest=1:format=auto,scale=540:-2[o]"
    ffmpeg -v error -y -ss "$T1" -i "$WORK/${SLUG}_alpha.mov" -filter_complex "$FC" -map "[o]" -frames:v 1 "$WORK/${SLUG}_check_a.png"
    ffmpeg -v error -y -ss "$MID" -i "$WORK/${SLUG}_alpha.mov" -filter_complex "$FC" -map "[o]" -frames:v 1 "$WORK/${SLUG}_check_b.png"
    if [ -f "$WORK/${SLUG}_check_a.png" ] && [ -f "$WORK/${SLUG}_check_b.png" ]; then
      ffmpeg -v error -y -i "$WORK/${SLUG}_check_a.png" -i "$WORK/${SLUG}_check_b.png" -filter_complex "hstack" "$WORK/${SLUG}_matte_check.jpg"
    fi
    rm -f "$WORK/${SLUG}_check_a.png" "$WORK/${SLUG}_check_b.png"
  fi
else
  echo ""
  echo "== 2/4 & 3/4 Hapus latar dilewati (--skip-matte)"
fi

echo ""
echo "== 4/4 Siapkan folder proyek HyperFrames & salin aset"
if [ ! -d "$PROJ" ]; then
  cp -R "$ROOT/template" "$PROJ"
  "$PY" -c "import json,sys; p=sys.argv[1]; s=sys.argv[2]; d=json.load(open(p)); d['id']=s; d['name']=s; json.dump(d,open(p,'w'),indent=2)" "$PROJ/meta.json" "$SLUG"
fi
mkdir -p "$PROJ/assets/sfx" "$PROJ/assets/music" "$PROJ/assets/photos" "$PROJ/compositions"

SFX_SRC=""
for cand in "$ROOT/projects/pmb-itpln/assets/sfx" "$HOME/.claude/skills/media-use/audio/assets/sfx" "$HOME/.gemini/config/skills/media-use/audio/assets/sfx"; do
  if [ -d "$cand" ]; then SFX_SRC="$cand"; break; fi
done
if [ -n "$SFX_SRC" ]; then
  for s in whoosh whoosh-short whoosh-cinematic pop typing riser impact-bass-1 sparkle; do
    [ -f "$SFX_SRC/$s.mp3" ] && cp "$SFX_SRC/$s.mp3" "$PROJ/assets/sfx/"
  done
fi

if [ -d "$RESOLVED_DIR/foto" ]; then
  find "$RESOLVED_DIR/foto" -maxdepth 1 -type f \( -iname '*.png' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.webp' -o -iname '*.svg' -o -iname '*.gif' \) -exec cp {} "$PROJ/assets/photos/" \;
fi

if [ -d "$RESOLVED_DIR/musik" ]; then
  MUSIC_FILE="$(find "$RESOLVED_DIR/musik" -maxdepth 1 -type f \( -iname '*.mp3' -o -iname '*.wav' -o -iname '*.m4a' -o -iname '*.aac' -o -iname '*.ogg' \) | sort | head -n 1)"
  if [ -n "${MUSIC_FILE:-}" ]; then
    EXT="${MUSIC_FILE##*.}"
    cp "$MUSIC_FILE" "$WORK/${SLUG}_bgm_full.${EXT}"
  fi
elif [ -f "$ROOT/music/bgm.mp3" ]; then
  cp "$ROOT/music/bgm.mp3" "$WORK/${SLUG}_bgm_full.mp3"
fi

echo ""
echo "SELESAI! Semua bahan lokal siap."
echo "  Transkrip : work/${SLUG}_transcript.txt   (silakan koreksi typo jika ada)"
echo "  Cek latar : work/${SLUG}_matte_check.jpg"
echo "  Proyek    : projects/$SLUG"
echo ""
echo "Langkah selanjutnya, ketik di Antigravity / Claude Code:"
echo "  Buatkan video dari bahan/$FOLDER_NAME pakai /studio-reel"
