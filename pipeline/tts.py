"""TTS edge-tts hoặc VieNeu (`vieneu:<tên>`) + word timings + cache."""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
import shutil
import subprocess
from difflib import SequenceMatcher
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


# --- Mốc từ theo chỗ ngắt nghỉ thật trong audio (giọng không trả mốc từng từ, vd. VieNeu) ---

PACE_VERSION = 1  # ghi vào meta cache; cache cũ (chia đều theo ký tự) được tính lại khi đọc
PAUSE_DB = -35  # dưới mức này coi là lặng
PAUSE_MIN = 0.12  # lặng ngắn hơn (giây) không tính là chỗ nghỉ
_STRONG_END = re.compile(r"[.!?…]+[\"'”’)\]]*$")
_WEAK_END = re.compile(r"[,;:–—]+[\"'”’)\]]*$")


def detect_pauses(audio_path: Path) -> list[tuple[float, float]]:
    """Các khoảng lặng (bắt đầu, kết thúc) trong audio bằng ffmpeg silencedetect."""
    cmd = [
        require_ffmpeg(), "-hide_banner", "-nostats", "-i", str(audio_path),
        "-af", f"silencedetect=noise={PAUSE_DB}dB:d={PAUSE_MIN}", "-f", "null", "-",
    ]
    log = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=True).stderr
    out: list[tuple[float, float]] = []
    start: float | None = None
    for kind, val in re.findall(r"silence_(start|end): (-?[\d.]+)", log):
        if kind == "start":
            start = max(0.0, float(val))
        elif start is not None:
            out.append((start, float(val)))
            start = None
    if start is not None:  # lặng tới hết file
        out.append((start, float("inf")))
    return out


def _weight(word: str) -> float:
    """Độ dài đọc ước lượng của một từ: số chữ cái + 2 (mỗi tiếng có thời gian nền, dấu câu không tính)."""
    return len(re.sub(r"\W+", "", word)) + 2


