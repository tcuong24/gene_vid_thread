"""Phần tác giả tự nối (`post_parts`) + ảnh của bài/phần (`post_media`) — xem docs/DB.md mục 4f."""

from __future__ import annotations

import sqlite3
from typing import Any, Iterable
from urllib.parse import urlsplit

from pipeline.db.core import now_iso


def media_key(url: str | None) -> str:
    """Tên file trên CDN: giữ nguyên giữa các lần cào, chỉ phần `?…` (chữ ký, hạn dùng) đổi."""
    return urlsplit(url or "").path.rsplit("/", 1)[-1]


def upsert_parts(conn: sqlite3.Connection, *, post_id: int, parts: Iterable[dict[str, Any]],
                 thread_length: int | None = None) -> None:
    """Ghi/cập nhật phần 2..N; giữ cờ `excluded` người dùng đã đặt (theo bài `code`, không theo vị trí).

    Tác giả xoá một phần thì các phần sau dồn lên: vị trí đổi sang bài khác → bỏ dòng ảnh của bài cũ ở đó.
    `thread_length` (Threads báo) → gỡ phần nằm ngoài chuỗi; None = không rõ → không gỡ. Phần chỉ vắng trong
    payload (chưa cuộn tới) vẫn giữ.
    """
    ts = now_iso()
    parts = list(parts)
    before = conn.execute("SELECT idx, code, excluded FROM post_parts WHERE post_id = ?", (post_id,)).fetchall()
    code_at = {r["idx"]: r["code"] for r in before}
    excluded_of = {r["code"]: r["excluded"] for r in before if r["code"]}
    if thread_length is not None:
        last = max([thread_length, *(int(p["idx"]) for p in parts)])
        conn.execute("DELETE FROM post_parts WHERE post_id = ? AND idx > ?", (post_id, last))
        conn.execute("DELETE FROM post_media WHERE post_id = ? AND part_idx > ?", (post_id, last))
    for p in parts:
        idx, code = int(p["idx"]), p.get("code")
        if code and code_at.get(idx) and code_at[idx] != code:
            conn.execute("DELETE FROM post_parts WHERE post_id = ? AND idx = ?", (post_id, idx))
            conn.execute("DELETE FROM post_media WHERE post_id = ? AND part_idx = ?", (post_id, idx))
        conn.execute(
            """INSERT INTO post_parts (post_id, idx, code, text_raw, likes, posted_at, first_seen_at, last_seen_at,
                                       excluded)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (post_id, idx) DO UPDATE SET
                 code = excluded.code, text_raw = excluded.text_raw, likes = excluded.likes,
                 posted_at = COALESCE(excluded.posted_at, post_parts.posted_at), last_seen_at = excluded.last_seen_at""",
            (post_id, idx, code, str(p["text"]), int(p.get("likes") or 0), p.get("posted_at"), ts, ts,
             excluded_of.get(code, 0)),
        )
    conn.commit()


def upsert_media(conn: sqlite3.Connection, *, post_id: int, media: Iterable[dict[str, Any]]) -> None:
    """Ghi/cập nhật ảnh. Cùng ảnh mà lần này tải lỗi (local_path None) → giữ file đã có; ảnh khác → không giữ.

    `media` chứa đủ ảnh của mỗi phần có mặt → phần nào ít ảnh hơn trước thì bỏ dòng thừa.
    """
    media = list(media)
    for part_idx in {int(m["part_idx"]) for m in media}:
        last = max(int(m["idx"]) for m in media if int(m["part_idx"]) == part_idx)
        conn.execute("DELETE FROM post_media WHERE post_id = ? AND part_idx = ? AND idx > ?", (post_id, part_idx, last))
    for m in media:
        old = conn.execute("SELECT source_url FROM post_media WHERE post_id = ? AND part_idx = ? AND idx = ?",
                           (post_id, int(m["part_idx"]), int(m["idx"]))).fetchone()
        if old is not None and media_key(old["source_url"]) != media_key(m.get("source_url")):
            conn.execute("UPDATE post_media SET local_path = NULL WHERE post_id = ? AND part_idx = ? AND idx = ?",
                         (post_id, int(m["part_idx"]), int(m["idx"])))
        conn.execute(
            """INSERT INTO post_media (post_id, part_idx, idx, kind, local_path, width, height, source_url)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (post_id, part_idx, idx) DO UPDATE SET
                 kind = excluded.kind, width = excluded.width, height = excluded.height,
                 source_url = excluded.source_url,
                 local_path = COALESCE(excluded.local_path, post_media.local_path)""",
            (post_id, int(m["part_idx"]), int(m["idx"]), m["kind"], m.get("local_path"), m.get("width"),
             m.get("height"), m.get("source_url")),
        )
    conn.commit()


def list_media(conn: sqlite3.Connection, post_id: int, part_idx: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        """SELECT part_idx, idx, kind, local_path, width, height, source_url FROM post_media
           WHERE post_id = ? AND part_idx = ? ORDER BY idx""",
        (post_id, part_idx),
    ).fetchall()
    return [dict(r) for r in rows]


