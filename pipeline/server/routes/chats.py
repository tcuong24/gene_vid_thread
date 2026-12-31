"""Ảnh chat trong project: tạo project trống, tải ảnh (job `ocr`), sửa bong bóng, OCR lại, đổi ảnh, xoá vào thùng rác.

Đường nhẹ (không chạy build.py): sửa xong → `chat.apply_project` dựng lại đoạn `kind: "chat"` trong timeline.json.
OCR chạy trong venv riêng (`pipeline/ocr.py`); chưa dựng → 409 kèm lệnh `python -m pipeline.ocr setup`.
"""

from __future__ import annotations

import json
import re
import sys
import time
from http import HTTPStatus
from pathlib import Path
from typing import Any

from pipeline import chat as chatmod
from pipeline import db, ocr
from pipeline.paths import CHAT_TRASH_DIR, ROOT, project_dir, rel
from pipeline.server.common import ApiError
from pipeline.server.jobs import Job, _jobs_lock, _running_job, _start_job, _sync_public_cmd, inline_job
from pipeline.server.routes.projectmgr import _existing, _free, _info, _sync_public_soft
from pipeline.server.routes.projects import PROJECT_RE, VOICE_RE, _check_project, _timeline_response

MAX_IMAGE = 20 * 1024 * 1024
CHUNK = 1024 * 1024
EXTS = {"png", "jpg", "jpeg", "webp"}
# chat<k> = ngay sau ảnh đó; text_NN / img_NN = sau khối tự thêm (tab Đoạn & giọng, đã xếp tay)
AFTER_RE = re.compile(r"^(start|end|seg_\d{2,}|text_\d{2,}|img_\d{2,}|chat\d{1,4})$")
IMAGE_NAME_RE = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_.-]{0,120}\.(?:png|jpg|jpeg|webp)")
UP_RE = re.compile(r"up_(\d{1,6})")
CHAT_ID_RE = re.compile(r"^chat\d{1,4}$")


def _bad(msg: str, status: HTTPStatus = HTTPStatus.BAD_REQUEST) -> ApiError:
    return ApiError(status, msg)


def _image_kind(head: bytes) -> str | None:
    """Định dạng ảnh theo byte đầu file (stdlib, không cần Pillow ở venv chính)."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    return None


def _not_busy(project: str) -> None:
    with _jobs_lock:
        busy = _running_job(project)
    if busy is not None:
        raise _bad(f"{project} đang chạy {busy.kind} (job {busy.id})", HTTPStatus.CONFLICT)


def _require_ocr() -> None:
    if not ocr.available():
        raise _bad(ocr.NOT_READY, HTTPStatus.CONFLICT)


def _chat_or_404(project: str, chat_id: str) -> tuple[chatmod.ChatsFile, chatmod.ChatImage]:
    if not CHAT_ID_RE.match(chat_id):
        raise _bad(f"id ảnh không hợp lệ: {chat_id!r}")
    data = chatmod.load_chats(project)
    for c in data.chats:
        if c.id == chat_id:
            return data, c
    raise _bad(f"Không có ảnh {chat_id} trong {project}", HTTPStatus.NOT_FOUND)


def _read_image(handler: Any, qs: dict[str, list[str]]) -> tuple[bytes, str]:
    """Đọc body ảnh (bytes thô). Kiểm đuôi/độ lớn TRƯỚC khi đọc; lỗi → ApiError (route đóng kết nối)."""
    ext = (qs.get("ext") or [""])[0].lower().lstrip(".")
    if ext not in EXTS:
        raise _bad("ext phải là png, jpg, jpeg hoặc webp")
    length = int(handler.headers.get("Content-Length") or 0)
    if length <= 0:
        raise _bad("Thiếu nội dung ảnh (Content-Length)", HTTPStatus.LENGTH_REQUIRED)
    if length > MAX_IMAGE:
        raise _bad(f"Ảnh quá lớn (tối đa {MAX_IMAGE // 1024 // 1024} MB)", HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
    chunks: list[bytes] = []
    left = length
    while left > 0:
        buf = handler.rfile.read(min(CHUNK, left))
        if not buf:
            raise _bad("Upload bị ngắt giữa chừng")
        chunks.append(buf)
        left -= len(buf)
    data = b"".join(chunks)
    kind = _image_kind(data[:16])
    if kind is None:
        raise _bad("Không phải ảnh (chỉ nhận png, jpg, webp)")
    return data, kind  # đuôi lưu theo nội dung thật (gửi ext=jpg mà là png → .png)


def _ocr_job(project: str, args: list[str]) -> Job:
    cmd = [sys.executable, "-m", "pipeline.ocr", *args]
    return _start_job(project, "ocr", [(cmd, ROOT), _sync_public_cmd()])


# ---------- routes ----------


def create_project(body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/projects {name}: project trống (chỉ ảnh chat) → 201 {name, ...thẻ project}."""
    name = body.get("name")
    if not isinstance(name, str) or not PROJECT_RE.match(name.strip()):
        raise _bad("Tên project chỉ gồm chữ không dấu, số, '_' hoặc '-' (tối đa 64 ký tự)")
    name = name.strip()
    conn = db.connect()
    try:
        with inline_job(name, "create"):
            _free(name, conn)
            try:
                chatmod.create_empty_project(name)
            except FileExistsError as exc:
                raise _bad(str(exc), HTTPStatus.CONFLICT) from exc
            except ValueError as exc:
                raise _bad(str(exc)) from exc
    finally:
        conn.close()
    return _info(name, _sync_public_soft())


