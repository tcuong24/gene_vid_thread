"""Chuỗi bài viết: phần tự nối + ảnh → dữ liệu cho build (gộp phần chỉ ảnh, copy ảnh vào project, ngân sách)."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any, Callable

from pipeline.paths import DATA_DIR, PROJECTS_DIR, ROOT
from pipeline.timeline import ImageIn, PartInput, PostInput

SILENT_SECONDS = 2.0  # bài gốc chỉ có ảnh: hiện ảnh im lặng chừng này giây


def fold_image_only(post: PostInput, parts: list[PartInput]) -> tuple[PostInput, list[PartInput]]:
    """Phần không có chữ: ảnh gộp vào phần có chữ ngay trước (hoặc bài gốc), bỏ phần đó. Không sửa input."""
    post = post.model_copy(deep=True)
    kept: list[PartInput] = []
    for part in parts:
        if part.text.strip():
            kept.append(part.model_copy(deep=True))
        else:
            target = kept[-1] if kept else post
            target.images = [*target.images, *part.images]
    return post, kept


def thread_reserved_seconds(parts: list[PartInput], *, chars_per_sec: float, gap: float) -> float:
    """Thời lượng ước tính của các phần tự nối + khoảng nghỉ trước mỗi phần (trừ khỏi ngân sách comment).

    Phần chỉ có ảnh bị gộp vào phần trước (`fold_image_only`) nên không tính.
    """
    from pipeline.analyze import estimate_duration

    return sum(estimate_duration(p.text, chars_per_sec) + gap for p in parts if p.text.strip())


def comment_budget_left(target: float, *, reserved: float, post_text: str, chars_per_sec: float) -> float:
    """Giây còn lại cho comment tự chọn = mục tiêu − phần đã dành − bài gốc (cùng cách tính với `analyze`)."""
    from pipeline.analyze import estimate_duration
    from pipeline.clean import clean_text

    return target - reserved - estimate_duration(clean_text(post_text), chars_per_sec)


def existing_images(
    images: list[ImageIn], *, root: Path = ROOT, warn: Callable[[str], None] = print,
) -> list[ImageIn]:
    """Bỏ ảnh không có file (input.json nhập tay / project bị xoá ảnh), kèm cảnh báo."""
    out: list[ImageIn] = []
    for im in images:
        if (root / im.file).is_file():
            out.append(im)
        else:
            warn(f"Không có ảnh {im.file} — bỏ khỏi video")
    return out


def _copy_media(project: str, rel: str | None, *, data_dir: Path, projects_dir: Path) -> str | None:
    """`data/<rel>` → `projects/<p>/images/<thư mục>_<file>`, trả đường dẫn relative public/; mất cả hai bản → None."""
    if not rel:
        return None
    src = data_dir / rel
    dest = projects_dir / project / "images" / f"{src.parent.name}_{src.name}"
    if src.is_file() and (not dest.exists() or src.stat().st_mtime > dest.stat().st_mtime):
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
    return f"projects/{project}/images/{dest.name}" if dest.is_file() else None


def copy_avatars(
    project: str, paths: dict[str, str], *, data_dir: Path = DATA_DIR, projects_dir: Path = PROJECTS_DIR,
) -> dict[str, str]:
    """author → local_path (DB) thành author → file trong project; thiếu file thì bỏ (thẻ vẽ hình người mặc định)."""
    copied = {a: _copy_media(project, rel, data_dir=data_dir, projects_dir=projects_dir) for a, rel in paths.items()}
    return {a: f for a, f in copied.items() if f is not None}


def copy_images(
    project: str,
    media_rows: list[dict[str, Any]],
    *,
    data_dir: Path = DATA_DIR,
    projects_dir: Path = PROJECTS_DIR,
    warn: Callable[[str], None] = print,
) -> list[ImageIn]:
    """Copy ảnh đã tải (`data/<local_path>`) vào `projects/<p>/images/<code>_<part>_<idx>.<ext>`.

    Bản copy có rồi thì giữ, trừ khi ảnh gốc mới hơn (cào lại ra ảnh khác). Ảnh gốc đã mất mà còn bản copy → dùng
    bản copy. Dòng tải lỗi (local_path NULL) hoặc mất cả hai → bỏ, cảnh báo.
    """
    out: list[ImageIn] = []
    for row in media_rows:
        rel = row.get("local_path")
        file = _copy_media(project, rel, data_dir=data_dir, projects_dir=projects_dir)
        if file is None:
            warn(f"Ảnh phần {row.get('part_idx')} #{row.get('idx')} không có file ({rel or 'tải lỗi'}) — bỏ qua")
            continue
        out.append(ImageIn(file=file, width=int(row["width"] or 1),
                           height=int(row["height"] or 1)))
    return out


def silent_audio(path: Path, seconds: float = SILENT_SECONDS) -> None:
    """mp3 im lặng (bài gốc chỉ có ảnh) bằng ffmpeg `anullsrc`."""
    from pipeline.tts import require_ffmpeg

    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [require_ffmpeg(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono",
         "-t", f"{seconds:.3f}", "-q:a", "9", str(path)],
        check=True,
    )


if __name__ == "__main__":
    import tempfile
    from pathlib import Path

    from pipeline.analyze import estimate_duration
    from pipeline.timeline import ImageIn, PartInput, PostInput

    a, b, c = (ImageIn(file=f"f{i}.jpg", width=1, height=1) for i in range(3))
    post = PostInput(author="x", text="bài", images=[a])
    parts = [PartInput(idx=2, text="phần hai", images=[b]), PartInput(idx=3, text="  ", images=[c]),
             PartInput(idx=4, text="phần bốn")]
    p2, kept = fold_image_only(post, parts)
    assert [p.idx for p in kept] == [2, 4] and kept[0].images == [b, c] and p2.images == [a], kept
    _, kept = fold_image_only(post, [PartInput(idx=2, text="", images=[b])])
    assert kept == [] and _.images == [a, b]  # phần chỉ ảnh ngay sau bài gốc → ảnh về bài gốc
    assert parts[0].images == [b]  # không sửa input
    # Mỗi phần tốn thêm một khoảng nghỉ; phần chỉ ảnh bị gộp nên không tốn gì
    assert abs(thread_reserved_seconds(parts, chars_per_sec=14.0, gap=0.4)
               - (estimate_duration("phần hai", 14.0) + estimate_duration("phần bốn", 14.0) + 0.8)) < 1e-9
    # 100s, bài gốc 30s + chuỗi 75s → đã vượt dù riêng chuỗi thì chưa
    assert comment_budget_left(100, reserved=75, post_text="x" * 300, chars_per_sec=10) == -5

    with tempfile.TemporaryDirectory() as tmp:
        data, proj = Path(tmp) / "data", Path(tmp) / "projects"
        (data / "media" / "CODE").mkdir(parents=True)
        (data / "media" / "CODE" / "1_0.jpg").write_bytes(b"x")
        rows = [{"part_idx": 1, "idx": 0, "local_path": "media/CODE/1_0.jpg", "width": 10, "height": 5},
                {"part_idx": 1, "idx": 1, "local_path": None, "width": 10, "height": 5},
                {"part_idx": 1, "idx": 2, "local_path": "media/CODE/mất.jpg", "width": 10, "height": 5}]
        warns: list[str] = []
        imgs = copy_images("p", rows, data_dir=data, projects_dir=proj, warn=warns.append)
        assert [i.file for i in imgs] == ["projects/p/images/CODE_1_0.jpg"], imgs
        assert (proj / "p" / "images" / "CODE_1_0.jpg").read_bytes() == b"x" and len(warns) == 2, warns
        assert copy_images("p", rows[:1], data_dir=data, projects_dir=proj, warn=warns.append) == imgs  # có rồi thì thôi

        # data/media bị dọn nhưng project còn bản copy → vẫn dùng
        (data / "media" / "CODE" / "1_0.jpg").write_bytes(b"moi")  # ảnh gốc đổi → cập nhật bản copy
        copy_images("p", rows[:1], data_dir=data, projects_dir=proj, warn=warns.append)
        assert (proj / "p" / "images" / "CODE_1_0.jpg").read_bytes() == b"moi"
        (data / "media" / "CODE" / "1_0.jpg").unlink()
        warns.clear()
        assert copy_images("p", rows[:1], data_dir=data, projects_dir=proj, warn=warns.append) == imgs and warns == []
        # input.json nhập tay trỏ ảnh không có → bỏ khỏi timeline + cảnh báo
        good, bad = imgs[0], ImageIn(file="projects/p/images/sai.jpg", width=1, height=1)
        assert existing_images([good, bad], root=Path(tmp), warn=warns.append) == [good]
        assert len(warns) == 1 and "sai.jpg" in warns[0], warns

        # Avatar: copy vào project, chưa có thì bỏ qua im lặng (thẻ vẽ hình người mặc định)
        (data / "media" / "avatars").mkdir()
        (data / "media" / "avatars" / "a-b.jpg").write_bytes(b"av")
        paths = {"a.b": "media/avatars/a-b.jpg", "c": "media/avatars/c.jpg"}
        assert copy_avatars("p", paths, data_dir=data, projects_dir=proj) == {"a.b": "projects/p/images/avatars_a-b.jpg"}
        assert (proj / "p" / "images" / "avatars_a-b.jpg").read_bytes() == b"av"

        out = Path(tmp) / "s.mp3"
        silent_audio(out, 2.0)
        from pipeline.tts import probe_duration

        assert abs(probe_duration(out) - 2.0) < 0.1, probe_duration(out)
    print("thread.py smoke ok")
