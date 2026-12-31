"""Server API local cho app cấu hình (`remotion/app/`) — chỉ stdlib.

Chạy: `python -m pipeline.server [--port 8765] [--reload]` (bind 127.0.0.1). Vite proxy `/api` sang đây.
`--reload`: sửa file `pipeline/**/*.py` thì tự khởi động lại (xem `reload.py`).

Endpoint:
  GET  /api/projects                    danh sách project + file đã render + job đang chạy + bài nguồn, thời lượng,
                                        số đoạn/media, silent/pending, broken/failed/render_outdated, last_run
  POST /api/projects                    {name}: tạo project trống (chỉ ảnh chat) → 201 (409 trùng, 400 tên sai)
  GET  /api/projects/<p>                một project + 20 lượt build/render gần nhất (runs)
  GET  /api/projects/<p>/chats          chats.json (ảnh chat + bong bóng OCR) + ocr_ready
  POST /api/projects/<p>/chats?ext=png|jpg|jpeg|webp&after=start|end|seg_NN|chat<k>   body = bytes ảnh (≤ 20 MB) → job `ocr`
                                        (pipeline.ocr run) rồi sync-public; chưa dựng venv OCR → 409; không phải ảnh → 400
  PUT  /api/projects/<p>/chats/<id>     {after?, voice_left?, voice_right?, bubbles?: [{n, side?, skip?, merge_up?}]}
                                        → dựng lại đoạn chat trong timeline (không build) → {chats, timeline, stale, warnings}
  POST /api/projects/<p>/chats/<id>/ocr    job `ocr` OCR lại (giữ id tin);  POST .../image?ext= đổi ảnh cùng id rồi OCR lại
  DELETE /api/projects/<p>/chats/<id>   ảnh vào data/trash/chats (không xoá hẳn), bỏ đoạn chat của nó
  POST /api/projects/<p>/rename         {name}: đổi tên thư mục + đường dẫn trong timeline.json + DB (409 trùng/đang bận)
  POST /api/projects/<p>/duplicate      {name}: chép project (bỏ render/, debug) thành project mới cùng bài
  DELETE /api/projects/<p>              chuyển vào data/trash_projects (không xoá hẳn); DB đổi tên <p>~<thời gian>, bỏ gắn bài
  GET  /api/project-trash               {items}: project trong thùng rác;  POST .../restore {id} khôi phục
  POST /api/projects/<p>/open           {sub?: "render"}: mở thư mục bằng trình quản lý file
  GET  /api/projects/<p>/renders/<f>    phát mp4 trong render/ (hỗ trợ Range → 206)
  GET  /api/assets                      {bg, music, meme, sfx}: path relative từ public/
  PUT  /api/projects/<p>/timeline       đổi bg / music / gap / style / media (meme, sfx) / overrides (lời, giọng)
                                        / intro / outro → {timeline, stale}; không đụng audio/duration/words
  POST /api/projects/<p>/tts            {seg?, fresh?}: job `tts` = pipeline/resynth.py rồi sync-public
  POST /api/projects/<p>/build          chạy pipeline/build.py rồi sync-public
  POST /api/projects/<p>/render         {preview?, anonymize?}: sync-public rồi remotion render (ghi bảng runs)
  GET/PUT /api/template                 mẫu cấu hình cho video mới (data/video_template.json; null nếu chưa có)
  GET  /api/voice-preview?voice=<giọng> mp3 câu demo ngắn của giọng (tạo lần đầu, sau đó lấy cache)
  GET  /api/jobs/<id>                   trạng thái job
  GET  /api/jobs/<id>/log               SSE: từng dòng log, cuối cùng là event `done`
  POST /api/jobs/<id>/cancel            dừng tiến trình con (cả cây)
  GET  /api/accounts                    tài khoản Threads + job đang chạy của từng tài khoản
  POST /api/accounts                    {handle} thêm tài khoản (status new)
  PUT  /api/accounts/<h>                {enabled} bật/tắt khỏi xoay vòng
  DELETE /api/accounts/<h>              xoá tài khoản + file session của nó
  POST /api/accounts/<h>/login          job: mở Chrome có giao diện để tự đăng nhập (log qua /api/jobs/<id>/log)
  POST /api/accounts/<h>/check          kiểm tra session (đồng bộ) → ok / expired / blocked
  GET  /api/scrape-jobs                 job cào (+ lượt chạy gần nhất);  POST tạo
  GET/PUT/DELETE /api/scrape-jobs/<id>  xem / sửa (body đầy đủ) / xoá (lịch sử job_runs giữ lại)
  POST /api/scrape-jobs/<id>/run        chạy ngay (1 lượt cào một lúc, 409 nếu bận) → job + run_id; log /api/jobs/<id>/log
  GET  /api/scrape-jobs/active          lượt cào đang chạy hoặc null
  GET  /api/job-runs?job_id=&limit=     lịch sử lượt chạy
  GET  /api/tiktok/status               {connected, username, job}: đã đăng nhập TikTok chưa (không mở trình duyệt)
  POST /api/tiktok/login                job: mở Chrome có giao diện để tự đăng nhập TikTok (log qua /api/jobs/<id>/log)
  POST /api/tiktok/logout               xoá session TikTok (409 nếu đang đăng nhập / tải)
  POST /api/tiktok/download             {urls, dest, audio?, headless?}: tải video theo link vào dest (trong assets/), audio=music|sfx thì tách thêm mp3, rồi sync-public
  GET  /api/tiktok/folders              thư mục trong assets/ {folders:[{path,name,depth,files,protected}]}; POST {action: create|rename|delete, path, name?} (rename/delete chỉ thư mục rỗng)
  GET  /api/tiktok/run                  kết quả lượt tải gần nhất {rows, finished}; GET /api/tiktok/active: job TikTok đang chạy hoặc null
  GET  /api/asset-library               {items:[{path,kind,size,dur,used,added}], folders}: kho asset kèm dự án đang dùng
  POST /api/asset-library/move|rename|delete  {paths,to_dir} | {path,name} | {paths}: chuyển / đổi tên / xoá vào data/trash (asset đang dùng → bỏ qua / 409)
  GET  /api/asset-library/duplicates    {groups:[{size, items:[{path,kind,used,added}]}], reclaimable}: asset trùng nội dung (sha256)
  GET  /api/asset-library/trash         thùng rác {items:[{id,path,kind,size,deleted,exists}]}; POST .../trash/restore {ids} khôi phục về đường dẫn cũ; POST .../trash/purge {ids} xoá hẳn
  POST /api/asset-library/upload?path=assets/<loại>/<thư mục>/<tên>  body = bytes file; GET|POST /api/asset-library/folders = như /api/tiktok/folders
  GET  /api/posts?q=&status=&min_likes=&period=&sort=&category=&page=&page_size=&hidden=1
  GET  /api/posts/<id>                  bài + comment (+ quyết định lọc nếu đã có project) + lịch sử cào
  PUT  /api/posts/<id>                  {category?: slug|"none"|null, hidden?: bool}
  PUT  /api/posts/<id>/parts/<idx>      {excluded: bool} loại / lấy lại một phần tự nối của chuỗi bài (build sau áp dụng)
  GET  /api/media/<shortcode>/<file>    ảnh bài đã tải (data/media/)
  PUT  /api/posts/<id>/picks            {picks:[{id, pick:"include"|"exclude"|null, rank?}], fill?: bool} chọn comment tay
  POST /api/posts/<id>/video            {project, gap?, …}: build.py --post <id> → job build (log SSE)
  POST /api/posts/manual                nhập tay {author, text, likes, url?, comments:[{author,text,likes}]}
  GET  /api/categories;  POST {slug, name, description?}

Không phải hàng đợi job: mỗi project chỉ chạy 1 tiến trình một lúc (409 nếu đang bận).
Python không dựng hình — render là gọi CLI Remotion như người dùng gõ tay.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
import threading
import time
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, unquote, urlparse

from pipeline.db import jobs as db_jobs
from pipeline.db import posts as db_posts
from pipeline.server.common import ApiError, _db_call, _int_id, _q_int
from pipeline.server.jobs import Job, cancel_job, get_job, running_jobs
from pipeline.server.reload import RESTART_CODE, Reloader
from pipeline.voice import preview_voice
from pipeline.server.routes import accounts, assetlib, chats, posts, projectmgr, projects, scrape_jobs, tiktok

DEFAULT_PORT = 8765


@dataclass
class Req:
    """Thông tin một request đưa cho hàm route."""

    args: tuple[str, ...]  # nhóm bắt được trong pattern (đã unquote)
    qs: dict[str, list[str]]
    handler: "Handler"

    def body(self) -> dict[str, Any]:
        return self.handler._body()


def _job_or_404(raw: str) -> Job:
    job = get_job(int(raw)) if raw.isdigit() else None
    if job is None:
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có job {raw}")
    return job


def _job_runs(r: Req) -> Any:
    job_id = _q_int(r.qs, "job_id", -1, -1)
    return _db_call(db_jobs.list_runs, job_id=None if job_id < 0 else job_id, limit=_q_int(r.qs, "limit", 50, 1, 500))


STREAMED = object()  # route đã tự ghi response (SSE) → không gửi JSON nữa


def _log(r: Req) -> Any:
    r.handler._stream_log(_job_or_404(r.args[0]))
    return STREAMED


def _voice_preview(r: Req) -> Any:
    voice = (r.qs.get("voice") or [""])[0]
    if not projects.VOICE_RE.match(voice):
        raise ApiError(HTTPStatus.BAD_REQUEST, f"voice không hợp lệ: {voice!r}")
    try:
        path = asyncio.run(preview_voice(voice))
    except Exception as exc:  # giọng không có / TTS lỗi → báo rõ cho app
        raise ApiError(HTTPStatus.BAD_GATEWAY, f"Không tạo được giọng demo: {exc}") from exc
    r.handler._send_file(path, "audio/mpeg")
    return STREAMED


def _media(r: Req) -> Any:
    path, ctype = posts.media_file(r.args[0], r.args[1])
    r.handler._send_file(path, ctype)
    return STREAMED


def _render_file(r: Req) -> Any:
    projectmgr.send_render(r.handler, r.args[0], r.args[1])
    return STREAMED


def _cancel(r: Req) -> Any:
    job = _job_or_404(r.args[0])
    cancel_job(job)
    return job.info()


# (method, pattern, mã thành công, hàm). Hàm trả dữ liệu JSON; None + đã tự gửi (SSE) thì bỏ qua.
SEG = r"([^/]+)"
ROUTES: list[tuple[str, str, int, Callable[[Req], Any]]] = [
    ("GET", r"projects", 200, lambda r: projects.list_projects()),
    ("POST", r"projects", 201, lambda r: chats.create_project(r.body())),
    ("GET", rf"projects/{SEG}/chats", 200, lambda r: chats.get_chats(r.args[0])),
    ("POST", rf"projects/{SEG}/chats", 202, lambda r: chats.upload_chat(r.handler, r.args[0], r.qs)),
    ("PUT", rf"projects/{SEG}/chats/{SEG}", 200, lambda r: chats.put_chat(r.args[0], r.args[1], r.body())),
    ("DELETE", rf"projects/{SEG}/chats/{SEG}", 200, lambda r: chats.delete_chat(r.args[0], r.args[1])),
    ("POST", rf"projects/{SEG}/chats/{SEG}/ocr", 202, lambda r: chats.redo_chat(r.args[0], r.args[1])),
    ("POST", rf"projects/{SEG}/chats/{SEG}/image", 202,
     lambda r: chats.replace_image(r.handler, r.args[0], r.args[1], r.qs)),
    ("GET", rf"projects/{SEG}", 200, lambda r: projectmgr.get_detail(r.args[0])),
    ("DELETE", rf"projects/{SEG}", 200, lambda r: projectmgr.delete(r.args[0])),
    ("POST", rf"projects/{SEG}/rename", 200, lambda r: projectmgr.rename(r.args[0], r.body())),
    ("POST", rf"projects/{SEG}/duplicate", 201, lambda r: projectmgr.duplicate(r.args[0], r.body())),
    ("POST", rf"projects/{SEG}/open", 200, lambda r: projectmgr.open_folder(r.args[0], r.body())),
    ("GET", rf"projects/{SEG}/renders/{SEG}", 200, _render_file),
    ("GET", r"project-trash", 200, lambda r: projectmgr.list_trash()),
    ("POST", r"project-trash/restore", 200, lambda r: projectmgr.restore(r.body())),
    ("GET", r"assets", 200, lambda r: projects.list_assets()),
    ("PUT", rf"projects/{SEG}/timeline", 200,
     lambda r: projects.save_timeline_settings(projects._check_project(r.args[0]), r.body())),
    ("POST", rf"projects/{SEG}/timeline/reset-layout", 202,
     lambda r: projects.reset_layout(projects._check_project(r.args[0])).info()),
    ("POST", rf"projects/{SEG}/images", 201, lambda r: chats.upload_image(r.handler, r.args[0], r.qs)),
    ("POST", rf"projects/{SEG}/tts", 202,
     lambda r: projects.start_tts(projects._check_project(r.args[0]), r.body()).info()),
    ("GET", r"template", 200, lambda r: projects.get_template()),
    ("GET", r"voice-preview", 200, _voice_preview),
    ("PUT", r"template", 200, lambda r: projects.put_template(r.body())),
    ("POST", rf"projects/{SEG}/build", 202,
     lambda r: projects.start_build(projects._check_project(r.args[0]), r.body()).info()),
    ("POST", rf"projects/{SEG}/render", 202,
     lambda r: projects.start_render(projects._check_project(r.args[0]), r.body()).info()),
    ("GET", rf"jobs/{SEG}", 200, lambda r: _job_or_404(r.args[0]).info()),
    ("GET", rf"jobs/{SEG}/log", 200, _log),
    ("POST", rf"jobs/{SEG}/cancel", 200, _cancel),
    ("GET", r"accounts", 200, lambda r: accounts.list_accounts()),
    ("POST", r"accounts", 201, lambda r: accounts.create_account(r.body())),
    ("PUT", rf"accounts/{SEG}", 200, lambda r: accounts.update_account(r.args[0], r.body())),
    ("DELETE", rf"accounts/{SEG}", 200, lambda r: accounts.remove_account(r.args[0])),
    ("POST", rf"accounts/{SEG}/login", 202, lambda r: accounts.start_account_login(r.args[0]).info()),
    ("POST", rf"accounts/{SEG}/check", 200, lambda r: accounts.check_account(r.args[0])),
    ("GET", r"scrape-jobs", 200, lambda r: _db_call(db_jobs.list_jobs)),
    ("POST", r"scrape-jobs", 201, lambda r: _db_call(db_jobs.create_job, scrape_jobs._parse_job(r.body()))),
    ("GET", r"scrape-jobs/active", 200, lambda r: scrape_jobs.active_scrape()),
    ("POST", rf"scrape-jobs/{SEG}/run", 202, lambda r: scrape_jobs.start_scrape_run(_int_id(r.args[0], "id job"))),
    ("GET", rf"scrape-jobs/{SEG}", 200, lambda r: scrape_jobs.get_scrape_job(_int_id(r.args[0], "id job"))),
    ("PUT", rf"scrape-jobs/{SEG}", 200,
     lambda r: scrape_jobs.update_scrape_job(_int_id(r.args[0], "id job"), r.body())),
    ("DELETE", rf"scrape-jobs/{SEG}", 200, lambda r: scrape_jobs.delete_scrape_job(_int_id(r.args[0], "id job"))),
    ("GET", r"job-runs", 200, _job_runs),
    ("GET", r"tiktok/status", 200, lambda r: tiktok.get_status()),
    ("GET", r"tiktok/active", 200, lambda r: tiktok.active()),
    ("GET", r"tiktok/run", 200, lambda r: tiktok.get_run()),
    ("POST", r"tiktok/login", 202, lambda r: tiktok.start_login().info()),
    ("POST", r"tiktok/logout", 200, lambda r: tiktok.do_logout()),
    ("POST", r"tiktok/download", 202, lambda r: tiktok.start_download(r.body()).info()),
    ("GET", r"tiktok/folders", 200, lambda r: tiktok.list_folders()),
    ("POST", r"tiktok/folders", 200, lambda r: tiktok.edit_folder(r.body())),
    ("GET", r"asset-library", 200, lambda r: assetlib.get_library()),
    ("GET", r"asset-library/folders", 200, lambda r: tiktok.list_folders()),
    ("POST", r"asset-library/folders", 200, lambda r: tiktok.edit_folder(r.body())),
    ("POST", r"asset-library/move", 200, lambda r: assetlib.move_assets(r.body())),
    ("POST", r"asset-library/rename", 200, lambda r: assetlib.rename_asset(r.body())),
    ("POST", r"asset-library/delete", 200, lambda r: assetlib.delete_assets(r.body())),
    ("POST", r"asset-library/upload", 201, lambda r: assetlib.upload_asset(r.handler, r.qs)),
    ("GET", r"asset-library/duplicates", 200, lambda r: assetlib.get_duplicates()),
    ("GET", r"asset-library/trash", 200, lambda r: assetlib.list_trash()),
    ("POST", r"asset-library/trash/restore", 200, lambda r: assetlib.restore_trash(r.body())),
    ("POST", r"asset-library/trash/purge", 200, lambda r: assetlib.purge_trash(r.body())),
    ("GET", r"posts", 200, lambda r: posts.list_posts(r.qs)),
    ("POST", r"posts/manual", 201, lambda r: posts.create_manual_post(r.body())),
    ("GET", rf"posts/{SEG}", 200, lambda r: posts.get_post(_int_id(r.args[0], "id bài"))),
    ("POST", rf"posts/{SEG}/video", 202,
     lambda r: posts.start_post_video(_int_id(r.args[0], "id bài"), r.body())),
    ("PUT", rf"posts/{SEG}/picks", 200, lambda r: posts.set_picks(_int_id(r.args[0], "id bài"), r.body())),
    ("PUT", rf"posts/{SEG}", 200, lambda r: posts.update_post(_int_id(r.args[0], "id bài"), r.body())),
    ("PUT", rf"posts/{SEG}/parts/{SEG}", 200,
     lambda r: posts.set_part_excluded(_int_id(r.args[0], "id bài"), _int_id(r.args[1], "số phần"), r.body())),
    ("GET", rf"media/{SEG}/{SEG}", 200, _media),
    ("GET", r"categories", 200, lambda r: _db_call(db_posts.list_categories)),
    ("POST", r"categories", 201, lambda r: posts.create_category(r.body())),
]
_COMPILED = [(m, re.compile(rf"^/api/{p}/?$"), code, fn) for m, p, code, fn in ROUTES]


_active_requests = 0
_active_lock = threading.Lock()


def _busy_reason() -> str:
    """Việc đang dở (job / request) để `--reload` chờ; rỗng = rảnh."""
    jobs = running_jobs()
    if jobs:
        return ", ".join(f"{j.kind} {j.project} (job {j.id})" for j in jobs)
    return f"{_active_requests} request" if _active_requests else ""


class Handler(BaseHTTPRequestHandler):
    server_version = "threads-video/1"
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        sys.stderr.write(f"{format % args}\n")

    def _send_json(self, status: int, payload: Any) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _send_file(self, path: Path, content_type: str) -> None:
        data = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "max-age=86400")
        self.end_headers()
        self.wfile.write(data)

    def _body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        if length > 1_000_000:
            raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Body quá lớn")
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, f"JSON lỗi: {exc}") from exc
        if not isinstance(data, dict):
            raise ApiError(HTTPStatus.BAD_REQUEST, "Body phải là object JSON")
        return data

    def _stream_log(self, job: Job) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        idx = 0
        try:
            while True:
                with job.cond:
                    while idx >= len(job.lines) and job.status == "running":
                        if not job.cond.wait(timeout=15):
                            break  # hết 15s không có log → gửi keep-alive
                    new = job.lines[idx:]
                    idx += len(new)
                    done = job.status != "running" and idx >= len(job.lines)
                chunks = [f"data: {json.dumps(line, ensure_ascii=False)}\n\n" for line in new]
                if not new and not done:
                    chunks.append(": ping\n\n")
                if done:
                    payload = json.dumps({"status": job.status, "code": job.code})
                    chunks.append(f"event: done\ndata: {payload}\n\n")
                self.wfile.write("".join(chunks).encode("utf-8"))
                self.wfile.flush()
                if done:
                    return
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return  # client đóng tab — job vẫn chạy tiếp

    def _dispatch(self, method: str) -> None:
        global _active_requests
        with _active_lock:
            _active_requests += 1
        try:
            self._route(method)
        finally:
            with _active_lock:
                _active_requests -= 1

    def _route(self, method: str) -> None:
        parsed = urlparse(self.path)
        try:
            path_ok = False
            for m, rx, code, fn in _COMPILED:
                match = rx.match(parsed.path)
                if not match:
                    continue
                path_ok = True
                if m != method:
                    continue
                req = Req(tuple(unquote(g) for g in match.groups()), parse_qs(parsed.query), self)
                result = fn(req)
                if result is not STREAMED:
                    self._send_json(code, result)
                return
            if path_ok:
                raise ApiError(HTTPStatus.METHOD_NOT_ALLOWED, f"{method} không dùng được cho {parsed.path}")
            raise ApiError(HTTPStatus.NOT_FOUND, "Không có endpoint này")
        except ApiError as exc:
            self._send_json(exc.status, {"error": exc.message})
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as exc:  # trả lỗi rõ thay vì đóng kết nối
            self._send_json(500, {"error": f"{type(exc).__name__}: {exc}"})

    def do_GET(self) -> None:  # noqa: N802
        self._dispatch("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._dispatch("POST")

    def do_PUT(self) -> None:  # noqa: N802
        self._dispatch("PUT")

    def do_DELETE(self) -> None:  # noqa: N802
        self._dispatch("DELETE")


def main(reloader: Reloader | None = None) -> None:
    parser = argparse.ArgumentParser(description="API local cho app cấu hình threads-video")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    # Xử lý trong __main__.py (trước khi import file này); khai báo ở đây để có trong --help
    parser.add_argument("--reload", action="store_true", help="tự khởi động lại khi sửa pipeline/**/*.py")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
        sys.stderr.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    httpd.daemon_threads = True
    print(f"threads-video API: http://127.0.0.1:{args.port}/api (Ctrl+C để dừng)")
    if reloader is not None:
        reloader.start(httpd, _busy_reason)
    try:
        httpd.serve_forever()
        # Chỉ tới đây khi reloader gọi shutdown(); chờ nốt việc chen vào ngay trước lúc ngừng nhận kết nối
        while _busy_reason():
            time.sleep(0.2)
    except KeyboardInterrupt:
        pass
    finally:
        for job in running_jobs():
            cancel_job(job)
        httpd.server_close()
    if reloader is not None and reloader.restarting:
        sys.exit(RESTART_CODE)
