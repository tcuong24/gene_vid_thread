"""Làm sạch text Threads trước khi TTS."""

from __future__ import annotations

import re
from typing import Iterable

URL_RE = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
MENTION_RE = re.compile(r"@[\w.]+")
# Giữ emoji cơ bản nhưng bỏ chuỗi emoji dài / biến thể skin-tone thừa
EMOJI_RUN_RE = re.compile(
    r"(?:[\U0001F300-\U0001FAFF\U00002700-\U000027BF\U0001F1E0-\U0001F1FF]"
    r"[\U0001F3FB-\U0001F3FF]?\uFE0F?){3,}"
)
MULTI_SPACE_RE = re.compile(r"\s+")
SENTENCE_END_RE = re.compile(r"(?<=[.!?…])\s+")

MAX_COMMENT_CHARS = 220
MAX_TOTAL_WORDS = 380


def clean_text(text: str, *, max_chars: int | None = None) -> str:
    """Bỏ URL, @mention, emoji thừa, gộp khoảng trắng; tùy chọn cắt độ dài."""
    if not text:
        return ""
    t = URL_RE.sub(" ", text)
    t = MENTION_RE.sub(" ", t)
    t = EMOJI_RUN_RE.sub(" ", t)
    t = MULTI_SPACE_RE.sub(" ", t).strip()
    if max_chars is not None and len(t) > max_chars:
        t = _trim_at_sentence(t, max_chars)
    return t


def collapse_spaces(text: str) -> str:
    """Gộp mọi khoảng trắng (kể cả xuống dòng) thành một dấu cách: bản để đọc / so khớp."""
    return MULTI_SPACE_RE.sub(" ", text).strip()


def clean_post_text(text: str) -> str:
    """Như `clean_text` nhưng giữ xuống dòng (tối đa 1 dòng trống liền nhau) để bài hiện giống app Threads.

    Luôn đúng: `collapse_spaces(clean_post_text(x)) == clean_text(x)`.
    """
    lines = [clean_text(line) for line in (text or "").splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def _trim_at_sentence(text: str, max_chars: int) -> str:
    """Cắt ~max_chars ở ranh giới câu; nếu không có thì cắt ở khoảng trắng."""
    if len(text) <= max_chars:
        return text
    chunk = text[: max_chars + 1]
    parts = SENTENCE_END_RE.split(chunk)
    if len(parts) > 1:
        rebuilt = ""
        for p in parts:
            candidate = (rebuilt + " " + p).strip() if rebuilt else p.strip()
            if len(candidate) <= max_chars:
                rebuilt = candidate
            else:
                break
        if rebuilt:
            return rebuilt
    # Fallback: cắt ở khoảng trắng cuối
    cut = text[:max_chars].rsplit(" ", 1)[0]
    return (cut or text[:max_chars]).rstrip(" ,;:") + "…"


def word_count(text: str) -> int:
    return len([w for w in text.split() if w])


def clean_input_payload(
    post_text: str,
    comments: Iterable[tuple[str, str, int]],
    *,
    max_comment_chars: int = MAX_COMMENT_CHARS,
    max_total_words: int = MAX_TOTAL_WORDS,
) -> tuple[str, list[tuple[str, str, int]]]:
    """
    Làm sạch bài + comment, giới hạn tổng ~max_total_words.
    comments: iterable (author, text, likes)
    """
    post = clean_text(post_text)
    cleaned_comments: list[tuple[str, str, int]] = []
    budget = max_total_words - word_count(post)

    for author, text, likes in comments:
        if budget <= 0:
            break
        c = clean_text(text, max_chars=max_comment_chars)
        if not c:
            continue
        wc = word_count(c)
        if wc > budget:
            # Cắt thêm theo từ để vừa ngân sách
            words = c.split()
            c = " ".join(words[:budget]).rstrip(" ,;:") + "…"
            wc = word_count(c)
        cleaned_comments.append((author, c, likes))
        budget -= wc

    return post, cleaned_comments


if __name__ == "__main__":
    sample = "Xem https://example.com @user 😂😂😂😂 thật sự hay quá! Câu hai dài."
    print(clean_text(sample, max_chars=40))
    # Bài viết giữ xuống dòng để hiện; gộp lại thì đúng bằng clean_text (lời đọc + khoá cache không đổi)
    post = "  Đầu  https://x.vn bài\r\n\n\n\n1. Chạy   bộ @ai\n2. Bơi 😂😂😂\n \n"
    assert clean_post_text(post) == "Đầu bài\n\n1. Chạy bộ\n2. Bơi", repr(clean_post_text(post))
    assert collapse_spaces(clean_post_text(post)) == clean_text(post)
    assert clean_post_text(clean_post_text(post)) == clean_post_text(post) and clean_post_text("") == ""
    print("clean.py smoke ok")
