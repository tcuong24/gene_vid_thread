"""Tìm post / comment trong payload Threads (GraphQL + script JSON) — không mở trình duyệt.

Cấu trúc thật (dò 2026-12-01): bài gốc và mọi reply đều là object có `code`, `user.username`, `caption.text`,
`like_count`, `taken_at` (epoch giây) và `text_post_app_info` { `direct_reply_count`, `reply_to_author.username` }.
Comment cấp 1 = reply có `reply_to_author` là tác giả bài; reply cấp 2 trả lời người comment → bỏ.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

SHORTCODE_RE = re.compile(r"/post/([^/?#]+)")


def extract_shortcode(url: str) -> str | None:
    """Lấy shortcode từ URL dạng threads.(com|net)/@user/post/XXXX."""
    m = SHORTCODE_RE.search(url)
    return m.group(1) if m else None


def _caption_text(post: dict[str, Any]) -> str:
    cap = post.get("caption")
    if isinstance(cap, dict):
        return str(cap.get("text") or "")
    if isinstance(cap, str):
        return cap
    return str(post.get("text") or post.get("body") or "")


def _author(post: dict[str, Any]) -> str:
    user = post.get("user") or {}
    return str(user.get("username") or user.get("full_name") or "unknown")


def _count(val: Any) -> int | None:
    if isinstance(val, bool):
        return None
    if isinstance(val, int):
        return val
    if isinstance(val, dict) and "count" in val:
        try:
            return int(val["count"])
        except (TypeError, ValueError):
            return None
    return None


def _likes(post: dict[str, Any]) -> int:
    for key in ("like_count", "likes", "likeCount", "realtime_like_count"):
        n = _count(post.get(key))
        if n is not None:
            return n
    return 0


def _reply_count(post: dict[str, Any]) -> int | None:
    """Số comment Threads báo trên bài (nằm ở text_post_app_info hoặc ngay trên post)."""
    candidates: list[Any] = []
    info = post.get("text_post_app_info")
    if isinstance(info, dict):
        candidates += [info.get("direct_reply_count"), info.get("reply_count")]
    candidates += [post.get(k) for k in ("direct_reply_count", "reply_count", "replyCount")]
    for val in candidates:
        n = _count(val)
        if n is not None:
            return n
    return None


def _reply_to(post: dict[str, Any]) -> str | None:
    info = post.get("text_post_app_info")
    if not isinstance(info, dict):
        return None
    who = info.get("reply_to_author")
    if isinstance(who, dict):
        return who.get("username")
    return who if isinstance(who, str) else None


def _posted_at(post: dict[str, Any]) -> str | None:
    ts = post.get("taken_at")
    if isinstance(ts, (int, float)) and ts > 0:
        return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return None


def _post_code(post: dict[str, Any]) -> str | None:
    for key in ("code", "shortcode", "pk", "id"):
        val = post.get(key)
        if isinstance(val, str) and val:
            return val
    return None


def _is_full_post(obj: dict[str, Any]) -> bool:
    """Object bài/reply đầy đủ (loại ảnh con của carousel: có code nhưng không có caption/like)."""
    return (
        isinstance(obj.get("user"), dict)
        and isinstance(obj.get("code"), str)
        and ("caption" in obj or "text_post_app_info" in obj)
        and (obj.get("like_count") is not None or obj.get("taken_at") is not None)
    )


def post_objects(payloads: list[Any]) -> dict[str, dict[str, Any]]:
    """Mọi object bài/reply đầy đủ theo `code` (cùng code xuất hiện nhiều lần → giữ bản nhiều khoá nhất)."""
    found: dict[str, dict[str, Any]] = {}

    def walk(o: Any) -> None:
        if isinstance(o, dict):
            if _is_full_post(o):
                code = o["code"]
                if code not in found or len(o) > len(found[code]):
                    found[code] = o
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    for p in payloads:
        walk(p)
    return found


def summarize(obj: dict[str, Any]) -> dict[str, Any]:
    """Thông tin gọn của một bài/reply (dùng cho lọc trước khi mở bài và ghi DB)."""
    author = _author(obj)
    code = obj.get("code")
    return {
        "code": code,
        "url": f"https://www.threads.com/@{author}/post/{code}" if code else None,
        "author": author,
        "text": _caption_text(obj),
        "likes": _likes(obj),
        "reply_count": _reply_count(obj),
        "posted_at": _posted_at(obj),
        "reply_to": _reply_to(obj),
    }


def listing_candidates(payloads: list[Any]) -> list[dict[str, Any]]:
    """Bài gốc (không phải reply) trên trang danh sách: feed / profile / search."""
    return [s for s in (summarize(o) for o in post_objects(payloads).values()) if s["reply_to"] is None]


# --- Cách đoán cũ (payload không có text_post_app_info) ---


def walk_find_posts(obj: Any, found: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """Duyệt đệ quy JSON tìm object có khóa gợi ý post (user + caption/text)."""
    if found is None:
        found = []
    if isinstance(obj, dict):
        has_user = "user" in obj and isinstance(obj["user"], dict)
        caption = obj.get("caption") or obj.get("text") or obj.get("body")
        if has_user and caption is not None:
            user = obj["user"]
            if user.get("username") or user.get("full_name"):
                found.append(obj)
        for v in obj.values():
            walk_find_posts(v, found)
    elif isinstance(obj, list):
        for item in obj:
            walk_find_posts(item, found)
    return found


def _is_comment_like(obj: dict[str, Any]) -> bool:
    """Comment kiểu cũ: user + text string, không có caption object."""
    if "user" not in obj or not isinstance(obj["user"], dict):
        return False
    text = obj.get("text") or obj.get("body")
    if not isinstance(text, str) or not text.strip():
        return False
    if "caption" in obj and isinstance(obj["caption"], dict):
        return False
    return True


def walk_find_comments(obj: Any, found: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    if found is None:
        found = []
    if isinstance(obj, dict):
        if _is_comment_like(obj):
            found.append(obj)
        for v in obj.values():
            walk_find_comments(v, found)
    elif isinstance(obj, list):
        for item in obj:
            walk_find_comments(item, found)
    return found


def normalize_payload(
    payloads: list[Any],
    *,
    shortcode: str | None,
    max_comments: int | None,
) -> dict[str, Any]:
    """Payload trang bài → {source_url, post, comments, _scrape}. max_comments=None → giữ toàn bộ comment."""
    objs = post_objects(payloads)
    chosen: dict[str, Any] | None = objs.get(shortcode) if shortcode else None
    if chosen is None and shortcode:
        chosen = next((o for c, o in objs.items() if shortcode in c), None)
    if chosen is None:
        # Payload không theo cấu trúc mới → đoán theo cách cũ
        legacy = walk_find_posts(payloads)
        if shortcode:
            chosen = next((p for p in legacy if shortcode in str(_post_code(p) or "")), None)
        chosen = chosen or (legacy[0] if legacy else None)
    if chosen is None:
        raise ValueError("Không tìm thấy object post nào trong payload.")

    author = _author(chosen)
    post_text = _caption_text(chosen)
    main_code = chosen.get("code")
    raw_comments: list[dict[str, Any]] = [
        o for c, o in objs.items() if c != main_code and _reply_to(o) == author and _author(o) != author
    ]
    if not raw_comments and not any(_reply_to(o) for o in objs.values()):
        raw_comments = walk_find_comments(payloads)

    seen: set[tuple[str, str]] = set()
    comments: list[dict[str, Any]] = []
    for c in raw_comments:
        c_author = _author(c)
        text = _caption_text(c).strip() if "caption" in c else str(c.get("text") or c.get("body") or "").strip()
        if not text or text == post_text or (c_author, text) in seen:
            continue
        seen.add((c_author, text))
        comments.append({"author": c_author, "text": text, "likes": _likes(c)})

    comments.sort(key=lambda x: x["likes"], reverse=True)
    if max_comments is not None:
        comments = comments[:max_comments]

    return {
        "source_url": "",
        "post": {"author": author, "text": post_text, "likes": _likes(chosen)},
        "comments": comments,
        # Khoá "_" là metadata cho DB; save_input bỏ đi để input.json đúng schema
        "_scrape": {
            "reply_count": _reply_count(chosen),
            "payload_count": len(payloads),
            "posted_at": _posted_at(chosen),
            "shortcode": main_code,
        },
    }
