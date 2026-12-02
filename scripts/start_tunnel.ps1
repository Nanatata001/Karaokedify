<#
.SYNOPSIS
  Start a free Cloudflare Quick Tunnel to Karaokedify Local Engine and register the HTTPS URL
  automatically so the /tv QR code updates without manual copy-paste.
#>
param(
  [int]$Port = 8765
)

$ErrorActionPreference = 'Stop'
$Cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $Cloudflared) {
  Write-Error "cloudflared not found. Install via: winget install Cloudflare.cloudflared"
}

Write-Host "Starting Cloudflare Free Tunnel -> http://localhost:$Port ..." -ForegroundColor Cyan
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Cloudflared.Source
$psi.Arguments = "tunnel --url http://localhost:$Port --no-autoupdate"
$psi.RedirectStandardError = $true
$psi.RedirectStandardOutput = $true
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true

$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
$null = $proc.Start()

$registered = $false
try {
  while (-not $proc.HasExited) {
    $line = $proc.StandardError.ReadLine()
    if ($null -eq $line) { break }
    Write-Host $line
    if (-not $registered -and $line -match '(https://[a-z0-9-]+\.trycloudflare\.com)') {
      $tunnelUrl = $Matches[1]
      Write-Host "`n[Tunnel Active] $tunnelUrl" -ForegroundColor Green
      try {
        $body = @{ tunnelUrl = $tunnelUrl } | ConvertTo-Json
        Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/internal/tunnel-url" -Method Post -ContentType 'application/json' -Body $body | Out-Null
        Write-Host "[Registered] Updated /tv QR code with Tunnel URL." -ForegroundColor Green
        $registered = $true
      } catch {
        Write-Warning "Engine not reachable on localhost:$Port yet. Start .\scripts\start.ps1 first."
      }
    }
  }
} finally {
  if (-not $proc.HasExited) { $proc.Kill() }
}
