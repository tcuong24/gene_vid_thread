"""Tải ảnh của bài/phần + avatar ngay lúc cào (link CDN Threads hết hạn sau vài ngày) + ghi DB
(`post_parts`, `post_media`, `avatars`)."""

from __future__ import annotations

import asyncio
import re
import sqlite3
import urllib.request
from pathlib import Path
from typing import Any, Callable

from pipeline.paths import MEDIA_DIR

Log = Callable[[str], None]
MAX_BYTES = 15 * 1024 * 1024  # 15 MB / ảnh
_EXT = {"image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic"}
_USERNAME = re.compile(r"[A-Za-z0-9_.]+")
AVATAR_DIR = "avatars"  # data/media/avatars/ — không trùng shortcode (shortcode dài 11 ký tự)
AVATAR_PARALLEL = 6


def media_items(data: dict[str, Any]) -> list[tuple[int, int, dict[str, Any]]]:
    """(part_idx, idx, MediaItem) của bài gốc (part 1) và từng phần, theo thứ tự."""
    out = [(1, i, m) for i, m in enumerate((data.get("post") or {}).get("media") or [])]
    for part in data.get("thread") or []:
        out += [(int(part["idx"]), i, m) for i, m in enumerate(part.get("media") or [])]
    return out


def _ext_of(content_type: str, url: str) -> str:
    ct = content_type.split(";")[0].strip().lower()
    if ct in _EXT:
        return _EXT[ct]
    tail = url.split("?")[0].rsplit(".", 1)
    return tail[1].lower() if len(tail) == 2 and tail[1].lower() in ("jpg", "jpeg", "png", "webp") else "jpg"


def _fetch_urllib(url: str) -> tuple[bytes, str]:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 — link CDN lấy từ payload Threads
        body = resp.read(MAX_BYTES + 1)
        return body, resp.headers.get("Content-Type", "")


async def _fetch(context: Any | None, url: str) -> tuple[bytes, str]:
    if context is not None:
        resp = await context.request.get(url, timeout=30_000)
        if not resp.ok:
            raise RuntimeError(f"HTTP {resp.status}")
        return await resp.body(), resp.headers.get("content-type", "")
    return await asyncio.to_thread(_fetch_urllib, url)


async def download_media(
    context: Any | None,
    shortcode: str,
    items: list[tuple[int, int, dict[str, Any]]],
    *,
    dest_root: Path = MEDIA_DIR,
    log: Log = print,
    known: dict[tuple[int, int], str] | None = None,
) -> list[dict[str, Any]]:
    """Tải ảnh về `dest_root/<shortcode>/<part>_<idx>.<ext>`; đã có file thì không tải lại; lỗi → local_path None.

    `known` = link của file đang có theo DB: (phần, số) → source_url. Có `known` mà file là của ảnh khác
    (hoặc không rõ của ảnh nào) → tải đè.
    """
    from pipeline.db.parts import media_key

    folder = dest_root / shortcode
    out: list[dict[str, Any]] = []
    for part_idx, idx, m in items:
        row = {"part_idx": part_idx, "idx": idx, "kind": m["kind"], "local_path": None,
               "width": m.get("width"), "height": m.get("height"), "source_url": m["url"]}
        have = sorted(folder.glob(f"{part_idx}_{idx}.*")) if folder.is_dir() else []
        if have and (known is None or media_key(known.get((part_idx, idx))) == media_key(m["url"])):
            row["local_path"] = f"media/{shortcode}/{have[0].name}"
            out.append(row)
            continue
        try:
            body, ctype = await _fetch(context, m["url"])
            if len(body) > MAX_BYTES:
                raise RuntimeError("ảnh quá 15 MB")
            folder.mkdir(parents=True, exist_ok=True)
            name = f"{part_idx}_{idx}.{_ext_of(ctype, m['url'])}"
            (folder / name).write_bytes(body)
            for stale in have:  # ảnh cũ cùng vị trí, khác đuôi file
                if stale.name != name:
                    stale.unlink(missing_ok=True)
            row["local_path"] = f"media/{shortcode}/{name}"
        except Exception as exc:  # noqa: BLE001 — ảnh lỗi không làm hỏng lượt cào
            log(f"Tải ảnh {shortcode} phần {part_idx} #{idx} lỗi: {exc} ({m['url'][:80]})")
        out.append(row)
    return out


