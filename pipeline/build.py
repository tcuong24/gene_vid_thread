"""CLI một lệnh: scrape -> DB -> phân tích -> tts -> timeline.json."""

from __future__ import annotations

import asyncio
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any

import typer
from rich.console import Console
from rich.table import Table

# Cho phép chạy `python pipeline/build.py` từ root
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline import db  # noqa: E402
from pipeline.paths import STATE_PATH, TTS_CACHE_DIR, project_dir  # noqa: E402
from pipeline.analyze import (  # noqa: E402
    AnalysisParams,
    CommentIn,
    analyze,
    render_summary_md,
    to_input_json,
)
from pipeline.scrape import (  # noqa: E402
    extract_shortcode,
    load_manual_input,
    login_and_save,
    save_input,
    scrape_threads,
)
from pipeline.template import load_template  # noqa: E402
from pipeline.timeline import (  # noqa: E402
    Bumper,
    Timeline,
    build_timeline_from_tts,
    load_timeline,
    merge_preserve_manual,
    save_timeline,
    stale_parts,
    total_duration,
    valid_override,
)
from pipeline.tts import (  # noqa: E402
    DEFAULT_COMMENT_VOICE,
    DEFAULT_POST_VOICE,
    require_ffmpeg,
    require_ffprobe,
    synthesize_many,
)
from pipeline.voice import BUMPER_IDS, missing_bumper_audio, synth_parts  # noqa: E402

console = Console()
app = typer.Typer(add_completion=False, help="threads-video pipeline")


@app.command("login")
def cmd_login(
    state: Path = typer.Option(STATE_PATH, "--state"),
) -> None:
    """Mở trình duyệt để đăng nhập Threads và lưu storage_state."""
    asyncio.run(login_and_save(state))


@app.command()
def main(
    url: str = typer.Argument("manual://local", help="URL Threads (bỏ qua nếu --manual)"),
    project_name: str = typer.Argument(..., help="Tên thư mục trong projects/"),
    manual: bool = typer.Option(False, "--manual", help="Dùng input.json có sẵn"),
    post: int = typer.Option(
        None, "--post", help="id bài trong kho (data/threads.db): dựng video từ bài đã cào, không cào lại"
    ),
    max_comments: int = typer.Option(6, "--max-comments"),
    min_likes: int = typer.Option(0, "--min-likes", help="Comment ít like hơn → loại"),
    min_len: int = typer.Option(3, "--min-len", help="Số ký tự tối thiểu sau clean"),
    max_len: int = typer.Option(600, "--max-len", help="Dài hơn (sau clean) → loại"),
    target_duration: float = typer.Option(
        115.0, "--target-duration", help="Ngân sách thời lượng ước tính (giây)"
    ),
    state: Path = typer.Option(STATE_PATH, "--state"),
    post_voice: str = typer.Option(DEFAULT_POST_VOICE, "--post-voice"),
    comment_voice: str = typer.Option(DEFAULT_COMMENT_VOICE, "--comment-voice"),
    gap: float = typer.Option(
        None, "--gap", help="Giây nghỉ giữa đoạn (mặc định 0.4, hoặc gap trong mẫu khi project mới)"
    ),
) -> None:
    """Chạy toàn bộ pipeline tạo timeline.json + mp3 (ghi lịch sử vào data/threads.db)."""
    try:
        require_ffmpeg()
        require_ffprobe()
    except RuntimeError as exc:
        console.print(f"[red]{exc}[/red]")
        raise typer.Exit(code=1) from exc

    pdir = project_dir(project_name)
    pdir.mkdir(parents=True, exist_ok=True)
    if gap is None:
        # Project mới + có mẫu → gap của mẫu; còn lại 0.4 như cũ
        tpl = None if (pdir / "timeline.json").exists() else load_template()
        gap = tpl.gap if tpl is not None and tpl.gap is not None else 0.4
    params = AnalysisParams(
        min_likes=min_likes,
        min_len=min_len,
        max_len=max_len,
        max_comments=max_comments,
        target_duration_s=target_duration,
        gap=gap,
    )

    conn = db.connect()
    project_id = db.ensure_project(conn, project_name)
    run_args = {
        "url": url,
        "manual": manual,
        "post": post,
        **params.model_dump(),
        "post_voice": post_voice,
        "comment_voice": comment_voice,
    }
    run_id = db.start_run(conn, project_id=project_id, kind="build", args=run_args)
    t0 = time.monotonic()
    try:
        merged = _build(
            conn,
            project_name=project_name,
            project_id=project_id,
            url=url,
            manual=manual,
            post_id=post,
            state=state,
            params=params,
            post_voice=post_voice,
            comment_voice=comment_voice,
        )
    except BaseException as exc:
        # typer.Exit đã in lỗi rõ ràng trước đó
        msg = "exit" if isinstance(exc, typer.Exit) else f"{type(exc).__name__}: {exc}"
        db.finish_run(
            conn, run_id, status="failed", error=msg, duration_s=round(time.monotonic() - t0, 2)
        )
        raise
    db.finish_run(
        conn,
        run_id,
        status="ok",
        output_rel=f"projects/{project_name}/timeline.json",
        duration_s=round(time.monotonic() - t0, 2),
    )

    # Summary
    dur = total_duration(merged)
    table = Table(title=f"Project {project_name}")
    table.add_column("Metric")
    table.add_column("Value")
    table.add_row("Segments", str(len(merged.segments)))
    table.add_row("Duration (s)", f"{dur:.2f}")
    table.add_row("Timeline", str(pdir / "timeline.json"))
    table.add_row("Summary", str(pdir / "summary.md"))
    table.add_row("Audio dir", str(pdir / "audio"))
    table.add_row("DB", db.rel(db.DB_PATH))
    console.print(table)
    if dur > 125:
        console.print(
            f"[yellow]Cảnh báo: tổng thời lượng {dur:.1f}s > 125s (mục tiêu ~2 phút).[/yellow]"
        )
    console.print("[green]Xong. Điền meme/sfx/bg/music trong timeline.json rồi mở Remotion Studio.[/green]")


