-- 005: phần tác giả tự nối + ảnh của bài/phần (tải về data/media lúc cào) — giữ khớp docs/DB.md mục 4f
CREATE TABLE post_parts (
  id            INTEGER PRIMARY KEY,
  post_id       INTEGER NOT NULL REFERENCES threads_posts(id) ON DELETE CASCADE,
  idx           INTEGER NOT NULL CHECK (idx >= 2),      -- vị trí trong chuỗi Threads (bài gốc = 1)
  code          TEXT,                                   -- shortcode của phần
  text_raw      TEXT NOT NULL,
  likes         INTEGER NOT NULL DEFAULT 0,
  posted_at     TEXT,
  excluded      INTEGER NOT NULL DEFAULT 0,             -- 1 = người dùng bấm "Không phải phần của bài"
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  UNIQUE (post_id, idx)
);
CREATE TABLE post_media (
  id            INTEGER PRIMARY KEY,
  post_id       INTEGER NOT NULL REFERENCES threads_posts(id) ON DELETE CASCADE,
  part_idx      INTEGER NOT NULL,                       -- 1 = bài gốc, n = phần n
  idx           INTEGER NOT NULL,                       -- thứ tự trong carousel
  kind          TEXT NOT NULL CHECK (kind IN ('image','video_cover')),
  local_path    TEXT,                                   -- relative data/ (vd. media/<code>/1_0.jpg); NULL = tải lỗi
  width         INTEGER,
  height        INTEGER,
  source_url    TEXT,
  UNIQUE (post_id, part_idx, idx)
);
