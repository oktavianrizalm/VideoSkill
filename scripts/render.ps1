# render.ps1 - render proyek HyperFrames ke MP4, lalu normalisasi audio ke -14 LUFS / true peak <= -1 dB.
#
#   .\scripts\render.ps1 -Project rektor-itpln -Name rektor-itpln_v3
#
# Hasil: output\<Name>.mp4   (file sementara output\<Name>_render.mp4 dihapus otomatis)
param(
  [Parameter(Mandatory = $true)][string]$Project,
  [Parameter(Mandatory = $true)][string]$Name,
  [int]$Fps = 30
)
$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
$Cli = Join-Path $HOME ".claude\skills\hyperframes\scripts\plugin-cli.mjs"
$Proj = Join-Path $Root "projects\$Project"
$Out = Join-Path $Root "output"
$Raw = Join-Path $Out "$($Name)_render.mp4"
$Final = Join-Path $Out "$Name.mp4"

function Step($m) { Write-Host ""; Write-Host "== $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host "GAGAL: $m" -ForegroundColor Red; exit 1 }

if (-not (Test-Path $Proj)) { Fail "Proyek tidak ditemukan: $Proj" }
New-Item -ItemType Directory -Force $Out | Out-Null

Step "1/3 Render $Project ($Fps fps) - biasanya 5-7 menit, biarkan jendela terbuka"
Push-Location $Proj
& node $Cli preview --stop | Out-Null
& node $Cli render --fps $Fps --output $Raw
$rc = $LASTEXITCODE
Pop-Location
if ($rc -ne 0 -or -not (Test-Path $Raw)) { Fail "render gagal (exit $rc). Salin pesan error di atas ke Claude." }

Step "2/3 Ukur loudness"
$log = (& ffmpeg -hide_banner -i $Raw -af "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json" -f null - 2>&1 | Out-String)
function Val($key) {
  $m = [regex]::Match($log, '"' + $key + '"\s*:\s*"(-?[0-9.]+|-?inf)"')
  if (-not $m.Success) { Fail "tidak bisa membaca $key dari ffmpeg" }
  return $m.Groups[1].Value
}
$I = Val "input_i"; $TP = Val "input_tp"; $LRA = Val "input_lra"; $TH = Val "input_thresh"; $OF = Val "target_offset"
Write-Host "  sebelum: $I LUFS, true peak $TP dB"

Step "3/3 Normalisasi ke -14 LUFS"
$af = "loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=$($I):measured_TP=$($TP):measured_LRA=$($LRA):measured_thresh=$($TH):offset=$($OF):linear=true,aresample=48000"
& ffmpeg -v error -y -i $Raw -c:v copy -af $af -c:a aac -b:a 256k -movflags +faststart $Final
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $Final)) { Fail "normalisasi gagal" }
Remove-Item $Raw -Force

$chk = (& ffmpeg -hide_banner -i $Final -af ebur128=peak=true -f null - 2>&1 | Out-String)
$li = [regex]::Matches($chk, 'I:\s+(-?[0-9.]+) LUFS') | Select-Object -Last 1
$pk = [regex]::Matches($chk, 'Peak:\s+(-?[0-9.]+) dBFS') | Select-Object -Last 1
$dur = & ffprobe -v error -show_entries format=duration -of csv=p=0 $Final
$wh = & ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x $Final
$mb = [math]::Round((Get-Item $Final).Length / 1MB, 1)

Write-Host ""
Write-Host "SELESAI: $Final" -ForegroundColor Green
Write-Host "  $wh, $([math]::Round([double]$dur, 1)) s, $mb MB, loudness $($li.Groups[1].Value) LUFS, true peak $($pk.Groups[1].Value) dB"
