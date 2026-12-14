from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pymupdf
from PIL import Image, ImageWin
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from .config import SIMULATED_DIR

logger = logging.getLogger("smartprint.printer")

VIRTUAL_PORT_MARKERS = ("PORTPROMPT:", "CPW", "NUL:", "FILE:", "XPSPORT", "SHRFAX:", "ADOBE PDF")
VIRTUAL_NAME_MARKERS = ("PRINT TO PDF", "CUTEPDF", "ONENOTE", "XPS DOCUMENT", "FAX", "PDF WRITER")

PAPER_CONSTANTS: dict[str, int] = {
    "Letter": 1,
    "Legal": 5,
    "A3": 8,
    "A4": 9,
    "A5": 11,
    "B5": 13,
}

STATUS_FLAGS = [
    (0x00000001, "Paused"),
    (0x00000002, "Error"),
    (0x00000008, "Paper Jam"),
    (0x00000010, "Out of Paper"),
    (0x00000040, "Paper Problem"),
    (0x00000080, "Offline"),
    (0x00000200, "Busy"),
    (0x00000400, "Printing"),
    (0x00000800, "Output Bin Full"),
    (0x00001000, "Not Available"),
    (0x00004000, "Processing"),
    (0x00040000, "Toner Low"),
    (0x00080000, "No Toner"),
    (0x00200000, "User Intervention"),
    (0x00400000, "Out of Memory"),
    (0x00800000, "Door Open"),
]


def _is_virtual_printer(name: str, port: str, driver: str) -> bool:
    upper_name = (name or "").upper()
    upper_port = (port or "").upper()
    upper_driver = (driver or "").upper()
    if any(marker in upper_port for marker in VIRTUAL_PORT_MARKERS):
        return True
    if any(marker in upper_name for marker in VIRTUAL_NAME_MARKERS):
        return True
    if any(marker in upper_driver for marker in ("ONENOTE", "PRINT TO PDF", "CUTEPDF", "XPS")):
        return True
    return False


def _decode_status(status_code: int, work_offline: bool = False) -> str:
    if work_offline:
        return "Offline"
    if not status_code:
        return "Ready"
    labels = [label for bit, label in STATUS_FLAGS if status_code & bit]
    return ", ".join(labels) if labels else "Ready"


def list_windows_printers() -> list[dict[str, Any]]:
    """Inspect all local and network Windows printers with hardware capabilities."""
    if sys.platform != "win32":
        return []

    import win32con
    import win32print

    printers: list[dict[str, Any]] = []
    try:
        default_name = win32print.GetDefaultPrinter()
    except Exception:
        default_name = ""

    flags = win32print.PRINTER_ENUM_LOCAL | win32print.PRINTER_ENUM_CONNECTIONS
    try:
        enum_list = win32print.EnumPrinters(flags)
    except Exception as exc:
        logger.warning("Failed to enumerate Windows printers: %s", exc)
        return []

    for entry in enum_list:
        name = entry[2]
        info: dict[str, Any] = {
            "name": name,
            "is_default": name == default_name,
            "driver": "",
            "port": "",
            "location": "",
            "comment": "",
            "status": "Unknown",
            "status_code": 0,
            "jobs_in_queue": 0,
            "is_shared": False,
            "is_virtual": False,
            "supports_color": False,
            "supports_duplex": False,
            "max_copies": 1,
            "paper_sizes": ["A4"],
            "paper_size_count": 0,
        }
        handle = None
        try:
            handle = win32print.OpenPrinter(name)
            p2 = win32print.GetPrinter(handle, 2)
            port = p2.get("pPortName", "") or ""
            driver = p2.get("pDriverName", "") or ""
            status_code = int(p2.get("Status", 0) or 0)
            attrs = int(p2.get("Attributes", 0) or 0)
            work_offline = bool(attrs & 0x00000400)  # PRINTER_ATTRIBUTE_WORK_OFFLINE
            is_shared = bool(attrs & 0x00000008)

            info.update(
                {
                    "driver": driver,
                    "port": port,
                    "location": p2.get("pLocation", "") or "",
                    "comment": p2.get("pComment", "") or "",
                    "status_code": status_code,
                    "status": _decode_status(status_code, work_offline),
                    "jobs_in_queue": int(p2.get("cJobs", 0) or 0),
                    "is_shared": is_shared,
                    "is_virtual": _is_virtual_printer(name, port, driver),
                }
            )

            try:
                info["supports_color"] = bool(win32print.DeviceCapabilities(name, port, win32con.DC_COLORDEVICE))
            except Exception:
                info["supports_color"] = False
            try:
                info["supports_duplex"] = bool(win32print.DeviceCapabilities(name, port, win32con.DC_DUPLEX))
            except Exception:
                info["supports_duplex"] = False
            try:
                mc = int(win32print.DeviceCapabilities(name, port, win32con.DC_COPIES) or 1)
                info["max_copies"] = max(1, mc)
            except Exception:
                info["max_copies"] = 1
            try:
                papers_raw = win32print.DeviceCapabilities(name, port, win32con.DC_PAPERNAMES) or []
                clean_papers = [str(p).strip() for p in papers_raw if str(p).strip()]
                info["paper_size_count"] = len(clean_papers)
                preferred = [p for p in ("A4", "Letter", "Legal", "A3", "A5", "B5") if p in clean_papers]
                info["paper_sizes"] = preferred if preferred else (clean_papers[:10] if clean_papers else ["A4"])
            except Exception:
                pass
        except Exception as exc:
            info["status"] = f"Unavailable ({exc})"
        finally:
            if handle is not None:
                try:
                    win32print.ClosePrinter(handle)
                except Exception:
                    pass
        printers.append(info)

    # Sort physical printers first, then default, then alphabetical
    printers.sort(key=lambda p: (p["is_virtual"], not p["is_default"], p["name"].lower()))
    return printers


