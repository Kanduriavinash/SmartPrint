from __future__ import annotations

import logging
import math
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from xml.sax.saxutils import escape

import pymupdf
from PIL import Image, ImageOps
from reportlab.lib import colors
from reportlab.lib.pagesizes import A3, A4, A5, B5, LEGAL, LETTER, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from .config import (
    IMAGE_EXTENSIONS,
    OFFICE_EXCEL_EXTENSIONS,
    OFFICE_PPT_EXTENSIONS,
    OFFICE_WORD_EXTENSIONS,
    TEXT_EXTENSIONS,
)

logger = logging.getLogger("smartprint.doc")

# Standard paper sizes in PDF points (1 inch = 72 pt)
PAPER_SIZES_PT: dict[str, tuple[float, float]] = {
    "A4": (595.28, 841.89),
    "A3": (841.89, 1190.55),
    "A5": (419.53, 595.28),
    "B5": (498.90, 708.66),
    "Letter": (612.0, 792.0),
    "Legal": (612.0, 1008.0),
}

PAPER_SIZES_RL = {
    "A4": A4,
    "A3": A3,
    "A5": A5,
    "B5": B5,
    "Letter": LETTER,
    "Legal": LEGAL,
}

OFFICE_COM_TIMEOUT_SEC = 18


def sanitize_filename(name: str) -> str:
    base = Path(name or "document").name
    cleaned = re.sub(r"[^A-Za-z0-9._\- ()]+", "_", base).strip(" ._")
    if not cleaned:
        cleaned = "document"
    return cleaned[:120]


def parse_page_range(spec: str, total_pages: int) -> list[int]:
    """Parse 1-based page range string into sorted unique 0-based page indices."""
    if total_pages <= 0:
        raise ValueError("Document has no printable pages.")
    raw = (spec or "all").strip().lower()
    if raw in ("", "all", "*"):
        return list(range(total_pages))

    indices: list[int] = []
    seen: set[int] = set()
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    if not parts:
        raise ValueError("Page range cannot be empty.")

    for part in parts:
        if "-" in part:
            bounds = part.split("-")
            if len(bounds) != 2 or not bounds[0].strip().isdigit() or not bounds[1].strip().isdigit():
                raise ValueError(f"Invalid range '{part}'. Use format like 1-3, 5, 8-10.")
            start = int(bounds[0].strip())
            end = int(bounds[1].strip())
            if start < 1 or end < 1 or start > end:
                raise ValueError(f"Invalid page range '{part}'.")
            if end > total_pages:
                raise ValueError(f"Page {end} exceeds document length ({total_pages} pages).")
            for p in range(start - 1, end):
                if p not in seen:
                    seen.add(p)
                    indices.append(p)
        else:
            if not part.isdigit():
                raise ValueError(f"Invalid page number '{part}'.")
            p = int(part)
            if p < 1 or p > total_pages:
                raise ValueError(f"Page {p} is out of range (1–{total_pages}).")
            idx = p - 1
            if idx not in seen:
                seen.add(idx)
                indices.append(idx)

    if not indices:
        raise ValueError("No pages selected.")
    return indices


def _find_libreoffice() -> str | None:
    found = shutil.which("soffice") or shutil.which("libreoffice")
    if found:
        return found
    for candidate in (
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    ):
        if Path(candidate).exists():
            return candidate
    return None


