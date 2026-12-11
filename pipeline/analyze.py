"""Gom + lọc comment: quyết định selected / kept / rejected kèm lý do (không LLM).

Kết quả được lưu vào DB (`analysis_runs` + `comment_decisions`) rồi xuất ra
`input.json` (chỉ comment selected) và `summary.md`.
"""

from __future__ import annotations

import hashlib
import re
from typing import Literal

from pydantic import BaseModel, Field

from pipeline.clean import MENTION_RE, MULTI_SPACE_RE, URL_RE, clean_post_text, clean_text

Decision = Literal["selected", "kept", "rejected"]
Reason = Literal[
    "duplicate",
    "empty_after_clean",
    "too_short",
    "too_long",
    "low_likes",
    "only_emoji",
    "only_link_or_mention",
    "over_max_comments",
    "over_duration_budget",
    "manual_exclude",  # người dùng loại ở màn chi tiết bài
    "not_picked",  # đạt lọc nhưng đang chỉ dùng comment chọn tay, hoặc trả lời lồng chưa được chọn
]
Pick = Literal["include", "exclude"]

# Còn ký tự chữ/số nào không (để phân biệt comment toàn emoji / dấu câu)
WORD_CHAR_RE = re.compile(r"[^\W_]", re.UNICODE)
EMOJI_CHAR_RE = re.compile(
    r"[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U0001F1E0-\U0001F1FF]"
)


class AnalysisParams(BaseModel):
    min_likes: int = 0
    min_len: int = 3  # ký tự sau clean
    max_len: int = 600  # ký tự sau clean, trước khi cắt; dài hơn → rejected
    max_comments: int = 6
    target_duration_s: float = 115.0
    chars_per_sec: float = 14.0  # ước tính tốc độ đọc vi-VN của edge-tts
    max_comment_chars: int = 220  # comment đạt lọc được cắt về độ dài này trước TTS
    gap: float = 0.4


class CommentIn(BaseModel):
    author: str
    text: str
    likes: int = 0
    pick: Pick | None = None  # chọn tay ở app; None = bộ lọc tự quyết
    order: int | None = None  # thứ tự trong video của comment "include"
    parent: int | None = None  # trả lời lồng: vị trí comment cha trong danh sách đầu vào


class CommentDecision(BaseModel):
    index: int  # vị trí trong danh sách đầu vào
    author: str
    text_raw: str
    likes: int
    text_clean: str | None = None
    char_len: int | None = None
    est_duration: float | None = None
    decision: Decision
    reason: Reason | None = None
    rank: int | None = None  # 1..n, chỉ selected
    reply: bool = False  # selected: trả lời lồng đứng ngay sau comment gốc của nhánh (vẽ chung khung)


class AnalysisResult(BaseModel):
    params: AnalysisParams
    post_text_clean: str
    post_est_duration: float
    decisions: list[CommentDecision] = Field(default_factory=list)
    est_total_duration: float

    def count(self, decision: Decision) -> int:
        return sum(1 for d in self.decisions if d.decision == decision)

    @property
    def selected(self) -> list[CommentDecision]:
        return sorted(
            (d for d in self.decisions if d.decision == "selected"),
            key=lambda d: d.rank or 0,
        )


def normalize_for_hash(text: str) -> str:
    return MULTI_SPACE_RE.sub(" ", text).strip().lower()


def text_hash(text: str) -> str:
    return hashlib.sha1(normalize_for_hash(text).encode("utf-8")).hexdigest()


def estimate_duration(text: str, chars_per_sec: float) -> float:
    return round(len(text) / max(chars_per_sec, 0.1), 2)


def _reject_reason_raw(text_raw: str) -> Reason | None:
    """Comment chỉ có link / @mention (không còn gì sau khi bỏ)."""
    has_link_or_mention = bool(URL_RE.search(text_raw) or MENTION_RE.search(text_raw))
    if not has_link_or_mention:
        return None
    rest = MENTION_RE.sub(" ", URL_RE.sub(" ", text_raw))
    if not WORD_CHAR_RE.search(rest) and not EMOJI_CHAR_RE.search(rest):
        return "only_link_or_mention"
    return None


