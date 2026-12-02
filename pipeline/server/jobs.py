"""Job = tiến trình con + log trong bộ nhớ (SSE). Không phải hàng đợi: mỗi khoá chỉ 1 job chạy (409 nếu bận)."""

from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from http import HTTPStatus
from pathlib import Path
from typing import Any, Iterator

from pipeline.server.common import IS_WIN, REMOTION_DIR, ApiError


@dataclass
class Job:
    id: int
    project: str
    kind: str  # build | tts | render | render_preview | login | check | scrape
    steps: list[tuple[list[str], Path]]
    status: str = "running"  # running | ok | failed | cancelled
    code: int | None = None
    lines: list[str] = field(default_factory=list)
    started_at: float = field(default_factory=time.time)
    proc: subprocess.Popen[bytes] | None = None
    cancelled: bool = False
    cond: threading.Condition = field(default_factory=threading.Condition)
    meta: dict[str, Any] = field(default_factory=dict)  # vd. {run_id, scrape_job_id} cho lượt cào

    def push(self, line: str) -> None:
        with self.cond:
            self.lines.append(line)
            self.cond.notify_all()

    def finish(self, status: str, code: int | None) -> None:
        with self.cond:
            self.status = status
            self.code = code
            self.cond.notify_all()

    def info(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "project": self.project,
            "kind": self.kind,
            "status": self.status,
            "code": self.code,
            "lines": len(self.lines),
            **self.meta,
        }


_jobs: dict[int, Job] = {}


_jobs_lock = threading.Lock()


_next_id = 1


def _running_job(project: str) -> Job | None:
    for job in list(_jobs.values()):  # snapshot: thread khác có thể thêm job
        if job.project == project and job.status == "running":
            return job
    return None


def _which(name: str) -> str:
    # Windows: npx/node là .cmd/.exe → which trả đúng đường dẫn chạy được không cần shell
    exe = shutil.which(name)
    if exe is None:
        raise ApiError(HTTPStatus.INTERNAL_SERVER_ERROR, f"Không tìm thấy `{name}` trong PATH")
    return exe


def _sync_public_cmd() -> tuple[list[str], Path]:
    return [_which("node"), "scripts/sync-public.js"], REMOTION_DIR


def _child_env() -> dict[str, str]:
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"
    env.setdefault("COLUMNS", "120")  # bảng rich khỏi bị bẻ dòng quá hẹp
    return env


def _kill_tree(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    if IS_WIN:
        subprocess.run(
            ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    else:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass


def _pump(job: Job, proc: subprocess.Popen[bytes]) -> None:
    """Đọc stdout theo khối, tách dòng theo \\n hoặc \\r (thanh tiến độ của Remotion)."""
    assert proc.stdout is not None
    buf = b""
    while True:
        chunk = proc.stdout.read1(4096) if hasattr(proc.stdout, "read1") else proc.stdout.read(4096)
        if not chunk:
            break
        buf += chunk
        parts = re.split(rb"\r\n|\r|\n", buf)
        buf = parts.pop()
        for p in parts:
            text = p.decode("utf-8", errors="replace").rstrip()
            if text:
                job.push(text)
    if buf.strip():
        job.push(buf.decode("utf-8", errors="replace").rstrip())


def _run_steps(job: Job) -> int:
    """Chạy lần lượt các bước; dừng ở bước lỗi đầu tiên. Trả exit code cuối."""
    code = 0
    for cmd, cwd in job.steps:
        if job.cancelled:
            return -1
        job.push(f"$ {' '.join(Path(cmd[0]).name if i == 0 else c for i, c in enumerate(cmd))}")
        kwargs: dict[str, Any] = {}
        if not IS_WIN:
            kwargs["start_new_session"] = True  # để killpg dừng cả cây
        try:
            proc = subprocess.Popen(
                cmd,
                cwd=cwd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                env=_child_env(),
                **kwargs,
            )
        except OSError as exc:
            job.push(f"Không chạy được lệnh: {exc}")
            return 127
        job.proc = proc
        _pump(job, proc)
        code = proc.wait()
        job.proc = None
        if job.cancelled:
            return -1
        if code != 0:
            job.push(f"Lệnh thoát với mã {code}")
            return code
    return code


def _job_thread(job: Job, on_done: Any = None) -> None:
    t0 = time.monotonic()
    try:
        code = _run_steps(job)
    except Exception as exc:  # không để thread chết im lặng
        job.push(f"Lỗi server: {type(exc).__name__}: {exc}")
        code = 1
    status = "cancelled" if job.cancelled else ("ok" if code == 0 else "failed")
    if on_done is not None:
        try:
            on_done(job, status, round(time.monotonic() - t0, 2))
        except Exception as exc:
            job.push(f"Lỗi ghi kết quả: {type(exc).__name__}: {exc}")
    job.push(
        {"ok": "Xong.", "failed": "Thất bại.", "cancelled": "Đã huỷ."}[status]
    )
    job.finish(status, code)


def _start_job(project: str, kind: str, steps: list[tuple[list[str], Path]], on_done: Any = None) -> Job:
    global _next_id
    with _jobs_lock:
        busy = _running_job(project)
        if busy is not None:
            raise ApiError(
                HTTPStatus.CONFLICT, f"{project} đang chạy {busy.kind} (job {busy.id})"
            )
        job = Job(id=_next_id, project=project, kind=kind, steps=steps)
        _next_id += 1
        _jobs[job.id] = job
    threading.Thread(target=_job_thread, args=(job, on_done), daemon=True).start()
    return job


def cancel_job(job: Job) -> None:
    job.cancelled = True
    proc = job.proc
    if proc is not None:
        _kill_tree(proc)


@contextmanager
def inline_job(key: str, kind: str) -> Iterator[Job]:
    """Giữ chỗ khoá `key` cho việc chạy ngay trong request (vd. kiểm tra session) → việc khác cùng khoá nhận 409."""
    global _next_id
    with _jobs_lock:
        busy = _running_job(key)
        if busy is not None:
            raise ApiError(HTTPStatus.CONFLICT, f"{key} đang chạy {busy.kind} (job {busy.id})")
        job = Job(id=_next_id, project=key, kind=kind, steps=[])
        _next_id += 1
        _jobs[job.id] = job
    try:
        yield job
    except Exception as exc:
        job.push(f"Lỗi: {exc}")
        job.finish("failed", 1)
        raise
    if job.status == "running":
        job.finish("ok", 0)


def get_job(job_id: int) -> Job | None:
    return _jobs.get(job_id)


def running_jobs() -> list[Job]:
    return [j for j in list(_jobs.values()) if j.status == "running"]
