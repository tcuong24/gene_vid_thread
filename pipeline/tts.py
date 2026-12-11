"""TTS edge-tts hoặc VieNeu (`vieneu:<tên>`) + word timings + cache."""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import edge_tts
from rich.console import Console

from pipeline import vieneu
from pipeline.clean import collapse_spaces

console = Console()

# Máy có app VieNeu thì mặc định đọc bằng VieNeu, không thì giữ edge-tts
_USE_VIENEU = vieneu.available()
DEFAULT_POST_VOICE = "vieneu:Ngọc Huyền" if _USE_VIENEU else "vi-VN-HoaiMyNeural"
DEFAULT_COMMENT_VOICE = "vieneu:Hải Đăng" if _USE_VIENEU else "vi-VN-NamMinhNeural"

# 100-nanosecond units -> seconds
HNS = 10_000_000


def require_ffprobe() -> str:
    path = shutil.which("ffprobe")
    if not path:
        raise RuntimeError(
            "Thiếu ffprobe trong PATH. Cài FFmpeg rồi thêm bin vào PATH."
        )
    return path


def require_ffmpeg() -> str:
    path = shutil.which("ffmpeg")
    if not path:
        raise RuntimeError(
            "Thiếu ffmpeg trong PATH. Cài FFmpeg rồi thêm bin vào PATH."
        )
    return path


def probe_duration(audio_path: Path) -> float:
    ffprobe = require_ffprobe()
    cmd = [
        ffprobe,
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(audio_path),
    ]
    out = subprocess.check_output(cmd, text=True).strip()
    return float(out)


def cache_key(text: str, voice: str) -> str:
    """Khoá theo lời đọc (đã gộp khoảng trắng): xuống dòng trong bài chỉ để hiện, không làm đổi khoá."""
    h = hashlib.sha256(f"{voice}\n{collapse_spaces(text)}".encode("utf-8")).hexdigest()[:16]
    return h


def _tokenize(text: str) -> list[str]:
    return [w for w in re.findall(r"\S+", text) if w]


def fallback_word_timings(text: str, duration: float) -> list[dict[str, Any]]:
    """Chia thời gian theo số ký tự từng từ khi không có WordBoundary."""
    words = _tokenize(text)
    if not words or duration <= 0:
        return []
    total_chars = sum(len(w) for w in words) or 1
    cursor = 0.0
    result: list[dict[str, Any]] = []
    for i, w in enumerate(words):
        share = (len(w) / total_chars) * duration
        start = cursor
        end = duration if i == len(words) - 1 else cursor + share
        result.append({"text": w, "start": round(start, 3), "end": round(end, 3)})
        cursor = end
    return result


def words_source(text: str, boundaries: list[dict[str, float]]) -> str:
    """'boundary' nếu WordBoundary đủ chi tiết theo từ, ngược lại 'char_fallback'."""
    if boundaries and len(boundaries) >= max(1, int(len(_tokenize(text)) * 0.6)):
        return "boundary"
    return "char_fallback"


def _merge_boundaries_to_words(
    text: str,
    boundaries: list[dict[str, float]],
    duration: float,
) -> list[dict[str, Any]]:
    """
    boundaries: list {text, start, end} từ WordBoundary.
    Nếu số boundary ~ số từ -> dùng trực tiếp; nếu ít hơn (câu) -> fallback.
    """
    # Heuristic: nếu mỗi boundary gần bằng 1 từ
    if words_source(text, boundaries) == "boundary":
        words: list[dict[str, Any]] = []
        for b in boundaries:
            words.append(
                {
                    "text": b["text"],
                    "start": round(b["start"], 3),
                    "end": round(b["end"], 3),
                }
            )
        return words

    # Boundary theo câu / cụm -> chia theo ký tự trong tổng duration
    return fallback_word_timings(text, duration)


