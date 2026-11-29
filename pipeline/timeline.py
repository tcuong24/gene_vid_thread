"""Pydantic models + builder: input.json -> timeline.json."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field


# --- Schema hợp đồng chung với remotion/src/types.ts ---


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


class MusicRef(BaseModel):
    file: str
    volume: float = 0.3


class Timeline(BaseModel):
    fps: int = 30
    bg: str = "assets/bg/.gitkeep"
    music: MusicRef | None = None
    gap: float = 0.4
    segments: list[Segment] = Field(default_factory=list)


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
    """Giữ meme/sfx/bg/music từ timeline cũ nếu user đã chỉnh tay."""
    if old is None:
        return new

    new.bg = old.bg
    new.music = old.music

    old_by_id = {s.id: s for s in old.segments}
    for seg in new.segments:
        prev = old_by_id.get(seg.id)
        if prev is None:
            continue
        seg.meme = prev.meme
        seg.sfx = prev.sfx

    return new


def build_timeline_from_tts(
    *,
    project_name: str,
    segments_data: list[dict],
    fps: int = 30,
    gap: float = 0.4,
    bg: str = "assets/bg/.gitkeep",
) -> Timeline:
    """segments_data: list of dict với keys id,kind,author,text,audio,duration,words."""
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
            )
        )
    return Timeline(fps=fps, bg=bg, gap=gap, segments=segments)


def save_timeline(timeline: Timeline, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        timeline.model_dump_json(indent=2, exclude_none=False),
        encoding="utf-8",
    )


def total_duration(timeline: Timeline) -> float:
    if not timeline.segments:
        return 0.0
    gaps = timeline.gap * max(0, len(timeline.segments) - 1)
    return sum(s.duration for s in timeline.segments) + gaps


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
        ]
    )
    print(json.dumps(json.loads(sample.model_dump_json()), ensure_ascii=False, indent=2))