def analyze(
    post_text: str,
    comments: list[CommentIn],
    params: AnalysisParams | None = None,
    *,
    fill: bool = False,
    reserved_s: float = 0.0,
    auto_replies: bool = False,
) -> AnalysisResult:
    """Lọc theo thứ tự đầu vào (scrape đã sắp theo likes giảm dần).

    Chọn tay: "exclude" → loại; "include" → vào video trước (theo `order`), bỏ qua giới hạn
    số comment / thời lượng và các lọc chất lượng (chỉ còn loại khi không đọc được gì).
    Có comment "include" thì comment khác chỉ được bộ lọc thêm vào khi `fill`.
    Trả lời lồng (`parent`): bộ lọc không tự lấy, chỉ vào video khi chọn tay — hoặc `auto_replies` (input.json nhập
    tay: người viết file đã chọn sẵn) thì đi theo comment gốc. Cả nhánh luôn đứng liền nhau, comment gốc trước.
    `reserved_s`: thời lượng đã dành cho phần khác (ảnh chat) — trừ khỏi ngân sách comment tự chọn.
    """
    p = params or AnalysisParams()
    post_clean = clean_text(post_text)
    post_est = estimate_duration(post_clean, p.chars_per_sec)
    total = post_est
    seen_hashes = {text_hash(post_clean)} if post_clean else set()

    decisions: list[CommentDecision | None] = [None] * len(comments)
    manual: list[tuple[int, dict]] = []  # (index, info) comment chọn tay đọc được
    auto: list[tuple[int, dict]] = []  # comment đạt lọc, chờ xét ngân sách

    for i, c in enumerate(comments):
        base = {"index": i, "author": c.author, "text_raw": c.text, "likes": c.likes}

        if c.pick == "exclude":
            decisions[i] = CommentDecision(**base, decision="rejected", reason="manual_exclude")
            continue

        reason = _reject_reason_raw(c.text)
        if reason:
            decisions[i] = CommentDecision(**base, decision="rejected", reason=reason)
            continue

        full = clean_text(c.text)
        if not full:
            r: Reason = "only_emoji" if EMOJI_CHAR_RE.search(c.text) else "empty_after_clean"
            decisions[i] = CommentDecision(**base, decision="rejected", reason=r)
            continue
        if not WORD_CHAR_RE.search(full):
            r = "only_emoji" if EMOJI_CHAR_RE.search(full) else "empty_after_clean"
            decisions[i] = CommentDecision(**base, text_clean=full, char_len=len(full), decision="rejected", reason=r)
            continue

        if c.pick == "include":
            # Chọn tay: giữ dài hơn (tới max_len) thay vì cắt về max_comment_chars
            trimmed = clean_text(c.text, max_chars=p.max_len)
            seen_hashes.add(text_hash(full))
            manual.append((i, {**base, "text_clean": trimmed, "char_len": len(trimmed),
                               "est_duration": estimate_duration(trimmed, p.chars_per_sec)}))
            continue

        if c.parent is not None and not auto_replies:
            decisions[i] = CommentDecision(**base, text_clean=full, char_len=len(full), decision="kept", reason="not_picked",
                                           est_duration=estimate_duration(full, p.chars_per_sec))
            continue

        h = text_hash(full)
        info = {"text_clean": full, "char_len": len(full)}
        if h in seen_hashes:
            decisions[i] = CommentDecision(**base, **info, decision="rejected", reason="duplicate")
            continue
        seen_hashes.add(h)

        if len(full) < p.min_len:
            decisions[i] = CommentDecision(**base, **info, decision="rejected", reason="too_short")
            continue
        if len(full) > p.max_len:
            decisions[i] = CommentDecision(**base, **info, decision="rejected", reason="too_long")
            continue
        if c.likes < p.min_likes:
            decisions[i] = CommentDecision(**base, **info, decision="rejected", reason="low_likes")
            continue

        # Đạt lọc → cắt độ dài cho TTS rồi xét ngân sách
        trimmed = clean_text(c.text, max_chars=p.max_comment_chars)
        auto.append((i, {**base, "text_clean": trimmed, "char_len": len(trimmed),
                         "est_duration": estimate_duration(trimmed, p.chars_per_sec)}))

    def root_of(i: int) -> int:
        for _ in comments:  # có chặn: dữ liệu hỏng cũng không lặp vô hạn
            up = comments[i].parent
            if up is None:
                break
            i = up
        return i

    chosen: dict[int, dict] = {}  # theo thứ tự chọn
    manual.sort(key=lambda x: (comments[x[0]].order is None, comments[x[0]].order or 0, x[0]))
    for i, info in manual:
        total += p.gap + info["est_duration"]
        chosen[i] = info

    use_auto = not manual or fill
    for i, info in auto:
        if not use_auto or (comments[i].parent is not None and root_of(i) not in chosen):
            decisions[i] = CommentDecision(**info, decision="kept", reason="not_picked")
            continue
        if len(chosen) >= p.max_comments:
            decisions[i] = CommentDecision(**info, decision="kept", reason="over_max_comments")
            continue
        if total + p.gap + info["est_duration"] > p.target_duration_s - reserved_s:
            decisions[i] = CommentDecision(**info, decision="kept", reason="over_duration_budget")
            continue
        total += p.gap + info["est_duration"]
        chosen[i] = info

    # Xếp chỗ: comment gốc, rồi các trả lời được chọn trong nhánh của nó
    branches: dict[int, list[int]] = {i: [] for i in chosen if root_of(i) == i or root_of(i) not in chosen}
    for i in chosen:
        if i not in branches:
            branches[root_of(i)].append(i)
    rank = 0
    for root, replies in branches.items():
        for i in (root, *replies):
            rank += 1
            decisions[i] = CommentDecision(**chosen[i], decision="selected", rank=rank, reply=i != root)

    return AnalysisResult(
        params=p,
        post_text_clean=clean_post_text(post_text),  # giữ xuống dòng để hiện; ước tính/khử trùng dùng bản gộp
        post_est_duration=post_est,
        decisions=[d for d in decisions if d is not None],
        est_total_duration=round(total, 2),
    )


