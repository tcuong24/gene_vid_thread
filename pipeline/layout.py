"""Xếp tay ở tab Đoạn & giọng (spec docs/superpowers/specs/2026-12-21-doan-giong-linh-hoat-design.md).

Id comment ổn định, giữ thứ tự khi build lại, áp `layout` từ app.
"""

from __future__ import annotations

import json
import re
import shutil
import sqlite3
import subprocess
from pathlib import Path
from typing import Callable, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from pipeline.paths import DATA_DIR
from pipeline.timeline import ImageRef, Segment, Timeline, Word, same_source

# Khối không đến từ bài / comment: build không tạo lại, giữ nguyên bản cũ khi đã xếp tay
_KEEP_KINDS = ("text", "image", "chat")


def _norm(text: str) -> str:
    return " ".join(text.split())


def next_id(timeline: Timeline, prefix: str) -> str:
    """Id kế tiếp `<prefix>NN` (số lớn nhất đang có + 1, không dùng lại số nhỏ hơn). `seg_00` = bài, coi như đã dùng."""
    pat = re.compile(re.escape(prefix) + r"(\d+)")
    nums = [int(m.group(1)) for s in timeline.segments if (m := pat.fullmatch(s.id))]
    return f"{prefix}{max(nums, default=0) + 1:02d}"


def assign_comment_ids(old: Timeline | None, comments: list[tuple[str, str]]) -> list[str]:
    """Id `seg_NN` cho từng comment được chọn `(author, text gốc)`, theo thứ tự đưa vào.

    Comment đã có trong timeline cũ (cùng tác giả + lời gốc — `override.source` nếu đã sửa tay, không kể khoảng trắng)
    giữ id cũ → meme / sfx / lời sửa đi theo đúng comment dù tập comment đổi. Comment mới: số lớn nhất + 1.
    """
    if old is None:
        return [f"seg_{i:02d}" for i in range(1, len(comments) + 1)]
    free: dict[tuple[str, str], list[str]] = {}  # (tác giả, lời gốc) → các id cũ chưa dùng, theo thứ tự trong timeline
    for s in old.segments:
        if s.kind == "comment":
            src = s.override.source if s.override is not None else s.text
            free.setdefault((s.author, _norm(src)), []).append(s.id)
    work = old.model_copy(update={"segments": list(old.segments)})
    out: list[str | None] = []
    for author, text in comments:  # lượt 1: khớp nguyên văn
        ids = free.get((author, _norm(text)))
        out.append(ids.pop(0) if ids else None)
    for i, (author, text) in enumerate(comments):  # lượt 2: chỉ khác độ dài cắt (bộ lọc 220 / chọn tay 600)
        if out[i] is not None:
            continue
        key = next((k for k, ids in free.items() if ids and k[0] == author and same_source(k[1], text)), None)
        if key is not None:
            out[i] = free[key].pop(0)
    for i, (author, text) in enumerate(comments):  # còn lại: comment mới
        if out[i] is None:
            sid = next_id(work, "seg_")
            work.segments.append(Segment(id=sid, kind="comment", author=author, text=text, audio="", duration=0))
            out[i] = sid
    return [x for x in out if x is not None]



def keep_order(old: Timeline, fresh: Timeline, *, warn: Callable[[str], None]) -> Timeline:
    """Build lại khi người dùng đã xếp tay (`old.arranged`): giữ thứ tự đoạn cũ.

    Đoạn bài / comment còn trong `fresh` → đúng chỗ cũ, nội dung mới. Khối text / image / ảnh chat → giữ bản cũ
    (ảnh chat được `apply_chats` dựng lại sau). Đoạn không còn → bỏ + cảnh báo. Phần bài mới → sau phần bài cuối;
    comment mới → cuối. Chưa xếp tay → trả `fresh` nguyên (build như cũ).
    """
    if not old.arranged:
        return fresh
    by_id = {s.id: s for s in fresh.segments}
    out: list[Segment] = []
    for s in old.segments:
        if s.id in by_id:
            out.append(by_id.pop(s.id).model_copy(update={"frame": s.frame}))  # khung do người dùng gom giữ nguyên
        elif s.kind in _KEEP_KINDS:
            out.append(s)
        else:
            lost = " — mất meme/sfx của nó" if (s.memes or s.meme or s.sfx) else ""
            who = f" @{s.author}" if s.author else ""
            warn(f"Bỏ {s.kind}{who} ({s.id}) — không còn trong bài / không còn được chọn{lost}")
    for s in fresh.segments:
        if s.id not in by_id:
            continue
        if s.kind == "post":
            last = max((i for i, x in enumerate(out) if x.kind == "post"), default=-1)
            out.insert(last + 1, s)
        else:
            out.append(s)
    return fresh.model_copy(update={"segments": out, "arranged": True})



