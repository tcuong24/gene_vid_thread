"""Avatar theo tài khoản Threads (bảng `avatars`) — xem docs/DB.md mục 4g."""

from __future__ import annotations

import sqlite3
from typing import Iterable

from pipeline.db.core import now_iso

_CHUNK = 500  # SQLite bản cũ chỉ cho 999 biến mỗi câu lệnh


def avatar_rows(conn: sqlite3.Connection, authors: Iterable[str]) -> dict[str, sqlite3.Row]:
    names = sorted(set(authors))
    out: dict[str, sqlite3.Row] = {}
    for i in range(0, len(names), _CHUNK):
        part = names[i:i + _CHUNK]
        marks = ",".join("?" * len(part))
        for r in conn.execute(f"SELECT author, local_path, source_url FROM avatars WHERE author IN ({marks})", part):
            out[r["author"]] = r
    return out


def avatar_paths(conn: sqlite3.Connection, authors: Iterable[str]) -> dict[str, str]:
    """author → local_path (`media/avatars/…`); ai chưa có avatar thì không có khoá."""
    return {a: r["local_path"] for a, r in avatar_rows(conn, authors).items()}


def upsert_avatar(conn: sqlite3.Connection, *, author: str, local_path: str, source_url: str) -> None:
    conn.execute(
        """INSERT INTO avatars (author, local_path, source_url, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (author) DO UPDATE SET local_path = excluded.local_path,
             source_url = excluded.source_url, updated_at = excluded.updated_at""",
        (author, local_path, source_url, now_iso()),
    )
