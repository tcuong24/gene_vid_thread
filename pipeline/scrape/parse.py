"""Tìm post / comment trong payload Threads (GraphQL + script JSON) — không mở trình duyệt.

Cấu trúc thật (dò 2026-12-01): bài gốc và mọi reply đều là object có `code`, `user.username`, `caption.text`,
`like_count`, `taken_at` (epoch giây) và `text_post_app_info` { `direct_reply_count`, `reply_to_author.username` }.
Comment cấp 1 = trả lời bài (hoặc phần tác giả tự nối); trả lời một comment = trả lời lồng, nối theo
`text_post_app_info.reply_to_post_id` = `pk` của comment cha. Trang chỉ gửi sẵn vài trả lời lồng mỗi nhánh.
"""

from __future__ import annotations

import re
from pathlib import Path
from datetime import datetime, timezone
from typing import Any, Literal, TypedDict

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


def _avatar(post: dict[str, Any]) -> str | None:
    """Link CDN ảnh đại diện (150×150, hết hạn); tài khoản để ảnh mặc định → None."""
    user = post.get("user") or {}
    url = user.get("profile_pic_url")
    return url if isinstance(url, str) and url and not user.get("has_anonymous_profile_picture") else None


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


def _reply_to_id(post: dict[str, Any]) -> str | None:
    """`pk` của bài/comment được trả lời."""
    info = post.get("text_post_app_info")
    val = info.get("reply_to_post_id") if isinstance(info, dict) else None
    return str(val) if val else None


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


class MediaItem(TypedDict):
    kind: Literal["image", "video_cover"]
    url: str
    width: int
    height: int


MAX_IMAGE_WIDTH = 1440  # chọn bản lớn nhất không quá bề ngang này


def _pick_candidate(item: dict[str, Any]) -> MediaItem | None:
    """Một ảnh/video → bản ảnh hợp nhất: cùng tỉ lệ với ảnh gốc (bỏ bản cắt vuông), rộng nhất ≤ 1440."""
    cands = [c for c in ((item.get("image_versions2") or {}).get("candidates") or [])
             if isinstance(c, dict) and c.get("url") and c.get("width") and c.get("height")]
    if not cands:
        return None
    ow, oh = item.get("original_width"), item.get("original_height")
    if isinstance(ow, int) and isinstance(oh, int) and ow > 0 and oh > 0:
        same = [c for c in cands if abs(c["width"] / c["height"] - ow / oh) <= 0.02 * (ow / oh)]
        cands = same or cands
    fit = [c for c in cands if c["width"] <= MAX_IMAGE_WIDTH]
    best = max(fit, key=lambda c: c["width"]) if fit else min(cands, key=lambda c: c["width"])
    kind: Literal["image", "video_cover"] = "video_cover" if item.get("video_versions") else "image"
    return {"kind": kind, "url": str(best["url"]), "width": int(best["width"]), "height": int(best["height"])}


def media_of(obj: dict[str, Any]) -> list[MediaItem]:
    """Ảnh của một bài/phần theo thứ tự (carousel → từng mục; video → ảnh bìa). Bài chỉ chữ (media_type 19) → []."""
    items = [m for m in (obj.get("carousel_media") or []) if isinstance(m, dict)]
    if not items and obj.get("media_type") in (1, 2):
        items = [obj]
    out: list[MediaItem] = []
    for m in items:
        picked = _pick_candidate(m)
        if picked is not None:
            out.append(picked)
    return out


def _self_thread(obj: dict[str, Any]) -> dict[str, Any] | None:
    info = obj.get("text_post_app_info")
    sti = info.get("self_thread_info") if isinstance(info, dict) else None
    return sti if isinstance(sti, dict) and sti.get("id") else None


def thread_length(chosen: dict[str, Any]) -> int | None:
    """Số phần của chuỗi theo Threads (bài thường = 1); payload không có → None (không biết)."""
    n = (_self_thread(chosen) or {}).get("self_thread_length")
    return n if isinstance(n, int) and n >= 1 else None