def _load_post_from_db(
    conn: sqlite3.Connection, *, post_id: int, project_name: str
) -> tuple[dict[str, Any], int | None, list[int]]:
    """Bước 1 khi có --post: lấy bài + toàn bộ comment đã cào trong kho (không mở trình duyệt).

    Trả cùng dạng `_scrape_into_db`: (raw, scrape_id gần nhất thành công, comment_ids theo thứ tự raw["comments"]).
    """
    row = conn.execute("SELECT * FROM threads_posts WHERE id = ?", (post_id,)).fetchone()
    if row is None:
        console.print(f"[red]Không có bài {post_id} trong kho.[/red]")
        raise typer.Exit(code=1)
    rows = conn.execute(
        "SELECT id, author, text_raw, likes FROM comments WHERE post_id = ? ORDER BY likes DESC, id", (post_id,)
    ).fetchall()
    scrape = conn.execute(
        "SELECT id FROM scrape_runs WHERE post_id = ? AND status = 'ok' ORDER BY id DESC LIMIT 1", (post_id,)
    ).fetchone()
    db.ensure_project(conn, project_name, post_id=post_id)
    raw: dict[str, Any] = {
        "source_url": row["url"] or f"db://post/{post_id}",
        "post": {"author": row["author"], "text": row["text_raw"], "likes": row["likes"]},
        "comments": [{"author": r["author"], "text": r["text_raw"], "likes": r["likes"]} for r in rows],
        "_reply_count": row["reply_count"],
    }
    console.print(f"[green]Bài #{post_id} trong kho: @{row['author']}, {len(rows)} comment.[/green]")
    return raw, (scrape["id"] if scrape else None), [r["id"] for r in rows]


