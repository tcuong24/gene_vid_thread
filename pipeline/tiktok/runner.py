"""Vòng tải: mỗi link một lượt, 3 lớp — (cdn) link MP4 trong dữ liệu trang → (page) <video> trong DOM → (ytdlp).

Kết quả từng link ghi ra data/tiktok_run.json sau mỗi bước để app hiện tiến độ.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import random
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from pipeline.paths import TIKTOK_SESSION_PATH, rel
from pipeline.tiktok import fetch, state
from pipeline.tiktok.fetch import DownloadError, Log
from pipeline.tiktok.session import LAUNCH_ARGS, status

PAGE_TIMEOUT_MS = 60_000
DATA_WAIT_MS = 10_000
REHYDRATION = "script#__UNIVERSAL_DATA_FOR_REHYDRATION__"


def _print(msg: str) -> None:
    print(msg, flush=True)


def sweep_partials(dest_dir: Path) -> None:
    """File .part còn sót do lần trước bị dừng giữa chừng (tiến trình bị kill nên không tự dọn)."""
    if dest_dir.is_dir():
        for p in [*dest_dir.glob("*.mp4.part"), *dest_dir.glob("*.mp3.part")]:
            p.unlink(missing_ok=True)


class Run:
    """Danh sách kết quả của một lượt, ghi ra file mỗi khi đổi."""

    def __init__(self, urls: list[str]) -> None:
        self.rows = [state.new_row(u, fetch.video_id_from_url(u)) for u in urls]
        self.flush()

    def flush(self, finished: bool = False) -> None:
        state.write_run(self.rows, finished=finished)

    def update(self, i: int, **kw: Any) -> None:
        self.rows[i].update(kw)
        self.flush()


async def _read_item(page: Any) -> tuple[dict[str, Any] | None, str]:
    """Đọc dữ liệu video từ trang → (itemStruct, lý do lỗi nếu TikTok báo)."""
    try:
        await page.wait_for_selector(REHYDRATION, state="attached", timeout=DATA_WAIT_MS)
        text = await page.eval_on_selector(REHYDRATION, "e => e.textContent")
        data = json.loads(text)
    except Exception:  # noqa: BLE001 — trang không có dữ liệu (CAPTCHA, chưa tải xong…)
        return None, ""
    return fetch.find_item_struct(data), fetch.video_error(data)


async def _dom_sources(page: Any) -> list[str]:
    try:
        urls = await page.eval_on_selector_all("video, video source", "els => els.map(e => e.currentSrc || e.src).filter(Boolean)")
    except Exception:  # noqa: BLE001
        return []
    return [u for u in dict.fromkeys(urls) if isinstance(u, str) and fetch.host_allowed(u)]  # bỏ blob: và host lạ


async def _try_streams(
    urls: list[str], dest: Path, *, ua: str, cookies: list[dict[str, Any]], run: Run, i: int, log: Log
) -> bool:
    """Thử lần lượt từng link MP4; thành công khi một link tải được file hợp lệ."""
    for n, u in enumerate(urls, 1):
        try:
            await asyncio.to_thread(
                fetch.download_stream, u, dest,
                user_agent=ua, cookies=fetch.cookie_header(cookies, u),
                on_progress=lambda pct: run.update(i, percent=pct),
            )
            return True
        except DownloadError as exc:
            log(f"  link {n}/{len(urls)}: {exc}")
    return False


def _ytdlp(url: str, dest: Path, cookies: list[dict[str, Any]], log: Log) -> bool:
    """Lớp 3: yt-dlp (chỉ khi máy đã cài). Cookie xuất ra file tạm rồi xoá."""
    if importlib.util.find_spec("yt_dlp") is None:
        log("  yt-dlp chưa cài trên máy — bỏ qua lớp 3 (pip install yt-dlp nếu muốn dùng).")
        return False
    with tempfile.TemporaryDirectory(prefix="tt_cookies_") as tmp:
        cookie_file = Path(tmp) / "cookies.txt"
        fetch.write_netscape_cookies(cookies, cookie_file)
        out = dest.with_suffix("")  # yt-dlp tự thêm đuôi
        proc = subprocess.run(
            [sys.executable, "-m", "yt_dlp", "--no-playlist", "--no-warnings", "--cookies", str(cookie_file),
             "--add-header", "Referer:https://www.tiktok.com/", "--merge-output-format", "mp4",
             "-o", f"{out}.%(ext)s", url],
            capture_output=True, text=True, timeout=300, check=False,
        )
    if proc.returncode != 0:
        log(f"  yt-dlp lỗi: {(proc.stderr or proc.stdout).strip().splitlines()[-1:] or ['không rõ']}")
        return False
    produced = dest.with_suffix(".mp4")
    return produced.is_file() and fetch.valid_video_file(produced)


async def _download_one(context: Any, run: Run, i: int, dest_dir: Path, *, audio_dir: Path | None = None, log: Log) -> None:
    url = run.rows[i]["url"]
    run.update(i, status="downloading", percent=3, error="")
    page = await context.new_page()
    try:
        await page.goto(url, wait_until="domcontentloaded", timeout=PAGE_TIMEOUT_MS)
        if "/login" in page.url:
            raise DownloadError("TikTok đẩy về trang đăng nhập — đăng nhập lại")
        item, why = await _read_item(page)
        if item is None and why:
            raise DownloadError(why)
        info = fetch.item_info(item) if item else {"id": fetch.video_id_from_url(page.url), "author": "", "caption": ""}
        vid = info["id"] or run.rows[i]["id"]
        if not vid:
            raise DownloadError("Không xác định được ID video (link không phải trang video?)")
        run.update(i, id=vid, author=info["author"], caption=info["caption"])
        dest = dest_dir / f"{vid}.mp4"
        ua = await page.evaluate("navigator.userAgent")
        cookies = await context.cookies()

        done_layer = ""
        if item and await _try_streams(fetch.play_urls(item), dest, ua=ua, cookies=cookies, run=run, i=i, log=log):
            done_layer = "cdn"
        if not done_layer:
            log(f"Link {i + 1}: lớp 1 không tải được → thử <video> trong trang")
            run.update(i, layer="page")
            if await _try_streams(await _dom_sources(page), dest, ua=ua, cookies=cookies, run=run, i=i, log=log):
                done_layer = "page"
        if not done_layer:
            log(f"Link {i + 1}: lớp 2 không tải được → thử yt-dlp")
            run.update(i, layer="ytdlp")
            if await asyncio.to_thread(_ytdlp, page.url, dest, cookies, log):
                done_layer = "ytdlp"
        if not done_layer:
            raise DownloadError("Cả 3 lớp đều không tải được video")

        run.update(i, status="done", percent=100, layer=done_layer, file=rel(dest), error="")
        log(f"Link {i + 1}/{len(run.rows)}: đã lưu {rel(dest)}")
        if audio_dir is not None:  # tách tiếng: lỗi ở đây không làm hỏng video đã tải
            out = audio_dir / f"{vid}.mp3"
            try:
                # Ưu tiên nhạc gốc đầy đủ (video có thể bị cắt ngắn hơn bản nhạc); không được thì tách từ video
                got_music = False
                if item:
                    urls = fetch.music_urls(item)
                    if urls:
                        got_music = await _try_streams(urls, out, ua=ua, cookies=cookies, run=run, i=i, log=log)
                        # _try_streams cập nhật percent của video → trả về 100 vì video đã xong
                        run.update(i, percent=100)
                        if not got_music:
                            log(f"Link {i + 1}/{len(run.rows)}: không tải được nhạc gốc → tách từ video")
                if got_music:
                    log(f"Link {i + 1}/{len(run.rows)}: đã lưu nhạc gốc {rel(out)}")
                else:
                    await asyncio.to_thread(fetch.extract_audio, dest, out)
                    log(f"Link {i + 1}/{len(run.rows)}: đã tách âm thanh {rel(out)}")
                run.update(i, audio=rel(out), audio_error="")
            except fetch.AudioError as exc:
                run.update(i, audio="", audio_error=str(exc))
                log(f"Link {i + 1}/{len(run.rows)}: không tách được âm thanh — {exc}")
    finally:
        await page.close()


async def run_downloads(urls: list[str], dest: str, *, audio: str = "", headless: bool = True, log: Log = _print) -> int:
    """Tải lần lượt `urls` vào thư mục `dest` (trong assets/); `audio` = music | sfx thì tách thêm mp3. Trả 0 nếu có ≥1 video tải được."""
    from playwright.async_api import async_playwright

    dest_dir = fetch.resolve_dest(dest)
    if not status()["connected"]:
        raise RuntimeError("Chưa đăng nhập TikTok — đăng nhập trước.")
    audio_dir = fetch.audio_dest(audio) if audio else None
    sweep_partials(dest_dir)
    if audio_dir is not None:
        sweep_partials(audio_dir)
    run = Run(urls)
    log(f"{len(urls)} link → {rel(dest_dir)}")
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=headless, args=LAUNCH_ARGS)
            try:
                context = await browser.new_context(locale="vi-VN", storage_state=str(TIKTOK_SESSION_PATH),
                                                    viewport={"width": 1280, "height": 900})
                for i in range(len(urls)):
                    try:
                        await _download_one(context, run, i, dest_dir, audio_dir=audio_dir, log=log)
                    except DownloadError as exc:
                        run.update(i, status="failed", percent=0, error=str(exc))
                        log(f"Link {i + 1}/{len(urls)}: lỗi — {exc}")
                    except Exception as exc:  # noqa: BLE001 — một link lỗi không dừng cả lượt
                        run.update(i, status="failed", percent=0, error=f"{type(exc).__name__}: {exc}")
                        log(f"Link {i + 1}/{len(urls)}: lỗi — {type(exc).__name__}: {exc}")
                    if i < len(urls) - 1:
                        await asyncio.sleep(random.uniform(1.5, 3.0))  # nghỉ giữa các link cho giống người dùng
                # Lưu lại session (TikTok có thể gia hạn cookie)
                await context.storage_state(path=str(TIKTOK_SESSION_PATH))
            finally:
                await browser.close()
    finally:
        # Dừng giữa chừng thì link chưa xong quay về "Chờ tải"
        for r in run.rows:
            if r["status"] == "downloading":
                r.update(status="waiting", percent=0)
        run.flush(finished=True)
    ok = sum(1 for r in run.rows if r["status"] == "done")
    tail = f" {len(urls) - ok} link lỗi." if ok < len(urls) else ""
    log(f"Xong: {ok}/{len(urls)} video.{tail}")
    return 0 if ok else 1


def load_request(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))