def thread_parts(objs: dict[str, dict[str, Any]], chosen: dict[str, Any]) -> list[dict[str, Any]]:
    """Phần tác giả tự nối (2..N) theo `self_thread_info` (cùng id chuỗi, vị trí ≥ 2), xếp theo vị trí.

    Lời đáp khác của tác giả có `self_thread_info: null` → không phải phần.
    """
    sti = _self_thread(chosen)
    if sti is None:
        return []
    author = _author(chosen)
    found: dict[int, dict[str, Any]] = {}
    for o in objs.values():
        o_sti = _self_thread(o)
        if o_sti is None or o_sti["id"] != sti["id"] or _author(o) != author:
            continue
        pos = o_sti.get("post_position_in_self_thread")
        if not isinstance(pos, int) or pos < 2 or pos in found:
            continue
        found[pos] = {
            "idx": pos,
            "code": o.get("code"),
            "text": _caption_text(o).strip(),
            "likes": _likes(o),
            "posted_at": _posted_at(o),
            "media": media_of(o),
        }
    return [found[k] for k in sorted(found)]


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


def comment_parents(objs: dict[str, dict[str, Any]], main_code: str) -> dict[str, str | None]:
    """code comment → code comment cha (None = cấp 1). Bỏ bài gốc, phần tác giả tự nối và reply không rõ thuộc đâu."""
    author = _author(objs[main_code])
    by_pk = {str(o["pk"]): code for code, o in objs.items() if o.get("pk")}
    kinds: dict[str, str] = {main_code: "own"}  # own = bài / phần tự nối của tác giả

    def kind(code: str) -> str:
        if code in kinds:
            return kinds[code]
        kinds[code] = "drop"  # chặn vòng lặp nếu payload hỏng
        o = objs[code]
        parent = by_pk.get(_reply_to_id(o) or "")
        # Không rõ cha (payload cũ / cha chưa tải): chỉ biết trả lời tác giả → coi như trả lời bài
        above = kind(parent) if parent is not None else "own" if _reply_to(o) == author else "drop"
        if above == "own":
            kinds[code] = "own" if _author(o) == author else "top"
        elif above in ("top", "nested"):
            kinds[code] = "nested"
        return kinds[code]

    return {c: by_pk[_reply_to_id(o) or ""] if kind(c) == "nested" else None
            for c, o in objs.items() if kind(c) in ("top", "nested")}


def normalize_payload(
    payloads: list[Any],
    *,
    shortcode: str | None,
    max_comments: int | None,
) -> dict[str, Any]:
    """Payload trang bài → {source_url, post, comments, _scrape}. max_comments=None → giữ toàn bộ comment.

    `comments`: cấp 1 theo like giảm dần, trả lời lồng ngay sau comment cha (`parent` = vị trí cha trong danh sách).
    `max_comments` chỉ đếm comment cấp 1.
    """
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
    parents = comment_parents(objs, main_code) if main_code in objs else {}
    top: list[dict[str, Any]] = [objs[c] for c, up in parents.items() if up is None]
    if not top and not any(_reply_to(o) for o in objs.values()):
        top = walk_find_comments(payloads)
    children: dict[str, list[dict[str, Any]]] = {}
    for code, up in parents.items():
        if up is not None:
            children.setdefault(up, []).append(objs[code])

    comments: list[dict[str, Any]] = []
    avatars = {author: _avatar(chosen)}

    def add(group: list[dict[str, Any]], parent: int | None) -> None:
        """Ghi các comment cùng cha (like giảm dần); mỗi comment kéo theo nhánh trả lời của nó."""
        merged: dict[tuple[str, str], list[dict[str, Any]]] = {}  # trùng người + lời → gộp, gom chung trả lời
        for c in group:
            text = _caption_text(c).strip() if "caption" in c else str(c.get("text") or c.get("body") or "").strip()
            if text and text != post_text:
                merged.setdefault((_author(c), text), []).append(c)
        ranked = sorted(merged.items(), key=lambda kv: _likes(kv[1][0]), reverse=True)
        if parent is None and max_comments is not None:
            ranked = ranked[:max_comments]
        for (who, text), same in ranked:
            avatars[who] = _avatar(same[0]) or avatars.get(who)
            comments.append({"author": who, "text": text, "likes": _likes(same[0]), "parent": parent})
            replies = [r for c in same for r in children.get(str(c.get("code")), [])]
            if replies:
                add(replies, len(comments) - 1)

    add(top, None)
    shown = {author, *(c["author"] for c in comments)}

    return {
        "source_url": "",
        "post": {"author": author, "text": post_text, "likes": _likes(chosen), "media": media_of(chosen)},
        "comments": comments,
        # Phần tác giả tự nối (2..N); ảnh vẫn là link CDN — bước tải ảnh đổi sang file local
        "thread": thread_parts(objs, chosen),
        "_avatars": {a: url for a, url in avatars.items() if url and a in shown},  # author → link CDN
        # Khoá "_" là metadata cho DB; save_input bỏ đi để input.json đúng schema
        "_scrape": {
            "reply_count": _reply_count(chosen),
            "payload_count": len(payloads),
            "posted_at": _posted_at(chosen),
            "shortcode": main_code,
            "thread_length": thread_length(chosen),
        },
    }


