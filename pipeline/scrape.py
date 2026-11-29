"""Cào bài Threads bằng Playwright -> input.json."""

from __future__ import annotations

import asyncio
import json
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import typer
from rich.console import Console

console = Console()

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.paths import DEBUG_DUMP_PATH, STATE_PATH  # noqa: E402


def extract_shortcode(url: str) -> str | None:
    """Lấy shortcode từ URL dạng threads.net/.../post/XXXX."""
    m = re.search(r"/post/([^/?#]+)", url)
    return m.group(1) if m else None


def walk_find_posts(obj: Any, found: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """Duyệt đệ quy JSON tìm object có khóa gợi ý post (user + caption/text)."""
    if found is None:
        found = []
    if isinstance(obj, dict):
        # Heuristic: có user + (caption hoặc text) và thường có code/pk/id
        has_user = "user" in obj and isinstance(obj["user"], dict)
        caption = obj.get("caption") or obj.get("text") or obj.get("body")
        if has_user and caption is not None:
            # Tránh trùng object lồng nhau quá nông
            user = obj["user"]
            if user.get("username") or user.get("full_name"):
                found.append(obj)
        for v in obj.values():
            walk_find_posts(v, found)
    elif isinstance(obj, list):
        for item in obj:
            walk_find_posts(item, found)
    return found


def _caption_text(post: dict[str, Any]) -> str:
    cap = post.get("caption")
    if isinstance(cap, dict):
        return str(cap.get("text") or "")
    if isinstance(cap, str):
        return cap
    return str(post.get("text") or post.get("body") or "")


def _author(post: dict[str, Any]) -> str:
    user = post.get("user") or {}
    return str(user.get("username") or user.get("full_name") or "unknown")


def _likes(post: dict[str, Any]) -> int:
    for key in (
        "like_count",
        "likes",
        "likeCount",
        "realtime_like_count",
    ):
        val = post.get(key)
        if isinstance(val, int):
            return val
        if isinstance(val, dict) and "count" in val:
            try:
                return int(val["count"])
            except (TypeError, ValueError):
                pass
    return 0


def _reply_count(post: dict[str, Any]) -> int | None:
    """Số comment Threads báo trên bài (nằm ở text_post_app_info hoặc ngay trên post)."""
    candidates: list[Any] = []
    info = post.get("text_post_app_info")
    if isinstance(info, dict):
        candidates += [info.get("direct_reply_count"), info.get("reply_count")]
    candidates += [post.get(k) for k in ("direct_reply_count", "reply_count", "replyCount")]
    for val in candidates:
        if isinstance(val, int):
            return val
        if isinstance(val, dict) and "count" in val:
            try:
                return int(val["count"])
            except (TypeError, ValueError):
                pass
    return None


def _post_code(post: dict[str, Any]) -> str | None:
    for key in ("code", "shortcode", "pk", "id"):
        val = post.get(key)
        if isinstance(val, str) and val:
            return val
    return None


def _is_comment_like(obj: dict[str, Any]) -> bool:
    """Comment thường có user + text, không phải bài gốc dài."""
    if "user" not in obj or not isinstance(obj["user"], dict):
        return False
    text = obj.get("text") or obj.get("body")
    if not isinstance(text, str) or not text.strip():
        return False
    # Bài post thường có caption object; comment thường có text string trực tiếp
    if "caption" in obj and isinstance(obj["caption"], dict):
        return False
    return True


def walk_find_comments(obj: Any, found: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    if found is None:
        found = []
    if isinstance(obj, dict):
        if _is_comment_like(obj):
            found.append(obj)
        for v in obj.values():
            walk_find_comments(v, found)
    elif isinstance(obj, list):
        for item in obj:
            walk_find_comments(item, found)
    return found


def normalize_payload(
    payloads: list[Any],
    *,
    shortcode: str | None,
    max_comments: int | None,
) -> dict[str, Any]:
    """max_comments=None → giữ toàn bộ comment (để lưu DB trước khi lọc)."""
    posts: list[dict[str, Any]] = []
    comments_raw: list[dict[str, Any]] = []
    for p in payloads:
        posts.extend(walk_find_posts(p))
        comments_raw.extend(walk_find_comments(p))

    # Dedup posts theo code
    seen_codes: set[str] = set()
    unique_posts: list[dict[str, Any]] = []
    for post in posts:
        code = _post_code(post) or id(post)
        key = str(code)
        if key in seen_codes:
            continue
        seen_codes.add(key)
        unique_posts.append(post)

    chosen: dict[str, Any] | None = None
    if shortcode:
        for post in unique_posts:
            code = _post_code(post)
            if code and shortcode in str(code):
                chosen = post
                break
    if chosen is None and unique_posts:
        chosen = unique_posts[0]

    if chosen is None:
        raise ValueError("Không tìm thấy object post nào trong payload.")

    # Dedup comments theo (author, text)
    seen_c: set[tuple[str, str]] = set()
    comments: list[dict[str, Any]] = []
    post_text = _caption_text(chosen)
    for c in comments_raw:
        author = _author(c)
        text = str(c.get("text") or c.get("body") or "").strip()
        if not text or text == post_text:
            continue
        key = (author, text)
        if key in seen_c:
            continue
        seen_c.add(key)
        comments.append(
            {
                "author": author,
                "text": text,
                "likes": _likes(c),
            }
        )

    comments.sort(key=lambda x: x["likes"], reverse=True)
    if max_comments is not None:
        comments = comments[:max_comments]

    return {
        "source_url": "",
        "post": {
            "author": _author(chosen),
            "text": post_text,
            "likes": _likes(chosen),
        },
        "comments": comments,
        # Khoá "_" là metadata cho DB; save_input bỏ đi để input.json đúng schema
        "_scrape": {"reply_count": _reply_count(chosen), "payload_count": len(payloads)},
    }


async def login_and_save(state_path: Path) -> None:
    from playwright.async_api import async_playwright

    console.print("[cyan]Mở trình duyệt — đăng nhập Threads rồi đóng cửa sổ khi xong.[/cyan]")
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=False)
        context = await browser.new_context(locale="vi-VN")
        page = await context.new_page()
        await page.goto("https://www.threads.net/login", wait_until="domcontentloaded")
        console.print("[yellow]Đăng nhập thủ công. Sau khi vào được feed, quay lại terminal nhấn Enter.[/yellow]")
        await asyncio.get_event_loop().run_in_executor(None, input)
        state_path.parent.mkdir(parents=True, exist_ok=True)
        await context.storage_state(path=str(state_path))
        await browser.close()
    console.print(f"[green]Đã lưu session -> {state_path}[/green]")


async def scrape_threads(
    url: str,
    *,
    state_path: Path | None,
    max_comments: int | None = 6,
    debug_path: Path | None = None,
) -> dict[str, Any]:
    from playwright.async_api import async_playwright

    shortcode = extract_shortcode(url)
    graphql_payloads: list[Any] = []
    script_payloads: list[Any] = []

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        ctx_kwargs: dict[str, Any] = {"locale": "vi-VN"}
        if state_path and state_path.exists():
            ctx_kwargs["storage_state"] = str(state_path)
        context = await browser.new_context(**ctx_kwargs)
        page = await context.new_page()

        async def on_response(response: Any) -> None:
            try:
                req_url = response.url
                if "graphql" not in req_url.lower():
                    return
                ctype = (response.headers or {}).get("content-type", "")
                if "json" not in ctype and "javascript" not in ctype:
                    # Vẫn thử parse
                    pass
                data = await response.json()
                graphql_payloads.append(data)
            except Exception:
                return

        page.on("response", on_response)
        await page.goto(url, wait_until="domcontentloaded", timeout=60_000)
        await page.wait_for_timeout(2000)

        # Cuộn để kích hoạt load comment
        for _ in range(8):
            await page.mouse.wheel(0, 1800)
            await page.wait_for_timeout(800)

        # Đọc script application/json
        scripts = await page.query_selector_all('script[type="application/json"]')
        for el in scripts:
            try:
                raw = await el.inner_text()
                script_payloads.append(json.loads(raw))
            except Exception:
                continue

        # Thử thêm window.__ADDITIONAL_LAYER_BOOTSTRAP__ nếu có
        try:
            boot = await page.evaluate(
                """() => {
                  const keys = Object.keys(window).filter(k =>
                    k.includes('BOOTSTRAP') || k.includes('SCHEDULED') || k.includes('PRELOADED')
                  );
                  const out = {};
                  for (const k of keys) {
                    try { out[k] = window[k]; } catch(e) {}
                  }
                  return out;
                }"""
            )
            if boot:
                script_payloads.append(boot)
        except Exception:
            pass

        await browser.close()

    all_payloads = graphql_payloads + script_payloads
    debug_file = debug_path or DEBUG_DUMP_PATH
    debug_file.parent.mkdir(parents=True, exist_ok=True)

    if not all_payloads:
        debug_file.write_text(
            json.dumps({"error": "empty", "url": url}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        raise RuntimeError(
            f"Không bắt được payload nào. Đã dump {debug_file}. "
            "Thử --login / --state hoặc --manual."
        )

    try:
        result = normalize_payload(
            all_payloads, shortcode=shortcode, max_comments=max_comments
        )
    except Exception as exc:
        debug_file.write_text(
            json.dumps(all_payloads, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
        raise RuntimeError(
            f"Parse thất bại: {exc}. Payload dump tại {debug_file}"
        ) from exc

    if not result["post"]["text"] and not result["comments"]:
        debug_file.write_text(
            json.dumps(all_payloads, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
        raise RuntimeError(
            f"Không lấy được text. Payload dump tại {debug_file}"
        )

    result["source_url"] = url
    return result


def load_manual_input(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    required = ("post", "comments")
    for k in required:
        if k not in data:
            raise ValueError(f"input.json thiếu khóa '{k}'")
    if "author" not in data["post"] or "text" not in data["post"]:
        raise ValueError("post cần author + text")
    return data


def save_input(data: dict[str, Any], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    clean = {k: v for k, v in data.items() if not k.startswith("_")}
    path.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")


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
) -> None:
    if manual:
        if not out.exists():
            raise typer.BadParameter(f"--manual nhưng không thấy {out}")
        data = load_manual_input(out)
        console.print(f"[green]Đọc manual {out}[/green]")
    else:
        try:
            data = asyncio.run(
                scrape_threads(url, state_path=state if state.exists() else None, max_comments=max_comments)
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


if __name__ == "__main__":
    app()
