"""Màn Project của app: chi tiết, đổi tên, nhân bản, xoá vào thùng rác / khôi phục, mở thư mục, phát mp4.

Không xoá hẳn gì (luật 7): "Xoá" = chuyển cả thư mục project vào data/trash_projects/<thời gian>__<tên>/files
(+ trash.json); dòng DB đổi tên `<tên>~<thời gian>` và bỏ gắn bài, giữ lịch sử runs.
Mọi thao tác ghi giữ khoá project bằng `inline_job` → đang build/render/tạo giọng thì 409.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
from contextlib import ExitStack
from http import HTTPStatus
from pathlib import Path
from typing import TYPE_CHECKING, Any

from pipeline import db
from pipeline.paths import TRASH_PROJECTS_DIR, project_dir, render_dir
from pipeline.server.common import ApiError
from pipeline.server.jobs import inline_job
from pipeline.server.routes.projects import (
    PROJECT_RE,
    _check_project,
    _overview,
    _sync_public_blocking,
    project_info,
)

if TYPE_CHECKING:
    from pipeline.server.app import Handler

TRASH_ID_RE = re.compile(r"^\d{8}-\d{6}__[A-Za-z0-9_\-]{1,64}$")
RENDER_FILE_RE = re.compile(r"^[A-Za-z0-9_\-.]{1,120}\.mp4$")
SKIP_ON_COPY = ("render", "debug_payload.json")  # nhân bản: bỏ mp4 đã xuất + dump debug


def _existing(name: str) -> Path:
    d = project_dir(_check_project(name))
    if not d.is_dir() or not ((d / "timeline.json").is_file() or (d / "input.json").is_file()):
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có project {name}")
    return d


def _new_name(body: dict[str, Any], old: str) -> str:
    name = body.get("name")
    if not isinstance(name, str) or not PROJECT_RE.match(name.strip()):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Tên mới chỉ gồm chữ không dấu, số, '_' hoặc '-' (tối đa 64 ký tự)")
    name = name.strip()
    if name == old:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Tên mới trùng tên cũ")
    return name


def _free(name: str, conn: sqlite3.Connection) -> None:
    """409 nếu tên đã có thư mục hoặc còn dòng DB (vd. thư mục bị xoá tay nhưng DB còn)."""
    if project_dir(name).exists():
        raise ApiError(HTTPStatus.CONFLICT, f"Đã có project {name}")
    if db.project_row(conn, name) is not None:
        raise ApiError(HTTPStatus.CONFLICT, f"DB còn project tên {name} (thư mục đã mất) — chọn tên khác")


def _rewrite_paths(d: Path, old: str, new: str, *, keep_mtime: bool) -> dict[Path, str]:
    """Đổi "projects/<old>/…" → "projects/<new>/…" trong timeline.json + chats.json (ảnh chat) + input.json (ảnh bài).

    Trả {file: nội dung cũ} để hoàn tác.
    """
    before: dict[Path, str] = {}
    for f in (d / "timeline.json", d / "chats.json", d / "input.json"):
        if not f.is_file():
            continue
        st = f.stat()
        text = f.read_text(encoding="utf-8")
        new_text = text.replace(f'"projects/{old}/', f'"projects/{new}/')
        if new_text != text:
            before[f] = text
            f.write_text(new_text, encoding="utf-8")
            if keep_mtime:  # đổi tên không phải "sửa timeline": giữ mtime để trạng thái lỗi / render cũ không đổi
                os.utime(f, ns=(st.st_atime_ns, st.st_mtime_ns))
    props = d / "render" / "props.json"
    if props.is_file():
        try:
            data = json.loads(props.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("project") == old:
                data["project"] = new
                props.write_text(json.dumps(data), encoding="utf-8")
        except (OSError, ValueError):
            pass
    return before


def _sync_public_soft() -> str | None:
    """Đồng bộ public/ sau khi đổi thư mục; lỗi chỉ thành cảnh báo (thao tác chính đã xong)."""
    try:
        _sync_public_blocking()
    except ApiError as exc:
        return exc.message
    return None


def _info(name: str, warning: str | None = None) -> dict[str, Any]:
    info = project_info(project_dir(name), _overview()) or {"name": name}
    if warning:
        info["warning"] = warning
    return info


def get_detail(name: str) -> dict[str, Any]:
    """GET /api/projects/<p> = thẻ project + 20 lượt build/render gần nhất."""
    d = _existing(name)
    info = project_info(d, _overview()) or {"name": name}
    conn = db.connect()
    try:
        info["runs"] = db.project_runs(conn, name, 20)
    finally:
        conn.close()
    return info


def rename(name: str, body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/projects/<p>/rename {name}: đổi thư mục + đường dẫn trong timeline.json + DB."""
    src = _existing(name)
    new = _new_name(body, name)
    conn = db.connect()
    try:
        with ExitStack() as locks:
            locks.enter_context(inline_job(name, "rename"))
            locks.enter_context(inline_job(new, "rename"))
            _free(new, conn)
            dst = project_dir(new)
            try:
                os.rename(src, dst)
            except OSError as exc:
                raise ApiError(HTTPStatus.CONFLICT, f"Không đổi được thư mục (file đang mở?): {exc}") from exc
            old_texts: dict[Path, str] = {}
            try:
                old_texts = _rewrite_paths(dst, name, new, keep_mtime=True)
                db.rename_project_rows(conn, name, new)
                conn.commit()
            except Exception:
                conn.rollback()
                for f, text in old_texts.items():  # hoàn tác: trả timeline/chats + thư mục về như cũ
                    st = f.stat()
                    f.write_text(text, encoding="utf-8")
                    os.utime(f, ns=(st.st_atime_ns, st.st_mtime_ns))
                os.rename(dst, src)
                raise
    finally:
        conn.close()
    return _info(new, _sync_public_soft())


