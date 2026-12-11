"""Phần không cần trình duyệt: kiểm tra link, bóc dữ liệu video từ trang, tải luồng MP4, xuất cookie."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from pipeline.paths import ASSETS_DIR, ROOT

MAX_LINKS = 100
CHUNK = 256 * 1024
MIN_VIDEO_BYTES = 1000

# Link người dùng dán: tiktok.com (www / m) và link rút gọn vm. / vt.
LINK_RX = re.compile(r"^https?://(?:(?:www|m|vm|vt)\.)?tiktok\.com/\S+$", re.IGNORECASE)
VIDEO_ID_RX = re.compile(r"/video/(\d{15,22})")

# Chỉ tải từ máy chủ của TikTok, và chỉ gửi cookie tới các máy chủ đó
ALLOWED_HOST_SUFFIX = (
    "tiktok.com", "tiktokcdn.com", "tiktokcdn-us.com", "tiktokv.com", "tiktokv.us", "byteoversea.com", "ibytedtos.com",
)

Log = Callable[[str], None]
Progress = Callable[[int], None]


class DownloadError(Exception):
    pass


class AudioError(Exception):
    pass


# Âm thanh tách ra lưu ở assets/<loại>/tiktok/ (music = nhạc nền, sfx = hiệu ứng)
AUDIO_KINDS = ("music", "sfx")


def split_links(raw: str | list[str]) -> tuple[list[str], list[str]]:
    """Tách link (xuống dòng / khoảng trắng / , ;), bỏ trùng giữ thứ tự → (hợp lệ, sai)."""
    parts = re.split(r"[\s,;]+", raw) if isinstance(raw, str) else [p.strip() for x in raw for p in re.split(r"[\s,;]+", x)]
    seen: list[str] = []
    for p in parts:
        p = p.strip()
        if p and p not in seen:
            seen.append(p)
    return [u for u in seen if LINK_RX.match(u)], [u for u in seen if not LINK_RX.match(u)]


def video_id_from_url(url: str) -> str:
    m = VIDEO_ID_RX.search(url)
    return m.group(1) if m else ""


def resolve_dest(dest: str) -> Path:
    """Thư mục lưu phải nằm trong assets/ của dự án (relative, không `..`, không đường dẫn tuyệt đối)."""
    d = (dest or "").strip().replace("\\", "/").strip("/")
    if not d or Path(d).is_absolute() or ":" in d:
        raise ValueError("Thư mục lưu phải là đường dẫn relative, vd. assets/bg/tiktok")
    path = (ROOT / d).resolve()
    assets = ASSETS_DIR.resolve()
    if path == assets or assets not in path.parents:
        raise ValueError("Thư mục lưu phải nằm trong assets/ (vd. assets/bg/tiktok)")
    return path


def audio_dest(kind: str) -> Path:
    if kind not in AUDIO_KINDS:
        raise ValueError(f"`audio` phải là một trong {', '.join(AUDIO_KINDS)} (hoặc để trống)")
    return ASSETS_DIR / kind / "tiktok"


def host_allowed(url: str) -> bool:
    p = urlparse(url)
    host = (p.hostname or "").lower()
    return p.scheme == "https" and any(host == s or host.endswith("." + s) for s in ALLOWED_HOST_SUFFIX)


def cookie_header(cookies: list[dict[str, Any]], url: str) -> str:
    """Header Cookie cho `url` từ danh sách cookie của Playwright (khớp theo domain)."""
    host = (urlparse(url).hostname or "").lower()
    pairs = []
    for c in cookies:
        dom = str(c.get("domain", "")).lstrip(".").lower()
        if dom and (host == dom or host.endswith("." + dom)):
            pairs.append(f"{c['name']}={c['value']}")
    return "; ".join(pairs)


def write_netscape_cookies(cookies: list[dict[str, Any]], path: Path) -> None:
    """File cookie dạng Netscape cho yt-dlp (chỉ cookie của TikTok)."""
    lines = ["# Netscape HTTP Cookie File"]
    for c in cookies:
        dom = str(c.get("domain", ""))
        if "tiktok" not in dom:
            continue
        flag = "TRUE" if dom.startswith(".") else "FALSE"
        secure = "TRUE" if c.get("secure") else "FALSE"
        exp = int(c.get("expires") or 0)
        prefix = "#HttpOnly_" if c.get("httpOnly") else ""
        lines.append(f"{prefix}{dom}\t{flag}\t{c.get('path', '/')}\t{secure}\t{max(exp, 0)}\t{c['name']}\t{c['value']}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


# --- Bóc dữ liệu video từ trang ---

def find_item_struct(data: Any) -> dict[str, Any] | None:
    """`__UNIVERSAL_DATA_FOR_REHYDRATION__` → itemStruct của video (None nếu trang không phải trang video)."""
    try:
        detail = data["__DEFAULT_SCOPE__"]["webapp.video-detail"]
    except (KeyError, TypeError):
        return None
    if not isinstance(detail, dict):
        return None
    item = (detail.get("itemInfo") or {}).get("itemStruct")
    return item if isinstance(item, dict) and item.get("id") else None


def video_error(data: Any) -> str:
    """Lý do trang video không có dữ liệu (video bị xoá / riêng tư) nếu TikTok có ghi."""
    try:
        detail = data["__DEFAULT_SCOPE__"]["webapp.video-detail"]
    except (KeyError, TypeError):
        return ""
    if isinstance(detail, dict) and detail.get("statusCode") not in (None, 0):
        return str(detail.get("statusMsg") or f"TikTok trả mã {detail.get('statusCode')} (video bị xoá hoặc riêng tư)")
    return ""


def play_urls(item: dict[str, Any]) -> list[str]:
    """Link MP4 không logo theo thứ tự ưu tiên: H.264 (bitrate cao trước) → luồng khác → playAddr → downloadAddr."""
    video = item.get("video") or {}
    h264: list[tuple[int, str]] = []
    other: list[tuple[int, str]] = []
    for br in video.get("bitrateInfo") or []:
        addr = (br.get("PlayAddr") or {}).get("UrlList") or []
        rate = int(br.get("Bitrate") or 0)
        codec = str(br.get("CodecType") or br.get("QualityType") or "").lower()
        bucket = h264 if ("h264" in codec or "avc" in codec) else other
        bucket.extend((rate, u) for u in addr if isinstance(u, str))
    out: list[str] = []
    for _, u in sorted(h264, key=lambda x: -x[0]) + sorted(other, key=lambda x: -x[0]):
        out.append(u)
    for key in ("playAddr", "downloadAddr"):
        v = video.get(key)
        if isinstance(v, str):
            out.append(v)
    seen: list[str] = []
    for u in out:
        if u and u not in seen:
            seen.append(u)
    return seen


def music_urls(item: dict[str, Any]) -> list[str]:
    """Link nhạc gốc đầy đủ (không bị cắt theo độ dài video). Rỗng nếu TikTok không cho (nhạc bản quyền…)."""
    music = item.get("music") or {}
    out: list[str] = []
    for key in ("playUrl", "playUrlBackup"):
        v = music.get(key)
        if isinstance(v, str) and v and v not in out:
            out.append(v)
    return out


def item_info(item: dict[str, Any]) -> dict[str, str]:
    return {
        "id": str(item.get("id") or ""),
        "author": str((item.get("author") or {}).get("uniqueId") or ""),
        "caption": str(item.get("desc") or "").strip(),
    }


# --- Tải luồng ---

def valid_video_file(path: Path) -> bool:
    try:
        if path.stat().st_size <= MIN_VIDEO_BYTES:
            return False
        head = path.read_bytes()[:64].lstrip().lower()
    except OSError:
        return False
    return not (head.startswith(b"<html") or head.startswith(b"<!doctype") or head.startswith(b"{"))


def download_stream(
    url: str,
    dest: Path,
    *,
    user_agent: str,
    cookies: str,
    on_progress: Progress | None = None,
    timeout: int = 30,
) -> int:
    """Tải `url` về `dest` (ghi .part rồi đổi tên). Trả số byte. Lỗi → DownloadError, không để lại file dở."""
    if not host_allowed(url):
        raise DownloadError(f"Bỏ qua link không thuộc TikTok: {urlparse(url).hostname}")
    headers = {
        "User-Agent": user_agent,
        "Referer": "https://www.tiktok.com/",
        "Origin": "https://www.tiktok.com",
        "Range": "bytes=0-",
        "Sec-Fetch-Dest": "video",
        "Accept": "*/*",
    }
    if cookies:
        headers["Cookie"] = cookies
    part = dest.with_name(dest.name + ".part")
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as resp:
            ctype = (resp.headers.get("Content-Type") or "").lower()
            if ctype.startswith("text/") or "json" in ctype:
                raise DownloadError(f"CDN trả {ctype or 'không rõ'} thay vì video")
            total = _total_size(resp.headers.get("Content-Range"), resp.headers.get("Content-Length"))
            size = 0
            last = -1
            with part.open("wb") as fh:
                while True:
                    buf = resp.read(CHUNK)
                    if not buf:
                        break
                    fh.write(buf)
                    size += len(buf)
                    if on_progress and total:
                        pct = min(99, int(size * 100 / total))
                        if pct != last:
                            last = pct
                            on_progress(pct)
        if not valid_video_file(part):
            raise DownloadError("File tải về không phải video hợp lệ")
        os.replace(part, dest)
        return size
    except urllib.error.HTTPError as exc:
        raise DownloadError(f"HTTP {exc.code}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise DownloadError(f"Lỗi mạng: {getattr(exc, 'reason', exc)}") from exc
    finally:
        part.unlink(missing_ok=True)


def extract_audio(video: Path, out: Path) -> None:
    """Tách âm thanh của `video` ra `out` (.mp3) bằng ffmpeg. Video không có tiếng / ffmpeg lỗi → AudioError."""
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg is None:
        raise AudioError("Không tìm thấy ffmpeg trong PATH")
    out.parent.mkdir(parents=True, exist_ok=True)
    part = out.with_name(out.name + ".part")
    try:
        proc = subprocess.run(
            [ffmpeg, "-y", "-v", "error", "-i", str(video), "-vn", "-map", "0:a:0", "-c:a", "libmp3lame", "-q:a", "2",
             "-f", "mp3", str(part)],
            capture_output=True, text=True, timeout=300, check=False,
        )
        if proc.returncode != 0:
            msg = (proc.stderr or "").strip()
            if "matches no streams" in msg or "does not contain any stream" in msg:
                raise AudioError("Video không có âm thanh")
            raise AudioError(f"ffmpeg lỗi: {msg.splitlines()[-1] if msg else proc.returncode}")
        if not part.is_file() or part.stat().st_size <= MIN_VIDEO_BYTES:
            raise AudioError("File âm thanh tạo ra rỗng")
        os.replace(part, out)
    except subprocess.TimeoutExpired as exc:
        raise AudioError("ffmpeg chạy quá lâu") from exc
    finally:
        part.unlink(missing_ok=True)


def _total_size(content_range: str | None, content_length: str | None) -> int:
    if content_range and "/" in content_range:
        tail = content_range.rsplit("/", 1)[1]
        if tail.isdigit():
            return int(tail)
    return int(content_length) if content_length and content_length.isdigit() else 0
