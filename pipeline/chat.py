"""Ảnh chat: `projects/<p>/chats.json` (ảnh + bong bóng OCR), lời đọc, ghép tin khi OCR lại.

Mỗi ảnh `chat<k>`; mỗi tin đọc thành một segment `kind: "chat"` id `chat<k>_<nn>` (nn = số định danh của tin,
không phải thứ tự — OCR lại / gộp / bỏ tin không đánh số lại). Xem spec `docs/superpowers/specs/2026-12-10-anh-chat-design.md`.
"""

from __future__ import annotations

import difflib
import json
import re
from pathlib import Path
from typing import TYPE_CHECKING, Callable, Literal

from pydantic import BaseModel, Field

from pipeline.paths import TEENCODE_PATH, project_dir

if TYPE_CHECKING:
    from pipeline.timeline import Timeline

Side = Literal["L", "R"]


class ChatBubble(BaseModel):
    n: int  # số định danh của tin trong ảnh (ổn định qua OCR lại)
    box: list[int]  # [x0, y0, x1, y1] theo pixel ảnh gốc
    bottom: int
    side: Side
    ocr_text: str
    conf: float
    skip: bool = False  # bỏ, không đọc
    merge_up: bool = False  # gộp lời vào tin đọc ngay phía trên


class ChatImage(BaseModel):
    id: str  # chat<k>
    image: str  # relative remotion/public/, vd. projects/<p>/chats/chat1.png
    width: int
    height: int
    status_bottom: int = 0  # đáy thanh trạng thái (giờ/pin) — cắt khỏi thẻ
    after: str = "end"  # "start" | "end" | "seg_NN": chèn nhóm sau đoạn nào
    voice_left: str | None = None
    voice_right: str | None = None
    bubbles: list[ChatBubble] = Field(default_factory=list)


class ChatsFile(BaseModel):
    chats: list[ChatImage] = Field(default_factory=list)
    last_k: int = 0  # số ảnh lớn nhất từng cấp — không dùng lại số của ảnh đã xoá


# ---------- file ----------


def chats_path(project: str):
    return project_dir(project) / "chats.json"


def load_chats(project: str) -> ChatsFile:
    p = chats_path(project)
    if not p.is_file():
        return ChatsFile()
    return ChatsFile.model_validate_json(p.read_text(encoding="utf-8"))


def save_chats(project: str, data: ChatsFile) -> None:
    p = chats_path(project)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(data.model_dump_json(indent=2), encoding="utf-8")


def _chat_k(chat_id: str) -> int:
    m = re.fullmatch(r"chat(\d+)", chat_id)
    return int(m.group(1)) if m else 0


def next_chat_id(data: ChatsFile) -> str:
    k = max([data.last_k, *(_chat_k(c.id) for c in data.chats)]) + 1
    data.last_k = k
    return f"chat{k}"


# ---------- lời đọc ----------

_O_IN_NUMBER = re.compile(r"(?<=\d)[Oo](?=[\dkK])")


def fix_ocr(text: str) -> str:
    """Sửa lỗi OCR hay gặp: chữ O/o kẹp giữa chữ số (hoặc chữ số và k) → 0, vd. "4Ok" → "40k"."""
    prev = None
    while prev != text:  # "4OOk" cần hai lượt
        prev, text = text, _O_IN_NUMBER.sub("0", text)
    return text


def load_teencode() -> dict[str, str]:
    if not TEENCODE_PATH.is_file():
        return {}
    try:
        raw = json.loads(TEENCODE_PATH.read_text(encoding="utf-8"))
    except ValueError:
        return {}
    return {str(k).lower(): str(v) for k, v in raw.items() if str(k).strip()}


def spoken_text(ocr_text: str, table: dict[str, str]) -> str:
    """Lời đọc từ chữ OCR: sửa lỗi OCR rồi thay viết tắt (nguyên từ, không phân biệt hoa thường)."""
    text = fix_ocr(ocr_text)
    if not table:
        return text
    keys = sorted((k.lower() for k in table), key=len, reverse=True)
    pattern = re.compile(r"(?<!\w)(" + "|".join(re.escape(k) for k in keys) + r")(?!\w)", re.IGNORECASE)
    lower = {k.lower(): v for k, v in table.items()}

    def repl(m: re.Match[str]) -> str:
        word = m.group(1)
        out = lower[word.lower()]
        return out[:1].upper() + out[1:] if word[:1].isupper() and out else out

    return pattern.sub(repl, text)