def duplicate(name: str, body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/projects/<p>/duplicate {name}: chép thư mục (bỏ render/, debug) thành project mới cùng bài."""
    src = _existing(name)
    new = _new_name(body, name)
    conn = db.connect()
    try:
        with ExitStack() as locks:
            locks.enter_context(inline_job(name, "duplicate"))
            locks.enter_context(inline_job(new, "duplicate"))
            _free(new, conn)
            dst = project_dir(new)
            shutil.copytree(src, dst, ignore=shutil.ignore_patterns(*SKIP_ON_COPY))
            try:
                _rewrite_paths(dst, name, new, keep_mtime=False)
                db.copy_project_row(conn, name, new)
                conn.commit()
                if (dst / "timeline.json").is_file():
                    db.sync_timeline(conn, new)  # segments + asset_usages của bản sao
            except Exception:
                conn.rollback()
                conn.execute("DELETE FROM projects WHERE name = ?", (new,))
                conn.commit()
                # bản sao vừa tạo trong chính request này, chưa ai dùng → dọn để không để lại project dở
                shutil.rmtree(dst, ignore_errors=True)
                raise
    finally:
        conn.close()
    return _info(new, _sync_public_soft())


def _stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


def _dir_stats(d: Path) -> dict[str, int]:
    """{size, files}: tổng dung lượng + số file trong thư mục (để biết xoá đi bao nhiêu)."""
    size = files = 0
    for f in d.rglob("*"):
        if f.is_file():
            files += 1
            size += f.stat().st_size
    return {"size": size, "files": files}


def _trash_meta(tdir: Path) -> dict[str, Any] | None:
    try:
        meta = json.loads((tdir / "trash.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return meta if isinstance(meta, dict) else None


def delete(name: str) -> dict[str, Any]:
    """DELETE /api/projects/<p>: chuyển thư mục vào data/trash_projects, DB đổi tên + bỏ gắn bài."""
    src = _existing(name)
    info = project_info(src, _overview()) or {}
    conn = db.connect()
    try:
        with inline_job(name, "delete"):
            stamp = _stamp()
            trash_id = f"{stamp}__{name}"
            tdir = TRASH_PROJECTS_DIR / trash_id
            while tdir.exists():  # hai lần xoá trong cùng giây
                time.sleep(1)
                stamp = _stamp()
                trash_id = f"{stamp}__{name}"
                tdir = TRASH_PROJECTS_DIR / trash_id
            tdir.mkdir(parents=True)
            try:
                shutil.move(str(src), str(tdir / "files"))
            except OSError as exc:
                tdir.rmdir()
                raise ApiError(HTTPStatus.CONFLICT, f"Không chuyển được thư mục (file đang mở?): {exc}") from exc
            trashed_name = f"{name}~{stamp}"
            try:
                row = db.trash_project_row(conn, name, trashed_name)
                conn.commit()
            except Exception:
                conn.rollback()
                shutil.move(str(tdir / "files"), str(src))
                tdir.rmdir()
                raise
            last_run = info.get("last_run") or {}
            meta = {
                "id": trash_id,
                "name": name,
                "deleted": db.now_iso(),
                "db_name": trashed_name if row is not None else None,
                "post_id": row["post_id"] if row is not None else None,
                "author": info.get("author"),
                "excerpt": info.get("excerpt"),
                "renders": len(info.get("renders") or []),
                # thông tin lúc xoá — cho màn Thùng rác (project không còn trong projects/ để đọc lại)
                "render_files": [{"file": r["file"], "size": r["size"]} for r in info.get("renders") or []],
                "segments": info.get("segments"),
                "duration": info.get("duration"),
                "media": info.get("media"),
                "silent": info.get("silent"),
                "updated": info.get("updated"),
                "last_run": {k: last_run.get(k) for k in ("kind", "status", "error")} if last_run else None,
                **_dir_stats(tdir / "files"),
            }
            (tdir / "trash.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    finally:
        conn.close()
    warning = _sync_public_soft()
    return {**meta, "exists": False, **({"warning": warning} if warning else {})}


def list_trash() -> dict[str, Any]:
    """GET /api/project-trash → {items: [{id, name, deleted, author, excerpt, renders, exists}]}, mới trước."""
    items: list[dict[str, Any]] = []
    if TRASH_PROJECTS_DIR.is_dir():
        for tdir in TRASH_PROJECTS_DIR.iterdir():
            if not tdir.is_dir() or not TRASH_ID_RE.match(tdir.name) or not (tdir / "files").is_dir():
                continue
            meta = _trash_meta(tdir) or {"id": tdir.name, "name": tdir.name.split("__", 1)[1]}
            meta["id"] = tdir.name
            if "size" not in meta:  # mục xoá trước khi trash.json có size
                meta.update(_dir_stats(tdir / "files"))
            if "segments" not in meta:  # mục xoá trước khi trash.json ghi thông tin video → đọc lại từ thư mục
                info = project_info(tdir / "files", {}) or {}
                meta.update({
                    "render_files": [{"file": r["file"], "size": r["size"]} for r in info.get("renders") or []],
                    **{k: info.get(k) for k in ("segments", "duration", "media", "silent", "updated")},
                })
            meta.pop("db_name", None)  # nội bộ, app không cần
            meta["exists"] = project_dir(str(meta["name"])).exists()  # đã có project trùng tên → chưa khôi phục được
            items.append(meta)
    items.sort(key=lambda m: m["id"], reverse=True)
    return {"items": items}


def restore(body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/project-trash/restore {id}: trả thư mục về projects/<tên>, DB đổi tên lại + gắn lại bài."""
    trash_id = body.get("id")
    if not isinstance(trash_id, str) or not TRASH_ID_RE.match(trash_id):
        raise ApiError(HTTPStatus.BAD_REQUEST, f"id thùng rác không hợp lệ: {trash_id!r}")
    tdir = TRASH_PROJECTS_DIR / trash_id
    if not (tdir / "files").is_dir():
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có {trash_id} trong thùng rác")
    meta = _trash_meta(tdir) or {}
    name = str(meta.get("name") or trash_id.split("__", 1)[1])
    _check_project(name)
    conn = db.connect()
    try:
        with inline_job(name, "restore"):
            _free(name, conn)
            dst = project_dir(name)
            try:
                shutil.move(str(tdir / "files"), str(dst))
            except OSError as exc:
                raise ApiError(HTTPStatus.CONFLICT, f"Không chuyển được thư mục: {exc}") from exc
            try:
                db_name = meta.get("db_name")
                if db_name:
                    db.restore_project_row(conn, str(db_name), name, meta.get("post_id"))
                    conn.commit()
                if (dst / "timeline.json").is_file():
                    db.sync_timeline(conn, name)  # dựng lại asset_usages
            except Exception:
                conn.rollback()
                shutil.move(str(dst), str(tdir / "files"))
                raise
            # Chỉ còn trash.json trong thư mục thùng rác → bỏ
            (tdir / "trash.json").unlink(missing_ok=True)
            try:
                tdir.rmdir()
            except OSError:
                pass
    finally:
        conn.close()
    return _info(name, _sync_public_soft())


def open_folder(name: str, body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/projects/<p>/open {sub?: "render"}: mở thư mục bằng trình quản lý file của máy."""
    d = _existing(name)
    if body.get("sub") == "render" and render_dir(name).is_dir():
        d = render_dir(name)
    if sys.platform == "win32":
        os.startfile(str(d))  # type: ignore[attr-defined]  # noqa: S606
    else:
        opener = "open" if sys.platform == "darwin" else "xdg-open"
        try:
            subprocess.Popen([opener, str(d)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError as exc:
            raise ApiError(HTTPStatus.INTERNAL_SERVER_ERROR, f"Không mở được thư mục: {exc}") from exc
    return {"ok": True, "path": str(d)}


CHUNK = 1 << 20


def send_render(handler: "Handler", name: str, file: str) -> None:
    """GET /api/projects/<p>/renders/<file.mp4>: phát mp4 trong render/, hỗ trợ Range (206) để tua."""
    d = _existing(name)
    if not RENDER_FILE_RE.match(file):
        raise ApiError(HTTPStatus.BAD_REQUEST, f"Tên file không hợp lệ: {file!r}")
    path = d / "render" / file
    if not path.is_file():
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có render/{file}")
    size = path.stat().st_size
    start, end = 0, size - 1
    status = HTTPStatus.OK
    rng = handler.headers.get("Range")
    if rng:
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng.strip())
        if m is None or (m.group(1) == "" and m.group(2) == ""):
            m = None
        else:
            if m.group(1) == "":  # bytes=-N: N byte cuối
                start = max(0, size - int(m.group(2)))
            else:
                start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
        if m is None or start >= size or start > end:
            handler.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            handler.send_header("Content-Range", f"bytes */{size}")
            handler.send_header("Content-Length", "0")
            handler.end_headers()
            return
        status = HTTPStatus.PARTIAL_CONTENT
    length = end - start + 1
    handler.send_response(status)
    handler.send_header("Content-Type", "video/mp4")
    handler.send_header("Accept-Ranges", "bytes")
    handler.send_header("Content-Length", str(length))
    handler.send_header("Cache-Control", "no-cache")
    if status == HTTPStatus.PARTIAL_CONTENT:
        handler.send_header("Content-Range", f"bytes {start}-{end}/{size}")
    handler.end_headers()
    if handler.command == "HEAD":
        return
    with path.open("rb") as f:
        f.seek(start)
        left = length
        while left > 0:
            chunk = f.read(min(CHUNK, left))
            if not chunk:
                break
            handler.wfile.write(chunk)
            left -= len(chunk)
