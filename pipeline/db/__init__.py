"""SQLite threads-video: `data/threads.db`. Thiết kế + DDL: `docs/DB.md`.

`timeline.json` vẫn là nguồn chân lý cho segment + meme/sfx/bg/music;
gói này chỉ đọc timeline để đồng bộ, không bao giờ ghi ngược.
"""

from pipeline.db.core import DATA_DIR, DB_PATH, ROOT, connect, migrate, now_iso, rel
from pipeline.db.repo import (
    add_category,
    ensure_project,
    find_post_for_project,
    finish_run,
    finish_scrape,
    save_analysis,
    set_project_category,
    start_run,
    start_scrape,
    upsert_comments,
    upsert_post,
    upsert_tts,
)
from pipeline.db.sync import ASSET_KINDS, asset_kind, scan_assets, sync_timeline, upsert_asset

__all__ = [
    "ASSET_KINDS", "DATA_DIR", "DB_PATH", "ROOT", "add_category", "asset_kind", "connect",
    "ensure_project", "find_post_for_project", "finish_run", "finish_scrape", "migrate",
    "now_iso", "rel", "save_analysis", "scan_assets", "set_project_category", "start_run",
    "start_scrape", "sync_timeline", "upsert_asset", "upsert_comments", "upsert_post",
    "upsert_tts",
]
