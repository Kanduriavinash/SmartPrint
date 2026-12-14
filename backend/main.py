from __future__ import annotations

import asyncio
import csv
import io
import json
import logging
import re
import secrets
import shutil
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from . import auth, cleanup, database, doc_service, pricing, printer_service, qr_service
from .config import (
    ALLOWED_EXTENSIONS,
    FRONTEND_DIST,
    PREVIEWS_DIR,
    SERVER_PORT,
    SIMULATED_DIR,
    UPLOADS_DIR,
    default_base_url,
    detect_lan_ip,
    ensure_directories,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("smartprint.api")


# ---------------------------------------------------------------------------
# WebSocket Connection Manager
# ---------------------------------------------------------------------------
class ConnectionHub:
    def __init__(self) -> None:
        self.admin_sockets: set[WebSocket] = set()
        self.job_sockets: dict[str, set[WebSocket]] = {}

    async def connect_admin(self, ws: WebSocket) -> None:
        await ws.accept()
        self.admin_sockets.add(ws)

    def disconnect_admin(self, ws: WebSocket) -> None:
        self.admin_sockets.discard(ws)

    async def connect_job(self, token_code: str, ws: WebSocket) -> None:
        await ws.accept()
        key = token_code.upper()
        self.job_sockets.setdefault(key, set()).add(ws)

    def disconnect_job(self, token_code: str, ws: WebSocket) -> None:
        key = token_code.upper()
        if key in self.job_sockets:
            self.job_sockets[key].discard(ws)
            if not self.job_sockets[key]:
                del self.job_sockets[key]

    async def broadcast_admin(self, event: str, payload: dict[str, Any]) -> None:
        msg = json.dumps({"event": event, "data": payload})
        dead: list[WebSocket] = []
        for ws in list(self.admin_sockets):
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.admin_sockets.discard(ws)

    async def broadcast_job(self, token_code: str, event: str, payload: dict[str, Any]) -> None:
        key = token_code.upper()
        sockets = list(self.job_sockets.get(key, set()))
        if not sockets:
            return
        msg = json.dumps({"event": event, "data": payload})
        dead: list[WebSocket] = []
        for ws in sockets:
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect_job(key, ws)


hub = ConnectionHub()
_cleanup_task: asyncio.Task | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _cleanup_task
    ensure_directories()
    database.init_db()
    _cleanup_task = asyncio.create_task(cleanup.cleanup_loop())
    logger.info("SmartPrint server started. LAN URL: %s", default_base_url())
    try:
        yield
    finally:
        if _cleanup_task:
            _cleanup_task.cancel()


app = FastAPI(title="SmartPrint API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _slugify(value: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (value or "machine").lower()).strip("-")
    return s[:48] or f"machine-{secrets.token_hex(3)}"


def _ensure_unique_slug(desired: str, exclude_id: int | None = None) -> str:
    base = _slugify(desired)
    candidate = base
    n = 2
    with database.get_conn() as conn:
        while True:
            if exclude_id is None:
                row = conn.execute("SELECT id FROM machines WHERE slug = ?", (candidate,)).fetchone()
            else:
                row = conn.execute(
                    "SELECT id FROM machines WHERE slug = ? AND id != ?", (candidate, exclude_id)
                ).fetchone()
            if not row:
                return candidate
            candidate = f"{base}-{n}"
            n += 1


def _get_machine_by_id(machine_id: int) -> dict[str, Any]:
    with database.get_conn() as conn:
        row = conn.execute("SELECT * FROM machines WHERE id = ?", (machine_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Machine not found.")
    return database.row_to_machine(row)


def _get_job_row(job_id: int):
    with database.get_conn() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Print job not found.")
    return row


def _public_machine_view(m: dict[str, Any], queue_count: int = 0) -> dict[str, Any]:
    return {
        "id": m["id"],
        "slug": m["slug"],
        "name": m["name"],
        "description": m["description"],
        "location_label": m["location_label"],
        "mode": m["mode"],
        "status": m["status"],
        "is_enabled": m["is_enabled"],
        "supports_bw": m["supports_bw"],
        "supports_color": m["supports_color"],
        "supports_duplex": m["supports_duplex"],
        "paper_sizes": m["paper_sizes"],
        "max_copies": m["max_copies"],
        "speed_label": m["speed_label"],
        "accent_color": m["accent_color"],
        "price_override": m["price_override"],
        "queue_count": queue_count,
    }


def _enrich_job(job: dict[str, Any]) -> dict[str, Any]:
    with database.get_conn() as conn:
        mrow = conn.execute(
            "SELECT id, slug, name, mode, status, system_printer_name, accent_color FROM machines WHERE id = ?",
            (job["machine_id"],),
        ).fetchone()
    if mrow:
        job["machine"] = dict(mrow)
    else:
        job["machine"] = {
            "id": job["machine_id"],
            "name": job.get("original_machine_name", "Machine"),
            "mode": "simulator",
            "status": "offline",
        }
    return job


def _public_job_view(job_row) -> dict[str, Any]:
    j = _enrich_job(database.row_to_job(job_row, include_files=True))
    settings = database.get_all_settings()
    upi_uri = ""
    if settings.get("payment_upi_enabled") and settings.get("upi_id") and j["payment_status"] != "paid":
        upi_uri = qr_service.build_upi_uri(
            upi_id=settings["upi_id"],
            payee_name=settings.get("upi_payee_name") or settings.get("shop_name", "SmartPrint"),
            amount=float(j["total_price"]),
            token_code=j["token_code"],
        )
    j["upi_uri"] = upi_uri
    j["upi_id"] = settings.get("upi_id", "") if settings.get("payment_upi_enabled") else ""
    j["upi_payee_name"] = settings.get("upi_payee_name", settings.get("shop_name", "SmartPrint"))
    j["payment_cash_enabled"] = bool(settings.get("payment_cash_enabled", True))
    j["payment_upi_enabled"] = bool(settings.get("payment_upi_enabled", True))
    j["require_payment_before_print"] = bool(settings.get("require_payment_before_print", False))
    # Do not expose raw phone or Windows printer driver internals on public token page
    if "machine" in j and isinstance(j["machine"], dict):
        j["machine"].pop("system_printer_name", None)
    return j


async def _notify_job_update(job_id: int, event: str = "job_updated") -> dict[str, Any]:
    row = _get_job_row(job_id)
    admin_payload = _enrich_job(database.row_to_job(row, include_files=True))
    public_payload = _public_job_view(row)
    await hub.broadcast_admin(event, admin_payload)
    await hub.broadcast_job(row["token_code"], event, public_payload)
    return admin_payload


def _dispatch_print_sync(job_id: int) -> dict[str, Any]:
    """Execute actual printing (Simulator or native Windows GDI) synchronously in a worker thread."""
    row = _get_job_row(job_id)
    if row["files_purged"]:
        raise RuntimeError("Uploaded files for this job were already deleted for privacy.")
    merged_pdf = Path(row["merged_pdf_path"]) if row["merged_pdf_path"] else None
    if not merged_pdf or not merged_pdf.exists():
        raise RuntimeError("Source PDF file is missing on disk.")

    machine = _get_machine_by_id(row["machine_id"])
    ready_pdf_path = PREVIEWS_DIR / f"job_{job_id}" / "print_ready.pdf"

    # Build imposed, grayscale-normalized PDF matching customer choices
    doc_service.build_print_ready_pdf(
        source_pdf=merged_pdf,
        out_pdf=ready_pdf_path,
        page_range=row["page_range"],
        paper_size=row["paper_size"],
        orientation=row["orientation"],
        pages_per_sheet=int(row["pages_per_sheet"]),
        color_mode=row["color_mode"],
        id_card_mode=bool(row["id_card_mode"]) if "id_card_mode" in row.keys() else False,
    )

    sim_path_str = row["simulated_output_path"] or ""
    if machine["mode"] == "windows" and machine["system_printer_name"]:
        result = printer_service.print_pdf_to_windows_printer(
            pdf_path=ready_pdf_path,
            printer_name=machine["system_printer_name"],
            doc_title=f"{row['token_code']} - {row['customer_name'] or 'Customer'}",
            copies=int(row["copies"]),
            color_mode=row["color_mode"],
            sides=row["sides"],
            paper_size=row["paper_size"],
        )
    else:
        sim_out = printer_service.simulate_print_job(
            print_ready_pdf=ready_pdf_path,
            token_code=row["token_code"],
            machine_name=machine["name"],
            copies=int(row["copies"]),
            color_mode=row["color_mode"],
            sides=row["sides"],
            paper_size=row["paper_size"],
        )
        sim_path_str = str(sim_out)
        result = {
            "mode": "simulator",
            "output_file": sim_out.name,
            "copies": int(row["copies"]),
        }

    now = database.utc_now_iso()
    with database.get_conn() as conn:
        conn.execute(
            """
            UPDATE jobs
            SET status = 'printed',
                print_ready_pdf_path = ?,
                simulated_output_path = ?,
                printed_at = ?,
                error_message = '',
                print_attempts = print_attempts + 1,
                updated_at = ?
            WHERE id = ?
            """,
            (str(ready_pdf_path), sim_path_str, now, now, job_id),
        )
        conn.commit()
    return result


async def _execute_print_job(job_id: int) -> dict[str, Any]:
    now = database.utc_now_iso()
    with database.get_conn() as conn:
        conn.execute(
            "UPDATE jobs SET status = 'printing', error_message = '', updated_at = ? WHERE id = ?",
            (now, job_id),
        )
        conn.commit()
    await _notify_job_update(job_id, "job_updated")

    try:
        res = await asyncio.to_thread(_dispatch_print_sync, job_id)
        updated = await _notify_job_update(job_id, "job_updated")
        return {"ok": True, "dispatch": res, "job": updated}
    except Exception as exc:
        logger.exception("Print dispatch failed for job %s", job_id)
        with database.get_conn() as conn:
            conn.execute(
                """
                UPDATE jobs
                SET status = 'failed',
                    error_message = ?,
                    print_attempts = print_attempts + 1,
                    updated_at = ?
                WHERE id = ?
                """,
                (str(exc), database.utc_now_iso(), job_id),
            )
            conn.commit()
        updated = await _notify_job_update(job_id, "job_updated")
        raise HTTPException(status_code=500, detail=str(exc))


# ---------------------------------------------------------------------------
# Request Models
# ---------------------------------------------------------------------------
class LoginRequest(BaseModel):
    pin: str


class PinChangeRequest(BaseModel):
    current_pin: str
    new_pin: str = Field(..., min_length=4, max_length=12)


class EstimateRequest(BaseModel):
    machine_id: int
    selected_pages: int = Field(..., ge=1, le=5000)
    color_mode: str = "bw"
    sides: str = "single"
    paper_size: str = "A4"
    pages_per_sheet: int = 1
    copies: int = Field(1, ge=1, le=500)
    addon_ids: list[int] = Field(default_factory=list)


class ReportPaidRequest(BaseModel):
    payment_ref: str = ""
    payment_method: str = "upi"


class ApprovePrintRequest(BaseModel):
    mark_paid: bool = False
    payment_method: str = "cash"
    payment_ref: str = ""


class PaymentUpdateRequest(BaseModel):
    payment_status: str  # unpaid, reported_paid, paid, refunded
    payment_method: str = "cash"
    payment_ref: str = ""


class JobStatusRequest(BaseModel):
    status: str  # held, rejected, collected, pending, printed
    reason: str = ""


class ReassignRequest(BaseModel):
    machine_id: int


class MachinePayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    slug: str | None = None
    description: str = ""
    location_label: str = ""
    system_printer_name: str = ""
    mode: str = "simulator"  # 'windows' | 'simulator'
    status: str = "online"   # 'online' | 'busy' | 'maintenance' | 'offline'
    is_enabled: bool = True
    supports_bw: bool = True
    supports_color: bool = True
    supports_duplex: bool = True
    paper_sizes: list[str] = Field(default_factory=lambda: ["A4"])
    max_copies: int = Field(50, ge=1, le=999)
    speed_label: str = "Fast"
    accent_color: str = "#1D4ED8"
    price_override: dict[str, Any] = Field(default_factory=dict)
    auto_approve: bool = False
    sort_order: int = 0


class AddonPayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    description: str = ""
    price: float = Field(..., ge=0)
    pricing_type: str = "per_copy"  # 'per_copy' | 'per_job'
    is_enabled: bool = True
    sort_order: int = 0


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health():
    return {"status": "ok", "lan_ip": detect_lan_ip(), "port": SERVER_PORT}


# ---------------------------------------------------------------------------
# Public Customer APIs (No Login)
# ---------------------------------------------------------------------------
@app.get("/api/public/config")
def get_public_config():
    settings = database.get_public_settings()
    with database.get_conn() as conn:
        mrows = conn.execute(
            "SELECT * FROM machines WHERE is_enabled = 1 ORDER BY sort_order, id"
        ).fetchall()
        arows = conn.execute(
            "SELECT * FROM addons WHERE is_enabled = 1 ORDER BY sort_order, id"
        ).fetchall()
        qrows = conn.execute(
            """
            SELECT machine_id, COUNT(*) AS cnt
            FROM jobs
            WHERE status IN ('pending', 'approved', 'printing')
            GROUP BY machine_id
            """
        ).fetchall()
    queue_map = {r["machine_id"]: r["cnt"] for r in qrows}
    machines = [_public_machine_view(database.row_to_machine(r), queue_map.get(r["id"], 0)) for r in mrows]
    addons = [database.row_to_addon(r) for r in arows]
    return {
        "settings": settings,
        "machines": machines,
        "addons": addons,
    }


@app.post("/api/public/estimate")
def estimate_price(req: EstimateRequest):
    settings = database.get_all_settings()
    machine = _get_machine_by_id(req.machine_id)
    with database.get_conn() as conn:
        if req.addon_ids:
            placeholders = ",".join("?" for _ in req.addon_ids)
            arows = conn.execute(
                f"SELECT * FROM addons WHERE is_enabled = 1 AND id IN ({placeholders})",
                tuple(req.addon_ids),
            ).fetchall()
            addons = [database.row_to_addon(r) for r in arows]
        else:
            addons = []

    calc = pricing.calculate_job_price(
        selected_pages=req.selected_pages,
        color_mode="color" if (req.color_mode == "color" and machine["supports_color"]) else "bw",
        sides=req.sides if machine["supports_duplex"] else "single",
        paper_size=req.paper_size,
        pages_per_sheet=req.pages_per_sheet,
        copies=req.copies,
        addons=addons,
        base_pricing=settings.get("pricing", database.DEFAULT_PRICING),
        machine_override=machine.get("price_override", {}),
    )
    return calc


@app.post("/api/public/jobs")
async def create_print_job(
    files: list[UploadFile] = File(...),
    options_json: str = Form(...),
):
    if not files:
        raise HTTPException(status_code=400, detail="Please upload at least one file.")

    try:
        opts = json.loads(options_json)
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid job options JSON.")

    settings = database.get_all_settings()
    if settings.get("counter_code_enabled"):
        expected_code = str(settings.get("counter_code", "")).strip()
        supplied_code = str(opts.get("counter_code") or "").strip()
        if not expected_code or supplied_code != expected_code:
            raise HTTPException(
                status_code=403,
                detail="Wrong or missing 4-digit Shop Counter Code. Check the screen at the shop counter.",
            )

    max_files = int(settings.get("max_files_per_job", 10))
    if len(files) > max_files:
        raise HTTPException(status_code=400, detail=f"Maximum {max_files} files allowed per order.")

    machine_id = int(opts.get("machine_id", 0) or 0)
    machine = _get_machine_by_id(machine_id)
    if not machine["is_enabled"] or machine["status"] in ("offline", "maintenance"):
        raise HTTPException(status_code=400, detail=f"'{machine['name']}' is currently unavailable.")

    allowed_exts = {e.lower() for e in settings.get("allowed_extensions", list(ALLOWED_EXTENSIONS))}
    max_size_bytes = int(settings.get("max_file_size_mb", 40)) * 1024 * 1024

    color_mode = (opts.get("color_mode") or "bw").lower()
    if color_mode == "color" and not machine["supports_color"]:
        raise HTTPException(status_code=400, detail=f"{machine['name']} supports Black & White only.")
    if color_mode not in ("bw", "color"):
        color_mode = "bw"

    sides = (opts.get("sides") or "single").lower()
    if sides not in ("single", "duplex_long", "duplex_short"):
        sides = "single"
    if sides != "single" and not machine["supports_duplex"]:
        sides = "single"

    paper_size = opts.get("paper_size") or "A4"
    if machine["paper_sizes"] and paper_size not in machine["paper_sizes"]:
        paper_size = machine["paper_sizes"][0]

    orientation = (opts.get("orientation") or "auto").lower()
    if orientation not in ("auto", "portrait", "landscape"):
        orientation = "auto"

    try:
        pages_per_sheet = int(opts.get("pages_per_sheet", 1))
    except (ValueError, TypeError):
        pages_per_sheet = 1
    if pages_per_sheet not in (1, 2, 4):
        pages_per_sheet = 1

    try:
        copies = int(opts.get("copies", 1))
    except (ValueError, TypeError):
        copies = 1
    max_copies = min(int(settings.get("max_copies", 50)), int(machine.get("max_copies", 50)))
    copies = max(1, min(copies, max_copies))

    page_range = (opts.get("page_range") or "all").strip()
    customer_name = (opts.get("customer_name") or "").strip()[:60]
    customer_phone = (opts.get("customer_phone") or "").strip()[:24]
    customer_note = (opts.get("customer_note") or "").strip()[:300]
    payment_method = (opts.get("payment_method") or "cash").lower()
    if payment_method not in ("cash", "upi"):
        payment_method = "cash"
    id_card_mode = bool(opts.get("id_card_mode", False))
    if id_card_mode:
        # CR80 ID cards Front+Back print neatly single-sided on one A4 sheet
        sides = "single"
        orientation = "portrait"
        pages_per_sheet = 2
        if paper_size not in ("A4", "Letter"):
            paper_size = "A4"

    raw_rotations = opts.get("rotations") or {}
    if not isinstance(raw_rotations, dict):
        raw_rotations = {}

    addon_ids = [int(x) for x in (opts.get("addon_ids") or []) if str(x).isdigit()]

    # Stage uploads & convert BEFORE allocating a token or inserting a DB row,
    # so failed/invalid uploads never burn token numbers or leave 0-page ghost jobs.
    stage_id = secrets.token_hex(8)
    stage_upload_dir = UPLOADS_DIR / f"stage_{stage_id}"
    stage_preview_dir = PREVIEWS_DIR / f"stage_{stage_id}"
    stage_upload_dir.mkdir(parents=True, exist_ok=True)
    stage_preview_dir.mkdir(parents=True, exist_ok=True)

    job_upload_dir: Path | None = None
    job_preview_dir: Path | None = None
    job_id: int | None = None

    try:
        saved_records: list[dict[str, Any]] = []
        converted_pdfs: list[Path] = []

        for idx, upload in enumerate(files):
            safe_name = doc_service.sanitize_filename(upload.filename or f"file_{idx + 1}")
            ext = Path(safe_name).suffix.lower()
            if ext not in allowed_exts:
                raise HTTPException(
                    status_code=400,
                    detail=f"File type '{ext or 'unknown'}' is not allowed. Supported: {', '.join(sorted(allowed_exts))}",
                )

            data = await upload.read()
            if not data:
                raise HTTPException(status_code=400, detail=f"File '{safe_name}' is empty.")
            if len(data) > max_size_bytes:
                raise HTTPException(
                    status_code=400,
                    detail=f"File '{safe_name}' exceeds {settings.get('max_file_size_mb', 40)} MB limit.",
                )

            raw_path = stage_upload_dir / f"{idx:02d}_{safe_name}"
            raw_path.write_bytes(data)

            rot = int(raw_rotations.get(str(idx), raw_rotations.get(idx, 0)) or 0)
            pdf_path = stage_preview_dir / f"part_{idx:02d}.pdf"
            page_count = await asyncio.to_thread(doc_service.convert_to_pdf, raw_path, pdf_path, paper_size, rot)
            converted_pdfs.append(pdf_path)
            saved_records.append(
                {
                    "original_name": safe_name,
                    "raw_name": raw_path.name,
                    "pdf_name": pdf_path.name,
                    "mime_type": upload.content_type or "",
                    "ext": ext,
                    "file_size": len(data),
                    "page_count": page_count,
                    "sort_order": idx,
                }
            )

        stage_merged_pdf = stage_preview_dir / "merged.pdf"
        total_pages = await asyncio.to_thread(doc_service.merge_pdfs, converted_pdfs, stage_merged_pdf)

        max_pages = int(settings.get("max_pages_per_job", 300))
        if total_pages > max_pages:
            raise HTTPException(
                status_code=400,
                detail=f"Total document pages ({total_pages}) exceed the shop limit ({max_pages} pages).",
            )

        # Validate page range
        try:
            selected_indices = doc_service.parse_page_range(page_range, total_pages)
        except ValueError as ve:
            raise HTTPException(status_code=400, detail=str(ve))

        selected_pages = len(selected_indices)

        # Render thumbnails for first 8 pages (fast preview)
        preview_count = min(total_pages, 8)
        for p_idx in range(preview_count):
            thumb_path = stage_preview_dir / f"thumb_{p_idx}.png"
            await asyncio.to_thread(doc_service.render_page_thumbnail, stage_merged_pdf, p_idx, thumb_path, 380)

        # In ID card mode, cap to 4 faces (max 2 cards on 1 sheet)
        if id_card_mode and selected_pages > 4:
            raise HTTPException(
                status_code=400,
                detail="ID Card mode supports up to 4 pages (front + back) per sheet.",
            )

        # Fetch enabled add-ons
        with database.get_conn() as conn:
            if addon_ids:
                ph = ",".join("?" for _ in addon_ids)
                arows = conn.execute(
                    f"SELECT * FROM addons WHERE is_enabled = 1 AND id IN ({ph})",
                    tuple(addon_ids),
                ).fetchall()
                addons = [database.row_to_addon(r) for r in arows]
            else:
                addons = []

        price_res = pricing.calculate_job_price(
            selected_pages=selected_pages,
            color_mode=color_mode,
            sides=sides,
            paper_size=paper_size,
            pages_per_sheet=4 if id_card_mode else pages_per_sheet,
            copies=copies,
            addons=addons,
            base_pricing=settings.get("pricing", database.DEFAULT_PRICING),
            machine_override=machine.get("price_override", {}),
        )

        # Everything validated & converted cleanly — now allocate token & insert atomically!
        token_code = database.allocate_token_code()
        now = database.utc_now_iso()
        with database.get_conn() as conn:
            cur = conn.execute(
                """
                INSERT INTO jobs (
                    token_code, machine_id, original_machine_name,
                    customer_name, customer_phone, customer_note,
                    status, payment_status, payment_method,
                    color_mode, sides, paper_size, orientation,
                    pages_per_sheet, page_range, copies,
                    addon_ids_json, addons_snapshot_json,
                    source_pages, selected_pages,
                    logical_sheets_per_copy, physical_sheets_per_copy, total_physical_sheets,
                    subtotal_print, discount_amount, discount_percent,
                    addons_total, total_price, currency_symbol, pricing_breakdown_json,
                    preview_count, id_card_mode, rotations_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 'unpaid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    token_code,
                    machine["id"],
                    machine["name"],
                    customer_name,
                    customer_phone,
                    customer_note,
                    payment_method,
                    color_mode,
                    sides,
                    paper_size,
                    orientation,
                    pages_per_sheet,
                    page_range,
                    copies,
                    json.dumps(addon_ids),
                    json.dumps(price_res["addons_snapshot"]),
                    total_pages,
                    selected_pages,
                    price_res["logical_sheets_per_copy"],
                    price_res["physical_sheets_per_copy"],
                    price_res["total_physical_sheets"],
                    price_res["subtotal_print"],
                    price_res["discount_amount"],
                    price_res["discount_percent"],
                    price_res["addons_total"],
                    price_res["total_price"],
                    price_res["currency_symbol"],
                    json.dumps(price_res["breakdown"]),
                    preview_count,
                    int(id_card_mode),
                    json.dumps(raw_rotations),
                    now,
                    now,
                ),
            )
            job_id = int(cur.lastrowid)
            conn.commit()

        job_upload_dir = UPLOADS_DIR / f"job_{job_id}"
        job_preview_dir = PREVIEWS_DIR / f"job_{job_id}"
        stage_upload_dir.rename(job_upload_dir)
        stage_preview_dir.rename(job_preview_dir)
        merged_pdf_path = job_preview_dir / "merged.pdf"

        with database.get_conn() as conn:
            for rec in saved_records:
                conn.execute(
                    """
                    INSERT INTO job_files (
                        job_id, original_name, stored_path, converted_pdf_path,
                        mime_type, ext, file_size, page_count, sort_order
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        job_id,
                        rec["original_name"],
                        str(job_upload_dir / rec["raw_name"]),
                        str(job_preview_dir / rec["pdf_name"]),
                        rec["mime_type"],
                        rec["ext"],
                        rec["file_size"],
                        rec["page_count"],
                        rec["sort_order"],
                    ),
                )
            conn.execute(
                "UPDATE jobs SET merged_pdf_path = ?, updated_at = ? WHERE id = ?",
                (str(merged_pdf_path), database.utc_now_iso(), job_id),
            )
            conn.commit()
    except HTTPException:
        shutil.rmtree(stage_upload_dir, ignore_errors=True)
        shutil.rmtree(stage_preview_dir, ignore_errors=True)
        if job_upload_dir:
            shutil.rmtree(job_upload_dir, ignore_errors=True)
        if job_preview_dir:
            shutil.rmtree(job_preview_dir, ignore_errors=True)
        if job_id is not None:
            with database.get_conn() as conn:
                conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
                conn.commit()
        raise
    except Exception as exc:
        logger.exception("Failed creating job")
        shutil.rmtree(stage_upload_dir, ignore_errors=True)
        shutil.rmtree(stage_preview_dir, ignore_errors=True)
        if job_upload_dir:
            shutil.rmtree(job_upload_dir, ignore_errors=True)
        if job_preview_dir:
            shutil.rmtree(job_preview_dir, ignore_errors=True)
        if job_id is not None:
            with database.get_conn() as conn:
                conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
                conn.commit()
        raise HTTPException(status_code=400, detail=str(exc))

    await _notify_job_update(job_id, "job_created")

    # Optional auto-approve (only if BOTH global & machine permit AND payment isn't required first)
    if (
        settings.get("auto_approve_enabled")
        and machine.get("auto_approve")
        and not settings.get("require_payment_before_print")
    ):
        try:
            await _execute_print_job(job_id)
        except HTTPException:
            # Job already marked failed and notified via WS
            pass

    row = _get_job_row(job_id)
    return _public_job_view(row)


@app.get("/api/public/jobs/{token_code}")
def get_public_job(token_code: str):
    with database.get_conn() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE UPPER(token_code) = UPPER(?)", (token_code,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Order token not found.")
    return _public_job_view(row)


@app.post("/api/public/jobs/{token_code}/report-paid")
async def report_job_paid(token_code: str, req: ReportPaidRequest):
    with database.get_conn() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE UPPER(token_code) = UPPER(?)", (token_code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Order token not found.")
        if row["payment_status"] == "paid":
            return _public_job_view(row)
        conn.execute(
            """
            UPDATE jobs
            SET payment_status = 'reported_paid',
                payment_method = ?,
                payment_ref = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (req.payment_method if req.payment_method in ("upi", "cash") else "upi", req.payment_ref.strip()[:80], database.utc_now_iso(), row["id"]),
        )
        conn.commit()
    await _notify_job_update(row["id"], "payment_reported")
    return _public_job_view(_get_job_row(row["id"]))


@app.post("/api/public/jobs/{token_code}/cancel")
async def cancel_public_job(token_code: str):
    with database.get_conn() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE UPPER(token_code) = UPPER(?)", (token_code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Order token not found.")
        if row["status"] != "pending":
            raise HTTPException(status_code=400, detail="Only pending orders can be cancelled.")
        conn.execute(
            "UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE id = ?",
            (database.utc_now_iso(), row["id"]),
        )
        conn.commit()
    await _notify_job_update(row["id"], "job_updated")
    return _public_job_view(_get_job_row(row["id"]))


@app.get("/api/public/jobs/{token_code}/thumbnails/{page_idx}")
def get_job_thumbnail(token_code: str, page_idx: int):
    with database.get_conn() as conn:
        row = conn.execute("SELECT id, files_purged FROM jobs WHERE UPPER(token_code) = UPPER(?)", (token_code,)).fetchone()
    if not row or row["files_purged"]:
        raise HTTPException(status_code=404, detail="Preview not available.")
    thumb_path = PREVIEWS_DIR / f"job_{row['id']}" / f"thumb_{page_idx}.png"
    if not thumb_path.exists():
        raise HTTPException(status_code=404, detail="Thumbnail not found.")
    return FileResponse(str(thumb_path), media_type="image/png")


@app.get("/api/public/jobs/{token_code}/preview-pdf")
def get_public_preview_pdf(token_code: str):
    with database.get_conn() as conn:
        row = conn.execute(
            "SELECT merged_pdf_path, files_purged, token_code FROM jobs WHERE UPPER(token_code) = UPPER(?)",
            (token_code,),
        ).fetchone()
    if not row or row["files_purged"] or not row["merged_pdf_path"]:
        raise HTTPException(status_code=404, detail="Preview PDF not available.")
    p = Path(row["merged_pdf_path"])
    if not p.exists():
        raise HTTPException(status_code=404, detail="Preview PDF missing.")
    return FileResponse(str(p), media_type="application/pdf", filename=f"{row['token_code']}_preview.pdf")


# ---------------------------------------------------------------------------
# WebSockets
# ---------------------------------------------------------------------------
@app.websocket("/ws/job/{token_code}")
async def ws_job_status(ws: WebSocket, token_code: str):
    await hub.connect_job(token_code, ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.disconnect_job(token_code, ws)
    except Exception:
        hub.disconnect_job(token_code, ws)


@app.websocket("/ws/admin")
async def ws_admin(ws: WebSocket, token: str = Query(default="")):
    if not auth.validate_session_token(token):
        await ws.close(code=4401)
        return
    await hub.connect_admin(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.disconnect_admin(ws)
    except Exception:
        hub.disconnect_admin(ws)


# ---------------------------------------------------------------------------
# Admin Auth APIs
# ---------------------------------------------------------------------------
@app.post("/api/admin/login")
def admin_login(req: LoginRequest):
    stored_hash = database.get_setting("owner_pin_hash", "")
    if not auth.verify_pin(req.pin.strip(), stored_hash):
        raise HTTPException(status_code=401, detail="Incorrect owner PIN.")
    session = auth.create_session()
    return {
        "token": session["token"],
        "expires_at": session["expires_at"],
        "default_pin_active": bool(database.get_setting("default_pin_active", False)),
    }


@app.post("/api/admin/logout")
def admin_logout(token: str = Depends(auth.require_admin)):
    auth.revoke_session(token)
    return {"ok": True}


@app.get("/api/admin/me")
def admin_me(_token: str = Depends(auth.require_admin)):
    return {
        "authenticated": True,
        "default_pin_active": bool(database.get_setting("default_pin_active", False)),
    }


# ---------------------------------------------------------------------------
# Admin Queue & Jobs
# ---------------------------------------------------------------------------
@app.get("/api/admin/jobs")
def admin_list_jobs(
    status_filter: str = Query(default="active", alias="status"),
    machine_id: int | None = Query(default=None),
    q: str = Query(default=""),
    limit: int = Query(default=150, le=500),
    _token: str = Depends(auth.require_admin),
):
    clauses = []
    params: list[Any] = []
    if status_filter == "active":
        clauses.append("status IN ('pending', 'approved', 'printing', 'held', 'printed', 'failed')")
    elif status_filter == "needs_action":
        clauses.append("status IN ('pending', 'held', 'failed')")
    elif status_filter == "done":
        clauses.append("status IN ('collected', 'rejected', 'cancelled')")
    elif status_filter and status_filter != "all":
        clauses.append("status = ?")
        params.append(status_filter)

    if machine_id is not None:
        clauses.append("machine_id = ?")
        params.append(machine_id)

    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(token_code LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR customer_note LIKE ?)")
        params.extend([like, like, like, like])

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = f"SELECT * FROM jobs {where} ORDER BY created_at DESC LIMIT ?"
    params.append(limit)

    with database.get_conn() as conn:
        rows = conn.execute(sql, tuple(params)).fetchall()
        counts_raw = conn.execute(
            "SELECT status, COUNT(*) AS cnt FROM jobs GROUP BY status"
        ).fetchall()
    counts = {r["status"]: r["cnt"] for r in counts_raw}
    jobs = [_enrich_job(database.row_to_job(r, include_files=True)) for r in rows]
    return {"jobs": jobs, "counts": counts}


@app.get("/api/admin/jobs/{job_id}")
def admin_get_job(job_id: int, _token: str = Depends(auth.require_admin)):
    return _enrich_job(database.row_to_job(_get_job_row(job_id), include_files=True))


@app.post("/api/admin/jobs/{job_id}/approve-print")
async def admin_approve_print(
    job_id: int,
    req: ApprovePrintRequest,
    _token: str = Depends(auth.require_admin),
):
    row = _get_job_row(job_id)
    if req.mark_paid:
        with database.get_conn() as conn:
            conn.execute(
                """
                UPDATE jobs
                SET payment_status = 'paid',
                    payment_method = ?,
                    payment_ref = CASE WHEN ? != '' THEN ? ELSE payment_ref END,
                    paid_at = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    req.payment_method if req.payment_method in ("cash", "upi") else row["payment_method"],
                    req.payment_ref.strip()[:80],
                    req.payment_ref.strip()[:80],
                    database.utc_now_iso(),
                    database.utc_now_iso(),
                    job_id,
                ),
            )
            conn.commit()

    return await _execute_print_job(job_id)


@app.post("/api/admin/jobs/{job_id}/reprint")
async def admin_reprint(job_id: int, _token: str = Depends(auth.require_admin)):
    return await _execute_print_job(job_id)


@app.post("/api/admin/jobs/{job_id}/payment")
async def admin_update_payment(
    job_id: int,
    req: PaymentUpdateRequest,
    _token: str = Depends(auth.require_admin),
):
    if req.payment_status not in ("unpaid", "reported_paid", "paid", "refunded"):
        raise HTTPException(status_code=400, detail="Invalid payment status.")
    _get_job_row(job_id)
    now = database.utc_now_iso()
    paid_at = now if req.payment_status == "paid" else None
    with database.get_conn() as conn:
        conn.execute(
            """
            UPDATE jobs
            SET payment_status = ?,
                payment_method = ?,
                payment_ref = ?,
                paid_at = COALESCE(?, paid_at),
                updated_at = ?
            WHERE id = ?
            """,
            (
                req.payment_status,
                req.payment_method if req.payment_method in ("cash", "upi") else "cash",
                req.payment_ref.strip()[:80],
                paid_at,
                now,
                job_id,
            ),
        )
        conn.commit()
    return await _notify_job_update(job_id, "job_updated")


@app.post("/api/admin/jobs/{job_id}/status")
async def admin_update_job_status(
    job_id: int,
    req: JobStatusRequest,
    _token: str = Depends(auth.require_admin),
):
    if req.status not in ("pending", "held", "rejected", "collected", "printed", "cancelled"):
        raise HTTPException(status_code=400, detail="Invalid job status.")
    _get_job_row(job_id)
    now = database.utc_now_iso()
    collected_at = now if req.status == "collected" else None
    with database.get_conn() as conn:
        conn.execute(
            """
            UPDATE jobs
            SET status = ?,
                rejection_reason = ?,
                collected_at = COALESCE(?, collected_at),
                updated_at = ?
            WHERE id = ?
            """,
            (req.status, req.reason.strip()[:240], collected_at, now, job_id),
        )
        conn.commit()
    return await _notify_job_update(job_id, "job_updated")


@app.post("/api/admin/jobs/{job_id}/reassign")
async def admin_reassign_machine(
    job_id: int,
    req: ReassignRequest,
    _token: str = Depends(auth.require_admin),
):
    row = _get_job_row(job_id)
    machine = _get_machine_by_id(req.machine_id)
    if not machine["is_enabled"]:
        raise HTTPException(status_code=400, detail="Target machine is disabled.")

    color_mode = row["color_mode"]
    if color_mode == "color" and not machine["supports_color"]:
        color_mode = "bw"
    sides = row["sides"]
    if sides != "single" and not machine["supports_duplex"]:
        sides = "single"

    settings = database.get_all_settings()
    try:
        addons_snap = json.loads(row["addons_snapshot_json"] or "[]")
    except json.JSONDecodeError:
        addons_snap = []
    addons_for_calc = [
        {"id": a["id"], "name": a["name"], "price": a["unit_price"], "pricing_type": a["pricing_type"]}
        for a in addons_snap
    ]
    recalc = pricing.calculate_job_price(
        selected_pages=int(row["selected_pages"] or 1),
        color_mode=color_mode,
        sides=sides,
        paper_size=row["paper_size"],
        pages_per_sheet=int(row["pages_per_sheet"] or 1),
        copies=int(row["copies"] or 1),
        addons=addons_for_calc,
        base_pricing=settings.get("pricing", database.DEFAULT_PRICING),
        machine_override=machine.get("price_override", {}),
    )
    with database.get_conn() as conn:
        conn.execute(
            """
            UPDATE jobs
            SET machine_id = ?,
                color_mode = ?,
                sides = ?,
                subtotal_print = ?,
                discount_amount = ?,
                discount_percent = ?,
                total_price = ?,
                pricing_breakdown_json = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                machine["id"],
                color_mode,
                sides,
                recalc["subtotal_print"],
                recalc["discount_amount"],
                recalc["discount_percent"],
                recalc["total_price"],
                json.dumps(recalc["breakdown"]),
                database.utc_now_iso(),
                job_id,
            ),
        )
        conn.commit()
    return await _notify_job_update(job_id, "job_updated")


@app.delete("/api/admin/jobs/{job_id}/files")
async def admin_purge_job_files(job_id: int, _token: str = Depends(auth.require_admin)):
    if not cleanup.purge_job_files(job_id):
        raise HTTPException(status_code=404, detail="Job not found.")
    return await _notify_job_update(job_id, "job_updated")


@app.get("/api/admin/jobs/{job_id}/preview-pdf")
def admin_preview_pdf(job_id: int, _token: str = Depends(auth.require_admin)):
    row = _get_job_row(job_id)
    if row["files_purged"] or not row["merged_pdf_path"]:
        raise HTTPException(status_code=404, detail="File has been deleted.")
    p = Path(row["merged_pdf_path"])
    if not p.exists():
        raise HTTPException(status_code=404, detail="File missing on disk.")
    return FileResponse(str(p), media_type="application/pdf", filename=f"{row['token_code']}.pdf")


@app.get("/api/admin/jobs/{job_id}/simulated-output")
def admin_simulated_output(job_id: int, _token: str = Depends(auth.require_admin)):
    row = _get_job_row(job_id)
    if row["files_purged"] or not row["simulated_output_path"]:
        raise HTTPException(status_code=404, detail="No simulated output available for this job.")
    p = Path(row["simulated_output_path"])
    if not p.exists():
        raise HTTPException(status_code=404, detail="Simulated PDF missing on disk.")
    return FileResponse(str(p), media_type="application/pdf", filename=p.name)


# ---------------------------------------------------------------------------
# Admin Printers & Machines
# ---------------------------------------------------------------------------
@app.get("/api/admin/printers/scan")
def admin_scan_printers(_token: str = Depends(auth.require_admin)):
    printers = printer_service.list_windows_printers()
    for p in printers:
        p["spooler_jobs"] = printer_service.get_system_spooler_jobs(p["name"])
    return {"printers": printers, "count": len(printers)}


@app.get("/api/admin/machines")
def admin_list_machines(_token: str = Depends(auth.require_admin)):
    with database.get_conn() as conn:
        rows = conn.execute("SELECT * FROM machines ORDER BY sort_order, id").fetchall()
        qrows = conn.execute(
            """
            SELECT machine_id, COUNT(*) AS cnt
            FROM jobs
            WHERE status IN ('pending', 'approved', 'printing', 'held')
            GROUP BY machine_id
            """
        ).fetchall()
    qmap = {r["machine_id"]: r["cnt"] for r in qrows}
    machines = []
    for r in rows:
        m = database.row_to_machine(r)
        m["queue_count"] = qmap.get(m["id"], 0)
        machines.append(m)
    return {"machines": machines}


@app.post("/api/admin/machines")
async def admin_create_machine(payload: MachinePayload, _token: str = Depends(auth.require_admin)):
    slug = _ensure_unique_slug(payload.slug or payload.name)
    now = database.utc_now_iso()
    with database.get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO machines (
                slug, name, description, location_label, system_printer_name,
                mode, status, is_enabled, supports_bw, supports_color, supports_duplex,
                paper_sizes_json, max_copies, speed_label, accent_color,
                price_override_json, auto_approve, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                slug,
                payload.name.strip(),
                payload.description.strip(),
                payload.location_label.strip(),
                payload.system_printer_name.strip(),
                payload.mode if payload.mode in ("windows", "simulator") else "simulator",
                payload.status if payload.status in ("online", "busy", "maintenance", "offline") else "online",
                int(payload.is_enabled),
                int(payload.supports_bw),
                int(payload.supports_color),
                int(payload.supports_duplex),
                json.dumps(payload.paper_sizes or ["A4"]),
                payload.max_copies,
                payload.speed_label.strip(),
                payload.accent_color.strip() or "#1D4ED8",
                json.dumps(payload.price_override or {}),
                int(payload.auto_approve),
                payload.sort_order,
                now,
                now,
            ),
        )
        mid = int(cur.lastrowid)
        conn.commit()
    machine = _get_machine_by_id(mid)
    await hub.broadcast_admin("machines_updated", machine)
    return machine


@app.put("/api/admin/machines/{machine_id}")
async def admin_update_machine(
    machine_id: int,
    payload: MachinePayload,
    _token: str = Depends(auth.require_admin),
):
    _get_machine_by_id(machine_id)
    slug = _ensure_unique_slug(payload.slug or payload.name, exclude_id=machine_id)
    with database.get_conn() as conn:
        conn.execute(
            """
            UPDATE machines
            SET slug = ?, name = ?, description = ?, location_label = ?,
                system_printer_name = ?, mode = ?, status = ?, is_enabled = ?,
                supports_bw = ?, supports_color = ?, supports_duplex = ?,
                paper_sizes_json = ?, max_copies = ?, speed_label = ?,
                accent_color = ?, price_override_json = ?, auto_approve = ?,
                sort_order = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                slug,
                payload.name.strip(),
                payload.description.strip(),
                payload.location_label.strip(),
                payload.system_printer_name.strip(),
                payload.mode if payload.mode in ("windows", "simulator") else "simulator",
                payload.status if payload.status in ("online", "busy", "maintenance", "offline") else "online",
                int(payload.is_enabled),
                int(payload.supports_bw),
                int(payload.supports_color),
                int(payload.supports_duplex),
                json.dumps(payload.paper_sizes or ["A4"]),
                payload.max_copies,
                payload.speed_label.strip(),
                payload.accent_color.strip() or "#1D4ED8",
                json.dumps(payload.price_override or {}),
                int(payload.auto_approve),
                payload.sort_order,
                database.utc_now_iso(),
                machine_id,
            ),
        )
        conn.commit()
    machine = _get_machine_by_id(machine_id)
    await hub.broadcast_admin("machines_updated", machine)
    return machine