async def _stream_with_retry(
    text: str, voice: str, *, retries: int = 5
) -> tuple[list[bytes], list[dict[str, float]]]:
    """Gọi edge-tts; retry khi 403/mạng (Sec-MS-GEC hay đổi)."""
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            communicate = edge_tts.Communicate(text, voice)
            boundaries: list[dict[str, float]] = []
            audio_chunks: list[bytes] = []
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio_chunks.append(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    # offset/duration đơn vị 100ns
                    start = float(chunk["offset"]) / HNS
                    end = start + float(chunk["duration"]) / HNS
                    boundaries.append(
                        {
                            "text": str(chunk["text"]),
                            "start": start,
                            "end": end,
                        }
                    )
            if not audio_chunks:
                raise RuntimeError(f"edge-tts không trả audio cho: {text[:40]}...")
            return audio_chunks, boundaries
        except Exception as exc:  # noqa: BLE001 — retry mạng/403
            last_err = exc
            # edge-tts hay lỗi "No audio" theo từng đợt ngắn → chờ tăng dần 1.5, 3, 6, 12, 24s
            wait = 1.5 * (2**attempt)
            console.print(
                f"[yellow]TTS retry {attempt + 1}/{retries}: {exc}[/yellow]"
            )
            await asyncio.sleep(wait)
    raise RuntimeError(f"TTS thất bại sau {retries} lần: {last_err}")


def _vieneu_mp3(text: str, voice: str, out_mp3: Path) -> None:
    """VieNeu xuất wav → đổi sang mp3 cho khớp phần còn lại của pipeline."""
    wav = out_mp3.with_suffix(".wav")
    try:
        vieneu.generate_wav(text, voice, wav)
        subprocess.run(
            [require_ffmpeg(), "-v", "error", "-y", "-i", str(wav), "-b:a", "128k", str(out_mp3)],
            check=True,
        )
    finally:
        wav.unlink(missing_ok=True)


async def synthesize_one(
    text: str,
    voice: str,
    out_mp3: Path,
    cache_dir: Path,
    *,
    fresh: bool = False,
) -> dict[str, Any]:
    """Sinh mp3 + words; cache theo hash(text+voice). `fresh`: bỏ qua cache, tạo lại và ghi đè cache."""
    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)
    text = collapse_spaces(text)
    key = cache_key(text, voice)
    cached_mp3 = cache_dir / f"{key}.mp3"
    cached_meta = cache_dir / f"{key}.json"

    if not fresh and cached_mp3.exists() and cached_meta.exists():
        shutil.copy2(cached_mp3, out_mp3)
        meta = json.loads(cached_meta.read_text(encoding="utf-8"))
        # Cập nhật duration thật phòng chỉnh sửa file
        meta["duration"] = probe_duration(out_mp3)
        return meta

    if voice.startswith(vieneu.PREFIX):
        # VieNeu không trả mốc từng từ → words chia theo ký tự
        boundaries: list[dict[str, float]] = []
        await asyncio.to_thread(_vieneu_mp3, text, voice, cached_mp3)
    else:
        audio_chunks, boundaries = await _stream_with_retry(text, voice)
        cached_mp3.write_bytes(b"".join(audio_chunks))
    shutil.copy2(cached_mp3, out_mp3)
    duration = probe_duration(out_mp3)
    words = _merge_boundaries_to_words(text, boundaries, duration)
    meta = {
        "duration": duration,
        "words": words,
        "voice": voice,
        "text": text,
        "words_source": words_source(text, boundaries),
    }
    cached_meta.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


async def synthesize_many(
    items: list[dict[str, str]],
    *,
    audio_dir: Path,
    cache_dir: Path,
    post_voice: str = DEFAULT_POST_VOICE,
    comment_voice: str = DEFAULT_COMMENT_VOICE,
) -> list[dict[str, Any]]:
    """
    items: [{id, kind, text, voice?}] — `voice` (lời sửa tay) thắng giọng mặc định theo kind.
    Trả về list meta gắn id/audio path.
    """
    require_ffprobe()
    require_ffmpeg()

    # Spec: asyncio.gather. Thực tế edge-tts 403/empty nếu nhiều WS cùng lúc,
    # nên Semaphore(1) — vẫn gather nhưng serialize request.
    sem = asyncio.Semaphore(1)

    async def run_one(item: dict[str, str]) -> dict[str, Any]:
        voice = item.get("voice") or (post_voice if item["kind"] == "post" else comment_voice)
        out = audio_dir / f"{item['id']}.mp3"
        async with sem:
            meta = await synthesize_one(item["text"], voice, out, cache_dir)
            await asyncio.sleep(0.25)
        return {
            "id": item["id"],
            "kind": item["kind"],
            "text": item["text"],
            "audio_path": out,
            "duration": meta["duration"],
            "words": meta["words"],
            "voice": voice,
            "cache_key": cache_key(item["text"], voice),
            # Cache cũ chưa ghi words_source; vi-VN hầu như luôn fallback theo ký tự
            "words_source": meta.get("words_source", "char_fallback"),
        }

    return list(await asyncio.gather(*[run_one(i) for i in items]))


def synthesize_many_sync(
    items: list[dict[str, str]],
    **kwargs: Any,
) -> list[dict[str, Any]]:
    return asyncio.run(synthesize_many(items, **kwargs))


if __name__ == "__main__":
    require_ffprobe()
    console.print("[green]ffprobe OK[/green]")
    # Xuống dòng chỉ để hiện: cùng khoá cache với bản một dòng (không phải tạo giọng lại)
    assert cache_key("a b\n\n1. c", "V") == cache_key("a b 1. c", "V") != cache_key("a b 1. d", "V")
    assert cache_key("a b", "V") == hashlib.sha256(b"V\na b").hexdigest()[:16]  # khoá cũ không đổi
    console.print("tts.py smoke ok")
