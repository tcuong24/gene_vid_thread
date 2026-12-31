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
from pipeline.layout import assign_comment_ids, keep_order  # noqa: E402
from pipeline.chat import apply_chats, chat_reserved_seconds, load_chats  # noqa: E402
from pipeline.clean import clean_post_text  # noqa: E402
from pipeline.thread import (  # noqa: E402
    comment_budget_left,
    copy_avatars,
    copy_images,
    existing_images,
    fold_image_only,
    silent_audio,
    thread_reserved_seconds,
)
from pipeline.paths import STATE_PATH, TTS_CACHE_DIR, project_dir  # noqa: E402
from pipeline.analyze import (  # noqa: E402
    estimate_duration,
    AnalysisParams,
    CommentIn,
    analyze,
    render_summary_md,
    to_input_json,
)
from pipeline.scrape.media import save_scraped_media  # noqa: E402
from pipeline.scrape import (  # noqa: E402
    extract_shortcode,
    load_manual_input,
    login_and_save,
    save_input,
    scrape_threads,
)
from pipeline.template import apply_template, load_template  # noqa: E402
from pipeline.timeline import (  # noqa: E402
    DEFAULT_CHAT_GAP,
    Bumper,
    PartInput,
    PostInput,
    parse_thread,
    part_id,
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
    align_words,
    require_ffmpeg,
    fallback_word_timings,
    probe_duration,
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
    draft: bool = typer.Option(
        False, "--draft", help="Chỉ lọc comment + dựng khung timeline, CHƯA tạo giọng (chỉnh ở app rồi 'Tạo giọng')"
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
    if draft and (pdir / "timeline.json").exists():
        # Không bao giờ ghi khung nháp đè lên timeline đã có (sẽ mất audio / chỉnh sửa)
        console.print(f"[yellow]{project_name} đã có timeline.json — giữ nguyên, mở trang cấu hình để sửa.[/yellow]")
        return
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
        "draft": draft,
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
            draft=draft,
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
    rows = db.comment_rows(conn, post_id)
    scrape = conn.execute(
        "SELECT id FROM scrape_runs WHERE post_id = ? AND status = 'ok' ORDER BY id DESC LIMIT 1", (post_id,)
    ).fetchone()
    db.ensure_project(conn, project_name, post_id=post_id)
    raw: dict[str, Any] = {
        "source_url": row["url"] or f"db://post/{post_id}",
        "post": {"author": row["author"], "text": row["text_raw"], "likes": row["likes"]},
        "comments": [{"author": r["author"], "text": r["text_raw"], "likes": r["likes"], "parent": r["parent"]} for r in rows],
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
    if status == "ok" and not manual:
        # Phần tác giả tự nối + ảnh của bài (tải ngay lúc cào, link CDN hết hạn)
        asyncio.run(
            save_scraped_media(
                conn, post_id=post_id, shortcode=meta.get("shortcode") or extract_shortcode(source_url),
                data=raw, log=lambda m: console.print(m, markup=False),
            )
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


def _thread_inputs(
    conn: sqlite3.Connection, raw: dict[str, Any], *, project_name: str, db_post_id: int | None, from_file: bool,
) -> tuple[list[Any], list[PartInput]]:
    """Ảnh bài gốc + phần tự nối cho build. Từ input.json (--manual / fallback) thì lấy nguyên file;
    còn lại đọc DB (bỏ phần người dùng loại) và copy ảnh vào projects/<p>/images/."""
    warn = lambda m: console.print(f"[yellow]{m}[/yellow]", markup=True, highlight=False)  # noqa: E731
    if from_file or db_post_id is None:
        try:
            post = PostInput.model_validate(raw["post"])
            parts = parse_thread(raw.get("thread") or [])
        except ValueError as exc:  # gồm ValidationError của pydantic
            console.print(f"input.json sai: {exc}", style="red", markup=False)
            raise typer.Exit(code=1) from exc
        return list(post.images), [p.model_copy(update={"text": clean_post_text(p.text)}) for p in parts]
    post_images = copy_images(project_name, db.list_media(conn, db_post_id, 1), warn=warn)
    parts = [
        PartInput(idx=p["idx"], text=clean_post_text(p["text"]), likes=p["likes"],
                  images=copy_images(project_name, p["media"], warn=warn))
        for p in db.list_parts(conn, db_post_id)
    ]
    return post_images, parts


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
    draft: bool = False,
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

    # raw từ cào thật có khoá "_scrape"; --manual / fallback đọc input.json thì không
    from_file = post_id is None and "_scrape" not in raw

    # 1b) Chuỗi bài: phần tự nối + ảnh (từ DB, hoặc từ input.json khi --manual / fallback)
    post_images, parts = _thread_inputs(
        conn, raw, project_name=project_name,
        db_post_id=post_id if post_id is not None else db.find_post_for_project(conn, project_name),
        from_file=from_file,
    )
    if parts or post_images:
        console.print(f"[cyan]Chuỗi bài: {len(parts)} phần tự nối, {len(post_images) + sum(len(p.images) for p in parts)} ảnh.[/cyan]")

    # 2) Phân tích: lọc + lý do → DB; xuất input.json (chỉ selected) + summary.md
    picks, fill = db.manual_picks(conn, comment_ids)
    if picks:
        n_inc = sum(1 for pk, _ in picks.values() if pk == "include")
        n_exc = len(picks) - n_inc
        console.print(f"[cyan]Chọn tay: {n_inc} chọn, {n_exc} loại{' (bộ lọc tự thêm phần còn lại)' if fill else ''}.[/cyan]")
    # Ảnh chat trong project: trừ thời lượng ước tính của các tin chat khỏi ngân sách comment
    chats = load_chats(project_name)
    old_tl = load_timeline(timeline_path)
    reserved = chat_reserved_seconds(
        chats, chars_per_sec=params.chars_per_sec,
        chat_gap=old_tl.chat_gap if old_tl is not None and old_tl.chat_gap is not None else DEFAULT_CHAT_GAP,
    )
    if reserved:
        console.print(f"[cyan]Ảnh chat: dành ~{reserved:.0f}s, còn ~{params.target_duration_s - reserved:.0f}s cho comment.[/cyan]")
    thread_s = thread_reserved_seconds(parts, chars_per_sec=params.chars_per_sec, gap=params.gap)
    if thread_s:
        reserved += thread_s
        left = comment_budget_left(params.target_duration_s, reserved=reserved, post_text=raw["post"]["text"],
                                   chars_per_sec=params.chars_per_sec)
        console.print(f"[cyan]Chuỗi bài: dành ~{thread_s:.0f}s cho {len(parts)} phần, còn ~{max(left, 0):.0f}s cho comment.[/cyan]")
        if left <= 0:
            console.print("[yellow]Bài + chuỗi đã vượt thời lượng mục tiêu → không tự chọn thêm comment (comment chọn tay vẫn giữ).[/yellow]")
    result = analyze(
        raw["post"]["text"],
        [
            CommentIn(
                author=c["author"], text=c["text"], likes=int(c.get("likes") or 0),
                pick=picks.get(cid, (None, None))[0], order=picks.get(cid, (None, None))[1],
                parent=c.get("parent"),
            )
            for c, cid in zip(raw.get("comments", []), comment_ids)
        ],
        params,
        fill=fill,
        reserved_s=reserved,
        auto_replies=from_file,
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
    if parts:
        with summary_path.open("a", encoding="utf-8") as f:
            ids = ", ".join(part_id(p.idx) for p in parts)
            f.write(f"\n- Chuỗi bài: {len(parts)} phần tự nối ({ids}), ~{thread_s:.0f}s — luôn giữ, không qua bộ lọc comment.\n")
    cleaned = to_input_json(
        result,
        source_url=source_url,
        post_author=post_author,
        post_likes=int(raw["post"].get("likes") or 0),
    )
    cleaned["post"]["images"] = [i.model_dump() for i in post_images]
    cleaned["thread"] = [p.model_dump() for p in parts]
    save_input(cleaned, input_path)
    console.print(
        f"[cyan]Phân tích #{analysis_id}: chọn {result.count('selected')}, "
        f"giữ {result.count('kept')}, loại {result.count('rejected')} "
        f"(ước tính ~{result.est_total_duration:.0f}s)[/cyan]"
    )

    # 3) TTS
    # input.json giữ nguyên đường dẫn ảnh (để sửa được); timeline chỉ lấy ảnh có file
    img_warn = lambda m: console.print(m, style="yellow", markup=False, highlight=False)  # noqa: E731
    post_images = existing_images(post_images, warn=img_warn)
    parts = [p.model_copy(update={"images": existing_images(p.images, warn=img_warn)}) for p in parts]
    # Phần không có chữ: ảnh gộp vào phần có chữ ngay trước (bài gốc chỉ ảnh → đoạn im lặng)
    post_in, parts_in = fold_image_only(
        PostInput(author=cleaned["post"]["author"], text=cleaned["post"]["text"], images=post_images), parts
    )
    tts_items: list[dict[str, Any]] = [
        {
            "id": "seg_00",
            "kind": "post",
            "text": post_in.text,
            "author": cleaned["post"]["author"],
            "likes": cleaned["post"].get("likes"),
            "part": 1,
            "images": [i.model_dump() for i in post_in.images],
        }
    ]
    for p in parts_in:
        tts_items.append(
            {
                "id": part_id(p.idx),
                "kind": "post",
                "text": p.text,
                "author": cleaned["post"]["author"],
                "likes": p.likes,
                "part": p.idx,
                "images": [i.model_dump() for i in p.images],
            }
        )
    # Id comment gắn với comment (không theo vị trí) → meme / lời sửa / thứ tự xếp tay đi theo đúng comment
    old = load_timeline(timeline_path)
    comment_ids = assign_comment_ids(old, [(c["author"], c["text"]) for c in cleaned["comments"]])
    branch: str | None = None  # đoạn comment gốc gần nhất: các trả lời lồng ngay sau nó thuộc nhánh này
    for cid, c in zip(comment_ids, cleaned["comments"]):
        is_reply = bool(c.get("reply")) and branch is not None
        if not is_reply:
            branch = cid
        tts_items.append(
            {
                "id": cid,
                "kind": "comment",
                "text": c["text"],
                "author": c["author"],
                "likes": c.get("likes"),
                "reply_to": branch if is_reply else None,
            }
        )

    # Lọc text rỗng
    tts_items = [x for x in tts_items if x["text"].strip() or x.get("images")]
    if not tts_items:
        console.print("[red]Không còn text sau khi clean.[/red]")
        raise typer.Exit(code=1)

    # Lời/giọng sửa tay ở app (override) còn khớp text gốc → đọc theo lời sửa
    overrides: dict[str, Any] = {}
    for x in tts_items:
        ov = valid_override(old, x["id"], x["text"])
        if ov is not None:
            overrides[x["id"]] = ov
        elif old is not None and any(s.id == x["id"] and s.override for s in old.segments):
            console.print(f"[yellow]{x['id']}: bỏ lời sửa tay vì comment gốc đã đổi.[/yellow]")

    # Avatar theo tên tài khoản (bảng avatars, có từ lượt cào); ai chưa có thì thẻ vẽ hình người mặc định
    avatars = copy_avatars(project_name, db.avatar_paths(conn, {x["author"] for x in tts_items}))
    for x in tts_items:
        x["avatar"] = avatars.get(x["author"])

    if draft:
        return _save_draft(
            conn, project_name=project_name, items=tts_items, params=params,
            post_voice=post_voice, comment_voice=comment_voice, timeline_path=timeline_path,
        )

    silent = [x for x in tts_items if not x["text"].strip()]
    console.print(f"[cyan]TTS {len(tts_items) - len(silent)} segment(s)...[/cyan]")
    tts_results = asyncio.run(
        synthesize_many(
            [
                {"id": x["id"], "kind": x["kind"], **(
                    {"text": overrides[x["id"]].speech or overrides[x["id"]].text, "voice": overrides[x["id"]].voice}
                    if x["id"] in overrides else {"text": x["text"]}
                )}
                for x in tts_items if x["text"].strip()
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
    for x in silent:
        by_id[x["id"]] = _silent_result(audio_dir / f"{x['id']}.mp3")

    segments_data = []
    for item in tts_items:
        r = by_id[item["id"]]
        # Chữ hiện = lời sửa (hoặc text gốc); giọng có thể đọc lời riêng (`speech`)
        ov = overrides.get(item["id"]) if item["text"].strip() else None
        shown = ov.text if ov is not None else r["text"]
        speech = ov.speech if ov is not None else None
        segments_data.append(
            {
                "id": item["id"],
                "kind": item["kind"],
                "author": item["author"],
                "text": shown,
                "speech": speech,
                "audio": f"projects/{project_name}/audio/{item['id']}.mp3",
                "duration": r["duration"],
                "words": align_words(shown, speech, r["words"]),
                "voice": r["voice"],
                "override": overrides.get(item["id"]),
                "likes": item.get("likes"),
                "part": item.get("part"),
                "images": item.get("images") or [],
                "avatar": item["avatar"],
                "reply_to": item.get("reply_to"),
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
    if old is not None and old.arranged:
        # Đã xếp tay ở tab Đoạn & giọng → giữ thứ tự cũ (khối tự thêm + ảnh chat đứng yên, comment mới vào cuối)
        merged = keep_order(old, merged, warn=lambda m: console.print(f"[yellow]{m}[/yellow]", markup=True, highlight=False))
    merged = _with_chats(merged, old, project_name)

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


def _save_draft(
    conn: sqlite3.Connection,
    *,
    project_name: str,
    items: list[dict[str, Any]],
    params: AnalysisParams,
    post_voice: str,
    comment_voice: str,
    timeline_path: Path,
) -> Timeline:
    """Khung timeline CHƯA có giọng: audio "" + thời lượng ước tính; app "Tạo giọng" (resynth) điền sau."""
    segments_data = []
    for item in items:
        if not item["text"].strip():
            # Bài gốc chỉ ảnh: đoạn im lặng có sẵn file (không cần "Tạo giọng")
            r = _silent_result(project_dir(project_name) / "audio" / f"{item['id']}.mp3")
            segments_data.append({**item, "audio": f"projects/{project_name}/audio/{item['id']}.mp3",
                                  "duration": r["duration"], "words": [], "voice": None})
            continue
        duration = max(1.0, estimate_duration(item["text"], params.chars_per_sec))
        segments_data.append(
            {
                **item,
                "audio": "",
                "duration": duration,
                "words": fallback_word_timings(item["text"], duration),
                "voice": post_voice if item["kind"] == "post" else comment_voice,
            }
        )
    timeline = build_timeline_from_tts(project_name=project_name, segments_data=segments_data, gap=params.gap)
    _apply_template(timeline)
    timeline = _with_chats(timeline, None, project_name)
    save_timeline(timeline, timeline_path)
    db.sync_timeline(conn, project_name)
    console.print(f"[green]Đã dựng khung {len(segments_data)} đoạn — chưa tạo giọng.[/green]")
    return timeline


def _silent_result(path: Path) -> dict[str, Any]:
    """Đoạn im lặng (bài gốc chỉ có ảnh): mp3 lặng 2s, không lời."""
    silent_audio(path)
    return {"text": "", "duration": probe_duration(path), "words": [], "voice": None}


def _with_chats(timeline: Timeline, old: Timeline | None, project_name: str) -> Timeline:
    """Chèn lại đoạn ảnh chat (chats.json) vào timeline vừa build, giữ audio/meme/sfx/override theo id."""
    if old is not None and not timeline.arranged:  # đã xếp tay: đoạn chat cũ đã nằm sẵn đúng chỗ (keep_order)
        timeline.segments += [s for s in old.segments if s.kind == "chat"]
    return apply_chats(
        timeline, load_chats(project_name), project_name,
        warn=lambda m: console.print(f"[yellow]{m}[/yellow]", markup=True, highlight=False),
    )


def _apply_template(timeline: Timeline) -> None:
    """Project mới: lấy bg/music/style/intro/outro từ data/video_template.json (nếu có)."""
    apply_template(timeline, log=lambda m: console.print(f"[cyan]{m}[/cyan]"))


# Cho phép: python pipeline/build.py <url> <project>
if __name__ == "__main__":
    # Typer single-command style: nếu argv có subcommand login thì dùng app,
    # ngược lại gọi main trực tiếp để giữ đúng chữ ký `build.py <url> <project>`.
    if len(sys.argv) > 1 and sys.argv[1] in {"login", "--help", "-h"}:
        app()
    else:
        typer.run(main)