@app.delete("/api/admin/machines/{machine_id}")
async def admin_delete_machine(machine_id: int, _token: str = Depends(auth.require_admin)):
    _get_machine_by_id(machine_id)
    with database.get_conn() as conn:
        active = conn.execute(
            "SELECT COUNT(*) AS c FROM jobs WHERE machine_id = ? AND status IN ('pending','approved','printing','held')",
            (machine_id,),
        ).fetchone()["c"]
        if active > 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot delete machine with active jobs in queue. Reassign or finish them first.",
            )
        historical = conn.execute("SELECT COUNT(*) AS c FROM jobs WHERE machine_id = ?", (machine_id,)).fetchone()["c"]
        if historical > 0:
            conn.execute(
                "UPDATE machines SET is_enabled = 0, status = 'offline', updated_at = ? WHERE id = ?",
                (database.utc_now_iso(), machine_id),
            )
            conn.commit()
            return {"ok": True, "archived": True, "message": "Machine has past orders, so it was disabled instead of deleted."}
        conn.execute("DELETE FROM machines WHERE id = ?", (machine_id,))
        conn.commit()
    await hub.broadcast_admin("machines_updated", {"id": machine_id, "deleted": True})
    return {"ok": True, "deleted": True}


@app.post("/api/admin/machines/{machine_id}/test-print")
async def admin_test_print(machine_id: int, _token: str = Depends(auth.require_admin)):
    machine = _get_machine_by_id(machine_id)
    settings = database.get_all_settings()
    test_pdf = SIMULATED_DIR / f"testpage_machine_{machine_id}.pdf"
    await asyncio.to_thread(
        printer_service.generate_test_page_pdf,
        test_pdf,
        settings.get("shop_name", "SmartPrint"),
        machine["name"],
        machine["system_printer_name"],
    )
    if machine["mode"] == "windows" and machine["system_printer_name"]:
        try:
            res = await asyncio.to_thread(
                printer_service.print_pdf_to_windows_printer,
                pdf_path=test_pdf,
                printer_name=machine["system_printer_name"],
                doc_title=f"SmartPrint Test - {machine['name']}",
                copies=1,
                color_mode="color" if machine["supports_color"] else "bw",
                sides="single",
                paper_size="A4",
            )
            return {"ok": True, "result": res}
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))
    else:
        sim_out = await asyncio.to_thread(
            printer_service.simulate_print_job,
            print_ready_pdf=test_pdf,
            token_code=f"TEST-{machine['slug'][:8].upper()}",
            machine_name=machine["name"],
            copies=1,
            color_mode="color" if machine["supports_color"] else "bw",
            sides="single",
            paper_size="A4",
        )
        return {
            "ok": True,
            "result": {"mode": "simulator", "output_file": sim_out.name},
            "download_url": f"/api/admin/simulated-file/{sim_out.name}",
        }


