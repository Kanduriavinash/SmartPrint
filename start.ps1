$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$Py = Join-Path $Root '.venv\Scripts\python.exe'
if (-not (Test-Path $Py)) {
    $Py = 'python'
}

$Port = if ($env:SMARTPRINT_PORT) { $env:SMARTPRINT_PORT } else { '8000' }

# Detect Wi-Fi / LAN IP for phone QR scanning
$LanIp = (& $Py -c "from backend.config import detect_lan_ip; print(detect_lan_ip())").Trim()

Write-Host ""
Write-Host "  ====================================================" -ForegroundColor Cyan
Write-Host "     SmartPrint - Xerox Shop Automation Server" -ForegroundColor White
Write-Host "  ====================================================" -ForegroundColor Cyan
Write-Host "   Customer QR URL : http://$LanIp`:$Port" -ForegroundColor Green
Write-Host "   Local Preview   : http://127.0.0.1:$Port" -ForegroundColor Gray
Write-Host "   Owner Dashboard : http://127.0.0.1:$Port/admin" -ForegroundColor Yellow
Write-Host "   Default PIN     : 1234 (Change inside Shop Customizer!)" -ForegroundColor Gray
Write-Host "  ====================================================" -ForegroundColor Cyan
Write-Host ""

# Open the Owner Dashboard after a short delay
Start-Job -ScriptBlock {
    param($p)
    Start-Sleep -Seconds 2
    Start-Process "http://127.0.0.1:$p/admin"
} -ArgumentList $Port | Out-Null

# Bind 0.0.0.0 so customer phones on the same Wi-Fi can scan & upload
& $Py -m uvicorn backend.main:app --host 0.0.0.0 --port $Port
