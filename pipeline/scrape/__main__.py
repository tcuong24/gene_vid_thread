"""CLI: `python -m pipeline.scrape {scrape|login|run-job}` (tài khoản: `python -m pipeline.scrape.accounts`)."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

import typer
from rich.console import Console

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.paths import STATE_PATH  # noqa: E402
from pipeline.scrape.files import load_manual_input, save_input  # noqa: E402
from pipeline.scrape.post import login_and_save, scrape_threads  # noqa: E402

console = Console()

app = typer.Typer(add_completion=False, help="Cào Threads -> input.json")


@app.command("login")
def cmd_login(
    state: Path = typer.Option(STATE_PATH, "--state"),
) -> None:
    asyncio.run(login_and_save(state))


@app.command("scrape")
def cmd_scrape(
    url: str = typer.Argument(..., help="URL bài Threads"),
    out: Path = typer.Option(..., "--out", help="Đường dẫn input.json"),
    state: Path = typer.Option(STATE_PATH, "--state"),
    max_comments: int = typer.Option(6, "--max-comments"),
    manual: bool = typer.Option(False, "--manual", help="Đọc out nếu đã có sẵn"),
    dump: Path | None = typer.Option(None, "--dump", help="Ghi toàn bộ payload thô ra file (dò cấu trúc)"),
) -> None:
    if manual:
        if not out.exists():
            raise typer.BadParameter(f"--manual nhưng không thấy {out}")
        data = load_manual_input(out)
        console.print(f"[green]Đọc manual {out}[/green]")
    else:
        try:
            data = asyncio.run(
                scrape_threads(
                    url, state_path=state if state.exists() else None, max_comments=max_comments, dump_path=dump
                )
            )
        except Exception as exc:
            console.print(f"[red]Scrape lỗi: {exc}[/red]")
            if out.exists():
                console.print("[yellow]Dùng file input.json có sẵn (fallback).[/yellow]")
                data = load_manual_input(out)
            else:
                raise typer.Exit(code=1) from exc
        save_input(data, out)
    console.print(f"[green]OK -> {out}[/green] post={data['post']['author']} comments={len(data['comments'])}")


@app.command("run-job")
def cmd_run_job(
    job_id: int = typer.Argument(..., help="id trong bảng scrape_jobs"),
    run_id: int = typer.Option(None, "--run-id", help="job_runs đã tạo sẵn (server truyền); bỏ trống = tạo mới"),
) -> None:
    """Chạy một job cào nhiều bài (log từng bài ra stdout)."""
    from pipeline.scrape.runner import main as run_main

    raise typer.Exit(code=run_main(job_id, run_id))


app()
