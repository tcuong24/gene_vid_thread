"""CLI: python -m pipeline.tiktok {login|status|logout|download}. Server API gọi đúng các lệnh này làm tiến trình con."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import typer  # noqa: E402
from rich.console import Console  # noqa: E402

from pipeline.paths import TIKTOK_REQUEST_PATH  # noqa: E402
from pipeline.tiktok import fetch, runner, session  # noqa: E402

console = Console()
cli = typer.Typer(add_completion=False, help="Tải video TikTok từ link")


def _fail(exc: Exception) -> None:
    console.print(f"[red]{exc}[/red]")
    raise typer.Exit(code=1) from exc


@cli.command("login")
def cmd_login(timeout: int = typer.Option(session.LOGIN_TIMEOUT_S, "--timeout")) -> None:
    """Mở Chrome để đăng nhập TikTok và lưu session."""
    try:
        s = asyncio.run(session.login(timeout_s=timeout))
    except (RuntimeError, TimeoutError) as exc:
        _fail(exc)
    name = f" @{s['username']}" if s["username"] else ""
    console.print(f"[green]Đã đăng nhập{name}[/green]")


@cli.command("status")
def cmd_status() -> None:
    s = session.status()
    name = f" @{s['username']}" if s["username"] else ""
    console.print(("Đã đăng nhập" if s["connected"] else "Chưa đăng nhập") + name)


@cli.command("logout")
def cmd_logout() -> None:
    session.logout()
    console.print("Đã xoá session TikTok.")


@cli.command("download")
def cmd_download(
    request: Path = typer.Option(TIKTOK_REQUEST_PATH, "--request", help="JSON {urls, dest, audio, headless}"),
) -> None:
    """Tải các link trong file yêu cầu (server ghi data/tiktok_request.json rồi gọi lệnh này)."""
    try:
        req = runner.load_request(request)
        urls, bad = fetch.split_links(list(req.get("urls") or []))
        if bad:
            console.print(f"[yellow]Bỏ {len(bad)} link không phải tiktok.com[/yellow]")
        if not urls:
            raise ValueError("Không có link TikTok hợp lệ")
        code = asyncio.run(runner.run_downloads(
            urls, str(req.get("dest") or ""), audio=str(req.get("audio") or ""),
            headless=bool(req.get("headless", True)),
        ))
    except (OSError, ValueError, RuntimeError) as exc:
        _fail(exc)
    raise typer.Exit(code=code)


@cli.command("meme")
def cmd_meme(
    items: Path = typer.Argument(..., help="JSON [{keyword, seconds, name?, start?}]"),
    dest: str = typer.Option("assets/meme/tiktok", "--dest", help="Thư mục lưu (trong assets/)"),
    limit: int = typer.Option(8, "--limit", help="Số kết quả tìm kiếm xét cho mỗi từ khóa"),
    headed: bool = typer.Option(False, "--headed", help="Hiện cửa sổ trình duyệt (để xử lý CAPTCHA)"),
) -> None:
    """Tìm meme theo từ khóa trên TikTok, tải video có độ dài gần nhất rồi cắt đúng số giây."""
    from pipeline.tiktok import meme

    try:
        data = json.loads(items.read_text(encoding="utf-8"))
        code = asyncio.run(meme.fetch_memes(data, dest, per_keyword=limit, headless=not headed))
    except (OSError, ValueError, RuntimeError, KeyError) as exc:
        _fail(exc)
    raise typer.Exit(code=code)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
        sys.stderr.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    cli()