def to_input_json(
    result: AnalysisResult,
    *,
    source_url: str,
    post_author: str,
    post_likes: int,
) -> dict:
    """Xuất input.json (đúng schema docs/SCHEMA.md) từ các comment selected."""
    return {
        "source_url": source_url,
        "post": {"author": post_author, "text": result.post_text_clean, "likes": post_likes},
        "comments": [
            {"author": d.author, "text": d.text_clean or "", "likes": d.likes, **({"reply": True} if d.reply else {})}
            for d in result.selected
        ],
    }


REASON_VI: dict[str, str] = {
    "duplicate": "trùng",
    "empty_after_clean": "rỗng sau khi làm sạch",
    "too_short": "quá ngắn",
    "too_long": "quá dài",
    "low_likes": "ít like",
    "only_emoji": "chỉ có emoji",
    "only_link_or_mention": "chỉ có link / @mention",
    "over_max_comments": "vượt số comment tối đa",
    "over_duration_budget": "vượt ngân sách thời lượng",
    "manual_exclude": "bạn loại",
    "not_picked": "bạn không chọn",
}


def _md_cell(text: str | None, limit: int = 90) -> str:
    t = MULTI_SPACE_RE.sub(" ", text or "").strip().replace("|", "\\|")
    return t if len(t) <= limit else t[: limit - 1] + "…"


