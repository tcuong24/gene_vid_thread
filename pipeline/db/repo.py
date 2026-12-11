"""Ghi/đọc: bài, scrape, comment, project, phân tích, TTS cache, nhật ký run, danh mục."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from pipeline.analyze import AnalysisResult
from pipeline.db.core import now_iso


# --- Bài + scrape + comment ---


def find_post_for_project(conn: sqlite3.Connection, project: str) -> int | None:
    row = conn.execute("SELECT post_id FROM projects WHERE name = ?", (project,)).fetchone()
    return row["post_id"] if row else None


def upsert_post(
    conn: sqlite3.Connection,
    *,
    shortcode: str | None,
    url: str | None,
    author: str,
    text_raw: str,
    likes: int,
    reply_count: int | None,
    scraped: bool,
    fallback_post_id: int | None = None,
    posted_at: str | None = None,
    job_run_id: int | None = None,
) -> int:
    """
    Khớp theo shortcode; bài manual (không shortcode) khớp theo post của project
    (fallback_post_id) hoặc (author, text_raw).
    """
    ts = now_iso()
    row = None
    if shortcode:
        row = conn.execute("SELECT id FROM threads_posts WHERE shortcode = ?", (shortcode,)).fetchone()
    if row is None and fallback_post_id is not None:
        row = conn.execute(
            "SELECT id FROM threads_posts WHERE id = ? AND (shortcode IS NULL OR shortcode = ?)",
            (fallback_post_id, shortcode),
        ).fetchone()
    if row is None and not shortcode:
        row = conn.execute(
            "SELECT id FROM threads_posts WHERE shortcode IS NULL AND author = ? AND text_raw = ?",
            (author, text_raw),
        ).fetchone()

    if row is None:
        cur = conn.execute(
            """INSERT INTO threads_posts
               (shortcode, url, author, text_raw, likes, reply_count, first_seen_at, last_scraped_at,
                posted_at, first_job_run_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (shortcode, url, author, text_raw, likes, reply_count, ts, ts if scraped else None,
             posted_at, job_run_id),
        )
        return int(cur.lastrowid)

    post_id = int(row["id"])
    # reply_count / last_scraped_at chỉ cập nhật khi thật sự cào được
    conn.execute(
        """UPDATE threads_posts SET
             shortcode = COALESCE(shortcode, ?), url = COALESCE(?, url),
             author = ?, text_raw = ?, likes = ?,
             reply_count = COALESCE(?, reply_count),
             last_scraped_at = CASE WHEN ? THEN ? ELSE last_scraped_at END,
             posted_at = COALESCE(?, posted_at)
           WHERE id = ?""",
        (shortcode, url, author, text_raw, likes, reply_count, int(scraped), ts, posted_at, post_id),
    )
    return post_id


def start_scrape(
    conn: sqlite3.Connection,
    *,
    url: str,
    engine: str,
    used_session: bool,
    job_run_id: int | None = None,
    account_id: int | None = None,
) -> int:
    cur = conn.execute(
        """INSERT INTO scrape_runs (url, engine, used_session, status, started_at, job_run_id, account_id)
           VALUES (?, ?, ?, 'running', ?, ?, ?)""",
        (url, engine, int(used_session), now_iso(), job_run_id, account_id),
    )
    conn.commit()
    return int(cur.lastrowid)


def finish_scrape(
    conn: sqlite3.Connection,
    scrape_id: int,
    *,
    status: str,
    post_id: int | None = None,
    payload_count: int | None = None,
    reply_count_seen: int | None = None,
    comments_found: int | None = None,
    debug_dump_rel: str | None = None,
    error: str | None = None,
) -> None:
    conn.execute(
        """UPDATE scrape_runs SET status = ?, post_id = ?, payload_count = ?,
             reply_count_seen = ?, comments_found = ?, debug_dump_rel = ?, error = ?,
             finished_at = ?
           WHERE id = ?""",
        (status, post_id, payload_count, reply_count_seen, comments_found,
         debug_dump_rel, error, now_iso(), scrape_id),
    )
    conn.commit()


