"""Tạo giọng cho từng phần của timeline đã có: lời/giọng sửa tay (override) + intro/outro.

Dùng chung cho `build.py` (intro/outro sau merge) và `resynth.py` (nút "Tạo giọng" ở app).
Chỉ đổi text/voice/audio/duration/words của phần được làm; meme/sfx/bg/music giữ nguyên.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any

from pipeline import db
from pipeline.paths import TTS_CACHE_DIR, project_dir
from pipeline.timeline import Bumper, Segment, Timeline, Word, stale_parts
from pipeline.tts import DEFAULT_COMMENT_VOICE, DEFAULT_POST_VOICE, cache_key, synthesize_one

BUMPER_IDS = ("intro", "outro")


def default_voice(kind: str) -> str:
    return DEFAULT_POST_VOICE if kind == "post" else DEFAULT_COMMENT_VOICE


def _wanted(seg: Segment) -> tuple[str, str]:
    """(text, voice) mà segment nên có: override nếu có, không thì giữ hiện tại."""
    if seg.override is not None:
        return seg.override.text, seg.override.voice
    return seg.text, seg.voice or default_voice(seg.kind)


async def synth_parts(
    timeline: Timeline,
    *,
    project: str,
    ids: list[str] | None = None,
    fresh: bool = False,
    conn: sqlite3.Connection | None = None,
    log: Any = print,
    done: list[str] | None = None,
) -> list[str]:
    """Tạo giọng cho `ids` (None → mọi phần `stale_parts`). Sửa `timeline` tại chỗ, trả id đã làm.

    `done` (nếu truyền) được nối dần từng phần xong — lỗi giữa chừng vẫn biết phần nào đã đổi.
    Id không có trong timeline (vd. "intro" khi chưa đặt intro) → ValueError.
    """
    targets = stale_parts(timeline) if ids is None else ids
    audio_dir = project_dir(project) / "audio"
    by_id = {s.id: s for s in timeline.segments}
    if done is None:
        done = []
    for part_id in targets:
        if part_id in BUMPER_IDS:
            bumper: Bumper | None = getattr(timeline, part_id)
            if bumper is None:
                raise ValueError(f"Chưa đặt {part_id}")
            text, voice = bumper.text, bumper.voice
        else:
            seg = by_id.get(part_id)
            if seg is None:
                raise ValueError(f"Không có segment {part_id}")
            text, voice = _wanted(seg)
        if not text.strip():
            raise ValueError(f"{part_id}: lời đọc rỗng")

        log(f"TTS {part_id} ({voice}): {text[:60]}{'…' if len(text) > 60 else ''}")
        out = audio_dir / f"{part_id}.mp3"
        meta = await synthesize_one(text, voice, out, TTS_CACHE_DIR, fresh=fresh)
        audio_rel = f"projects/{project}/audio/{part_id}.mp3"
        words = [Word(**w) for w in meta["words"]]
        if part_id in BUMPER_IDS:
            setattr(
                timeline,
                part_id,
                bumper.model_copy(  # type: ignore[union-attr]
                    update={"audio": audio_rel, "duration": meta["duration"], "words": words}
                ),
            )
        else:
            seg.text = text
            seg.voice = voice
            seg.audio = audio_rel
            seg.duration = meta["duration"]
            seg.words = words
        if conn is not None:
            key = cache_key(text, voice)
            db.upsert_tts(
                conn,
                key=key,
                voice=voice,
                text=text,
                audio_rel=db.rel(TTS_CACHE_DIR / f"{key}.mp3"),
                duration=meta["duration"],
                words_source=meta.get("words_source", "char_fallback"),
            )
        log(f"  → {meta['duration']:.2f}s")
        done.append(part_id)
    return done


def missing_bumper_audio(timeline: Timeline, root: Path) -> list[str]:
    """Id intro/outro có ghi audio nhưng file mất (vd. copy project) — để build tạo lại."""
    out: list[str] = []
    for part_id in BUMPER_IDS:
        b: Bumper | None = getattr(timeline, part_id)
        if b is not None and b.audio and not (root / b.audio).is_file():
            out.append(part_id)
    return out