@app.get("/api/admin/simulated-file/{filename}")
def admin_get_simulated_file(filename: str, _token: str = Depends(auth.require_admin)):
    safe = Path(filename).name
    p = (SIMULATED_DIR / safe).resolve()
    if p.parent != SIMULATED_DIR.resolve() or not p.exists():
        raise HTTPException(status_code=404, detail="File not found.")
    return FileResponse(str(p), media_type="application/pdf", filename=safe)


# ---------------------------------------------------------------------------
# Admin QR & Posters
# ---------------------------------------------------------------------------
@app.get("/api/admin/qr/info")
def admin_qr_info(_token: str = Depends(auth.require_admin)):
    settings = database.get_all_settings()
    base_url = database.get_effective_base_url(settings)
    with database.get_conn() as conn:
        mrows = conn.execute("SELECT * FROM machines ORDER BY sort_order, id").fetchall()
    machines = []
    for r in mrows:
        m = database.row_to_machine(r)
        machines.append(
            {
                "id": m["id"],
                "slug": m["slug"],
                "name": m["name"],
                "status": m["status"],
                "is_enabled": m["is_enabled"],
                "accent_color": m["accent_color"],
                "url": f"{base_url}/m/{m['slug']}",
            }
        )
    return {
        "detected_lan_ip": detect_lan_ip(),
        "default_base_url": default_base_url(),
        "custom_base_url": settings.get("base_url", ""),
        "effective_base_url": base_url,
        "shop_url": base_url,
        "admin_url": f"{base_url}/admin",
        "machines": machines,
    }


