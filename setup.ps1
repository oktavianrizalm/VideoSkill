# Pasang semua alat studio-editor di Windows (aman dijalankan ulang).
# Pakai (PowerShell, di folder repo):
#   powershell -ExecutionPolicy Bypass -File setup.ps1          # pasang semua
#   powershell -ExecutionPolicy Bypass -File setup.ps1 -Check   # hanya cek
param([switch]$Check)
# "Continue": di Windows PowerShell 5.1, output stderr dari git/pip dianggap error
# kalau "Stop". Kegagalan dicek lewat $LASTEXITCODE.
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"   # unduhan model jauh lebih cepat
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root
$RvmCommit = "53d74c6826735f01f4406b5ca9075eee27bec094"
$Rel = "https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0"
$Py = Join-Path $Root ".venv\Scripts\python.exe"

function Ok($m)   { Write-Host "  [ok] $m" -ForegroundColor Green }
function Todo($m) { Write-Host "  [..] $m" -ForegroundColor Yellow }
function Has($c)  { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function RefreshPath {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
              [Environment]::GetEnvironmentVariable("Path", "User")
}

Write-Host "studio-editor: $Root"

# 1. Alat sistem lewat winget
Write-Host "1) Alat sistem (winget: ffmpeg, node, python 3.12, git)"
$tools = [ordered]@{ "ffmpeg" = "Gyan.FFmpeg"; "node" = "OpenJS.NodeJS.LTS"; "python 3.12" = "Python.Python.3.12"; "git" = "Git.Git" }
# Python: harus 3.12 persis (torch/faster-whisper belum tentu ada untuk 3.13+),
# jadi "py" saja tidak cukup: tanya py launcher apakah 3.12 terdaftar.
function HasPy312 {
  if (-not (Has "py")) { return $false }
  & py -3.12 -c "pass" 2>$null
  return ($LASTEXITCODE -eq 0)
}
foreach ($t in $tools.Keys) {
  $found = if ($t -eq "python 3.12") { HasPy312 } else { Has $t }
  if ($found) { Ok $t } else {
    Todo "$t belum ada"
    if (-not $Check) {
      if (-not (Has "winget")) { throw "winget tidak ada. Pasang 'App Installer' dari Microsoft Store dulu." }
      winget install --id $tools[$t] -e --accept-source-agreements --accept-package-agreements
      RefreshPath
    }
  }
}

# 2. Python venv + library
Write-Host "2) Python venv + library"
$venvOk = $false
if (Test-Path $Py) {
  & $Py -c "import torch, faster_whisper, cv2, av" 2>$null
  $venvOk = ($LASTEXITCODE -eq 0)
}
if ($venvOk) { Ok ".venv lengkap" } else {
  Todo ".venv belum lengkap"
  if (-not $Check) {
    if (-not (Test-Path $Py)) { py -3.12 -m venv .venv }
    if (-not (Test-Path $Py)) { throw "Gagal membuat .venv (Python 3.12 belum terpasang? Tutup lalu buka lagi PowerShell)" }
    & $Py -m pip install --upgrade pip
    # torch: versi CUDA kalau ada GPU NVIDIA, kalau tidak versi CPU
    $torchOk = $false
    if (Has "nvidia-smi") {
      foreach ($cu in @("cu130", "cu128", "cu126")) {
        & $Py -m pip install torch torchvision --index-url "https://download.pytorch.org/whl/$cu"
        if ($LASTEXITCODE -eq 0) { $torchOk = $true; Ok "torch CUDA ($cu)"; break }
      }
    }
    if (-not $torchOk) {
      & $Py -m pip install torch torchvision --index-url "https://download.pytorch.org/whl/cpu"
      Ok "torch CPU (tanpa GPU NVIDIA: hapus latar lebih lambat)"
    }
    & $Py -m pip install -r requirements-win.txt
    if ($LASTEXITCODE -ne 0) { throw "pip install gagal" }
  }
}

# 3. Model penghapus latar
Write-Host "3) Model RobustVideoMatting"
if (Test-Path "models\RobustVideoMatting\inference.py") { Ok "kode RVM" } else {
  Todo "kode RVM belum ada"
  if (-not $Check) {
    New-Item -ItemType Directory -Force models | Out-Null
    git clone https://github.com/PeterL1n/RobustVideoMatting.git models\RobustVideoMatting
    git -C models\RobustVideoMatting checkout -q $RvmCommit
  }
}
foreach ($w in @("rvm_resnet50.pth", "rvm_mobilenetv3.pth")) {
  $f = "models\$w"
  if ((Test-Path $f) -and ((Get-Item $f).Length -gt 0)) { Ok $w } else {
    Todo "$w belum ada"
    if (-not $Check) {
      Invoke-WebRequest -Uri "$Rel/$w" -OutFile $f -UseBasicParsing
      if (-not (Test-Path $f)) { throw "Gagal mengunduh $w" }
    }
  }
}

# 4. Folder kerja (tidak ikut git)
foreach ($d in @("footage", "music", "output", "work", "ref")) { New-Item -ItemType Directory -Force $d | Out-Null }

# 5. Skill untuk Claude Code dan Antigravity (junction, tanpa hak admin)
Write-Host "4) Skill studio-reel"
$Sk = Join-Path $Root ".agents\skills\studio-reel"
function LinkSkill($dir) {
  $dst = Join-Path $dir "studio-reel"
  $item = Get-Item $dst -ErrorAction SilentlyContinue
  if ($item -and $item.LinkType -and ("$($item.Target)" -eq $Sk)) { Ok $dst }
  elseif ($item) { Todo "$dst sudah ada tapi bukan tautan ke repo ini (dibiarkan)" }
  else {
    Todo "$dst belum ditautkan"
    if (-not $Check) {
      New-Item -ItemType Directory -Force $dir | Out-Null
      New-Item -ItemType Junction -Path $dst -Value $Sk | Out-Null
      Ok "ditautkan"
    }
  }
}
LinkSkill (Join-Path $HOME ".claude\skills")
if (Test-Path (Join-Path $HOME ".gemini")) {
  LinkSkill (Join-Path $HOME ".gemini\config\skills")
  LinkSkill (Join-Path $HOME ".gemini\antigravity\skills")
}
if (-not $Check) { [IO.File]::WriteAllText((Join-Path $HOME ".studio-editor-path"), $Root) }  # UTF-8 tanpa BOM

# 6. Skill HyperFrames (otomatis dipasang jika belum ada)
Write-Host "5) Skill HyperFrames"
$hfCli = Join-Path $HOME ".claude\skills\hyperframes\scripts\plugin-cli.mjs"
if (Test-Path $hfCli) { Ok "hyperframes" } else {
  Todo "hyperframes belum ada"
  if (-not $Check) {
    RefreshPath
    if (Has "npx") {
      & npx -y hyperframes skills update
      if (Test-Path $hfCli) { Ok "hyperframes terpasang" }
      else { Todo "Belum terdeteksi. Jalankan manual:  npx -y hyperframes skills update" }
    } else {
      Todo "npx belum terbaca di sesi ini. Tutup lalu buka PowerShell lagi, lalu jalankan:  npx -y hyperframes skills update"
    }
  }
}

Write-Host ""
if ($Check) { Write-Host "Selesai cek (tidak ada yang dipasang)." }
else { Write-Host "Selesai! Jalankan 'node scripts/dashboard.mjs' atau ketik /studio-reel di Antigravity / Claude Code." }
