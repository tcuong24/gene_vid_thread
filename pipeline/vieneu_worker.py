"""Tiến trình đọc VieNeu — chạy bằng Python của app TTS (bot_voice), KHÔNG phải Python dự án.

Chỉ dùng stdlib + `tts_engine` của app đó. Giao thức: mỗi dòng stdin một JSON {text, voice, out},
trả một dòng JSON {ok} | {ok: false, error}. Model nạp một lần, thoát khi stdin đóng.
"""

import json
import os
import sys


def main() -> None:
    # Thay thư mục pipeline/ bằng thư mục engine để module hai bên không đè tên nhau
    sys.path[0] = sys.argv[1]

    # Engine và onnx in log ra stdout → đẩy hết sang stderr, giữ riêng kênh trả lời
    reply = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdin.reconfigure(encoding="utf-8")

    cloner = None
    for line in sys.stdin:
        try:
            req = json.loads(line)
            if cloner is None:
                from tts_engine import VoiceCloner

                cloner = VoiceCloner()
            cloner.generate(
                req["text"],
                voice_id=req["voice"],
                output_path=req["out"],
                generate_srt=False,
                strip_special_chars=True,
            )
            res = {"ok": True}
        except Exception as exc:  # noqa: BLE001 — trả lỗi về tiến trình gọi
            res = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        reply.write(json.dumps(res) + "\n")
        reply.flush()


if __name__ == "__main__":
    main()
