"""Gom bài ứng viên theo nguồn của job: feed / @user / từ khoá / danh sách URL.

Trang danh sách đã có like + số comment + ngày đăng của từng bài → runner lọc trước khi mở bài (đỡ request).
"""

from __future__ import annotations

from typing import Any, Callable
from urllib.parse import quote

from pipeline.scrape.browser import THREADS_BASE, visit
from pipeline.scrape.parse import extract_shortcode, listing_candidates

Log = Callable[[str], None]


def _from_link(url: str) -> dict[str, Any] | None:
    code = extract_shortcode(url)
    if not code:
        return None
    author = url.split("/@", 1)[1].split("/", 1)[0] if "/@" in url else None
    return {"code": code, "url": url, "author": author, "text": None, "likes": None, "reply_count": None,
            "posted_at": None, "reply_to": None}


def _merge(found: list[dict[str, Any]], links: list[str], *, only_author: str | None = None) -> list[dict[str, Any]]:
    """Ứng viên từ payload (có số liệu) + link trong DOM chưa có trong payload (chưa biết số liệu)."""
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for c in found + [x for x in (_from_link(u) for u in links) if x]:
        if c["code"] in seen:
            continue
        if only_author and c["author"] and c["author"].lower() != only_author.lower():
            continue  # bài repost / bài người khác hiện trên trang cá nhân
        seen.add(c["code"])
        out.append(c)
    return out


def listing_urls(source: str, items: list[str]) -> list[tuple[str, str | None]]:
    """(URL trang danh sách, tác giả bắt buộc) cho từng mục của nguồn."""
    if source == "feed":
        return [(f"{THREADS_BASE}/", None)]
    if source == "users":
        return [(f"{THREADS_BASE}/@{u.lstrip('@')}", u.lstrip("@")) for u in items]
    if source == "search":
        return [(f"{THREADS_BASE}/search?q={quote(q)}&serp_type=default", None) for q in items]
    return []


async def discover(context: Any, job: dict[str, Any], *, log: Log, pause_fn: Any) -> list[dict[str, Any]]:
    items = [x for x in job["source_list"].splitlines() if x.strip()]
    if job["source"] == "urls":
        return [c for c in (_from_link(u.split("?")[0].rstrip("/")) for u in items) if c]
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for i, (url, author) in enumerate(listing_urls(job["source"], items)):
        if i:
            await pause_fn()
        log(f"Mở {url}")
        page = await visit(context, url, scrolls=job["scroll_count"], timeout_s=job["timeout_s"])
        found = _merge(listing_candidates(page.payloads), page.post_links, only_author=author)
        fresh = [c for c in found if c["code"] not in seen]
        seen.update(c["code"] for c in fresh)
        out += fresh
        log(f"  → {len(fresh)} bài ứng viên")
    return out
