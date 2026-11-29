"""Kết nối SQLite, migration, thời gian. Thiết kế: `docs/DB.md`."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from pipeline.paths import DATA_DIR, DB_PATH, ROOT, rel

__all__ = ["DATA_DIR", "DB_PATH", "MIGRATIONS_DIR", "ROOT", "connect", "migrate", "now_iso", "rel"]

MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations"


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def connect(path: Path | None = None) -> sqlite3.Connection:
    """Mở DB, bật PRAGMA, chạy migration còn thiếu."""
    db_path = path or DB_PATH
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    migrate(conn)
    return conn


def migrate(conn: sqlite3.Connection) -> int:
    """Áp các file migrations/NNN_*.sql có số > PRAGMA user_version."""
    current = conn.execute("PRAGMA user_version").fetchone()[0]
    for f in sorted(MIGRATIONS_DIR.glob("*.sql")):
        num = int(f.name.split("_", 1)[0])
        if num <= current:
            continue
        sql = f.read_text(encoding="utf-8")
        # executescript tự COMMIT trước; gói BEGIN/COMMIT để migration là một khối
        conn.executescript(f"BEGIN;\n{sql}\nPRAGMA user_version = {num};\nCOMMIT;")
        current = num
    return current
