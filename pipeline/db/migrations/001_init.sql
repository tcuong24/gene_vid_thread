-- 001: schema ban đầu — giữ khớp docs/DB.md mục 4
-- 0. Danh mục bài (gán tay, không LLM)
CREATE TABLE categories (
  id            INTEGER PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE,         -- 'drama', 'tam-su', 'hai', 'cong-so'...
  name          TEXT NOT NULL,                -- tên hiển thị: 'Tâm sự'
  description   TEXT,
  created_at    TEXT NOT NULL
);

-- 1. Bài Threads gốc (một bài có thể dùng cho nhiều project)
CREATE TABLE threads_posts (
  id            INTEGER PRIMARY KEY,
  shortcode     TEXT UNIQUE,                  -- NULL nếu manual
  url           TEXT,
  author        TEXT NOT NULL,
  text_raw      TEXT NOT NULL,
  likes         INTEGER NOT NULL DEFAULT 0,
  reply_count   INTEGER,                      -- số comment Threads báo trên bài (NULL nếu không lấy được)
  category_id   INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  first_seen_at TEXT NOT NULL,
  last_scraped_at TEXT
);

-- 2. Mỗi lần cào
CREATE TABLE scrape_runs (
  id            INTEGER PRIMARY KEY,
  post_id       INTEGER REFERENCES threads_posts(id) ON DELETE SET NULL,
  url           TEXT NOT NULL,
  engine        TEXT NOT NULL CHECK (engine IN ('playwright','manual')),
  used_session  INTEGER NOT NULL DEFAULT 0,   -- có threads_state.json không
  status        TEXT NOT NULL CHECK (status IN ('running','ok','failed','fallback_manual')),
  payload_count INTEGER,                      -- số payload GraphQL + script bắt được
  reply_count_seen INTEGER,                   -- reply_count của bài tại lần cào này
  comments_found INTEGER,                     -- số comment thực sự cào được (sau dedup)
  debug_dump_rel TEXT,                        -- debug_payload.json (payload để file, không nhét DB)
  error         TEXT,
  started_at    TEXT NOT NULL,
  finished_at   TEXT
);

-- 3. Toàn bộ comment cào được (trước khi lọc)
CREATE TABLE comments (
  id            INTEGER PRIMARY KEY,
  post_id       INTEGER NOT NULL REFERENCES threads_posts(id) ON DELETE CASCADE,
  first_scrape_id INTEGER REFERENCES scrape_runs(id) ON DELETE SET NULL,
  author        TEXT NOT NULL,
  text_raw      TEXT NOT NULL,
  text_hash     TEXT NOT NULL,                -- sha1(text_raw chuẩn hoá) để bỏ trùng
  likes         INTEGER NOT NULL DEFAULT 0,   -- số like lần cào gần nhất
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  UNIQUE (post_id, author, text_hash)
);

-- 4. Project = một video
CREATE TABLE projects (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,         -- video_001
  post_id       INTEGER REFERENCES threads_posts(id) ON DELETE SET NULL,
  active_analysis_id INTEGER REFERENCES analysis_runs(id) ON DELETE SET NULL,
  timeline_rel  TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- 5. Mỗi lần gom + lọc (chạy lại với tham số khác → bản mới)
CREATE TABLE analysis_runs (
  id            INTEGER PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scrape_run_id INTEGER REFERENCES scrape_runs(id) ON DELETE SET NULL,
  params_json   TEXT NOT NULL,   -- {min_likes, min_len, max_len, max_comments, target_duration_s, chars_per_sec}
  post_text_clean TEXT NOT NULL,
  post_est_duration REAL,
  n_scraped     INTEGER NOT NULL,
  n_rejected    INTEGER NOT NULL,
  n_kept        INTEGER NOT NULL,             -- đạt lọc nhưng không được chọn
  n_selected    INTEGER NOT NULL,
  est_total_duration REAL,                    -- ước tính trước TTS
  summary_rel   TEXT,                         -- projects/<name>/summary.md
  created_at    TEXT NOT NULL
);

-- 6. Quyết định cho từng comment (phần "phân tích")
CREATE TABLE comment_decisions (
  analysis_run_id INTEGER NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  comment_id    INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  text_clean    TEXT,                         -- sau clean.py
  char_len      INTEGER,
  est_duration  REAL,
  decision      TEXT NOT NULL CHECK (decision IN ('selected','kept','rejected')),
  reason        TEXT CHECK (reason IN (
                  'duplicate','empty_after_clean','too_short','too_long',
                  'low_likes','only_emoji','only_link_or_mention',
                  'over_max_comments','over_duration_budget')),  -- NULL khi selected
  rank          INTEGER,                      -- thứ tự trong video (chỉ selected)
  PRIMARY KEY (analysis_run_id, comment_id)
);

-- 7. Cache TTS (mp3 vẫn ở file)
CREATE TABLE tts_cache (
  key           TEXT PRIMARY KEY,             -- hash(text + voice), giống cách tính hiện tại
  voice         TEXT NOT NULL,
  text          TEXT NOT NULL,
  audio_rel     TEXT NOT NULL,
  duration      REAL NOT NULL,
  words_source  TEXT NOT NULL CHECK (words_source IN ('boundary','char_fallback')),
  created_at    TEXT NOT NULL,
  last_used_at  TEXT NOT NULL
);

-- 8. Segment: đồng bộ từ timeline.json (không lưu words)
CREATE TABLE segments (
  id            INTEGER PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seg_key       TEXT NOT NULL,                -- seg_00...
  kind          TEXT NOT NULL CHECK (kind IN ('post','comment')),
  comment_id    INTEGER REFERENCES comments(id) ON DELETE SET NULL,
  author        TEXT NOT NULL,
  text          TEXT NOT NULL,
  audio_rel     TEXT,
  duration      REAL,
  tts_key       TEXT REFERENCES tts_cache(key) ON DELETE SET NULL,
  UNIQUE (project_id, seg_key)
);

-- 9. Kho asset (quét từ assets/)
CREATE TABLE assets (
  id            INTEGER PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('bg','meme','sfx','music')),
  rel_path      TEXT NOT NULL UNIQUE,
  sha256        TEXT,
  size_bytes    INTEGER,
  duration_s    REAL,
  missing       INTEGER NOT NULL DEFAULT 0,   -- có trong DB nhưng file đã mất
  scanned_at    TEXT NOT NULL
);

-- 10. Asset nào đang dùng ở đâu (đồng bộ từ timeline.json)
CREATE TABLE asset_usages (
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_id      INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  role          TEXT NOT NULL CHECK (role IN ('bg','music','meme','sfx')),
  seg_key       TEXT NOT NULL DEFAULT '',     -- '' cho bg/music
  PRIMARY KEY (project_id, asset_id, role, seg_key)
);

-- 11. Lịch sử build/render (nhật ký, không phải hàng đợi job)
CREATE TABLE runs (
  id            INTEGER PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('build','render','render_preview')),
  args_json     TEXT,
  status        TEXT NOT NULL CHECK (status IN ('running','ok','failed')),
  output_rel    TEXT,                         -- out.mp4
  duration_s    REAL,
  error         TEXT,
  log_rel       TEXT,
  started_at    TEXT NOT NULL,
  finished_at   TEXT
);

CREATE INDEX idx_posts_category      ON threads_posts(category_id);
CREATE INDEX idx_comments_post_likes ON comments(post_id, likes DESC);
CREATE INDEX idx_decisions_comment   ON comment_decisions(comment_id);
CREATE INDEX idx_scrape_post         ON scrape_runs(post_id, started_at);
CREATE INDEX idx_runs_project        ON runs(project_id, started_at);
