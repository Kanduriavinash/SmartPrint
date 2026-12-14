from __future__ import annotations

import asyncio
import logging
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import database
from .config import PREVIEWS_DIR, UPLOADS_DIR

logger = logging.getLogger("smartprint.cleanup")


def _safe_unlink(path_str: str) -> None:
    if not path_str:
        return
    p = Path(path_str)
    try:
        if p.exists() and p.is_file():
            p.unlink(missing_ok=True)
    except Exception as exc:
        logger.warning("Failed to delete file %s: %s", p, exc)


def purge_job_files(job_id: int) -> bool:
    """Delete uploaded/converted/preview/simulated files for a single job while retaining ledger record."""
    with database.get_conn() as conn:
        job = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not job:
            return False
        files = conn.execute("SELECT stored_path, converted_pdf_path FROM job_files WHERE job_id = ?", (job_id,)).fetchall()
        for f in files:
            _safe_unlink(f["stored_path"])
            _safe_unlink(f["converted_pdf_path"])

        _safe_unlink(job["merged_pdf_path"])
        _safe_unlink(job["print_ready_pdf_path"])
        _safe_unlink(job["simulated_output_path"])

        # Remove per-job directories if present
        for root in (UPLOADS_DIR, PREVIEWS_DIR):
            jdir = root / f"job_{job_id}"
            if jdir.exists() and jdir.is_dir():
                shutil.rmtree(jdir, ignore_errors=True)

        conn.execute(
            """
            UPDATE jobs
            SET files_purged = 1,
                merged_pdf_path = '',
                print_ready_pdf_path = '',
                simulated_output_path = '',
                updated_at = ?
            WHERE id = ?
            """,
            (database.utc_now_iso(), job_id),
        )
        conn.commit()
    return True


def sweep_expired_files(force_completed: bool = False) -> int:
    settings = database.get_all_settings()
    retention_minutes = max(5, int(settings.get("auto_delete_minutes", 180)))
    cutoff = (datetime.now(timezone.utc) - timedelta(minutes=retention_minutes)).isoformat()

    terminal_statuses = ("collected", "rejected", "cancelled")
    with database.get_conn() as conn:
        if force_completed:
            rows = conn.execute(
                """
                SELECT id FROM jobs
                WHERE files_purged = 0 AND status IN ('collected', 'printed', 'rejected', 'cancelled')
                """
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT id FROM jobs
                WHERE files_purged = 0
                  AND (
                    (status IN (?, ?, ?) AND updated_at < ?)
                    OR (status = 'printed' AND printed_at IS NOT NULL AND printed_at < ?)
                  )
                """,
                (*terminal_statuses, cutoff, cutoff),
            ).fetchall()

    count = 0
    for row in rows:
        if purge_job_files(row["id"]):
            count += 1
    if count:
        logger.info("Privacy cleanup purged files for %d job(s).", count)
    return count


async def cleanup_loop() -> None:
    while True:
        try:
            await asyncio.to_thread(sweep_expired_files, False)
        except Exception as exc:
            logger.warning("Cleanup loop error: %s", exc)
        await asyncio.sleep(300)  # every 5 minutes
