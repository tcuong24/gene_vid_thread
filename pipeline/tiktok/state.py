"""Kết quả lượt tải ghi ra data/tiktok_run.json (ghi nguyên tử) để app đọc qua GET /api/tiktok/run."""

from __future__ import annotations

import json
import os
import threading
import time
from typing import Any

from pipeline.paths import TIKTOK_RUN_PATH

_lock = threading.Lock()


def new_row(url: str, video_id: str = "") -> dict[str, Any]:
    return {"url": url, "id": video_id, "author": "", "caption": "", "layer": None,
            "status": "waiting", "percent": 0, "file": "", "error": "", "audio": "", "audio_error": ""}


def write_run(rows: list[dict[str, Any]], *, finished: bool = False) -> None:
    payload = {"rows": rows, "finished": finished, "updated_at": time.time()}
    with _lock:
        TIKTOK_RUN_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = TIKTOK_RUN_PATH.with_name(TIKTOK_RUN_PATH.name + ".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, TIKTOK_RUN_PATH)


def read_run() -> dict[str, Any]:
    try:
        data = json.loads(TIKTOK_RUN_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"rows": [], "finished": True, "updated_at": 0}
    return data if isinstance(data, dict) and isinstance(data.get("rows"), list) else {"rows": [], "finished": True, "updated_at": 0}