def list_parts(conn: sqlite3.Connection, post_id: int, *, include_excluded: bool = False) -> list[dict[str, Any]]:
    """Phần 2..N theo thứ tự, kèm `media`; mặc định bỏ phần người dùng đã loại."""
    rows = conn.execute(
        "SELECT idx, code, text_raw, likes, posted_at, excluded FROM post_parts WHERE post_id = ? ORDER BY idx",
        (post_id,),
    ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        if r["excluded"] and not include_excluded:
            continue
        out.append({"idx": r["idx"], "code": r["code"], "text": r["text_raw"], "likes": r["likes"],
                    "posted_at": r["posted_at"], "excluded": bool(r["excluded"]),
                    "media": list_media(conn, post_id, r["idx"])})
    return out


def set_part_excluded(conn: sqlite3.Connection, post_id: int, idx: int, excluded: bool) -> bool:
    cur = conn.execute("UPDATE post_parts SET excluded = ? WHERE post_id = ? AND idx = ?",
                       (1 if excluded else 0, post_id, idx))
    conn.commit()
    return cur.rowcount > 0


if __name__ == "__main__":
    # Smoke trên DB tạm (không đụng data/threads.db)
    import tempfile
    from pathlib import Path

    from pipeline.db.core import connect
    from pipeline.db.repo import upsert_post

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        conn = connect(Path(tmp) / "t.db")
        assert conn.execute("PRAGMA user_version").fetchone()[0] >= 5
        pid = upsert_post(conn, shortcode="ABC", url="u", author="a", text_raw="p1", likes=1,
                          reply_count=0, scraped=True)
        parts = [{"idx": 2, "code": "B", "text": "p2", "likes": 3, "posted_at": None},
                 {"idx": 3, "code": "C", "text": "p3", "likes": 0, "posted_at": None}]
        media = [{"part_idx": 1, "idx": 0, "kind": "image", "local_path": "media/ABC/1_0.jpg", "width": 10,
                  "height": 5, "source_url": "http://x/1"},
                 {"part_idx": 2, "idx": 0, "kind": "video_cover", "local_path": "media/ABC/2_0.jpg", "width": 10,
                  "height": 5, "source_url": "http://x/2"},
                 {"part_idx": 2, "idx": 1, "kind": "image", "local_path": None, "width": 10, "height": 5,
                  "source_url": "http://x/3"}]
        upsert_parts(conn, post_id=pid, parts=parts)
        upsert_media(conn, post_id=pid, media=media)
        assert set_part_excluded(conn, pid, 3, True) is True
        assert set_part_excluded(conn, pid, 9, True) is False
        # Cào lại: link mới, tải lỗi (local_path None) → giữ file cũ, giữ excluded, không nhân đôi
        again = [dict(m, local_path=None, source_url=m["source_url"] + "?new") for m in media]
        upsert_parts(conn, post_id=pid, parts=[dict(p, likes=p["likes"] + 1) for p in parts])
        upsert_media(conn, post_id=pid, media=again)
        assert conn.execute("SELECT COUNT(*) FROM post_parts").fetchone()[0] == 2
        assert conn.execute("SELECT COUNT(*) FROM post_media").fetchone()[0] == 3
        got = list_parts(conn, pid)
        assert [p["idx"] for p in got] == [2] and got[0]["likes"] == 4, got
        assert [m["local_path"] for m in got[0]["media"]] == ["media/ABC/2_0.jpg", None], got[0]["media"]
        assert [p["idx"] for p in list_parts(conn, pid, include_excluded=True)] == [2, 3]
        assert [p["excluded"] for p in list_parts(conn, pid, include_excluded=True)] == [False, True]
        assert [m["local_path"] for m in list_media(conn, pid, 1)] == ["media/ABC/1_0.jpg"]
        # Tác giả xoá phần 2: phần 3 (code C, đang bị loại) dồn lên vị trí 2, chuỗi còn 2 → cờ loại đi theo bài, không theo số
        upsert_parts(conn, post_id=pid, parts=[dict(parts[1], idx=2)], thread_length=2)
        now = list_parts(conn, pid, include_excluded=True)
        assert [(p["idx"], p["code"], p["excluded"]) for p in now] == [(2, "C", True)], now
        assert list_media(conn, pid, 2) == []  # ảnh của bài B không dính sang bài C
        assert len(list_media(conn, pid, 1)) == 1  # bài gốc không đụng
        # Payload thiếu phần (không cuộn tới) hoặc không rõ độ dài → không gỡ gì
        upsert_parts(conn, post_id=pid, parts=parts, thread_length=3)
        upsert_parts(conn, post_id=pid, parts=parts[:1], thread_length=3)
        upsert_parts(conn, post_id=pid, parts=[], thread_length=None)
        assert [(p["code"], p["excluded"]) for p in list_parts(conn, pid, include_excluded=True)] == [("B", False), ("C", True)]
        # Băng ảnh ngắn lại → bỏ ảnh thừa; lượt không thấy ảnh nào → giữ
        more = [dict(media[0], idx=i) for i in range(3)]
        upsert_media(conn, post_id=pid, media=more)
        upsert_media(conn, post_id=pid, media=more[:2])
        assert len(list_media(conn, pid, 1)) == 2
        upsert_media(conn, post_id=pid, media=[])
        assert len(list_media(conn, pid, 1)) == 2
        # Ảnh khác ở cùng vị trí mà tải lỗi → không giữ file của ảnh cũ
        upsert_media(conn, post_id=pid, media=[dict(more[0], local_path=None, source_url="http://x/khac.jpg"), more[1]])
        assert [m["local_path"] for m in list_media(conn, pid, 1)] == [None, "media/ABC/1_0.jpg"]
        upsert_parts(conn, post_id=pid, parts=[], thread_length=1)  # không còn là chuỗi
        assert list_parts(conn, pid, include_excluded=True) == []
        conn.close()
    print("parts.py smoke ok")
