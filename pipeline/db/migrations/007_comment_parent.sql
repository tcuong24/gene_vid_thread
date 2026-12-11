-- 007: trả lời lồng — comment trả lời một comment khác của cùng bài; NULL = trả lời thẳng bài (docs/DB.md mục 4h)
ALTER TABLE comments ADD COLUMN parent_id INTEGER REFERENCES comments(id) ON DELETE SET NULL;
CREATE INDEX idx_comments_parent ON comments(parent_id);