def _convert_office_with_libreoffice(src: Path, out_pdf: Path) -> bool:
    soffice = _find_libreoffice()
    if not soffice:
        return False
    out_dir = out_pdf.parent
    cmd = [
        soffice,
        "--headless",
        "--convert-to",
        "pdf",
        "--outdir",
        str(out_dir),
        str(src),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    generated = out_dir / f"{src.stem}.pdf"
    if res.returncode == 0 and generated.exists():
        if generated.resolve() != out_pdf.resolve():
            if out_pdf.exists():
                out_pdf.unlink()
            generated.replace(out_pdf)
        return True
    return False


_COM_WORKER_SCRIPT = r"""
import os, sys, ctypes
from pathlib import Path
import pythoncom, win32com.client

src = str(Path(sys.argv[1]).resolve())
out_pdf = str(Path(sys.argv[2]).resolve())
ext = sys.argv[3].lower()
pid_file = Path(sys.argv[4])

def record_pid(hwnd):
    try:
        pid = ctypes.c_ulong()
        ctypes.windll.user32.GetWindowThreadProcessId(int(hwnd), ctypes.byref(pid))
        if pid.value:
            pid_file.write_text(str(pid.value), encoding="utf-8")
    except Exception:
        pass

pythoncom.CoInitialize()
app = None
doc = None
try:
    if ext in (".doc", ".docx"):
        app = win32com.client.DispatchEx("Word.Application")
        app.Visible = False
        app.DisplayAlerts = 0
        try:
            app.AutomationSecurity = 3  # msoAutomationSecurityForceDisable
        except Exception:
            pass
        try:
            record_pid(app.ActiveWindow.Hwnd)
        except Exception:
            pass
        doc = app.Documents.Open(src, ReadOnly=True, ConfirmConversions=False, AddToRecentFiles=False, Visible=False)
        try:
            record_pid(doc.ActiveWindow.Hwnd)
        except Exception:
            pass
        doc.ExportAsFixedFormat(out_pdf, 17)
    elif ext in (".ppt", ".pptx"):
        app = win32com.client.DispatchEx("PowerPoint.Application")
        try:
            record_pid(app.HWND)
        except Exception:
            pass
        doc = app.Presentations.Open(src, ReadOnly=True, Untitled=False, WithWindow=False)
        doc.SaveAs(out_pdf, 32)
    elif ext in (".xls", ".xlsx"):
        app = win32com.client.DispatchEx("Excel.Application")
        app.Visible = False
        app.DisplayAlerts = False
        try:
            record_pid(app.Hwnd)
        except Exception:
            pass
        doc = app.Workbooks.Open(src, ReadOnly=True)
        doc.ExportAsFixedFormat(0, out_pdf)
    else:
        raise RuntimeError(f"Unsupported Office extension: {ext}")
finally:
    try:
        if doc is not None:
            if ext in (".ppt", ".pptx"):
                doc.Close()
            else:
                doc.Close(SaveChanges=False)
    except Exception:
        pass
    try:
        if app is not None:
            app.Quit()
    except Exception:
        pass
    pythoncom.CoUninitialize()
"""


def _kill_pid_safely(pid: int) -> None:
    if sys.platform != "win32" or pid <= 0:
        return
    try:
        subprocess.run(
            ["taskkill", "/F", "/PID", str(pid)],
            capture_output=True,
            timeout=5,
        )
    except Exception:
        pass


def _convert_office_with_com_isolated(src: Path, out_pdf: Path, ext: str, timeout_sec: int = OFFICE_COM_TIMEOUT_SEC) -> bool:
    """Run Office COM in an isolated subprocess on a temp copy with a hard timeout."""
    if sys.platform != "win32":
        return False
    # Snapshot existing Office PIDs so we only terminate a newly spawned hung instance
    proc_name = (
        "WINWORD"
        if ext in OFFICE_WORD_EXTENSIONS
        else "POWERPNT"
        if ext in OFFICE_PPT_EXTENSIONS
        else "EXCEL"
    )
    def _running_pids() -> set[int]:
        try:
            res = subprocess.run(
                ["powershell", "-NoProfile", "-Command", f"(Get-Process {proc_name} -ErrorAction SilentlyContinue).Id"],
                capture_output=True,
                text=True,
                timeout=4,
            )
            return {int(x.strip()) for x in res.stdout.splitlines() if x.strip().isdigit()}
        except Exception:
            return set()

    before_pids = _running_pids()
    tmp_dir = Path(tempfile.mkdtemp(prefix="sp_com_"))
    src_copy = tmp_dir / src.name
    pid_file = tmp_dir / "office.pid"
    proc = None
    try:
        shutil.copy2(src, src_copy)
        proc = subprocess.Popen(
            [sys.executable, "-c", _COM_WORKER_SCRIPT, str(src_copy.resolve()), str(out_pdf.resolve()), ext, str(pid_file)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        proc.communicate(timeout=timeout_sec)
        return proc.returncode == 0 and out_pdf.exists() and out_pdf.stat().st_size > 0
    except subprocess.TimeoutExpired:
        logger.warning("Office COM timed out after %ss for %s; terminating hung worker.", timeout_sec, src.name)
        if proc is not None:
            proc.kill()
        try:
            pid_txt = pid_file.read_text(encoding="utf-8").strip()
            if pid_txt.isdigit():
                _kill_pid_safely(int(pid_txt))
        except Exception:
            pass
        for pid in (_running_pids() - before_pids):
            _kill_pid_safely(pid)
        return False
    except Exception as exc:
        logger.warning("Office COM error for %s: %s", src.name, exc)
        return False
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _convert_docx_pure_python(src: Path, out_pdf: Path) -> None:
    from docx import Document

    d = Document(str(src))
    doc = SimpleDocTemplate(
        str(out_pdf),
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
    )
    styles = getSampleStyleSheet()
    body_style = ParagraphStyle("DocBody", parent=styles["Normal"], fontSize=10.5, leading=14, spaceAfter=6)
    h1_style = ParagraphStyle("DocH1", parent=styles["Heading1"], fontSize=16, leading=20, spaceBefore=10, spaceAfter=6)
    h2_style = ParagraphStyle("DocH2", parent=styles["Heading2"], fontSize=13, leading=17, spaceBefore=8, spaceAfter=4)

    story = []
    for p in d.paragraphs:
        txt = (p.text or "").strip()
        if not txt:
            story.append(Spacer(1, 4))
            continue
        safe = escape(txt).replace("\n", "<br/>")
        sname = (p.style.name or "").lower() if p.style else ""
        if "heading 1" in sname or "title" in sname:
            story.append(Paragraph(safe, h1_style))
        elif "heading" in sname:
            story.append(Paragraph(safe, h2_style))
        else:
            story.append(Paragraph(safe, body_style))

    for tbl in d.tables:
        data = [[escape((cell.text or "").strip()) for cell in row.cells] for row in tbl.rows]
        if data:
            t = Table(data, repeatRows=1)
            t.setStyle(
                TableStyle(
                    [
                        ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
                        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F3F4F6")),
                        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                        ("FONTSIZE", (0, 0), (-1, -1), 9),
                        ("PADDING", (0, 0), (-1, -1), 5),
                    ]
                )
            )
            story.append(Spacer(1, 6))
            story.append(t)
            story.append(Spacer(1, 8))

    if not story:
        story.append(Paragraph("(Empty document)", body_style))
    doc.build(story)


def _convert_xlsx_pure_python(src: Path, out_pdf: Path) -> None:
    from openpyxl import load_workbook

    wb = load_workbook(str(src), data_only=True, read_only=True)
    doc = SimpleDocTemplate(
        str(out_pdf),
        pagesize=landscape(A4),
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle("SheetTitle", parent=styles["Heading2"], fontSize=12, spaceAfter=6)
    cell_style = ParagraphStyle("Cell", fontName="Helvetica", fontSize=8, leading=10)
    story = []

    try:
        for idx, ws in enumerate(wb.worksheets):
            if idx > 0:
                story.append(PageBreak())
            story.append(Paragraph(escape(ws.title), title_style))
            rows = []
            max_cols = 0
            for r_i, row in enumerate(ws.iter_rows(values_only=True)):
                if r_i >= 200:
                    break
                vals = ["" if v is None else str(v) for v in row]
                while vals and vals[-1] == "":
                    vals.pop()
                if vals:
                    max_cols = max(max_cols, min(len(vals), 12))
                    rows.append([Paragraph(escape(v[:120]), cell_style) for v in vals[:12]])
            if rows and max_cols > 0:
                # Pad ragged rows
                norm = [r + [""] * (max_cols - len(r)) for r in rows]
                col_w = (landscape(A4)[0] - 24 * mm) / max_cols
                t = Table(norm, colWidths=[col_w] * max_cols, repeatRows=1)
                t.setStyle(
                    TableStyle(
                        [
                            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F1F5F9")),
                            ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("PADDING", (0, 0), (-1, -1), 4),
                        ]
                    )
                )
                story.append(t)
            else:
                story.append(Paragraph("(Empty sheet)", cell_style))
    finally:
        wb.close()

    if not story:
        story.append(Paragraph("(Empty workbook)", cell_style))
    doc.build(story)


def _convert_pptx_pure_python(src: Path, out_pdf: Path) -> None:
    from pptx import Presentation
    from reportlab.pdfgen import canvas as rl_canvas

    prs = Presentation(str(src))
    pw, ph = landscape(A4)
    c = rl_canvas.Canvas(str(out_pdf), pagesize=(pw, ph))

    slide_w = float(prs.slide_width or 1)
    slide_h = float(prs.slide_height or 1)
    margin = 16 * mm
    avail_w = pw - 2 * margin
    avail_h = ph - 2 * margin

    slides = list(prs.slides)
    if not slides:
        c.setFont("Helvetica", 12)
        c.drawString(margin, ph - margin, "(Empty presentation)")
        c.showPage()
        c.save()
        return

    for idx, slide in enumerate(slides, start=1):
        # Light slide border frame
        c.setFillColor(colors.white)
        c.setStrokeColor(colors.HexColor("#E2E8F0"))
        c.roundRect(margin / 2, margin / 2, pw - margin, ph - margin, 4 * mm, fill=1, stroke=1)

        y_cursor = ph - 26 * mm
        found_text = False
        for s_i, shape in enumerate(slide.shapes):
            if getattr(shape, "has_text_frame", False):
                txt = (shape.text_frame.text or "").strip()
                if not txt:
                    continue
                found_text = True
                is_title = s_i == 0
                c.setFillColor(colors.HexColor("#0F172A") if is_title else colors.HexColor("#334155"))
                c.setFont("Helvetica-Bold" if is_title else "Helvetica", 22 if is_title else 13)
                for line in txt.splitlines():
                    for chunk_start in range(0, max(1, len(line)), 88):
                        if y_cursor < 20 * mm:
                            break
                        c.drawString(margin + 6 * mm, y_cursor, line[chunk_start : chunk_start + 88])
                        y_cursor -= (10 * mm if is_title else 7 * mm)
                y_cursor -= 4 * mm
        if not found_text:
            c.setFillColor(colors.HexColor("#64748B"))
            c.setFont("Helvetica", 13)
            c.drawString(margin + 6 * mm, ph / 2, f"Slide {idx}")

        c.setFillColor(colors.HexColor("#94A3B8"))
        c.setFont("Helvetica", 8.5)
        c.drawRightString(pw - margin, 10 * mm, f"Slide {idx} of {len(slides)}")
        c.showPage()

    c.save()


def _convert_text_to_pdf(src: Path, out_pdf: Path) -> None:
    content = src.read_text(encoding="utf-8", errors="replace")
    if not content.strip():
        content = "(Empty file)"
    doc = SimpleDocTemplate(
        str(out_pdf),
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
    )
    style = ParagraphStyle(
        "PlainText",
        fontName="Courier",
        fontSize=9,
        leading=12,
    )
    story = [Preformatted(content, style)]
    doc.build(story)


def _convert_image_to_pdf(src: Path, out_pdf: Path, paper_size: str = "A4", rotation: int = 0) -> None:
    page_w, page_h = PAPER_SIZES_PT.get(paper_size, PAPER_SIZES_PT["A4"])
    margin = 18.0

    with Image.open(src) as raw_img:
        img = ImageOps.exif_transpose(raw_img)
        rot = int(rotation or 0) % 360
        if rot in (90, 180, 270):
            # Pillow rotate rotates counter-clockwise, so negate for intuitive clockwise degrees
            img = img.rotate(-rot, expand=True)
        if img.mode in ("RGBA", "LA", "P"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "P":
                img = img.convert("RGBA")
            mask = img.split()[-1] if img.mode in ("RGBA", "LA") else None
            bg.paste(img, mask=mask)
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")

        img_w, img_h = img.size
        if img_w > img_h * 1.05:
            pw, ph = page_h, page_w
        else:
            pw, ph = page_w, page_h

        avail_w = pw - 2 * margin
        avail_h = ph - 2 * margin
        scale = min(avail_w / img_w, avail_h / img_h)
        draw_w = img_w * scale
        draw_h = img_h * scale
        x0 = (pw - draw_w) / 2
        y0 = (ph - draw_h) / 2

        temp_jpg = out_pdf.with_suffix(".norm.jpg")
        img.save(temp_jpg, format="JPEG", quality=92, optimize=True)

    try:
        pdf = pymupdf.open()
        page = pdf.new_page(width=pw, height=ph)
        rect = pymupdf.Rect(x0, y0, x0 + draw_w, y0 + draw_h)
        page.insert_image(rect, filename=str(temp_jpg))
        pdf.save(str(out_pdf), garbage=3, deflate=True)
        pdf.close()
    finally:
        if temp_jpg.exists():
            temp_jpg.unlink(missing_ok=True)


def convert_to_pdf(src: Path, out_pdf: Path, paper_size: str = "A4", rotation: int = 0) -> int:
    """Convert any supported uploaded file into a PDF and return its page count."""
    ext = src.suffix.lower()
    out_pdf.parent.mkdir(parents=True, exist_ok=True)

    if ext == ".pdf":
        doc = pymupdf.open(str(src))
        if doc.is_encrypted:
            doc.close()
            raise ValueError(f"'{src.name}' is password-protected. Please unlock the PDF before uploading.")
        page_count = doc.page_count
        if page_count <= 0:
            doc.close()
            raise ValueError(f"'{src.name}' contains no pages.")
        rot = int(rotation or 0) % 360
        if rot in (90, 180, 270):
            for p in doc:
                p.set_rotation((p.rotation + rot) % 360)
            doc.save(str(out_pdf), garbage=3, deflate=True)
            doc.close()
            return page_count
        doc.close()
        if src.resolve() != out_pdf.resolve():
            shutil.copy2(src, out_pdf)
        return page_count

    if ext in IMAGE_EXTENSIONS:
        _convert_image_to_pdf(src, out_pdf, paper_size=paper_size, rotation=rotation)
    elif ext in TEXT_EXTENSIONS:
        _convert_text_to_pdf(src, out_pdf)
    elif ext in (OFFICE_WORD_EXTENSIONS | OFFICE_PPT_EXTENSIONS | OFFICE_EXCEL_EXTENSIONS):
        converted = False
        # 1. Prefer LibreOffice headless if installed (fast, pixel-accurate, never pops modals)
        if _find_libreoffice():
            converted = _convert_office_with_libreoffice(src, out_pdf)
        # 2. For modern OOXML (.docx/.xlsx/.pptx), use instant zero-hang pure-Python converter
        #    so uploads complete in <1s without triggering desktop Office activation/recovery popups.
        if not converted and ext in (".docx", ".xlsx", ".pptx"):
            try:
                if ext == ".docx":
                    _convert_docx_pure_python(src, out_pdf)
                elif ext == ".xlsx":
                    _convert_xlsx_pure_python(src, out_pdf)
                elif ext == ".pptx":
                    _convert_pptx_pure_python(src, out_pdf)
                converted = out_pdf.exists() and out_pdf.stat().st_size > 0
            except Exception as py_err:
                logger.warning("Pure-Python Office converter failed for %s: %s", src.name, py_err)
        # 3. Fallback to isolated Office COM with hard timeout (and legacy .doc/.xls/.ppt)
        if not converted:
            converted = _convert_office_with_com_isolated(src, out_pdf, ext)
        if not converted:
            raise RuntimeError(
                f"Could not convert '{src.name}' ({ext}) automatically. "
                "Please export it as PDF or install LibreOffice for legacy Office files."
            )
    else:
        raise ValueError(f"Unsupported file format: {ext}")

    if not out_pdf.exists():
        raise RuntimeError(f"Conversion did not produce a PDF for '{src.name}'.")

    doc = pymupdf.open(str(out_pdf))
    count = doc.page_count
    doc.close()
    if count <= 0:
        raise ValueError(f"'{src.name}' produced an empty PDF.")
    return count


def merge_pdfs(pdf_paths: list[Path], out_path: Path) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    merged = pymupdf.open()
    for path in pdf_paths:
        src = pymupdf.open(str(path))
        merged.insert_pdf(src)
        src.close()
    total_pages = merged.page_count
    merged.save(str(out_path), garbage=3, deflate=True)
    merged.close()
    return total_pages


def render_page_thumbnail(pdf_path: Path, page_index: int, out_png: Path, max_width: int = 380) -> bool:
    if not pdf_path.exists():
        return False
    doc = pymupdf.open(str(pdf_path))
    try:
        if page_index < 0 or page_index >= doc.page_count:
            return False
        page = doc[page_index]
        zoom = max(0.3, min(2.0, max_width / max(page.rect.width, 1.0)))
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
        out_png.parent.mkdir(parents=True, exist_ok=True)
        pix.save(str(out_png))
        return True
    finally:
        doc.close()


def _resolve_target_dims(paper_size: str, orientation: str, sample_rect: pymupdf.Rect, pages_per_sheet: int) -> tuple[float, float]:
    w, h = PAPER_SIZES_PT.get(paper_size, PAPER_SIZES_PT["A4"])
    if orientation == "landscape":
        return max(w, h), min(w, h)
    if orientation == "portrait":
        return min(w, h), max(w, h)
    if pages_per_sheet == 2:
        return max(w, h), min(w, h)
    if sample_rect.width > sample_rect.height * 1.05:
        return max(w, h), min(w, h)
    return min(w, h), max(w, h)


def build_id_card_pdf(
    *,
    source_pdf: Path,
    out_pdf: Path,
    page_range: str = "all",
    paper_size: str = "A4",
    color_mode: str = "bw",
) -> tuple[Path, int]:
    """Place Front + Back ID card pages neatly at CR80 size (85.6mm x 54mm) on one A4 sheet."""
    src = pymupdf.open(str(source_pdf))
    out_doc = pymupdf.open()
    try:
        indices = parse_page_range(page_range, src.page_count)
        pw, ph = PAPER_SIZES_PT.get(paper_size, PAPER_SIZES_PT["A4"])
        pw, ph = min(pw, ph), max(pw, ph)  # Portrait sheet
        # Standard CR80 card size in points (85.6mm x 54mm -> ~242.6pt x 153.1pt)
        card_w = 85.6 * 72.0 / 25.4
        card_h = 54.0 * 72.0 / 25.4
        gap_x = 12.0 * 72.0 / 25.4
        gap_y = 14.0 * 72.0 / 25.4
        top_y = 32.0 * 72.0 / 25.4
        start_x = (pw - (2 * card_w + gap_x)) / 2.0
        use_gray = color_mode == "bw"

        # 2 cards per row, up to 2 rows per sheet (4 faces per A4 sheet)
        for sheet_start in range(0, len(indices), 4):
            sheet_indices = indices[sheet_start : sheet_start + 4]
            page = out_doc.new_page(width=pw, height=ph)

            for slot, idx in enumerate(sheet_indices):
                row = slot // 2
                col = slot % 2
                cx = start_x + col * (card_w + gap_x)
                cy = top_y + row * (card_h + gap_y)
                card_rect = pymupdf.Rect(cx, cy, cx + card_w, cy + card_h)

                sp = src[idx]
                sw = max(sp.rect.width, 1.0)
                sh = max(sp.rect.height, 1.0)
                # Fit neatly inside card slot with 4pt inner padding
                inner = card_rect + (4, 4, -4, -4)
                scale = min(inner.width / sw, inner.height / sh)
                dw, dh = sw * scale, sh * scale
                dx = inner.x0 + (inner.width - dw) / 2.0
                dy = inner.y0 + (inner.height - dh) / 2.0
                dest_rect = pymupdf.Rect(dx, dy, dx + dw, dy + dh)

                if use_gray:
                    pix = sp.get_pixmap(dpi=240, colorspace=pymupdf.csGRAY, alpha=False)
                    page.insert_image(dest_rect, pixmap=pix)
                else:
                    page.show_pdf_page(dest_rect, src, idx, keep_proportion=True)

                # Clean thin cut outline around card slot
                page.draw_rect(card_rect, color=(0.72, 0.72, 0.72), width=0.5, dashes="[3 2] 0")

        out_pdf.parent.mkdir(parents=True, exist_ok=True)
        faces = out_doc.page_count
        out_doc.save(str(out_pdf), garbage=3, deflate=True)
        return out_pdf, faces
    finally:
        src.close()
        out_doc.close()


def build_print_ready_pdf(
    *,
    source_pdf: Path,
    out_pdf: Path,
    page_range: str = "all",
    paper_size: str = "A4",
    orientation: str = "auto",
    pages_per_sheet: int = 1,
    color_mode: str = "bw",
    id_card_mode: bool = False,
) -> tuple[Path, int]:
    if id_card_mode:
        return build_id_card_pdf(
            source_pdf=source_pdf,
            out_pdf=out_pdf,
            page_range=page_range,
            paper_size=paper_size,
            color_mode=color_mode,
        )
    src = pymupdf.open(str(source_pdf))
    out_doc = pymupdf.open()
    try:
        indices = parse_page_range(page_range, src.page_count)
        pages_per_sheet = pages_per_sheet if pages_per_sheet in (1, 2, 4) else 1

        if pages_per_sheet == 1:
            cols, rows = 1, 1
        elif pages_per_sheet == 2:
            cols, rows = 2, 1
        else:
            cols, rows = 2, 2

        margin = 14.0 if pages_per_sheet > 1 else 0.0
        gap = 10.0 if pages_per_sheet > 1 else 0.0
        use_grayscale_raster = color_mode == "bw"

        for chunk_start in range(0, len(indices), pages_per_sheet):
            chunk = indices[chunk_start : chunk_start + pages_per_sheet]
            sample_rect = src[chunk[0]].rect
            target_w, target_h = _resolve_target_dims(paper_size, orientation, sample_rect, pages_per_sheet)
            out_page = out_doc.new_page(width=target_w, height=target_h)

            if pages_per_sheet == 2 and orientation == "portrait":
                grid_cols, grid_rows = 1, 2
            else:
                grid_cols, grid_rows = cols, rows

            cell_w = (target_w - 2 * margin - (grid_cols - 1) * gap) / grid_cols
            cell_h = (target_h - 2 * margin - (grid_rows - 1) * gap) / grid_rows

            for slot, page_idx in enumerate(chunk):
                r = slot // grid_cols
                c = slot % grid_cols
                x0 = margin + c * (cell_w + gap)
                y0 = margin + r * (cell_h + gap)
                cell_rect = pymupdf.Rect(x0, y0, x0 + cell_w, y0 + cell_h)

                sp = src[page_idx]
                sw = max(sp.rect.width, 1.0)
                sh = max(sp.rect.height, 1.0)
                scale = min(cell_w / sw, cell_h / sh)
                dw, dh = sw * scale, sh * scale
                dx = x0 + (cell_w - dw) / 2
                dy = y0 + (cell_h - dh) / 2
                dest_rect = pymupdf.Rect(dx, dy, dx + dw, dy + dh)

                if use_grayscale_raster:
                    dpi = 200 if pages_per_sheet > 1 else 220
                    pix = sp.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY, alpha=False)
                    out_page.insert_image(dest_rect, pixmap=pix)
                else:
                    out_page.show_pdf_page(dest_rect, src, page_idx, keep_proportion=True)

                if pages_per_sheet > 1:
                    out_page.draw_rect(cell_rect, color=(0.86, 0.86, 0.86), width=0.4)

        out_pdf.parent.mkdir(parents=True, exist_ok=True)
        logical_faces = out_doc.page_count
        out_doc.save(str(out_pdf), garbage=3, deflate=True)
        return out_pdf, logical_faces
    finally:
        src.close()
        out_doc.close()


def count_pdf_pages(pdf_path: Path) -> int:
    doc = pymupdf.open(str(pdf_path))
    try:
        return doc.page_count
    finally:
        doc.close()


def build_pages_summary(selected_pages: int, pages_per_sheet: int, sides: str, copies: int) -> dict[str, int]:
    logical = math.ceil(max(1, selected_pages) / (pages_per_sheet if pages_per_sheet in (1, 2, 4) else 1))
    physical = math.ceil(logical / 2) if sides in ("duplex_long", "duplex_short") else logical
    return {
        "logical_sheets_per_copy": logical,
        "physical_sheets_per_copy": physical,
        "total_physical_sheets": physical * max(1, copies),
    }
