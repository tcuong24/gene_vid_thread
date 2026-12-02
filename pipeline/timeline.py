"""Pydantic models + builder: input.json -> timeline.json."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field


# --- Schema hợp đồng chung với remotion/src/types.ts (nguồn: docs/SCHEMA.md) ---


class Word(BaseModel):
    text: str
    start: float  # giây, tương đối đầu segment
    end: float


class MemeRef(BaseModel):
    file: str
    at: float
    duration: float
    position: Literal["top", "center"] = "center"


class SfxRef(BaseModel):
    file: str
    at: float
    volume: float | None = None


class SegmentOverride(BaseModel):
    """Lời / giọng người dùng sửa ở app. `source` = text gốc lúc sửa (để merge biết còn đúng comment không)."""

    text: str
    voice: str
    source: str


class Segment(BaseModel):
    id: str
    kind: Literal["post", "comment"]
    author: str
    text: str
    audio: str  # đường dẫn tương đối từ public/
    duration: float
    words: list[Word] = Field(default_factory=list)
    meme: MemeRef | None = None
    sfx: SfxRef | None = None
    voice: str | None = None  # giọng đã dùng tạo audio (build/resynth ghi)
    override: SegmentOverride | None = None


class MusicRef(BaseModel):
    file: str
    volume: float = 0.3
    duck: float | None = None  # hệ số nhạc khi đang có giọng; None → 0.4


class Style(BaseModel):
    """Giao diện card + caption. Mặc định = đúng giao diện trước khi có Style."""

    card: Literal["dark", "light", "glass"] = "dark"
    font_size: float = 36  # cỡ chữ card bài gốc (comment nhỏ hơn 4px)
    caption: Literal["word", "line", "off"] = "word"
    caption_pos: Literal["below", "middle", "bottom"] = "bottom"


class Bumper(BaseModel):
    """Intro / outro: câu đọc riêng ngoài segment. audio rỗng + duration 0 = chưa tạo giọng."""

    text: str
    voice: str
    display: Literal["big", "voice"] = "big"
    audio: str = ""
    duration: float = 0.0
    words: list[Word] = Field(default_factory=list)


class Timeline(BaseModel):
    fps: int = 30
    bg: str = "assets/bg/.gitkeep"
    music: MusicRef | None = None
    gap: float = 0.4
    segments: list[Segment] = Field(default_factory=list)
    style: Style | None = None
    intro: Bumper | None = None
    outro: Bumper | None = None


# --- Input scrape schema ---


class PostInput(BaseModel):
    author: str
    text: str
    likes: int = 0


class CommentInput(BaseModel):
    author: str
    text: str
    likes: int = 0


class InputData(BaseModel):
    source_url: str = ""
    post: PostInput
    comments: list[CommentInput] = Field(default_factory=list)


def load_input(path: Path) -> InputData:
    return InputData.model_validate_json(path.read_text(encoding="utf-8"))


def load_timeline(path: Path) -> Timeline | None:
    if not path.exists():
        return None
    return Timeline.model_validate_json(path.read_text(encoding="utf-8"))


def merge_preserve_manual(old: Timeline | None, new: Timeline) -> Timeline:
    """Giữ bg/music/style/intro/outro + meme/sfx (theo id) từ timeline cũ.

    `override` (lời/giọng sửa tay) do build áp *trước* TTS qua `valid_override`, nên
    segment mới đã mang sẵn override còn hợp lệ — ở đây không chép lại.
    """
    if old is None:
        return new

    new.bg = old.bg
    new.music = old.music
    new.style = old.style
    new.intro = old.intro
    new.outro = old.outro

    old_by_id = {s.id: s for s in old.segments}
    for seg in new.segments:
        prev = old_by_id.get(seg.id)
        if prev is None:
            continue
        seg.meme = prev.meme
        seg.sfx = prev.sfx

    return new


def valid_override(old: Timeline | None, seg_id: str, source_text: str) -> SegmentOverride | None:
    """Override của `seg_id` trong timeline cũ, chỉ khi `source` khớp text gốc mới.

    Tập comment đổi thì id trỏ sang comment khác → bỏ lời sửa (khác meme/sfx vẫn theo id).
    """
    if old is None:
        return None
    for s in old.segments:
        if s.id == seg_id and s.override is not None:
            return s.override if s.override.source == source_text else None
    return None


def build_timeline_from_tts(
    *,
    project_name: str,
    segments_data: list[dict],
    fps: int = 30,
    gap: float = 0.4,
    bg: str = "assets/bg/.gitkeep",
) -> Timeline:
    """segments_data: list of dict với keys id,kind,author,text,audio,duration,words (+ voice, override)."""
    segments: list[Segment] = []
    for item in segments_data:
        segments.append(
            Segment(
                id=item["id"],
                kind=item["kind"],
                author=item["author"],
                text=item["text"],
                audio=item["audio"],
                duration=float(item["duration"]),
                words=[Word(**w) for w in item.get("words", [])],
                voice=item.get("voice"),
                override=item.get("override"),
            )
        )
    return Timeline(fps=fps, bg=bg, gap=gap, segments=segments)


def save_timeline(timeline: Timeline, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        timeline.model_dump_json(indent=2, exclude_none=False),
        encoding="utf-8",
    )


# --- Sửa từ app cấu hình ---

_UNSET: object = object()


class SegmentMedia(BaseModel):
    """Meme/sfx của một segment gửi từ app (None = bỏ)."""

    meme: MemeRef | None = None
    sfx: SfxRef | None = None


class SpeechText(BaseModel):
    """Lời + giọng người dùng nhập (override segment hoặc intro/outro)."""

    text: str
    voice: str
    display: Literal["big", "voice"] = "big"  # chỉ dùng cho intro/outro


def _apply_bumper(old: Bumper | None, new: SpeechText | None) -> Bumper | None:
    if new is None or not new.text.strip():
        return None
    text = new.text.strip()
    if old is not None and old.text == text and old.voice == new.voice:
        # Chỉ đổi cách hiển thị → giữ audio đã tạo
        return old.model_copy(update={"display": new.display})
    return Bumper(text=text, voice=new.voice, display=new.display)


def update_timeline_settings(
    path: Path,
    *,
    bg: str | None | object = _UNSET,
    music: MusicRef | None | object = _UNSET,
    gap: float | object = _UNSET,
    style: Style | None | object = _UNSET,
    media: dict[str, SegmentMedia] | object = _UNSET,
    overrides: dict[str, SpeechText | None] | object = _UNSET,
    intro: SpeechText | None | object = _UNSET,
    outro: SpeechText | None | object = _UNSET,
) -> Timeline:
    """Đổi phần người dùng chỉnh ở app; không đụng audio/duration/words của segment.

    Tham số không truyền thì giữ giá trị cũ. bg rỗng/None → `assets/bg/.gitkeep` (coi là thiếu).
    `media` / `overrides` chỉ đổi các id có trong map (id lạ → KeyError). Override chỉ là
    *yêu cầu* đổi lời/giọng: text/voice thật đổi khi resynth tạo giọng xong (xem `stale_parts`).
    """
    timeline = load_timeline(path)
    if timeline is None:
        raise FileNotFoundError(f"Chưa có {path} — build trước rồi mới lưu cấu hình")
    if bg is not _UNSET:
        timeline.bg = str(bg) if bg else "assets/bg/.gitkeep"
    if music is not _UNSET:
        timeline.music = music  # type: ignore[assignment]
    if gap is not _UNSET:
        timeline.gap = float(gap)  # type: ignore[arg-type]
    if style is not _UNSET:
        timeline.style = style  # type: ignore[assignment]
    by_id = {s.id: s for s in timeline.segments}
    if media is not _UNSET:
        for seg_id, m in media.items():  # type: ignore[union-attr]
            if seg_id not in by_id:
                raise KeyError(seg_id)
            by_id[seg_id].meme = m.meme
            by_id[seg_id].sfx = m.sfx
    if overrides is not _UNSET:
        for seg_id, o in overrides.items():  # type: ignore[union-attr]
            seg = by_id.get(seg_id)
            if seg is None:
                raise KeyError(seg_id)
            if o is None:
                seg.override = None
                continue
            text = o.text.strip()
            if seg.override is None and text == seg.text and o.voice == seg.voice:
                continue  # không đổi gì
            # source = text gốc từ input: giữ source cũ nếu đã có override (seg.text có thể đã là lời sửa)
            source = seg.override.source if seg.override is not None else seg.text
            seg.override = SegmentOverride(text=text, voice=o.voice, source=source)
    if intro is not _UNSET:
        timeline.intro = _apply_bumper(timeline.intro, intro)  # type: ignore[arg-type]
    if outro is not _UNSET:
        timeline.outro = _apply_bumper(timeline.outro, outro)  # type: ignore[arg-type]
    save_timeline(timeline, path)
    return timeline


def stale_parts(timeline: Timeline) -> list[str]:
    """Id cần tạo giọng: segment có override khác text/voice hiện tại; intro/outro chưa có audio."""
    out: list[str] = []
    if timeline.intro is not None and (not timeline.intro.audio or timeline.intro.duration <= 0):
        out.append("intro")
    for s in timeline.segments:
        if s.override is not None and (s.override.text != s.text or s.override.voice != s.voice):
            out.append(s.id)
    if timeline.outro is not None and (not timeline.outro.audio or timeline.outro.duration <= 0):
        out.append("outro")
    return out


def timeline_parts(timeline: Timeline) -> list[tuple[str, float]]:
    """Các phần phát lần lượt: (id, duration). intro/outro chỉ tính khi đã có giọng.

    Phải khớp `timelineParts` trong remotion/src/types.ts.
    """
    parts: list[tuple[str, float]] = []
    if timeline.intro is not None and timeline.intro.audio and timeline.intro.duration > 0:
        parts.append(("intro", timeline.intro.duration))
    parts.extend((s.id, s.duration) for s in timeline.segments)
    if timeline.outro is not None and timeline.outro.audio and timeline.outro.duration > 0:
        parts.append(("outro", timeline.outro.duration))
    return parts


def total_duration(timeline: Timeline) -> float:
    parts = timeline_parts(timeline)
    if not parts:
        return 0.0
    return sum(d for _, d in parts) + timeline.gap * (len(parts) - 1)


if __name__ == "__main__":
    # Smoke test schema
    sample = Timeline(
        segments=[
            Segment(
                id="seg_00",
                kind="post",
                author="demo",
                text="xin chào",
                audio="projects/video_001/audio/seg_00.mp3",
                duration=1.0,
                words=[Word(text="xin", start=0.0, end=0.3)],
            )
        ],
        style=Style(card="light"),
        intro=Bumper(
            text="xin chào",
            voice="vi-VN-HoaiMyNeural",
            audio="projects/video_001/audio/intro.mp3",
            duration=1.0,
        ),
        outro=Bumper(text="bye", voice="vi-VN-HoaiMyNeural"),
    )
    assert abs(total_duration(sample) - (2.0 + sample.gap)) < 1e-9, total_duration(sample)
    assert stale_parts(sample) == ["outro"], stale_parts(sample)
    print(json.dumps(json.loads(sample.model_dump_json()), ensure_ascii=False, indent=2))