def paced_word_timings(text: str, duration: float, pauses: list[tuple[float, float]]) -> list[dict[str, Any]]:
    """Mốc từng từ khi giọng không trả mốc: neo dấu câu vào chỗ nghỉ thật, phần còn lại chia theo độ dài từ.

    - Bỏ lặng đầu / cuối file; chỗ nghỉ ở giữa được ghép (giữ thứ tự) với dấu câu gần nó nhất
      (quy hoạch động trên "thời gian có tiếng", tức đã trừ các chỗ nghỉ).
    - Mỗi cụm giữa hai neo chia theo `_weight` trên thời gian có tiếng của cụm; chỗ nghỉ không ghép được
      (lấy hơi giữa câu) không tính giờ cho từ nào.
    - Từ có thể không liền nhau: giữa hai từ là chỗ nghỉ (phụ đề giữ từ trước đó).
    """
    words = _tokenize(text)
    if not words or duration <= 0:
        return []
    lo, hi = 0.0, duration
    inner: list[tuple[float, float]] = []
    for s, e in pauses:
        if s <= 0.05:
            lo = max(lo, min(e, duration))
        elif e >= duration - 0.05:
            hi = min(hi, s)
        else:
            inner.append((s, e))
    if hi - lo < 0.2 * len(words) ** 0.5:  # dò lặng hỏng (file gần như im) → chia đều như cũ
        return fallback_word_timings(text, duration)
    inner = [(s, e) for s, e in inner if lo < s and e < hi]

    weights = [_weight(w) for w in words]
    total_w = sum(weights)
    voiced_total = (hi - lo) - sum(e - s for s, e in inner)

    # Vị trí (theo thời gian có tiếng) của chỗ nghỉ và của ranh giới sau mỗi từ có dấu câu
    pause_v: list[float] = []
    acc = 0.0
    prev = lo
    for s, e in inner:
        acc += s - prev
        pause_v.append(acc)
        prev = e
    bounds: list[tuple[int, float, float]] = []  # (chỉ số từ cuối cụm, vị trí, giá bỏ qua)
    cum = 0.0
    for i, w in enumerate(words[:-1]):
        cum += weights[i]
        skip = 0.3 if _STRONG_END.search(w) else 0.1 if _WEAK_END.search(w) else None
        if skip is not None:
            bounds.append((i, cum / total_w * voiced_total, skip))

    # dp[p][b]: giá nhỏ nhất khi đã xét p chỗ nghỉ đầu và b ranh giới đầu
    skip_pause = 0.8
    n_p, n_b = len(inner), len(bounds)
    inf = float("inf")
    dp = [[inf] * (n_b + 1) for _ in range(n_p + 1)]
    back: list[list[str]] = [[""] * (n_b + 1) for _ in range(n_p + 1)]
    dp[0][0] = 0.0
    for p in range(n_p + 1):
        for b in range(n_b + 1):
            cur = dp[p][b]
            if cur == inf:
                continue
            if p < n_p and cur + skip_pause < dp[p + 1][b]:
                dp[p + 1][b], back[p + 1][b] = cur + skip_pause, "p"
            if b < n_b and cur + bounds[b][2] < dp[p][b + 1]:
                dp[p][b + 1], back[p][b + 1] = cur + bounds[b][2], "b"
            if p < n_p and b < n_b:
                c = cur + abs(pause_v[p] - bounds[b][1])
                if c < dp[p + 1][b + 1]:
                    dp[p + 1][b + 1], back[p + 1][b + 1] = c, "m"
    anchors: list[tuple[int, int]] = []  # (chỉ số từ cuối cụm, chỉ số chỗ nghỉ)
    p, b = n_p, n_b
    while p or b:
        step = back[p][b]
        if step == "m":
            anchors.append((bounds[b - 1][0], p - 1))
            p, b = p - 1, b - 1
        elif step == "p":
            p -= 1
        else:
            b -= 1
    anchors.reverse()

    result: list[dict[str, Any]] = []
    first, t0 = 0, lo
    for last, t1, nxt in [(i, inner[k][0], inner[k][1]) for i, k in anchors] + [(len(words) - 1, hi, hi)]:
        gaps = [(s, e) for s, e in inner if t0 <= s and e <= t1]

        def at(v: float, *, after: bool, t0: float = t0, gaps: list[tuple[float, float]] = gaps) -> float:
            """Thời gian có tiếng v (tính từ t0) → giây thật; `after`: đúng mép chỗ nghỉ thì lấy sau nghỉ."""
            t = t0 + v
            for s, e in gaps:
                if t > s or (after and t >= s):
                    t += e - s
            return t

        chunk_w = sum(weights[first:last + 1])
        span = (t1 - t0) - sum(e - s for s, e in gaps)
        cw = 0.0
        for i in range(first, last + 1):
            start = at(cw / chunk_w * span, after=True)
            cw += weights[i]
            end = t1 if i == last else at(cw / chunk_w * span, after=False)
            result.append({"text": words[i], "start": round(start, 3), "end": round(max(end, start), 3)})
        first, t0 = last + 1, nxt
    return result


def pace_words(text: str, audio_path: Path, duration: float) -> list[dict[str, Any]]:
    """`paced_word_timings` với chỗ nghỉ dò từ file; ffmpeg lỗi → chia đều theo ký tự như cũ."""
    try:
        pauses = detect_pauses(audio_path)
    except (OSError, subprocess.CalledProcessError, RuntimeError) as exc:
        console.print(f"[yellow]Không dò được chỗ nghỉ ({exc}) — chia mốc từ theo ký tự[/yellow]")
        return fallback_word_timings(text, duration)
    return paced_word_timings(text, duration, pauses)


