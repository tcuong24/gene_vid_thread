"""Cào một bài Threads theo URL (tự mở Chromium) — build.py dùng cho `build.py <url> <project>`."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from rich.console import Console

from pipeline.paths import DEBUG_DUMP_PATH
from pipeline.scrape.parse import extract_shortcode, normalize_payload

console = Console()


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
    dump_path: Path | None = None,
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
    if dump_path is not None:
        # Dò cấu trúc payload (vd. chuỗi phần / ảnh): ghi toàn bộ payload thô kể cả khi thành công
        dump_path.parent.mkdir(parents=True, exist_ok=True)
        dump_path.write_text(json.dumps(all_payloads, ensure_ascii=False, default=str), encoding="utf-8")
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