if __name__ == "__main__":
    # Smoke: payload mẫu thật trong data/samples (dò 2026-12-10)
    import json as _json

    from pipeline.paths import SAMPLES_DIR

    def _load(name: str) -> list[Any]:
        return _json.loads((SAMPLES_DIR / f"thread_payload_{name}.json").read_text(encoding="utf-8"))

    d = normalize_payload(_load("yangxingyue"), shortcode="DgtTUrUk7Qz", max_comments=None)
    # Avatar: link của tác giả + mọi người comment được giữ; ảnh mặc định của Threads thì không lấy
    assert set(d["_avatars"]) == {d["post"]["author"], *(c["author"] for c in d["comments"])}, d["_avatars"].keys()
    assert all(u.startswith("https://") for u in d["_avatars"].values())
    assert _avatar({"user": {"username": "a", "profile_pic_url": "https://x/a.jpg", "has_anonymous_profile_picture": True}}) is None
    assert _avatar({"user": {"username": "a"}}) is None and _avatar({}) is None
    assert [p["idx"] for p in d["thread"]] == [2, 3], [p["idx"] for p in d["thread"]]
    assert d["thread"][0]["text"].startswith("1. Chạy bộ"), d["thread"][0]["text"][:30]
    assert d["thread"][1]["text"].startswith("9. Cờ vua"), d["thread"][1]["text"][:30]
    assert all(c["author"] != d["post"]["author"] for c in d["comments"] if c["parent"] is None)
    assert not any(p["text"].startswith("Muốn não bộ") for p in d["thread"])  # lời đáp của tác giả, không thuộc chuỗi
    assert d["post"]["media"] == [] and all(p["media"] == [] for p in d["thread"])

    assert d["_scrape"]["thread_length"] == 3  # chuỗi 1/3..3/3
    assert normalize_payload(_load("video"), shortcode="DguERrwAmJ-", max_comments=None)["_scrape"]["thread_length"] == 1

    car = normalize_payload(_load("carousel"), shortcode="Dgtxnhnk5YL", max_comments=None)["post"]["media"]
    assert len(car) == 4 and all(m["kind"] == "image" for m in car), car
    assert all(0 < m["width"] <= 1440 and m["url"].startswith("http") for m in car), car
    assert all(abs(m["width"] / m["height"] - 4 / 3) < 0.03 for m in car), car  # không lấy bản cắt vuông

    vids = normalize_payload(_load("media"), shortcode="Dgull1CACev", max_comments=None)["post"]["media"]
    # carousel trộn: 3 video, 5 ảnh, 1 video (đúng thứ tự)
    assert [m["kind"] for m in vids] == ["video_cover"] * 3 + ["image"] * 5 + ["video_cover"], [m["kind"] for m in vids]
    one = normalize_payload(_load("video"), shortcode="DguERrwAmJ-", max_comments=None)["post"]["media"]
    assert len(one) == 1 and one[0]["kind"] == "video_cover" and one[0]["width"] <= 1440, one
    # Trả lời lồng (trả lời một comment): nằm ngay sau comment cha, `parent` = vị trí comment cha trong danh sách
    nest = normalize_payload(_load("nested"), shortcode="DgfkMu4mNQg", max_comments=None)
    cm = nest["comments"]
    kids = {c["author"]: cm[c["parent"]]["author"] for c in cm if c["parent"] is not None}
    assert kids == {"docgayloayhoayhetngay": "bobobb._0", "_vinsonn_": "bobobb._0",
                    "vstyle_viet_co_phuc_cach_tan": "toaitrontria"}, kids
    tops = [c for c in cm if c["parent"] is None]
    assert [c["likes"] for c in tops] == sorted((c["likes"] for c in tops), reverse=True)
    assert set(kids) & set(nest["_avatars"]), "có avatar người trả lời lồng"

    def _obj(code: str, who: str, text: str, to: tuple[str, str] | None = None, likes: int = 0) -> dict[str, Any]:
        info = {"reply_to_author": {"username": to[0]}, "reply_to_post_id": to[1]} if to else {}
        return {"code": code, "pk": f"pk{code}", "user": {"username": who}, "caption": {"text": text},
                "like_count": likes, "taken_at": 1, "text_post_app_info": info}

    tree = normalize_payload([[
        _obj("R", "A", "bài"), _obj("P", "A", "phần tự nối", ("A", "pkR")),
        _obj("1", "b", "một", ("A", "pkR"), 5), _obj("2", "c", "hai", ("A", "pkP"), 9),  # trả lời phần tự nối = cấp 1
        _obj("3", "A", "cảm ơn", ("b", "pk1")), _obj("4", "A", "cảm ơn", ("c", "pk2")),  # cùng lời, hai nhánh
        _obj("5", "b", "ok bạn", ("A", "pk3"), 1),  # trả lời tác giả nhưng trong nhánh của b → lồng
        _obj("6", "d", "lạc", ("z", "pkZ")), _obj("7", "e", "cha chưa tải", ("A", "pkX")),
    ]], shortcode="R", max_comments=None)["comments"]
    assert [(c["author"], c["text"], c["parent"]) for c in tree] == [
        ("c", "hai", None), ("A", "cảm ơn", 0), ("b", "một", None), ("A", "cảm ơn", 2), ("b", "ok bạn", 3),
        ("e", "cha chưa tải", None)], tree
    # input.json không mang link CDN thô (ảnh vào input dưới dạng file local ở bước build)
    import tempfile

    from pipeline.scrape.files import save_input

    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "input.json"
        save_input(normalize_payload(_load("carousel"), shortcode="Dgtxnhnk5YL", max_comments=None), out)
        saved = _json.loads(out.read_text(encoding="utf-8"))
        assert "media" not in saved["post"] and all("media" not in p for p in saved["thread"]), saved["post"].keys()
        assert "_avatars" not in saved
        # input.json ghi trả lời lồng bằng `reply: true` (trả lời comment ngay trên), đọc lại ra đúng nhánh
        from pipeline.scrape.files import load_manual_input

        save_input({"post": {"author": "A", "text": "bài"}, "comments": tree}, out)
        assert [c.get("reply", False) for c in _json.loads(out.read_text(encoding="utf-8"))["comments"]] == [
            False, True, False, True, True, False]
        assert all("parent" not in c for c in _json.loads(out.read_text(encoding="utf-8"))["comments"])
        assert [c["parent"] for c in load_manual_input(out)["comments"]] == [None, 0, None, 2, 2, None]
    print("parse.py smoke ok")
