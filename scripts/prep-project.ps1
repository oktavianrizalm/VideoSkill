# prep-project.ps1 - Siapkan 1 folder proyek bahan/<nama-project> secara lokal (0 biaya API).
#
# Pemakaian:
#   .\scripts\prep-project.ps1 bahan\promo-mei
#   .\scripts\prep-project.ps1 bahan\promo-mei -Model mobilenetv3 -Language auto
#   .\scripts\prep-project.ps1 bahan\promo-mei -SkipMatte
#
# Hasil:
#   work\<slug>.json + work\<slug>_transcript.txt   transkrip per kata (bisa dikoreksi typo)
#   work\<slug>_alpha.mov                           orang tanpa latar (RVM)
#   work\<slug>_matte_check.jpg                     gambar cek hasil hapus latar
#   work\<slug>_prep.json                           ringkasan metadata & aset proyek
#   projects\<slug>\                                folder proyek HyperFrames (template + SFX + foto)
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$ProjectDir,
  [string]$Slug = "",
  [string]$Language = "",
  [ValidateSet("resnet50", "mobilenetv3")][string]$Model = "resnet50",
  [ValidateSet("turbo", "small", "base")][string]$WhisperModel = "turbo",
  [ValidateSet("", "remove-all", "keep-lower", "keep-original", "waist-up")][string]$BgMode = "",
  [double]$KeepBelow = 0,
  [double]$Downsample = 0.25,
  [switch]$SkipTranscribe,
  [switch]$SkipMatte
)

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Py = Join-Path $Root ".venv\Scripts\python.exe"
$Work = Join-Path $Root "work"

function Step($m) { Write-Host ""; Write-Host "== $m" -ForegroundColor Cyan }
function Warn($m) { Write-Host "PERINGATAN: $m" -ForegroundColor Yellow }
function Fail($m) { Write-Host "GAGAL: $m" -ForegroundColor Red; exit 1 }

# Resolve ProjectDir (bisa "bahan\promo-mei" atau cukup "promo-mei")
$ResolvedDir = $ProjectDir
if (-not (Test-Path $ResolvedDir)) {
  $Alt = Join-Path $Root (Join-Path "bahan" $ProjectDir)
  if (Test-Path $Alt) { $ResolvedDir = $Alt }
}
if (-not (Test-Path $ResolvedDir)) {
  Fail "Folder proyek tidak ditemukan: $ProjectDir"
}
$ResolvedDir = (Resolve-Path $ResolvedDir).Path
$FolderName = Split-Path -Leaf $ResolvedDir

