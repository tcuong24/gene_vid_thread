"""Worker OCR ảnh chat — chạy TRONG venv OCR riêng (`data/ocr_venv`), không import `pipeline.*`.

    python ocr_worker.py <ảnh> --models <dir>     → in JSON bong bóng ra stdout
    python ocr_worker.py --warmup --models <dir>  → tải model vào <dir> rồi thoát

JSON: {"width", "height", "status_bottom", "bubbles": [{"box": [x0,y0,x1,y1], "bottom", "side": "L"|"R",
"text", "conf"}]} — bong bóng xếp trên → dưới; bong bóng không có chữ bị bỏ.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import warnings

warnings.filterwarnings("ignore")  # cảnh báo torch (quantize…) không liên quan, làm rối log job

# Máy người dùng lỗi chứng chỉ SSL khi Python tải model (phần mềm chặn giữa) → dùng kho chứng chỉ của hệ điều hành
try:
    from pip._vendor import truststore  # type: ignore
except Exception:  # noqa: BLE001
    try:
        import truststore  # type: ignore
    except Exception:  # noqa: BLE001
        truststore = None  # type: ignore
if truststore is not None:
    truststore.inject_into_ssl()

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402
from scipy import ndimage  # noqa: E402

BG_DIFF = 25  # Σ|ΔRGB| > 25 → khác màu nền trang
STATUS_FRAC = 0.06  # thanh trạng thái (giờ/pin) nằm trong 6% trên cùng
INPUT_FRAC = 0.10  # ô nhập tin chạm 10% dưới cùng
INPUT_RE = re.compile(r"^(Aa|Nhắn tin.*|Message.*)$", re.IGNORECASE)


def _reader(models: str):
    import easyocr  # nặng (torch) → chỉ import khi cần

    return easyocr.Reader(["vi"], gpu=False, model_storage_directory=models, user_network_directory=models,
                          verbose=False)


def _ocr_lines(reader, rgb: np.ndarray) -> list[dict]:
    # easyocr coi mảng 3 kênh là BGR (như cv2.imread) → đảo kênh để giống khi đọc từ file
    raw = reader.readtext(np.ascontiguousarray(rgb[:, :, ::-1]), paragraph=False)
    lines = []
    for pts, text, conf in raw:
        text = str(text).strip()
        if not text:
            continue
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        x0, y0, x1, y1 = int(min(xs)), int(min(ys)), int(max(xs)), int(max(ys))
        lines.append({"box": [x0, y0, x1, y1], "text": text, "conf": float(conf)})
    return lines


def split_bubbles(rgb: np.ndarray, lines: list[dict]) -> dict:
    """Tách bong bóng từ ảnh + dòng OCR (spec §5 bước 1–6 + bỏ thanh trạng thái / ô nhập tin)."""
    h, w = rgb.shape[:2]
    bg = rgb[h - 1, 0].astype(int)  # màu nền trang = điểm ảnh góc dưới trái
    diff = np.abs(rgb.astype(int) - bg).sum(axis=2)
    # Lấp lỗ: chữ trắng trên bong bóng xanh trùng màu nền trang, không lấp thì bong bóng vỡ
    mask = ndimage.binary_fill_holes(diff > BG_DIFF)
    labels, _ = ndimage.label(mask)
    objs = ndimage.find_objects(labels)

    def region_box(lab: int) -> list[int]:
        sl = objs[lab - 1]
        return [sl[1].start, sl[0].start, sl[1].stop, sl[0].stop]

    status_limit = h * STATUS_FRAC
    status_bottom = 0
    groups: dict[int, list[dict]] = {}
    for ln in lines:
        x0, y0, x1, y1 = ln["box"]
        cx = min(w - 1, max(0, (x0 + x1) // 2))
        cy = min(h - 1, max(0, (y0 + y1) // 2))
        if y1 <= status_limit:
            status_bottom = max(status_bottom, y1)
        lab = int(labels[cy, cx])
        if lab == 0:  # tâm rơi vào khe giữa chữ → thử mép trái dòng − 4px
            lab = int(labels[cy, max(0, x0 - 4)])
        if lab == 0:
            continue
        rx0, ry0, rx1, ry1 = region_box(lab)
        # Chữ nằm thẳng trên nền trang (tên header, mốc giờ): vùng chứa không lớn hơn hẳn dòng
        if not ((rx1 - rx0) >= (x1 - x0) + 20 and (ry1 - ry0) >= (y1 - y0) + 10):
            continue
        groups.setdefault(lab, []).append(ln)

    bubbles = []
    for lab, lns in groups.items():
        box = region_box(lab)
        rx0, ry0, rx1, ry1 = box
        if ry1 <= status_limit:  # vùng nằm hẳn trong thanh trạng thái (vd. ô giờ xanh 23:29)
            status_bottom = max(status_bottom, ry1)
            continue
        # Gom dòng theo hàng (tâm gần nhau < 0.5 chiều cao dòng), mỗi hàng xếp trái → phải
        lns = sorted(lns, key=lambda d: (d["box"][1] + d["box"][3]) / 2)
        rows: list[list[dict]] = []
        for ln in lns:
            cy = (ln["box"][1] + ln["box"][3]) / 2
            lh = ln["box"][3] - ln["box"][1]
            if rows:
                last = rows[-1][-1]
                lcy = (last["box"][1] + last["box"][3]) / 2
                if abs(cy - lcy) < 0.5 * max(lh, last["box"][3] - last["box"][1]):
                    rows[-1].append(ln)
                    continue
            rows.append([ln])
        text = " ".join(" ".join(d["text"] for d in sorted(r, key=lambda d: d["box"][0])) for r in rows).strip()
        if ry1 >= h * (1 - INPUT_FRAC) and (not text or INPUT_RE.match(text)):
            continue  # ô nhập tin ("Aa" / "Nhắn tin…")
        if not text:
            continue
        side = "L" if (rx0 + rx1) / 2 < w / 2 else "R"
        bubbles.append({"box": [int(v) for v in box], "bottom": int(ry1), "side": side, "text": text,
                        "conf": round(min(d["conf"] for d in lns), 4)})

    bubbles.sort(key=lambda b: (b["box"][1], b["box"][0]))
    return {"width": int(w), "height": int(h), "status_bottom": int(status_bottom + 8) if status_bottom else 0,
            "bubbles": bubbles}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("image", nargs="?")
    ap.add_argument("--models", required=True)
    ap.add_argument("--warmup", action="store_true")
    args = ap.parse_args()
    reader = _reader(args.models)
    if args.warmup:
        print(json.dumps({"ok": True}))
        return 0
    if not args.image:
        print("thiếu đường dẫn ảnh", file=sys.stderr)
        return 2
    try:
        rgb = np.asarray(Image.open(args.image).convert("RGB"))
    except Exception as e:  # noqa: BLE001
        print(f"Không mở được ảnh: {e}", file=sys.stderr)
        return 3
    result = split_bubbles(rgb, _ocr_lines(reader, rgb))
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
    sys.stdout.buffer.write(b"\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
