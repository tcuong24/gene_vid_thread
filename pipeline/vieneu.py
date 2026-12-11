"""Giọng VieNeu (`vieneu:<tên>`): gọi sang app TTS cài ở máy, không cài thêm thư viện vào dự án.

Thư mục app (có `tts_engine.py` + `.venv`) lấy từ biến VIENEU_HOME, không có thì `data/vieneu.json`
dạng {"home": "..."}; đường dẫn relative tính từ root dự án.
"""

from __future__ import annotations

import atexit
import json
import os
import subprocess
import threading
from pathlib import Path

from pipeline.paths import ROOT, VIENEU_CONFIG_PATH

PREFIX = "vieneu:"

_lock = threading.Lock()
_worker: subprocess.Popen[str] | None = None


def home() -> Path | None:
    raw = os.environ.get("VIENEU_HOME")
    if not raw and VIENEU_CONFIG_PATH.is_file():
        raw = json.loads(VIENEU_CONFIG_PATH.read_text(encoding="utf-8")).get("home")
    return ROOT / raw if raw else None


def _python(base: Path) -> Path | None:
    for sub in (".venv/Scripts/python.exe", ".venv/bin/python"):
        if (base / sub).is_file():
            return base / sub
    return None


def available() -> bool:
    base = home()
    return base is not None and (base / "tts_engine.py").is_file() and _python(base) is not None


def _start() -> subprocess.Popen[str]:
    base = home()
    if base is None or not available():
        raise RuntimeError(
            "Giọng vieneu:* cần app VieNeu (tts_engine.py + .venv). "
            "Đặt VIENEU_HOME hoặc data/vieneu.json {\"home\": \"...\"}."
        )
    return subprocess.Popen(
        [str(_python(base)), "-B", "-u", str(Path(__file__).with_name("vieneu_worker.py")), str(base)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        encoding="utf-8",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )


def generate_wav(text: str, voice: str, out: Path) -> None:
    """Đọc `text` bằng giọng `vieneu:<tên>` ra file wav. Chặn luồng; mỗi lúc một câu."""
    global _worker
    with _lock:
        if _worker is None or _worker.poll() is not None:
            _worker = _start()
        assert _worker.stdin and _worker.stdout
        req = {"text": text, "voice": voice.removeprefix(PREFIX), "out": str(out.resolve())}
        _worker.stdin.write(json.dumps(req, ensure_ascii=False) + "\n")
        _worker.stdin.flush()
        line = _worker.stdout.readline()
        if not line:
            code = _worker.wait()
            _worker = None
            raise RuntimeError(f"VieNeu dừng bất thường (mã {code}) — xem log phía trên")
    res = json.loads(line)
    if not res["ok"]:
        raise RuntimeError(f"VieNeu lỗi: {res['error']}")


@atexit.register
def _stop() -> None:
    if _worker is not None and _worker.poll() is None and _worker.stdin:
        _worker.stdin.close()
        _worker.wait(timeout=10)