if ([string]::IsNullOrWhiteSpace($Slug)) {
  $Slug = ($FolderName.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')
}
if ($Slug -notmatch '^[a-z0-9-]+$') {
  Fail "Slug tidak valid ('$Slug'). Gunakan huruf kecil, angka, dan tanda minus."
}

if (-not (Test-Path $Py)) {
  Fail "Virtualenv Python tidak ditemukan di $Py. Jalankan setup.ps1 terlebih dahulu."
}

# Baca bahasa & preferensi latar dari brief.md jika tidak diberikan lewat parameter
$BriefPath = Join-Path $ResolvedDir "brief.md"
$briefRaw = if (Test-Path $BriefPath) { Get-Content $BriefPath -Raw -Encoding UTF8 } else { "" }
if ([string]::IsNullOrWhiteSpace($Language)) {
  $Language = "id"
  if ($briefRaw) {
    $mLang = [regex]::Match($briefRaw, 'Bahasa Transkrip:\*\*\s*`?([a-zA-Z]+)`?')
    if ($mLang.Success) { $Language = $mLang.Groups[1].Value.ToLower() }
  }
}
if ([string]::IsNullOrWhiteSpace($BgMode)) {
  $BgMode = "remove-all"
  if ($briefRaw) {
    $mBg = [regex]::Match($briefRaw, 'Mode Latar Belakang:\*\*\s*`?([a-z-]+)`?')
    if ($mBg.Success -and @("remove-all", "keep-lower", "keep-original", "waist-up") -contains $mBg.Groups[1].Value.ToLower()) {
      $BgMode = $mBg.Groups[1].Value.ToLower()
    }
  }
}
if ($KeepBelow -le 0) {
  $KeepBelow = 0.62
  if ($briefRaw) {
    $mKb = [regex]::Match($briefRaw, 'Batas Pertahankan Bawah \(%\):\*\*\s*`?([0-9.]+)`?')
    if ($mKb.Success) {
      $val = [double]$mKb.Groups[1].Value
      if ($val -gt 1) { $val = $val / 100.0 }
      if ($val -gt 0.05 -and $val -lt 0.98) { $KeepBelow = $val }
    }
  }
} elseif ($KeepBelow -gt 1) {
  $KeepBelow = $KeepBelow / 100.0
}

# Cari footage utama di video/
$VideoDir = Join-Path $ResolvedDir "video"
if (-not (Test-Path $VideoDir)) { Fail "Subfolder video\ tidak ditemukan di $ResolvedDir" }
$VideoExts = @(".mp4", ".mov", ".mkv", ".webm", ".m4v")
$FootageFile = Get-ChildItem -Path $VideoDir -File |
  Where-Object { $VideoExts -contains $_.Extension.ToLower() } |
  Sort-Object Name |
  Select-Object -First 1

if (-not $FootageFile) {
  Fail "Tidak ada file video (.mp4/.mov/.mkv/.webm) di $VideoDir"
}
$Footage = $FootageFile.FullName
$Proj = Join-Path $Root "projects\$Slug"
New-Item -ItemType Directory -Force $Work | Out-Null

Step "Info proyek & footage"
Write-Host "  Folder   : $ResolvedDir"
Write-Host "  Slug     : $Slug"
Write-Host "  Footage  : $($FootageFile.Name)"
Write-Host "  Bahasa   : $Language"
Write-Host "  Latar    : $BgMode$(if ($BgMode -eq 'keep-lower') { " (pertahankan bawah mulai $([math]::Round($KeepBelow*100))%)" })"
& ffprobe -v error -show_entries stream=codec_type,width,height,r_frame_rate:format=duration -of compact $Footage
$durStr = (& ffprobe -v error -show_entries format=duration -of csv=p=0 $Footage).Trim()
$dur = [double]$durStr
$wh = (& ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x $Footage).Trim()
$whParts = $wh -split 'x'
$width = if ($whParts.Count -ge 1) { [int]$whParts[0] } else { 0 }
$height = if ($whParts.Count -ge 2) { [int]$whParts[1] } else { 0 }

if (-not $SkipTranscribe) {
  Step "1/4 Transkrip (whisper $WhisperModel, bahasa: $Language)"
  & $Py scripts\transcribe.py $Footage --language $Language --model $WhisperModel --out "$Work\$Slug.json"
  if ($LASTEXITCODE -ne 0) { Fail "Transkrip gagal. Periksa pesan error di atas." }
  & $Py scripts\transcript_txt.py "$Work\$Slug.json"
  if ($LASTEXITCODE -ne 0) { Fail "Gagal merangkum transkrip teks." }
} else {
  Step "1/4 Transkrip dilewati (-SkipTranscribe)"
}

if (-not $SkipMatte) {
  if ($BgMode -eq "keep-original") {
    Step "2/4 Mode latar 'keep-original' - melewati hapus latar (ruangan & kursi asli dipertahankan)"
    Step "3/4 Gambar cek latar (video asli)"
    $t1 = [math]::Min(5.0, [math]::Max(0.2, [math]::Round($dur * 0.25, 2)))
    $mid = [math]::Max(0.5, [math]::Round($dur / 2.0, 2))
    & ffmpeg -v error -y -ss $t1 -i $Footage -vf "scale=540:-2" -frames:v 1 "$Work\$($Slug)_check_a.png"
    & ffmpeg -v error -y -ss $mid -i $Footage -vf "scale=540:-2" -frames:v 1 "$Work\$($Slug)_check_b.png"
    if ((Test-Path "$Work\$($Slug)_check_a.png") -and (Test-Path "$Work\$($Slug)_check_b.png")) {
      & ffmpeg -v error -y -i "$Work\$($Slug)_check_a.png" -i "$Work\$($Slug)_check_b.png" -filter_complex "hstack" "$Work\$($Slug)_matte_check.jpg"
    }
    Remove-Item "$Work\$($Slug)_check_a.png", "$Work\$($Slug)_check_b.png" -ErrorAction SilentlyContinue
  } else {
    $matteArgs = @("scripts\matte.py", $Footage, "$Work\$($Slug)_alpha.mov", "--model", $Model, "--downsample", "$Downsample")
    if ($BgMode -eq "keep-lower") {
      $matteArgs += @("--keep-below", ([string]$KeepBelow).Replace(",", "."))
      Step "2/4 Hapus tembok atas saja (RVM $Model, pertahankan bawah mulai $([math]::Round($KeepBelow*100))%)"
    } else {
      Step "2/4 Hapus latar (RVM $Model, downsample $Downsample) - biarkan jendela terbuka"
    }
    & $Py @matteArgs
    if ($LASTEXITCODE -ne 0) { Fail "Hapus latar gagal. Periksa pesan error di atas." }

    Step "3/4 Gambar cek hapus latar"
    $t1 = [math]::Min(5.0, [math]::Max(0.2, [math]::Round($dur * 0.25, 2)))
    $mid = [math]::Max(0.5, [math]::Round($dur / 2.0, 2))
    $fc = "color=c=0xF5F5F2:s=$($wh):r=24[bg];[bg][0:v]overlay=shortest=1:format=auto,scale=540:-2[o]"
    & ffmpeg -v error -y -ss $t1 -i "$Work\$($Slug)_alpha.mov" -filter_complex $fc -map "[o]" -frames:v 1 "$Work\$($Slug)_check_a.png"
    & ffmpeg -v error -y -ss $mid -i "$Work\$($Slug)_alpha.mov" -filter_complex $fc -map "[o]" -frames:v 1 "$Work\$($Slug)_check_b.png"
    if ((Test-Path "$Work\$($Slug)_check_a.png") -and (Test-Path "$Work\$($Slug)_check_b.png")) {
      & ffmpeg -v error -y -i "$Work\$($Slug)_check_a.png" -i "$Work\$($Slug)_check_b.png" -filter_complex "hstack" "$Work\$($Slug)_matte_check.jpg"
    }
    Remove-Item "$Work\$($Slug)_check_a.png", "$Work\$($Slug)_check_b.png" -ErrorAction SilentlyContinue
  }
} else {
  Step "2/4 & 3/4 Hapus latar dilewati (-SkipMatte)"
}

Step "4/4 Siapkan folder proyek HyperFrames & salin aset"
if (-not (Test-Path $Proj)) {
  Copy-Item -Recurse (Join-Path $Root "template") $Proj
  $meta = Get-Content "$Proj\meta.json" -Raw | ConvertFrom-Json
  $meta.id = $Slug
  $meta.name = $Slug
  $meta | ConvertTo-Json | Set-Content "$Proj\meta.json" -Encoding ascii
}
New-Item -ItemType Directory -Force "$Proj\assets\sfx", "$Proj\assets\music", "$Proj\assets\photos", "$Proj\compositions" | Out-Null

# Salin SFX (fallback: pmb-itpln -> ~/.claude -> ~/.gemini)
$sfxCandidates = @(
  (Join-Path $Root "projects\pmb-itpln\assets\sfx"),
  (Join-Path $HOME ".claude\skills\media-use\audio\assets\sfx"),
  (Join-Path $HOME ".gemini\config\skills\media-use\audio\assets\sfx")
)
$sfxSrc = $sfxCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($sfxSrc) {
  foreach ($s in "whoosh", "whoosh-short", "whoosh-cinematic", "pop", "typing", "riser", "impact-bass-1", "sparkle") {
    if (Test-Path "$sfxSrc\$s.mp3") { Copy-Item "$sfxSrc\$s.mp3" "$Proj\assets\sfx\" -Force }
  }
} else {
  Warn "Folder SFX tidak ditemukan; pastikan sudah menjalankan 'npx hyperframes skills update'."
}

# Salin foto pendukung / logo dari bahan/<project>/foto/
$PhotoDir = Join-Path $ResolvedDir "foto"
$CopiedPhotos = @()
if (Test-Path $PhotoDir) {
  $PhotoExts = @(".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif")
  $photos = Get-ChildItem -Path $PhotoDir -File | Where-Object { $PhotoExts -contains $_.Extension.ToLower() }
  foreach ($p in $photos) {
    Copy-Item $p.FullName "$Proj\assets\photos\" -Force
    $CopiedPhotos += $p.Name
  }
}

# Salin musik dari bahan/<project>/musik/ (fallback ke music/bgm.mp3)
$MusicDir = Join-Path $ResolvedDir "musik"
$MusicFile = $null
if (Test-Path $MusicDir) {
  $MusicExts = @(".mp3", ".wav", ".m4a", ".aac", ".ogg")
  $MusicFile = Get-ChildItem -Path $MusicDir -File |
    Where-Object { $MusicExts -contains $_.Extension.ToLower() } |
    Sort-Object Name |
    Select-Object -First 1
}
$MusicUsed = ""
if ($MusicFile) {
  $ext = $MusicFile.Extension.ToLower()
  Copy-Item $MusicFile.FullName "$Work\$($Slug)_bgm_full$ext" -Force
  $MusicUsed = $MusicFile.Name
  $BgmFullPath = "$Work\$($Slug)_bgm_full$ext"
} elseif (Test-Path "$Root\music\bgm.mp3") {
  Copy-Item "$Root\music\bgm.mp3" "$Work\$($Slug)_bgm_full.mp3" -Force
  $MusicUsed = "music/bgm.mp3 (default)"
  $BgmFullPath = "$Work\$($Slug)_bgm_full.mp3"
} else {
  $BgmFullPath = ""
}

# Konversi media siap-pakai (person.webm, voice.m4a, person_last.png, bgm.mp3, optimize photos)
$mediaArgs = @("scripts\prep_media.py", "--footage", $Footage, "--project-dir", $Proj)
if ($BgMode -eq "keep-original") {
  $mediaArgs += "--keep-original"
} elseif (Test-Path "$Work\$($Slug)_alpha.mov") {
  $mediaArgs += @("--alpha", "$Work\$($Slug)_alpha.mov")
}
if ($BgmFullPath) {
  $mediaArgs += @("--bgm", $BgmFullPath)
}
& $Py @mediaArgs
if ($LASTEXITCODE -ne 0) { Warn "Sebagian konversi media gagal; AI tetap bisa melanjutkan." }
$MediaReady = (Test-Path "$Proj\assets\voice.m4a") -and (($BgMode -eq "keep-original") -or (Test-Path "$Proj\assets\person.webm"))

# Daftar video referensi lokal di bahan/<project>/referensi/
$RefDir = Join-Path $ResolvedDir "referensi"
$RefFiles = @()
if (Test-Path $RefDir) {
  $RefFiles = @(Get-ChildItem -Path $RefDir -File | Where-Object { $_.Name -ne ".gitkeep" } | ForEach-Object { $_.Name })
}

# Simpan ringkasan metadata untuk AI & Dashboard
$RelDir = "bahan/$FolderName"
$PrepInfo = [ordered]@{
  slug          = $Slug
  folderName    = $FolderName
  projectDir    = $RelDir
  footage       = "$RelDir/video/$($FootageFile.Name)"
  width         = $width
  height        = $height
  duration      = [math]::Round($dur, 3)
  language      = $Language
  bgMode        = $BgMode
  keepBelow     = $KeepBelow
  briefExists   = (Test-Path $BriefPath)
  photos        = $CopiedPhotos
  music         = $MusicUsed
  references    = $RefFiles
  transcriptTxt = "work/$($Slug)_transcript.txt"
  transcriptSummary = "work/$($Slug)_summary.txt"
  transcriptJson= "work/$($Slug).json"
  alphaMov      = "work/$($Slug)_alpha.mov"
  matteCheck    = "work/$($Slug)_matte_check.jpg"
  hyperframesDir= "projects/$Slug"
  mediaReady    = $MediaReady
  preparedAt    = (Get-Date).ToString("o")
}
$PrepInfo | ConvertTo-Json -Depth 4 | Set-Content "$Work\$($Slug)_prep.json" -Encoding UTF8

Write-Host ""
Write-Host "SELESAI! Semua bahan lokal siap." -ForegroundColor Green
Write-Host "  Transkrip : work\$($Slug)_transcript.txt   (silakan koreksi typo jika ada)"
Write-Host "  Cek latar : work\$($Slug)_matte_check.jpg"
Write-Host "  Foto      : $($CopiedPhotos.Count) file disalin ke projects\$Slug\assets\photos\"
Write-Host "  Proyek    : projects\$Slug"
Write-Host ""
Write-Host "Langkah selanjutnya, ketik di Antigravity / Claude Code:" -ForegroundColor Yellow
Write-Host "  Buatkan video dari $RelDir pakai /studio-reel" -ForegroundColor White
