"""OCR ảnh chat: dựng venv OCR riêng, gọi worker, kiểm trên ảnh mẫu.

    python -m pipeline.ocr setup                 dựng data/ocr_venv + tải model (cần mạng)
    python -m pipeline.ocr detect <ảnh>          in JSON bong bóng
    python -m pipeline.ocr check                 chạy trên data/samples/* có đáp án, mã 1 nếu sai tiêu chí
    python -m pipeline.ocr run <project> <ảnh> [--after start|end|seg_NN]   thêm ảnh chat (tạo project trống nếu chưa có)
    python -m pipeline.ocr redo <project> <chat_id>                          OCR lại, giữ id tin
    python -m pipeline.ocr apply <project>                                   dựng lại đoạn chat từ chats.json

Python của venv OCR: biến OCR_PYTHON → data/ocr.json {"python": ...} → data/ocr_venv/{Scripts/python.exe|bin/python}.
Thư viện OCR (easyocr, torch CPU, scipy) KHÔNG nằm trong requirements.txt (đã duyệt 2026-12-10).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unicodedata
from pathlib import Path
from typing import Callable

import typer

from pipeline.paths import OCR_CONFIG_PATH, OCR_MODELS_DIR, OCR_VENV_DIR, ROOT, SAMPLES_DIR, rel

WORKER = Path(__file__).with_name("ocr_worker.py")
TORCH_INDEX = "https://download.pytorch.org/whl/cpu"
OCR_PACKAGES = ["easyocr", "scipy", "truststore", "pillow", "numpy"]
NOT_READY = "Chưa dựng môi trường OCR — chạy: python -m pipeline.ocr setup"
IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp")


def _venv_python(venv: Path) -> Path:
    win = venv / "Scripts" / "python.exe"
    return win if os.name == "nt" or win.is_file() else venv / "bin" / "python"


def python_path() -> Path | None:
    """Python của venv OCR (có thể chưa tồn tại); None nếu chưa cấu hình gì và chưa có venv."""
    raw = os.environ.get("OCR_PYTHON")
    if not raw and OCR_CONFIG_PATH.is_file():
        try:
            raw = json.loads(OCR_CONFIG_PATH.read_text(encoding="utf-8")).get("python")
        except (OSError, ValueError):
            raw = None
    if raw:
        p = Path(raw)
        return p if p.is_absolute() else ROOT / p
    p = _venv_python(OCR_VENV_DIR)
    return p if p.is_file() else None


def available() -> bool:
    p = python_path()
    return p is not None and p.is_file() and WORKER.is_file()


def _run(cmd: list[str], log: Callable[[str], None]) -> None:
    log("$ " + " ".join(cmd))
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8",
                            errors="replace", env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    assert proc.stdout
    for line in proc.stdout:
        log(line.rstrip())
    if proc.wait() != 0:
        raise RuntimeError(f"Lệnh lỗi (mã {proc.returncode}): {' '.join(cmd)}")


def setup(log: Callable[[str], None] = print) -> None:
    """Dựng venv OCR (torch CPU + easyocr + scipy + truststore), tải model vào data/ocr_models, ghi data/ocr.json."""
    py = _venv_python(OCR_VENV_DIR)
    if not py.is_file():
        _run([sys.executable, "-m", "venv", str(OCR_VENV_DIR)], log)
    try:  # pip mới dùng kho chứng chỉ hệ điều hành (máy lỗi chứng chỉ SSL)
        _run([str(py), "-m", "pip", "install", "-q", "--use-feature=truststore", "--upgrade", "pip"], log)
    except RuntimeError:
        _run([str(py), "-m", "pip", "install", "-q", "--upgrade", "pip"], log)
    _run([str(py), "-m", "pip", "install", "-q", "torch", "--index-url", TORCH_INDEX], log)
    _run([str(py), "-m", "pip", "install", "-q", *OCR_PACKAGES], log)
    OCR_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    _run([str(py), str(WORKER), "--warmup", "--models", str(OCR_MODELS_DIR)], log)
    OCR_CONFIG_PATH.write_text(json.dumps({"python": rel(py)}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"OCR sẵn sàng: {rel(py)}")


def detect(image: Path) -> dict:
    """OCR + tách bong bóng một ảnh (chạy worker trong venv OCR). Lỗi → RuntimeError tiếng Việt."""
    if not available():
        raise RuntimeError(NOT_READY)
    image = Path(image)
    if not image.is_file():
        raise RuntimeError(f"Không thấy ảnh: {image}")
    try:
        res = subprocess.run(
            [str(python_path()), str(WORKER), str(image.resolve()), "--models", str(OCR_MODELS_DIR)],
            capture_output=True, encoding="utf-8", errors="replace", timeout=180,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
    except subprocess.TimeoutExpired as e:
        raise RuntimeError("OCR quá 180 giây — ảnh quá lớn?") from e
    if res.returncode != 0:
        tail = "\n".join((res.stderr or "").strip().splitlines()[-5:])
        raise RuntimeError(f"OCR lỗi (mã {res.returncode}): {tail}")
    try:
        return json.loads(res.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError) as e:
        raise RuntimeError(f"OCR trả kết quả lạ: {res.stdout[-300:]}") from e


# ---------- check trên ảnh mẫu ----------


def _norm(s: str) -> str:
    return " ".join(unicodedata.normalize("NFC", s).split())


def _lev(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _expected(path: Path) -> tuple[list[dict], list[str]]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, list):  # ảnh giả: [{side, text, box}]
        return [{"side": b["side"], "text": b["text"], "bottom": b["box"][3]} for b in raw], []
    return raw["bubbles"], raw.get("excluded_ui", [])


def check_image(image: Path, answer: Path, log: Callable[[str], None] = print) -> bool:
    want, excluded = _expected(answer)
    got = detect(image)["bubbles"]
    used: set[int] = set()
    ok = True
    errs = chars = 0
    matched = side_ok = 0
    max_db = 0
    for w in want:
        # ghép theo đáy gần nhất (cách ≤ 40px), mỗi bong bóng nhận dạng dùng một lần
        cand = [(abs(g["bottom"] - w["bottom"]), i) for i, g in enumerate(got) if i not in used]
        cand = [c for c in cand if c[0] <= 40]
        if not cand:
            if _norm(w["text"]).strip(". …") == "":
                continue  # bong bóng "..." không có chữ được phép thiếu
            log(f"  THIẾU: {w['side']} {w['text']!r}")
            ok = False
            continue
        db, i = min(cand)
        used.add(i)
        g = got[i]
        matched += 1
        max_db = max(max_db, db)
        if g["side"] == w["side"]:
            side_ok += 1
        else:
            log(f"  SAI BÊN: {g['text']!r} ({g['side']} ≠ {w['side']})")
            ok = False
        e = _lev(_norm(g["text"]), _norm(w["text"]))
        errs += e
        chars += len(_norm(w["text"]))
        if e:
            log(f"  {e:>2} lỗi: {g['text']!r} ← {w['text']!r}")
    extra = [g for i, g in enumerate(got) if i not in used]
    for g in extra:
        log(f"  THỪA: {g['side']} {g['text']!r} (đáy {g['bottom']})")
        ok = False
    for x in excluded:
        if any(_norm(x) in _norm(g["text"]) for g in got):
            log(f"  Không được có chữ giao diện {x!r}")
            ok = False
    want_n = sum(1 for w in want if _norm(w["text"]).strip(". …"))
    cer = errs / max(1, chars)
    if max_db > 4 and isinstance(json.loads(answer.read_text(encoding="utf-8")), dict):
        ok = False  # chỉ ảnh thật có đáy đo tay chính xác; ảnh giả lấy đáy từ khung vẽ
    if cer > 0.05:
        ok = False
    log(f"{image.name}: bong bóng {matched}/{want_n} (thừa {len(extra)}), trái/phải {side_ok}/{matched}, "
        f"|Δbottom| max {max_db}px, CER {cer:.3f} → {'ĐẠT' if ok else 'KHÔNG ĐẠT'}")
    return ok


def check(log: Callable[[str], None] = print) -> bool:
    samples = sorted(p for p in SAMPLES_DIR.glob("*") if p.suffix.lower() in IMAGE_EXTS and p.with_suffix(".json").is_file())
    if not samples:
        log(f"Không có ảnh mẫu có đáp án trong {rel(SAMPLES_DIR)}")
        return False
    return all([check_image(p, p.with_suffix(".json"), log) for p in samples])


# ---------- CLI ----------

app = typer.Typer(add_completion=False, help="OCR ảnh chat (venv riêng)")


@app.command("setup")
def cmd_setup() -> None:
    """Dựng venv OCR + tải model."""
    try:
        setup()
    except RuntimeError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(1)


@app.command("detect")
def cmd_detect(image: Path) -> None:
    """OCR một ảnh, in JSON bong bóng."""
    try:
        res = detect(image)
    except RuntimeError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(1)
    sys.stdout.buffer.write((json.dumps(res, ensure_ascii=False, indent=1) + "\n").encode("utf-8"))


@app.command("check")
def cmd_check() -> None:
    """Chạy trên ảnh mẫu có đáp án; mã 1 nếu sai tiêu chí."""
    try:
        ok = check()
    except RuntimeError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(1)
    raise typer.Exit(0 if ok else 1)


def _project_ready(project: str) -> None:
    """Project chưa có → tạo trống (timeline từ mẫu + dòng DB); có thư mục mà thiếu timeline → tạo timeline."""
    from pipeline.chat import create_empty_project, new_timeline
    from pipeline.paths import project_dir
    from pipeline.timeline import save_timeline

    pdir = project_dir(project)
    if not pdir.exists():
        create_empty_project(project)
        typer.echo(f"Tạo project trống {project}")
    elif not (pdir / "timeline.json").is_file():
        save_timeline(new_timeline(), pdir / "timeline.json")


def run_image(project: str, image: Path, after: str = "end", log: Callable[[str], None] = print) -> str:
    """Thêm một ảnh chat vào project: chép ảnh → OCR → chats.json → chèn đoạn nháp vào timeline. Trả id ảnh."""
    import re as _re
    import shutil

    from pipeline.chat import ChatImage, apply_project, bubbles_from_ocr, load_chats, next_chat_id, place_chat, save_chats
    from pipeline.paths import project_dir

    image = Path(image)
    ext = image.suffix.lower()
    if ext not in IMAGE_EXTS:
        raise RuntimeError(f"Định dạng ảnh không hỗ trợ: {ext or '(không đuôi)'} (png, jpg, webp)")
    _project_ready(project)
    log(f"OCR {image.name} …")
    res = detect(image)
    data = load_chats(project)
    chats_dir = project_dir(project) / "chats"
    m = _re.fullmatch(r"chat(\d+)", image.stem)
    if (m and image.resolve().parent == chats_dir.resolve() and all(c.id != image.stem for c in data.chats)):
        chat_id = image.stem  # server đã lưu sẵn ảnh đúng tên
        data.last_k = max(data.last_k, int(m.group(1)))
        dest = image
    else:
        chat_id = next_chat_id(data)
        chats_dir.mkdir(parents=True, exist_ok=True)
        dest = chats_dir / f"{chat_id}{ext}"
        shutil.copy2(image, dest)
    bubbles = bubbles_from_ocr(res)
    place_chat(data, ChatImage(id=chat_id, image=f"projects/{project}/chats/{dest.name}", width=res["width"],
                               height=res["height"], status_bottom=res.get("status_bottom", 0), bubbles=bubbles), after)
    save_chats(project, data)
    tl = apply_project(project, warn=log)
    n = sum(1 for s in tl.segments if s.chat is not None and s.chat.group == chat_id)
    log(f"{chat_id}: {len(bubbles)} tin, {n} đoạn đọc (chưa tạo giọng)")
    return chat_id


def redo_image(project: str, chat_id: str, log: Callable[[str], None] = print) -> None:
    """OCR lại một ảnh (hoặc ảnh vừa đổi): ghép tin mới với tin cũ để giữ id (meme/sfx/override đi theo)."""
    from pipeline.chat import apply_project, bubbles_from_ocr, load_chats, match_bubbles, save_chats

    data = load_chats(project)
    chat = next((c for c in data.chats if c.id == chat_id), None)
    if chat is None:
        raise RuntimeError(f"Không có ảnh {chat_id} trong {project}")
    log(f"OCR lại {chat_id} …")
    res = detect(ROOT / chat.image)
    new = match_bubbles(chat.bubbles, bubbles_from_ocr(res))
    kept = {b.n for b in new}
    for b in chat.bubbles:
        if b.n not in kept:
            log(f"Cảnh báo: tin {b.n} cũ ({b.ocr_text[:40]!r}) không còn — bỏ meme/sfx/lời sửa của nó")
    chat.bubbles = sorted(new, key=lambda b: (b.box[1], b.box[0]))
    chat.width, chat.height = res["width"], res["height"]
    chat.status_bottom = res.get("status_bottom", 0)
    save_chats(project, data)
    apply_project(project, warn=log)
    log(f"{chat_id}: {len(new)} tin")


@app.command("run")
def cmd_run(project: str, image: Path,
            after: str = typer.Option("end", "--after", help="start | end | seg_NN | chat<k> (ngay sau ảnh đó)")) -> None:
    """Thêm ảnh chat vào project (tạo project trống nếu chưa có)."""
    if not (after in ("start", "end") or __import__("re").fullmatch(r"(?:seg|text|img)_\d{2,}|chat\d+", after)):
        typer.echo("--after phải là start | end | seg_NN | text_NN | img_NN | chat<k>", err=True)
        raise typer.Exit(2)
    try:
        run_image(project, image, after)
    except (RuntimeError, ValueError, FileExistsError) as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(1)


@app.command("redo")
def cmd_redo(project: str, chat_id: str) -> None:
    """OCR lại một ảnh chat, giữ id tin."""
    try:
        redo_image(project, chat_id)
    except RuntimeError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(1)


@app.command("apply")
def cmd_apply(project: str) -> None:
    """Chỉ dựng lại đoạn chat trong timeline từ chats.json (+ đồng bộ DB)."""
    from pipeline.chat import apply_project

    tl = apply_project(project)
    typer.echo(f"{project}: {sum(1 for s in tl.segments if s.kind == 'chat')} đoạn chat")


if __name__ == "__main__":
    app()