# ---------- từ kết quả OCR ----------


def bubbles_from_ocr(result: dict) -> list[ChatBubble]:
    items = sorted(result.get("bubbles", []), key=lambda b: (b["box"][1], b["box"][0]))
    return [
        ChatBubble(n=i, box=[int(v) for v in b["box"]], bottom=int(b["bottom"]), side=b["side"],
                   ocr_text=fix_ocr(b["text"]), conf=float(b.get("conf", 1.0)))
        for i, b in enumerate(items, 1)
    ]


def _iou(a: list[int], b: list[int]) -> float:
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def match_bubbles(old: list[ChatBubble], new: list[ChatBubble]) -> list[ChatBubble]:
    """Gán lại `n` cho tin mới theo tin cũ (OCR lại / đổi ảnh) để meme/sfx/override đi theo đúng tin.

    Ghép theo độ trùng khung (IoU ≥ 0.5), còn lại theo độ giống chữ (≥ 0.6) cùng bên. Ghép được → nhận
    `n`, `skip`, `merge_up` của tin cũ (và `side` nếu chữ vẫn giống); không ghép → số mới chưa dùng.
    """
    out = [b.model_copy() for b in new]
    pairs: dict[int, ChatBubble] = {}  # chỉ số trong out → tin cũ
    used_old: set[int] = set()
    cand = sorted(((_iou(o.box, nb.box), i, j) for i, nb in enumerate(out) for j, o in enumerate(old)), reverse=True)
    for score, i, j in cand:
        if score < 0.5:
            break
        if i in pairs or j in used_old:
            continue
        pairs[i] = old[j]
        used_old.add(j)
    cand = sorted(
        ((difflib.SequenceMatcher(None, o.ocr_text, nb.ocr_text).ratio(), i, j)
         for i, nb in enumerate(out) if i not in pairs
         for j, o in enumerate(old) if j not in used_old and o.side == nb.side),
        reverse=True,
    )
    for score, i, j in cand:
        if score < 0.6:
            break
        if i in pairs or j in used_old:
            continue
        pairs[i] = old[j]
        used_old.add(j)
    taken = {o.n for o in pairs.values()}
    next_n = max([0, *(o.n for o in old), *taken]) + 1
    for i, b in enumerate(out):
        o = pairs.get(i)
        if o is not None:
            b.n, b.skip, b.merge_up = o.n, o.skip, o.merge_up
            if difflib.SequenceMatcher(None, o.ocr_text, b.ocr_text).ratio() >= 0.6:
                b.side = o.side  # vẫn tin đó → giữ bên người dùng đã đổi tay
        else:
            b.n, next_n = next_n, next_n + 1
    return out


def spoken_units(chat: ChatImage, table: dict[str, str]) -> list[tuple[int, str, str, Side, int]]:
    """Các tin sẽ đọc: (n tin đầu, lời đọc, chữ OCR gốc đã nối, bên, đáy tin cuối nhóm).

    Bỏ tin `skip`; tin `merge_up` nối lời vào tin đọc gần nhất phía trên (cách 1 dấu cách) và nâng đáy.
    """
    units: list[list] = []
    for b in sorted(chat.bubbles, key=lambda x: (x.box[1], x.box[0])):
        if b.skip:
            continue
        spoken = spoken_text(b.ocr_text, table)
        if b.merge_up and units:
            u = units[-1]
            u[1] = f"{u[1]} {spoken}".strip()
            u[2] = f"{u[2]} {b.ocr_text}".strip()
            u[4] = max(u[4], b.bottom)
            continue
        units.append([b.n, spoken, b.ocr_text, b.side, b.bottom])
    return [(u[0], u[1], u[2], u[3], u[4]) for u in units]


# ---------- chèn đoạn chat vào timeline ----------

# Giống PROJECT_RE của server (pipeline/server/routes/projects.py)
PROJECT_NAME_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")


def side_voice(chat: ChatImage, side: Side) -> str:
    """Giọng mặc định một bên: trái = giọng comment, phải = giọng bài (hai bên luôn khác nhau) nếu ảnh chưa đặt."""
    from pipeline.voice import default_voice

    if side == "L":
        return chat.voice_left or default_voice("comment")
    return chat.voice_right or default_voice("post")


