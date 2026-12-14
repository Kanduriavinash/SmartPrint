@echo off
title SmartPrint - Public 4G/5G HTTPS Tunnel
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0public-tunnel.ps1"
pause
