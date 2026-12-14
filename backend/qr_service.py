from __future__ import annotations

import io
from urllib.parse import quote

from reportlab.graphics import renderPDF
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas


def build_upi_uri(*, upi_id: str, payee_name: str, amount: float, token_code: str) -> str:
    upi_id = (upi_id or "").strip()
    if not upi_id:
        return ""
    pn = quote((payee_name or "Print Shop").strip())
    tn = quote(f"Print {token_code}")
    amt = f"{max(0.0, float(amount)):.2f}"
    return f"upi://pay?pa={quote(upi_id)}&pn={pn}&am={amt}&cu=INR&tn={tn}"


def generate_qr_svg(data: str, fg: str = "#111827", bg: str = "#FFFFFF") -> str:
    """Pure-Python SVG QR code using ReportLab's QrCodeWidget (zero extra dependencies)."""
    widget = qr.QrCodeWidget(data)
    widget.barLevel = "M"
    # Build matrix directly via ReportLab's QR encoder
    bounds = widget.getBounds()
    w = bounds[2] - bounds[0]
    h = bounds[3] - bounds[1]
    d = Drawing(240, 240, transform=[240 / w, 0, 0, 240 / h, 0, 0])
    d.add(widget)

    from reportlab.graphics import renderSVG

    buf = io.StringIO()
    renderSVG.drawToFile(d, buf)
    svg = buf.getvalue()
    if bg != "#FFFFFF":
        svg = svg.replace('fill="#ffffff"', f'fill="{bg}"')
    if fg != "#000000":
        svg = svg.replace('fill="#000000"', f'fill="{fg}"')
    return svg


def _hex_to_color(hex_str: str, fallback: str = "#1D4ED8"):
    s = (hex_str or "").strip()
    if len(s) == 7 and s.startswith("#"):
        try:
            return colors.HexColor(s)
        except Exception:
            pass
    return colors.HexColor(fallback)


