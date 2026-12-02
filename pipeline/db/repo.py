"""Ghi/đọc: bài, scrape, comment, project, phân tích, TTS cache, nhật ký run, danh mục."""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Iterable

from pipeline.analyze import AnalysisResult, text_hash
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


def upsert_comments(
    conn: sqlite3.Connection,
    *,
    post_id: int,
    scrape_id: int | None,
    comments: Iterable[dict[str, Any]],
) -> list[int]:
    """Trả về comment id theo đúng thứ tự đầu vào (trùng → cùng id)."""
    ts = now_iso()
    ids: list[int] = []
    for c in comments:
        author = str(c["author"])
        text = str(c["text"])
        likes = int(c.get("likes") or 0)
        h = text_hash(text)
        row = conn.execute(
            "SELECT id FROM comments WHERE post_id = ? AND author = ? AND text_hash = ?",
            (post_id, author, h),
        ).fetchone()
        if row is None:
            # input.json đã xuất là text sau clean → chạy lại --manual khớp về comment gốc
            row = conn.execute(
                """SELECT c.id FROM comments c
                   JOIN comment_decisions d ON d.comment_id = c.id
                   WHERE c.post_id = ? AND c.author = ? AND d.text_clean = ?
                   ORDER BY d.analysis_run_id DESC LIMIT 1""",
                (post_id, author, text),
            ).fetchone()
        if row is None:
            cur = conn.execute(
                """INSERT INTO comments
                   (post_id, first_scrape_id, author, text_raw, text_hash, likes,
                    first_seen_at, last_seen_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (post_id, scrape_id, author, text, h, likes, ts, ts),
            )
            ids.append(int(cur.lastrowid))
        else:
            cid = int(row["id"])
            conn.execute(
                "UPDATE comments SET likes = ?, last_seen_at = ? WHERE id = ?", (likes, ts, cid)
            )
            ids.append(cid)
    return ids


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
