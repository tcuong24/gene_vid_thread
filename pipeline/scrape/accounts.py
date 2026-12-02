"""Quản lý tài khoản Threads để cào: đăng nhập (Chrome có giao diện), kiểm tra session, xoá.

Mỗi tài khoản một file session Playwright `data/sessions/<handle>.json`; trạng thái ở bảng `accounts`.
CLI: `python -m pipeline.scrape.accounts {list|add|login|check|remove|import-legacy}`.
"""

from __future__ import annotations

import asyncio
import shutil
import sys
import time
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.db import connect  # noqa: E402
from pipeline.db.accounts import (  # noqa: E402
    add_account,
    delete_account,
    get_account,
    list_accounts,
    normalize_handle,
    set_account_status,
)
from pipeline.paths import STATE_PATH  # noqa: E402
from pipeline.scrape.browser import THREADS_BASE, _has_session_cookie, classify_url  # noqa: E402

# Trang chỉ xem được khi đã đăng nhập; chưa đăng nhập sẽ bị đẩy về /login
LOGIN_PROBE_URL = f"{THREADS_BASE}/activity"
LOGIN_TIMEOUT_S = 300
POLL_S = 2.0

Log = Callable[[str], None]


def _print(msg: str) -> None:
    print(msg, flush=True)


def session_path(account: dict[str, Any]) -> Path:
    return ROOT / account["session_rel"]






async def login(handle: str, *, timeout_s: int = LOGIN_TIMEOUT_S, log: Log = _print) -> dict[str, Any]:
    """Mở Chrome có giao diện để người dùng tự đăng nhập; thấy cookie `sessionid` thì lưu session."""
    from playwright.async_api import async_playwright

    conn = connect()
    acc = get_account(conn, handle)
    if acc is None:
        raise ValueError(f"Chưa có tài khoản @{normalize_handle(handle)} — thêm trước.")
    path = session_path(acc)
    path.parent.mkdir(parents=True, exist_ok=True)

    log(f"Mở Chrome — đăng nhập Threads bằng @{acc['handle']} trong cửa sổ vừa mở (tối đa {timeout_s // 60} phút).")
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=False)
        try:
            context = await browser.new_context(locale="vi-VN")
            page = await context.new_page()
            await page.goto(f"{THREADS_BASE}/login", wait_until="domcontentloaded", timeout=60_000)
            deadline = time.monotonic() + timeout_s
            while time.monotonic() < deadline:
                try:
                    if page.is_closed():
                        raise RuntimeError("page closed")
                    cookies = await context.cookies()
                except Exception:  # noqa: BLE001 — người dùng đóng cửa sổ / trình duyệt
                    set_account_status(conn, acc["handle"], acc["status"], error="Đóng cửa sổ trước khi đăng nhập xong", checked=False)
                    raise RuntimeError("Cửa sổ đã đóng trước khi đăng nhập xong.") from None
                if _has_session_cookie(cookies):
                    # Chờ thêm để Threads ghi đủ cookie phụ (csrftoken, ds_user_id…)
                    await asyncio.sleep(3)
                    await context.storage_state(path=str(path))
                    log(f"Đã đăng nhập — lưu session vào {acc['session_rel']}.")
                    return set_account_status(conn, acc["handle"], "ok")
                await asyncio.sleep(POLL_S)
            set_account_status(conn, acc["handle"], acc["status"], error="Hết thời gian chờ đăng nhập", checked=False)
            raise TimeoutError(f"Quá {timeout_s}s chưa thấy đăng nhập xong.")
        finally:
            if browser.is_connected():
                await browser.close()


