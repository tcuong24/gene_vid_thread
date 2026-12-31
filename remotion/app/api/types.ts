// Kiểu dữ liệu khớp JSON của pipeline/server (xem docstring pipeline/server/app.py).
// Không phải schema timeline/input — cái đó ở src/types.ts + docs/SCHEMA.md.

export type JobStatus = "running" | "ok" | "failed" | "cancelled";

/** Tiến trình con trên server (build / render / login / scrape…) — log qua /api/jobs/<id>/log */
export type JobInfo = {
  id: number;
  project: string; // khoá khoá-trùng: tên project, "account:<handle>", "scrape" hoặc "tiktok"
  kind: "build" | "tts" | "render" | "render_preview" | "login" | "check" | "scrape" | "tiktok" | "tiktok_login" | "ocr";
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
/** Lượt build/render trong bảng runs (không tính dòng error='busy') */
export type ProjectRun = {
  id: number;
  kind: "build" | "render" | "render_preview";
  status: "running" | "ok" | "failed";
  error: string | null; // "cancelled" = huỷ tay, "exit N" = render lỗi
  output_rel: string | null;
  log_rel: string | null;
  duration_s: number | null;
  started_at: string;
  finished_at: string | null;
};
export type ProjectInfo = {
  name: string;
  has_timeline: boolean;
  has_input: boolean;
  renders: RenderFile[];
  job: JobInfo | null;
  post_id: number | null; // bài nguồn trong kho
  /** đã xếp tay ở tab Đoạn & giọng: build giữ thứ tự, comment chọn thêm vào cuối */
  arranged?: boolean;
  author: string | null;
  excerpt: string | null;
  updated: number; // mtime timeline.json (giây epoch)
  duration: number | null; // giây; null khi còn đoạn chưa có giọng
  segments: number;
  media: number; // số meme + sfx
  silent: number; // đoạn chưa có audio (khung nháp)
  pending: number; // phần cần "Tạo giọng" (stale_parts)
  broken: boolean; // timeline.json đọc lỗi
  failed: boolean; // lượt chạy cuối lỗi, chưa sửa timeline sau đó
  render_outdated: boolean; // timeline mới hơn out.mp4
  last_run: ProjectRun | null;
  warning?: string; // sau đổi tên / nhân bản: sync-public lỗi
  chats?: number; // số ảnh chat (chats.json)
};
export type ProjectDetail = ProjectInfo & { runs: ProjectRun[] };
export type ProjectTrashItem = {
  id: string;
  name: string;
  deleted?: string;
  author?: string | null;
  excerpt?: string | null;
  renders?: number;
  exists: boolean; // đã có project trùng tên → chưa khôi phục được
  // Thông tin lúc xoá (mục xoá trước khi có các khoá này thì thiếu)
  post_id?: number | null;
  render_files?: { file: string; size: number }[];
  segments?: number | null;
  duration?: number | null;
  media?: number | null;
  silent?: number | null;
  updated?: number | null;
  last_run?: { kind: ProjectRun["kind"]; status: ProjectRun["status"]; error: string | null } | null;
  size?: number; // byte cả thư mục
  files?: number;
};
// --- Ảnh chat (projects/<p>/chats.json — khớp pipeline/chat.py) ---

export type ChatBubble = {
  n: number; // số định danh của tin (ổn định qua OCR lại), id đoạn = `${chat.id}_${nn}`
  box: [number, number, number, number]; // x0,y0,x1,y1 theo pixel ảnh gốc
  bottom: number;
  side: "L" | "R";
  ocr_text: string;
  conf: number;
  skip: boolean;
  merge_up: boolean;
};
export type ChatImage = {
  id: string; // chat<k>
  image: string; // relative public/
  width: number;
  height: number;
  status_bottom: number;
  after: string; // "start" | "end" | "seg_NN"
  voice_left: string | null;
  voice_right: string | null;
  bubbles: ChatBubble[];
};
export type ChatsFile = { chats: ChatImage[]; last_k: number; ocr_ready?: boolean };

export type PostInput = { author: string; text: string; likes?: number };
export type ThreadInput = {
  source_url: string;
  post: PostInput & { images?: ImageIn[] };
  /** phần tác giả tự nối 2..N (docs/SCHEMA.md) */
  thread?: { idx?: number; text: string; likes: number; images?: ImageIn[] }[];
  comments: PostInput[];
};
export type ImageIn = { file: string; width: number; height: number };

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
  /** phần tự nối còn dùng (chuỗi 1/N) / ảnh đã tải của bài */
  parts_count: number;
  media_count: number;
  /** ảnh đại diện tác giả (`/api/media/avatars/…`); null = chưa cào được */
  avatar?: string | null;
};

/** Ảnh bài đã tải, phục vụ qua `GET /api/media/<shortcode>/<file>` */
export type PostMedia = { url: string; width: number; height: number };

/** Phần tự nối 2..N của chuỗi bài; `excluded` = người dùng bấm "Không phải phần của bài" (build sau áp dụng) */
export type PostPart = { idx: number; text: string; likes: number; excluded: boolean; media: PostMedia[] };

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
  /** trả lời lồng: id comment cha (đứng trước nó trong danh sách); null = trả lời thẳng bài */
  parent_id?: number | null;
  author: string;
  avatar?: string | null;
  text: string;
  likes: number;
  first_seen_at: string;
  decision: Decision | null;
  reason: string | null;
  rank: number | null;
  est_duration: number | null;
  /** chọn tay ở màn chi tiết bài; null = bộ lọc tự quyết */
  pick: Pick | null;
  /** thứ tự trong video của comment "include" */
  pick_rank: number | null;
};

export type Pick = "include" | "exclude";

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
  /** có comment chọn tay thì bộ lọc vẫn tự thêm comment khác cho đủ thời lượng */
  manual_fill: boolean;
  scrapes: ScrapeRecord[];
  /** ảnh của bài gốc (phần 1) */
  media: PostMedia[];
  parts: PostPart[];
};

export type Category = { slug: string; name: string; description: string | null; posts: number };