def manual_picks(conn: sqlite3.Connection, comment_ids: list[int]) -> tuple[dict[int, tuple[str, int | None]], bool]:
    """Lựa chọn tay của các comment: ({comment_id: (pick, rank)}, manual_fill của bài)."""
    if not comment_ids:
        return {}, False
    marks = ",".join("?" * len(comment_ids))
    rows = conn.execute(
        f"SELECT id, post_id, manual_pick, manual_rank FROM comments WHERE id IN ({marks})", comment_ids
    ).fetchall()
    picks = {int(x["id"]): (x["manual_pick"], x["manual_rank"]) for x in rows if x["manual_pick"]}
    fill = False
    if rows:
        post = conn.execute("SELECT manual_fill FROM threads_posts WHERE id = ?", (rows[0]["post_id"],)).fetchone()
        fill = bool(post and post["manual_fill"])
    return picks, fill


# --- Project + phân tích ---


def ensure_project(conn: sqlite3.Connection, name: str, *, post_id: int | None = None) -> int:
    ts = now_iso()
    timeline_rel = f"projects/{name}/timeline.json"
    row = conn.execute("SELECT id FROM projects WHERE name = ?", (name,)).fetchone()
    if row is None:
        cur = conn.execute(
            """INSERT INTO projects (name, post_id, timeline_rel, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?)""",
            (name, post_id, timeline_rel, ts, ts),
        )
        conn.commit()
        return int(cur.lastrowid)
    pid = int(row["id"])
    if post_id is not None:
        conn.execute(
            "UPDATE projects SET post_id = ?, updated_at = ? WHERE id = ?", (post_id, ts, pid)
        )
        conn.commit()
    return pid


def save_analysis(
    conn: sqlite3.Connection,
    *,
    project_id: int,
    scrape_run_id: int | None,
    result: AnalysisResult,
    comment_ids: list[int],
    summary_rel: str | None,
) -> int:
    """Ghi analysis_runs + comment_decisions, đặt làm bản active của project."""
    ts = now_iso()
    cur = conn.execute(
        """INSERT INTO analysis_runs
           (project_id, scrape_run_id, params_json, post_text_clean, post_est_duration,
            n_scraped, n_rejected, n_kept, n_selected, est_total_duration, summary_rel, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (project_id, scrape_run_id, result.params.model_dump_json(), result.post_text_clean,
         result.post_est_duration, len(result.decisions), result.count("rejected"),
         result.count("kept"), result.count("selected"), result.est_total_duration,
         summary_rel, ts),
    )
    aid = int(cur.lastrowid)
    for d in result.decisions:
        # Cùng comment xuất hiện hai lần trong input → giữ quyết định đầu tiên
        conn.execute(
            """INSERT OR IGNORE INTO comment_decisions
               (analysis_run_id, comment_id, text_clean, char_len, est_duration,
                decision, reason, rank)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (aid, comment_ids[d.index], d.text_clean, d.char_len, d.est_duration,
             d.decision, d.reason, d.rank),
        )
    conn.execute(
        "UPDATE projects SET active_analysis_id = ?, updated_at = ? WHERE id = ?",
        (aid, ts, project_id),
    )
    conn.commit()
    return aid


# --- TTS cache ---


def upsert_tts(
    conn: sqlite3.Connection,
    *,
    key: str,
    voice: str,
    text: str,
    audio_rel: str,
    duration: float,
    words_source: str,
) -> None:
    ts = now_iso()
    conn.execute(
        """INSERT INTO tts_cache
           (key, voice, text, audio_rel, duration, words_source, created_at, last_used_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             audio_rel = excluded.audio_rel, duration = excluded.duration,
             last_used_at = excluded.last_used_at""",
        (key, voice, text, audio_rel, duration, words_source, ts, ts),
    )
    conn.commit()


# --- Nhật ký build / render (không phải hàng đợi job) ---


