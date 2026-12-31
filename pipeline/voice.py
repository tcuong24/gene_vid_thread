"""Tạo giọng cho từng phần của timeline đã có: lời/giọng sửa tay (override) + intro/outro.

TTS nhận đúng nguyên văn lời đọc người dùng gõ (`speech`, không có thì `text`) — không tự đổi viết tắt/ký tự.

Dùng chung cho `build.py` (intro/outro sau merge) và `resynth.py` (nút "Tạo giọng" ở app).
Chỉ đổi text/speech/voice/audio/duration/words của phần được làm; meme/sfx/bg/music giữ nguyên.
"""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path
from typing import Any

from pipeline import db
from pipeline.paths import TTS_CACHE_DIR, project_dir
from pipeline.timeline import Bumper, Segment, Timeline, Word, stale_parts
from pipeline.tts import DEFAULT_COMMENT_VOICE, DEFAULT_POST_VOICE, align_words, cache_key, synthesize_one

BUMPER_IDS = ("intro", "outro")


def default_voice(kind: str) -> str:
    return DEFAULT_POST_VOICE if kind == "post" else DEFAULT_COMMENT_VOICE


def _wanted(seg: Segment) -> tuple[str, str | None, str]:
    """(chữ hiện, lời đọc riêng, giọng) mà segment nên có: override nếu có, không thì giữ hiện tại."""
    if seg.override is not None:
        return seg.override.text, seg.override.speech, seg.override.voice
    return seg.text, seg.speech, seg.voice or default_voice(seg.kind)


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
            shown, speech, voice = bumper.text, bumper.speech, bumper.voice
        else:
            seg = by_id.get(part_id)
            if seg is None:
                raise ValueError(f"Không có segment {part_id}")
            shown, speech, voice = _wanted(seg)
        text = speech or shown  # lời đưa vào TTS
        if not text.strip():
            if ids is None:  # lượt "mọi phần cần": khối để trống (vd. ảnh chưa viết lời) không chặn các phần khác
                log(f"Bỏ qua {part_id}: chưa có lời đọc")
                continue
            raise ValueError(f"{part_id}: lời đọc rỗng")

        log(f"TTS {part_id} ({voice}): {text[:60]}{'…' if len(text) > 60 else ''}")
        out = audio_dir / f"{part_id}.mp3"
        meta = await synthesize_one(text, voice, out, TTS_CACHE_DIR, fresh=fresh)
        audio_rel = f"projects/{project}/audio/{part_id}.mp3"
        words = [Word(**w) for w in align_words(shown, speech, meta["words"])]
        if part_id in BUMPER_IDS:
            setattr(
                timeline,
                part_id,
                bumper.model_copy(  # type: ignore[union-attr]
                    update={"audio": audio_rel, "duration": meta["duration"], "words": words}
                ),
            )
        else:
            seg.text = shown
            seg.speech = speech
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


PREVIEW_DIR = TTS_CACHE_DIR / "preview"


def voice_label(voice: str) -> str:
    """Tên đọc được của giọng: "vieneu:Ngọc Huyền" → "Ngọc Huyền", "vi-VN-HoaiMyNeural" → "Hoai My"."""
    if voice.startswith("vieneu:"):
        return voice.removeprefix("vieneu:")
    name = voice.split("-")[-1].removesuffix("Neural")
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", name)


async def preview_voice(voice: str) -> Path:
    """Câu demo ngắn của một giọng (nút "Nghe thử giọng" ở app); tạo lần đầu, sau đó lấy cache."""
    text = f"Xin chào, mình là {voice_label(voice)}."
    out = PREVIEW_DIR / f"{cache_key(text, voice)}.mp3"
    if not out.is_file():
        await synthesize_one(text, voice, out, TTS_CACHE_DIR)
    return out


def missing_bumper_audio(timeline: Timeline, root: Path) -> list[str]:
    """Id intro/outro đang bật, có ghi audio nhưng file mất (vd. copy project) — để build tạo lại."""
    out: list[str] = []
    for part_id in BUMPER_IDS:
        b: Bumper | None = getattr(timeline, part_id)
        if b is not None and b.enabled and b.audio and not (root / b.audio).is_file():
            out.append(part_id)
    return out


if __name__ == "__main__":
    import asyncio

    # Khối chưa có lời đọc (vd. ảnh để trống) không làm hỏng cả lượt "Tạo giọng" mọi phần cần: bỏ qua + báo
    _tl = Timeline(segments=[Segment(id="img_01", kind="image", author="", text="", audio="", duration=2)])
    _log: list[str] = []
    assert asyncio.run(synth_parts(_tl, project="_smoke", log=_log.append)) == []
    assert any("img_01" in m and "chưa có lời đọc" in m for m in _log), _log
    print("voice.py smoke ok")
