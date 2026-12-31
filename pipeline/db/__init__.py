"""SQLite threads-video: `data/threads.db`. Thiết kế + DDL: `docs/DB.md`.

`timeline.json` vẫn là nguồn chân lý cho segment + meme/sfx/bg/music;
gói này chỉ đọc timeline để đồng bộ, không bao giờ ghi ngược.
"""

from pipeline.db.core import DATA_DIR, DB_PATH, ROOT, connect, migrate, now_iso, rel
from pipeline.db.repo import (
    add_category,
    copy_project_row,
    ensure_project,
    find_post_for_project,
    finish_run,
    finish_scrape,
    manual_picks,
    project_overview,
    project_row,
    project_runs,
    rename_project_rows,
    restore_project_row,
    save_analysis,
    set_project_category,
    start_run,
    start_scrape,
    trash_project_row,
    upsert_post,
    upsert_tts,
)
from pipeline.db.avatars import avatar_paths
from pipeline.db.comments import comment_rows, segment_comment_id, set_comment_pick, upsert_comments
from pipeline.db.parts import list_media, list_parts, set_part_excluded, upsert_media, upsert_parts
from pipeline.db.sync import ASSET_KINDS, asset_kind, scan_assets, sync_timeline, upsert_asset

__all__ = [
    "avatar_paths", "comment_rows", "segment_comment_id", "set_comment_pick", "list_media", "list_parts", "set_part_excluded", "upsert_media", "upsert_parts",
    "ASSET_KINDS", "DATA_DIR", "DB_PATH", "ROOT", "add_category", "asset_kind", "connect",
    "copy_project_row", "ensure_project", "find_post_for_project", "finish_run", "finish_scrape",
    "manual_picks", "migrate", "now_iso", "project_overview", "project_row", "project_runs", "rel",
    "rename_project_rows", "restore_project_row", "save_analysis", "scan_assets", "set_project_category",
    "start_run", "start_scrape", "sync_timeline", "trash_project_row", "upsert_asset", "upsert_comments",
    "upsert_post", "upsert_tts",
]