# --- Áp `layout` từ app (PUT /api/projects/<p>/timeline) ---

VOICE_RE = re.compile(r"^(?:[A-Za-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z0-9]+|vieneu:\w[\w ]{0,39})$")  # = server/routes/projects.py
FRAME_RE = re.compile(r"^(?:-|[A-Za-z0-9_]{1,40})$")
_MEDIA_RE = re.compile(r"/api/(media/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp))")
_GROUP_RE = re.compile(r"^(chat\d{1,4})_\d{2,}$")
_ANCHOR_RE = re.compile(r"^seg_\d{2,}$")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class KeepEntry(_Strict):
    id: str
    frame: str | None = None  # không gửi = giữ khung hiện tại


class NewText(_Strict):
    new: Literal["text"]
    text: str = Field(max_length=5000)
    voice: str


class NewImage(_Strict):
    new: Literal["image"]
    file: str  # projects/<p>/images/<file> hoặc /api/media/<shortcode>/<file> (ảnh bài trong kho)
    text: str = Field(max_length=5000)
    voice: str


class NewComment(_Strict):
    new: Literal["comment"]
    comment_id: int


class CopyEntry(_Strict):
    copy_of: str = Field(alias="copy")  # chỉ khối text / image (tên "copy" trùng BaseModel.copy nên dùng alias)


LayoutEntry = KeepEntry | NewText | NewImage | NewComment | CopyEntry
_ENTRIES = TypeAdapter(list[LayoutEntry])


def image_size(path: Path) -> tuple[int, int]:
    """(rộng, cao) của ảnh bằng ffprobe (build đã yêu cầu có sẵn; không cần Pillow)."""
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
         "-of", "csv=p=0:s=x", str(path)], capture_output=True, text=True, check=False).stdout.strip()
    try:
        w, h = (int(x) for x in out.splitlines()[0].split("x")[:2])
    except (ValueError, IndexError):
        raise ValueError(f"Không đọc được ảnh {path.name}") from None
    return w, h


def _draft(seg: Segment, text: str) -> None:
    """Khối mới chưa có giọng: thời lượng + từ ước tính để xem trước (Tạo giọng điền thật)."""
    from pipeline.analyze import estimate_duration
    from pipeline.tts import fallback_word_timings

    seg.audio = ""
    seg.duration = max(1.0, estimate_duration(text, 14.0)) if text.strip() else 2.0
    seg.words = [Word(**w) for w in fallback_word_timings(text, seg.duration)] if text.strip() else []


def _group(seg: Segment) -> str | None:
    if seg.kind != "chat":
        return None
    if seg.chat is not None:
        return seg.chat.group
    m = _GROUP_RE.match(seg.id)
    return m.group(1) if m else None


def _src_text(seg: Segment) -> str:
    return seg.override.source if seg.override is not None else seg.text


