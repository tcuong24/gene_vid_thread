"""Project / asset / timeline / build / render."""

from __future__ import annotations

import json
import re
import subprocess
import sys
from http import HTTPStatus
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from pipeline import db
from pipeline.paths import ASSETS_DIR, PROJECTS_DIR, ROOT, project_dir, rel, render_dir
from pipeline.server.common import REMOTION_DIR, ApiError
from pipeline.server.jobs import Job, _child_env, _jobs_lock, _running_job, _start_job, _sync_public_cmd, _which
from pipeline.template import VideoTemplate, load_template, save_template
from pipeline.timeline import (
    MusicRef,
    SegmentMedia,
    SpeechText,
    Style,
    Timeline,
    load_timeline,
    stale_parts,
    update_timeline_settings,
)

PROJECT_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
VOICE_RE = re.compile(r"^[A-Za-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z0-9]+$")


def _check_project(name: str) -> str:
    if not PROJECT_RE.match(name):
        raise ApiError(HTTPStatus.BAD_REQUEST, f"Tên project không hợp lệ: {name!r}")
    return name


def list_projects() -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not PROJECTS_DIR.is_dir():
        return out
    for d in sorted(PROJECTS_DIR.iterdir()):
        if not d.is_dir() or not PROJECT_RE.match(d.name):
            continue
        has_timeline = (d / "timeline.json").is_file()
        has_input = (d / "input.json").is_file()
        if not (has_timeline or has_input):
            continue
        renders = []
        rdir = d / "render"
        if rdir.is_dir():
            for f in sorted(rdir.glob("*.mp4")):
                st = f.stat()
                renders.append(
                    {"file": f.name, "path": rel(f), "size": st.st_size, "mtime": int(st.st_mtime)}
                )
        job = _running_job(d.name)
        out.append(
            {
                "name": d.name,
                "has_timeline": has_timeline,
                "has_input": has_input,
                "renders": renders,
                "job": job.info() if job else None,
            }
        )
    return out


def list_assets() -> dict[str, list[str]]:
    result: dict[str, list[str]] = {}
    for kind in db.ASSET_KINDS:
        d = ASSETS_DIR / kind
        files: list[str] = []
        if d.is_dir():
            for p in sorted(d.rglob("*")):
                if p.is_file() and p.name != ".gitkeep":
                    files.append(rel(p))
        result[kind] = files
    return result


def _check_asset(path: str, kind: str) -> str:
    if not isinstance(path, str) or ".." in path.split("/") or "\\" in path:
        raise ApiError(HTTPStatus.BAD_REQUEST, f"Đường dẫn {kind} không hợp lệ: {path!r}")
    if db.asset_kind(path) != kind:
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{kind} phải nằm trong assets/{kind}/: {path!r}")
    if not (ROOT / path).is_file():
        raise ApiError(HTTPStatus.BAD_REQUEST, f"Không thấy file {path}")
    return path


def _sync_public_blocking() -> None:
    cmd, cwd = _sync_public_cmd()
    res = subprocess.run(cmd, cwd=cwd, capture_output=True, check=False)
    if res.returncode != 0:
        raise ApiError(
            HTTPStatus.INTERNAL_SERVER_ERROR,
            "sync-public lỗi: " + res.stderr.decode("utf-8", errors="replace")[-500:],
        )


MAX_SPEECH_CHARS = 600  # khớp max_len mặc định của analyze


