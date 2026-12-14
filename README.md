# SmartPrint

Self-hosted QR print-shop system for Windows PCs. Customers scan a counter QR (no login or app install), upload PDFs, photos, or Office documents, pick a printer, and send. Orders show up live on the shop owner's screen with a chime — click **Approve & Print**, collect Cash or UPI, and files delete automatically after printing.

## Quick Start (Windows)

1. Double-click **`Start-SmartPrint.bat`** (or run `.\start.ps1`).
2. The Owner Dashboard opens at `http://127.0.0.1:8000/admin`.
   - Default PIN: **`1234`** (change it under **Shop Customizer**).
3. Open **QR & Posters** to print your counter poster or per-machine QR stickers.
4. Let `python.exe` through Windows Firewall if prompted on Private Wi-Fi.

### Want 4G/5G customers to upload without joining shop Wi-Fi?
Run **`Start-Public-Tunnel.bat`** (uses `cloudflared`), paste the generated `https://...` URL into **QR & Posters → QR Target Address**, and turn on **Counter Code** in the queue bar so only people inside your shop can submit orders.

## What's Inside

- **Zero-login mobile page** in **English, తెలుగు, and हिन्दी** (`/` and `/m/<machine-slug>`)
- **ID Card 2-on-1 preset:** Put front + back photos of Aadhaar/PAN/Voter ID neatly onto a single A4 sheet ready to cut
- **Pre-upload photo rotate:** Straighten sideways phone photos (`90°` steps) before sending
- **Multi-format conversion:** PDF, JPG/PNG/WebP/TIFF, DOCX/XLSX/PPTX, TXT/CSV/MD (uses LibreOffice automatically if installed, with instant built-in rendering fallback)
- **Real Windows printer support:** Scans connected printers via `win32print` + `DeviceCapabilities`, supports fast vector printing via `SumatraPDF` (if installed) or native Windows GDI + `DEVMODE`, plus a safe **Simulator** mode that saves output PDFs to `data/simulated_prints/` when testing without hardware
- **Shop Desk Dashboard:** Live WebSocket queue, chime alert, 1-click **Approve & Print**, Cash/UPI tracking with scannable shop UPI QR, rotating 4-digit **Counter Code**, machine reassignment, earnings ledger + CSV export, and automatic privacy deletion
