<#
.SYNOPSIS
  Start Karaokedify Local Engine (auto-serves apps/web/dist on LAN to avoid mobile Mixed Content).
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$EngineDir = Join-Path $Root 'services\engine'
$VenvPy = Join-Path $EngineDir '.venv\Scripts\python.exe'

if (-not (Test-Path $VenvPy)) {
  Write-Error "Missing $VenvPy. Run .\scripts\setup.ps1 first."
}

$env:PYTHONPATH = "$Root;$EngineDir"
$Port = if ($env:KARAOKEDIFY_PORT) { $env:KARAOKEDIFY_PORT } else { '8765' }
$HostAddr = if ($env:KARAOKEDIFY_HOST) { $env:KARAOKEDIFY_HOST } else { '0.0.0.0' }

Write-Host "Starting Karaokedify Engine on http://${HostAddr}:${Port} ..." -ForegroundColor Cyan
& $VenvPy -m uvicorn src.main:app --app-dir $EngineDir --host $HostAddr --port $Port
