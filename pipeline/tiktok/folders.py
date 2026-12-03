"""Quản lý thư mục trong assets/ cho màn Tải TikTok: liệt kê, tạo, đổi tên, xoá.

Chỉ đổi tên / xoá thư mục RỖNG: thư mục có file có thể đang được dự án / DB tham chiếu theo đường dẫn.
Bốn thư mục gốc (bg, meme, sfx, music) được bảo vệ — không đổi tên, không xoá.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from pipeline.paths import ASSETS_DIR
from pipeline.tiktok.fetch import resolve_dest

PROTECTED = ("bg", "meme", "sfx", "music")
MAX_DEPTH = 5  # số cấp tối đa dưới assets/
MAX_FOLDERS = 500
NAME_RX = re.compile(r"^[^\W_][\w\-]*(?:[ .][\w\-]+)*$", re.UNICODE)


class FolderError(Exception):
    pass


def _clean_name(name: str) -> str:
    name = (name or "").strip()
    if not NAME_RX.match(name) or len(name) > 60:
        raise FolderError("Tên thư mục chỉ gồm chữ, số, '-', '_', dấu cách / chấm ở giữa (tối đa 60 ký tự)")
    return name


def _resolve(path: str) -> Path:
    try:
        return resolve_dest(path)
    except ValueError as exc:
        raise FolderError(str(exc)) from exc


def _rel(p: Path) -> str:
    return p.relative_to(ASSETS_DIR.resolve().parent).as_posix()


def _depth(p: Path) -> int:
    return len(p.relative_to(ASSETS_DIR.resolve()).parts)


def list_folders() -> list[dict[str, Any]]:
    """Mọi thư mục dưới assets/ (theo thứ tự cây): {path, name, depth, files, protected}."""
    root = ASSETS_DIR.resolve()
    out: list[dict[str, Any]] = []

    def walk(d: Path) -> None:
        if len(out) >= MAX_FOLDERS or (d != root and _depth(d) >= MAX_DEPTH):
            return
        try:
            kids = sorted((c for c in d.iterdir() if c.is_dir() and not c.name.startswith(".")), key=lambda c: c.name.lower())
        except OSError:
            return
        for c in kids:
            try:
                files = sum(1 for f in c.iterdir() if f.is_file())
            except OSError:
                files = 0
            out.append({
                "path": _rel(c), "name": c.name, "depth": _depth(c), "files": files,
                "protected": _depth(c) == 1 and c.name in PROTECTED,
            })
            walk(c)

    if root.is_dir():
        walk(root)
    return out


def create(path: str) -> str:
    """Tạo thư mục (cha được tạo theo nếu thiếu). Trả path relative."""
    target = _resolve(path)
    if _depth(target) > MAX_DEPTH:
        raise FolderError(f"Tối đa {MAX_DEPTH} cấp dưới assets/")
    for part in target.relative_to(ASSETS_DIR.resolve()).parts:
        _clean_name(part)
    if target.exists():
        raise FolderError("Thư mục đã tồn tại")
    target.mkdir(parents=True)
    return _rel(target)


def _require_editable_empty(target: Path, verb: str) -> None:
    if not target.is_dir():
        raise FolderError("Thư mục không tồn tại")
    if _depth(target) == 1 and target.name in PROTECTED:
        raise FolderError(f"Thư mục gốc {target.name} được bảo vệ — không thể {verb}")
    if any(target.iterdir()):
        raise FolderError(f"Thư mục đang có nội dung — chỉ {verb} được thư mục rỗng (tránh làm hỏng đường dẫn dự án đang dùng)")


def rename(path: str, new_name: str) -> str:
    """Đổi tên thư mục rỗng (giữ nguyên thư mục cha). Trả path relative mới."""
    target = _resolve(path)
    _require_editable_empty(target, "đổi tên")
    dest = target.with_name(_clean_name(new_name))
    if dest.exists():
        raise FolderError("Đã có thư mục trùng tên")
    target.rename(dest)
    return _rel(dest)


def delete(path: str) -> None:
    """Xoá thư mục rỗng (không đệ quy)."""
    target = _resolve(path)
    _require_editable_empty(target, "xoá")
    target.rmdir()
