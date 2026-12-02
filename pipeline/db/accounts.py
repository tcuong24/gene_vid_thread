"""Ghi/đọc bảng `accounts` (migration 002). Session để file; logic trình duyệt ở `pipeline/accounts.py`."""

from __future__ import annotations

import re
import sqlite3
from typing import Any

from pipeline.db.core import now_iso
from pipeline.paths import SESSIONS_DIR, rel

ACCOUNT_STATUSES = ("new", "ok", "expired", "blocked")
# Username Threads/Instagram: chữ thường, số, dấu chấm, gạch dưới; tối đa 30 ký tự
HANDLE_RE = re.compile(r"^[a-z0-9._]{1,30}$")


def normalize_handle(raw: str) -> str:
    """'@Tk_1 ' → 'tk_1'; sai định dạng → ValueError (handle còn dùng làm tên file session)."""
    handle = raw.strip().lstrip("@").lower()
    if not HANDLE_RE.match(handle) or handle.strip(".") != handle:
        raise ValueError(f"Username không hợp lệ: {raw!r} (chỉ a-z, 0-9, '.', '_', tối đa 30 ký tự)")
    return handle


def session_rel_for(handle: str) -> str:
    return rel(SESSIONS_DIR / f"{handle}.json")


def _row(r: sqlite3.Row | None) -> dict[str, Any] | None:
    if r is None:
        return None
    d = dict(r)
    d["enabled"] = bool(d["enabled"])
    return d


def list_accounts(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    return [_row(r) for r in conn.execute("SELECT * FROM accounts ORDER BY id")]  # type: ignore[misc]


def get_account(conn: sqlite3.Connection, handle: str) -> dict[str, Any] | None:
    return _row(conn.execute("SELECT * FROM accounts WHERE handle = ?", (normalize_handle(handle),)).fetchone())


def add_account(conn: sqlite3.Connection, handle: str) -> dict[str, Any]:
    h = normalize_handle(handle)
    if get_account(conn, h) is not None:
        raise ValueError(f"Tài khoản @{h} đã có.")
    conn.execute(
        "INSERT INTO accounts (handle, session_rel, status, created_at) VALUES (?, ?, 'new', ?)",
        (h, session_rel_for(h), now_iso()),
    )
    conn.commit()
    return get_account(conn, h)  # type: ignore[return-value]


def set_account_status(
    conn: sqlite3.Connection,
    handle: str,
    status: str,
    *,
    error: str | None = None,
    checked: bool = True,
) -> dict[str, Any]:
    if status not in ACCOUNT_STATUSES:
        raise ValueError(f"status không hợp lệ: {status}")
    h = normalize_handle(handle)
    conn.execute(
        """UPDATE accounts SET status = ?, last_error = ?,
             last_checked_at = CASE WHEN ? THEN ? ELSE last_checked_at END
           WHERE handle = ?""",
        (status, error, int(checked), now_iso(), h),
    )
    conn.commit()
    acc = get_account(conn, h)
    if acc is None:
        raise ValueError(f"Không có tài khoản @{h}.")
    return acc


def set_account_enabled(conn: sqlite3.Connection, handle: str, enabled: bool) -> dict[str, Any]:
    h = normalize_handle(handle)
    conn.execute("UPDATE accounts SET enabled = ? WHERE handle = ?", (int(enabled), h))
    conn.commit()
    acc = get_account(conn, h)
    if acc is None:
        raise ValueError(f"Không có tài khoản @{h}.")
    return acc


def touch_account_used(conn: sqlite3.Connection, account_id: int) -> None:
    conn.execute("UPDATE accounts SET last_used_at = ? WHERE id = ?", (now_iso(), account_id))
    conn.commit()


def delete_account(conn: sqlite3.Connection, handle: str) -> dict[str, Any]:
    """Xoá dòng DB; scrape_runs / scrape_jobs trỏ tới tự thành NULL (ON DELETE SET NULL)."""
    acc = get_account(conn, handle)
    if acc is None:
        raise ValueError(f"Không có tài khoản @{normalize_handle(handle)}.")
    conn.execute("DELETE FROM accounts WHERE id = ?", (acc["id"],))
    conn.commit()
    return acc