def _model(cls: Any, value: Any, what: str) -> Any:
    if not isinstance(value, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{what} phải là object")
    try:
        return cls.model_validate(value)
    except ValidationError as exc:
        msg = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{what} không hợp lệ: {msg}") from exc


def _check_gap(gap: Any) -> float:
    if not isinstance(gap, (int, float)) or isinstance(gap, bool) or not 0 <= gap <= 2:
        raise ApiError(HTTPStatus.BAD_REQUEST, "gap phải là số trong 0..2 (giây)")
    return float(gap)


def _parse_music(m: Any) -> MusicRef | None:
    if not m:
        return None
    music: MusicRef = _model(MusicRef, m, "music")
    _check_asset(music.file, "music")
    if not 0 <= music.volume <= 1:
        raise ApiError(HTTPStatus.BAD_REQUEST, "music.volume phải trong 0..1")
    if music.duck is not None and not 0 <= music.duck <= 1:
        raise ApiError(HTTPStatus.BAD_REQUEST, "music.duck phải trong 0..1")
    return music


def _parse_style(v: Any) -> Style | None:
    if v is None:
        return None
    style: Style = _model(Style, v, "style")
    if not 20 <= style.font_size <= 72:
        raise ApiError(HTTPStatus.BAD_REQUEST, "style.font_size phải trong 20..72")
    return style


def _parse_speech(v: Any, what: str) -> SpeechText | None:
    if v is None:
        return None
    sp: SpeechText = _model(SpeechText, v, what)
    if not VOICE_RE.match(sp.voice):
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{what}.voice không hợp lệ: {sp.voice!r}")
    if len(sp.text) > MAX_SPEECH_CHARS:
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{what}.text dài quá {MAX_SPEECH_CHARS} ký tự")
    return sp


def _parse_media(v: Any, timeline: Timeline) -> dict[str, SegmentMedia]:
    if not isinstance(v, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, "media phải là {seg_id: {meme, sfx}}")
    by_id = {seg.id: seg for seg in timeline.segments}
    out: dict[str, SegmentMedia] = {}
    for seg_id, item in v.items():
        seg = by_id.get(seg_id)
        if seg is None:
            raise ApiError(HTTPStatus.BAD_REQUEST, f"media: không có segment {seg_id!r}")
        m: SegmentMedia = _model(SegmentMedia, item, f"media.{seg_id}")
        if m.meme is not None:
            _check_asset(m.meme.file, "meme")
            if not 0 <= m.meme.at < seg.duration:
                raise ApiError(HTTPStatus.BAD_REQUEST, f"media.{seg_id}.meme.at phải trong 0..{seg.duration:.2f}")
            if not 0.1 <= m.meme.duration <= 30:
                raise ApiError(HTTPStatus.BAD_REQUEST, f"media.{seg_id}.meme.duration phải trong 0.1..30")
        if m.sfx is not None:
            _check_asset(m.sfx.file, "sfx")
            if not 0 <= m.sfx.at < seg.duration:
                raise ApiError(HTTPStatus.BAD_REQUEST, f"media.{seg_id}.sfx.at phải trong 0..{seg.duration:.2f}")
            if m.sfx.volume is not None and not 0 <= m.sfx.volume <= 1:
                raise ApiError(HTTPStatus.BAD_REQUEST, f"media.{seg_id}.sfx.volume phải trong 0..1")
        out[seg_id] = m
    return out


def _parse_overrides(v: Any, timeline: Timeline) -> dict[str, SpeechText | None]:
    if not isinstance(v, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, "overrides phải là {seg_id: {text, voice} | null}")
    ids = {seg.id for seg in timeline.segments}
    out: dict[str, SpeechText | None] = {}
    for seg_id, item in v.items():
        if seg_id not in ids:
            raise ApiError(HTTPStatus.BAD_REQUEST, f"overrides: không có segment {seg_id!r}")
        sp = _parse_speech(item, f"overrides.{seg_id}")
        if sp is not None and not sp.text.strip():
            raise ApiError(HTTPStatus.BAD_REQUEST, f"overrides.{seg_id}.text rỗng")
        out[seg_id] = sp
    return out


def _timeline_response(timeline: Timeline) -> dict[str, Any]:
    return {"timeline": json.loads(timeline.model_dump_json()), "stale": stale_parts(timeline)}


def save_timeline_settings(project: str, body: dict[str, Any]) -> dict[str, Any]:
    """PUT /api/projects/<p>/timeline — chỉ các khoá có trong body được đổi.

    Khoá: bg, music {file, volume, duck?}, gap, style, media {seg: {meme, sfx}},
    overrides {seg: {text, voice} | null}, intro / outro {text, voice, display} | null.
    Trả {timeline, stale}: stale = phần cần "Tạo giọng" (POST .../tts).
    """
    path = project_dir(project) / "timeline.json"
    current = load_timeline(path)
    if current is None:
        raise ApiError(HTTPStatus.NOT_FOUND, f"{project} chưa có timeline.json — build trước")
    with _jobs_lock:
        busy = _running_job(project)
    if busy is not None:
        raise ApiError(HTTPStatus.CONFLICT, f"{project} đang chạy {busy.kind}, lưu sau khi xong")

    # Kiểm tra hết rồi mới ghi: body lỗi ở bất kỳ khoá nào → 400, file không đổi
    kwargs: dict[str, Any] = {}
    if "bg" in body:
        bg = body["bg"]
        kwargs["bg"] = _check_asset(bg, "bg") if bg else None
    if "music" in body:
        kwargs["music"] = _parse_music(body["music"])
    if "gap" in body:
        kwargs["gap"] = _check_gap(body["gap"])
    if "style" in body:
        kwargs["style"] = _parse_style(body["style"])
    if "media" in body:
        kwargs["media"] = _parse_media(body["media"], current)
    if "overrides" in body:
        kwargs["overrides"] = _parse_overrides(body["overrides"], current)
    for name in ("intro", "outro"):
        if name in body:
            kwargs[name] = _parse_speech(body[name], name)

    timeline = update_timeline_settings(path, **kwargs)
    conn = db.connect()
    try:
        db.sync_timeline(conn, project)
    finally:
        conn.close()
    _sync_public_blocking()
    return _timeline_response(timeline)


def start_tts(project: str, body: dict[str, Any]) -> Job:
    """POST /api/projects/<p>/tts {seg?, fresh?} → job `tts`: resynth.py rồi sync-public."""
    timeline = load_timeline(project_dir(project) / "timeline.json")
    if timeline is None:
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{project} chưa có timeline.json — build trước")
    seg = body.get("seg")
    cmd = [sys.executable, "pipeline/resynth.py", project]
    if seg is not None:
        valid = {s.id for s in timeline.segments} | {
            n for n in ("intro", "outro") if getattr(timeline, n) is not None
        }
        if not isinstance(seg, str) or seg not in valid:
            raise ApiError(HTTPStatus.BAD_REQUEST, f"seg không có trong timeline: {seg!r}")
        cmd += ["--seg", seg]
    elif not stale_parts(timeline):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Không có phần nào cần tạo giọng")
    if body.get("fresh"):
        cmd.append("--fresh")
    return _start_job(project, "tts", [(cmd, ROOT), _sync_public_cmd()])


def get_template() -> dict[str, Any] | None:
    t = load_template()
    return json.loads(t.model_dump_json()) if t is not None else None


def put_template(body: dict[str, Any]) -> dict[str, Any]:
    """PUT /api/template — mẫu cho video mới; build.py áp khi project chưa có timeline."""
    t = VideoTemplate(
        bg=_check_asset(body["bg"], "bg") if body.get("bg") else None,
        music=_parse_music(body.get("music")),
        gap=_check_gap(body["gap"]) if body.get("gap") is not None else None,
        style=_parse_style(body.get("style")),
        intro=_parse_speech(body.get("intro"), "intro"),
        outro=_parse_speech(body.get("outro"), "outro"),
    )
    save_template(t)
    return json.loads(t.model_dump_json())


def start_build(project: str, body: dict[str, Any]) -> Job:
    post_id = body.get("post_id")
    if post_id is not None and (not isinstance(post_id, int) or isinstance(post_id, bool) or post_id < 1):
        raise ApiError(HTTPStatus.BAD_REQUEST, "post_id phải là số nguyên dương")
    manual = bool(body.get("manual", True)) and post_id is None
    url = str(body.get("url") or "").strip()
    if post_id is not None:
        url = "manual://local"  # bỏ qua: build.py --post lấy bài từ DB
    elif manual:
        url = "manual://local"
        if not (project_dir(project) / "input.json").is_file():
            raise ApiError(HTTPStatus.BAD_REQUEST, f"--manual nhưng {project} chưa có input.json")
    elif not re.match(r"^https?://", url):
        raise ApiError(HTTPStatus.BAD_REQUEST, "URL Threads phải bắt đầu bằng http(s)://")

    cmd = [sys.executable, "pipeline/build.py", url, project]
    if post_id is not None:
        cmd += ["--post", str(post_id)]
    elif manual:
        cmd.append("--manual")
    if "max_comments" in body:
        n = body["max_comments"]
        if not isinstance(n, int) or isinstance(n, bool) or not 0 <= n <= 100:
            raise ApiError(HTTPStatus.BAD_REQUEST, "max_comments phải là số nguyên 0..100")
        cmd += ["--max-comments", str(n)]
    for key, flag in (("post_voice", "--post-voice"), ("comment_voice", "--comment-voice")):
        v = body.get(key)
        if v:
            if not isinstance(v, str) or not VOICE_RE.match(v):
                raise ApiError(HTTPStatus.BAD_REQUEST, f"{key} không hợp lệ: {v!r}")
            cmd += [flag, v]
    # Gap: ưu tiên body; không có thì giữ gap đang lưu trong timeline
    # (build.py lấy gap từ --gap, merge_preserve_manual không giữ gap cũ).
    gap = body.get("gap")
    if gap is None:
        old = load_timeline(project_dir(project) / "timeline.json")
        gap = old.gap if old is not None else None
    if gap is not None:
        if not isinstance(gap, (int, float)) or isinstance(gap, bool) or not 0 <= gap <= 2:
            raise ApiError(HTTPStatus.BAD_REQUEST, "gap phải là số trong 0..2 (giây)")
        cmd += ["--gap", str(float(gap))]

    steps = [(cmd, ROOT), _sync_public_cmd()]
    return _start_job(project, "build", steps)


def start_render(project: str, body: dict[str, Any]) -> Job:
    if not (project_dir(project) / "timeline.json").is_file():
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{project} chưa có timeline.json — build trước")
    preview = bool(body.get("preview", False))
    anonymize = bool(body.get("anonymize", False))
    kind = "render_preview" if preview else "render"
    rdir = render_dir(project)
    rdir.mkdir(parents=True, exist_ok=True)
    out = rdir / ("preview_10s.mp4" if preview else "out.mp4")
    # Props qua file: tránh lỗi quote JSON khi npx.cmd đi qua cmd.exe trên Windows
    props_path = rdir / "props.json"
    props_path.write_text(json.dumps({"project": project, "anonymize": anonymize}), encoding="utf-8")

    render_cmd = [
        _which("npx"),
        "remotion",
        "render",
        "src/index.ts",
        "ThreadsVideo",
        str(out),
        f"--props={props_path}",
    ]
    if preview:
        render_cmd.append("--frames=0-299")
    steps = [_sync_public_cmd(), (render_cmd, REMOTION_DIR)]

    conn = db.connect()
    try:
        project_id = db.ensure_project(conn, project)
        run_id = db.start_run(
            conn, project_id=project_id, kind=kind, args={"preview": preview, "anonymize": anonymize, "out": rel(out)}
        )
    finally:
        conn.close()

    log_path = rdir / f"{kind}.log"

    def on_done(job: Job, status: str, duration_s: float) -> None:
        log_path.write_text("\n".join(job.lines) + "\n", encoding="utf-8")
        c = db.connect()
        try:
            db.finish_run(
                c,
                run_id,
                status="ok" if status == "ok" else "failed",
                output_rel=rel(out) if status == "ok" and out.is_file() else None,
                duration_s=duration_s,
                error=None if status == "ok" else ("cancelled" if status == "cancelled" else f"exit {job.code}"),
                log_rel=rel(log_path),
            )
        finally:
            c.close()

    try:
        return _start_job(project, kind, steps, on_done)
    except ApiError:
        # Không chạy được (đang bận) → đóng dòng runs vừa mở
        c = db.connect()
        try:
            db.finish_run(c, run_id, status="failed", error="busy")
        finally:
            c.close()
        raise
