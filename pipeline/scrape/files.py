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
    return data


def save_input(data: dict[str, Any], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    clean = {k: v for k, v in data.items() if not k.startswith("_")}
    path.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