def _crop_top(chat: ChatImage, keep_head: bool) -> int:
    if keep_head:
        return chat.status_bottom
    tops = [b.box[1] for b in chat.bubbles if not b.skip]
    return max(0, min(tops) - 16) if tops else chat.status_bottom


def apply_chats(timeline: Timeline, chats: ChatsFile, project: str, *, chars_per_sec: float = 14.0,
                warn: Callable[[str], None] = print, previous: ChatsFile | None = None) -> Timeline:
    """Dựng lại mọi đoạn `kind: "chat"` từ `chats` (giữ audio/meme/sfx/override theo id), giữ nguyên đoạn khác.

    Trả timeline mới (không sửa `timeline` truyền vào). Đoạn chat chưa có giọng = nháp (`audio: ""`);
    đã có giọng mà lời/giọng mong muốn đổi → đặt `override` để `stale_parts` bắt.
    `previous` = chats.json trước khi sửa (đổi giọng một bên / đổi bên): override đúng bằng lời tự động + giọng
    cũ của bên đó là do lần sửa trước tự đặt, không phải người dùng → dựng lại theo giọng mới.
    """
    from pipeline.analyze import estimate_duration
    from pipeline.timeline import ChatRef, SegmentOverride, Segment, Word
    from pipeline.tts import fallback_word_timings

    tl = timeline.model_copy(deep=True)
    old_chat = {s.id: s for s in tl.segments if s.kind == "chat"}
    base = [s for s in tl.segments if s.kind != "chat"]
    table = load_teencode()
    keep_head = not (tl.style is not None and tl.style.chat_head is False)

    def estimate(seg: Segment, text: str) -> None:
        seg.duration = max(1.0, estimate_duration(text, chars_per_sec))
        seg.words = [Word(**w) for w in fallback_word_timings(text, seg.duration)]

    prev_voice: dict[tuple[str, int], str] = {}
    for pc in (previous.chats if previous is not None else []):
        for pb in pc.bubbles:
            prev_voice[(pc.id, pb.n)] = side_voice(pc, pb.side)

    used: set[str] = set()
    anchors: dict[str, str] = {}  # nhóm ảnh đã chèn → neo thực tế
    result = list(base)
    # Đã xếp tay: nhóm ảnh có sẵn trong timeline đứng yên ở chỗ tin đầu của nó (giữ chỗ bằng đoạn cũ), không theo neo
    holders: dict[str, Segment] = {}
    if tl.arranged:
        want = {c.id for c in chats.chats}
        result = []
        for s in tl.segments:
            if s.kind != "chat":
                result.append(s)
                continue
            g = s.chat.group if s.chat is not None else s.id.rsplit("_", 1)[0]
            if g in want and g not in holders:
                holders[g] = s
                result.append(s)
    # Nhóm neo vào nhóm ảnh khác (`after = chat<k>`) xử lý sau nhóm đó (thứ tự chats.json giữ cho phần còn lại)
    order: list[ChatImage] = []
    pending = list(chats.chats)
    while pending:
        waiting = {c.id for c in pending}
        ready = [c for c in pending if c.after not in waiting or c.after == c.id]
        if not ready:  # neo vòng → giữ thứ tự file
            ready = pending[:1]
        order.append(ready[0])
        pending.remove(ready[0])
    for chat in order:
        crop_top = _crop_top(chat, keep_head)
        group: list[Segment] = []
        for n, text, ocr, side, bottom in spoken_units(chat, table):
            sid = f"{chat.id}_{n:02d}"
            voice = side_voice(chat, side)
            ref = ChatRef(group=chat.id, image=chat.image, width=chat.width, height=chat.height,
                          crop_top=crop_top, reveal_bottom=bottom, side=side)
            old = old_chat.get(sid)
            if old is not None:
                seg = old.model_copy(deep=True)
                # Lời sửa còn đúng tin này: source = chữ OCR (apply_chats đặt) hoặc lời đọc gốc (app đặt
                # source = seg.text khi sửa lần đầu) → chuẩn hoá source về chữ OCR
                ov = seg.override if seg.override is not None and seg.override.source in (ocr, text) else None
                if ov is not None and ov.source != ocr:
                    ov = ov.model_copy(update={"source": ocr})
                if ov is not None and ov.text == text and ov.voice == prev_voice.get((chat.id, n)):
                    ov = None  # override tự đặt theo giọng bên cũ → theo giọng bên mới
                text_w, voice_w = (ov.text, ov.voice) if ov is not None else (text, voice)
                seg.override = ov
                if seg.audio:
                    if (seg.text, seg.voice) != (text_w, voice_w):
                        seg.override = SegmentOverride(text=text_w, voice=voice_w, source=ocr)
                elif (seg.text, seg.voice) != (text_w, voice_w) or not seg.words:
                    seg.text, seg.voice = text_w, voice_w
                    estimate(seg, text_w)
            else:
                seg = Segment(id=sid, kind="chat", author=side, text=text, audio="", duration=1.0, voice=voice)
                estimate(seg, text)
            seg.kind = "chat"
            seg.author = side
            seg.chat = ref
            used.add(sid)
            group.append(seg)
        if not group:
            continue
        if chat.id in holders:
            at = next(i for i, s in enumerate(result) if s is holders[chat.id])
            result[at:at + 1] = group
            del holders[chat.id]
            anchors[chat.id] = f"#{chat.id}"  # neo riêng: nhóm mới cùng neo không xếp sau nó
            continue
        # Chỗ chèn: đầu / ngay sau đoạn neo (sau các nhóm đã chèn cùng neo) / cuối
        group_at = [i for i, s in enumerate(result) if s.kind == "chat" and s.chat is not None and s.chat.group == chat.after]
        if chat.after == "start":
            idx, anchor_key = 0, "start"
        elif group_at:  # neo là nhóm ảnh khác: ngay sau tin cuối của nhóm đó
            idx, anchor_key = group_at[-1] + 1, chat.after
        elif chat.after != "end" and any(s.id == chat.after for s in result):
            idx, anchor_key = next(i for i, s in enumerate(result) if s.id == chat.after) + 1, chat.after
            if result[idx - 1].kind == "post":
                # Chuỗi bài viết là một khối liền: neo vào bài/phần → sau phần cuối (part_NN) của chuỗi
                if chat.after.startswith("part_"):
                    warn(f"{chat.id}: không chèn giữa chuỗi bài ({chat.after}) — đặt sau phần cuối")
                while idx < len(result) and result[idx].kind == "post" and result[idx].id.startswith("part_"):
                    idx += 1
                anchor_key = "seg_00"
            elif result[idx - 1].kind == "comment":
                # Nhánh trả lời lồng vẽ chung một khung → chèn sau trả lời cuối của nhánh
                branch = result[idx - 1].reply_to or result[idx - 1].id
                while idx < len(result) and result[idx].reply_to == branch:
                    idx += 1
                anchor_key = branch
        else:
            if chat.after != "end":
                warn(f"{chat.id}: không còn {chat.after}, đưa xuống cuối")
            idx, anchor_key = len(result), "end"
        # sau các nhóm đã chèn CÙNG neo (giữ thứ tự chats.json); nhóm neo khác không bị vượt qua
        while (idx < len(result) and result[idx].kind == "chat" and result[idx].chat is not None
               and anchors.get(result[idx].chat.group) == anchor_key):
            idx += 1
        anchors[chat.id] = anchor_key
        result[idx:idx] = group
    result = [s for s in result if not any(s is h for h in holders.values())]  # nhóm hết tin đọc
    for sid, old in old_chat.items():
        if sid not in used:
            lost = " (mất meme/sfx của nó)" if old.memes or old.sfx else ""
            warn(f"{sid}: tin không còn đọc — bỏ đoạn{lost}")
    tl.segments = result
    return tl