def get_system_spooler_jobs(printer_name: str) -> list[dict[str, Any]]:
    if sys.platform != "win32" or not printer_name:
        return []
    import win32print

    handle = None
    try:
        handle = win32print.OpenPrinter(printer_name)
        raw_jobs = win32print.EnumJobs(handle, 0, 50, 1)
        return [
            {
                "job_id": j.get("JobId"),
                "document": j.get("pDocument"),
                "user": j.get("pUserName"),
                "status": j.get("pStatus") or str(j.get("Status", 0)),
                "pages": j.get("TotalPages", 0),
                "pages_printed": j.get("PagesPrinted", 0),
            }
            for j in raw_jobs
        ]
    except Exception:
        return []
    finally:
        if handle is not None:
            try:
                win32print.ClosePrinter(handle)
            except Exception:
                pass


def generate_test_page_pdf(out_path: Path, shop_name: str, machine_name: str, system_printer: str) -> Path:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(out_path), pagesize=A4)
    w, h = A4

    # Header bar
    c.setFillColor(colors.HexColor("#1D4ED8"))
    c.rect(0, h - 38 * mm, w, 38 * mm, fill=1, stroke=0)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 24)
    c.drawString(20 * mm, h - 19 * mm, f"{shop_name} — Test Page")
    c.setFont("Helvetica", 11)
    c.drawString(20 * mm, h - 28 * mm, "Printer Alignment, Color & Quality Diagnostic Sheet")

    # Details
    y = h - 55 * mm
    c.setFillColor(colors.HexColor("#111827"))
    c.setFont("Helvetica-Bold", 12)
    c.drawString(20 * mm, y, "Printer Configuration")
    y -= 8 * mm
    c.setFont("Helvetica", 11)
    lines = [
        f"Machine Name: {machine_name}",
        f"Windows Printer: {system_printer or 'Virtual Simulator Mode'}",
        f"Generated At: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
    ]
    for ln in lines:
        c.drawString(24 * mm, y, ln)
        y -= 7 * mm

    # Color swatches
    y -= 8 * mm
    c.setFont("Helvetica-Bold", 12)
    c.drawString(20 * mm, y, "Color & Grayscale Check")
    y -= 24 * mm
    swatches = [
        ("#111827", "Black"),
        ("#6B7280", "50% Gray"),
        ("#1D4ED8", "Blue"),
        ("#059669", "Green"),
        ("#DC2626", "Red"),
        ("#D97706", "Amber"),
    ]
    sw = 25 * mm
    gap = 4 * mm
    for idx, (hex_col, label) in enumerate(swatches):
        x = 20 * mm + idx * (sw + gap)
        c.setFillColor(colors.HexColor(hex_col))
        c.roundRect(x, y, sw, 16 * mm, 2 * mm, fill=1, stroke=0)
        c.setFillColor(colors.HexColor("#374151"))
        c.setFont("Helvetica", 8)
        c.drawCentredString(x + sw / 2, y - 5 * mm, label)

    # Border margin guide
    c.setStrokeColor(colors.HexColor("#9CA3AF"))
    c.setDash(4, 3)
    c.rect(10 * mm, 10 * mm, w - 20 * mm, h - 20 * mm, fill=0, stroke=1)
    c.setDash()
    c.setFont("Helvetica", 9)
    c.setFillColor(colors.HexColor("#6B7280"))
    c.drawCentredString(w / 2, 14 * mm, "10mm Safe Margin Border — SmartPrint Automated Print System")

    c.showPage()
    c.save()
    return out_path