def get_chats(project: str) -> dict[str, Any]:
    """GET /api/projects/<p>/chats → nội dung chats.json (rỗng nếu chưa có ảnh) + ocr_ready."""
    _existing(project)
    out = json.loads(chatmod.load_chats(project).model_dump_json())
    out["ocr_ready"] = ocr.available()
    return out


def upload_chat(handler: Any, project: str, qs: dict[str, list[str]]) -> dict[str, Any]:
    try:
        return _upload(handler, project, qs)
    except ApiError:
        handler.close_connection = True  # body có thể chưa đọc hết → không dùng lại kết nối keep-alive
        raise


def _project_image(project: str, file: str) -> tuple[bytes, str]:
    """Ảnh đã có trong `projects/<p>/images/` (ảnh bài / ảnh tải lên) → (bytes, đuôi theo nội dung)."""
    name = file.removeprefix(f"projects/{project}/images/")
    if name == file or not IMAGE_NAME_RE.fullmatch(name):
        raise _bad(f"Ảnh phải nằm trong projects/{project}/images/")
    path = project_dir(project) / "images" / name
    if not path.is_file():
        raise _bad(f"Không thấy ảnh {file}", HTTPStatus.NOT_FOUND)
    data = path.read_bytes()
    kind = _image_kind(data[:16])
    if kind is None:
        raise _bad("Không phải ảnh (chỉ nhận png, jpg, webp)")
    return data, kind


def _upload(handler: Any, project: str, qs: dict[str, list[str]]) -> dict[str, Any]:
    """POST /api/projects/<p>/chats?ext=&after= (body = bytes ảnh) → 202 job `ocr` (`pipeline.ocr run`).

    `?from=projects/<p>/images/<file>` thay cho body: đọc từng tin của ảnh đã có (ảnh bài → "Đọc từng tin nhắn").
    """
    _existing(_check_project(project))
    _require_ocr()
    after = (qs.get("after") or ["end"])[0]
    if not AFTER_RE.match(after):
        raise _bad("after phải là start, end, seg_NN, text_NN, img_NN hoặc chat<k>")
    _not_busy(project)
    src = (qs.get("from") or [""])[0]
    data, ext = _project_image(project, src) if src else _read_image(handler, qs)
    cdir = project_dir(project) / "chats"
    with inline_job(project, "upload"):
        chats = chatmod.load_chats(project)
        k = max([chats.last_k, *(int(c.id[4:]) for c in chats.chats if CHAT_ID_RE.match(c.id))]) + 1
        while any(cdir.glob(f"chat{k}.*")):  # ảnh tải lên lần trước mà OCR lỗi
            k += 1
        chat_id = f"chat{k}"
        cdir.mkdir(parents=True, exist_ok=True)
        dest = cdir / f"{chat_id}.{ext}"
        dest.write_bytes(data)
    job = _ocr_job(project, ["run", project, str(dest), "--after", after])
    return {**job.info(), "chat_id": chat_id}