def place_chat(data: ChatsFile, chat: ChatImage, after: str) -> None:
    """Đặt `chat` vào danh sách theo chỗ thả: "start" / "seg_NN" → đứng ĐẦU các ảnh cùng neo (ngay sau neo);
    "chat<k>" → ngay sau ảnh đó (cùng neo); "end" (hoặc ảnh neo không có) → cuối. Thứ tự trong chats.json =
    thứ tự phát của các nhóm cùng neo.
    """
    data.chats = [c for c in data.chats if c is not chat and c.id != chat.id]
    if after.startswith("chat"):
        anchor = next((c for c in data.chats if c.id == after), None)
        if anchor is not None:
            chat.after = anchor.after
            data.chats.insert(data.chats.index(anchor) + 1, chat)
            return
        after = "end"
    chat.after = after
    if after != "end":
        for i, c in enumerate(data.chats):
            if c.after == after:
                data.chats.insert(i, chat)
                return
    data.chats.append(chat)


def chat_reserved_seconds(chats: ChatsFile, *, chars_per_sec: float, chat_gap: float) -> float:
    """Thời lượng ước tính các tin chat (để `analyze` trừ khỏi ngân sách comment)."""
    from pipeline.analyze import estimate_duration

    table = load_teencode()
    total = 0.0
    for chat in chats.chats:
        units = spoken_units(chat, table)
        if units:
            total += sum(max(1.0, estimate_duration(u[1], chars_per_sec)) for u in units)
            total += chat_gap * (len(units) - 1)
    return round(total, 2)


