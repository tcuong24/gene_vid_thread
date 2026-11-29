# threads-video

Tạo video dọc TikTok/Reels (1080×1920, 30fps) từ link bài Threads: giọng AI đọc bài + comment, meme/SFX chọn tay.

## Kiến trúc

Hai phần nói chuyện qua **một file** `projects/<name>/timeline.json`:

| Phần | Vai trò |
|------|---------|
| `pipeline/` (Python) | Cào Threads → clean → TTS (`edge-tts`) → `timeline.json` + mp3 |
| `remotion/` (TS) | Đọc timeline + asset → Studio preview → render mp4 |

## Yêu cầu hệ thống

- Python 3.11+, Node 18+
- **ffmpeg** và **ffprobe** trong `PATH` (tool **không** tự cài)
- Windows / macOS / Linux

Kiểm tra nhanh:

```bash
ffmpeg -version
ffprobe -version
```

## Cài đặt

```bash
# Python
python -m pip install -r pipeline/requirements.txt
python -m playwright install chromium

# Remotion
cd remotion
npm install
node scripts/sync-public.js   # copy assets/ + projects/ vào public/
cd ..
```

### Giả định / xung đột phiên bản đã ghi nhận

- Cần **`edge-tts>=7.3.1`** (bản ≤7.2.8 bị Microsoft TTS 403 vì Sec-MS-GEC v1).
- TTS chạy **tuần tự** (không song song WebSocket): gọi song song dễ `No audio` / 403.
- Giọng `vi-VN-*` thường **không** trả WordBoundary theo từ → pipeline fallback chia thời gian theo số ký tự.
- Trên **Windows**, `remotion/scripts/sync-public.js` **copy** (không symlink): Remotion bundler lỗi `EPERM` với junction.
- Sau mỗi lần đổi `assets/` hoặc `projects/`, chạy lại `node remotion/scripts/sync-public.js` trước Studio/render.

## Chạy pipeline

```bash
# 1) (Tuỳ chọn) Đăng nhập Threads lưu session
python pipeline/build.py login
# hoặc: python pipeline/scrape.py login

# 2) Từ URL
python pipeline/build.py "https://www.threads.net/@user/post/XXXX" video_001

# 3) Hoặc thủ công: sửa projects/video_001/input.json rồi
python pipeline/build.py manual://local video_001 --manual
```

Cờ hữu ích: `--max-comments 6`, `--state threads_state.json`, `--post-voice`, `--comment-voice`, `--gap 0.4`.

**Merge an toàn:** nếu `timeline.json` đã có, pipeline **không ghi đè** `meme` / `sfx` / `bg` / `music` bạn sửa tay — chỉ cập nhật text/audio/duration/words.

## Remotion Studio & render

```bash
cd remotion
node scripts/sync-public.js
npm run studio
# mở http://localhost:3000 — composition ThreadsVideo, prop project=video_001

# Render full
npx remotion render src/index.ts ThreadsVideo ../projects/video_001/out.mp4

# Render thử 10 giây
npx remotion render src/index.ts ThreadsVideo ../projects/video_001/preview_10s.mp4 --frames=0-299
```

## Thêm meme / SFX / nhạc / nền

1. Bỏ file vào:

```
assets/bg/      # video nền mp4/webm
assets/meme/    # gif / png / jpg / mp4 / webm
assets/sfx/     # mp3/wav
assets/music/   # nhạc nền
```

2. Liệt kê đường dẫn dùng trong timeline:

```bash
python scripts/list_assets.py
```

3. Sửa `projects/<name>/timeline.json`, ví dụ:

```json
{
  "bg": "assets/bg/dark_loop.mp4",
  "music": { "file": "assets/music/lofi.mp3", "volume": 0.3 },
  "segments": [
    {
      "id": "seg_01",
      "meme": {
        "file": "assets/meme/shock.gif",
        "at": 0.4,
        "duration": 2.0,
        "position": "center"
      },
      "sfx": { "file": "assets/sfx/pop.mp3", "at": 0.4, "volume": 0.9 }
    }
  ]
}
```

`at` / `duration` của meme & sfx là **giây tính từ đầu segment**.

4. Sync + mở Studio lại để xem.

## Schema `timeline.json` (hợp đồng)

Định nghĩa khớp nhau ở:

- Python: `pipeline/timeline.py` (Pydantic v2)
- TypeScript: `remotion/src/types.ts`

`Word` · `Segment` (`post`|`comment`) · `Timeline` (`fps`, `bg`, `music?`, `gap`, `segments`)

## Cấu trúc thư mục

```
threads-video/
├── assets/{bg,meme,sfx,music}/
├── projects/<name>/{input.json,timeline.json,audio/,out.mp4}
├── pipeline/{scrape,clean,tts,timeline,build}.py
├── remotion/src/...
└── scripts/list_assets.py
```

## Troubleshooting

| Lỗi | Cách xử lý |
|-----|------------|
| Thiếu ffmpeg/ffprobe | Cài FFmpeg, thêm `bin` vào PATH |
| Scrape trống | `python pipeline/build.py login` rồi `--state`, hoặc `--manual` |
| Payload dump | Xem `debug_payload.json` ở root |
| TTS 403 | Nâng `edge-tts>=7.3.1`, chạy lại; tránh VPN chặn Bing Speech |
| Studio không thấy asset mới | `node remotion/scripts/sync-public.js` |
| Asset thiếu khi preview | Khung đỏ trong Studio + `console.warn` — không crash render |
# gene_vid_thread