def align_words(text: str, speech: str | None, words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Mốc từng từ của chữ HIỆN (`text`) khi giọng đọc lời khác (`speech`, `words` = mốc của lời đọc).

    Từ giống nhau lấy đúng mốc của nó; cụm khác nhau ("10k" ↔ "mười nghìn") chia chung khoảng thời gian của cụm
    lời đọc; chữ hiện mà không đọc (emoji, ký hiệu) đi chung với từ đứng trước.
    """
    if not speech or not words:
        return words
    shown = _tokenize(text)

    def norm(w: str) -> str:
        return re.sub(r"\W+", "", w).lower() or w

    # [các từ hiện, bắt đầu, kết thúc]
    groups: list[tuple[list[str], float, float]] = []
    pending: list[str] = []  # chữ không đọc ở ngay đầu → gộp vào cụm đầu tiên
    lead: float | None = None  # lời đọc thêm ở ngay đầu → cụm đầu tiên bắt đầu từ đó
    ops = SequenceMatcher(None, [norm(w) for w in shown], [norm(w["text"]) for w in words], autojunk=False).get_opcodes()
    for op, i1, i2, j1, j2 in ops:
        if op == "delete":
            if groups:
                groups[-1][0].extend(shown[i1:i2])
            else:
                pending = shown[i1:i2]
        elif op == "insert":
            if groups:
                toks, start, _ = groups[-1]
                groups[-1] = (toks, start, words[j2 - 1]["end"])
            else:
                lead = words[j1]["start"]
        else:
            # "equal": từng từ một cụm; "replace": cả đoạn một cụm
            spans = [(i, i + 1, j, j + 1) for i, j in zip(range(i1, i2), range(j1, j2))] if op == "equal" else [(i1, i2, j1, j2)]
            for a, b, c, d in spans:
                start = words[c]["start"] if lead is None else lead
                groups.append((pending + shown[a:b], start, words[d - 1]["end"]))
                pending, lead = [], None
    out: list[dict[str, Any]] = []
    for toks, start, end in groups:
        for w in fallback_word_timings(" ".join(toks), end - start) or [{"text": t, "start": 0.0, "end": 0.0} for t in toks]:
            out.append({"text": w["text"], "start": round(start + w["start"], 3), "end": round(start + w["end"], 3)})
    # Chữ hiện không có từ nào được đọc (hiếm) → chia đều cả đoạn
    return out or fallback_word_timings(text, words[-1]["end"])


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
        if meta.get("words_source", "char_fallback") == "char_fallback" and meta.get("pace") != PACE_VERSION:
            # Cache cũ chia mốc đều theo ký tự → tính lại theo chỗ nghỉ thật (không tạo giọng lại)
            meta["words"] = pace_words(text, out_mp3, meta["duration"])
            meta["pace"] = PACE_VERSION
            cached_meta.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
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
    source = words_source(text, boundaries)
    words = _merge_boundaries_to_words(text, boundaries, duration) if source == "boundary" else pace_words(text, out_mp3, duration)
    meta = {
        "duration": duration,
        "words": words,
        "voice": voice,
        "text": text,
        "words_source": source,
        "pace": PACE_VERSION,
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
    # Lời đọc khác chữ hiện: giữ chữ hiện, mốc theo lời đọc
    spoken = "không được mười nghìn đâu nha"
    w = [{"text": t, "start": float(i), "end": float(i + 1)} for i, t in enumerate(spoken.split())]
    got = [(x["text"], x["start"], x["end"]) for x in align_words("ko được 10k 😂 đâu", spoken, w)]
    assert got == [("ko", 0.0, 1.0), ("được", 1.0, 2.0), ("10k", 2.0, 3.5), ("😂", 3.5, 4.0), ("đâu", 4.0, 6.0)], got
    assert align_words("a b", None, w) is w
    assert [x["text"] for x in align_words("1 2", "một hai", w[:2])] == ["1", "2"]
    assert [x["text"] for x in align_words("😂 ok nha", "ok nha", [{"text": "ok", "start": 0.0, "end": 1.0}, {"text": "nha", "start": 1.0, "end": 2.0}])] == ["😂", "ok", "nha"]
    # Mốc theo chỗ nghỉ: dấu câu neo vào chỗ nghỉ thật, lặng đầu/cuối không tính, nghỉ lấy hơi không ghép
    pw = paced_word_timings("aa bb, cc dd. ee ff", 10.0, [(0.0, 0.5), (3.0, 3.6), (6.4, 7.0), (8.0, 8.2), (9.5, 10.0)])
    got = {w["text"]: (w["start"], w["end"]) for w in pw}
    assert got["aa"][0] == 0.5 and got["bb,"][1] == 3.0 and got["cc"][0] == 3.6, got
    assert got["dd."][1] == 6.4 and got["ee"][0] == 7.0 and got["ff"][1] == 9.5, got
    assert all(not (8.0 < w["start"] < 8.2) for w in pw), pw  # không từ nào bắt đầu giữa chỗ lấy hơi
    assert all(a["end"] <= b["start"] for a, b in zip(pw, pw[1:])), pw
    assert paced_word_timings("a b", 2.0, []) == [{"text": "a", "start": 0.0, "end": 1.0}, {"text": "b", "start": 1.0, "end": 2.0}]
    console.print("tts.py smoke ok")
