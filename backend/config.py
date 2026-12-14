from __future__ import annotations

import os
import socket
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
UPLOADS_DIR = DATA_DIR / "uploads"
PREVIEWS_DIR = DATA_DIR / "previews"
SIMULATED_DIR = DATA_DIR / "simulated_prints"
DB_PATH = DATA_DIR / "smartprint.db"
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"

ALLOWED_EXTENSIONS = {
    ".pdf",
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".bmp",
    ".tif",
    ".tiff",
    ".doc",
    ".docx",
    ".ppt",
    ".pptx",
    ".xls",
    ".xlsx",
    ".txt",
    ".csv",
    ".md",
}

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
OFFICE_WORD_EXTENSIONS = {".doc", ".docx"}
OFFICE_PPT_EXTENSIONS = {".ppt", ".pptx"}
OFFICE_EXCEL_EXTENSIONS = {".xls", ".xlsx"}
TEXT_EXTENSIONS = {".txt", ".csv", ".md"}

SERVER_PORT = int(os.environ.get("SMARTPRINT_PORT", "8000"))
DEFAULT_PIN = os.environ.get("SMARTPRINT_DEFAULT_PIN", "1234")


def ensure_directories() -> None:
    for d in (DATA_DIR, UPLOADS_DIR, PREVIEWS_DIR, SIMULATED_DIR):
        d.mkdir(parents=True, exist_ok=True)


def detect_lan_ip() -> str:
    """Best-effort detection of the active Wi-Fi/LAN IPv4 address."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.settimeout(0.5)
            # Does not send packets; chooses the outbound LAN interface
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass
    try:
        hostname = socket.gethostname()
        for addr in socket.gethostbyname_ex(hostname)[2]:
            if not addr.startswith("127.") and not addr.startswith("169.254."):
                return addr
    except OSError:
        pass
    return "127.0.0.1"


def default_base_url() -> str:
    return f"http://{detect_lan_ip()}:{SERVER_PORT}"