def simulate_print_job(
    *,
    print_ready_pdf: Path,
    token_code: str,
    machine_name: str,
    copies: int,
    color_mode: str,
    sides: str,
    paper_size: str,
) -> Path:
    """Save the exact rendered print-ready PDF into data/simulated_prints/ with zero dialogs."""
    SIMULATED_DIR.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    safe_tok = "".join(ch for ch in token_code if ch.isalnum() or ch in ("-", "_"))
    out_path = SIMULATED_DIR / f"{safe_tok}_{ts}_{copies}x_{color_mode}_{sides}_{paper_size}.pdf"

    src = pymupdf.open(str(print_ready_pdf))
    out = pymupdf.open()
    try:
        # Stamp subtle footer note on first page only? Better keep the actual document clean
        # and store metadata in the PDF info dict so the output matches what a physical printer outputs.
        out.insert_pdf(src)
        out.set_metadata(
            {
                "title": f"{token_code} — {machine_name}",
                "subject": f"copies={copies}, color={color_mode}, sides={sides}, paper={paper_size}",
                "producer": "SmartPrint Virtual Copier Simulator",
            }
        )
        out.save(str(out_path), garbage=3, deflate=True)
    finally:
        src.close()
        out.close()

    return out_path


def find_sumatrapdf() -> str | None:
    found = shutil.which("SumatraPDF") or shutil.which("SumatraPDF.exe")
    if found:
        return found
    for candidate in (
        r"C:\Program Files\SumatraPDF\SumatraPDF.exe",
        r"C:\Program Files (x86)\SumatraPDF\SumatraPDF.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\SumatraPDF\SumatraPDF.exe"),
    ):
        if Path(candidate).exists():
            return candidate
    return None


