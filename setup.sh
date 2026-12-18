#!/usr/bin/env bash
# Pasang semua alat studio-editor di Mac ini (aman dijalankan ulang).
# Pakai:  ./setup.sh            (pasang semua)
#         ./setup.sh --check    (hanya cek, tidak memasang apa pun)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
CHECK=0; if [[ "${1:-}" == "--check" ]]; then CHECK=1; fi
RVM_COMMIT=53d74c6826735f01f4406b5ca9075eee27bec094
REL=https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0

ok()   { printf "  \033[32m✓\033[0m %s\n" "$1"; }
todo() { printf "  \033[33m•\033[0m %s\n" "$1"; }
need() { command -v "$1" >/dev/null 2>&1; }

echo "studio-editor: $ROOT"
[[ "$(uname -s)" == "Darwin" && "$(uname -m)" == "arm64" ]] \
  || { echo "  ! setup.sh untuk Mac Apple Silicon. Di Windows pakai setup.ps1."; exit 1; }

# 1. Alat sistem
echo "1) Alat sistem (Homebrew: ffmpeg, node, python 3.14)"
for t in ffmpeg node python3.14 git; do
  if need "$t"; then ok "$t"; else
    todo "$t belum ada"
    if [[ $CHECK == 0 ]]; then
      need brew || { echo "  Pasang Homebrew dulu: https://brew.sh"; exit 1; }
      case $t in python3.14) brew install python@3.14 ;; *) brew install "$t" ;; esac
    fi
  fi
done

# 2. Python + library
echo "2) Python venv + library"
if [[ -x .venv/bin/python ]] && .venv/bin/python -c "import torch, mlx_whisper, cv2, av" 2>/dev/null; then
  ok ".venv lengkap"
else
  todo ".venv belum lengkap"
  if [[ $CHECK == 0 ]]; then
    [[ -x .venv/bin/python ]] || python3.14 -m venv .venv
    .venv/bin/pip install --upgrade pip
    .venv/bin/pip install -r requirements-mac.txt
  fi
fi

# 3. Model penghapus latar
echo "3) Model RobustVideoMatting"
if [[ -f models/RobustVideoMatting/inference.py ]]; then ok "kode RVM"; else
  todo "kode RVM belum ada"
  if [[ $CHECK == 0 ]]; then
    mkdir -p models
    git clone https://github.com/PeterL1n/RobustVideoMatting.git models/RobustVideoMatting
    git -C models/RobustVideoMatting checkout -q "$RVM_COMMIT"
  fi
fi
for w in rvm_resnet50.pth rvm_mobilenetv3.pth; do
  if [[ -s models/$w ]]; then ok "$w"; else
    todo "$w belum ada"
    if [[ $CHECK == 0 ]]; then curl -fL --retry 3 -o "models/$w" "$REL/$w"; fi
  fi
done

# 4. Folder kerja (tidak ikut git)
for d in footage music output work ref; do mkdir -p "$d"; done

# 5. Skill untuk Claude Code dan Antigravity
echo "4) Skill studio-reel"
SK="$ROOT/.agents/skills/studio-reel"
link() { # $1 = folder skills tujuan
  if [[ -L "$1/studio-reel" && "$(realpath "$1/studio-reel")" == "$(realpath "$SK")" ]]; then ok "$1/studio-reel"
  elif [[ -e "$1/studio-reel" ]]; then todo "$1/studio-reel sudah ada tapi bukan tautan ke repo ini (dibiarkan)"
  else
    todo "$1/studio-reel belum ditautkan"
    if [[ $CHECK == 0 ]]; then mkdir -p "$1" && ln -s "$SK" "$1/studio-reel" && ok "ditautkan"; fi
  fi
}
link "$HOME/.claude/skills"
if [[ $CHECK == 0 ]]; then printf '%s\n' "$ROOT" > "$HOME/.studio-editor-path"; fi
if [[ -d "$HOME/.gemini" ]]; then link "$HOME/.gemini/config/skills"; link "$HOME/.gemini/antigravity/skills"; fi

# 6. Skill HyperFrames (otomatis dipasang jika belum ada)
echo "5) Skill HyperFrames"
HF_CLI="$HOME/.claude/skills/hyperframes/scripts/plugin-cli.mjs"
if [[ -f "$HF_CLI" ]]; then ok "hyperframes"; else
  todo "hyperframes belum ada"
  if [[ $CHECK == 0 ]]; then
    if need npx; then
      npx -y hyperframes skills update
      if [[ -f "$HF_CLI" ]]; then ok "hyperframes terpasang"; else todo "Belum terdeteksi. Jalankan manual:  npx -y hyperframes skills update"; fi
    else
      todo "npx belum terbaca di sesi ini. Buka terminal baru lalu jalankan:  npx -y hyperframes skills update"
    fi
  fi
fi

echo
if [[ $CHECK == 1 ]]; then echo "Selesai cek (tidak ada yang dipasang)."; else echo "Selesai! Jalankan 'node scripts/dashboard.mjs' atau ketik /studio-reel di Antigravity / Claude Code."; fi