def start_run(conn: sqlite3.Connection, *, project_id: int, kind: str, args: dict[str, Any]) -> int:
    cur = conn.execute(
        """INSERT INTO runs (project_id, kind, args_json, status, started_at)
           VALUES (?, ?, ?, 'running', ?)""",
        (project_id, kind, json.dumps(args, ensure_ascii=False, default=str), now_iso()),
    )
    conn.commit()
    return int(cur.lastrowid)


def finish_run(
    conn: sqlite3.Connection,
    run_id: int,
    *,
    status: str,
    output_rel: str | None = None,
    duration_s: float | None = None,
    error: str | None = None,
    log_rel: str | None = None,
) -> None:
    conn.execute(
        """UPDATE runs SET status = ?, output_rel = ?, duration_s = ?, error = ?, log_rel = ?,
             finished_at = ? WHERE id = ?""",
        (status, output_rel, duration_s, error, log_rel, now_iso(), run_id),
    )
    conn.commit()


# --- Quản lý project (màn Project của app): đọc tổng quan, đổi tên / nhân bản / thùng rác ---
# Các hàm ghi ở đây KHÔNG commit: route gom nhiều bước (đổi thư mục + DB) rồi tự commit / rollback.

_RUN_COLS = "r.id, r.kind, r.status, r.error, r.output_rel, r.log_rel, r.duration_s, r.started_at, r.finished_at"


def project_overview(conn: sqlite3.Connection) -> dict[str, dict[str, Any]]:
    """{tên: {post_id, author, text, last_run}} cho mọi project trong DB.

    last_run = lượt build/render mới nhất, bỏ qua dòng error='busy' (bấm khi đang bận, chưa chạy thật).
    """
    out: dict[str, dict[str, Any]] = {}
    for r in conn.execute(
        """SELECT p.id, p.name, p.post_id, t.author, t.text_raw
           FROM projects p LEFT JOIN threads_posts t ON t.id = p.post_id"""
    ):
        out[r["name"]] = {"id": r["id"], "post_id": r["post_id"], "author": r["author"],
                          "text": r["text_raw"], "last_run": None}
    by_id = {v["id"]: v for v in out.values()}
    for r in conn.execute(
        f"""SELECT r.project_id, {_RUN_COLS} FROM runs r
            WHERE r.id IN (SELECT MAX(id) FROM runs WHERE COALESCE(error, '') != 'busy' GROUP BY project_id)"""
    ):
        item = by_id.get(r["project_id"])
        if item is not None:
            run = dict(r)
            run.pop("project_id")
            item["last_run"] = run
    return out


def project_runs(conn: sqlite3.Connection, name: str, limit: int = 20) -> list[dict[str, Any]]:
    """Lịch sử build/render của project, mới trước (bỏ dòng 'busy')."""
    return [dict(r) for r in conn.execute(
        f"""SELECT {_RUN_COLS} FROM runs r JOIN projects p ON p.id = r.project_id
            WHERE p.name = ? AND COALESCE(r.error, '') != 'busy' ORDER BY r.id DESC LIMIT ?""",
        (name, limit),
    )]


def _replace_project_prefix(conn: sqlite3.Connection, project_id: int, old: str, new: str) -> None:
    """Đổi 'projects/<old>/…' → 'projects/<new>/…' trong các cột đường dẫn của một project.

    So khớp bằng substr (không dùng LIKE: '_' trong tên project là ký tự đại diện của LIKE).
    """
    o, n = f"projects/{old}/", f"projects/{new}/"
    for table, col in (("segments", "audio_rel"), ("runs", "output_rel"), ("runs", "log_rel"),
                       ("analysis_runs", "summary_rel")):
        conn.execute(
            f"UPDATE {table} SET {col} = ? || substr({col}, ?) WHERE project_id = ? AND substr({col}, 1, ?) = ?",
            (n, len(o) + 1, project_id, len(o), o),
        )
    # args_json của render có {"out": "projects/<old>/render/out.mp4"}; dấu " phía trước giữ đúng ranh giới
    conn.execute(
        "UPDATE runs SET args_json = replace(args_json, ?, ?) WHERE project_id = ? AND instr(args_json, ?) > 0",
        (f'"{o}', f'"{n}', project_id, f'"{o}'),
    )


