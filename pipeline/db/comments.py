"""Comment của bài + trả lời lồng (`comments.parent_id`) — xem docs/DB.md mục 4h."""

from __future__ import annotations

import hashlib
import sqlite3
from typing import Any, Iterable, Literal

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


def set_comment_pick(conn: sqlite3.Connection, comment_id: int, pick: Literal["include", "exclude"] | None) -> None:
    """Chọn / loại tay một comment (thêm hoặc xoá ở tab Đoạn & giọng). Chọn thêm → xếp sau các comment đã chọn tay."""
    rank = None
    if pick == "include":
        row = conn.execute(
            """SELECT MAX(manual_rank) FROM comments
               WHERE post_id = (SELECT post_id FROM comments WHERE id = ?) AND manual_pick = 'include'""",
            (comment_id,),
        ).fetchone()
        rank = (row[0] or 0) + 1
    conn.execute("UPDATE comments SET manual_pick = ?, manual_rank = ? WHERE id = ?", (pick, rank, comment_id))
    conn.commit()


def segment_comment_id(conn: sqlite3.Connection, project: str, seg_key: str) -> int | None:
    """Comment gốc của đoạn `seg_key` (theo lần sync timeline gần nhất); None nếu không phải comment / không thấy."""
    row = conn.execute(
        """SELECT s.comment_id FROM segments s JOIN projects p ON p.id = s.project_id
           WHERE p.name = ? AND s.seg_key = ?""",
        (project, seg_key),
    ).fetchone()
    return None if row is None else row[0]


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
        # Chọn / loại một comment từ tab Đoạn & giọng: chọn thêm xếp cuối danh sách chọn tay
        c1, c2 = ids[0], ids[2]
        set_comment_pick(conn, c1, "include")
        set_comment_pick(conn, c2, "include")

        def pick(cid: int) -> tuple[str | None, int | None]:
            r = conn.execute("SELECT manual_pick, manual_rank FROM comments WHERE id = ?", (cid,)).fetchone()
            return r[0], r[1]
        assert pick(c1)[0] == "include" and pick(c2)[1] == (pick(c1)[1] or 0) + 1, (pick(c1), pick(c2))
        set_comment_pick(conn, c1, "exclude")
        assert pick(c1) == ("exclude", None)
        # segments nhận khối text / image (migration 008); segment_comment_id đọc comment gốc của đoạn
        from pipeline.db.repo import ensure_project
        prj = ensure_project(conn, "tmp_p")
        conn.execute("INSERT INTO segments (project_id, seg_key, kind, author, text) VALUES (?, 'text_01', 'text', '', 'x')", (prj,))
        conn.execute("INSERT INTO segments (project_id, seg_key, kind, comment_id, author, text) VALUES (?, 'seg_01', 'comment', ?, 'c', 'hai')",
                     (prj, c2))
        assert segment_comment_id(conn, "tmp_p", "seg_01") == c2
        assert segment_comment_id(conn, "tmp_p", "text_01") is None and segment_comment_id(conn, "tmp_p", "seg_09") is None
        conn.close()
    print("comments.py smoke ok")