def render_summary_md(
    result: AnalysisResult,
    *,
    project: str,
    source_url: str,
    post_author: str,
    reply_count: int | None,
    analysis_id: int | None,
    created_at: str,
) -> str:
    p = result.params
    lines = [
        f"# Tóm tắt phân tích — {project}",
        "",
        f"- Nguồn: {source_url or '(không có)'}",
        f"- Tác giả bài: @{post_author}",
        f"- Threads báo: {reply_count if reply_count is not None else '?'} comment",
        f"- Phân tích #{analysis_id if analysis_id is not None else '-'} lúc {created_at}",
        f"- Tham số: min_likes={p.min_likes}, min_len={p.min_len}, max_len={p.max_len}, "
        f"max_comments={p.max_comments}, target={p.target_duration_s}s, "
        f"chars_per_sec={p.chars_per_sec}",
        "",
        "| Đã cào | Bị loại | Giữ lại | Được chọn | Ước tính (trước TTS) |",
        "|---|---|---|---|---|",
        f"| {len(result.decisions)} | {result.count('rejected')} | {result.count('kept')} | "
        f"{result.count('selected')} | {result.est_total_duration:.1f}s |",
        "",
        "## Bài gốc",
        "",
        f"> {_md_cell(result.post_text_clean, 400)}",
        "",
        f"Ước tính {result.post_est_duration:.1f}s.",
        "",
        "## Được chọn",
        "",
        "| # | Tác giả | Like | ~giây | Nội dung |",
        "|---|---|---|---|---|",
    ]
    for d in result.selected:
        lines.append(
            f"| {d.rank} | {'↳ ' if d.reply else ''}@{d.author} | {d.likes} | {d.est_duration or 0:.1f} | {_md_cell(d.text_clean)} |"
        )
    for title, kind in (("Giữ lại (đạt lọc, không vào video)", "kept"), ("Bị loại", "rejected")):
        rows = [d for d in result.decisions if d.decision == kind]
        lines += ["", f"## {title}", ""]
        if not rows:
            lines.append("(không có)")
            continue
        lines += ["| Tác giả | Like | Lý do | Nội dung |", "|---|---|---|---|"]
        for d in rows:
            lines.append(
                f"| @{d.author} | {d.likes} | {REASON_VI.get(d.reason or '', d.reason or '')} | "
                f"{_md_cell(d.text_raw)} |"
            )
    lines.append("")
    return "\n".join(lines)


if __name__ == "__main__":
    # Smoke: trả lời lồng (CommentIn.parent = vị trí comment cha)
    def _run(items: list[CommentIn], **kw: object) -> list[tuple[str, bool]]:
        res = analyze("bài gốc", items, AnalysisParams(), **kw)  # type: ignore[arg-type]
        assert len(res.decisions) == len(items)
        assert [d.rank for d in res.selected] == list(range(1, len(res.selected) + 1))
        return [(d.text_raw, d.reply) for d in res.selected]

    def _c(text: str, parent: int | None = None, pick: Pick | None = None, order: int | None = None) -> CommentIn:
        return CommentIn(author="a", text=text, parent=parent, pick=pick, order=order)

    # Bộ lọc tự động không lấy trả lời lồng
    assert _run([_c("gốc một"), _c("trả lời", 0), _c("gốc hai")]) == [("gốc một", False), ("gốc hai", False)]
    # Chọn tay: cả nhánh đứng liền nhau dù thứ tự chọn xen kẽ; trả lời của trả lời vẫn thuộc nhánh
    picked = [_c("gốc một", None, "include", 1), _c("đáp 1", 0, "include", 3), _c("đáp của đáp", 1, "include", 4),
              _c("gốc hai", None, "include", 2), _c("đáp 2", 3), _c("gốc ba")]
    assert _run(picked) == [("gốc một", False), ("đáp 1", True), ("đáp của đáp", True), ("gốc hai", False)]
    assert _run(picked, fill=True)[-1] == ("gốc ba", False)
    # Chọn trả lời mà comment gốc không vào video → đứng riêng như comment thường
    assert _run([_c("gốc một", None, "exclude"), _c("đáp 1", 0, "include", 1)]) == [("đáp 1", False)]
    # input.json nhập tay: trả lời đi theo comment gốc
    assert _run([_c("gốc một"), _c("trả lời", 0), _c("🥹"), _c("đáp emoji", 2)], auto_replies=True) == [
        ("gốc một", False), ("trả lời", True)]
    out = to_input_json(analyze("bài gốc", picked), source_url="", post_author="p", post_likes=0)
    assert [c.get("reply", False) for c in out["comments"]] == [False, True, True, False], out["comments"]
    print("analyze.py smoke ok")