def _print_with_sumatra(
    *,
    sumatra_exe: str,
    pdf_path: Path,
    printer_name: str,
    copies: int,
    color_mode: str,
    sides: str,
    paper_size: str,
) -> dict[str, Any]:
    settings = [
        f"{max(1, int(copies))}x",
        "color" if color_mode == "color" else "monochrome",
        "duplex" if sides == "duplex_long" else "duplexshort" if sides == "duplex_short" else "simplex",
        f"paper={paper_size}",
        "fit",
    ]
    cmd = [
        sumatra_exe,
        "-silent",
        "-print-to",
        printer_name,
        "-print-settings",
        ",".join(settings),
        str(pdf_path.resolve()),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
    if res.returncode != 0:
        raise RuntimeError(f"SumatraPDF print failed ({res.returncode}): {res.stderr.strip()}")
    return {
        "mode": "windows-sumatra",
        "printer_name": printer_name,
        "copies": copies,
    }


def print_pdf_to_windows_printer(
    *,
    pdf_path: Path,
    printer_name: str,
    doc_title: str,
    copies: int = 1,
    color_mode: str = "bw",
    sides: str = "single",
    paper_size: str = "A4",
    dpi: int = 300,
) -> dict[str, Any]:
    """Send a PDF directly to a Windows printer (SumatraPDF vector path if present, else native GDI + DEVMODE)."""
    if sys.platform != "win32":
        raise RuntimeError("Native Windows printing is only available on Windows hosts.")

    import win32con
    import win32gui
    import win32print
    import win32ui

    # Refuse virtual prompt-for-file ports so the owner's PC doesn't get blocked by modal Save-As dialogs
    all_printers = {p["name"]: p for p in list_windows_printers()}
    pinfo = all_printers.get(printer_name)
    if pinfo is None:
        raise RuntimeError(f"Windows printer '{printer_name}' was not found. Check connection and rescan printers.")
    if pinfo["is_virtual"]:
        raise RuntimeError(
            f"'{printer_name}' is a virtual printer ({pinfo['port']}) that opens a Save-As popup. "
            "Switch this machine to 'Simulator' mode for testing, or link a physical printer."
        )

    sumatra = find_sumatrapdf()
    if sumatra:
        try:
            return _print_with_sumatra(
                sumatra_exe=sumatra,
                pdf_path=pdf_path,
                printer_name=printer_name,
                copies=copies,
                color_mode=color_mode,
                sides=sides,
                paper_size=paper_size,
            )
        except Exception as sum_err:
            logger.warning("SumatraPDF failed (%s); falling back to native GDI.", sum_err)

    copies = max(1, int(copies))
    pdf = pymupdf.open(str(pdf_path))
    if pdf.page_count <= 0:
        pdf.close()
        raise RuntimeError("Print-ready PDF has 0 pages.")

    handle = None
    hdc = None
    try:
        handle = win32print.OpenPrinter(printer_name)
        devmode = win32print.GetPrinter(handle, 2)["pDevMode"]

        if devmode is not None:
            devmode.Copies = 1  # Loop copies explicitly for maximum driver compatibility
            devmode.Fields |= win32con.DM_COPIES

            devmode.Color = 2 if color_mode == "color" else 1  # DMCOLOR_COLOR=2, DMCOLOR_MONOCHROME=1
            devmode.Fields |= win32con.DM_COLOR

            if sides == "duplex_long":
                devmode.Duplex = 2  # DMDUP_VERTICAL
                devmode.Fields |= win32con.DM_DUPLEX
            elif sides == "duplex_short":
                devmode.Duplex = 3  # DMDUP_HORIZONTAL
                devmode.Fields |= win32con.DM_DUPLEX
            else:
                devmode.Duplex = 1  # DMDUP_SIMPLEX
                devmode.Fields |= win32con.DM_DUPLEX

            paper_const = PAPER_CONSTANTS.get(paper_size)
            if paper_const:
                devmode.PaperSize = paper_const
                devmode.Fields |= win32con.DM_PAPERSIZE

            # Orient based on first page
            first_rect = pdf[0].rect
            devmode.Orientation = 2 if first_rect.width > first_rect.height else 1
            devmode.Fields |= win32con.DM_ORIENTATION

            raw_hdc = win32gui.CreateDC("WINSPOOL", printer_name, devmode)
            hdc = win32ui.CreateDCFromHandle(raw_hdc)
        else:
            hdc = win32ui.CreateDC()
            hdc.CreatePrinterDC(printer_name)

        printable_w = hdc.GetDeviceCaps(win32con.HORZRES)
        printable_h = hdc.GetDeviceCaps(win32con.VERTRES)

        hdc.StartDoc(doc_title[:64])
        total_pages_sent = 0

        for copy_idx in range(copies):
            for page_idx in range(pdf.page_count):
                page = pdf[page_idx]
                cspace = pymupdf.csRGB if color_mode == "color" else pymupdf.csGRAY
                pix = page.get_pixmap(dpi=min(dpi, 300), colorspace=cspace, alpha=False)
                if color_mode == "color":
                    pil_img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                else:
                    pil_img = Image.frombytes("L", (pix.width, pix.height), pix.samples).convert("RGB")

                # Scale proportionally to printable area
                iw, ih = pil_img.size
                scale = min(printable_w / max(iw, 1), printable_h / max(ih, 1))
                dw, dh = int(iw * scale), int(ih * scale)
                x0 = (printable_w - dw) // 2
                y0 = (printable_h - dh) // 2

                hdc.StartPage()
                dib = ImageWin.Dib(pil_img)
                dib.draw(hdc.GetHandleOutput(), (x0, y0, x0 + dw, y0 + dh))
                hdc.EndPage()
                total_pages_sent += 1

        hdc.EndDoc()
        return {
            "mode": "windows",
            "printer_name": printer_name,
            "pages_sent": total_pages_sent,
            "copies": copies,
        }
    finally:
        pdf.close()
        if hdc is not None:
            try:
                hdc.DeleteDC()
            except Exception:
                pass
        if handle is not None:
            try:
                win32print.ClosePrinter(handle)
            except Exception:
                pass
