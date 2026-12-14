@echo off
title SmartPrint - Xerox Shop Automation Server
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
pause
