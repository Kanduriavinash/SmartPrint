from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Depends, Header, HTTPException, Query, status

from . import database

SESSION_TTL_HOURS = 16


def hash_pin(pin: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
    return f"{salt}${digest}"


def verify_pin(pin: str, stored_hash: str) -> bool:
    if "$" not in stored_hash:
        return False
    salt, expected = stored_hash.split("$", 1)
    actual = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
    return hmac.compare_digest(actual, expected)


def create_session() -> dict:
    token = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(hours=SESSION_TTL_HOURS)).isoformat()
    with database.get_conn() as conn:
        conn.execute(
            "DELETE FROM admin_sessions WHERE expires_at < ?",
            (datetime.now(timezone.utc).isoformat(),),
        )
        conn.execute(
            "INSERT INTO admin_sessions (token, expires_at) VALUES (?, ?)",
            (token, expires_at),
        )
        conn.commit()
    return {"token": token, "expires_at": expires_at}


def revoke_session(token: str) -> None:
    with database.get_conn() as conn:
        conn.execute("DELETE FROM admin_sessions WHERE token = ?", (token,))
        conn.commit()


def validate_session_token(token: str | None) -> bool:
    if not token:
        return False
    now = datetime.now(timezone.utc).isoformat()
    with database.get_conn() as conn:
        row = conn.execute(
            "SELECT token, expires_at FROM admin_sessions WHERE token = ?",
            (token,),
        ).fetchone()
    if not row:
        return False
    if row["expires_at"] < now:
        revoke_session(token)
        return False
    return True


def _extract_token(
    authorization: str | None = Header(default=None),
    token_query: str | None = Query(default=None, alias="token"),
) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    if token_query:
        return token_query.strip()
    return None


def require_admin(
    authorization: str | None = Header(default=None),
    token_query: str | None = Query(default=None, alias="token"),
) -> str:
    token = _extract_token(authorization, token_query)
    if not validate_session_token(token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Admin session expired or invalid. Please sign in with your PIN.",
        )
    assert token is not None
    return token
