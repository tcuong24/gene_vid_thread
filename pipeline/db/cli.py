"""CLI: `python -m pipeline.db <lệnh>`."""

from __future__ import annotations

import typer
from rich.console import Console
from rich.table import Table

from pipeline.db.core import DB_PATH, connect, rel
from pipeline.db.repo import add_category, set_project_category
from pipeline.db.sync import scan_assets, sync_timeline


def main() -> None:
    console = Console()
    cli = typer.Typer(add_completion=False, help="SQLite threads-video (data/threads.db)")

    @cli.command("init")
    def cmd_init() -> None:
        """Tạo DB + chạy migration."""
        conn = connect()
        v = conn.execute("PRAGMA user_version").fetchone()[0]
        console.print(f"[green]OK {rel(DB_PATH)} user_version={v}[/green]")

    @cli.command("scan-assets")
    def cmd_scan_assets() -> None:
        """Quét assets/ vào DB + in path dùng được trong timeline.json (thay scripts/list_assets.py)."""
        conn = connect()
        res = scan_assets(conn)
        rows = conn.execute(
            "SELECT kind, rel_path, duration_s, missing FROM assets ORDER BY kind, rel_path"
        ).fetchall()
        if not rows:
            console.print("(chưa có asset — bỏ file vào assets/{bg,meme,sfx,music}/)")
        else:
            console.print("Đường dẫn dùng trong timeline.json (relative từ remotion/public/):")
            t = Table("kind", "path", "giây", "")
            for r in rows:
                dur = f"{r['duration_s']:.1f}" if r["duration_s"] is not None else ""
                t.add_row(r["kind"], r["rel_path"], dur, "[red]MẤT FILE[/red]" if r["missing"] else "")
            console.print(t)
        console.print(f"[green]Asset: {res['found']} file, mới mất: {res['newly_missing']}[/green]")

    @cli.command("sync")
    def cmd_sync(project: str) -> None:
        """Đồng bộ timeline.json (đã chỉnh tay) → segments + asset_usages."""
        res = sync_timeline(connect(), project)
        console.print(f"[green]{project}: {res['segments']} segment, {res['asset_usages']} asset usage[/green]")

    @cli.command("category-add")
    def cmd_category_add(slug: str, name: str, description: str = typer.Option(None, "--desc")) -> None:
        cid = add_category(connect(), slug, name, description)
        console.print(f"[green]Danh mục #{cid} {slug}[/green]")

    @cli.command("category-list")
    def cmd_category_list() -> None:
        t = Table("slug", "name", "posts")
        for r in connect().execute(
            """SELECT c.slug, c.name, COUNT(p.id) AS n FROM categories c
               LEFT JOIN threads_posts p ON p.category_id = c.id GROUP BY c.id ORDER BY c.slug"""
        ):
            t.add_row(r["slug"], r["name"], str(r["n"]))
        console.print(t)

    @cli.command("set-category")
    def cmd_set_category(project: str, slug: str = typer.Argument(None, help="Bỏ trống = bỏ phân loại")) -> None:
        try:
            set_project_category(connect(), project, slug)
        except ValueError as exc:
            console.print(f"[red]{exc}[/red]")
            raise typer.Exit(code=1) from exc
        console.print(f"[green]{project} → {slug or '(chưa phân loại)'}[/green]")

    @cli.command("show")
    def cmd_show(project: str) -> None:
        """Xem nhanh bài, số comment, phân tích active, lần build gần nhất."""
        conn = connect()
        p = conn.execute(
            """SELECT pr.*, tp.author, tp.url, tp.reply_count, c.slug AS category,
                 (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = tp.id) AS n_comments
               FROM projects pr
               LEFT JOIN threads_posts tp ON tp.id = pr.post_id
               LEFT JOIN categories c ON c.id = tp.category_id
               WHERE pr.name = ?""",
            (project,),
        ).fetchone()
        if p is None:
            console.print(f"[red]Không có project '{project}' trong DB[/red]")
            raise typer.Exit(code=1)
        t = Table(title=project, show_header=False)
        t.add_row("Bài", f"@{p['author']} {p['url'] or ''}")
        t.add_row("Danh mục", p["category"] or "(chưa phân loại)")
        t.add_row("Threads báo / đã cào", f"{p['reply_count'] if p['reply_count'] is not None else '?'} / {p['n_comments']}")
        a = conn.execute("SELECT * FROM analysis_runs WHERE id = ?", (p["active_analysis_id"],)).fetchone()
        if a:
            t.add_row(
                "Phân tích active",
                f"#{a['id']}: chọn {a['n_selected']}, giữ {a['n_kept']}, loại {a['n_rejected']} "
                f"(~{a['est_total_duration']:.0f}s)",
            )
        r = conn.execute(
            "SELECT * FROM runs WHERE project_id = ? ORDER BY id DESC LIMIT 1", (p["id"],)
        ).fetchone()
        if r:
            t.add_row("Run gần nhất", f"{r['kind']} {r['status']} {r['started_at']}")
        console.print(t)

    cli()
