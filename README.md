# SmartPrint — Self-Hosted Xerox Shop Automation

Scan a QR code (no customer login), upload PDFs / photos / Office documents, pick a machine and print options, and hit **Send**. The shop owner sees the order live with a chime, clicks **Approve & Print**, collects Cash/UPI, and the system handles conversion, pricing, printing, and privacy auto-cleanup.

## Quick Start (Windows)

1. Double-click **`Start-SmartPrint.bat`** (or run `.\start.ps1` in PowerShell).
2. Your browser opens the **Owner Dashboard** at `http://127.0.0.1:8000/admin`.
   - Default PIN: **`1234`** (change it right away inside **Shop Customizer**!).
3. Open **QR & Posters** in the dashboard:
   - Print the **Main Shop QR** for your counter (customers choose any machine), or
   - Print **Machine-specific QRs** to stick on each printer (auto-locks that machine!).
4. First time customers scan from their phone over shop Wi-Fi, allow **Python / port 8000** if Windows Firewall prompts you.

> **Tip for 4G/5G customers (no shop Wi-Fi needed):** Run a tunnel such as Cloudflare Tunnel (`cloudflared tunnel --url http://localhost:8000`) and paste the generated HTTPS URL into **QR & Posters → QR Target Address**.

## Printer Modes

- **Simulator Mode (default):** Safe out-of-the-box testing when no physical printer is attached. Renders the exact processed, grayscale/color, N-up, page-range PDF into `data/simulated_prints/` with zero Save-As popups.
- **Real Windows Printer Mode:** Plug in any USB, Wi-Fi, or LAN printer, install its Windows driver, then open **Printers & Machines → Scan Windows Printers** and click **+ Add as Machine**. SmartPrint automatically reads hardware capabilities (`color`, `duplex`, `max copies`, `paper sizes`, `spooler queue`) and dispatches directly via native Windows GDI + `DEVMODE`.

## Supported File Formats
- PDF (`.pdf`)
- Images (`.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp`, `.tif`, `.tiff`) — EXIF auto-rotated
- Microsoft Office (`.doc`, `.docx`, `.ppt`, `.pptx`, `.xls`, `.xlsx`) — via installed Office COM or LibreOffice fallback
- Text (`.txt`, `.csv`, `.md`)

## Key Features
- Zero customer login — instant token tracker (`SP-001`) with live WebSocket status updates
- Multiple machines with per-machine capabilities, status, price overrides, and QR codes
- Authoritative server-side pricing (B&W/Color, Single/Duplex, odd-page duplex fairness, paper size multipliers, bulk discount tiers, finishing add-ons)
- Built-in UPI QR deep links + manual owner verification badge (Cash / UPI)
- Real-time Owner Queue with chime alert, 1-click **Approve & Print**, **Paid & Print**, Reassign Machine, Hold/Reject reasons, Reprint, and PDF preview
- Earnings ledger (Today / 7d / 30d / All-Time, Cash vs UPI split, B&W vs Color split, machine usage, CSV export)
- Automatic privacy cleanup deleting customer documents after retention window (default 3 hours)

## Tech Stack
- **Backend:** Python 3.12, FastAPI, Uvicorn, WebSockets, SQLite, PyMuPDF, Pillow, ReportLab, PyWin32
- **Frontend:** React 18, Vite, Tailwind CSS, Lucide Icons, `qrcode` (100% offline-ready, no CDN dependencies)
