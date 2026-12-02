-- 002: tài khoản cào, job cào, nhật ký lượt chạy — giữ khớp docs/DB.md mục 4c

-- 12. Tài khoản Threads dùng để cào (session để file, DB chỉ lưu đường dẫn)
CREATE TABLE accounts (
  id            INTEGER PRIMARY KEY,
  handle        TEXT NOT NULL UNIQUE,         -- không có '@'
  session_rel   TEXT NOT NULL,                -- data/sessions/<handle>.json
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','ok','expired','blocked')),
  enabled       INTEGER NOT NULL DEFAULT 1,   -- 0 = không đưa vào xoay vòng
  last_checked_at TEXT,
  last_used_at  TEXT,
  last_error    TEXT,
  created_at    TEXT NOT NULL
);

-- 13. Job cào (cấu hình; lịch chỉ lưu, chưa tự chạy — xem docs/DECISIONS.md)
CREATE TABLE scrape_jobs (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  source        TEXT NOT NULL CHECK (source IN ('feed','users','search','urls')),
  source_list   TEXT NOT NULL DEFAULT '',     -- mỗi dòng một @user / từ khoá / URL; '' cho feed
  account_id    INTEGER REFERENCES accounts(id) ON DELETE SET NULL,  -- NULL = xoay vòng
  fallback      INTEGER NOT NULL DEFAULT 1,   -- tài khoản hỏng → đổi sang tài khoản khác
  max_posts     INTEGER NOT NULL DEFAULT 10,
  min_likes     INTEGER NOT NULL DEFAULT 0,
  min_comments  INTEGER NOT NULL DEFAULT 0,
  category_id   INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  skip_existing INTEGER NOT NULL DEFAULT 1,
  headless      INTEGER NOT NULL DEFAULT 1,
  delay_min_s   REAL NOT NULL DEFAULT 2,
  delay_max_s   REAL NOT NULL DEFAULT 5,
  scroll_count  INTEGER NOT NULL DEFAULT 8,
  timeout_s     INTEGER NOT NULL DEFAULT 60,
  schedule_json TEXT NOT NULL DEFAULT '{"mode":"manual"}',
  enabled       INTEGER NOT NULL DEFAULT 0,   -- công tắc lịch tự động
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- 14. Mỗi lượt chạy một job (nhật ký, không phải hàng đợi)
CREATE TABLE job_runs (
  id            INTEGER PRIMARY KEY,
  job_id        INTEGER REFERENCES scrape_jobs(id) ON DELETE SET NULL,
  job_name      TEXT NOT NULL,                -- giữ tên lúc chạy, job bị xoá vẫn đọc được
  trigger       TEXT NOT NULL CHECK (trigger IN ('manual','schedule')),
  status        TEXT NOT NULL CHECK (status IN ('running','ok','failed','cancelled')),
  posts_seen    INTEGER NOT NULL DEFAULT 0,
  posts_new     INTEGER NOT NULL DEFAULT 0,
  posts_skipped INTEGER NOT NULL DEFAULT 0,
  errors        INTEGER NOT NULL DEFAULT 0,
  accounts_used TEXT,                         -- 'tk_3 → tk_1' khi đổi tài khoản giữa chừng
  error         TEXT,
  log_rel       TEXT,
  started_at    TEXT NOT NULL,
  finished_at   TEXT
);

ALTER TABLE scrape_runs ADD COLUMN job_run_id INTEGER REFERENCES job_runs(id) ON DELETE SET NULL;
ALTER TABLE scrape_runs ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE threads_posts ADD COLUMN posted_at TEXT;          -- ngày đăng gốc (ISO UTC), NULL nếu không lấy được
ALTER TABLE threads_posts ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;  -- "Ẩn khỏi kho", không xoá dữ liệu
ALTER TABLE threads_posts ADD COLUMN first_job_run_id INTEGER REFERENCES job_runs(id) ON DELETE SET NULL;

CREATE INDEX idx_job_runs_job        ON job_runs(job_id, started_at);
CREATE INDEX idx_scrape_job_run      ON scrape_runs(job_run_id);
CREATE INDEX idx_posts_first_seen    ON threads_posts(hidden, first_seen_at);
