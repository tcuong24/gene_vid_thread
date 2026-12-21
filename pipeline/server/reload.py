"""Tự khởi động lại API khi sửa code Python: `python -m pipeline.server --reload` (chỉ stdlib).

Hai tiến trình: cha (`supervise`) chỉ bật lại con; con là server thật, tự theo dõi `pipeline/**/*.py`.
Con biết job nào đang chạy nên chờ job + request dở xong rồi mới thoát (mã RESTART_CODE) — không giết lượt render/cào.
File này không được import code khác của pipeline: code lỗi thì tiến trình cha vẫn phải sống để chờ sửa.
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

WATCH_DIR = Path(__file__).resolve().parent.parent  # pipeline/
ROOT = WATCH_DIR.parent
RESTART_CODE = 3
POLL_SECONDS = 0.5
CHILD_ENV = "THREADS_SERVER_RELOAD_CHILD"

Snapshot = dict[str, int]


def snapshot() -> Snapshot:
    out: Snapshot = {}
    for path in WATCH_DIR.rglob("*.py"):
        try:
            out[str(path)] = path.stat().st_mtime_ns
        except FileNotFoundError:  # editor đang ghi đè (xoá rồi tạo lại)
            continue
    return out


def _wait_change(base: Snapshot) -> list[str]:
    """Chờ tới khi có file đổi và đã ghi xong (hai lần quét liền nhau giống nhau). Trả tên file đã đổi."""
    prev = base
    while True:
        time.sleep(POLL_SECONDS)
        now = snapshot()
        if now != base and now == prev:
            changed = [p for p in {*base, *now} if base.get(p) != now.get(p)]
            return sorted(Path(p).relative_to(ROOT).as_posix() for p in changed)
        prev = now


def _say(msg: str) -> None:
    print(f"[reload] {msg}", flush=True)


class Reloader:
    """Phía tiến trình con. Tạo TRƯỚC khi import app để không sót file sửa trong lúc import."""

    def __init__(self) -> None:
        self.base = snapshot()
        self.restarting = False

    def start(self, httpd: ThreadingHTTPServer, busy: Callable[[], str]) -> None:
        threading.Thread(target=self._watch, args=(httpd, busy), daemon=True).start()

    def _watch(self, httpd: ThreadingHTTPServer, busy: Callable[[], str]) -> None:
        changed = _wait_change(self.base)
        _say(f"đổi: {', '.join(changed)}")
        reason = busy()
        if reason:
            _say(f"chờ xong {reason} rồi mới khởi động lại")
        while busy():
            time.sleep(POLL_SECONDS)
        self.restarting = True
        httpd.shutdown()


def child_reloader() -> Reloader | None:
    """Reloader nếu tiến trình này do `supervise` bật, ngược lại None."""
    # pop: không để biến lọt xuống các tiến trình job
    return Reloader() if os.environ.pop(CHILD_ENV, None) else None


def supervise(args: list[str]) -> int:
    """Chạy server, bật lại khi nó thoát với RESTART_CODE; code lỗi thì chờ lần sửa kế tiếp."""
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    terminated = False

    def on_term(*_: Any) -> None:
        nonlocal terminated
        terminated = True
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, on_term)
    _say(f"theo dõi {WATCH_DIR.name}/**/*.py")
    proc: subprocess.Popen[bytes] | None = None
    try:
        while True:
            base = snapshot()
            proc = subprocess.Popen(
                [sys.executable, "-m", "pipeline.server", *args], cwd=ROOT, env={**os.environ, CHILD_ENV: "1"}
            )
            code = proc.wait()
            if code == 0:
                return 0
            if code != RESTART_CODE:
                _say(f"API dừng vì lỗi (mã {code}) — sửa code rồi lưu để chạy lại")
                _wait_change(base)
            _say("khởi động lại API…")
    except KeyboardInterrupt:
        if proc is not None and proc.poll() is None:
            if terminated:  # SIGTERM chỉ tới tiến trình cha; Ctrl+C thì con đã tự nhận
                proc.send_signal(signal.SIGTERM if os.name == "nt" else signal.SIGINT)
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
        return 0