def _scrape_into_db(
    conn: sqlite3.Connection,
    *,
    project_name: str,
    url: str,
    manual: bool,
    state: Path,
    input_path: Path,
) -> tuple[dict[str, Any], int, list[int]]:
    """Bước 1: scrape (hoặc đọc input.json) → threads_posts + comments.

    Trả (raw, scrape_id, comment_ids theo thứ tự raw["comments"]).
    """
    meta: dict[str, Any] = {}
    debug_rel: str | None = None
    err: str | None = None

    if manual:
        if not input_path.exists():
            console.print(f"[red]--manual nhưng thiếu {input_path}[/red]")
            raise typer.Exit(code=1)
        raw = load_manual_input(input_path)
        console.print(f"[green]Manual input: {input_path}[/green]")
        scrape_id = db.start_scrape(
            conn, url=raw.get("source_url") or url, engine="manual", used_session=False
        )
        status = "ok"
    else:
        console.print(f"[cyan]Scraping {url} ...[/cyan]")
        if not state.exists():
            # Không có session kiểu cũ → dùng session tài khoản đang ok (quản lý ở màn Tự động cào)
            acc = conn.execute(
                "SELECT handle, session_rel FROM accounts WHERE enabled = 1 AND status = 'ok' "
                "ORDER BY COALESCE(last_used_at, '') LIMIT 1"
            ).fetchone()
            if acc is not None:
                state = ROOT / acc["session_rel"]
                console.print(f"[cyan]Dùng session @{acc['handle']}[/cyan]")
        has_state = state.exists()
        scrape_id = db.start_scrape(conn, url=url, engine="playwright", used_session=has_state)
        debug_file = input_path.parent / "debug_payload.json"
        try:
            raw = asyncio.run(
                scrape_threads(
                    url,
                    state_path=state if has_state else None,
                    max_comments=None,  # lấy hết; lọc ở bước phân tích
                    debug_path=debug_file,
                )
            )
            status = "ok"
            meta = raw.get("_scrape") or {}
        except Exception as exc:
            console.print(f"[red]Scrape thất bại: {exc}[/red]")
            err = str(exc)
            debug_rel = db.rel(debug_file) if debug_file.exists() else None
            if not input_path.exists():
                db.finish_scrape(
                    conn, scrape_id, status="failed", debug_dump_rel=debug_rel, error=err
                )
                console.print(
                    "[yellow]Tạo input.json thủ công rồi chạy lại với --manual.[/yellow]"
                )
                raise typer.Exit(code=1) from exc
            console.print("[yellow]Fallback sang input.json có sẵn.[/yellow]")
            raw = load_manual_input(input_path)
            status = "fallback_manual"

    source_url = raw.get("source_url") or url
    post_id = db.upsert_post(
        conn,
        shortcode=extract_shortcode(source_url),
        url=None if source_url.startswith("manual://") else source_url,
        author=raw["post"]["author"],
        text_raw=raw["post"]["text"],
        likes=int(raw["post"].get("likes") or 0),
        reply_count=meta.get("reply_count"),
        scraped=status == "ok" and not manual,
        fallback_post_id=db.find_post_for_project(conn, project_name),
    )
    comment_ids = db.upsert_comments(
        conn, post_id=post_id, scrape_id=scrape_id, comments=raw.get("comments", [])
    )
    db.ensure_project(conn, project_name, post_id=post_id)
    db.finish_scrape(
        conn,
        scrape_id,
        status=status,
        post_id=post_id,
        payload_count=meta.get("payload_count"),
        reply_count_seen=meta.get("reply_count"),
        comments_found=len(raw.get("comments", [])),
        debug_dump_rel=debug_rel,
        error=err,
    )
    raw["_reply_count"] = meta.get("reply_count")
    return raw, scrape_id, comment_ids


