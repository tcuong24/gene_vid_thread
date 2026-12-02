"""Mẫu cấu hình cho video mới (`data/video_template.json`).

App lưu khi tick "Dùng làm mẫu mặc định"; `build.py` áp khi project chưa có timeline.json.
Không phải schema timeline — chỉ phần người dùng chọn (không có audio).
"""

from __future__ import annotations

from pydantic import BaseModel

from pipeline.paths import TEMPLATE_PATH
from pipeline.timeline import MusicRef, SpeechText, Style


class VideoTemplate(BaseModel):
    bg: str | None = None
    music: MusicRef | None = None
    gap: float | None = None
    style: Style | None = None
    intro: SpeechText | None = None
    outro: SpeechText | None = None


def load_template() -> VideoTemplate | None:
    if not TEMPLATE_PATH.is_file():
        return None
    return VideoTemplate.model_validate_json(TEMPLATE_PATH.read_text(encoding="utf-8"))


def save_template(t: VideoTemplate) -> None:
    TEMPLATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    TEMPLATE_PATH.write_text(t.model_dump_json(indent=2), encoding="utf-8")
