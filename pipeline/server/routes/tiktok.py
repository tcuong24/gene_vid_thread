"""Tải video TikTok: /api/tiktok/* (đăng nhập, trạng thái, tải theo link, kết quả lượt tải)."""

from __future__ import annotations

import json
import sys
from http import HTTPStatus
from typing import Any

from pipeline.paths import ROOT, TIKTOK_REQUEST_PATH
from pipeline.server.common import ApiError
from pipeline.server.jobs import Job, _running_job, _start_job, _sync_public_cmd
from pipeline.tiktok import fetch, folders, session, state

# Một trình duyệt TikTok một lúc: đăng nhập và tải chung khoá (tránh hai Chrome cùng dùng một session)
TIKTOK_KEY = "tiktok"


def get_status() -> dict[str, Any]:
    busy = _running_job(TIKTOK_KEY)
    return {**session.status(), "job": busy.info() if busy else None}


def active() -> dict[str, Any] | None:
    busy = _running_job(TIKTOK_KEY)
    return busy.info() if busy else None


def start_login() -> Job:
    cmd = [sys.executable, "-m", "pipeline.tiktok", "login"]
    return _start_job(TIKTOK_KEY, "tiktok_login", [(cmd, ROOT)])


def do_logout() -> dict[str, Any]:
    busy = _running_job(TIKTOK_KEY)
    if busy is not None:
        raise ApiError(HTTPStatus.CONFLICT, f"TikTok đang chạy {busy.kind} (job {busy.id}) — dừng trước khi đăng xuất")
    session.logout()
    return get_status()


def _parse_download(body: dict[str, Any]) -> tuple[list[str], str, str, bool]:
    raw = body.get("urls")
    if isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, list) or not all(isinstance(x, str) for x in raw):
        raise ApiError(HTTPStatus.BAD_REQUEST, "`urls` phải là danh sách link")
    urls, bad = fetch.split_links(raw)
    if not urls:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Không có link TikTok hợp lệ (cần link tiktok.com / vm. / vt.tiktok.com)")
    if len(urls) > fetch.MAX_LINKS:
        raise ApiError(HTTPStatus.BAD_REQUEST, f"Tối đa {fetch.MAX_LINKS} link một lượt (đang có {len(urls)})")
    dest = body.get("dest")
    if not isinstance(dest, str):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Thiếu `dest` (thư mục lưu)")
    try:
        fetch.resolve_dest(dest)
    except ValueError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
    audio = body.get("audio") or ""
    if not isinstance(audio, str) or (audio and audio not in fetch.AUDIO_KINDS):
        raise ApiError(HTTPStatus.BAD_REQUEST, f"`audio` phải là {' | '.join(fetch.AUDIO_KINDS)} hoặc để trống")
    if "headless" in body and not isinstance(body["headless"], bool):
        raise ApiError(HTTPStatus.BAD_REQUEST, "`headless` phải là true/false")
    return urls, dest.strip(), audio, bool(body.get("headless", True))


def _mark_interrupted(_job: Job, status: str, _duration: float) -> None:
    """Lượt bị huỷ / chết giữa chừng (tiến trình bị kill, không tự dọn) → đóng kết quả cho app khỏi treo ở 'Đang tải'."""
    data = state.read_run()
    rows = data["rows"]
    for r in rows:
        if r.get("status") == "downloading":
            r.update(status="waiting", percent=0)
    state.write_run(rows, finished=True)


def start_download(body: dict[str, Any]) -> Job:
    urls, dest, audio, headless = _parse_download(body)
    if not session.status()["connected"]:
        raise ApiError(HTTPStatus.CONFLICT, "Chưa đăng nhập TikTok — đăng nhập trước")
    busy = _running_job(TIKTOK_KEY)
    if busy is not None:
        raise ApiError(HTTPStatus.CONFLICT, f"TikTok đang chạy {busy.kind} (job {busy.id})")
    TIKTOK_REQUEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    TIKTOK_REQUEST_PATH.write_text(
        json.dumps({"urls": urls, "dest": dest, "audio": audio, "headless": headless}, ensure_ascii=False),
        encoding="utf-8",
    )
    # Hiện ngay bảng "Chờ tải" trước khi tiến trình con kịp khởi động
    state.write_run([state.new_row(u, fetch.video_id_from_url(u)) for u in urls])
    steps = [
        ([sys.executable, "-m", "pipeline.tiktok", "download", "--request", str(TIKTOK_REQUEST_PATH)], ROOT),
        _sync_public_cmd(),  # Remotion chỉ đọc remotion/public/ → copy asset mới sang (chỉ chạy nếu tải xong ≥1 video)
    ]
    return _start_job(TIKTOK_KEY, "tiktok", steps, _mark_interrupted)


def get_run() -> dict[str, Any]:
    return state.read_run()


def list_folders() -> dict[str, Any]:
    return {"folders": folders.list_folders()}


def edit_folder(body: dict[str, Any]) -> dict[str, Any]:
    """{action: create|rename|delete, path, name?}: thêm / đổi tên / xoá thư mục trong assets/ (rename/delete chỉ khi rỗng)."""
    action, path = body.get("action"), body.get("path")
    if action not in ("create", "rename", "delete") or not isinstance(path, str):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Cần `action` (create|rename|delete) và `path`")
    try:
        if action == "create":
            result = folders.create(path)
        elif action == "rename":
            name = body.get("name")
            if not isinstance(name, str):
                raise ApiError(HTTPStatus.BAD_REQUEST, "Thiếu `name` (tên mới)")
            result = folders.rename(path, name)
        else:
            folders.delete(path)
            result = ""
    except folders.FolderError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
    return {"path": result, "folders": folders.list_folders()}