def project_row(conn: sqlite3.Connection, name: str) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT id, name, post_id, active_analysis_id FROM projects WHERE name = ?", (name,)
    ).fetchone()


def rename_project_rows(conn: sqlite3.Connection, old: str, new: str) -> bool:
    """Đổi tên project trong DB + mọi đường dẫn projects/<old>/. False nếu DB chưa có project này."""
    row = project_row(conn, old)
    if row is None:
        return False
    conn.execute(
        "UPDATE projects SET name = ?, timeline_rel = ?, updated_at = ? WHERE id = ?",
        (new, f"projects/{new}/timeline.json", now_iso(), row["id"]),
    )
    _replace_project_prefix(conn, int(row["id"]), old, new)
    return True


def copy_project_row(conn: sqlite3.Connection, src: str, dst: str) -> int:
    """Dòng project mới `dst` cùng bài + bản phân tích active với `src` (segments/asset do sync_timeline điền)."""
    row = project_row(conn, src)
    ts = now_iso()
    cur = conn.execute(
        """INSERT INTO projects (name, post_id, active_analysis_id, timeline_rel, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (dst, row["post_id"] if row else None, row["active_analysis_id"] if row else None,
         f"projects/{dst}/timeline.json", ts, ts),
    )
    return int(cur.lastrowid)


def trash_project_row(conn: sqlite3.Connection, name: str, trashed_name: str) -> dict[str, Any] | None:
    """Project vào thùng rác: đổi tên dòng thành `trashed_name`, bỏ gắn bài (post_id=NULL → bài trở lại
    "chưa có project"), xoá asset_usages (asset không còn tính là đang dùng). Giữ runs/segments/phân tích.
    Trả {post_id} cũ để khôi phục; None nếu DB chưa có project này."""
    row = project_row(conn, name)
    if row is None:
        return None
    conn.execute(
        "UPDATE projects SET name = ?, post_id = NULL, updated_at = ? WHERE id = ?",
        (trashed_name, now_iso(), row["id"]),
    )
    conn.execute("DELETE FROM asset_usages WHERE project_id = ?", (row["id"],))
    return {"post_id": row["post_id"]}


def restore_project_row(conn: sqlite3.Connection, trashed_name: str, name: str, post_id: int | None) -> bool:
    """Ngược trash_project_row (asset_usages do sync_timeline dựng lại). False nếu không thấy dòng."""
    row = project_row(conn, trashed_name)
    if row is None:
        return False
    if post_id is not None and conn.execute("SELECT 1 FROM threads_posts WHERE id = ?", (post_id,)).fetchone() is None:
        post_id = None  # bài đã bị xoá khỏi kho trong lúc project nằm thùng rác
    conn.execute(
        "UPDATE projects SET name = ?, post_id = ?, updated_at = ? WHERE id = ?",
        (name, post_id, now_iso(), row["id"]),
    )
    return True


# --- Danh mục (gán tay) ---


def add_category(conn: sqlite3.Connection, slug: str, name: str, description: str | None) -> int:
    cur = conn.execute(
        """INSERT INTO categories (slug, name, description, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(slug) DO UPDATE SET name = excluded.name,
             description = COALESCE(excluded.description, categories.description)
           RETURNING id""",
        (slug, name, description, now_iso()),
    )
    cid = int(cur.fetchone()[0])
    conn.commit()
    return cid


def set_project_category(conn: sqlite3.Connection, project: str, slug: str | None) -> None:
    post_id = find_post_for_project(conn, project)
    if post_id is None:
        raise ValueError(f"Project '{project}' chưa có bài trong DB (chạy build trước).")
    cat_id = None
    if slug:
        row = conn.execute("SELECT id FROM categories WHERE slug = ?", (slug,)).fetchone()
        if row is None:
            raise ValueError(f"Không có danh mục '{slug}' (thêm bằng category-add).")
        cat_id = int(row["id"])
    conn.execute("UPDATE threads_posts SET category_id = ? WHERE id = ?", (cat_id, post_id))
    conn.commit()