def _build(
    conn: sqlite3.Connection,
    *,
    project_name: str,
    project_id: int,
    url: str,
    manual: bool,
    post_id: int | None,
    state: Path,
    params: AnalysisParams,
    post_voice: str,
    comment_voice: str,
) -> Timeline:
    pdir = project_dir(project_name)
    input_path = pdir / "input.json"
    timeline_path = pdir / "timeline.json"
    summary_path = pdir / "summary.md"
    audio_dir = pdir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    # 1) Scrape / manual → DB (toàn bộ comment, chưa lọc)
    if post_id is not None:
        raw, scrape_id, comment_ids = _load_post_from_db(conn, post_id=post_id, project_name=project_name)
    else:
        raw, scrape_id, comment_ids = _scrape_into_db(
            conn,
            project_name=project_name,
            url=url,
            manual=manual,
            state=state,
            input_path=input_path,
        )

    # 2) Phân tích: lọc + lý do → DB; xuất input.json (chỉ selected) + summary.md
    result = analyze(
        raw["post"]["text"],
        [
            CommentIn(author=c["author"], text=c["text"], likes=int(c.get("likes") or 0))
            for c in raw.get("comments", [])
        ],
        params,
    )
    source_url = raw.get("source_url") or url
    post_author = raw["post"]["author"]
    analysis_id = db.save_analysis(
        conn,
        project_id=project_id,
        scrape_run_id=scrape_id,
        result=result,
        comment_ids=comment_ids,
        summary_rel=db.rel(summary_path),
    )
    summary_path.write_text(
        render_summary_md(
            result,
            project=project_name,
            source_url=source_url,
            post_author=post_author,
            reply_count=raw.get("_reply_count"),
            analysis_id=analysis_id,
            created_at=db.now_iso(),
        ),
        encoding="utf-8",
    )
    cleaned = to_input_json(
        result,
        source_url=source_url,
        post_author=post_author,
        post_likes=int(raw["post"].get("likes") or 0),
    )
    save_input(cleaned, input_path)
    console.print(
        f"[cyan]Phân tích #{analysis_id}: chọn {result.count('selected')}, "
        f"giữ {result.count('kept')}, loại {result.count('rejected')} "
        f"(ước tính ~{result.est_total_duration:.0f}s)[/cyan]"
    )

    # 3) TTS
    tts_items: list[dict[str, str]] = [
        {
            "id": "seg_00",
            "kind": "post",
            "text": cleaned["post"]["text"],
            "author": cleaned["post"]["author"],
        }
    ]
    for i, c in enumerate(cleaned["comments"], start=1):
        tts_items.append(
            {
                "id": f"seg_{i:02d}",
                "kind": "comment",
                "text": c["text"],
                "author": c["author"],
            }
        )

    # Lọc text rỗng
    tts_items = [x for x in tts_items if x["text"].strip()]
    if not tts_items:
        console.print("[red]Không còn text sau khi clean.[/red]")
        raise typer.Exit(code=1)

    # Lời/giọng sửa tay ở app (override) còn khớp text gốc → đọc theo lời sửa
    old = load_timeline(timeline_path)
    overrides: dict[str, Any] = {}
    for x in tts_items:
        ov = valid_override(old, x["id"], x["text"])
        if ov is not None:
            overrides[x["id"]] = ov
        elif old is not None and any(s.id == x["id"] and s.override for s in old.segments):
            console.print(f"[yellow]{x['id']}: bỏ lời sửa tay vì comment gốc đã đổi.[/yellow]")

    console.print(f"[cyan]TTS {len(tts_items)} segment(s)...[/cyan]")
    tts_results = asyncio.run(
        synthesize_many(
            [
                {"id": x["id"], "kind": x["kind"], **(
                    {"text": overrides[x["id"]].text, "voice": overrides[x["id"]].voice}
                    if x["id"] in overrides else {"text": x["text"]}
                )}
                for x in tts_items
            ],
            audio_dir=audio_dir,
            cache_dir=TTS_CACHE_DIR,
            post_voice=post_voice,
            comment_voice=comment_voice,
        )
    )
    for r in tts_results:
        db.upsert_tts(
            conn,
            key=r["cache_key"],
            voice=r["voice"],
            text=r["text"],
            audio_rel=db.rel(TTS_CACHE_DIR / f"{r['cache_key']}.mp3"),
            duration=r["duration"],
            words_source=r["words_source"],
        )
    by_id = {r["id"]: r for r in tts_results}

    segments_data = []
    for item in tts_items:
        r = by_id[item["id"]]
        segments_data.append(
            {
                "id": item["id"],
                "kind": item["kind"],
                "author": item["author"],
                "text": r["text"],
                "audio": f"projects/{project_name}/audio/{item['id']}.mp3",
                "duration": r["duration"],
                "words": r["words"],
                "voice": r["voice"],
                "override": overrides.get(item["id"]),
            }
        )

    # 4) Timeline (preserve manual fields)
    new_timeline = build_timeline_from_tts(
        project_name=project_name,
        segments_data=segments_data,
        gap=params.gap,
    )
    if old is None:
        _apply_template(new_timeline)
    merged = merge_preserve_manual(old, new_timeline)

    # Intro/outro: tạo giọng nếu chưa có (hoặc file audio đã mất)
    bumper_ids = [
        i for i in BUMPER_IDS
        if i in stale_parts(merged) or i in missing_bumper_audio(merged, ROOT)
    ]
    if bumper_ids:
        asyncio.run(
            synth_parts(
                merged, project=project_name, ids=bumper_ids, conn=conn,
                log=lambda m: console.print(m, markup=False, highlight=False),
            )
        )
    save_timeline(merged, timeline_path)

    # 5) Đồng bộ timeline → DB (chỉ đọc file, không ghi ngược meme/sfx/bg/music)
    db.sync_timeline(conn, project_name)
    return merged


def _apply_template(timeline: Timeline) -> None:
    """Project mới: lấy bg/music/style/intro/outro từ data/video_template.json (nếu có)."""
    tpl = load_template()
    if tpl is None:
        return
    console.print("[cyan]Áp mẫu cấu hình mặc định (data/video_template.json).[/cyan]")
    if tpl.bg:
        timeline.bg = tpl.bg
    timeline.music = tpl.music
    timeline.style = tpl.style
    for name in BUMPER_IDS:
        b = getattr(tpl, name)
        setattr(timeline, name, Bumper(text=b.text, voice=b.voice, display=b.display) if b else None)


# Cho phép: python pipeline/build.py <url> <project>
if __name__ == "__main__":
    # Typer single-command style: nếu argv có subcommand login thì dùng app,
    # ngược lại gọi main trực tiếp để giữ đúng chữ ký `build.py <url> <project>`.
    if len(sys.argv) > 1 and sys.argv[1] in {"login", "--help", "-h"}:
        app()
    else:
        typer.run(main)
