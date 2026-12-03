"""Phiên đăng nhập TikTok: Chrome có giao diện để tự đăng nhập, lưu session Playwright (không commit, nằm trong data/).

TikTok chặn khách (CAPTCHA, link tải 403) nên cần session đăng nhập; nên dùng tài khoản phụ.
"""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any, Callable

from pipeline.paths import TIKTOK_META_PATH, TIKTOK_SESSION_PATH

LOGIN_URL = "https://www.tiktok.com/login"
HOME_URL = "https://www.tiktok.com/"
LOGIN_TIMEOUT_S = 300
POLL_S = 2.0
SESSION_COOKIES = ("sessionid", "sessionid_ss", "sid_tt")
LAUNCH_ARGS = ["--disable-blink-features=AutomationControlled", "--mute-audio"]

Log = Callable[[str], None]


def _print(msg: str) -> None:
    print(msg, flush=True)


def has_session_cookie(cookies: list[dict[str, Any]]) -> bool:
    return any(c.get("name") in SESSION_COOKIES and c.get("value") and "tiktok.com" in str(c.get("domain", "")) for c in cookies)


def status() -> dict[str, Any]:
    """{connected, username}: có file session chứa cookie đăng nhập hay chưa (không mở trình duyệt)."""
    try:
        state = json.loads(TIKTOK_SESSION_PATH.read_text(encoding="utf-8"))
        connected = has_session_cookie(state.get("cookies") or [])
    except (OSError, json.JSONDecodeError, AttributeError):
        connected = False
    username = ""
    if connected:
        try:
            username = str(json.loads(TIKTOK_META_PATH.read_text(encoding="utf-8")).get("username") or "")
        except (OSError, json.JSONDecodeError, AttributeError):
            pass
    return {"connected": connected, "username": username}


def logout() -> None:
    for p in (TIKTOK_SESSION_PATH, TIKTOK_META_PATH):
        p.unlink(missing_ok=True)


async def _read_username(page: Any) -> str:
    """Tên tài khoản từ link hồ sơ trên thanh điều hướng (không đọc được thì để trống)."""
    try:
        await page.goto(HOME_URL, wait_until="domcontentloaded", timeout=45_000)
        await page.wait_for_timeout(3000)
        href = await page.eval_on_selector('a[data-e2e="nav-profile"]', "e => e.getAttribute('href')")
        return str(href or "").strip("/").removeprefix("@")
    except Exception:  # noqa: BLE001 — chỉ để hiển thị, không ảnh hưởng đăng nhập
        return ""


async def login(*, timeout_s: int = LOGIN_TIMEOUT_S, log: Log = _print) -> dict[str, Any]:
    """Mở Chrome có giao diện; thấy cookie đăng nhập thì lưu session rồi đóng."""
    from playwright.async_api import async_playwright

    TIKTOK_SESSION_PATH.parent.mkdir(parents=True, exist_ok=True)
    log(f"Mở Chrome — đăng nhập TikTok trong cửa sổ vừa mở (tối đa {timeout_s // 60} phút). Nên dùng tài khoản phụ.")
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=False, args=LAUNCH_ARGS)
        try:
            context = await browser.new_context(locale="vi-VN")
            page = await context.new_page()
            await page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=60_000)
            deadline = time.monotonic() + timeout_s
            while time.monotonic() < deadline:
                try:
                    if page.is_closed():
                        raise RuntimeError("page closed")
                    cookies = await context.cookies()
                except Exception:  # noqa: BLE001 — người dùng đóng cửa sổ
                    raise RuntimeError("Cửa sổ đã đóng trước khi đăng nhập xong.") from None
                if has_session_cookie(cookies):
                    await asyncio.sleep(3)  # chờ TikTok ghi đủ cookie phụ
                    username = await _read_username(page)
                    await context.storage_state(path=str(TIKTOK_SESSION_PATH))
                    TIKTOK_META_PATH.write_text(json.dumps({"username": username}, ensure_ascii=False), encoding="utf-8")
                    log(f"Đã đăng nhập{f' @{username}' if username else ''} — lưu session vào data/.")
                    return status()
                await asyncio.sleep(POLL_S)
            raise TimeoutError(f"Quá {timeout_s}s chưa thấy đăng nhập xong.")
        finally:
            if browser.is_connected():
                await browser.close()