async def save_avatars(
    conn: sqlite3.Connection, avatars: dict[str, str], *, context: Any | None = None, log: Log = print,
    dest_root: Path = MEDIA_DIR,
) -> None:
    """Tải avatar (author → link CDN) về `dest_root/avatars/`. Cùng ảnh đã có thì bỏ qua; lỗi thì giữ ảnh đang có."""
    from pipeline.db.avatars import avatar_rows, upsert_avatar
    from pipeline.db.parts import media_key

    folder = dest_root / AVATAR_DIR
    have = avatar_rows(conn, avatars)
    gate = asyncio.Semaphore(AVATAR_PARALLEL)
    errors: list[str] = []

    def fresh(author: str, url: str) -> bool:
        row = have.get(author)
        return (row is not None and media_key(row["source_url"]) == media_key(url)
                and (folder / Path(row["local_path"]).name).is_file())

    async def fetch(author: str, url: str) -> tuple[str, str, str, bytes] | None:
        async with gate:
            try:
                body, ctype = await _fetch(context, url)
                if not body or len(body) > MAX_BYTES:
                    raise RuntimeError("ảnh rỗng hoặc quá 15 MB")
                # Username không có "-" nên đổi "." → "-" không làm trùng tên (route ảnh không nhận dấu chấm)
                return author, url, f"{author.replace('.', '-')}.{_ext_of(ctype, url)}", body
            except Exception as exc:  # noqa: BLE001 — avatar lỗi không làm hỏng lượt cào
                errors.append(f"@{author}: {exc}")
                return None

    todo = [(a, u) for a, u in avatars.items() if _USERNAME.fullmatch(a) and not fresh(a, u)]
    if not todo:
        return
    done = [r for r in await asyncio.gather(*(fetch(a, u) for a, u in todo)) if r is not None]
    for author, url, name, body in done:
        folder.mkdir(parents=True, exist_ok=True)
        (folder / name).write_bytes(body)
        old = have.get(author)
        if old is not None and Path(old["local_path"]).name != name:  # đổi đuôi file
            (folder / Path(old["local_path"]).name).unlink(missing_ok=True)
        upsert_avatar(conn, author=author, local_path=f"media/{AVATAR_DIR}/{name}", source_url=url)
    conn.commit()
    log(f"Avatar: tải {len(done)}/{len(todo)}" + (f" (lỗi: {errors[0]})" if errors else ""))


async def save_scraped_media(
    conn: sqlite3.Connection, *, post_id: int, shortcode: str | None, data: dict[str, Any],
    context: Any | None = None, log: Log = print, dest_root: Path = MEDIA_DIR,
) -> None:
    """Sau `upsert_post`: ghi phần tự nối + tải ảnh rồi ghi `post_media`, cuối cùng là avatar."""
    from pipeline.db.parts import upsert_media, upsert_parts

    # Lấy trước khi ghi phần: phần dồn vị trí thì dòng ảnh cũ bị bỏ
    known = {(r["part_idx"], r["idx"]): r["source_url"] for r in conn.execute(
        "SELECT part_idx, idx, source_url FROM post_media WHERE post_id = ? AND local_path IS NOT NULL", (post_id,))}
    upsert_parts(conn, post_id=post_id, parts=data.get("thread") or [],
                 thread_length=(data.get("_scrape") or {}).get("thread_length"))
    items = media_items(data)
    if items and shortcode:
        rows = await download_media(context, shortcode, items, dest_root=dest_root, log=log, known=known)
        upsert_media(conn, post_id=post_id, media=rows)
        ok = sum(1 for r in rows if r["local_path"])
        log(f"Ảnh: {ok}/{len(rows)} đã có trong data/media/{shortcode}/")
    await save_avatars(conn, data.get("_avatars") or {}, context=context, log=log, dest_root=dest_root)


