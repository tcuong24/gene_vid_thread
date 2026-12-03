// Kiểu dữ liệu khớp JSON của pipeline/server (xem docstring pipeline/server/app.py).
// Không phải schema timeline/input — cái đó ở src/types.ts + docs/SCHEMA.md.

export type JobStatus = "running" | "ok" | "failed" | "cancelled";

/** Tiến trình con trên server (build / render / login / scrape…) — log qua /api/jobs/<id>/log */
export type JobInfo = {
  id: number;
  project: string; // khoá khoá-trùng: tên project, "account:<handle>", "scrape" hoặc "tiktok"
  kind: "build" | "tts" | "render" | "render_preview" | "login" | "check" | "scrape" | "tiktok" | "tiktok_login";
  status: JobStatus;
  code: number | null;
  lines: number;
  run_id?: number; // lượt cào (kind=scrape)
  scrape_job_id?: number;
  post_id?: number; // build từ bài trong kho
};

// --- Project / asset ---

export type AssetLists = { bg: string[]; music: string[]; meme: string[]; sfx: string[] };
export type RenderFile = { file: string; path: string; size: number; mtime: number };
export type ProjectInfo = {
  name: string;
  has_timeline: boolean;
  has_input: boolean;
  renders: RenderFile[];
  job: JobInfo | null;
};
export type PostInput = { author: string; text: string; likes?: number };
export type ThreadInput = { source_url: string; post: PostInput; comments: PostInput[] };

// --- Tài khoản ---

export type AccountStatus = "new" | "ok" | "expired" | "blocked";
export type Account = {
  id: number;
  handle: string;
  session_rel: string;
  status: AccountStatus;
  enabled: boolean;
  last_checked_at: string | null;
  last_used_at: string | null;
  last_error: string | null;
  created_at: string;
  job: JobInfo | null; // đang đăng nhập / kiểm tra
};

// --- Job cào ---

export type Source = "feed" | "users" | "search" | "urls";
export type ScheduleMode = "manual" | "interval" | "daily" | "weekly";
export type Schedule = {
  mode: ScheduleMode;
  interval_hours: number;
  time: string; // HH:MM
  jitter_min: number;
  days: boolean[]; // T2..CN
};

export type JobRun = {
  id: number;
  job_id: number | null;
  job_name: string;
  trigger: "manual" | "schedule";
  status: JobStatus;
  posts_seen: number;
  posts_new: number;
  posts_skipped: number;
  errors: number;
  accounts_used: string | null;
  error: string | null;
  log_rel: string | null;
  started_at: string;
  finished_at: string | null;
};

/** Body tạo / sửa job (PUT gửi đầy đủ) */
export type ScrapeJobInput = {
  name: string;
  source: Source;
  source_list: string;
  account: string | null; // null = xoay vòng
  fallback: boolean;
  max_posts: number;
  min_likes: number;
  min_comments: number;
  category: string | null;
  skip_existing: boolean;
  headless: boolean;
  delay_min_s: number;
  delay_max_s: number;
  scroll_count: number;
  timeout_s: number;
  schedule: Schedule;
  enabled: boolean;
};

export type ScrapeJob = ScrapeJobInput & {
  id: number;
  created_at: string;
  updated_at: string;
  last_run: JobRun | null;
};

// --- Bài trong kho ---

export type PostStatus = "fresh" | "project" | "error";
export type PostItem = {
  id: number;
  shortcode: string | null;
  url: string | null;
  author: string;
  text: string;
  hook: string;
  likes: number;
  reply_count: number | null;
  comments: number;
  category: string | null;
  category_name: string | null;
  posted_at: string | null;
  scraped_at: string;
  status: PostStatus;
  hidden: boolean;
  read_sec: number;
};

export type PostList = {
  items: PostItem[];
  total: number;
  page: number;
  pages: number;
  page_size: number;
  category_counts: Record<string, number>; // "all", "none", slug…
};

export type Decision = "selected" | "kept" | "rejected";
export type PostComment = {
  id: number;
  author: string;
  text: string;
  likes: number;
  first_seen_at: string;
  decision: Decision | null;
  reason: string | null;
  rank: number | null;
  est_duration: number | null;
};

export type ScrapeRecord = {
  id: number;
  engine: "playwright" | "manual";
  status: "running" | "ok" | "failed" | "fallback_manual";
  comments_found: number | null;
  reply_count_seen: number | null;
  error: string | null;
  debug_dump_rel: string | null;
  started_at: string;
  account: string | null;
};

export type PostDetail = PostItem & {
  first_seen_at: string;
  projects: { name: string; updated_at: string }[];
  comments_list: PostComment[];
  analysis_id: number | null;
  scrapes: ScrapeRecord[];
};

export type Category = { slug: string; name: string; description: string | null; posts: number };
