"""Đọc/sửa bài trong kho (`threads_posts` + `comments`) cho màn Kho bài / Chi tiết bài.

Trạng thái bài tính ra, không lưu: `project` (đã có project dùng bài) > `error` (lần cào gần nhất lỗi) > `fresh`.
"""

from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field

from pipeline.analyze import AnalysisParams, estimate_duration
from pipeline.db.parts import list_media, list_parts
from pipeline.db.comments import comment_rows, upsert_comments
from pipeline.db.repo import finish_scrape, start_scrape, upsert_post

PostStatus = Literal["fresh", "project", "error"]
Sort = Literal["newest", "likes", "comments"]
Period = Literal["today", "7d", "30d", "all"]
SHORTCODE_RE = re.compile(r"/post/([^/?#]+)")
SENTENCE_END_RE = re.compile(r"(?<=[.!?…])\s|\n")
CHARS_PER_SEC = AnalysisParams().chars_per_sec

_STATUS_SQL = """CASE
  WHEN EXISTS (SELECT 1 FROM projects pr WHERE pr.post_id = p.id) THEN 'project'
  WHEN (SELECT s.status FROM scrape_runs s WHERE s.post_id = p.id ORDER BY s.id DESC LIMIT 1) = 'failed' THEN 'error'
  ELSE 'fresh' END"""

_BASE = f"""
SELECT p.*, c.slug AS category_slug, c.name AS category_name,
  (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id) AS n_comments,
  (SELECT COUNT(*) FROM post_parts pp WHERE pp.post_id = p.id AND pp.excluded = 0) AS n_parts,
  (SELECT COUNT(*) FROM post_media pm WHERE pm.post_id = p.id AND pm.local_path IS NOT NULL) AS n_media,
  av.local_path AS avatar_path,
  COALESCE(p.last_scraped_at, p.first_seen_at) AS scraped_at,
  {_STATUS_SQL} AS status
FROM threads_posts p
LEFT JOIN categories c ON c.id = p.category_id
LEFT JOIN avatars av ON av.author = p.author
"""


def hook_of(text: str) -> str:
    """Câu đầu của bài (dùng làm "Hook" trên card)."""
    first = SENTENCE_END_RE.split(text.strip(), maxsplit=1)[0].strip()
    return first[:160] + ("…" if len(first) > 160 else "")


def _item(r: sqlite3.Row) -> dict[str, Any]:
    text = r["text_raw"] or ""
    return {
        "id": r["id"],
        "shortcode": r["shortcode"],
        "url": r["url"],
        "author": r["author"],
        "text": text[:240] + ("…" if len(text) > 240 else ""),
        "hook": hook_of(text),
        "likes": r["likes"],
        "reply_count": r["reply_count"],
        "comments": r["n_comments"],
        "category": r["category_slug"],
        "category_name": r["category_name"],
        "posted_at": r["posted_at"],
        "scraped_at": r["scraped_at"],
        "status": r["status"],
        "hidden": bool(r["hidden"]),
        "read_sec": round(estimate_duration(text, CHARS_PER_SEC)),
        "parts_count": r["n_parts"],
        "media_count": r["n_media"],
        "avatar": media_url(r["avatar_path"]),
    }


def media_url(local_path: str | None) -> str | None:
    """`media/<shortcode>/<file>` (post_media.local_path) → URL ảnh qua API `GET /api/media/<shortcode>/<file>`."""
    if not local_path or not local_path.startswith("media/"):
        return None
    return "/api/" + local_path


def _media_out(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{"url": u, "width": m["width"], "height": m["height"]}
            for m in rows if (u := media_url(m.get("local_path"))) is not None]


def _cutoff(period: Period) -> str | None:
    now = datetime.now(timezone.utc)
    if period == "all":
        return None
    if period == "today":
        # "Hôm nay" theo giờ máy: nửa đêm local → đổi sang UTC để so với chuỗi ISO trong DB
        local_midnight = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)
        start = local_midnight.astimezone(timezone.utc)
    else:
        start = now - timedelta(days=7 if period == "7d" else 30)
    return start.strftime("%Y-%m-%dT%H:%M:%SZ")