if __name__ == "__main__":
    # Smoke: server HTTP cục bộ (1 ảnh có, 1 link 404), tải 2 lần
    import asyncio
    import http.server
    import tempfile
    import threading
    from pathlib import Path

    class _H(http.server.BaseHTTPRequestHandler):
        hits = 0

        def do_GET(self) -> None:  # noqa: N802
            _H.hits += 1
            if self.path.startswith(("/ok.jpg", "/khac.jpg")):
                body = b"\xff\xd8\xff fake jpeg" + self.path.split("?")[0].encode()
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_response(404)
                self.end_headers()

        def log_message(self, *a: object) -> None:
            return

    srv = http.server.HTTPServer(("127.0.0.1", 0), _H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        items = [(1, 0, {"kind": "image", "url": f"{base}/ok.jpg?oe=1", "width": 10, "height": 5}),
                 (2, 0, {"kind": "video_cover", "url": f"{base}/missing.jpg", "width": 4, "height": 3})]
        logs: list[str] = []
        got = asyncio.run(download_media(None, "CODE", items, dest_root=root, log=logs.append))
        assert [g["local_path"] for g in got] == ["media/CODE/1_0.jpg", None], got
        assert (root / "CODE" / "1_0.jpg").read_bytes().startswith(b"\xff\xd8"), "file"
        assert got[1]["kind"] == "video_cover" and got[1]["source_url"].endswith("missing.jpg")
        assert any("missing.jpg" in m or "2_0" in m for m in logs), logs
        hits = _H.hits
        again = asyncio.run(download_media(None, "CODE", items[:1], dest_root=root, log=logs.append))
        assert again[0]["local_path"] == "media/CODE/1_0.jpg" and _H.hits == hits, "không tải lại file đã có"
        # Link mới của cùng ảnh → không tải lại; ảnh khác ở cùng vị trí → tải đè
        known = {(1, 0): f"{base}/ok.jpg?oe=0"}
        asyncio.run(download_media(None, "CODE", items[:1], dest_root=root, log=logs.append, known=known))
        assert _H.hits == hits
        other = [(1, 0, dict(items[0][2], url=f"{base}/khac.jpg?oe=2"))]
        asyncio.run(download_media(None, "CODE", other, dest_root=root, log=logs.append, known=known))
        assert _H.hits == hits + 1 and (root / "CODE" / "1_0.jpg").read_bytes().endswith(b"/khac.jpg")
        assert media_items({"post": {"media": [items[0][2]]},
                            "thread": [{"idx": 2, "media": [items[1][2]]}, {"idx": 3, "media": []}]}) == items
    # Trọn đường: tác giả xoá phần 2 → phần 3 dồn lên vị trí 2, ảnh phải là ảnh của phần 3 cũ
    from pipeline.db.core import connect
    from pipeline.db.parts import list_parts
    from pipeline.db.repo import upsert_post

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        conn = connect(Path(tmp) / "t.db")
        pid = upsert_post(conn, shortcode="S", url="u", author="a", text_raw="1", likes=0, reply_count=0, scraped=True)

        def part(idx: int, code: str, img: str) -> dict[str, Any]:
            return {"idx": idx, "code": code, "text": code, "likes": 0, "posted_at": None,
                    "media": [{"kind": "image", "url": f"{base}/{img}?oe={idx}", "width": 1, "height": 1}]}

        def scrape(parts: list[dict[str, Any]], n: int) -> None:
            data = {"post": {"media": []}, "thread": parts, "_scrape": {"thread_length": n}}
            asyncio.run(save_scraped_media(conn, post_id=pid, shortcode="S", data=data, dest_root=Path(tmp), log=logs.append))

        scrape([part(2, "B", "ok.jpg"), part(3, "C", "khac.jpg")], 3)
        scrape([part(2, "C", "khac.jpg")], 2)
        left = list_parts(conn, pid, include_excluded=True)
        assert [(p["code"], [m["local_path"] for m in p["media"]]) for p in left] == [("C", ["media/S/2_0.jpg"])], left
        assert (Path(tmp) / "S" / "2_0.jpg").read_bytes().endswith(b"/khac.jpg")

        # Avatar: file theo tên tài khoản; cùng ảnh thì không tải lại; lỗi thì giữ ảnh đang có
        from pipeline.db.avatars import avatar_paths

        def avatars(**kw: str) -> None:
            links = {a.replace("__", "."): f"{base}/{u}" for a, u in kw.items()}
            asyncio.run(save_avatars(conn, links, dest_root=Path(tmp), log=logs.append))

        avatars(a__b="ok.jpg?oe=1", c_d="missing.jpg")
        assert avatar_paths(conn, ["a.b", "c_d", "la"]) == {"a.b": "media/avatars/a-b.jpg"}
        hits = _H.hits
        avatars(a__b="ok.jpg?oe=2")
        assert _H.hits == hits, "cùng ảnh, link mới → không tải lại"
        (Path(tmp) / "avatars" / "a-b.jpg").unlink()
        avatars(a__b="ok.jpg?oe=3")
        assert _H.hits == hits + 1, "mất file → tải lại"
        avatars(a__b="khac.jpg?oe=1")
        assert (Path(tmp) / "avatars" / "a-b.jpg").read_bytes().endswith(b"/khac.jpg")
        avatars(a__b="missing.jpg")
        assert avatar_paths(conn, ["a.b"]) == {"a.b": "media/avatars/a-b.jpg"}
        assert (Path(tmp) / "avatars" / "a-b.jpg").read_bytes().endswith(b"/khac.jpg")
        asyncio.run(save_avatars(conn, {"../x": f"{base}/ok.jpg", "Tên Thật": f"{base}/ok.jpg"}, dest_root=Path(tmp), log=logs.append))
        assert [f.name for f in (Path(tmp) / "avatars").iterdir()] == ["a-b.jpg"], "tên lạ → bỏ qua"
        # Lượt cào thường cũng lưu avatar, kể cả bài không có ảnh
        asyncio.run(save_scraped_media(conn, post_id=pid, shortcode="S", dest_root=Path(tmp), log=logs.append,
                                       data={"post": {"media": []}, "thread": [], "_avatars": {"e": f"{base}/ok.jpg"}}))
        assert avatar_paths(conn, ["e"]) == {"e": "media/avatars/e.jpg"}
        assert len(avatar_paths(conn, ["a.b", "e", *(f"u{i}" for i in range(2000))])) == 2  # nhiều tên hơn giới hạn biến SQLite
        conn.close()
    srv.shutdown()
    print("media.py smoke ok")