def new_timeline() -> Timeline:
    """Timeline rỗng cho project mới (áp mẫu `data/video_template.json` nếu có)."""
    from pipeline.template import apply_template, load_template
    from pipeline.timeline import Timeline

    tl = Timeline()
    apply_template(tl, log=lambda _m: None)
    tpl = load_template()
    if tpl is not None and tpl.gap is not None:
        tl.gap = tpl.gap
    return tl


def create_empty_project(name: str) -> Path:
    """Project trống (chỉ ảnh chat): projects/<name>/ + timeline.json từ mẫu + dòng DB `projects` (post_id NULL)."""
    from pipeline import db
    from pipeline.timeline import save_timeline

    if not PROJECT_NAME_RE.match(name or ""):
        raise ValueError("Tên project chỉ gồm chữ không dấu, số, _ và -, tối đa 64 ký tự")
    pdir = project_dir(name)
    if pdir.exists():
        raise FileExistsError(f"Đã có project {name}")
    pdir.mkdir(parents=True)
    save_timeline(new_timeline(), pdir / "timeline.json")
    conn = db.connect()
    try:
        db.ensure_project(conn, name, post_id=None)
        db.sync_timeline(conn, name)
    finally:
        conn.close()
    return pdir


def apply_project(project: str, *, warn: Callable[[str], None] = print, sync_db: bool = True,
                  previous: ChatsFile | None = None) -> Timeline:
    """Đường nhẹ (không qua build): dựng lại đoạn chat trong timeline.json theo chats.json, lưu, đồng bộ DB."""
    from pipeline.timeline import load_timeline, save_timeline

    path = project_dir(project) / "timeline.json"
    tl = load_timeline(path) or new_timeline()
    tl = apply_chats(tl, load_chats(project), project, warn=warn, previous=previous)
    save_timeline(tl, path)
    if sync_db:
        from pipeline import db

        conn = db.connect()
        try:
            db.sync_timeline(conn, project)
        finally:
            conn.close()
    return tl


def trash_chat(project: str, chat_id: str, *, warn: Callable[[str], None] = print, sync_db: bool = True) -> Path:
    """Xoá ảnh chat (không xoá hẳn, luật 7): chuyển `projects/<p>/chats/<id>.*` vào
    `data/trash/chats/<thời gian>__<project>__<id>/` kèm `entry.json` (mục chats.json cũ), bỏ mục khỏi chats.json,
    dựng lại timeline. Trả thư mục thùng rác.
    """
    import shutil
    import time

    from pipeline.paths import CHAT_TRASH_DIR

    data = load_chats(project)
    chat = next((c for c in data.chats if c.id == chat_id), None)
    if chat is None:
        raise KeyError(chat_id)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    tdir = CHAT_TRASH_DIR / f"{stamp}__{project}__{chat_id}"
    i = 1
    while tdir.exists():
        i += 1
        tdir = CHAT_TRASH_DIR / f"{stamp}-{i}__{project}__{chat_id}"
    tdir.mkdir(parents=True)
    (tdir / "entry.json").write_text(
        json.dumps({"project": project, "chat": chat.model_dump()}, ensure_ascii=False, indent=2), encoding="utf-8")
    cdir = project_dir(project) / "chats"
    if cdir.is_dir():
        for f in cdir.glob(f"{chat_id}.*"):
            shutil.move(str(f), str(tdir / f.name))
    data.chats = [c for c in data.chats if c.id != chat_id]
    save_chats(project, data)
    apply_project(project, warn=warn, sync_db=sync_db)
    return tdir


