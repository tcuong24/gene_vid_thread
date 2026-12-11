"""Đọc / ghi input.json (schema docs/SCHEMA.md)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def load_manual_input(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    required = ("post", "comments")
    for k in required:
        if k not in data:
            raise ValueError(f"input.json thiếu khóa '{k}'")
    if "author" not in data["post"] or "text" not in data["post"]:
        raise ValueError("post cần author + text")
    data["comments"] = _with_parents(data["comments"])
    return data


def _with_parents(comments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """`reply: true` (trả lời comment ngay trên) → `parent` = vị trí comment đầu nhánh, như kết quả cào."""
    out: list[dict[str, Any]] = []
    root: int | None = None
    for i, c in enumerate(comments):
        is_reply = bool(c.get("reply")) and root is not None
        if not is_reply:
            root = i
        out.append({**{k: v for k, v in c.items() if k != "reply"}, "parent": root if is_reply else None})
    return out


def _with_reply_flag(comment: dict[str, Any]) -> dict[str, Any]:
    clean = {k: v for k, v in comment.items() if k != "parent"}
    return {**clean, "reply": True} if comment.get("parent") is not None else clean


def save_input(data: dict[str, Any], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    clean = {k: v for k, v in data.items() if not k.startswith("_")}
    # Ảnh thô (link CDN, hết hạn) không vào input.json; build ghi `images` dạng file local
    if isinstance(clean.get("post"), dict):
        clean["post"] = {k: v for k, v in clean["post"].items() if k != "media"}
    if isinstance(clean.get("thread"), list):
        clean["thread"] = [{k: v for k, v in p.items() if k != "media"} for p in clean["thread"]]
    if isinstance(clean.get("comments"), list):
        clean["comments"] = [_with_reply_flag(c) for c in clean["comments"]]
    path.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