@app.get("/api/admin/qr/svg")
def admin_qr_svg(
    data: str = Query(..., min_length=1, max_length=512),
    fg: str = Query(default="#141413"),
    _token: str = Depends(auth.require_admin),
):
    svg = qr_service.generate_qr_svg(data, fg=fg)
    return Response(content=svg, media_type="image/svg+xml")


@app.get("/api/admin/qr/poster")
def admin_qr_poster(
    machine_id: int | None = Query(default=None),
    _token: str = Depends(auth.require_admin),
):
    settings = database.get_all_settings()
    base_url = database.get_effective_base_url(settings)
    machine_name = None
    machine_sub = None
    url = base_url
    accent = settings.get("accent_color", "#1D4ED8")
    fname = "smartprint_shop_poster.pdf"

    if machine_id is not None:
        m = _get_machine_by_id(machine_id)
        url = f"{base_url}/m/{m['slug']}"
        machine_name = m["name"]
        machine_sub = f"{m['speed_label']} • {'Color & B&W' if m['supports_color'] else 'Black & White'} • {'Double-Sided' if m['supports_duplex'] else 'Single-Sided'}"
        accent = m["accent_color"] or accent
        fname = f"smartprint_{m['slug']}_poster.pdf"

    pdf_bytes = qr_service.generate_poster_pdf(
        url=url,
        shop_name=settings.get("shop_name", "SmartPrint Xerox Hub"),
        tagline=settings.get("tagline", ""),
        accent_color=accent,
        machine_name=machine_name,
        machine_subtitle=machine_sub,
        pricing=settings.get("pricing"),
        wifi_ssid=settings.get("wifi_ssid", ""),
        wifi_note=settings.get("wifi_note", ""),
        footer_note=settings.get("footer_note", ""),
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


# ---------------------------------------------------------------------------
# Admin Shop Customizer & Add-ons
# ---------------------------------------------------------------------------
EDITABLE_SETTING_KEYS = {
    "shop_name",
    "tagline",
    "accent_color",
    "footer_note",
    "address",
    "contact_phone",
    "wifi_ssid",
    "wifi_note",
    "base_url",
    "allowed_extensions",
    "max_file_size_mb",
    "max_files_per_job",
    "max_pages_per_job",
    "max_copies",
    "pricing",
    "payment_cash_enabled",
    "payment_upi_enabled",
    "upi_id",
    "upi_payee_name",
    "require_payment_before_print",
    "sound_alert_enabled",
    "auto_approve_enabled",
    "auto_delete_minutes",
    "show_estimated_price_public",
    "counter_code_enabled",
    "counter_code",
    "default_language",
}


@app.post("/api/admin/counter-code/rotate")
async def admin_rotate_counter_code(_token: str = Depends(auth.require_admin)):
    new_code = f"{secrets.randbelow(9000) + 1000}"
    updated = database.set_settings({"counter_code": new_code})
    await hub.broadcast_admin("settings_updated", {"counter_code": new_code})
    return {"counter_code": new_code, "counter_code_enabled": bool(updated.get("counter_code_enabled", False))}


@app.get("/api/admin/settings")
def admin_get_settings(_token: str = Depends(auth.require_admin)):
    s = database.get_all_settings()
    s.pop("owner_pin_hash", None)
    s["effective_base_url"] = database.get_effective_base_url(s)
    s["default_base_url"] = default_base_url()
    return s


@app.put("/api/admin/settings")
async def admin_update_settings(updates: dict[str, Any], _token: str = Depends(auth.require_admin)):
    filtered = {k: v for k, v in updates.items() if k in EDITABLE_SETTING_KEYS}
    if not filtered:
        raise HTTPException(status_code=400, detail="No editable settings supplied.")
    if "allowed_extensions" in filtered:
        cleaned = [
            (e if e.startswith(".") else f".{e}").lower()
            for e in filtered["allowed_extensions"]
            if (e if e.startswith(".") else f".{e}").lower() in ALLOWED_EXTENSIONS
        ]
        filtered["allowed_extensions"] = cleaned or sorted(list(ALLOWED_EXTENSIONS))
    if "auto_delete_minutes" in filtered:
        filtered["auto_delete_minutes"] = max(5, min(10080, int(filtered["auto_delete_minutes"])))
    if "max_file_size_mb" in filtered:
        filtered["max_file_size_mb"] = max(1, min(200, int(filtered["max_file_size_mb"])))

    updated = database.set_settings(filtered)
    updated.pop("owner_pin_hash", None)
    updated["effective_base_url"] = database.get_effective_base_url(updated)
    updated["default_base_url"] = default_base_url()
    await hub.broadcast_admin("settings_updated", {"shop_name": updated["shop_name"]})
    return updated


@app.post("/api/admin/pin")
def admin_change_pin(req: PinChangeRequest, _token: str = Depends(auth.require_admin)):
    stored = database.get_setting("owner_pin_hash", "")
    if not auth.verify_pin(req.current_pin.strip(), stored):
        raise HTTPException(status_code=400, detail="Current PIN is incorrect.")
    if not req.new_pin.strip().isdigit():
        raise HTTPException(status_code=400, detail="PIN must contain digits only (4–12 digits).")
    database.set_settings(
        {
            "owner_pin_hash": auth.hash_pin(req.new_pin.strip()),
            "default_pin_active": False,
        }
    )
    return {"ok": True}


@app.post("/api/admin/cleanup/run")
async def admin_run_cleanup(force_completed: bool = Query(default=False), _token: str = Depends(auth.require_admin)):
    purged = await asyncio.to_thread(cleanup.sweep_expired_files, force_completed)
    return {"ok": True, "purged_jobs": purged}


@app.get("/api/admin/addons")
def admin_list_addons(_token: str = Depends(auth.require_admin)):
    with database.get_conn() as conn:
        rows = conn.execute("SELECT * FROM addons ORDER BY sort_order, id").fetchall()
    return {"addons": [database.row_to_addon(r) for r in rows]}


@app.post("/api/admin/addons")
def admin_create_addon(payload: AddonPayload, _token: str = Depends(auth.require_admin)):
    with database.get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO addons (name, description, price, pricing_type, is_enabled, sort_order)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name.strip(),
                payload.description.strip(),
                round(payload.price, 2),
                payload.pricing_type if payload.pricing_type in ("per_copy", "per_job") else "per_copy",
                int(payload.is_enabled),
                payload.sort_order,
            ),
        )
        aid = int(cur.lastrowid)
        conn.commit()
        row = conn.execute("SELECT * FROM addons WHERE id = ?", (aid,)).fetchone()
    return database.row_to_addon(row)


