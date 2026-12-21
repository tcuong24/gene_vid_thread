"""Quét assets/ + đồng bộ timeline.json → segments / asset_usages (chỉ đọc file, không ghi ngược)."""

from __future__ import annotations

import hashlib
import sqlite3
from pathlib import Path

from pipeline.db.core import ROOT, now_iso, rel
from pipeline.db.repo import ensure_project

ASSET_KINDS = ("bg", "meme", "sfx", "music")


# --- Asset ---


def _probe_or_none(path: Path) -> float | None:
    if path.suffix.lower() not in {".mp3", ".wav", ".m4a", ".ogg", ".mp4", ".webm", ".mov", ".gif"}:
        return None
    try:
        from pipeline.tts import probe_duration

        return round(probe_duration(path), 3)
    except Exception:  # noqa: BLE001 — thiếu ffprobe / file hỏng: bỏ qua
        return None


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def asset_kind(rel_path: str) -> str | None:
    """'assets/meme/x.gif' → 'meme'; ngoài assets/{bg,meme,sfx,music}/ → None."""
    parts = rel_path.split("/")
    if len(parts) >= 3 and parts[0] == "assets" and parts[1] in ASSET_KINDS:
        return parts[1]
    return None


def upsert_asset(conn: sqlite3.Connection, rel_path: str, *, probe: bool = True) -> int | None:
    kind = asset_kind(rel_path)
    if kind is None or rel_path.endswith("/.gitkeep"):
        return None
    path = ROOT / rel_path
    ts = now_iso()
    exists = path.is_file()
    row = conn.execute("SELECT id, sha256, size_bytes FROM assets WHERE rel_path = ?", (rel_path,)).fetchone()
    size = path.stat().st_size if exists else None
    if row is not None and (not exists or row["size_bytes"] == size):
        # File không đổi (theo size) → chỉ cập nhật cờ missing, khỏi hash lại
        conn.execute(
            "UPDATE assets SET missing = ?, scanned_at = ? WHERE id = ?",
            (int(not exists), ts, row["id"]),
        )
        return int(row["id"])
    sha = _sha256(path) if exists else None
    dur = _probe_or_none(path) if exists and probe else None
    if row is None:
        cur = conn.execute(
            """INSERT INTO assets (kind, rel_path, sha256, size_bytes, duration_s, missing, scanned_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (kind, rel_path, sha, size, dur, int(not exists), ts),
        )
        return int(cur.lastrowid)
    conn.execute(
        """UPDATE assets SET sha256 = ?, size_bytes = ?, duration_s = ?, missing = 0,
             scanned_at = ? WHERE id = ?""",
        (sha, size, dur, ts, row["id"]),
    )
    return int(row["id"])


def scan_assets(conn: sqlite3.Connection) -> dict[str, int]:
    """Quét assets/ vào bảng assets; file đã mất → missing = 1 (không xoá dòng)."""
    seen: set[str] = set()
    for kind in ASSET_KINDS:
        d = ROOT / "assets" / kind
        if not d.is_dir():
            continue
        for path in sorted(d.rglob("*")):
            if path.is_file() and path.name != ".gitkeep":
                r = rel(path)
                upsert_asset(conn, r)
                seen.add(r)
    missing = 0
    for row in conn.execute("SELECT id, rel_path FROM assets WHERE missing = 0").fetchall():
        if row["rel_path"] not in seen and not (ROOT / row["rel_path"]).is_file():
            conn.execute("UPDATE assets SET missing = 1, scanned_at = ? WHERE id = ?", (now_iso(), row["id"]))
            missing += 1
    conn.commit()
    return {"found": len(seen), "newly_missing": missing}


# --- Đồng bộ timeline.json → segments + asset_usages (chỉ đọc file) ---


def sync_timeline(conn: sqlite3.Connection, project: str) -> dict[str, int]:
    from pipeline.timeline import load_timeline

    project_id = ensure_project(conn, project)
    timeline_path = ROOT / "projects" / project / "timeline.json"
    tl = load_timeline(timeline_path)
    if tl is None:
        raise FileNotFoundError(f"Không thấy {rel(timeline_path)}")

    prow = conn.execute(
        "SELECT post_id, active_analysis_id FROM projects WHERE id = ?", (project_id,)
    ).fetchone()
    # text_clean của comment selected → comment_id (để nối segment với comment gốc)
    comment_by_text: dict[str, int] = {}
    if prow["active_analysis_id"] is not None:
        for r in conn.execute(
            """SELECT comment_id, text_clean FROM comment_decisions
               WHERE analysis_run_id = ? AND decision = 'selected'""",
            (prow["active_analysis_id"],),
        ):
            comment_by_text.setdefault(r["text_clean"], r["comment_id"])

    keys = {s.id for s in tl.segments}
    for r in conn.execute("SELECT seg_key FROM segments WHERE project_id = ?", (project_id,)).fetchall():
        if r["seg_key"] not in keys:
            conn.execute(
                "DELETE FROM segments WHERE project_id = ? AND seg_key = ?", (project_id, r["seg_key"])
            )
    for s in tl.segments:
        tts = conn.execute(
            "SELECT key FROM tts_cache WHERE text = ? ORDER BY last_used_at DESC LIMIT 1", (s.speech or s.text,)
        ).fetchone()
        conn.execute(
            """INSERT INTO segments
               (project_id, seg_key, kind, comment_id, author, text, audio_rel, duration, tts_key)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(project_id, seg_key) DO UPDATE SET
                 kind = excluded.kind, comment_id = excluded.comment_id,
                 author = excluded.author, text = excluded.text,
                 audio_rel = excluded.audio_rel, duration = excluded.duration,
                 tts_key = excluded.tts_key""",
            (project_id, s.id, s.kind,
             comment_by_text.get(s.text) if s.kind == "comment" else None,
             s.author, s.text, s.audio, s.duration, tts["key"] if tts else None),
        )

    conn.execute("DELETE FROM asset_usages WHERE project_id = ?", (project_id,))
    usages: list[tuple[str, str, str]] = [(tl.bg, "bg", "")]
    if tl.music:
        usages.append((tl.music.file, "music", ""))
    for s in tl.segments:
        for m in s.memes:
            usages.append((m.file, "meme", s.id))
        if s.sfx:
            usages.append((s.sfx.file, "sfx", s.id))
    n_usage = 0
    for file, role, seg_key in usages:
        aid = upsert_asset(conn, file)
        if aid is None:
            continue
        conn.execute(
            "INSERT OR IGNORE INTO asset_usages (project_id, asset_id, role, seg_key) VALUES (?, ?, ?, ?)",
            (project_id, aid, role, seg_key),
        )
        n_usage += 1
    conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now_iso(), project_id))
    conn.commit()
    return {"segments": len(tl.segments), "asset_usages": n_usage}
