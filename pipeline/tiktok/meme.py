"""Tìm meme trên TikTok theo từ khóa (lấy từ Vlipsy), chọn video có độ dài gần số giây cần, tải rồi cắt bằng ffmpeg.

Dùng lại session đăng nhập + đường tải của `runner` / `fetch`. Không đụng `data/tiktok_run.json` (trạng thái của màn TikTok).
Ứng viên ghi ra `data/meme_candidates.json` để xem lại / chọn tay.
"""

from __future__ import annotations

import asyncio
import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any
from urllib.parse import quote

from pipeline.paths import DATA_DIR, TIKTOK_SESSION_PATH, rel
from pipeline.tiktok import fetch, runner
from pipeline.tiktok.fetch import DownloadError, Log
from pipeline.tiktok.session import LAUNCH_ARGS, status

CANDIDATES_PATH = DATA_DIR / "meme_candidates.json"
SEARCH_URL = "https://www.tiktok.com/search/video?q={q}"
VIDEO_HREF_RX = re.compile(r"^https://www\.tiktok\.com/@[^/]+/video/\d+")


def _print(msg: str) -> None:
    print(msg, flush=True)


class _NoRun:
    """Giả `Run` cho `runner._try_streams`: không ghi trạng thái ra file."""

    def update(self, i: int, **kw: Any) -> None:  # noqa: ARG002
        return None


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:60] or "meme"


async def search_links(page: Any, keyword: str, limit: int, log: Log) -> list[str]:
    """Link video ở đầu trang kết quả tìm kiếm (rỗng nếu TikTok chặn / hiện CAPTCHA)."""
    await page.goto(SEARCH_URL.format(q=quote(keyword)), wait_until="domcontentloaded", timeout=runner.PAGE_TIMEOUT_MS)
    if "/login" in page.url:
        raise DownloadError("TikTok đẩy về trang đăng nhập — đăng nhập lại")
    try:
        await page.wait_for_selector('a[href*="/video/"]', timeout=15_000)
    except Exception:  # noqa: BLE001
        log("  không thấy kết quả (có thể TikTok hiện CAPTCHA hoặc chặn tìm kiếm tự động)")
        return []
    await page.wait_for_timeout(1500)
    hrefs = await page.eval_on_selector_all('a[href*="/video/"]', "els => els.map(e => e.href)")
    out: list[str] = []
    for h in hrefs:
        h = h.split("?")[0]
        if VIDEO_HREF_RX.match(h) and h not in out:
            out.append(h)
    return out[:limit]


async def read_candidate(context: Any, url: str) -> dict[str, Any] | None:
    """Mở trang video, đọc id / thời lượng / caption / tác giả."""
    page = await context.new_page()
    try:
        await page.goto(url, wait_until="domcontentloaded", timeout=runner.PAGE_TIMEOUT_MS)
        item, _ = await runner._read_item(page)  # noqa: SLF001
        if not item:
            return None
        info = fetch.item_info(item)
        dur = float((item.get("video") or {}).get("duration") or 0)
        return {"url": url, **info, "duration": dur, "_item": item}
    finally:
        await page.close()


def pick_best(cands: list[dict[str, Any]], seconds: float) -> dict[str, Any] | None:
    """Ưu tiên video dài ≥ số giây cần và gần nhất (cắt bớt được); không có thì lấy video gần nhất."""
    ok = [c for c in cands if c["duration"] > 0]
    if not ok:
        return None
    longer = [c for c in ok if c["duration"] >= seconds - 0.3]
    pool = longer or ok
    return min(pool, key=lambda c: abs(c["duration"] - seconds))


def trim(src: Path, dst: Path, seconds: float, start: float = 0.0) -> None:
    """Cắt `seconds` giây từ mốc `start` (mã hoá lại để cắt chính xác)."""
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg is None:
        raise RuntimeError("Không tìm thấy ffmpeg trong PATH")
    part = dst.with_name(dst.name + ".part.mp4")
    proc = subprocess.run(
        [ffmpeg, "-y", "-v", "error", "-ss", str(start), "-i", str(src), "-t", str(seconds),
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(part)],
        capture_output=True, text=True, timeout=300, check=False,
    )
    if proc.returncode != 0 or not part.is_file():
        part.unlink(missing_ok=True)
        raise RuntimeError(f"ffmpeg lỗi: {(proc.stderr or '').strip().splitlines()[-1:] or proc.returncode}")
    part.replace(dst)


async def fetch_memes(
    items: list[dict[str, Any]], dest: str = "assets/meme/tiktok", *, per_keyword: int = 8,
    headless: bool = True, log: Log = _print,
) -> int:
    """`items` = [{keyword, seconds, name?, start?}]. Trả 0 nếu có ≥1 meme lưu được."""
    from playwright.async_api import async_playwright

    dest_dir = fetch.resolve_dest(dest)
    if not status()["connected"]:
        raise RuntimeError("Chưa đăng nhập TikTok — đăng nhập trước.")
    dest_dir.mkdir(parents=True, exist_ok=True)
    report: list[dict[str, Any]] = []
    saved = 0
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=headless, args=LAUNCH_ARGS)
        try:
            context = await browser.new_context(locale="vi-VN", storage_state=str(TIKTOK_SESSION_PATH),
                                                viewport={"width": 1280, "height": 900})
            search_page = await context.new_page()
            for n, it in enumerate(items, 1):
                kw, secs = str(it["keyword"]), float(it["seconds"])
                name = slugify(str(it.get("name") or kw))
                log(f"[{n}/{len(items)}] «{kw}» cần {secs:g}s")
                row: dict[str, Any] = {"keyword": kw, "seconds": secs, "candidates": [], "file": "", "error": ""}
                report.append(row)
                try:
                    links = await search_links(search_page, kw, per_keyword, log)
                    cands: list[dict[str, Any]] = []
                    for u in links:
                        c = await read_candidate(context, u)
                        if c:
                            cands.append(c)
                        await asyncio.sleep(0.8)
                    row["candidates"] = [{k: v for k, v in c.items() if k != "_item"} for c in cands]
                    log(f"  {len(cands)} ứng viên: " + ", ".join(f"{c['duration']:g}s" for c in cands))
                    best = pick_best(cands, secs)
                    if not best:
                        raise DownloadError("Không có ứng viên nào đọc được")
                    row["chosen"] = best["url"]
                    raw = dest_dir / f"{name}.raw.mp4"
                    ua = await search_page.evaluate("navigator.userAgent")
                    cookies = await context.cookies()
                    ok = await runner._try_streams(  # noqa: SLF001
                        fetch.play_urls(best["_item"]), raw, ua=ua, cookies=cookies, run=_NoRun(), i=0, log=log)
                    if not ok:
                        raise DownloadError("Không tải được video đã chọn")
                    out = dest_dir / f"{name}.mp4"
                    try:
                        await asyncio.to_thread(trim, raw, out, secs, float(it.get("start") or 0))
                    finally:
                        raw.unlink(missing_ok=True)
                    row["file"] = rel(out)
                    saved += 1
                    log(f"  đã lưu {rel(out)} (từ {best['url']}, gốc {best['duration']:g}s)")
                except (DownloadError, RuntimeError) as exc:
                    row["error"] = str(exc)
                    log(f"  lỗi — {exc}")
                CANDIDATES_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
                await asyncio.sleep(1.5)
            await context.storage_state(path=str(TIKTOK_SESSION_PATH))
        finally:
            await browser.close()
    log(f"Xong: {saved}/{len(items)} meme. Ứng viên: {rel(CANDIDATES_PATH)}")
    return 0 if saved else 1
