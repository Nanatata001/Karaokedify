<#
.SYNOPSIS
  One-click setup for Karaokedify (Python .venv + npm install for web & extension).
  Portable across NVIDIA T400 4GB and RTX 3050 8GB Windows machines.
#>
param(
  [switch]$WithWhisper,
  [switch]$SkipNpm
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$EngineDir = Join-Path $Root 'services\engine'
$VenvDir = Join-Path $EngineDir '.venv'
$VenvPy = Join-Path $VenvDir 'Scripts\python.exe'

Write-Host "=== Karaokedify Setup ===" -ForegroundColor Cyan

if (-not (Test-Path $VenvPy)) {
  Write-Host "Creating Python virtual environment in $VenvDir ..."
  python -m venv $VenvDir
}

Write-Host "Installing Engine core dependencies..."
& $VenvPy -m pip install --upgrade pip
& $VenvPy -m pip install -r (Join-Path $EngineDir 'requirements.txt')

if ($WithWhisper) {
  Write-Host "Installing optional faster-whisper layer..."
  & $VenvPy -m pip install -r (Join-Path $EngineDir 'requirements-whisper.txt')
}

if (-not $SkipNpm) {
  foreach ($app in @('apps\web', 'apps\extension')) {
    $dir = Join-Path $Root $app
    if (Test-Path (Join-Path $dir 'package.json')) {
      Write-Host "Installing npm dependencies in $app ..."
      Push-Location $dir
      try { npm install } finally { Pop-Location }
    }
  }
}

Write-Host "`nRunning doctor check..." -ForegroundColor Green
& $VenvPy (Join-Path $Root 'scripts\doctor.py')