async def check(handle: str, *, log: Log = _print) -> dict[str, Any]:
    """Mở trang cần đăng nhập bằng session đã lưu (Chrome ẩn) → cập nhật trạng thái ok / expired / blocked."""
    from playwright.async_api import async_playwright

    conn = connect()
    acc = get_account(conn, handle)
    if acc is None:
        raise ValueError(f"Chưa có tài khoản @{normalize_handle(handle)}.")
    path = session_path(acc)
    if not path.is_file():
        # Chưa từng đăng nhập thì vẫn là 'new'; từng có session mà mất file → coi như hết hạn
        status = "new" if acc["status"] == "new" else "expired"
        log(f"@{acc['handle']}: không thấy file session {acc['session_rel']} → {status}.")
        return set_account_status(conn, acc["handle"], status, error="Thiếu file session")

    log(f"Kiểm tra session @{acc['handle']} …")
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            try:
                context = await browser.new_context(locale="vi-VN", storage_state=str(path))
                page = await context.new_page()
                await page.goto(LOGIN_PROBE_URL, wait_until="domcontentloaded", timeout=60_000)
                await page.wait_for_timeout(2500)  # chờ redirect phía client (nếu có)
                url = page.url
                cookies = await context.cookies()
            finally:
                await browser.close()
    except Exception as exc:  # noqa: BLE001 — lỗi mạng: giữ trạng thái cũ, ghi lỗi
        log(f"@{acc['handle']}: không kiểm tra được ({exc}). Giữ trạng thái {acc['status']}.")
        return set_account_status(conn, acc["handle"], acc["status"], error=f"Lỗi kiểm tra: {exc}")

    # Chưa đăng nhập: Threads đẩy /activity về trang chủ (hoặc /login) và xoá cookie sessionid
    stayed = urlparse(url).path.rstrip("/").endswith("/activity")
    status = classify_url(url) or ("ok" if stayed and _has_session_cookie(cookies) else "expired")
    error = None if status == "ok" else f"Mở {LOGIN_PROBE_URL} → {url}"
    log(f"@{acc['handle']}: {status} ({url}).")
    return set_account_status(conn, acc["handle"], status, error=error)


def remove(handle: str, *, keep_session: bool = False) -> dict[str, Any]:
    """Xoá tài khoản khỏi DB; mặc định xoá luôn file session của nó (không đụng file khác)."""
    conn = connect()
    acc = delete_account(conn, handle)
    path = session_path(acc)
    if not keep_session and path.is_file():
        path.unlink()
    return acc


def import_legacy(handle: str) -> dict[str, Any]:
    """Chuyển session cũ `data/threads_state.json` thành session của @handle (copy, giữ file cũ)."""
    if not STATE_PATH.is_file():
        raise FileNotFoundError(f"Không thấy session cũ {STATE_PATH}")
    conn = connect()
    acc = get_account(conn, handle) or add_account(conn, handle)
    dest = session_path(acc)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(STATE_PATH, dest)
    return set_account_status(conn, acc["handle"], "new", error="Nhập từ session cũ — chạy check", checked=False)


# --- CLI ---

if __name__ == "__main__":
    import typer
    from rich.console import Console
    from rich.table import Table

    console = Console()
    cli = typer.Typer(add_completion=False, help="Tài khoản Threads dùng để cào")

    def _fail(exc: Exception) -> None:
        console.print(f"[red]{exc}[/red]")
        raise typer.Exit(code=1) from exc

    @cli.command("list")
    def cmd_list() -> None:
        t = Table("handle", "status", "bật", "kiểm tra lúc", "dùng lúc", "lỗi")
        for a in list_accounts(connect()):
            t.add_row(f"@{a['handle']}", a["status"], "✓" if a["enabled"] else "", a["last_checked_at"] or "",
                      a["last_used_at"] or "", a["last_error"] or "")
        console.print(t)

    @cli.command("add")
    def cmd_add(handle: str) -> None:
        try:
            a = add_account(connect(), handle)
        except ValueError as exc:
            _fail(exc)
        console.print(f"[green]Đã thêm @{a['handle']} — chạy `login {a['handle']}` để đăng nhập.[/green]")

    @cli.command("login")
    def cmd_login(handle: str, timeout: int = typer.Option(LOGIN_TIMEOUT_S, "--timeout")) -> None:
        try:
            a = asyncio.run(login(handle, timeout_s=timeout))
        except (ValueError, RuntimeError, TimeoutError) as exc:
            _fail(exc)
        console.print(f"[green]@{a['handle']}: {a['status']}[/green]")

    @cli.command("check")
    def cmd_check(handle: str) -> None:
        try:
            a = asyncio.run(check(handle))
        except ValueError as exc:
            _fail(exc)
        color = "green" if a["status"] == "ok" else "yellow"
        console.print(f"[{color}]@{a['handle']}: {a['status']}[/{color}]")

    @cli.command("remove")
    def cmd_remove(handle: str, keep_session: bool = typer.Option(False, "--keep-session")) -> None:
        try:
            a = remove(handle, keep_session=keep_session)
        except ValueError as exc:
            _fail(exc)
        console.print(f"[green]Đã xoá @{a['handle']}{' (giữ file session)' if keep_session else ''}.[/green]")

    @cli.command("import-legacy")
    def cmd_import_legacy(handle: str) -> None:
        try:
            a = import_legacy(handle)
        except (ValueError, FileNotFoundError) as exc:
            _fail(exc)
        console.print(f"[green]Đã nhập session cũ cho @{a['handle']} — chạy `check {a['handle']}`.[/green]")

    cli()
