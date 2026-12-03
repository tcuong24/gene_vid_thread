"""Quản lý asset: /api/asset-library/* (danh sách + chi tiết, tải lên, chuyển thư mục, đổi tên, xoá vào thùng rác).

Nguyên tắc an toàn:
- Chỉ đụng file trong assets/{bg,meme,sfx,music}/; chuyển / đổi tên không đổi loại, không đổi đuôi file.
- Asset đang được timeline.json của dự án nào đó dùng thì KHÔNG chuyển / đổi tên / xoá (sẽ làm hỏng dự án).
- Xoá = chuyển vào data/trash/<thời gian>/..., không xoá hẳn.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import time
from http import HTTPStatus
from pathlib import Path
from typing import Any

from pipeline import db
from pipeline.paths import DATA_DIR, PROJECTS_DIR, ROOT, rel
from pipeline.server.common import ApiError
from pipeline.server.routes.projects import _sync_public_blocking
from pipeline.tiktok import folders as folderlib
from pipeline.tiktok.fetch import resolve_dest

TRASH_DIR = DATA_DIR / "trash"
MAX_UPLOAD = 600 * 1024 * 1024
MAX_BATCH = 200
CHUNK = 1024 * 1024

VIDEO_EXT = {".mp4", ".webm", ".mov"}
AUDIO_EXT = {".mp3", ".wav", ".m4a", ".ogg"}
KIND_EXT = {"bg": VIDEO_EXT, "meme": VIDEO_EXT | {".gif", ".png", ".jpg", ".jpeg", ".webp"}, "music": AUDIO_EXT, "sfx": AUDIO_EXT}
FILE_RX = re.compile(r"^[^\W_][\w\-]*(?:[ .][\w\-]+)*$", re.UNICODE)


def _bad(msg: str, status: int = HTTPStatus.BAD_REQUEST) -> ApiError:
    return ApiError(status, msg)


# --- tiện ích ---

def _asset_file(path: Any) -> tuple[Path, str]:
    """path relative → (đường dẫn thật, kind). Lỗi nếu ngoài assets/<kind>/ hoặc không phải file."""
    if not isinstance(path, str) or not path or "\\" in path or ".." in path.split("/") or path.startswith("/"):
        raise _bad(f"Đường dẫn không hợp lệ: {path!r}")
    kind = db.asset_kind(path)
    if kind is None:
        raise _bad(f"Asset phải nằm trong assets/{{bg,meme,sfx,music}}/: {path}")
    full = (ROOT / path).resolve()
    if (ROOT / "assets").resolve() not in full.parents:
        raise _bad(f"Đường dẫn không hợp lệ: {path}")
    if not full.is_file():
        raise _bad(f"Không thấy file {path}", HTTPStatus.NOT_FOUND)
    return full, kind


def _collect_strings(node: Any, out: set[str]) -> None:
    if isinstance(node, str):
        if node.startswith("assets/"):
            out.add(node)
    elif isinstance(node, list):
        for x in node:
            _collect_strings(x, out)
    elif isinstance(node, dict):
        for x in node.values():
            _collect_strings(x, out)


def used_map() -> dict[str, list[str]]:
    """{asset rel path → [project dùng nó]} đọc thẳng từ projects/*/timeline.json (nguồn đúng, không phụ thuộc DB)."""
    used: dict[str, list[str]] = {}
    if not PROJECTS_DIR.is_dir():
        return used
    for d in sorted(PROJECTS_DIR.iterdir()):
        tl = d / "timeline.json"
        if not tl.is_file():
            continue
        try:
            refs: set[str] = set()
            _collect_strings(json.loads(tl.read_text(encoding="utf-8")), refs)
        except (OSError, json.JSONDecodeError):
            continue
        for r in refs:
            used.setdefault(r, []).append(d.name)
    return used


def _check_not_used(paths: list[str], used: dict[str, list[str]], verb: str) -> None:
    hit = {p: used[p] for p in paths if p in used}
    if hit:
        first = next(iter(hit))
        raise _bad(f"Không thể {verb}: {first} đang được dự án {', '.join(hit[first])} dùng", HTTPStatus.CONFLICT)


def _sync_after() -> str:
    """Chép assets mới sang remotion/public. Lỗi không làm hỏng thao tác đã xong — chỉ báo lại."""
    try:
        _sync_public_blocking()
        return ""
    except ApiError as exc:
        return exc.message
    except Exception as exc:  # noqa: BLE001 — thiếu node / thư mục remotion
        return f"{type(exc).__name__}: {exc}"


def _relink_db(old: str | None, new: str | None) -> None:
    """Cập nhật bảng assets theo file vừa đổi: chuyển/đổi tên → đổi rel_path; xoá → bỏ dòng (asset không có usage)."""
    conn = db.connect()
    try:
        if new:
            conn.execute("DELETE FROM assets WHERE rel_path = ?", (new,))
        if old and new:
            cur = conn.execute("UPDATE assets SET rel_path = ?, scanned_at = ? WHERE rel_path = ?", (new, db.now_iso(), old))
            if cur.rowcount == 0:
                db.upsert_asset(conn, new)
        elif old:
            conn.execute("DELETE FROM assets WHERE rel_path = ?", (old,))
        elif new:
            db.upsert_asset(conn, new)
        conn.commit()
    finally:
        conn.close()


def _paths_param(body: dict[str, Any]) -> list[str]:
    paths = body.get("paths")
    if not isinstance(paths, list) or not paths or not all(isinstance(p, str) for p in paths):
        raise _bad("`paths` phải là danh sách đường dẫn asset (không rỗng)")
    if len(paths) > MAX_BATCH:
        raise _bad(f"Tối đa {MAX_BATCH} asset một lần")
    return list(dict.fromkeys(paths))


# --- đọc ---

def get_library() -> dict[str, Any]:
    used = used_map()
    conn = db.connect()
    try:
        db.scan_assets(conn)
        durations = {r["rel_path"]: r["duration_s"] for r in conn.execute("SELECT rel_path, duration_s FROM assets WHERE missing = 0")}
    finally:
        conn.close()
    items: list[dict[str, Any]] = []
    for kind in db.ASSET_KINDS:
        d = ROOT / "assets" / kind
        if not d.is_dir():
            continue
        for p in sorted(d.rglob("*")):
            if not p.is_file() or p.name == ".gitkeep" or p.name.endswith(".part"):
                continue
            r = rel(p)
            st = p.stat()
            dur = durations.get(r)
            items.append({
                "path": r, "kind": kind, "size": st.st_size, "dur": round(dur) if dur else None,
                "used": used.get(r, []), "added": time.strftime("%Y-%m-%d", time.localtime(st.st_mtime)),
            })
    kinds = {f"assets/{k}" for k in db.ASSET_KINDS}
    flds = [f for f in folderlib.list_folders() if f["path"] in kinds or any(f["path"].startswith(k + "/") for k in kinds)]
    return {"items": items, "folders": flds}


def get_duplicates() -> dict[str, Any]:
    """Nhóm asset trùng nội dung (cùng sha256): [{size, items:[{path, kind, used, added}]}], nhóm lớn nhất trước."""
    used = used_map()
    conn = db.connect()
    try:
        db.scan_assets(conn)
        rows = conn.execute(
            """SELECT sha256, rel_path, size_bytes FROM assets
               WHERE missing = 0 AND sha256 IS NOT NULL
                 AND sha256 IN (SELECT sha256 FROM assets WHERE missing = 0 AND sha256 IS NOT NULL
                                GROUP BY sha256 HAVING COUNT(*) > 1)
               ORDER BY sha256, rel_path"""
        ).fetchall()
    finally:
        conn.close()
    groups: dict[str, dict[str, Any]] = {}
    for r in rows:
        path = r["rel_path"]
        full = ROOT / path
        if not full.is_file():
            continue
        g = groups.setdefault(r["sha256"], {"size": r["size_bytes"] or 0, "items": []})
        g["items"].append({
            "path": path, "kind": db.asset_kind(path), "used": used.get(path, []),
            "added": time.strftime("%Y-%m-%d", time.localtime(full.stat().st_mtime)),
        })
    out = [g for g in groups.values() if len(g["items"]) > 1]
    out.sort(key=lambda g: -g["size"] * (len(g["items"]) - 1))
    return {"groups": out, "reclaimable": sum(g["size"] * (len(g["items"]) - 1) for g in out)}


# --- ghi ---

def _dest_dir(to_dir: Any, kind: str) -> Path:
    if not isinstance(to_dir, str):
        raise _bad("Thiếu `to_dir` (thư mục đích)")
    try:
        d = resolve_dest(to_dir)
    except ValueError as exc:
        raise _bad(str(exc)) from exc
    if not d.is_dir():
        raise _bad(f"Thư mục đích không tồn tại: {to_dir}")
    if db.asset_kind(rel(d) + "/x") != kind:
        raise _bad(f"Asset {kind} chỉ chuyển trong assets/{kind}/")
    return d


def move_assets(body: dict[str, Any]) -> dict[str, Any]:
    """{paths, to_dir}: chuyển asset sang thư mục khác (cùng loại). Từng file độc lập: trả moved + errors."""
    paths = _paths_param(body)
    used = used_map()
    moved: list[dict[str, str]] = []
    errors: list[dict[str, str]] = []
    for p in paths:
        try:
            src, kind = _asset_file(p)
            _check_not_used([p], used, "chuyển")
            dest_dir = _dest_dir(body.get("to_dir"), kind)
            dest = dest_dir / src.name
            if dest == src:
                raise _bad("Đã ở thư mục này rồi")
            if dest.exists():
                raise _bad(f"Thư mục đích đã có {src.name}", HTTPStatus.CONFLICT)
            shutil.move(str(src), str(dest))
            new = rel(dest)
            _relink_db(p, new)
            moved.append({"from": p, "to": new})
        except ApiError as exc:
            errors.append({"path": p, "error": exc.message})
    sync_error = _sync_after() if moved else ""
    return {"moved": moved, "errors": errors, "sync_error": sync_error}


def rename_asset(body: dict[str, Any]) -> dict[str, Any]:
    """{path, name}: đổi tên file (giữ đuôi). Đang được dự án dùng → 409."""
    p, name = body.get("path"), body.get("name")
    src, _kind = _asset_file(p)
    if not isinstance(name, str):
        raise _bad("Thiếu `name` (tên mới)")
    name = name.strip()
    if Path(name).suffix.lower() != src.suffix.lower():
        name += src.suffix  # người dùng gõ tên không đuôi → giữ đuôi cũ
    if not FILE_RX.match(name) or len(name) > 100:
        raise _bad("Tên file chỉ gồm chữ, số, '-', '_', dấu cách / chấm ở giữa (tối đa 100 ký tự)")
    _check_not_used([p], used_map(), "đổi tên")
    dest = src.with_name(name)
    if dest == src:
        raise _bad("Tên mới trùng tên cũ")
    if dest.exists():
        raise _bad(f"Đã có file {name} trong thư mục này", HTTPStatus.CONFLICT)
    src.rename(dest)
    new = rel(dest)
    _relink_db(p, new)
    return {"path": new, "sync_error": _sync_after()}


def delete_assets(body: dict[str, Any]) -> dict[str, Any]:
    """{paths}: chuyển asset vào data/trash/<thời gian>/ (khôi phục được). Asset đang dùng bị bỏ qua + báo lỗi."""
    paths = _paths_param(body)
    used = used_map()
    stamp = time.strftime("%Y%m%d-%H%M%S")
    deleted: list[str] = []
    errors: list[dict[str, str]] = []
    for p in paths:
        try:
            src, _kind = _asset_file(p)
            _check_not_used([p], used, "xoá")
            dest = TRASH_DIR / stamp / p
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dest))
            _relink_db(p, None)
            deleted.append(p)
        except ApiError as exc:
            errors.append({"path": p, "error": exc.message})
    sync_error = _sync_after() if deleted else ""
    return {
        "deleted": deleted, "errors": errors, "sync_error": sync_error,
        "trash": rel(TRASH_DIR / stamp) if deleted else "",
        "trash_ids": [f"{stamp}/{p}" for p in deleted],  # dùng cho Hoàn tác (restore_trash)
    }


# --- Thùng rác (data/trash/<thời gian>/assets/<loại>/...) ---

def _trash_file(tid: Any) -> tuple[Path, str]:
    """id thùng rác '<thời gian>/assets/<loại>/…' → (file trong thùng rác, đường dẫn gốc)."""
    if not isinstance(tid, str) or "\\" in tid or ".." in tid.split("/") or tid.startswith("/"):
        raise _bad(f"id thùng rác không hợp lệ: {tid!r}")
    stamp, _, original = tid.partition("/")
    if not stamp or db.asset_kind(original) is None:
        raise _bad(f"id thùng rác không hợp lệ: {tid!r}")
    full = (TRASH_DIR / tid).resolve()
    if TRASH_DIR.resolve() not in full.parents or not full.is_file():
        raise _bad(f"Không thấy trong thùng rác: {tid}", HTTPStatus.NOT_FOUND)
    return full, original


def _prune_trash_dirs(full: Path) -> None:
    """Dọn thư mục rỗng còn sót trong thùng rác sau khi lấy file ra."""
    root = TRASH_DIR.resolve()
    d = full.parent
    while d != root and root in d.parents:
        try:
            d.rmdir()
        except OSError:
            break
        d = d.parent


def list_trash() -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    if TRASH_DIR.is_dir():
        for stamp_dir in sorted(TRASH_DIR.iterdir(), reverse=True):
            if not stamp_dir.is_dir():
                continue
            for f in sorted(stamp_dir.rglob("*")):
                if not f.is_file():
                    continue
                original = f.relative_to(stamp_dir).as_posix()
                kind = db.asset_kind(original)
                if kind is None:
                    continue
                items.append({"id": f"{stamp_dir.name}/{original}", "path": original, "kind": kind,
                              "size": f.stat().st_size, "deleted": stamp_dir.name, "exists": (ROOT / original).exists()})
    return {"items": items}


def restore_trash(body: dict[str, Any]) -> dict[str, Any]:
    """{ids}: đưa file về đúng đường dẫn cũ (tạo lại thư mục nếu mất). Đường dẫn cũ đã có file khác → báo lỗi, giữ nguyên trong thùng rác."""
    ids = body.get("ids")
    if not isinstance(ids, list) or not ids or not all(isinstance(x, str) for x in ids):
        raise _bad("`ids` phải là danh sách id thùng rác (không rỗng)")
    restored: list[str] = []
    errors: list[dict[str, str]] = []
    for tid in dict.fromkeys(ids[:MAX_BATCH]):
        try:
            src, original = _trash_file(tid)
            dest = (ROOT / original).resolve()
            if (ROOT / "assets").resolve() not in dest.parents:
                raise _bad(f"Đường dẫn không hợp lệ: {original}")
            if dest.exists():
                raise _bad(f"Đã có file ở {original} — đổi tên / chuyển file đó trước", HTTPStatus.CONFLICT)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dest))
            _prune_trash_dirs(src)
            _relink_db(None, original)
            restored.append(original)
        except ApiError as exc:
            errors.append({"path": tid, "error": exc.message})
    return {"restored": restored, "errors": errors, "sync_error": _sync_after() if restored else ""}


def purge_trash(body: dict[str, Any]) -> dict[str, Any]:
    """{ids}: xoá hẳn file khỏi thùng rác (KHÔNG khôi phục được)."""
    ids = body.get("ids")
    if not isinstance(ids, list) or not ids or not all(isinstance(x, str) for x in ids):
        raise _bad("`ids` phải là danh sách id thùng rác (không rỗng)")
    purged: list[str] = []
    errors: list[dict[str, str]] = []
    for tid in dict.fromkeys(ids[:MAX_BATCH]):
        try:
            src, _original = _trash_file(tid)
            src.unlink()
            _prune_trash_dirs(src)
            purged.append(tid)
        except (ApiError, OSError) as exc:
            errors.append({"path": tid, "error": exc.message if isinstance(exc, ApiError) else str(exc)})
    return {"purged": purged, "errors": errors}


def upload_asset(handler: Any, qs: dict[str, list[str]]) -> dict[str, Any]:
    try:
        return _upload(handler, qs)
    except ApiError:
        handler.close_connection = True  # body chưa đọc hết → không dùng lại kết nối keep-alive
        raise


def _upload(handler: Any, qs: dict[str, list[str]]) -> dict[str, Any]:
    """POST /asset-library/upload?path=assets/<kind>/<thư mục>/<tên>: body = bytes thô của file. Không ghi đè file có sẵn."""
    path = (qs.get("path") or [""])[0]
    kind = db.asset_kind(path) if isinstance(path, str) else None
    if kind is None or "\\" in path or ".." in path.split("/"):
        raise _bad("`path` phải là assets/{bg,meme,sfx,music}/…/<tên file>")
    dest = (ROOT / path).resolve()
    name = dest.name
    if (ROOT / "assets").resolve() not in dest.parents:
        raise _bad("`path` không hợp lệ")
    if dest.suffix.lower() not in KIND_EXT[kind]:
        raise _bad(f"Đuôi file không hợp lệ cho {kind}: cho phép {', '.join(sorted(KIND_EXT[kind]))}")
    if not FILE_RX.match(name) or len(name) > 100:
        raise _bad("Tên file chỉ gồm chữ, số, '-', '_', dấu cách / chấm ở giữa (tối đa 100 ký tự)")
    if not dest.parent.is_dir():
        raise _bad(f"Thư mục chưa tồn tại: {rel(dest.parent)} — tạo thư mục trước")
    if dest.exists():
        raise _bad(f"Đã có file {name} trong thư mục này", HTTPStatus.CONFLICT)
    length = int(handler.headers.get("Content-Length") or 0)
    if length <= 0:
        raise _bad("Thiếu nội dung file (Content-Length)", HTTPStatus.LENGTH_REQUIRED)
    if length > MAX_UPLOAD:
        raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, f"File quá lớn (tối đa {MAX_UPLOAD // 1024 // 1024} MB)")
    part = dest.with_name(name + ".part")
    try:
        left = length
        with part.open("wb") as fh:
            while left > 0:
                buf = handler.rfile.read(min(CHUNK, left))
                if not buf:
                    raise _bad("Upload bị ngắt giữa chừng")
                fh.write(buf)
                left -= len(buf)
        os.replace(part, dest)
    finally:
        part.unlink(missing_ok=True)
    _relink_db(None, rel(dest))
    return {"path": rel(dest), "size": length, "sync_error": _sync_after()}
