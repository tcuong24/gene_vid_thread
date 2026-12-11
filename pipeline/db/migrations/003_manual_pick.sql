-- 003: chọn comment bằng tay (màn chi tiết bài) — giữ khớp docs/DB.md mục 4d

-- Lựa chọn tay gắn với comment (không theo lần phân tích): lần build sau vẫn tôn trọng
ALTER TABLE comments ADD COLUMN manual_pick TEXT CHECK (manual_pick IN ('include','exclude'));  -- NULL = để bộ lọc tự quyết
ALTER TABLE comments ADD COLUMN manual_rank INTEGER;  -- thứ tự trong video của comment 'include' (nhỏ trước)

-- 1 = có comment chọn tay thì vẫn để bộ lọc tự thêm comment khác cho đủ thời lượng
ALTER TABLE threads_posts ADD COLUMN manual_fill INTEGER NOT NULL DEFAULT 0;

-- comment_decisions: thêm lý do 'manual_exclude' (bạn loại) và 'not_picked' (đạt lọc nhưng chỉ dùng comment chọn tay).
-- SQLite không sửa được CHECK → dựng lại bảng, chép dữ liệu.
CREATE TABLE comment_decisions_new (
  analysis_run_id INTEGER NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  comment_id    INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  text_clean    TEXT,
  char_len      INTEGER,
  est_duration  REAL,
  decision      TEXT NOT NULL CHECK (decision IN ('selected','kept','rejected')),
  reason        TEXT CHECK (reason IN (
                  'duplicate','empty_after_clean','too_short','too_long',
                  'low_likes','only_emoji','only_link_or_mention',
                  'over_max_comments','over_duration_budget',
                  'manual_exclude','not_picked')),
  rank          INTEGER,
  PRIMARY KEY (analysis_run_id, comment_id)
);
INSERT INTO comment_decisions_new
  SELECT analysis_run_id, comment_id, text_clean, char_len, est_duration, decision, reason, rank
  FROM comment_decisions;
DROP TABLE comment_decisions;
ALTER TABLE comment_decisions_new RENAME TO comment_decisions;
CREATE INDEX idx_decisions_comment ON comment_decisions(comment_id);