def list_posts(
    conn: sqlite3.Connection,
    *,
    q: str = "",
    status: str = "all",
    min_likes: int = 0,
    period: Period = "all",
    sort: Sort = "newest",
    category: str = "all",
    include_hidden: bool = False,
    page: int = 1,
    page_size: int = 20,
) -> dict[str, Any]:
    where: list[str] = []
    args: list[Any] = []
    if not include_hidden:
        where.append("p.hidden = 0")
    if q.strip():
        term = "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append("(p.author LIKE ? ESCAPE '\\' OR p.text_raw LIKE ? ESCAPE '\\')")
        args += [term, term]
    if min_likes > 0:
        where.append("p.likes >= ?")
        args.append(min_likes)
    cutoff = _cutoff(period)
    if cutoff:
        where.append("COALESCE(p.last_scraped_at, p.first_seen_at) >= ?")
        args.append(cutoff)
    if category == "none":
        where.append("p.category_id IS NULL")
    elif category != "all":
        where.append("c.slug = ?")
        args.append(category)
    inner = _BASE + (" WHERE " + " AND ".join(where) if where else "")
    outer_where = ""
    if status != "all":
        outer_where = " WHERE status = ?"
        args.append(status)
    order = {
        "newest": "scraped_at DESC, id DESC",
        "likes": "likes DESC, id DESC",
        "comments": "COALESCE(reply_count, n_comments) DESC, id DESC",
    }[sort]
    sql = f"SELECT * FROM ({inner}){outer_where}"
    total = conn.execute(f"SELECT COUNT(*) FROM ({sql})", args).fetchone()[0]
    page_size = max(1, min(page_size, 100))
    pages = max(1, -(-total // page_size))
    page = max(1, min(page, pages))
    rows = conn.execute(f"{sql} ORDER BY {order} LIMIT ? OFFSET ?", (*args, page_size, (page - 1) * page_size))

    # Đếm theo danh mục cho thanh chip (mọi bài chưa ẩn, không theo bộ lọc khác)
    counts = {"all": 0, "none": 0}
    for r in conn.execute(
        """SELECT c.slug, COUNT(*) n FROM threads_posts p LEFT JOIN categories c ON c.id = p.category_id
           WHERE p.hidden = 0 GROUP BY c.slug"""
    ):
        counts[r["slug"] or "none"] = r["n"]
        counts["all"] += r["n"]
    return {"items": [_item(r) for r in rows], "total": total, "page": page, "pages": pages,
            "page_size": page_size, "category_counts": counts}


def get_post(conn: sqlite3.Connection, post_id: int) -> dict[str, Any] | None:
    r = conn.execute(_BASE + " WHERE p.id = ?", (post_id,)).fetchone()
    if r is None:
        return None
    post = _item(r)
    post["text"] = r["text_raw"]
    post["first_seen_at"] = r["first_seen_at"]

    projects = [dict(x) for x in conn.execute(
        "SELECT name, active_analysis_id, updated_at FROM projects WHERE post_id = ? ORDER BY updated_at DESC",
        (post_id,),
    )]
    post["projects"] = [{"name": p["name"], "updated_at": p["updated_at"]} for p in projects]

    # Quyết định lọc lấy từ phân tích active của project mới nhất dùng bài này (nếu có)
    analysis_id = next((p["active_analysis_id"] for p in projects if p["active_analysis_id"]), None)
    decisions: dict[int, sqlite3.Row] = {}
    if analysis_id:
        decisions = {d["comment_id"]: d for d in conn.execute(
            "SELECT * FROM comment_decisions WHERE analysis_run_id = ?", (analysis_id,))}
    comments = []
    for c in comment_rows(conn, post_id):
        d = decisions.get(c["id"])
        comments.append({
            "id": c["id"], "parent_id": c["parent_id"], "author": c["author"], "avatar": media_url(c["avatar_path"]), "text": c["text_raw"], "likes": c["likes"],
            "first_seen_at": c["first_seen_at"],
            "decision": d["decision"] if d else None, "reason": d["reason"] if d else None,
            "rank": d["rank"] if d else None,
            "pick": c["manual_pick"], "pick_rank": c["manual_rank"],
            "est_duration": d["est_duration"] if d else round(estimate_duration(c["text_raw"], CHARS_PER_SEC), 1),
        })
    post["comments_list"] = comments
    post["manual_fill"] = bool(r["manual_fill"])
    post["analysis_id"] = analysis_id
    post["scrapes"] = [dict(s) for s in conn.execute(
        """SELECT s.id, s.engine, s.status, s.comments_found, s.reply_count_seen, s.error, s.debug_dump_rel,
                  s.started_at, a.handle AS account
           FROM scrape_runs s LEFT JOIN accounts a ON a.id = s.account_id
           WHERE s.post_id = ? ORDER BY s.id DESC LIMIT 10""",
        (post_id,),
    )]
    # Chuỗi bài: ảnh bài gốc + phần tự nối (kể cả phần đã loại, để app hiện nút "Hoàn tác")
    post["media"] = _media_out(list_media(conn, post_id, 1))
    post["parts"] = [
        {"idx": p["idx"], "text": p["text"], "likes": p["likes"], "excluded": p["excluded"],
         "media": _media_out(p["media"])}
        for p in list_parts(conn, post_id, include_excluded=True)
    ]
    return post


def update_post(conn: sqlite3.Connection, post_id: int, *, category: str | None = ..., hidden: bool | None = None) -> bool:  # type: ignore[assignment]
    """`category`: slug, 'none' / None = bỏ phân loại, bỏ qua (Ellipsis) = không đổi."""
    if conn.execute("SELECT 1 FROM threads_posts WHERE id = ?", (post_id,)).fetchone() is None:
        return False
    if category is not ...:
        cat_id = None
        if category and category != "none":
            row = conn.execute("SELECT id FROM categories WHERE slug = ?", (category,)).fetchone()
            if row is None:
                raise ValueError(f"Không có danh mục '{category}'")
            cat_id = int(row["id"])
        conn.execute("UPDATE threads_posts SET category_id = ? WHERE id = ?", (cat_id, post_id))
    if hidden is not None:
        conn.execute("UPDATE threads_posts SET hidden = ? WHERE id = ?", (int(hidden), post_id))
    conn.commit()
    return True


# --- Chọn comment bằng tay ---


class CommentPick(BaseModel):
    id: int
    pick: Literal["include", "exclude"] | None = None
    rank: int | None = Field(None, ge=1)


class PicksIn(BaseModel):
    picks: list[CommentPick] = Field(default_factory=list, max_length=5000)
    fill: bool | None = None


def set_picks(conn: sqlite3.Connection, post_id: int, data: PicksIn) -> bool:
    """Ghi chọn/loại tay cho các comment trong `data` (comment không nhắc tới giữ nguyên). False nếu không có bài."""
    if conn.execute("SELECT 1 FROM threads_posts WHERE id = ?", (post_id,)).fetchone() is None:
        return False
    ids = {int(x["id"]) for x in conn.execute("SELECT id FROM comments WHERE post_id = ?", (post_id,))}
    bad = [x.id for x in data.picks if x.id not in ids]
    if bad:
        raise ValueError(f"Comment không thuộc bài {post_id}: {bad[:5]}")
    for x in data.picks:
        rank = x.rank if x.pick == "include" else None
        conn.execute("UPDATE comments SET manual_pick = ?, manual_rank = ? WHERE id = ?", (x.pick, rank, x.id))
    if data.fill is not None:
        conn.execute("UPDATE threads_posts SET manual_fill = ? WHERE id = ?", (int(data.fill), post_id))
    conn.commit()
    return True


# --- Nhập tay (khi cào lỗi) ---


class ManualComment(BaseModel):
    author: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=5000)
    likes: int = Field(0, ge=0)


class ManualPost(BaseModel):
    author: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=20_000)
    likes: int = Field(0, ge=0)
    url: str | None = Field(None, max_length=500)
    comments: list[ManualComment] = Field(default_factory=list, max_length=1000)


