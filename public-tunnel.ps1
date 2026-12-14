$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$Port = if ($env:SMARTPRINT_PORT) { $env:SMARTPRINT_PORT } else { '8000' }

$cf = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $cf) {
    Write-Host ""
    Write-Host "  cloudflared was not found on this PC." -ForegroundColor Yellow
    Write-Host "  Install it once using PowerShell:" -ForegroundColor White
    Write-Host "    winget install Cloudflare.cloudflared" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "  Then run Start-Public-Tunnel.bat again so customers on 4G/5G" -ForegroundColor Gray
    Write-Host "  can scan your QR code without connecting to shop Wi-Fi." -ForegroundColor Gray
    Write-Host ""
    exit 1
}

Write-Host ""
Write-Host "  Starting Cloudflare Quick Tunnel to http://127.0.0.1:$Port ..." -ForegroundColor Cyan
Write-Host "  Copy the https://*.trycloudflare.com URL shown below into:" -ForegroundColor White
Write-Host "  Owner Dashboard -> QR & Posters -> QR Target Address" -ForegroundColor Yellow
Write-Host "  (Tip: Enable Counter Code on the Live Queue to block remote spam.)" -ForegroundColor Gray
Write-Host ""

& $cf.Source tunnel --url "http://127.0.0.1:$Port"