def apply_layout(project: str, entries: list[dict] | list[LayoutEntry], *, conn: sqlite3.Connection,
                 data_dir: Path = DATA_DIR, warn: Callable[[str], None] = print) -> Timeline:
    """Xếp lại đoạn theo `entries` (thứ tự mới; đoạn không nhắc tới = xoá) và ghi timeline.json (`arranged = true`).

    Kiểm tra hết rồi mới ghi: lỗi → ValueError (lời tiếng Việt), không file / dòng DB nào đổi. Xoá comment → loại
    trong kho (project gắn bài) hoặc bỏ khỏi input.json (nhập tay); xoá phần bài ≥ 2 → `post_parts.excluded`;
    xoá cả nhóm ảnh chat → thùng rác như nút xoá ảnh. Không đồng bộ DB `segments` / public (route làm).
    """
    from pipeline import db
    from pipeline.chat import load_chats, save_chats, trash_chat
    from pipeline.clean import clean_text
    from pipeline.paths import project_dir
    from pipeline.thread import copy_avatars
    from pipeline.timeline import load_timeline, save_timeline
    from pipeline.voice import default_voice

    pdir = project_dir(project)
    path = pdir / "timeline.json"
    current = load_timeline(path)
    if current is None:
        raise ValueError(f"{project} chưa có timeline.json — build trước")
    try:
        items = _ENTRIES.validate_python(entries)
    except ValidationError as exc:
        raise ValueError(f"layout không hợp lệ: {exc.errors()[0]['msg']}") from None

    cur = {s.id: s for s in current.segments}
    post_id = db.find_post_for_project(conn, project)
    work = current.model_copy(update={"segments": list(current.segments)})  # để cấp id mới không trùng
    out: list[Segment] = []
    seen: set[str] = set()
    media_copies: list[tuple[str, Path]] = []  # (rel trong data/, ảnh) — chép lúc ghi
    audio_copies: list[tuple[Path, Path]] = []  # giọng của khối nhân đôi (nguồn, đích) — chép lúc ghi
    avatars: list[str] = []
    picks: list[int] = []

    def new_id(prefix: str, seg: Segment) -> Segment:
        seg.id = next_id(work, prefix)
        work.segments.append(seg)
        return seg

    for e in items:
        if isinstance(e, KeepEntry):
            s = cur.get(e.id)
            if s is None:
                raise ValueError(f"Không có đoạn {e.id} trong timeline")
            if e.id in seen:
                raise ValueError(f"Đoạn {e.id} xuất hiện hai lần")
            seen.add(e.id)
            s = s.model_copy(deep=True)
            if "frame" in e.model_fields_set:
                if e.frame is not None and (s.kind not in ("post", "comment") or not FRAME_RE.match(e.frame)):
                    raise ValueError(f"{e.id}: chỉ bài / comment gom khung được, mã khung chữ-số")
                s.frame = e.frame
            out.append(s)
        elif isinstance(e, CopyEntry):
            s = cur.get(e.copy_of) or next((x for x in out if x.id == e.copy_of), None)  # cả khối mới phía trên
            if s is None or s.kind not in ("text", "image"):
                raise ValueError(f"Chỉ nhân đôi được lời tự viết / ảnh, không phải {e.copy_of}")
            cp = new_id("text_" if s.kind == "text" else "img_", s.model_copy(deep=True))
            # Giọng riêng cho bản sao: tạo lại giọng ghi đè `audio/<id>.mp3` của khối gốc, không được kéo bản sao theo
            src_audio = pdir.parent / s.audio.removeprefix("projects/") if s.audio.startswith(f"projects/{project}/") else None
            if src_audio is not None and src_audio.is_file():
                cp.audio = f"projects/{project}/audio/{cp.id}.mp3"
                audio_copies.append((src_audio, pdir / "audio" / f"{cp.id}.mp3"))
            else:
                cp.audio, cp.words = "", []
            out.append(cp)
        elif isinstance(e, (NewText, NewImage)):
            if not VOICE_RE.match(e.voice):
                raise ValueError(f"Giọng không hợp lệ: {e.voice!r}")
            if isinstance(e, NewText):
                seg = Segment(id="", kind="text", author="", text=e.text, audio="", duration=0, voice=e.voice)
            else:
                m = _MEDIA_RE.fullmatch(e.file)
                if m:
                    src = data_dir / m.group(1)
                    file = f"projects/{project}/images/{src.parent.name}_{src.name}"
                    media_copies.append((m.group(1), src))
                else:
                    name = e.file.removeprefix(f"projects/{project}/images/")
                    if name == e.file or "/" in name or "\\" in name or name.startswith("."):
                        raise ValueError(f"Ảnh phải nằm trong projects/{project}/images/: {e.file!r}")
                    src, file = pdir / "images" / name, e.file
                if not src.is_file():
                    raise ValueError(f"Không thấy ảnh {e.file}")
                w, h = image_size(src)
                seg = Segment(id="", kind="image", author="", text=e.text, audio="", duration=0, voice=e.voice,
                              image=ImageRef(file=file, width=w, height=h))
            _draft(seg, e.text)
            out.append(new_id("text_" if seg.kind == "text" else "img_", seg))
        else:  # NewComment
            row = conn.execute("SELECT post_id, author, text_raw, likes FROM comments WHERE id = ?",
                               (e.comment_id,)).fetchone()
            if post_id is None or row is None or row["post_id"] != post_id:
                raise ValueError(f"Comment {e.comment_id} không thuộc bài của {project}")
            text = clean_text(row["text_raw"])
            if not text:
                raise ValueError(f"Comment {e.comment_id} rỗng sau khi làm sạch")
            if any(s.kind == "comment" and s.author == row["author"] and _norm(_src_text(s)) == _norm(text)
                   for s in [*current.segments, *out]):
                raise ValueError(f"Comment của @{row['author']} đã có trong video")
            voice = next((s.voice for s in current.segments if s.kind == "comment" and s.voice), None)
            seg = Segment(id="", kind="comment", author=row["author"], text=text, audio="", duration=0,
                          likes=row["likes"], voice=voice or default_voice("comment"))
            _draft(seg, text)
            out.append(new_id("seg_", seg))
            avatars.append(row["author"])
            picks.append(e.comment_id)

    removed = [s for s in current.segments if s.id not in seen]
    if any(s.id == "seg_00" for s in removed):
        raise ValueError("Không xoá được phần đầu của bài (seg_00)")
    groups: dict[str, list[str]] = {}
    for s in current.segments:
        if (g := _group(s)) is not None:
            groups.setdefault(g, []).append(s.id)
    gone_groups: list[str] = []
    for g, ids in groups.items():
        kept = [i for i in ids if i in seen]
        if kept and len(kept) != len(ids):
            raise ValueError(f"Ảnh chat {g}: phải giữ hoặc xoá cả nhóm tin")
        if not kept:
            gone_groups.append(g)
    gone = {s.id for s in removed}
    for s in out:  # gốc nhánh bị xoá → trả lời đứng riêng
        if s.reply_to in gone:
            s.reply_to = None

    # Xoá comment / phần bài: tìm trước (lỗi thì chưa ghi gì)
    excl: list[int] = []
    parts_off: list[int] = []
    inp_path = pdir / "input.json"
    inp = json.loads(inp_path.read_text(encoding="utf-8")) if post_id is None and inp_path.is_file() else None
    def comment_db_id(s: Segment) -> int | None:
        """Id comment trong kho của đoạn: theo bảng segments, không có thì theo tác giả + lời gốc"""
        cid = db.segment_comment_id(conn, project, s.id)
        if cid is None:
            for r in conn.execute("SELECT id, text_raw FROM comments WHERE post_id = ? AND author = ?",
                                  (post_id, s.author)):
                if same_source(clean_text(r["text_raw"]), _src_text(s)):  # đoạn có thể đã bị cắt 220 / 600
                    return r["id"]
        return cid

    for s in removed:
        if s.kind == "comment":
            if post_id is not None:
                cid = comment_db_id(s)
                if cid is None:
                    warn(f"{s.id}: không tìm thấy comment trong kho — dựng lại có thể hiện lại")
                else:
                    excl.append(cid)
            elif inp is not None:
                cs = inp.get("comments") or []
                hit = next((i for i, c in enumerate(cs)
                            if c.get("author") == s.author and _norm(c.get("text", "")) == _norm(_src_text(s))), None)
                if hit is not None:
                    cs.pop(hit)
        elif s.kind == "post" and (m := re.fullmatch(r"part_(\d+)", s.id)):
            if post_id is not None:
                parts_off.append(int(m.group(1)))
            elif inp is not None:
                inp["thread"] = [p for p in (inp.get("thread") or []) if p.get("idx") != int(m.group(1))]

    # Xếp tay = chọn tay: ghim mọi comment còn trong video (kể cả do bộ lọc chọn). Không ghim thì chỉ cần một comment
    # chọn tay (thêm ở đây hoặc ở Chi tiết bài) là bài chuyển sang chế độ chọn tay và lần dựng sau bỏ hết comment bộ lọc chọn.
    pins: list[int] = []
    if post_id is not None:
        for s in out:
            if s.kind == "comment" and s.id in cur and (cid := comment_db_id(s)) is not None and cid not in pins:
                row = conn.execute("SELECT manual_pick FROM comments WHERE id = ?", (cid,)).fetchone()
                if row is not None and row["manual_pick"] != "include":
                    pins.append(cid)

    tl = current.model_copy(update={"segments": out, "arranged": True})

    # --- Ghi ---
    from pipeline.thread import _copy_media

    for src_audio, dst_audio in audio_copies:
        shutil.copy2(src_audio, dst_audio)
    for rel_path, _src in media_copies:
        _copy_media(project, rel_path, data_dir=data_dir, projects_dir=pdir.parent)
    if avatars:
        got = copy_avatars(project, db.avatar_paths(conn, avatars), data_dir=data_dir, projects_dir=pdir.parent)
        for s in out:
            if s.kind == "comment" and not s.avatar and s.author in got:
                s.avatar = got[s.author]
    save_timeline(tl, path)
    for cid in excl:
        db.set_comment_pick(conn, cid, "exclude")
    for cid in [*pins, *picks]:  # theo thứ tự trong video
        db.set_comment_pick(conn, cid, "include")
    for idx in parts_off:
        db.set_part_excluded(conn, post_id, idx, True)  # type: ignore[arg-type]
    if inp is not None:
        inp_path.write_text(json.dumps(inp, ensure_ascii=False, indent=2), encoding="utf-8")
    # Ảnh chat: neo `after` = đoạn seg_ / nhóm chat gần nhất phía trên (dùng khi "Xếp lại theo Chi tiết bài")
    chats = load_chats(project)
    changed = False
    for c in chats.chats:
        first = next((i for i, s in enumerate(out) if _group(s) == c.id), None)
        if first is None:
            continue
        after = "start"
        for s in reversed(out[:first]):
            g = _group(s)
            if g is not None and g != c.id:
                after = g
                break
            if _ANCHOR_RE.match(s.id):
                after = s.id
                break
        if c.after != after:
            c.after, changed = after, True
    if changed:
        save_chats(project, chats)
    for g in gone_groups:
        if any(c.id == g for c in chats.chats):
            trash_chat(project, g, warn=warn, sync_db=False)
    return load_timeline(path) or tl


