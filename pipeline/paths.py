"""Đường dẫn dùng chung — một chỗ duy nhất, không hardcode rải rác.

data/      trạng thái local, không commit: DB, cache TTS, session Threads, dump debug
projects/  mỗi video một thư mục; render/ chứa mp4 xuất ra (không sync sang public/)
"""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

DATA_DIR = ROOT / "data"
# THREADS_VIDEO_DB: trỏ sang DB khác (vd. bản sao khi test API) mà không đụng data/threads.db
DB_PATH = Path(os.environ["THREADS_VIDEO_DB"]) if os.environ.get("THREADS_VIDEO_DB") else DATA_DIR / "threads.db"
TTS_CACHE_DIR = DATA_DIR / "tts_cache"
STATE_PATH = DATA_DIR / "threads_state.json"  # session cũ (một tài khoản); nay dùng SESSIONS_DIR
SESSIONS_DIR = DATA_DIR / "sessions"  # mỗi tài khoản Threads một file <handle>.json
DEBUG_DUMP_PATH = DATA_DIR / "debug_payload.json"
TEMPLATE_PATH = DATA_DIR / "video_template.json"  # mẫu cấu hình cho video mới (app "Dùng làm mẫu mặc định")

# Tải video TikTok (pipeline/tiktok): session Chrome đã đăng nhập, tên tài khoản, yêu cầu + kết quả lượt tải
TIKTOK_SESSION_PATH = DATA_DIR / "tiktok_session.json"
TIKTOK_META_PATH = DATA_DIR / "tiktok_meta.json"
TIKTOK_REQUEST_PATH = DATA_DIR / "tiktok_request.json"
TIKTOK_RUN_PATH = DATA_DIR / "tiktok_run.json"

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
