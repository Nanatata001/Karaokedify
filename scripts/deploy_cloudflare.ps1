<#
.SYNOPSIS
  Build apps/web (verifying Cloudflare Pages 25 MiB asset limit) and deploy to Cloudflare Pages ($0).
  First-time use will open your browser to authenticate Wrangler with your Cloudflare account.
#>
param(
  [string]$ProjectName = 'karaokedify'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$WebDir = Join-Path $Root 'apps\web'

Write-Host "=== Karaokedify Cloudflare Pages Deploy ===" -ForegroundColor Cyan
Push-Location $WebDir
try {
  Write-Host "1/2 Building production bundle and verifying <= 25 MiB asset cap..."
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw "Web build failed." }

  Write-Host "2/2 Deploying dist/ to Cloudflare Pages project '$ProjectName'..." -ForegroundColor Green
  & npx.cmd --yes wrangler pages deploy dist --project-name $ProjectName
  if ($LASTEXITCODE -ne 0) {
    Write-Host "`nIf not logged in yet, run: npx.cmd wrangler login" -ForegroundColor Yellow
    throw "Wrangler deploy exited with code $LASTEXITCODE"
  }
} finally {
  Pop-Location
}
