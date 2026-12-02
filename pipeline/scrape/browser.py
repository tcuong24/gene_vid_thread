"""Chromium theo session tài khoản + mở trang và gom payload (GraphQL + script JSON + link bài trong DOM)."""

from __future__ import annotations

import asyncio
import json
import random
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator

from pipeline.paths import ROOT

THREADS_BASE = "https://www.threads.com"


class LoginWall(Exception):
    """Session không dùng được nữa: Threads đẩy về trang đăng nhập / chặn."""

    def __init__(self, status: str, url: str) -> None:
        super().__init__(f"{status}: {url}")
        self.status = status  # expired | blocked
        self.url = url


@dataclass
class Page:
    url: str
    payloads: list[Any] = field(default_factory=list)
    post_links: list[str] = field(default_factory=list)


def _has_session_cookie(cookies: list[dict[str, Any]]) -> bool:
    return any(
        c.get("name") == "sessionid" and c.get("value")
        and any(d in str(c.get("domain", "")) for d in ("threads.com", "threads.net"))
        for c in cookies
    )


def classify_url(url: str) -> str | None:
    u = url.lower()
    if any(k in u for k in ("/challenge", "/checkpoint", "/suspended", "/accounts/disabled")):
        return "blocked"
    if "/login" in u:
        return "expired"
    return None


@asynccontextmanager
async def session_browser(account: dict[str, Any], *, headless: bool) -> AsyncIterator[Any]:
    """Context Playwright dùng session của tài khoản (`data/sessions/<handle>.json`)."""
    from playwright.async_api import async_playwright

    state = ROOT / account["session_rel"]
    if not state.is_file():
        raise LoginWall("expired", f"thiếu file {account['session_rel']}")
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=headless)
        try:
            context = await browser.new_context(locale="vi-VN", storage_state=str(state),
                                                viewport={"width": 1280, "height": 900})
            yield context
            # Lưu lại session (cookie có thể được Threads gia hạn trong lúc cào)
            await context.storage_state(path=str(state))
        finally:
            await browser.close()


async def visit(context: Any, url: str, *, scrolls: int, timeout_s: int) -> Page:
    """Mở `url`, cuộn `scrolls` lần, gom payload; gặp trang đăng nhập / chặn → LoginWall."""
    page = await context.new_page()
    gql: list[Any] = []

    async def on_response(resp: Any) -> None:
        if "graphql" not in resp.url.lower():
            return
        try:
            gql.append(await resp.json())
        except Exception:  # noqa: BLE001 — response không phải JSON
            return

    page.on("response", on_response)
    try:
        await page.goto(url, wait_until="domcontentloaded", timeout=timeout_s * 1000)
        await page.wait_for_timeout(2500)
        for _ in range(scrolls):
            await page.mouse.wheel(0, 2000)
            await page.wait_for_timeout(random.randint(900, 1600))
        final = page.url
        status = classify_url(final)
        if status is None and not _has_session_cookie(await context.cookies()):
            status = "expired"
        if status:
            raise LoginWall(status, final)
        scripts: list[Any] = []
        for el in await page.query_selector_all('script[type="application/json"]'):
            try:
                scripts.append(json.loads(await el.inner_text()))
            except Exception:  # noqa: BLE001
                continue
        links = await page.eval_on_selector_all('a[href*="/post/"]', "els => els.map(e => e.href)")
        post_links: list[str] = []
        for link in links:
            clean = link.split("?")[0].rstrip("/")
            parts = clean.split("/")
            # chỉ link bài gốc …/@user/post/<code> (bỏ …/post/<code>/media, /likes…)
            if len(parts) >= 2 and parts[-2] == "post" and clean not in post_links:
                post_links.append(clean)
        return Page(url=final, payloads=gql + scripts, post_links=post_links)
    finally:
        await page.close()


async def pause(min_s: float, max_s: float) -> None:
    """Nghỉ ngẫu nhiên giữa hai trang để giống người dùng."""
    await asyncio.sleep(random.uniform(min_s, max(min_s, max_s)))


def dump_debug(path: Path, payloads: list[Any], note: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"note": note, "payloads": payloads}, ensure_ascii=False, default=str),
                    encoding="utf-8")
