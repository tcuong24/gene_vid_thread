-- 004: đoạn ảnh chat (kind 'chat', id chat<k>_<nn>) — giữ khớp docs/DB.md mục 4e
-- SQLite không sửa được CHECK → dựng lại bảng segments, chép dữ liệu (không bảng nào tham chiếu segments).
CREATE TABLE segments_new (
  id            INTEGER PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seg_key       TEXT NOT NULL,                -- seg_00... | chat1_03...
  kind          TEXT NOT NULL CHECK (kind IN ('post','comment','chat')),
  comment_id    INTEGER REFERENCES comments(id) ON DELETE SET NULL,  -- NULL với post / chat
  author        TEXT NOT NULL,                -- chat: 'L' | 'R'
  text          TEXT NOT NULL,
  audio_rel     TEXT,
  duration      REAL,
  tts_key       TEXT REFERENCES tts_cache(key) ON DELETE SET NULL,
  UNIQUE (project_id, seg_key)
);
INSERT INTO segments_new
  SELECT id, project_id, seg_key, kind, comment_id, author, text, audio_rel, duration, tts_key
  FROM segments;
DROP TABLE segments;
ALTER TABLE segments_new RENAME TO segments;
