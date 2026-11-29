"""Đường dẫn dùng chung — một chỗ duy nhất, không hardcode rải rác.

data/      trạng thái local, không commit: DB, cache TTS, session Threads, dump debug
projects/  mỗi video một thư mục; render/ chứa mp4 xuất ra (không sync sang public/)
"""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

DATA_DIR = ROOT / "data"
DB_PATH = DATA_DIR / "threads.db"
TTS_CACHE_DIR = DATA_DIR / "tts_cache"
STATE_PATH = DATA_DIR / "threads_state.json"
DEBUG_DUMP_PATH = DATA_DIR / "debug_payload.json"

ASSETS_DIR = ROOT / "assets"
PROJECTS_DIR = ROOT / "projects"


def project_dir(name: str) -> Path:
    return PROJECTS_DIR / name


def render_dir(name: str) -> Path:
    return project_dir(name) / "render"


def rel(path: Path | str) -> str:
    """Đường dẫn relative từ ROOT, dạng posix (chạy được cả Windows)."""
    p = Path(path)
    if not p.is_absolute():
        return p.as_posix()
    try:
        return p.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return p.as_posix()
