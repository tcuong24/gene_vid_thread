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

## Chạy nhanh (một lệnh)

```bash
node run.js --setup   # lần đầu: kiểm tra + tự cài (pip, Chromium cho Playwright, npm install)
node run.js           # API :8765 + app cấu hình :5173 + Remotion Studio :3000 — Ctrl+C dừng tất cả
node run.js app       # chỉ API + app;  node run.js studio  → chỉ API + Studio
node run.js --reload  # như trên, sửa code Python thì API tự khởi động lại (ghép được: node run.js app --reload)
cd remotion && npm run dev:reload   # API + app, tự cập nhật khi sửa code, bỏ qua bước kiểm tra môi trường
node run.js --check   # chỉ kiểm tra môi trường + nâng cấp DB
```

Windows có thể double-click `run.cmd`; macOS/Linux `./run.sh`. Cần Node ≥ 18 và Python ≥ 3.10 (đổi bằng biến `PYTHON`).
Nếu báo "Cổng đang bị chiếm" thì một lần chạy trước vẫn còn — tắt nó rồi chạy lại.

## Cài đặt

```bash
# Python
python -m pip install -r requirements.txt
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
# 1) (Tuỳ chọn) Thêm tài khoản Threads + đăng nhập (mở Chrome, tự gõ mật khẩu; chỉ lưu cookie phiên)
python -m pipeline.scrape.accounts add <username>
python -m pipeline.scrape.accounts login <username>
# (hoặc làm trên app: màn "Tự động cào" → Tài khoản cào)

# 2) Từ URL
python pipeline/build.py "https://www.threads.net/@user/post/XXXX" video_001

# 3) Hoặc thủ công: sửa projects/video_001/input.json rồi
python pipeline/build.py manual://local video_001 --manual
```

Cờ hữu ích: `--max-comments 6`, `--state data/threads_state.json` (mặc định), `--min-likes`, `--target-duration 115`, `--post-voice`, `--comment-voice`, `--gap 0.4`.

**Merge an toàn:** nếu `timeline.json` đã có, pipeline **không ghi đè** `meme` / `sfx` / `bg` / `music` bạn sửa tay — chỉ cập nhật text/audio/duration/words.

## Remotion Studio & render

```bash
cd remotion
node scripts/sync-public.js
npm run studio
# mở http://localhost:3000 — composition ThreadsVideo, prop project=video_001

# Render full
npx remotion render src/index.ts ThreadsVideo ../projects/video_001/render/out.mp4

# Render thử 10 giây
npx remotion render src/index.ts ThreadsVideo ../projects/video_001/render/preview_10s.mp4 --frames=0-299
```

## Trang cấu hình (React + Remotion Player)

```bash
cd remotion
npm run app
# mở http://localhost:5173
```

Form cấu hình (nguồn, giọng, gap, asset) + xem trước video bằng `@remotion/player`, dùng lại component `src/Video.tsx` và `src/types.ts`. Code ở `remotion/app/`.

- Đổi gap / nền / nhạc → preview cập nhật ngay (chỉ trên trang, chưa ghi vào `timeline.json`).
- "Lệnh build" sinh lệnh `build.py` tương ứng — copy ra terminal để chạy.
- Hiện **chưa nối backend**: danh sách project/asset là dữ liệu mẫu; nút Build/Render chỉ ghi log.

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
python -m pipeline.db scan-assets   # quét vào DB + in path, đánh dấu file mất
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
├── requirements.txt
├── assets/{bg,meme,sfx,music}/          # asset người dùng (commit)
├── data/                                # local, không commit
│   ├── threads.db                       #   SQLite (docs/DB.md)
│   ├── tts_cache/                       #   mp3 + meta theo hash(text+voice)
│   ├── threads_state.json               #   session Threads (build.py login)
│   └── debug_payload.json               #   dump khi chạy scrape.py lẻ bị lỗi
├── projects/<name>/
│   ├── input.json  timeline.json  summary.md  audio/   # audio + json sync sang remotion/public/
│   ├── render/{out.mp4,preview_10s.mp4}               # không sync, không commit
│   └── debug_payload.json                             # dump khi build scrape lỗi
├── pipeline/
│   ├── paths.py                         # mọi đường dẫn dùng chung
│   ├── clean.py analyze.py tts.py timeline.py build.py
│   ├── scrape/                          # parse, post, browser, sources, runner, accounts — python -m pipeline.scrape
│   ├── server/                          # app.py (route), jobs.py, routes/ — python -m pipeline.server
│   └── db/{core,repo,sync,accounts,jobs,posts,cli}.py + migrations/   # python -m pipeline.db
└── remotion/{src,app/{api,hooks,ui,screens,styles},scripts}/
```

## Troubleshooting

| Lỗi | Cách xử lý |
|-----|------------|
| Thiếu ffmpeg/ffprobe | Cài FFmpeg, thêm `bin` vào PATH |
| Scrape trống | `python pipeline/build.py login` rồi `--state`, hoặc `--manual` |
| Payload dump | `projects/<name>/debug_payload.json` (build) hoặc `data/debug_payload.json` (scrape.py lẻ) |
| TTS 403 | Nâng `edge-tts>=7.3.1`, chạy lại; tránh VPN chặn Bing Speech |
| Studio không thấy asset mới | `node remotion/scripts/sync-public.js` |
| Asset thiếu khi preview | Khung đỏ trong Studio + `console.warn` — không crash render |
# gene_vid_thread