@app.put("/api/admin/addons/{addon_id}")
def admin_update_addon(addon_id: int, payload: AddonPayload, _token: str = Depends(auth.require_admin)):
    with database.get_conn() as conn:
        existing = conn.execute("SELECT id FROM addons WHERE id = ?", (addon_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Add-on not found.")
        conn.execute(
            """
            UPDATE addons
            SET name = ?, description = ?, price = ?, pricing_type = ?, is_enabled = ?, sort_order = ?
            WHERE id = ?
            """,
            (
                payload.name.strip(),
                payload.description.strip(),
                round(payload.price, 2),
                payload.pricing_type if payload.pricing_type in ("per_copy", "per_job") else "per_copy",
                int(payload.is_enabled),
                payload.sort_order,
                addon_id,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM addons WHERE id = ?", (addon_id,)).fetchone()
    return database.row_to_addon(row)


@app.delete("/api/admin/addons/{addon_id}")
def admin_delete_addon(addon_id: int, _token: str = Depends(auth.require_admin)):
    with database.get_conn() as conn:
        conn.execute("DELETE FROM addons WHERE id = ?", (addon_id,))
        conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Admin Analytics & Earnings Ledger
# ---------------------------------------------------------------------------
@app.get("/api/admin/analytics")
def admin_analytics(days: int = Query(default=30, ge=1, le=365), _token: str = Depends(auth.require_admin)):
    now_utc = datetime.now(timezone.utc)
    today_start = now_utc.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
    week_start = (now_utc - timedelta(days=6)).replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
    period_start = (now_utc - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0).isoformat()

    with database.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT j.*, m.name AS machine_name
            FROM jobs j
            LEFT JOIN machines m ON m.id = j.machine_id
            WHERE j.status NOT IN ('rejected', 'cancelled')
            ORDER BY j.created_at DESC
            """
        ).fetchall()

    currency = database.get_setting("pricing", database.DEFAULT_PRICING).get("currency_symbol", "₹")

    def _agg(subset):
        rev_paid = sum(float(r["total_price"]) for r in subset if r["payment_status"] == "paid")
        rev_pending = sum(float(r["total_price"]) for r in subset if r["payment_status"] in ("unpaid", "reported_paid"))
        sheets = sum(int(r["total_physical_sheets"]) for r in subset)
        return {
            "jobs": len(subset),
            "sheets": sheets,
            "revenue_paid": round(rev_paid, 2),
            "revenue_pending": round(rev_pending, 2),
            "revenue_total": round(rev_paid + rev_pending, 2),
        }

    today_rows = [r for r in rows if r["created_at"] >= today_start]
    week_rows = [r for r in rows if r["created_at"] >= week_start]
    period_rows = [r for r in rows if r["created_at"] >= period_start]

    cash_paid = sum(float(r["total_price"]) for r in period_rows if r["payment_status"] == "paid" and r["payment_method"] == "cash")
    upi_paid = sum(float(r["total_price"]) for r in period_rows if r["payment_status"] == "paid" and r["payment_method"] == "upi")

    bw_sheets = sum(int(r["total_physical_sheets"]) for r in period_rows if r["color_mode"] == "bw")
    color_sheets = sum(int(r["total_physical_sheets"]) for r in period_rows if r["color_mode"] == "color")

    # By machine
    by_machine_map: dict[str, dict[str, Any]] = {}
    for r in period_rows:
        mname = r["machine_name"] or r["original_machine_name"] or "Unknown"
        item = by_machine_map.setdefault(mname, {"name": mname, "jobs": 0, "sheets": 0, "revenue": 0.0})
        item["jobs"] += 1
        item["sheets"] += int(r["total_physical_sheets"])
        if r["payment_status"] == "paid":
            item["revenue"] = round(item["revenue"] + float(r["total_price"]), 2)

    # Daily revenue series for last 14 days
    chart_days = min(days, 14)
    daily_map: dict[str, dict[str, Any]] = {}
    for i in range(chart_days - 1, -1, -1):
        d = (now_utc - timedelta(days=i)).strftime("%Y-%m-%d")
        daily_map[d] = {"date": d, "label": (now_utc - timedelta(days=i)).strftime("%d %b"), "revenue": 0.0, "jobs": 0, "sheets": 0}
    for r in rows:
        dkey = r["created_at"][:10]
        if dkey in daily_map:
            daily_map[dkey]["jobs"] += 1
            daily_map[dkey]["sheets"] += int(r["total_physical_sheets"])
            if r["payment_status"] == "paid":
                daily_map[dkey]["revenue"] = round(daily_map[dkey]["revenue"] + float(r["total_price"]), 2)

    return {
        "currency_symbol": currency,
        "today": _agg(today_rows),
        "week": _agg(week_rows),
        "period": _agg(period_rows),
        "all_time": _agg(rows),
        "payment_split": {"cash": round(cash_paid, 2), "upi": round(upi_paid, 2)},
        "color_split": {"bw_sheets": bw_sheets, "color_sheets": color_sheets},
        "by_machine": sorted(by_machine_map.values(), key=lambda x: x["revenue"], reverse=True),
        "daily": list(daily_map.values()),
    }


@app.get("/api/admin/analytics/export-csv")
def admin_export_csv(_token: str = Depends(auth.require_admin)):
    with database.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT j.token_code, j.created_at, j.customer_name, j.customer_phone,
                   COALESCE(m.name, j.original_machine_name) AS machine_name,
                   j.status, j.payment_status, j.payment_method, j.payment_ref,
                   j.color_mode, j.sides, j.paper_size, j.pages_per_sheet,
                   j.selected_pages, j.copies, j.total_physical_sheets,
                   j.subtotal_print, j.discount_amount, j.addons_total, j.total_price
            FROM jobs j
            LEFT JOIN machines m ON m.id = j.machine_id
            ORDER BY j.created_at DESC
            """
        ).fetchall()

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow([
        "Token", "Created At (UTC)", "Customer", "Phone", "Machine",
        "Status", "Payment Status", "Payment Method", "Payment Ref",
        "Color", "Sides", "Paper", "N-Up", "Selected Pages", "Copies",
        "Physical Sheets", "Print Subtotal", "Discount", "Add-ons", "Total",
    ])
    for r in rows:
        writer.writerow([r[k] for k in r.keys()])

    out.seek(0)
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="smartprint_ledger.csv"'},
    )


# ---------------------------------------------------------------------------
# SPA Static Serving (Production Build)
# ---------------------------------------------------------------------------
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        from fastapi.staticfiles import StaticFiles

        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/") or full_path.startswith("ws/"):
        raise HTTPException(status_code=404, detail="API endpoint not found.")
    if FRONTEND_DIST.exists():
        candidate = (FRONTEND_DIST / full_path).resolve()
        if full_path and candidate.is_file() and str(candidate).startswith(str(FRONTEND_DIST.resolve())):
            return FileResponse(str(candidate))
        index_file = FRONTEND_DIST / "index.html"
        if index_file.exists():
            return FileResponse(str(index_file))
    return HTMLResponse(
        "<h2>SmartPrint backend is running</h2><p>Frontend build not found yet. Run <code>npm run build</code> inside <code>frontend/</code>.</p>"
    )
