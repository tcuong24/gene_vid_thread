"""Pydantic models + builder: input.json -> timeline.json."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator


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
    volume: float | None = None  # tiếng của meme video (0..1); None → 1.0, 0 = tắt tiếng


def _fold_meme(meme: MemeRef | None, memes: list[MemeRef]) -> list[MemeRef]:
    """Timeline/body cũ chỉ có `meme` (một cái) → gộp vào đầu danh sách `memes`."""
    return [meme, *memes] if meme is not None else memes


class SfxRef(BaseModel):
    file: str
    at: float
    volume: float | None = None


class SegmentOverride(BaseModel):
    """Lời / giọng người dùng sửa ở app. `source` = text gốc lúc sửa (để merge biết còn đúng comment không)."""

    text: str
    voice: str
    source: str
    speech: str | None = None  # lời đọc riêng cho TTS, khác chữ trên video; None → đọc `text`


class ChatRef(BaseModel):
    """Đoạn `kind: "chat"`: tin trong ảnh chat. Remotion vẽ một thẻ cho cả nhóm (`group`), mở tới `reveal_bottom`."""

    group: str  # id ảnh (chat<k>)
    image: str  # relative public/, vd. projects/<p>/chats/chat1.png
    width: int  # kích thước ảnh gốc (pixel)
    height: int
    crop_top: int  # cắt bỏ phía trên (thanh trạng thái, hoặc cả thanh tên khi style.chat_head = false)
    reveal_bottom: int  # đáy tin này trong ảnh gốc — thẻ mở tới đây khi tin bắt đầu đọc
    side: Literal["L", "R"]


class ImageRef(BaseModel):
    """Ảnh trong bài/phần (chỉ để nhìn). `file` relative public/, vd. projects/<p>/images/<code>_1_0.jpg."""

    file: str
    width: int
    height: int


def clean_speech(text: str, speech: str | None) -> str | None:
    """Lời đọc riêng: rỗng hoặc trùng chữ hiện (không kể khoảng trắng) → None. Còn lại giữ nguyên chữ người dùng gõ."""
    if speech is None or not speech.strip() or speech.split() == text.split():
        return None
    return speech.strip()


def part_id(n: int) -> str:
    """Id đoạn của phần thứ n trong chuỗi bài: phần 1 = seg_00, phần n ≥ 2 = part_NN (ổn định, không theo vị trí)."""
    return "seg_00" if n == 1 else f"part_{n:02d}"


class Segment(BaseModel):
    id: str
    kind: Literal["post", "comment", "chat"]
    author: str
    text: str
    audio: str  # đường dẫn tương đối từ public/
    duration: float
    words: list[Word] = Field(default_factory=list)
    meme: MemeRef | None = None  # kiểu cũ (một meme); đọc vào thì gộp sang `memes`, ghi ra luôn null
    memes: list[MemeRef] = Field(default_factory=list)  # nhiều meme trong một đoạn, `at` tính từ đầu đoạn
    sfx: SfxRef | None = None
    voice: str | None = None  # giọng đã dùng tạo audio (build/resynth ghi)
    override: SegmentOverride | None = None
    speech: str | None = None  # lời ĐANG có audio khi khác `text` (chữ hiện trên video); None → đọc đúng `text`
    likes: int | None = None  # lượt thích từ input (hiện trên card kiểu Threads); timeline cũ thiếu → không hiện số
    chat: ChatRef | None = None  # chỉ có khi kind == "chat"
    part: int | None = None  # kind "post": số phần trong chuỗi (1 = seg_00); timeline cũ thiếu
    images: list[ImageRef] = Field(default_factory=list)  # kind "post": ảnh của phần (hiện cùng câu cuối)
    avatar: str | None = None  # ảnh đại diện của `author`, relative public/; thiếu → hình người mặc định
    reply_to: str | None = None  # kind "comment": id đoạn comment gốc của nhánh (trả lời lồng, đứng liền sau nó)

    @model_validator(mode="after")
    def _legacy_meme(self) -> "Segment":
        self.memes = _fold_meme(self.meme, self.memes)
        self.meme = None
        return self


class MusicRef(BaseModel):
    file: str
    volume: float = 0.3
    duck: float | None = None  # hệ số nhạc khi đang có giọng; None → 0.4


class Style(BaseModel):
    """Giao diện card + caption. Mặc định = đúng giao diện trước khi có Style."""

    card: Literal["dark", "light", "glass"] = "dark"
    font_size: float = 36  # cỡ chữ card bài gốc (comment nhỏ hơn 4px)
    caption: Literal["word", "line", "off"] = "word"
    caption_pos: Literal["top", "below", "middle", "bottom"] = "bottom"
    chat_anim: float | None = Field(default=None, ge=0.2, le=3.0)  # giây chạy hiệu ứng thẻ ảnh chat; None → 0.75
    chat_head: bool | None = None  # giữ thanh tên người chat ở đầu ảnh; None → true
    chat_caption: bool | None = None  # phụ đề cho đoạn chat; None → false
    post_reveal: Literal["sentence", "off"] | None = None  # bài hiện dần theo câu; None → "sentence"
    logo: bool | None = None  # logo kênh ở giữa đỉnh khung suốt video; None → false


class Bumper(BaseModel):
    """Intro / outro: câu đọc riêng ngoài segment. audio rỗng + duration 0 = chưa tạo giọng."""

    text: str
    voice: str
    display: Literal["big", "voice", "logo"] = "big"  # "logo" = màn logo kênh + câu đang đọc
    speech: str | None = None  # lời đọc riêng, khác chữ hiện; None → đọc `text`
    audio: str = ""
    duration: float = 0.0
    words: list[Word] = Field(default_factory=list)


class Timeline(BaseModel):
    fps: int = 30
    bg: str = "assets/bg/.gitkeep"
    music: MusicRef | None = None
    gap: float = 0.4
    chat_gap: float | None = Field(default=None, ge=0, le=2)  # nghỉ giữa 2 tin cùng một ảnh chat; None → 0.15
    segments: list[Segment] = Field(default_factory=list)
    style: Style | None = None
    intro: Bumper | None = None
    outro: Bumper | None = None


# --- Input scrape schema ---


class ImageIn(BaseModel):
    file: str  # relative public/ (projects/<p>/images/...)
    width: int
    height: int


class PostInput(BaseModel):
    author: str
    text: str
    likes: int = 0
    images: list[ImageIn] = Field(default_factory=list)


class PartInput(BaseModel):
    """Phần tác giả tự nối (2..N) của bài."""

    idx: int
    text: str
    likes: int = 0
    images: list[ImageIn] = Field(default_factory=list)


class CommentInput(BaseModel):
    author: str
    text: str
    likes: int = 0
    reply: bool = False  # trả lời lồng: thuộc nhánh của comment không-reply gần nhất phía trên


def parse_thread(items: object) -> list[PartInput]:
    """`thread` của input.json → phần 2..N. Nhập tay thiếu `idx` → theo vị trí; sai → ValueError dễ hiểu."""
    if not isinstance(items, list):
        raise ValueError("thread phải là danh sách các phần")
    parts: list[PartInput] = []
    for n, item in enumerate(items, start=2):
        if isinstance(item, PartInput):
            parts.append(item)
            continue
        if not isinstance(item, dict) or not (isinstance(item.get("text"), str) or item.get("images")):
            raise ValueError(f"thread: phần thứ {n - 1} cần `text` (hoặc `images`)")
        try:
            parts.append(PartInput.model_validate({"text": "", **item, "idx": n if item.get("idx") is None else item["idx"]}))
        except ValidationError as exc:
            e = exc.errors()[0]
            raise ValueError(f"thread: phần thứ {n - 1}, {'.'.join(map(str, e['loc']))}: {e['msg']}") from exc
    ids = [p.idx for p in parts]
    if any(i < 2 for i in ids) or len(set(ids)) != len(ids):
        raise ValueError(f"thread: `idx` phải từ 2 và không trùng, đang là {ids}")
    return parts


class InputData(BaseModel):
    source_url: str = ""
    post: PostInput
    thread: list[PartInput] = Field(default_factory=list)
    comments: list[CommentInput] = Field(default_factory=list)

    @field_validator("thread", mode="before")
    @classmethod
    def _thread(cls, v: object) -> list[PartInput]:
        return parse_thread(v if v is not None else [])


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
    new.chat_gap = old.chat_gap
    new.intro = old.intro
    new.outro = old.outro

    old_by_id = {s.id: s for s in old.segments}
    for seg in new.segments:
        prev = old_by_id.get(seg.id)
        if prev is None:
            continue
        seg.memes = prev.memes
        seg.sfx = prev.sfx

    return new


def valid_override(old: Timeline | None, seg_id: str, source_text: str) -> SegmentOverride | None:
    """Override của `seg_id` trong timeline cũ, chỉ khi `source` khớp text gốc mới (không kể khoảng trắng).

    Tập comment đổi thì id trỏ sang comment khác → bỏ lời sửa (khác meme/sfx vẫn theo id).
    """
    if old is None:
        return None
    for s in old.segments:
        if s.id == seg_id and s.override is not None:
            ov = s.override
            if ov.source.split() != source_text.split():
                return None
            # Chỉ khác khoảng trắng (bản cũ gộp xuống dòng) → vẫn là bài đó; chưa sửa lời thì lấy chữ mới
            text = source_text if ov.text == ov.source else ov.text
            return ov.model_copy(update={"text": text, "source": source_text})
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
                speech=item.get("speech"),
                likes=item.get("likes"),
                part=item.get("part"),
                images=[ImageRef(**i) for i in item.get("images") or []],
                avatar=item.get("avatar"),
                reply_to=item.get("reply_to"),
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
    """Meme/sfx của một segment gửi từ app (danh sách rỗng / None = bỏ)."""

    meme: MemeRef | None = None  # body kiểu cũ; gộp vào `memes`
    memes: list[MemeRef] = Field(default_factory=list)
    sfx: SfxRef | None = None

    @model_validator(mode="after")
    def _legacy_meme(self) -> "SegmentMedia":
        self.memes = _fold_meme(self.meme, self.memes)
        self.meme = None
        return self


class SpeechText(BaseModel):
    """Lời + giọng người dùng nhập (override segment hoặc intro/outro)."""

    text: str
    voice: str
    speech: str | None = None  # lời đọc riêng (chỉnh tay cho TTS); None / rỗng → đọc `text`
    display: Literal["big", "voice", "logo"] = "big"  # chỉ dùng cho intro/outro


def _apply_bumper(old: Bumper | None, new: SpeechText | None) -> Bumper | None:
    if new is None or not new.text.strip():
        return None
    text = new.text.strip()
    speech = clean_speech(text, new.speech)
    if old is not None and (old.text, old.speech, old.voice) == (text, speech, new.voice):
        # Chỉ đổi cách hiển thị → giữ audio đã tạo
        return old.model_copy(update={"display": new.display})
    return Bumper(text=text, speech=speech, voice=new.voice, display=new.display)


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
            by_id[seg_id].memes = sorted(m.memes, key=lambda x: x.at)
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
            speech = clean_speech(text, o.speech)
            if seg.override is None and (text, speech, o.voice) == (seg.text, seg.speech, seg.voice):
                continue  # không đổi gì
            # source = text gốc từ input: giữ source cũ nếu đã có override (seg.text có thể đã là lời sửa)
            source = seg.override.source if seg.override is not None else seg.text
            seg.override = SegmentOverride(text=text, voice=o.voice, source=source, speech=speech)
    if intro is not _UNSET:
        timeline.intro = _apply_bumper(timeline.intro, intro)  # type: ignore[arg-type]
    if outro is not _UNSET:
        timeline.outro = _apply_bumper(timeline.outro, outro)  # type: ignore[arg-type]
    save_timeline(timeline, path)
    return timeline


def stale_parts(timeline: Timeline) -> list[str]:
    """Id cần tạo giọng: segment chưa có audio (khung nháp) hoặc override khác text/speech/voice; intro/outro chưa có audio."""
    out: list[str] = []
    if timeline.intro is not None and (not timeline.intro.audio or timeline.intro.duration <= 0):
        out.append("intro")
    for s in timeline.segments:
        ov = s.override
        if not s.audio or (ov is not None and (ov.text, ov.speech, ov.voice) != (s.text, s.speech, s.voice)):
            out.append(s.id)
    if timeline.outro is not None and (not timeline.outro.audio or timeline.outro.duration <= 0):
        out.append("outro")
    return out


# Màn logo ở cuối video giữ thêm chừng này giây sau khi đọc xong (khớp LOGO_HOLD trong remotion/src/types.ts)
LOGO_HOLD = 1.2


def timeline_parts(timeline: Timeline) -> list[tuple[str, float]]:
    """Các phần phát lần lượt: (id, duration). intro/outro chỉ tính khi đã có giọng.

    Phải khớp `timelineParts` trong remotion/src/types.ts.
    """
    parts: list[tuple[str, float]] = []
    if timeline.intro is not None and timeline.intro.audio and timeline.intro.duration > 0:
        parts.append(("intro", timeline.intro.duration))
    parts.extend((s.id, s.duration) for s in timeline.segments)
    if timeline.outro is not None and timeline.outro.audio and timeline.outro.duration > 0:
        hold = LOGO_HOLD if timeline.outro.display == "logo" else 0.0
        parts.append(("outro", timeline.outro.duration + hold))
    return parts


DEFAULT_CHAT_GAP = 0.15


def _part_groups(timeline: Timeline) -> list[str | None]:
    """Nhóm ảnh chat của từng phần (cùng thứ tự `timeline_parts`); None = không phải đoạn chat."""
    out: list[str | None] = []
    if timeline.intro is not None and timeline.intro.audio and timeline.intro.duration > 0:
        out.append(None)
    out.extend(s.chat.group if s.kind == "chat" and s.chat is not None else None for s in timeline.segments)
    if timeline.outro is not None and timeline.outro.audio and timeline.outro.duration > 0:
        out.append(None)
    return out


def gap_after(timeline: Timeline, i: int, groups: list[str | None] | None = None) -> float:
    """Khoảng nghỉ giữa phần i và i+1: `chat_gap` nếu cả hai là tin của cùng một ảnh chat, không thì `gap`.

    Phải khớp `gapAfter` trong remotion/src/types.ts.
    """
    g = groups if groups is not None else _part_groups(timeline)
    if 0 <= i < len(g) - 1 and g[i] is not None and g[i] == g[i + 1]:
        return timeline.chat_gap if timeline.chat_gap is not None else DEFAULT_CHAT_GAP
    return timeline.gap


def total_duration(timeline: Timeline) -> float:
    parts = timeline_parts(timeline)
    if not parts:
        return 0.0
    groups = _part_groups(timeline)
    return sum(d for _, d in parts) + sum(gap_after(timeline, i, groups) for i in range(len(parts) - 1))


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
    # Lời đọc riêng: chỉ bỏ khoảng trắng thừa, rỗng / trùng chữ hiện → None
    assert clean_speech("ko đc\nđâu", " ko đc đâu ") is None and clean_speech("a", "  ") is None
    assert clean_speech("ko đc", "không được") == "không được"
    # Outro màn logo giữ thêm LOGO_HOLD; kiểu khác thì không
    for display, hold in (("big", 0.0), ("logo", LOGO_HOLD)):
        end = sample.model_copy(update={"outro": Bumper(text="bye", voice="v", display=display, audio="o.mp3", duration=2.0)})
        assert abs(total_duration(end) - (4.0 + hold + 2 * sample.gap)) < 1e-9, (display, total_duration(end))
    # Ảnh chat: chat_gap giữa 2 tin cùng ảnh, gap cho mọi cặp khác
    seg = lambda i, d: Segment(id=i, kind="post" if i == "seg_00" else "comment", author="a", text="x",  # noqa: E731
                               audio="a.mp3", duration=d)
    chat = lambda i, g: Segment(id=f"chat{g}_{i:02d}", kind="chat", author="L", text="x", audio="a.mp3",  # noqa: E731
                                duration=1.0, chat=ChatRef(group=f"chat{g}", image="p.png", width=828, height=1792,
                                                           crop_top=88, reveal_bottom=300, side="L"))
    tl = Timeline(fps=30, bg="b", gap=0.4, segments=[seg("seg_00", 2.0), chat(1, 1), chat(2, 1), chat(1, 2), seg("seg_01", 3.0)])
    assert abs(total_duration(tl) - (2 + 1 + 1 + 1 + 3 + 0.4 + 0.15 + 0.4 + 0.4)) < 1e-9, total_duration(tl)
    assert Timeline.model_validate_json(tl.model_dump_json()).segments[1].chat.crop_top == 88
    assert Timeline(fps=30, bg="b", gap=0.4, segments=[]).chat_gap is None
    # Chuỗi bài viết: phần tự nối part_NN + ảnh; khoảng nghỉ giữa các phần = gap thường
    post = lambda i, n, d: Segment(id=i, kind="post", author="a", text="x", audio="a.mp3", duration=d,  # noqa: E731
                                   part=n, images=[ImageRef(file="projects/p/images/c_1_0.jpg", width=1080,
                                                            height=810)] if n == 1 else [])
    th = Timeline(fps=30, bg="b", gap=0.4, segments=[post("seg_00", 1, 2.0), post("part_02", 2, 1.0),
                                                       post("part_03", 3, 1.5), seg("seg_01", 3.0)])
    back = Timeline.model_validate_json(th.model_dump_json())
    assert back.segments[0].images[0].height == 810 and back.segments[2].part == 3, back.segments[0]
    assert abs(total_duration(th) - (2 + 1 + 1.5 + 3 + 0.4 * 3)) < 1e-9, total_duration(th)
    av = build_timeline_from_tts(project_name="p", segments_data=[
        {"id": "seg_00", "kind": "post", "author": "a", "text": "x", "audio": "", "duration": 1, "avatar": "projects/p/images/avatars_a.jpg"},
        {"id": "seg_01", "kind": "comment", "author": "b", "text": "x", "audio": "", "duration": 1, "reply_to": "seg_00"}])
    assert [s.reply_to for s in av.segments] == [None, "seg_00"], av.segments
    assert InputData.model_validate({"post": {"author": "a", "text": "t"}, "comments": [
        {"author": "b", "text": "x"}, {"author": "c", "text": "y", "reply": True}]}).comments[1].reply is True
    assert [s.avatar for s in av.segments] == ["projects/p/images/avatars_a.jpg", None], av.segments
    assert part_id(1) == "seg_00" and part_id(2) == "part_02" and part_id(12) == "part_12"
    old = Segment.model_validate({"id": "seg_00", "kind": "post", "author": "a", "text": "x", "audio": "", "duration": 1})
    assert old.images == [] and old.part is None and Style().post_reveal is None
    assert Style(post_reveal="off").post_reveal == "off"
    assert Style().logo is None and Bumper(text="x", voice="v", display="logo").display == "logo"
    inp = InputData.model_validate({"post": {"author": "a", "text": "t"}, "comments": []})
    assert inp.thread == [] and inp.post.images == []
    inp2 = InputData.model_validate({"post": {"author": "a", "text": "t", "images": [{"file": "f.jpg", "width": 1,
                                     "height": 1}]}, "thread": [{"idx": 2, "text": "p2"}], "comments": []})
    assert inp2.thread[0].idx == 2 and inp2.thread[0].images == [] and inp2.post.images[0].file == "f.jpg"
    # Nhập tay: thiếu idx → theo vị trí (2, 3…); idx trùng / < 2 → lỗi rõ
    inp3 = InputData.model_validate({"post": {"author": "a", "text": "t"}, "thread": [{"text": "b"}, {"text": "c"}]})
    assert [p.idx for p in inp3.thread] == [2, 3], inp3.thread
    for bad in ([{"idx": 1, "text": "b"}], [{"idx": 2, "text": "b"}, {"idx": 2, "text": "c"}], ["chữ"], [{"likes": 1}]):
        try:
            parse_thread(bad)
        except ValueError as exc:
            assert "thread" in str(exc), exc
        else:
            raise AssertionError(bad)
    # Lời sửa tay lưu theo bản một dòng vẫn khớp bài nay giữ xuống dòng
    def ov_tl(text: str, source: str) -> Timeline:
        return Timeline(segments=[Segment(id="seg_00", kind="post", author="a", text=source, audio="a.mp3", duration=1,
                                          override=SegmentOverride(text=text, voice="V", source=source))])
    ov = valid_override(ov_tl("lời sửa", "a 1. b"), "seg_00", "a\n1. b")
    assert ov is not None and (ov.text, ov.source) == ("lời sửa", "a\n1. b"), ov
    ov = valid_override(ov_tl("a 1. b", "a 1. b"), "seg_00", "a\n1. b")  # chỉ đổi giọng → lấy chữ có xuống dòng
    assert ov is not None and (ov.text, ov.voice) == ("a\n1. b", "V"), ov
    assert valid_override(ov_tl("lời sửa", "a 1. b"), "seg_00", "a\n1. c") is None
    print(json.dumps(json.loads(sample.model_dump_json()), ensure_ascii=False, indent=2))