def _parse_put(body: dict[str, Any], c: chatmod.ChatImage) -> dict[str, Any]:
    unknown = set(body) - {"after", "voice_left", "voice_right", "bubbles"}
    if unknown:
        raise _bad(f"Khoá không hợp lệ: {', '.join(sorted(unknown))}")
    upd: dict[str, Any] = {}
    if "after" in body:
        if not isinstance(body["after"], str) or not AFTER_RE.match(body["after"]):
            raise _bad("after phải là start, end, seg_NN hoặc chat<k>")
        if body["after"] == c.id:
            raise _bad("after không được là chính ảnh này")
        upd["after"] = body["after"]
    for key in ("voice_left", "voice_right"):
        if key in body:
            v = body[key]
            if v is not None and (not isinstance(v, str) or not VOICE_RE.match(v)):
                raise _bad(f"{key} không hợp lệ: {v!r}")
            upd[key] = v
    if "bubbles" in body:
        items = body["bubbles"]
        if not isinstance(items, list):
            raise _bad("bubbles phải là danh sách")
        by_n = {b.n: b for b in c.bubbles}
        top = min(c.bubbles, key=lambda b: (b.box[1], b.box[0])).n if c.bubbles else None
        changes: dict[int, dict[str, Any]] = {}
        for it in items:
            if not isinstance(it, dict) or not isinstance(it.get("n"), int) or isinstance(it.get("n"), bool):
                raise _bad("mỗi mục bubbles cần {n: số, side?, skip?, merge_up?}")
            n = it["n"]
            if n not in by_n:
                raise _bad(f"Không có tin số {n}")
            ch: dict[str, Any] = {}
            if "side" in it:
                if it["side"] not in ("L", "R"):
                    raise _bad(f"tin {n}: side phải là L hoặc R")
                ch["side"] = it["side"]
            for flag in ("skip", "merge_up"):
                if flag in it:
                    if not isinstance(it[flag], bool):
                        raise _bad(f"tin {n}: {flag} phải là true/false")
                    ch[flag] = it[flag]
            if ch.get("merge_up") and n == top:
                raise _bad(f"tin {n} là tin đầu ảnh — không có tin trên để gộp")
            unknown = set(it) - {"n", "side", "skip", "merge_up"}
            if unknown:
                raise _bad(f"tin {n}: khoá không hợp lệ {', '.join(sorted(unknown))}")
            changes[n] = ch
        upd["bubbles"] = changes
    return upd


def upload_image(handler: Any, project: str, qs: dict[str, list[str]]) -> dict[str, Any]:
    """POST /api/projects/<p>/images?ext= (body = bytes ảnh) → `projects/<p>/images/up_<n>.<ext>` cho khối ảnh
    (tab Đoạn & giọng, "Ảnh từ máy"). Trả {file, width, height}; khối chỉ vào timeline khi lưu `layout`."""
    from pipeline.layout import image_size

    _existing(_check_project(project))
    data, ext = _read_image(handler, qs)
    import shutil
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:  # đo ảnh trước khi đưa vào project (ảnh hỏng không để lại file)
        probe = Path(tmp) / f"in.{ext}"
        probe.write_bytes(data)
        try:
            w, h = image_size(probe)
        except ValueError as exc:
            raise _bad(str(exc)) from exc
        idir = project_dir(project) / "images"
        with inline_job(project, "upload"):
            idir.mkdir(parents=True, exist_ok=True)
            n = max([0, *(int(m.group(1)) for f in idir.iterdir() if (m := UP_RE.fullmatch(f.stem)))]) + 1
            dest = idir / f"up_{n}.{ext}"
            shutil.move(str(probe), str(dest))
    _sync_public_soft()
    return {"file": f"projects/{project}/images/{dest.name}", "width": w, "height": h}