def generate_poster_pdf(
    *,
    url: str,
    shop_name: str,
    tagline: str,
    accent_color: str,
    machine_name: str | None = None,
    machine_subtitle: str | None = None,
    pricing: dict | None = None,
    wifi_ssid: str = "",
    wifi_note: str = "",
    footer_note: str = "",
) -> bytes:
    """Generate a crisp, print-ready A4 counter poster PDF with vector QR code."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    w, h = A4
    accent = _hex_to_color(accent_color)
    dark = colors.HexColor("#141413")
    muted = colors.HexColor("#57534E")
    light_bg = colors.HexColor("#F7F7F5")
    border = colors.HexColor("#E5E5E0")

    # Background canvas
    c.setFillColor(light_bg)
    c.rect(0, 0, w, h, fill=1, stroke=0)

    # Top accent banner
    c.setFillColor(accent)
    c.rect(0, h - 52 * mm, w, 52 * mm, fill=1, stroke=0)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 30)
    c.drawCentredString(w / 2, h - 24 * mm, shop_name[:34])
    c.setFont("Helvetica", 13)
    subtitle = tagline or "Scan • Upload • Print in seconds"
    c.drawCentredString(w / 2, h - 35 * mm, subtitle[:60])

    if machine_name:
        # Pill badge for machine-specific QR
        badge_w = min(w - 40 * mm, max(85 * mm, len(machine_name) * 3.8 * mm))
        c.setFillColor(colors.white)
        c.roundRect((w - badge_w) / 2, h - 61 * mm, badge_w, 16 * mm, 8 * mm, fill=1, stroke=0)
        c.setStrokeColor(accent)
        c.setLineWidth(1.2)
        c.roundRect((w - badge_w) / 2, h - 61 * mm, badge_w, 16 * mm, 8 * mm, fill=0, stroke=1)
        c.setFillColor(accent)
        c.setFont("Helvetica-Bold", 13)
        c.drawCentredString(w / 2, h - 55.2 * mm, machine_name[:38])
        y_top = h - 71 * mm
    else:
        y_top = h - 62 * mm

    # Central white QR card
    card_w = 148 * mm
    card_h = 138 * mm
    card_x = (w - card_w) / 2
    card_y = y_top - card_h
    c.setFillColor(colors.white)
    c.setStrokeColor(border)
    c.setLineWidth(1)
    c.roundRect(card_x, card_y, card_w, card_h, 6 * mm, fill=1, stroke=1)

    # Headline inside card
    c.setFillColor(dark)
    c.setFont("Helvetica-Bold", 18)
    c.drawCentredString(w / 2, card_y + card_h - 14 * mm, "SCAN TO PRINT INSTANTLY")
    c.setFillColor(muted)
    c.setFont("Helvetica", 10.5)
    sub_hint = machine_subtitle if machine_subtitle else "No app install • No login required"
    c.drawCentredString(w / 2, card_y + card_h - 21 * mm, sub_hint[:62])

    # Vector QR code
    qr_size = 92 * mm
    widget = qr.QrCodeWidget(url)
    widget.barLevel = "M"
    bounds = widget.getBounds()
    bw = bounds[2] - bounds[0]
    bh = bounds[3] - bounds[1]
    d = Drawing(qr_size, qr_size, transform=[qr_size / bw, 0, 0, qr_size / bh, 0, 0])
    d.add(widget)
    renderPDF.draw(d, c, (w - qr_size) / 2, card_y + 18 * mm)

    c.setFillColor(muted)
    c.setFont("Helvetica", 9)
    c.drawCentredString(w / 2, card_y + 9 * mm, url[:66])

    # 3-Step strip
    steps_y = card_y - 32 * mm
    steps = [
        ("1", "Scan QR", "Open in your camera"),
        ("2", "Upload & Set", "PDF, photo, Word, Excel"),
        ("3", "Pay & Collect", "Instant token status"),
    ]
    col_w = 54 * mm
    start_x = (w - (col_w * 3 + 12 * mm)) / 2
    for i, (num, title, desc) in enumerate(steps):
        sx = start_x + i * (col_w + 6 * mm)
        c.setFillColor(colors.white)
        c.setStrokeColor(border)
        c.roundRect(sx, steps_y, col_w, 24 * mm, 3 * mm, fill=1, stroke=1)
        c.setFillColor(accent)
        c.circle(sx + 9 * mm, steps_y + 12 * mm, 5 * mm, fill=1, stroke=0)
        c.setFillColor(colors.white)
        c.setFont("Helvetica-Bold", 11)
        c.drawCentredString(sx + 9 * mm, steps_y + 10.2 * mm, num)
        c.setFillColor(dark)
        c.setFont("Helvetica-Bold", 10.5)
        c.drawString(sx + 17 * mm, steps_y + 13.5 * mm, title)
        c.setFillColor(muted)
        c.setFont("Helvetica", 8)
        c.drawString(sx + 17 * mm, steps_y + 8 * mm, desc)

    # Price bar
    cur_y = steps_y - 20 * mm
    if pricing:
        sym = pricing.get("currency_symbol", "₹")
        # Avoid missing glyph box for ₹ in Helvetica by using Rs. on PDF posters
        pdf_sym = "Rs." if sym == "₹" else sym
        bw_s = pricing.get("bw_single", 2)
        bw_d = pricing.get("bw_duplex", 3)
        co_s = pricing.get("color_single", 10)
        co_d = pricing.get("color_duplex", 16)
        c.setFillColor(colors.white)
        c.setStrokeColor(border)
        c.roundRect(22 * mm, cur_y, w - 44 * mm, 13 * mm, 3 * mm, fill=1, stroke=1)
        c.setFillColor(dark)
        c.setFont("Helvetica-Bold", 9.5)
        price_line = (
            f"B&W Single: {pdf_sym}{bw_s:g}   |   B&W Double: {pdf_sym}{bw_d:g}   |   "
            f"Color Single: {pdf_sym}{co_s:g}   |   Color Double: {pdf_sym}{co_d:g}"
        )
        c.drawCentredString(w / 2, cur_y + 4.8 * mm, price_line)
        cur_y -= 10 * mm

    # Wi-Fi hint & footer
    if wifi_ssid:
        c.setFillColor(accent)
        c.setFont("Helvetica-Bold", 10)
        c.drawCentredString(w / 2, cur_y, f"Wi-Fi: {wifi_ssid}")
        cur_y -= 5.5 * mm
    if wifi_note:
        c.setFillColor(muted)
        c.setFont("Helvetica", 8.5)
        c.drawCentredString(w / 2, cur_y, wifi_note[:80])

    c.setFillColor(muted)
    c.setFont("Helvetica", 8)
    c.drawCentredString(
        w / 2,
        12 * mm,
        (footer_note or "Files are automatically deleted after printing for your privacy.")[:95],
    )

    c.showPage()
    c.save()
    return buf.getvalue()
