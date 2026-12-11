-- 006: avatar theo tài khoản Threads (tác giả bài + người comment), tải về data/media/avatars lúc cào — docs/DB.md mục 4g
CREATE TABLE avatars (
  author      TEXT PRIMARY KEY,        -- username, khớp threads_posts.author / comments.author
  local_path  TEXT NOT NULL,           -- relative data/ (vd. media/avatars/ten-tk.jpg)
  source_url  TEXT,                    -- link CDN lúc tải (hết hạn); tên file trong link đổi = ảnh mới
  updated_at  TEXT NOT NULL
);
