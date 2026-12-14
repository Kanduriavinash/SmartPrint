from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from .config import (
    ALLOWED_EXTENSIONS,
    DB_PATH,
    DEFAULT_PIN,
    default_base_url,
    ensure_directories,
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    ensure_directories()
    conn = sqlite3.connect(str(DB_PATH), timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
    finally:
        conn.close()


DEFAULT_PRICING = {
    "bw_single": 2.0,
    "bw_duplex": 3.0,
    "color_single": 10.0,
    "color_duplex": 16.0,
    "size_multipliers": {
        "A4": 1.0,
        "Letter": 1.0,
        "Legal": 1.25,
        "A3": 2.0,
        "A5": 0.85,
        "B5": 0.9,
    },
    "bulk_discounts": [
        {"min_sheets": 25, "percent": 5},
        {"min_sheets": 50, "percent": 10},
        {"min_sheets": 100, "percent": 15},
    ],
    "currency_symbol": "₹",
}


DEFAULT_SETTINGS: dict[str, Any] = {
    "shop_name": "SmartPrint Xerox Hub",
    "tagline": "Send files straight to counter — no WhatsApp needed",
    "accent_color": "#1D4ED8",
    "footer_note": "Uploaded files auto-delete after printing.",
    "address": "",
    "contact_phone": "",
    "wifi_ssid": "",
    "wifi_note": "Connect to shop Wi-Fi to upload.",
    "base_url": "",  # Empty means auto-detect current LAN IP URL
    "allowed_extensions": sorted(list(ALLOWED_EXTENSIONS)),
    "max_file_size_mb": 40,
    "max_files_per_job": 10,
    "max_pages_per_job": 300,
    "max_copies": 50,
    "pricing": DEFAULT_PRICING,
    "payment_cash_enabled": True,
    "payment_upi_enabled": True,
    "upi_id": "",
    "upi_payee_name": "SmartPrint Xerox Hub",
    "require_payment_before_print": False,
    "sound_alert_enabled": True,
    "auto_approve_enabled": False,
    "auto_delete_minutes": 180,
    "show_estimated_price_public": True,
    "counter_code_enabled": False,
    "counter_code": "4829",
    "default_language": "en",
    "default_pin_active": True,
    "owner_pin_hash": "",
    "next_token_seq": 1,
}


def init_db() -> None:
    from .auth import hash_pin

    ensure_directories()
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS admin_sessions (
                token TEXT PRIMARY KEY,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS machines (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                location_label TEXT NOT NULL DEFAULT '',
                system_printer_name TEXT NOT NULL DEFAULT '',
                mode TEXT NOT NULL DEFAULT 'simulator', -- 'windows' or 'simulator'
                status TEXT NOT NULL DEFAULT 'online',   -- 'online', 'busy', 'maintenance', 'offline'
                is_enabled INTEGER NOT NULL DEFAULT 1,
                supports_bw INTEGER NOT NULL DEFAULT 1,
                supports_color INTEGER NOT NULL DEFAULT 1,
                supports_duplex INTEGER NOT NULL DEFAULT 1,
                paper_sizes_json TEXT NOT NULL DEFAULT '["A4","Letter","Legal","A3"]',
                max_copies INTEGER NOT NULL DEFAULT 50,
                speed_label TEXT NOT NULL DEFAULT 'Fast',
                accent_color TEXT NOT NULL DEFAULT '#1D4ED8',
                price_override_json TEXT NOT NULL DEFAULT '{}',
                auto_approve INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS addons (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                price REAL NOT NULL DEFAULT 0,
                pricing_type TEXT NOT NULL DEFAULT 'per_copy', -- 'per_job' or 'per_copy'
                is_enabled INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS jobs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                token_code TEXT UNIQUE NOT NULL,
                machine_id INTEGER NOT NULL,
                original_machine_name TEXT NOT NULL,
                customer_name TEXT NOT NULL DEFAULT '',
                customer_phone TEXT NOT NULL DEFAULT '',
                customer_note TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending',
                -- pending, approved, printing, printed, collected, held, rejected, failed, cancelled
                payment_status TEXT NOT NULL DEFAULT 'unpaid',
                -- unpaid, reported_paid, paid, refunded
                payment_method TEXT NOT NULL DEFAULT 'cash',
                -- cash, upi
                payment_ref TEXT NOT NULL DEFAULT '',
                color_mode TEXT NOT NULL DEFAULT 'bw',        -- bw, color
                sides TEXT NOT NULL DEFAULT 'single',         -- single, duplex_long, duplex_short
                paper_size TEXT NOT NULL DEFAULT 'A4',
                orientation TEXT NOT NULL DEFAULT 'auto',     -- auto, portrait, landscape
                pages_per_sheet INTEGER NOT NULL DEFAULT 1,   -- 1, 2, 4
                page_range TEXT NOT NULL DEFAULT 'all',
                copies INTEGER NOT NULL DEFAULT 1,
                addon_ids_json TEXT NOT NULL DEFAULT '[]',
                addons_snapshot_json TEXT NOT NULL DEFAULT '[]',
                source_pages INTEGER NOT NULL DEFAULT 0,
                selected_pages INTEGER NOT NULL DEFAULT 0,
                logical_sheets_per_copy INTEGER NOT NULL DEFAULT 0,
                physical_sheets_per_copy INTEGER NOT NULL DEFAULT 0,
                total_physical_sheets INTEGER NOT NULL DEFAULT 0,
                subtotal_print REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                discount_percent REAL NOT NULL DEFAULT 0,
                addons_total REAL NOT NULL DEFAULT 0,
                total_price REAL NOT NULL DEFAULT 0,
                currency_symbol TEXT NOT NULL DEFAULT '₹',
                pricing_breakdown_json TEXT NOT NULL DEFAULT '{}',
                merged_pdf_path TEXT NOT NULL DEFAULT '',
                print_ready_pdf_path TEXT NOT NULL DEFAULT '',
                simulated_output_path TEXT NOT NULL DEFAULT '',
                preview_count INTEGER NOT NULL DEFAULT 0,
                rejection_reason TEXT NOT NULL DEFAULT '',
                error_message TEXT NOT NULL DEFAULT '',
                print_attempts INTEGER NOT NULL DEFAULT 0,
                files_purged INTEGER NOT NULL DEFAULT 0,
                id_card_mode INTEGER NOT NULL DEFAULT 0,
                rotations_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                printed_at TEXT,
                paid_at TEXT,
                collected_at TEXT,
                FOREIGN KEY (machine_id) REFERENCES machines (id)
            );

            CREATE TABLE IF NOT EXISTS job_files (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                job_id INTEGER NOT NULL,
                original_name TEXT NOT NULL,
                stored_path TEXT NOT NULL,
                converted_pdf_path TEXT NOT NULL,
                mime_type TEXT NOT NULL DEFAULT '',
                ext TEXT NOT NULL DEFAULT '',
                file_size INTEGER NOT NULL DEFAULT 0,
                page_count INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
            CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_jobs_token ON jobs(token_code);
            CREATE INDEX IF NOT EXISTS idx_jobs_machine ON jobs(machine_id);
            """
        )

        # Safe schema migrations for existing SQLite databases
        existing_cols = {r["name"] for r in conn.execute("PRAGMA table_info(jobs)").fetchall()}
        if "id_card_mode" not in existing_cols:
            conn.execute("ALTER TABLE jobs ADD COLUMN id_card_mode INTEGER NOT NULL DEFAULT 0")
        if "rotations_json" not in existing_cols:
            conn.execute("ALTER TABLE jobs ADD COLUMN rotations_json TEXT NOT NULL DEFAULT '{}'")

        now = utc_now_iso()
        for key, value in DEFAULT_SETTINGS.items():
            existing = conn.execute("SELECT key FROM settings WHERE key = ?", (key,)).fetchone()
            if existing is None:
                if key == "owner_pin_hash":
                    value = hash_pin(DEFAULT_PIN)
                conn.execute(
                    "INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)",
                    (key, json.dumps(value), now),
                )

        # Seed default finishing add-ons if empty
        addon_count = conn.execute("SELECT COUNT(*) AS c FROM addons").fetchone()["c"]
        if addon_count == 0:
            default_addons = [
                ("Stapling", "Corner staple per set", 5.0, "per_copy", 1, 1),
                ("Spiral Binding", "Plastic coil binding with clear cover", 30.0, "per_copy", 1, 2),
                ("Lamination (A4)", "Glossy protective thermal pouch", 20.0, "per_copy", 1, 3),
                ("File Folder", "Stick / clip folder for documents", 15.0, "per_copy", 1, 4),
            ]
            conn.executemany(
                """
                INSERT INTO addons (name, description, price, pricing_type, is_enabled, sort_order)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                default_addons,
            )

        # Seed default machines if empty so the app is immediately usable out of the box
        machine_count = conn.execute("SELECT COUNT(*) AS c FROM machines").fetchone()["c"]
        if machine_count == 0:
            seed_machines = [
                (
                    "bw-copier",
                    "High-Speed B&W Copier",
                    "Ideal for notes, question papers, PDFs & bulk xerox (Test Simulator until physical printer linked)",
                    "Counter 1",
                    "",
                    "simulator",
                    "online",
                    1,
                    1,
                    0,
                    1,
                    json.dumps(["A4", "Letter", "Legal", "A3"]),
                    100,
                    "45 ppm • Duplex",
                    "#334155",
                    json.dumps({}),
                    0,
                    1,
                    now,
                    now,
                ),
                (
                    "color-inkjet",
                    "HD Color & Photo Printer",
                    "Best for charts, assignments, ID cards, certificates & color images (Test Simulator)",
                    "Counter 2",
                    "",
                    "simulator",
                    "online",
                    1,
                    1,
                    1,
                    0,
                    json.dumps(["A4", "Letter", "A5", "Legal"]),
                    50,
                    "Photo HD • Color",
                    "#1D4ED8",
                    json.dumps({}),
                    0,
                    2,
                    now,
                    now,
                ),
            ]
            conn.executemany(
                """
                INSERT INTO machines (
                    slug, name, description, location_label, system_printer_name,
                    mode, status, is_enabled, supports_bw, supports_color, supports_duplex,
                    paper_sizes_json, max_copies, speed_label, accent_color,
                    price_override_json, auto_approve, sort_order, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                seed_machines,
            )

        conn.commit()


def get_all_settings() -> dict[str, Any]:
    with get_conn() as conn:
        rows = conn.execute("SELECT key, value_json FROM settings").fetchall()
    result: dict[str, Any] = dict(DEFAULT_SETTINGS)
    for row in rows:
        try:
            result[row["key"]] = json.loads(row["value_json"])
        except json.JSONDecodeError:
            pass
    return result


def get_setting(key: str, default: Any = None) -> Any:
    with get_conn() as conn:
        row = conn.execute("SELECT value_json FROM settings WHERE key = ?", (key,)).fetchone()
    if row is None:
        return default
    try:
        return json.loads(row["value_json"])
    except json.JSONDecodeError:
        return default


def set_settings(updates: dict[str, Any]) -> dict[str, Any]:
    now = utc_now_iso()
    with get_conn() as conn:
        for key, value in updates.items():
            conn.execute(
                """
                INSERT INTO settings (key, value_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (key, json.dumps(value), now),
            )
        conn.commit()
    return get_all_settings()


def get_effective_base_url(settings: dict[str, Any] | None = None) -> str:
    s = settings if settings is not None else get_all_settings()
    custom = (s.get("base_url") or "").strip().rstrip("/")
    if custom:
        return custom
    return default_base_url()


def get_public_settings() -> dict[str, Any]:
    s = get_all_settings()
    return {
        "shop_name": s.get("shop_name", "SmartPrint"),
        "tagline": s.get("tagline", ""),
        "accent_color": s.get("accent_color", "#1D4ED8"),
        "footer_note": s.get("footer_note", ""),
        "address": s.get("address", ""),
        "contact_phone": s.get("contact_phone", ""),
        "wifi_ssid": s.get("wifi_ssid", ""),
        "wifi_note": s.get("wifi_note", ""),
        "allowed_extensions": s.get("allowed_extensions", sorted(list(ALLOWED_EXTENSIONS))),
        "max_file_size_mb": s.get("max_file_size_mb", 40),
        "max_files_per_job": s.get("max_files_per_job", 10),
        "max_pages_per_job": s.get("max_pages_per_job", 300),
        "max_copies": s.get("max_copies", 50),
        "pricing": s.get("pricing", DEFAULT_PRICING),
        "payment_cash_enabled": bool(s.get("payment_cash_enabled", True)),
        "payment_upi_enabled": bool(s.get("payment_upi_enabled", True)),
        "upi_id": s.get("upi_id", ""),
        "upi_payee_name": s.get("upi_payee_name", s.get("shop_name", "SmartPrint")),
        "require_payment_before_print": bool(s.get("require_payment_before_print", False)),
        "auto_approve_enabled": bool(s.get("auto_approve_enabled", False)),
        "auto_delete_minutes": int(s.get("auto_delete_minutes", 180)),
        "show_estimated_price_public": bool(s.get("show_estimated_price_public", True)),
        "counter_code_enabled": bool(s.get("counter_code_enabled", False)),
        "default_language": s.get("default_language", "en"),
    }


def allocate_token_code() -> str:
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT value_json FROM settings WHERE key = 'next_token_seq'").fetchone()
        seq = int(json.loads(row["value_json"])) if row else 1
        conn.execute(
            """
            INSERT INTO settings (key, value_json, updated_at)
            VALUES ('next_token_seq', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (json.dumps(seq + 1), utc_now_iso()),
        )
        conn.commit()
    return f"SP-{seq:03d}"


def row_to_machine(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    d["is_enabled"] = bool(d["is_enabled"])
    d["supports_bw"] = bool(d["supports_bw"])
    d["supports_color"] = bool(d["supports_color"])
    d["supports_duplex"] = bool(d["supports_duplex"])
    d["auto_approve"] = bool(d["auto_approve"])
    try:
        d["paper_sizes"] = json.loads(d.pop("paper_sizes_json", '["A4"]'))
    except json.JSONDecodeError:
        d["paper_sizes"] = ["A4"]
    try:
        d["price_override"] = json.loads(d.pop("price_override_json", "{}"))
    except json.JSONDecodeError:
        d["price_override"] = {}
    return d


def row_to_addon(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    d["is_enabled"] = bool(d["is_enabled"])
    return d


def row_to_job(row: sqlite3.Row, include_files: bool = False) -> dict[str, Any]:
    d = dict(row)
    d["files_purged"] = bool(d.get("files_purged", 0))
    d["id_card_mode"] = bool(d.get("id_card_mode", 0))
    d.pop("rotations_json", None)
    for field, out_key, fallback in [
        ("addon_ids_json", "addon_ids", []),
        ("addons_snapshot_json", "addons_snapshot", []),
        ("pricing_breakdown_json", "pricing_breakdown", {}),
    ]:
        raw = d.pop(field, None)
        try:
            d[out_key] = json.loads(raw) if raw else fallback
        except json.JSONDecodeError:
            d[out_key] = fallback

    # Expose booleans for UI convenience without leaking internal absolute paths
    d["has_preview"] = bool(d.get("merged_pdf_path")) and not d["files_purged"]
    d["has_simulated_output"] = bool(d.get("simulated_output_path")) and not d["files_purged"]
    d.pop("merged_pdf_path", None)
    d.pop("print_ready_pdf_path", None)
    d.pop("simulated_output_path", None)

    if include_files:
        with get_conn() as conn:
            frows = conn.execute(
                """
                SELECT id, original_name, mime_type, ext, file_size, page_count, sort_order
                FROM job_files WHERE job_id = ? ORDER BY sort_order, id
                """,
                (d["id"],),
            ).fetchall()
        d["files"] = [dict(fr) for fr in frows]
    return d
