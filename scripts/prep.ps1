# prep.ps1 - siapkan footage baru: transkrip, hapus latar, dan folder proyek.
#
#   .\scripts\prep.ps1 -Footage "footage\Part 2\part2.mp4" -Slug part2-razib -Language auto
#
# Hasil:
#   work\<Slug>.json + work\<Slug>_transcript.txt   transkrip per kata
#   work\<Slug>_alpha.mov                           orang tanpa latar (RVM)
#   work\<Slug>_matte_check.jpg                     cek hasil hapus latar (detik 5 dan pertengahan)
#   projects\<Slug>\                                folder proyek HyperFrames (template + SFX + musik)
# Setelah selesai: beri tahu Claude, cukup tulis "prep <Slug> selesai".
param(
  [Parameter(Mandatory = $true)][string]$Footage,
  [Parameter(Mandatory = $true)][string]$Slug,
  [string]$Language = "auto",
  [ValidateSet("resnet50", "mobilenetv3")][string]$Model = "resnet50",
  [double]$Downsample = 0.25
)
$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Py = Join-Path $Root ".venv\Scripts\python.exe"
$Work = Join-Path $Root "work"
$Proj = Join-Path $Root "projects\$Slug"

function Step($m) { Write-Host ""; Write-Host "== $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host "GAGAL: $m" -ForegroundColor Red; exit 1 }

if (-not (Test-Path $Footage)) { Fail "footage tidak ditemukan: $Footage" }
if ($Slug -notmatch '^[a-z0-9-]+$') { Fail "Slug hanya boleh huruf kecil, angka, dan tanda minus (contoh: part2-razib)" }
New-Item -ItemType Directory -Force $Work | Out-Null

Step "Info footage"
& ffprobe -v error -show_entries stream=codec_type,width,height,r_frame_rate:format=duration -of compact $Footage
$dur = [double](& ffprobe -v error -show_entries format=duration -of csv=p=0 $Footage)

Step "1/4 Transkrip (whisper, bahasa: $Language) - sekitar 1 menit"
& $Py scripts\transcribe.py $Footage --language $Language --out "$Work\$Slug.json"
if ($LASTEXITCODE -ne 0) { Fail "transkrip gagal. Salin pesan error di atas ke Claude." }
& $Py scripts\transcript_txt.py "$Work\$Slug.json"

Step "2/4 Hapus latar (RVM $Model) - sekitar 1 menit per 10 detik video, biarkan jendela terbuka"
& $Py scripts\matte.py $Footage "$Work\$($Slug)_alpha.mov" --model $Model --downsample $Downsample
if ($LASTEXITCODE -ne 0) { Fail "hapus latar gagal. Salin pesan error di atas ke Claude." }

Step "3/4 Gambar cek hapus latar"
$mid = [math]::Round($dur / 2, 2)
$wh = (& ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x $Footage).Trim()
$fc = "color=c=0xF5F5F2:s=$($wh):r=24[bg];[bg][0:v]overlay=shortest=1:format=auto,scale=540:-2[o]"
& ffmpeg -v error -y -ss 5 -i "$Work\$($Slug)_alpha.mov" -filter_complex $fc -map "[o]" -frames:v 1 "$Work\$($Slug)_check_a.png"
& ffmpeg -v error -y -ss $mid -i "$Work\$($Slug)_alpha.mov" -filter_complex $fc -map "[o]" -frames:v 1 "$Work\$($Slug)_check_b.png"
& ffmpeg -v error -y -i "$Work\$($Slug)_check_a.png" -i "$Work\$($Slug)_check_b.png" -filter_complex "hstack" "$Work\$($Slug)_matte_check.jpg"
Remove-Item "$Work\$($Slug)_check_a.png", "$Work\$($Slug)_check_b.png" -ErrorAction SilentlyContinue

Step "4/4 Folder proyek"
if (-not (Test-Path $Proj)) {
  Copy-Item -Recurse (Join-Path $Root "template") $Proj
  $meta = Get-Content "$Proj\meta.json" -Raw | ConvertFrom-Json
  $meta.id = $Slug; $meta.name = $Slug
  $meta | ConvertTo-Json | Set-Content "$Proj\meta.json" -Encoding ascii
}
New-Item -ItemType Directory -Force "$Proj\assets\sfx", "$Proj\assets\music", "$Proj\assets\photos", "$Proj\compositions" | Out-Null
$sfxSrc = Join-Path $Root "projects\rektor-itpln\assets\sfx"
if (-not (Test-Path $sfxSrc)) { $sfxSrc = Join-Path $HOME ".claude\skills\media-use\audio\assets\sfx" }
foreach ($s in "whoosh", "whoosh-short", "whoosh-cinematic", "pop", "typing", "riser", "impact-bass-1", "sparkle") {
  if (Test-Path "$sfxSrc\$s.mp3") { Copy-Item "$sfxSrc\$s.mp3" "$Proj\assets\sfx\" -Force }
}
if (Test-Path "$Root\music\bgm.mp3") { Copy-Item "$Root\music\bgm.mp3" "$Work\$($Slug)_bgm_full.mp3" -Force }

Write-Host ""
Write-Host "SELESAI. Beri tahu Claude: prep $Slug selesai" -ForegroundColor Green
Write-Host "  transkrip : work\$($Slug)_transcript.txt"
Write-Host "  cek latar : work\$($Slug)_matte_check.jpg"
Write-Host "  proyek    : projects\$Slug"
