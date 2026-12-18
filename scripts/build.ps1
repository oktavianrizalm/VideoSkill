# build.ps1 - bangun scene dari generator, cek, lalu buka preview HyperFrames.
#
#   .\scripts\build.ps1 -Project rektor-itpln -Builder work\rektor_build.py
#   .\scripts\build.ps1 -Project rektor-itpln -Builder work\rektor_build.py -Snapshot 8.4,44.9,96.5
#
# -Builder   : script Python yang menulis projects\<Project>\index.html + compositions\
# -Snapshot  : (opsional) detik-detik yang dipotret ke contact sheet
# -SafeZone  : reels (default, untuk 9:16) atau none (untuk 16:9)
param(
  [Parameter(Mandatory = $true)][string]$Project,
  [Parameter(Mandatory = $true)][string]$Builder,
  [string]$Snapshot = "",
  [ValidateSet("reels", "none")][string]$SafeZone = "reels"
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Py = Join-Path $Root ".venv\Scripts\python.exe"
$Cli = Join-Path $HOME ".claude\skills\hyperframes\scripts\plugin-cli.mjs"
$Proj = Join-Path $Root "projects\$Project"

function Step($m) { Write-Host ""; Write-Host "== $m" -ForegroundColor Cyan }

if (-not (Test-Path $Proj)) { throw "Proyek tidak ditemukan: $Proj" }
if (-not (Test-Path $Cli)) { throw "HyperFrames CLI tidak ditemukan: $Cli (jalankan: npx hyperframes skills update)" }

Step "1/3 Bangun scene ($Builder)"
Push-Location $Root
& $Py -I $Builder
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Generator gagal (exit $LASTEXITCODE). Kirim pesan error di atas ke Claude." }
Pop-Location

Step "2/3 Check HyperFrames"
Push-Location $Proj
$zone = @()
if ($SafeZone -ne "none") { $zone = @("--safe-zone", $SafeZone) }
& node $Cli check @zone
$checkExit = $LASTEXITCODE

if ($Snapshot) {
  Step "Snapshot di detik $Snapshot"
  & node $Cli snapshot --at $Snapshot | Select-String "contact-sheet"
}

Step "3/3 Preview"
& node $Cli preview --background | Select-String "Studio|running|http"
Pop-Location

Write-Host ""
if ($checkExit -eq 0) {
  Write-Host "SELESAI: check lolos. Buka link Studio di atas untuk menonton preview." -ForegroundColor Green
} else {
  Write-Host "PERHATIAN: check menemukan masalah (exit $checkExit). Salin bagian error/warning di atas ke Claude." -ForegroundColor Yellow
}