if __name__ == "__main__":
    def _c(i: str, a: str, t: str, src: str | None = None) -> dict:
        ov = {"text": "sửa", "voice": "v", "source": src} if src else None
        return {"id": i, "kind": "comment", "author": a, "text": t, "audio": "", "duration": 1, "override": ov}

    old = Timeline.model_validate({"segments": [
        {"id": "seg_00", "kind": "post", "author": "p", "text": "b", "audio": "", "duration": 1},
        _c("seg_01", "a", "một"), _c("seg_02", "b", "lời đã sửa", src="hai  gốc"), _c("seg_05", "a", "một")]})
    # override.source khớp; cùng người cùng lời → hai id; comment mới = số lớn nhất + 1
    got = assign_comment_ids(old, [("b", "hai gốc"), ("a", "một"), ("a", "một"), ("c", "mới")])
    assert got == ["seg_02", "seg_01", "seg_05", "seg_06"], got
    # Comment dài bộ lọc cắt ~220, sau khi ghim (chọn tay) cắt ~600 → giữ id cũ
    from pipeline.clean import clean_text
    long = " ".join(f"Câu thứ {i} kể chuyện đi grab hôm qua." for i in range(30))
    old2 = Timeline.model_validate({"segments": [_c("seg_01", "a", clean_text(long, max_chars=220)), _c("seg_02", "a", "khác")]})
    assert assign_comment_ids(old2, [("a", "khác"), ("a", clean_text(long, max_chars=600))]) == ["seg_02", "seg_01"]
    assert assign_comment_ids(None, [("a", "x"), ("b", "y")]) == ["seg_01", "seg_02"]  # project mới như cũ
    assert next_id(old, "text_") == "text_01" and next_id(old, "seg_") == "seg_06"

    # Dựng lại khi đã xếp tay: giữ thứ tự cũ, khối tự thêm + ảnh chat đứng yên, đoạn mất thì bỏ + cảnh báo, mới vào cuối
    from pipeline.timeline import MemeRef

    def s(i: str, k: str = "comment", memes: int = 0) -> Segment:
        return Segment(id=i, kind=k, author="a", text=i, audio="", duration=1,  # type: ignore[arg-type]
                       memes=[MemeRef(file="m.gif", at=0, duration=1)] * memes)

    olda = Timeline(arranged=True, segments=[s("text_01", "text"), s("seg_02", memes=1), s("seg_00", "post"),
                                             s("chat1_01", "chat"), s("seg_01"), s("img_01", "image")])
    fresh = Timeline(segments=[s("seg_00", "post"), s("part_02", "post"), s("seg_01"), s("seg_03")])
    fresh.segments[2].audio = "moi.mp3"
    olda.segments[4].frame = "f1"  # khung gom tay của đoạn cũ phải giữ qua lần dựng lại
    w: list[str] = []
    kept = keep_order(olda, fresh, warn=w.append)
    assert [x.id for x in kept.segments] == ["text_01", "seg_00", "part_02", "chat1_01", "seg_01", "img_01", "seg_03"]
    assert kept.arranged and kept.segments[4].audio == "moi.mp3"  # đoạn còn lấy bản mới
    assert kept.segments[4].frame == "f1" and kept.segments[6].frame is None
    assert any("seg_02" in m and "meme" in m for m in w), w
    same = Timeline(segments=[s("seg_00", "post"), s("seg_01")])
    assert keep_order(Timeline(segments=[s("seg_01"), s("seg_00", "post")]), same, warn=w.append) is same  # chưa xếp tay

    # apply_layout: thư mục project + DB tạm (không đụng projects/ và data/threads.db thật)
    import json
    import struct
    import tempfile
    import zlib
    from pathlib import Path

    import pipeline.paths as paths
    from pipeline.chat import ChatBubble, ChatImage, ChatsFile, load_chats, save_chats
    from pipeline.db.core import connect
    from pipeline.db.comments import upsert_comments
    from pipeline.db.repo import ensure_project, upsert_post
    from pipeline.timeline import load_timeline, save_timeline, stale_parts

    def png(path: Path, w: int, h: int) -> None:
        def chunk(t: bytes, d: bytes) -> bytes:
            return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
        raw = b"".join(b"\x00" + b"\x00\x00\x00" * w for _ in range(h))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                         + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))

    def seg(i: str, kind: str, author: str = "", text: str = "", **kw: object) -> Segment:
        return Segment(id=i, kind=kind, author=author, text=text or i, audio=f"{i}.mp3", duration=1, **kw)  # type: ignore[arg-type]

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        root = Path(tmp)
        paths.PROJECTS_DIR = root / "projects"
        paths.CHAT_TRASH_DIR = root / "trash"
        conn = connect(root / "t.db")
        pid = upsert_post(conn, shortcode="S", url="u", author="A", text_raw="bài", likes=0, reply_count=0, scraped=True)
        cids = upsert_comments(conn, post_id=pid, scrape_id=None, comments=[
            {"author": "a", "text": "một", "likes": 1}, {"author": "b", "text": "hai", "likes": 2},
            {"author": "c", "text": "ba", "likes": 3, "parent": 1}, {"author": "d", "text": "bốn nè", "likes": 7}])
        conn.execute("INSERT INTO post_parts (post_id, idx, text_raw, first_seen_at, last_seen_at) VALUES (?, 2, 'p2', 'x', 'x')", (pid,))
        conn.commit()
        png(root / "data" / "media" / "S" / "1_0.png", 4, 2)

        def fresh(name: str, post: int | None) -> Path:
            prj = ensure_project(conn, name, post_id=post)
            pdir = paths.PROJECTS_DIR / name
            png(pdir / "images" / "up_1.png", 3, 5)
            tl = Timeline(segments=[
                seg("seg_00", "post", "A", "bài"), seg("part_02", "post", "A", "p2"),
                seg("seg_01", "comment", "a", "một"), seg("seg_02", "comment", "b", "hai"),
                seg("seg_03", "comment", "c", "ba", reply_to="seg_02"),
                seg("chat1_01", "chat", "L", "x"), seg("chat1_02", "chat", "R", "y")])
            save_timeline(tl, pdir / "timeline.json")
            bub = [ChatBubble(n=n, box=[0, 0, 1, 1], bottom=n, side=sd, ocr_text=t, conf=1) for n, sd, t in ((1, "L", "x"), (2, "R", "y"))]
            save_chats(name, ChatsFile(chats=[ChatImage(id="chat1", image="x.png", width=1, height=4, after="seg_03", bubbles=bub)]))
            (pdir / "input.json").write_text(json.dumps({"post": {"author": "A", "text": "bài"}, "thread": [{"idx": 2, "text": "p2"}],
                "comments": [{"author": "a", "text": "một"}, {"author": "b", "text": "hai"}, {"author": "c", "text": "ba", "reply": True}]},
                ensure_ascii=False), encoding="utf-8")
            for k, cid in (("seg_01", cids[0]), ("seg_02", cids[1]), ("seg_03", cids[2])):
                conn.execute("INSERT INTO segments (project_id, seg_key, kind, comment_id, author, text) VALUES (?, ?, 'comment', ?, '', '')",
                             (prj, k, cid))
            conn.commit()
            return pdir / "timeline.json"

        def L(*ids: str) -> list[dict]:
            return [{"id": i} for i in ids]

        def pick(cid: int) -> str | None:
            return conn.execute("SELECT manual_pick FROM comments WHERE id = ?", (cid,)).fetchone()[0]

        CHAT = L("chat1_01", "chat1_02")
        path = fresh("p1", pid)
        # Lỗi → ValueError, không ghi gì
        before = path.read_bytes()
        for bad in (L("seg_00", "zzz"), L("seg_00", "seg_00"), L("seg_01"), L("seg_00", "chat1_01"),
                    [{"id": "seg_00"}, {"new": "image", "file": "../x.png", "text": "", "voice": "vi-VN-HoaiMyNeural"}],
                    [{"id": "seg_00"}, {"copy": "seg_01"}], [{"id": "seg_00", "frame": "a b/c"}],
                    [{"id": "seg_00"}, {"new": "comment", "comment_id": cids[0]}]):  # comment đã có trong video
            try:
                apply_layout("p1", bad, conn=conn, data_dir=root / "data")
            except ValueError:
                pass
            else:
                raise AssertionError(bad)
        assert path.read_bytes() == before and pick(cids[0]) is None
        # Đổi chỗ + lời tự viết lên đầu + ảnh bài + ảnh tải lên; xoá seg_01 (loại trong kho), part_02, gốc nhánh seg_02;
        # nhóm chat lên đầu → after = start
        v = "vi-VN-HoaiMyNeural"
        got = apply_layout("p1", [*CHAT, {"new": "text", "text": "Mở đầu", "voice": v}, {"id": "seg_00", "frame": "A"},
                                  {"id": "seg_03", "frame": "A"},
                                  {"new": "image", "file": "/api/media/S/1_0.png", "text": "ảnh", "voice": v},
                                  {"new": "image", "file": "projects/p1/images/up_1.png", "text": "", "voice": v},
                                  {"copy": "text_01"}, {"new": "comment", "comment_id": cids[3]}],
                           conn=conn, data_dir=root / "data")
        assert [s.id for s in got.segments] == ["chat1_01", "chat1_02", "text_01", "seg_00", "seg_03", "img_01", "img_02",
                                                 "text_02", "seg_04"], [s.id for s in got.segments]
        assert got.arranged and load_timeline(path) == got
        by = {s.id: s for s in got.segments}
        assert by["seg_03"].reply_to is None and by["seg_03"].frame == "A" and by["seg_00"].frame == "A"
        assert by["text_01"].kind == "text" and by["text_01"].voice == v and by["text_01"].audio == ""
        assert by["text_02"].text == "Mở đầu" and by["img_02"].image is not None and by["img_02"].image.width == 3
        assert by["img_01"].image is not None and by["img_01"].image.file == "projects/p1/images/S_1_0.png"
        assert (paths.PROJECTS_DIR / "p1" / "images" / "S_1_0.png").is_file() and by["img_01"].image.height == 2
        assert by["seg_04"].author == "d" and by["seg_04"].likes == 7 and by["seg_04"].text == "bốn nè"
        assert {"text_01", "img_01", "seg_04"} <= set(stale_parts(got))
        assert pick(cids[0]) == "exclude" and pick(cids[1]) == "exclude" and pick(cids[3]) == "include"
        # Xếp tay = chọn tay: comment còn trong video (bộ lọc chọn) được ghim, dựng lại không bị bỏ
        assert pick(cids[2]) == "include"
        assert conn.execute("SELECT excluded FROM post_parts WHERE post_id = ? AND idx = 2", (pid,)).fetchone()[0] == 1
        assert load_chats("p1").chats[0].after == "start"
        # Xoá cả nhóm chat → ảnh vào thùng rác, chats.json rỗng
        got = apply_layout("p1", L("seg_00", "seg_03"), conn=conn, data_dir=root / "data")
        assert [s.id for s in got.segments] == ["seg_00", "seg_03"] and load_chats("p1").chats == []
        # Nhân đôi khối đã có giọng → bản sao có file giọng riêng (tạo lại giọng bản gốc không đè sang bản sao)
        aud = paths.PROJECTS_DIR / "p1" / "audio" / "text_05.mp3"
        aud.parent.mkdir(parents=True, exist_ok=True)
        aud.write_bytes(b"mp3")
        tl5 = load_timeline(path)
        tl5.segments.append(Segment(id="text_05", kind="text", author="", text="có giọng", audio="projects/p1/audio/text_05.mp3",
                                    duration=1.5, voice="vi-VN-HoaiMyNeural"))
        save_timeline(tl5, path)
        got = apply_layout("p1", [*L("seg_00", "seg_03", "text_05"), {"copy": "text_05"}], conn=conn, data_dir=root / "data")
        cp = got.segments[-1]
        assert cp.id == "text_06" and cp.audio == "projects/p1/audio/text_06.mp3" and cp.duration == 1.5, cp
        assert (paths.PROJECTS_DIR / "p1" / "audio" / "text_06.mp3").read_bytes() == b"mp3" and aud.is_file()
        # Project nhập tay (không gắn bài): xoá comment → bỏ khỏi input.json
        fresh("p2", None)
        apply_layout("p2", [{"id": i} for i in ("seg_00", "part_02", "seg_02", "seg_03", "chat1_01", "chat1_02")],
                     conn=conn, data_dir=root / "data")
        inp = json.loads((paths.PROJECTS_DIR / "p2" / "input.json").read_text(encoding="utf-8"))
        assert [c["author"] for c in inp["comments"]] == ["b", "c"] and pick(cids[0]) == "exclude"  # (exclude từ p1)
        conn.close()
    print("layout.py smoke ok")
