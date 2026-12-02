"""Tạo giọng lại cho timeline đã có (không cào, không phân tích lại).

    python pipeline/resynth.py <project>                 # mọi phần đang "cần tạo giọng"
    python pipeline/resynth.py <project> --seg seg_03    # chỉ một phần (seg_xx | intro | outro)
    python pipeline/resynth.py <project> --seg seg_03 --fresh   # bỏ qua cache TTS

Server gọi lệnh này cho nút "Tạo giọng" / "Tạo lại giọng" ở màn Cấu hình video.
Ghi `tts_cache` + đồng bộ `segments` trong DB; không ghi `runs` (CHECK kind chưa có 'tts').
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

import typer
from rich.console import Console

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline import db  # noqa: E402
from pipeline.paths import project_dir  # noqa: E402
from pipeline.timeline import load_timeline, save_timeline, stale_parts, total_duration  # noqa: E402
from pipeline.tts import require_ffmpeg, require_ffprobe  # noqa: E402
from pipeline.voice import synth_parts  # noqa: E402

console = Console()


def main(
    project: str = typer.Argument(..., help="Tên thư mục trong projects/"),
    seg: str = typer.Option(None, "--seg", help="Chỉ làm một phần: seg_xx | intro | outro"),
    fresh: bool = typer.Option(False, "--fresh", help="Bỏ qua cache TTS (tạo giọng mới hẳn)"),
) -> None:
    try:
        require_ffmpeg()
        require_ffprobe()
    except RuntimeError as exc:
        console.print(f"[red]{exc}[/red]")
        raise typer.Exit(code=1) from exc

    path = project_dir(project) / "timeline.json"
    timeline = load_timeline(path)
    if timeline is None:
        console.print(f"[red]Chưa có {db.rel(path)} — build trước.[/red]")
        raise typer.Exit(code=1)

    ids = [seg] if seg else None
    if ids is None and not stale_parts(timeline):
        console.print("[green]Không có phần nào cần tạo giọng.[/green]")
        return

    conn = db.connect()
    done: list[str] = []
    try:
        try:
            asyncio.run(
                synth_parts(
                    timeline, project=project, ids=ids, fresh=fresh, conn=conn,
                    log=lambda m: console.print(m, markup=False, highlight=False),
                    done=done,
                )
            )
        except ValueError as exc:
            console.print(f"[red]{exc}[/red]")
            raise typer.Exit(code=1) from exc
        finally:
            # Lỗi giữa chừng: phần đã làm đã ghi đè mp3 → vẫn lưu để timeline khớp audio
            if done:
                save_timeline(timeline, path)
                db.sync_timeline(conn, project)
    finally:
        conn.close()
    console.print(
        f"[green]Xong {len(done)} phần ({', '.join(done)}). Tổng ~{total_duration(timeline):.1f}s.[/green]"
    )


if __name__ == "__main__":
    typer.run(main)