if __name__ == "__main__":
    t = {"ko": "không", "bn": "bạn", "mjh": "mình", "đc": "được"}
    assert fix_ocr("giá 4Ok/1 và 6Ok") == "giá 40k/1 và 60k"
    assert fix_ocr("Ok anh") == "Ok anh"
    assert spoken_text("Là bn/nick, đúng ko b", t) == "Là bạn/nick, đúng không b"
    assert spoken_text("Vậy để giúp mjh nhé.", t) == "Vậy để giúp mình nhé."
    a = ChatBubble(n=1, box=[0, 0, 10, 10], bottom=10, side="L", ocr_text="xin chào", conf=1)
    b = ChatBubble(n=2, box=[0, 20, 10, 30], bottom=30, side="R", ocr_text="chào bạn", conf=1)
    c = ChatBubble(n=3, box=[0, 40, 10, 50], bottom=50, side="R", ocr_text="khoẻ không", conf=1, merge_up=True)
    re_ = match_bubbles([a, b, c.model_copy(update={"n": 7})],
                        [b.model_copy(update={"n": 1}), a.model_copy(update={"n": 2}),
                         c.model_copy(update={"n": 3, "merge_up": False})])
    assert sorted(x.n for x in re_) == [1, 2, 7] and next(x for x in re_ if x.ocr_text == "khoẻ không").merge_up
    # OCR lại cùng ảnh: bên đã đổi tay được giữ; đổi sang ảnh khác (chữ khác cùng chỗ) → theo bên máy đọc
    flipped = a.model_copy(update={"side": "R"})
    assert match_bubbles([flipped], [a])[0].side == "R"
    assert match_bubbles([flipped], [a.model_copy(update={"ocr_text": "mai đi làm nhé"})])[0].side == "L"
    ch = ChatImage(id="chat1", image="x.png", width=10, height=60, bubbles=[a, b, c])
    assert spoken_units(ch, t) == [(1, "xin chào", "xin chào", "L", 10),
                                   (2, "chào bạn khoẻ không", "chào bạn khoẻ không", "R", 50)]
    cf0 = ChatsFile()
    assert next_chat_id(cf0) == "chat1" and next_chat_id(cf0) == "chat2"  # không dùng lại số đã cấp

    # --- apply_chats (Task 4) ---
    from pipeline.timeline import MemeRef, Segment, Timeline

    m = MemeRef(file="assets/meme/x.gif", at=0.2, duration=1.0)
    tl = Timeline(segments=[
        Segment(id="seg_00", kind="post", author="a", text="bài", audio="p.mp3", duration=2.0),
        Segment(id="seg_01", kind="comment", author="b", text="cmt", audio="c.mp3", duration=2.0,
                memes=[MemeRef(file="assets/meme/y.gif", at=0, duration=1)]),
    ])
    cf = ChatsFile(chats=[ChatImage(id="chat1", image="x.png", width=10, height=60, after="seg_00",
                                    bubbles=[a.model_copy(), b.model_copy(), c.model_copy()])])
    tl2 = apply_chats(tl, cf, "p", warn=lambda _m: None)
    assert [s.id for s in tl2.segments] == ["seg_00", "chat1_01", "chat1_02", "seg_01"]  # tin 3 merge_up vào tin 2
    assert tl2.segments[3].memes == tl.segments[1].memes  # meme comment không nhảy
    assert tl2.segments[1].audio == "" and tl2.segments[1].chat.reveal_bottom == 10
    tl2.segments[1].audio = "a.mp3"
    tl2.segments[1].memes = [m]
    cf.chats[0].bubbles[0].ocr_text = "xin chào nha"  # OCR lại ra chữ khác
    tl3 = apply_chats(tl2, cf, "p", warn=lambda _m: None)
    assert tl3.segments[1].memes == [m] and tl3.segments[1].override.text == "xin chào nha"  # giữ id + meme, cần tạo giọng
    cf.chats[0].after = "seg_09"
    assert apply_chats(tl3, cf, "p", warn=lambda _m: None).segments[-1].id.startswith("chat1_")
    for bb in cf.chats[0].bubbles:
        bb.skip = True
    assert [s.id for s in apply_chats(tl3, cf, "p", warn=lambda _m: None).segments] == ["seg_00", "seg_01"]  # Review Focus 5
    # Lời sửa từ app: source = lời đọc hiện tại (sau teencode), không phải chữ OCR → vẫn phải giữ
    from pipeline.timeline import SegmentOverride

    cf4 = ChatsFile(chats=[ChatImage(id="chat1", image="x.png", width=10, height=60,
                                     bubbles=[ChatBubble(n=1, box=[0, 0, 10, 10], bottom=10, side="L",
                                                         ocr_text="Là bn/nick", conf=1)])])
    tl4 = apply_chats(Timeline(), cf4, "p", warn=lambda _m: None)
    s4 = tl4.segments[0]
    s4.audio, s4.override = "a.mp3", SegmentOverride(text="Là bạn hay nick", voice=s4.voice, source=s4.text)
    s5 = apply_chats(tl4, cf4, "p", warn=lambda _m: None).segments[0]
    assert s5.override is not None and s5.override.text == "Là bạn hay nick", s5.override

    # Review #1: đổi giọng một bên 2 lần (tin đã có giọng) → lần 2 vẫn phải áp giọng mới
    def put_voice(cfx: ChatsFile, tlx: Timeline, **upd: str) -> Timeline:
        prev = cfx.model_copy(deep=True)
        for kk, vv in upd.items():
            setattr(cfx.chats[0], kk, vv)
        return apply_chats(tlx, cfx, "p", warn=lambda _m: None, previous=prev)

    cf6 = ChatsFile(chats=[ChatImage(id="chat1", image="x.png", width=10, height=60, voice_left="V1",
                                     bubbles=[ChatBubble(n=1, box=[0, 0, 10, 10], bottom=10, side="L",
                                                         ocr_text="xin chào", conf=1)])])
    tl6 = apply_chats(Timeline(), cf6, "p", warn=lambda _m: None)
    tl6.segments[0].audio = "a.mp3"
    tl6 = put_voice(cf6, tl6, voice_left="V2")
    assert tl6.segments[0].override.voice == "V2"
    tl6 = put_voice(cf6, tl6, voice_left="V3")
    assert tl6.segments[0].override.voice == "V3", tl6.segments[0].override
    tl6.segments[0].voice, tl6.segments[0].override = "V3", None  # như sau khi tạo giọng
    tl6 = put_voice(cf6, tl6, voice_left="V4")
    assert tl6.segments[0].override.voice == "V4"
    # đổi bên 2 lần: L → R → L quay về giọng trái
    prev = cf6.model_copy(deep=True); cf6.chats[0].bubbles[0].side = "R"; cf6.chats[0].voice_right = "VR"
    tl6 = apply_chats(tl6, cf6, "p", warn=lambda _m: None, previous=prev)
    assert tl6.segments[0].override.voice == "VR"
    prev = cf6.model_copy(deep=True); cf6.chats[0].bubbles[0].side = "L"
    tl6 = apply_chats(tl6, cf6, "p", warn=lambda _m: None, previous=prev)
    assert tl6.segments[0].override is None or tl6.segments[0].override.voice == "V4", tl6.segments[0].override
    # lời sửa tay (khác lời tự động) vẫn giữ khi đổi giọng bên
    tl6.segments[0].override = SegmentOverride(text="chào nhé", voice="V4", source="xin chào")
    tl6 = put_voice(cf6, tl6, voice_left="V5")
    assert tl6.segments[0].override.text == "chào nhé"

    # Review #3: vị trí chèn ảnh mới theo vùng thả
    def img(cid: str, after: str = "end") -> ChatImage:
        return ChatImage(id=cid, image="x.png", width=10, height=60, after=after,
                         bubbles=[ChatBubble(n=1, box=[0, 0, 10, 10], bottom=10, side="L", ocr_text=cid, conf=1)])

    cf7 = ChatsFile(chats=[img("chat1")])
    place_chat(cf7, img("chat2"), "start")
    tl7 = apply_chats(Timeline(), cf7, "p", warn=lambda _m: None)
    assert [x.chat.group for x in tl7.segments] == ["chat2", "chat1"]  # "lên đầu video"
    place_chat(cf7, img("chat3"), "chat2")  # thả ngay sau nhóm ảnh 2
    tl7 = apply_chats(Timeline(), cf7, "p", warn=lambda _m: None)
    assert [x.chat.group for x in tl7.segments] == ["chat2", "chat3", "chat1"]
    base = Timeline(segments=[Segment(id="seg_00", kind="post", author="a", text="b", audio="p.mp3", duration=1.0)])
    cf8 = ChatsFile(chats=[img("chat1", "seg_00")])
    place_chat(cf8, img("chat2"), "seg_00")  # vùng "sau Bài gốc" nằm trên nhóm chat1
    assert [x.id for x in apply_chats(base, cf8, "p", warn=lambda _m: None).segments] == ["seg_00", "chat2_01", "chat1_01"]
    place_chat(cf8, cf8.chats[1], "chat2")  # PUT after=chat2: chuyển chat1 ra sau chat2 (đã vậy) — không lỗi
    assert [c.id for c in cf8.chats] == ["chat2", "chat1"]
    # Chuỗi bài viết là một khối liền: neo seg_00 / part_NN → sau phần cuối của chuỗi
    th = Timeline(segments=[
        Segment(id=i, kind=k, author="a", text="t", audio="p.mp3", duration=1.0)
        for i, k in [("seg_00", "post"), ("part_02", "post"), ("part_03", "post"), ("seg_01", "comment")]
    ])
    warns: list[str] = []
    got = [x.id for x in apply_chats(th, ChatsFile(chats=[img("chat1", "seg_00")]), "p", warn=warns.append).segments]
    assert got == ["seg_00", "part_02", "part_03", "chat1_01", "seg_01"], got
    got = [x.id for x in apply_chats(th, ChatsFile(chats=[img("chat1", "part_02")]), "p", warn=warns.append).segments]
    assert got == ["seg_00", "part_02", "part_03", "chat1_01", "seg_01"], got
    assert any("part_02" in w for w in warns), warns
    got = [x.id for x in apply_chats(th, ChatsFile(chats=[img("chat1", "seg_00"), img("chat2", "part_02")]), "p").segments]
    assert got[3:5] == ["chat1_01", "chat2_01"], got  # hai ảnh cùng chuỗi bài: giữ thứ tự chats.json
    # Nhánh trả lời lồng cũng là một khối: neo comment gốc / trả lời → sau trả lời cuối của nhánh
    br = Timeline(fps=30, bg="b", gap=0.4, segments=[
        Segment(id=i, kind="comment", author="a", text="x", audio="a.mp3", duration=1.0, reply_to=up)
        for i, up in [("seg_01", None), ("seg_02", "seg_01"), ("seg_03", "seg_01"), ("seg_04", None)]])
    for anchor in ("seg_01", "seg_02", "seg_03"):
        got = [x.id for x in apply_chats(br, ChatsFile(chats=[img("chat1", anchor)]), "p", warn=warns.append).segments]
        assert got == ["seg_01", "seg_02", "seg_03", "chat1_01", "seg_04"], (anchor, got)
    got = [x.id for x in apply_chats(br, ChatsFile(chats=[img("chat1", "seg_01"), img("chat2", "seg_02")]), "p").segments]
    assert got == ["seg_01", "seg_02", "seg_03", "chat1_01", "chat2_01", "seg_04"], got
    # Đã xếp tay: nhóm có sẵn đứng yên chỗ tin đầu (dù neo chỉ chỗ khác), nhóm mới theo neo, nhóm bị xoá thì bỏ
    arr = Timeline(arranged=True, segments=[
        Segment(id="seg_01", kind="comment", author="a", text="x", audio="a.mp3", duration=1.0),
        Segment(id="chat1_01", kind="chat", author="L", text="cũ", audio="", duration=1.0),
        Segment(id="seg_00", kind="post", author="a", text="b", audio="p.mp3", duration=1.0)])
    got = [x.id for x in apply_chats(arr, ChatsFile(chats=[img("chat1", "seg_00"), img("chat2", "seg_00")]), "p",
                                     warn=lambda _m: None).segments]
    assert got == ["seg_01", "chat1_01", "seg_00", "chat2_01"], got
    assert [x.id for x in apply_chats(arr, ChatsFile(chats=[]), "p", warn=lambda _m: None).segments] == ["seg_01", "seg_00"]
    # Neo là một nhóm ảnh khác (`chat<k>`, do lưu xếp tay ghi): đặt ngay sau nhóm đó, kể cả khi nó đứng sau trong chats.json
    two = Timeline(segments=[Segment(id=i, kind="comment", author="a", text="x", audio="a.mp3", duration=1.0)
                             for i in ("seg_01", "seg_02")])
    warns = []
    got = [x.id for x in apply_chats(two, ChatsFile(chats=[img("chat2", "chat1"), img("chat1", "seg_01")]), "p",
                                     warn=warns.append).segments]
    assert got == ["seg_01", "chat1_01", "chat2_01", "seg_02"] and not warns, (got, warns)
    print("chat.py smoke ok")