def put_chat(project: str, chat_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """PUT /api/projects/<p>/chats/<id> {after?, voice_left?, voice_right?, bubbles?: [{n, side?, skip?, merge_up?}]}.

    Body rỗng = chỉ dựng lại đoạn chat (vd. sau khi đổi style.chat_head). → {chats, timeline, stale, warnings}.
    """
    _existing(_check_project(project))
    data, c = _chat_or_404(project, chat_id)
    upd = _parse_put(body, c)
    warnings: list[str] = []
    with inline_job(project, "chat"):
        previous = data.model_copy(deep=True)  # để apply_chats nhận ra override tự đặt theo giọng/bên cũ
        for key in ("voice_left", "voice_right"):
            if key in upd:
                setattr(c, key, upd[key])
        if "after" in upd:
            chatmod.place_chat(data, c, upd["after"])
        for b in c.bubbles:
            for k, v in upd.get("bubbles", {}).get(b.n, {}).items():
                setattr(b, k, v)
        chatmod.save_chats(project, data)
        tl = chatmod.apply_project(project, warn=warnings.append, previous=previous)
    warn = _sync_public_soft()
    if warn:
        warnings.append(warn)
    return {"chats": json.loads(data.model_dump_json()), **_timeline_response(tl), "warnings": warnings}


def redo_chat(project: str, chat_id: str) -> dict[str, Any]:
    """POST /api/projects/<p>/chats/<id>/ocr → 202 job `ocr` (`pipeline.ocr redo`, giữ id tin)."""
    _existing(_check_project(project))
    _chat_or_404(project, chat_id)
    _require_ocr()
    return _ocr_job(project, ["redo", project, chat_id]).info()


def replace_image(handler: Any, project: str, chat_id: str, qs: dict[str, list[str]]) -> dict[str, Any]:
    try:
        return _replace(handler, project, chat_id, qs)
    except ApiError:
        handler.close_connection = True
        raise


def _replace(handler: Any, project: str, chat_id: str, qs: dict[str, list[str]]) -> dict[str, Any]:
    """POST /api/projects/<p>/chats/<id>/image?ext= (body = bytes ảnh): đổi ảnh cùng id (ảnh cũ vào thùng rác)
    rồi job `ocr` redo — tin mới ghép với tin cũ để giữ meme/sfx/lời sửa."""
    _existing(_check_project(project))
    _chat_or_404(project, chat_id)
    _require_ocr()
    _not_busy(project)
    blob, ext = _read_image(handler, qs)
    cdir = project_dir(project) / "chats"
    with inline_job(project, "upload"):
        data, c = _chat_or_404(project, chat_id)
        tdir = CHAT_TRASH_DIR / f"{time.strftime('%Y%m%d-%H%M%S')}__{project}__{chat_id}-old"
        old_files = list(cdir.glob(f"{chat_id}.*"))
        if old_files:
            tdir.mkdir(parents=True, exist_ok=True)
            for f in old_files:
                f.replace(tdir / f.name)
        cdir.mkdir(parents=True, exist_ok=True)
        dest = cdir / f"{chat_id}.{ext}"
        dest.write_bytes(blob)
        c.image = f"projects/{project}/chats/{dest.name}"
        chatmod.save_chats(project, data)
    return _ocr_job(project, ["redo", project, chat_id]).info()


def delete_chat(project: str, chat_id: str) -> dict[str, Any]:
    """DELETE /api/projects/<p>/chats/<id> → ảnh vào data/trash/chats (không xoá hẳn), bỏ đoạn chat của nó."""
    _existing(_check_project(project))
    _chat_or_404(project, chat_id)
    warnings: list[str] = []
    with inline_job(project, "chat"):
        tdir = chatmod.trash_chat(project, chat_id, warn=warnings.append)
    warn = _sync_public_soft()
    return {"trashed": rel(Path(tdir)), "warning": warn}