def create_manual_post(conn: sqlite3.Connection, data: ManualPost) -> dict[str, Any]:
    """Ghi bài nhập tay như một lần cào engine='manual'; có URL trùng shortcode thì cập nhật bài đó."""
    url = (data.url or "").strip() or None
    m = SHORTCODE_RE.search(url or "")
    scrape_id = start_scrape(conn, url=url or "manual://app", engine="manual", used_session=False)
    post_id = upsert_post(
        conn,
        shortcode=m.group(1) if m else None,
        url=url,
        author=data.author.strip().lstrip("@"),
        text_raw=data.text,
        likes=data.likes,
        reply_count=None,
        scraped=False,
    )
    upsert_comments(
        conn, post_id=post_id, scrape_id=scrape_id,
        comments=[{"author": c.author.strip().lstrip("@"), "text": c.text, "likes": c.likes} for c in data.comments],
    )
    finish_scrape(conn, scrape_id, status="ok", post_id=post_id, comments_found=len(data.comments))
    return get_post(conn, post_id)  # type: ignore[return-value]


# --- Danh mục ---


def list_categories(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute(
        """SELECT c.slug, c.name, c.description,
                  (SELECT COUNT(*) FROM threads_posts p WHERE p.category_id = c.id AND p.hidden = 0) AS posts
           FROM categories c ORDER BY c.name"""
    )]


__all__ = [
    "ManualPost", "create_manual_post", "get_post", "hook_of", "list_categories", "list_posts", "update_post",
]
