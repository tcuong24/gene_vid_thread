"""Comment của bài + trả lời lồng (`comments.parent_id`) — xem docs/DB.md mục 4h."""

from __future__ import annotations

import hashlib
import sqlite3
from typing import Any, Iterable

from pipeline.analyze import normalize_for_hash, text_hash
from pipeline.db.core import now_iso


def _hash(text: str, parent_id: int | None) -> str:
    """Khoá bỏ trùng. Trả lời lồng trộn thêm id comment cha: "cảm ơn" ở hai nhánh là hai comment khác nhau
    (UNIQUE của bảng chỉ có post_id + author + text_hash)."""
    if parent_id is None:
        return text_hash(text)
    return hashlib.sha1(f"{normalize_for_hash(text)}\n>{parent_id}".encode("utf-8")).hexdigest()


def upsert_comments(
    conn: sqlite3.Connection,
    *,
    post_id: int,
    scrape_id: int | None,
    comments: Iterable[dict[str, Any]],
) -> list[int]:
    """Trả về comment id theo đúng thứ tự đầu vào (trùng → cùng id).

    `parent` (tuỳ chọn) = vị trí comment cha trong `comments`; cha phải đứng trước con.
    """
    ts = now_iso()
    items = list(comments)
    ids: dict[int, int] = {}
    # Cấp 1 trước: biết dòng nào đang là comment cấp 1 thật thì không chuyển nhầm nó vào nhánh
    for i in sorted(range(len(items)), key=lambda k: (items[k].get("parent") is not None, k)):
        c = items[i]
        author, text, likes = str(c["author"]), str(c["text"]), int(c.get("likes") or 0)
        parent_id = ids[c["parent"]] if c.get("parent") is not None else None
        h = _hash(text, parent_id)
        find = "SELECT id FROM comments WHERE post_id = ? AND author = ? AND text_hash = ?"
        row = conn.execute(find, (post_id, author, h)).fetchone()
        if row is None and parent_id is not None:
            # Lượt cào trước (chưa có trả lời lồng) ghi nhầm là cấp 1 → chuyển vào nhánh, giữ lựa chọn tay
            old = conn.execute(find + " AND parent_id IS NULL", (post_id, author, text_hash(text))).fetchone()
            if old is not None and old["id"] not in ids.values() and old["id"] != parent_id:
                conn.execute("UPDATE comments SET parent_id = ?, text_hash = ? WHERE id = ?", (parent_id, h, old["id"]))
                row = old
        if row is None:
            # input.json đã xuất là text sau clean → chạy lại --manual khớp về comment gốc
            row = conn.execute(
                """SELECT c.id FROM comments c
                   JOIN comment_decisions d ON d.comment_id = c.id
                   WHERE c.post_id = ? AND c.author = ? AND d.text_clean = ?
                   ORDER BY c.parent_id IS ? DESC, d.analysis_run_id DESC LIMIT 1""",
                (post_id, author, text, parent_id),
            ).fetchone()
        if row is None:
            cur = conn.execute(
                """INSERT INTO comments
                   (post_id, first_scrape_id, author, text_raw, text_hash, likes,
                    first_seen_at, last_seen_at, parent_id)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (post_id, scrape_id, author, text, h, likes, ts, ts, parent_id),
            )
            ids[i] = int(cur.lastrowid or 0)
        else:
            ids[i] = int(row["id"])
            conn.execute("UPDATE comments SET likes = ?, last_seen_at = ? WHERE id = ?", (likes, ts, ids[i]))
    return [ids[i] for i in range(len(items))]


def comment_rows(conn: sqlite3.Connection, post_id: int) -> list[dict[str, Any]]:
    """Mọi comment của bài: cấp 1 theo like giảm dần, trả lời lồng ngay sau comment cha.

    Mỗi dòng thêm `parent` = vị trí comment cha trong danh sách trả về (None = cấp 1) và `avatar_path`.
    """
    rows = [dict(r) for r in conn.execute(
        """SELECT c.*, av.local_path AS avatar_path FROM comments c LEFT JOIN avatars av ON av.author = c.author
           WHERE c.post_id = ? ORDER BY c.likes DESC, c.id""", (post_id,))]
    children: dict[int | None, list[dict[str, Any]]] = {}
    for r in rows:
        children.setdefault(r["parent_id"], []).append(r)
    out: list[dict[str, Any]] = []

    def add(parent_id: int | None, index: int | None) -> None:
        for r in children.get(parent_id, []):
            out.append({**r, "parent": index})
            add(r["id"], len(out) - 1)

    add(None, None)
    return out


if __name__ == "__main__":
    # Smoke trên DB tạm (không đụng data/threads.db)
    import tempfile
    from pathlib import Path

    from pipeline.db.core import connect
    from pipeline.db.repo import upsert_post

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        conn = connect(Path(tmp) / "t.db")
        pid = upsert_post(conn, shortcode="S", url="u", author="A", text_raw="bài", likes=0, reply_count=0, scraped=True)

        def c(author: str, text: str, parent: int | None = None, likes: int = 0) -> dict[str, object]:
            return {"author": author, "text": text, "likes": likes, "parent": parent}

        def tree() -> list[tuple[str, str, int | None]]:
            return [(r["author"], r["text_raw"], r["parent"]) for r in comment_rows(conn, pid)]

        # Kho cũ: "ok bạn" từng bị ghi nhầm là comment cấp 1, người dùng đã chọn tay
        old = upsert_comments(conn, post_id=pid, scrape_id=None, comments=[{"author": "b", "text": "ok bạn", "likes": 1}])
        conn.execute("UPDATE comments SET manual_pick = 'include' WHERE id = ?", old)
        batch = [c("c", "hai", None, 9), c("A", "cảm ơn", 0), c("b", "một", None, 5), c("A", "cảm ơn", 2), c("b", "ok bạn", 3, 2)]
        ids = upsert_comments(conn, post_id=pid, scrape_id=None, comments=batch)
        assert len(set(ids)) == 5 and ids[4] == old[0], ids  # cùng lời ở hai nhánh = hai dòng; dòng cũ được chuyển vào nhánh
        want = [("c", "hai", None), ("A", "cảm ơn", 0), ("b", "một", None), ("A", "cảm ơn", 2), ("b", "ok bạn", 3)]
        assert tree() == want, tree()
        assert conn.execute("SELECT manual_pick FROM comments WHERE id = ?", old).fetchone()[0] == "include"
        assert upsert_comments(conn, post_id=pid, scrape_id=None, comments=batch) == ids and tree() == want  # cào lại không nhân đôi
        # Cùng người, cùng lời ở cấp 1 và trong nhánh, cùng một lượt → hai dòng, bất kể thứ tự
        both = [c("c", "hai", None, 9), c("d", "ừ", 0), c("d", "ừ", None)]
        got = upsert_comments(conn, post_id=pid, scrape_id=None, comments=both)
        assert len(set(got)) == 3 and len(tree()) == 7
        assert upsert_comments(conn, post_id=pid, scrape_id=None, comments=both) == got
        conn.close()
    print("comments.py smoke ok")
