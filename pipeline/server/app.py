"""Server API local cho app cấu hình (`remotion/app/`) — chỉ stdlib.

Chạy: `python -m pipeline.server [--port 8765]` (bind 127.0.0.1). Vite proxy `/api` sang đây.

Endpoint:
  GET  /api/projects                    danh sách project + file đã render + job đang chạy
  GET  /api/assets                      {bg, music, meme, sfx}: path relative từ public/
  PUT  /api/projects/<p>/timeline       đổi bg / music / gap / style / media (meme, sfx) / overrides (lời, giọng)
                                        / intro / outro → {timeline, stale}; không đụng audio/duration/words
  POST /api/projects/<p>/tts            {seg?, fresh?}: job `tts` = pipeline/resynth.py rồi sync-public
  POST /api/projects/<p>/build          chạy pipeline/build.py rồi sync-public
  POST /api/projects/<p>/render         {preview?, anonymize?}: sync-public rồi remotion render (ghi bảng runs)
  GET/PUT /api/template                 mẫu cấu hình cho video mới (data/video_template.json; null nếu chưa có)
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
  POST /api/posts/<id>/video            {project, gap?, …}: build.py --post <id> → job build (log SSE)
  POST /api/posts/manual                nhập tay {author, text, likes, url?, comments:[{author,text,likes}]}
  GET  /api/categories;  POST {slug, name, description?}

Không phải hàng đợi job: mỗi project chỉ chạy 1 tiến trình một lúc (409 nếu đang bận).
Python không dựng hình — render là gọi CLI Remotion như người dùng gõ tay.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable
from urllib.parse import parse_qs, unquote, urlparse

from pipeline.db import jobs as db_jobs
from pipeline.db import posts as db_posts
from pipeline.server.common import ApiError, _db_call, _int_id, _q_int
from pipeline.server.jobs import Job, cancel_job, get_job, running_jobs
from pipeline.server.routes import accounts, assetlib, posts, projects, scrape_jobs, tiktok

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


def _cancel(r: Req) -> Any:
    job = _job_or_404(r.args[0])
    cancel_job(job)
    return job.info()


# (method, pattern, mã thành công, hàm). Hàm trả dữ liệu JSON; None + đã tự gửi (SSE) thì bỏ qua.
SEG = r"([^/]+)"
ROUTES: list[tuple[str, str, int, Callable[[Req], Any]]] = [
    ("GET", r"projects", 200, lambda r: projects.list_projects()),
    ("GET", r"assets", 200, lambda r: projects.list_assets()),
    ("PUT", rf"projects/{SEG}/timeline", 200,
     lambda r: projects.save_timeline_settings(projects._check_project(r.args[0]), r.body())),
    ("POST", rf"projects/{SEG}/tts", 202,
     lambda r: projects.start_tts(projects._check_project(r.args[0]), r.body()).info()),
    ("GET", r"template", 200, lambda r: projects.get_template()),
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
    ("PUT", rf"posts/{SEG}", 200, lambda r: posts.update_post(_int_id(r.args[0], "id bài"), r.body())),
    ("GET", r"categories", 200, lambda r: _db_call(db_posts.list_categories)),
    ("POST", r"categories", 201, lambda r: posts.create_category(r.body())),
]
_COMPILED = [(m, re.compile(rf"^/api/{p}/?$"), code, fn) for m, p, code, fn in ROUTES]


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


def main() -> None:
    parser = argparse.ArgumentParser(description="API local cho app cấu hình threads-video")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
        sys.stderr.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    httpd.daemon_threads = True
    print(f"threads-video API: http://127.0.0.1:{args.port}/api (Ctrl+C để dừng)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        for job in running_jobs():
            cancel_job(job)
        httpd.server_close()
