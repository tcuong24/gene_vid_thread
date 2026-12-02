"""Ghi/đọc `scrape_jobs` + `job_runs` (migration 002). Lịch chỉ lưu, chưa tự chạy (docs/DECISIONS.md)."""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from pipeline.db.accounts import normalize_handle
from pipeline.db.core import now_iso

Source = Literal["feed", "users", "search", "urls"]
ScheduleMode = Literal["manual", "interval", "daily", "weekly"]
POST_URL_RE = re.compile(r"^https://(www\.)?threads\.(net|com)/@[\w.]+/post/[\w-]+/?(\?.*)?$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class Schedule(BaseModel):
    mode: ScheduleMode = "manual"
    interval_hours: int = Field(6, ge=1, le=168)
    time: str = "08:00"
    jitter_min: int = Field(15, ge=0, le=120)
    days: list[bool] = Field(default_factory=lambda: [True] * 7)  # T2..CN

    @field_validator("time")
    @classmethod
    def _time(cls, v: str) -> str:
        if not TIME_RE.match(v):
            raise ValueError("time phải dạng HH:MM (24h)")
        return v

    @field_validator("days")
    @classmethod
    def _days(cls, v: list[bool]) -> list[bool]:
        if len(v) != 7:
            raise ValueError("days cần đúng 7 giá trị (T2..CN)")
        return v


class ScrapeJobIn(BaseModel):
    """Body tạo/sửa job. `account` = handle (None = xoay vòng); `category` = slug (None = chưa gán)."""

    name: str = Field(min_length=1, max_length=80)
    source: Source
    source_list: str = Field("", max_length=20_000)
    account: str | None = None
    fallback: bool = True
    max_posts: int = Field(10, ge=1, le=200)
    min_likes: int = Field(0, ge=0)
    min_comments: int = Field(0, ge=0)
    category: str | None = None
    skip_existing: bool = True
    headless: bool = True
    delay_min_s: float = Field(2, ge=0, le=120)
    delay_max_s: float = Field(5, ge=0, le=300)
    scroll_count: int = Field(8, ge=0, le=100)
    timeout_s: int = Field(60, ge=10, le=600)
    schedule: Schedule = Field(default_factory=Schedule)
    enabled: bool = False

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("name không được rỗng")
        return v

    @model_validator(mode="after")
    def _check(self) -> "ScrapeJobIn":
        if self.delay_max_s < self.delay_min_s:
            raise ValueError("delay_max_s phải ≥ delay_min_s")
        self.source_list = normalize_source_list(self.source, self.source_list)
        return self


def normalize_source_list(source: str, raw: str) -> str:
    """Mỗi dòng một mục, bỏ dòng trống/trùng; kiểm tra theo nguồn. Feed không cần danh sách."""
    items: list[str] = []
    for line in raw.splitlines():
        item = line.strip()
        if not item:
            continue
        if source == "users":
            item = "@" + normalize_handle(item)
        elif source == "urls":
            if not POST_URL_RE.match(item):
                raise ValueError(f"URL bài Threads không hợp lệ: {item}")
        elif source == "search" and len(item) > 100:
            raise ValueError(f"Từ khoá quá dài (>100 ký tự): {item[:30]}…")
        if item not in items:
            items.append(item)
    if source == "feed":
        return ""
    if not items:
        raise ValueError({"users": "Cần ít nhất 1 @username", "search": "Cần ít nhất 1 từ khoá",
                          "urls": "Cần ít nhất 1 URL bài"}[source])
    return "\n".join(items)


def _resolve_refs(conn: sqlite3.Connection, job: ScrapeJobIn) -> tuple[int | None, int | None]:
    account_id = category_id = None
    if job.account:
        row = conn.execute("SELECT id FROM accounts WHERE handle = ?", (normalize_handle(job.account),)).fetchone()
        if row is None:
            raise ValueError(f"Không có tài khoản @{job.account.lstrip('@')}")
        account_id = int(row["id"])
    if job.category and job.category != "none":
        row = conn.execute("SELECT id FROM categories WHERE slug = ?", (job.category,)).fetchone()
        if row is None:
            raise ValueError(f"Không có danh mục '{job.category}'")
        category_id = int(row["id"])
    return account_id, category_id


_SELECT = """
SELECT j.*, a.handle AS account_handle, c.slug AS category_slug
FROM scrape_jobs j
LEFT JOIN accounts a ON a.id = j.account_id
LEFT JOIN categories c ON c.id = j.category_id
"""


def _out(conn: sqlite3.Connection, r: sqlite3.Row) -> dict[str, Any]:
    last = conn.execute(
        "SELECT * FROM job_runs WHERE job_id = ? ORDER BY id DESC LIMIT 1", (r["id"],)
    ).fetchone()
    return {
        "id": r["id"],
        "name": r["name"],
        "source": r["source"],
        "source_list": r["source_list"],
        "account": r["account_handle"],
        "fallback": bool(r["fallback"]),
        "max_posts": r["max_posts"],
        "min_likes": r["min_likes"],
        "min_comments": r["min_comments"],
        "category": r["category_slug"],
        "skip_existing": bool(r["skip_existing"]),
        "headless": bool(r["headless"]),
        "delay_min_s": r["delay_min_s"],
        "delay_max_s": r["delay_max_s"],
        "scroll_count": r["scroll_count"],
        "timeout_s": r["timeout_s"],
        "schedule": json.loads(r["schedule_json"]),
        "enabled": bool(r["enabled"]),
        "created_at": r["created_at"],
        "updated_at": r["updated_at"],
        "last_run": run_out(last) if last else None,
    }


def list_jobs(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    return [_out(conn, r) for r in conn.execute(_SELECT + " ORDER BY j.id")]


def get_job(conn: sqlite3.Connection, job_id: int) -> dict[str, Any] | None:
    r = conn.execute(_SELECT + " WHERE j.id = ?", (job_id,)).fetchone()
    return _out(conn, r) if r else None


def _values(conn: sqlite3.Connection, job: ScrapeJobIn) -> tuple[Any, ...]:
    account_id, category_id = _resolve_refs(conn, job)
    return (
        job.name, job.source, job.source_list, account_id, int(job.fallback), job.max_posts,
        job.min_likes, job.min_comments, category_id, int(job.skip_existing), int(job.headless),
        job.delay_min_s, job.delay_max_s, job.scroll_count, job.timeout_s,
        job.schedule.model_dump_json(), int(job.enabled),
    )


_COLS = ("name, source, source_list, account_id, fallback, max_posts, min_likes, min_comments, category_id, "
         "skip_existing, headless, delay_min_s, delay_max_s, scroll_count, timeout_s, schedule_json, enabled")


def create_job(conn: sqlite3.Connection, job: ScrapeJobIn) -> dict[str, Any]:
    ts = now_iso()
    cur = conn.execute(
        f"INSERT INTO scrape_jobs ({_COLS}, created_at, updated_at) VALUES ({', '.join('?' * 19)})",
        (*_values(conn, job), ts, ts),
    )
    conn.commit()
    return get_job(conn, int(cur.lastrowid))  # type: ignore[return-value]


def update_job(conn: sqlite3.Connection, job_id: int, job: ScrapeJobIn) -> dict[str, Any] | None:
    sets = ", ".join(f"{c.strip()} = ?" for c in _COLS.split(","))
    cur = conn.execute(
        f"UPDATE scrape_jobs SET {sets}, updated_at = ? WHERE id = ?",
        (*_values(conn, job), now_iso(), job_id),
    )
    conn.commit()
    return get_job(conn, job_id) if cur.rowcount else None


def delete_job(conn: sqlite3.Connection, job_id: int) -> bool:
    """job_runs giữ lại (job_id → NULL, còn job_name) để lịch sử không mất."""
    cur = conn.execute("DELETE FROM scrape_jobs WHERE id = ?", (job_id,))
    conn.commit()
    return cur.rowcount > 0


# --- job_runs (nhật ký) ---


def run_out(r: sqlite3.Row) -> dict[str, Any]:
    return {k: r[k] for k in r.keys()}


def list_runs(conn: sqlite3.Connection, *, job_id: int | None = None, limit: int = 50) -> list[dict[str, Any]]:
    sql = "SELECT * FROM job_runs"
    args: tuple[Any, ...] = ()
    if job_id is not None:
        sql += " WHERE job_id = ?"
        args = (job_id,)
    sql += " ORDER BY id DESC LIMIT ?"
    return [run_out(r) for r in conn.execute(sql, (*args, max(1, min(limit, 500))))]


def start_job_run(conn: sqlite3.Connection, job: dict[str, Any], *, trigger: str = "manual") -> int:
    cur = conn.execute(
        "INSERT INTO job_runs (job_id, job_name, trigger, status, started_at) VALUES (?, ?, ?, 'running', ?)",
        (job["id"], job["name"], trigger, now_iso()),
    )
    conn.commit()
    return int(cur.lastrowid)


def finish_job_run(conn: sqlite3.Connection, run_id: int, *, status: str, **counts: Any) -> None:
    allowed = {"posts_seen", "posts_new", "posts_skipped", "errors", "accounts_used", "error", "log_rel"}
    extra = {k: v for k, v in counts.items() if k in allowed}
    sets = "".join(f", {k} = ?" for k in extra)
    conn.execute(
        f"UPDATE job_runs SET status = ?, finished_at = ?{sets} WHERE id = ?",
        (status, now_iso(), *extra.values(), run_id),
    )
    conn.commit()


def update_job_run(conn: sqlite3.Connection, run_id: int, **fields: Any) -> None:
    """Ghi tiến độ giữa chừng (huỷ giữa lượt vẫn giữ được số đã đếm)."""
    allowed = {"status", "posts_seen", "posts_new", "posts_skipped", "errors", "accounts_used", "error", "log_rel",
               "finished_at"}
    extra = {k: v for k, v in fields.items() if k in allowed}
    if not extra:
        return
    sets = ", ".join(f"{k} = ?" for k in extra)
    conn.execute(f"UPDATE job_runs SET {sets} WHERE id = ?", (*extra.values(), run_id))
    conn.commit()


def get_job_run(conn: sqlite3.Connection, run_id: int) -> dict[str, Any] | None:
    r = conn.execute("SELECT * FROM job_runs WHERE id = ?", (run_id,)).fetchone()
    return run_out(r) if r else None


def accounts_for_job(conn: sqlite3.Connection, job: dict[str, Any]) -> list[dict[str, Any]]:
    """Tài khoản dùng được (bật + status ok): tài khoản chỉ định đứng đầu; xoay vòng → dùng lâu nhất chưa dùng trước.

    Có tài khoản chỉ định mà fallback = false → chỉ trả đúng tài khoản đó.
    """
    rows = [dict(r) for r in conn.execute(
        """SELECT * FROM accounts WHERE enabled = 1 AND status = 'ok'
           ORDER BY COALESCE(last_used_at, '') ASC, id ASC"""
    )]
    if job["account"]:
        first = [a for a in rows if a["handle"] == job["account"]]
        rest = [a for a in rows if a["handle"] != job["account"]]
        return first + (rest if job["fallback"] else [])
    return rows


def post_exists(conn: sqlite3.Connection, shortcode: str) -> bool:
    return conn.execute("SELECT 1 FROM threads_posts WHERE shortcode = ?", (shortcode,)).fetchone() is not None


def set_category_if_empty(conn: sqlite3.Connection, post_id: int, slug: str | None) -> None:
    """Gán danh mục mặc định của job — không đè danh mục người dùng đã gán tay."""
    if not slug:
        return
    conn.execute(
        """UPDATE threads_posts SET category_id = (SELECT id FROM categories WHERE slug = ?)
           WHERE id = ? AND category_id IS NULL""",
        (slug, post_id),
    )
    conn.commit()
