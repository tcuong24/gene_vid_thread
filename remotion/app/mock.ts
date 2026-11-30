// Dữ liệu mẫu cho các màn hình. Chưa nối backend: mọi thao tác ghi chỉ thay đổi state trên trình duyệt.

export type SourceKind = "feed" | "users" | "search" | "urls";

export const SOURCE_LABEL: Record<SourceKind, string> = {
  feed: "Feed “Dành cho bạn”",
  users: "Theo tài khoản",
  search: "Từ khoá",
  urls: "Danh sách URL",
};

export const SOURCE_HELP: Record<SourceKind, string> = {
  feed: "Cuộn feed của tài khoản đang dùng, lấy bài đạt lọc.",
  users: "Lấy bài mới của các tài khoản dưới đây.",
  search: "Tìm theo từ khoá trên Threads, lấy bài phổ biến.",
  urls: "Cào đúng các link dán vào.",
};

export type ScheduleMode = "manual" | "interval" | "daily" | "weekly";

export type Job = {
  id: number;
  name: string;
  enabled: boolean;
  source: SourceKind;
  sourceList: string;
  account: string; // "rotate" hoặc handle
  fallback: boolean;
  maxPosts: number;
  minLikes: number;
  minComments: number;
  keepComments: number;
  defaultCategory: string;
  skipExisting: boolean;
  headless: boolean;
  delay: string;
  scrollCount: number;
  timeoutSec: number;
  schedule: ScheduleMode;
  intervalHours: number;
  time: string;
  days: boolean[]; // T2..CN
  lastStatus: string;
  lastTone: Tone;
};

export type Tone = "ok" | "warn" | "bad" | "run" | "off";

export const TONE_COLOR: Record<Tone, string> = {
  ok: "#16a34a",
  warn: "#d97706",
  bad: "#dc2626",
  run: "#0a0a0a",
  off: "#a3a3a3",
};

export const ACCOUNTS: { handle: string; ok: boolean }[] = [
  { handle: "tk_1", ok: true },
  { handle: "tk_2", ok: true },
  { handle: "tk_3", ok: false },
];

export const INITIAL_JOBS: Job[] = [
  {
    id: 1,
    name: "Feed sáng",
    enabled: true,
    source: "feed",
    sourceList: "",
    account: "rotate",
    fallback: true,
    maxPosts: 10,
    minLikes: 500,
    minComments: 20,
    keepComments: 6,
    defaultCategory: "none",
    skipExisting: true,
    headless: true,
    delay: "2-5",
    scrollCount: 8,
    timeoutSec: 60,
    schedule: "daily",
    intervalHours: 6,
    time: "08:00",
    days: [true, true, true, true, true, true, true],
    lastStatus: "Đang chạy",
    lastTone: "run",
  },
  {
    id: 2,
    name: "Tâm sự buổi tối",
    enabled: true,
    source: "search",
    sourceList: "tâm sự\ncrush",
    account: "tk_2",
    fallback: false,
    maxPosts: 10,
    minLikes: 300,
    minComments: 20,
    keepComments: 6,
    defaultCategory: "tam-su",
    skipExisting: true,
    headless: true,
    delay: "2-5",
    scrollCount: 8,
    timeoutSec: 60,
    schedule: "daily",
    intervalHours: 6,
    time: "21:00",
    days: [true, true, true, true, true, true, true],
    lastStatus: "OK · hôm qua",
    lastTone: "ok",
  },
  {
    id: 3,
    name: "Theo dõi tài khoản",
    enabled: false,
    source: "users",
    sourceList: "@tai_khoan_1\n@tai_khoan_2",
    account: "rotate",
    fallback: true,
    maxPosts: 5,
    minLikes: 0,
    minComments: 0,
    keepComments: 6,
    defaultCategory: "none",
    skipExisting: true,
    headless: true,
    delay: "2-5",
    scrollCount: 4,
    timeoutSec: 60,
    schedule: "interval",
    intervalHours: 6,
    time: "08:00",
    days: [true, true, true, true, true, true, true],
    lastStatus: "Đang tắt",
    lastTone: "off",
  },
];

export type RunRow = {
  at: string;
  job: string;
  account: string;
  newPosts: number;
  errors: number;
  status: string;
  tone: Tone;
};

export const RUNS: RunRow[] = [
  { at: "hôm nay 08:07", job: "Feed sáng", account: "tk_1", newPosts: 3, errors: 0, status: "Đang chạy", tone: "run" },
  { at: "hôm qua 21:04", job: "Tâm sự buổi tối", account: "tk_2", newPosts: 7, errors: 0, status: "OK", tone: "ok" },
  { at: "hôm qua 08:11", job: "Feed sáng", account: "tk_3 → tk_1", newPosts: 4, errors: 1, status: "Đổi tài khoản giữa chừng", tone: "warn" },
  { at: "2 ngày trước", job: "Theo dõi tài khoản", account: "tk_3", newPosts: 0, errors: 0, status: "Session hết hạn", tone: "bad" },
];

export type Category = { slug: string; name: string };

export const CATEGORIES: Category[] = [
  { slug: "none", name: "Chưa gán" },
  { slug: "tam-su", name: "Tâm sự" },
  { slug: "drama", name: "Drama" },
  { slug: "cong-so", name: "Công sở" },
  { slug: "hai", name: "Hài" },
];

export const categoryName = (slug: string): string =>
  CATEGORIES.find((c) => c.slug === slug)?.name ?? slug;

export type Decision = "selected" | "kept" | "rejected";

export type Comment = {
  id: number;
  author: string;
  text: string;
  likes: number;
  seconds: number;
  auto: Decision;
  reason: string;
};

export const POST = {
  author: "tac_gia_mau",
  code: "XXXX",
  text: "[Nội dung bài viết gốc — giữ nguyên xuống dòng, emoji và link như trên Threads.]",
  likes: 1250,
  threadsReplies: 42,
  scrapedAt: "22:41",
  category: "none",
};

export const COMMENTS: Comment[] = [
  { id: 1, author: "@nguoi_dung_a", text: "[Comment nhiều like nhất]", likes: 320, seconds: 4, auto: "selected", reason: "" },
  { id: 2, author: "@nguoi_dung_b", text: "[Comment được chọn thứ hai]", likes: 210, seconds: 6, auto: "selected", reason: "" },
  { id: 3, author: "@nguoi_dung_c", text: "[Comment được chọn thứ ba]", likes: 150, seconds: 3, auto: "selected", reason: "" },
  { id: 4, author: "@nguoi_dung_d", text: "[Comment đạt lọc nhưng vượt ngân sách thời lượng]", likes: 90, seconds: 9, auto: "kept", reason: "Tự động: vượt thời lượng" },
  { id: 5, author: "@nguoi_dung_e", text: "[Comment chỉ có emoji]", likes: 40, seconds: 0, auto: "rejected", reason: "Tự động: chỉ emoji" },
  { id: 6, author: "@nguoi_dung_f", text: "[Comment chỉ tag người khác]", likes: 12, seconds: 0, auto: "rejected", reason: "Tự động: chỉ link / tag" },
];

export type LibPost = {
  id: number;
  author: string;
  text: string;
  category: string;
  likes: number;
  comments: number;
  scrapedAt: string;
  status: "fresh" | "project" | "error";
};

export const LIB_POSTS: LibPost[] = [
  { id: 1, author: "@tac_gia_1", text: "[Đoạn đầu bài viết, cắt sau khoảng hai dòng…]", category: "tam-su", likes: 1800, comments: 64, scrapedAt: "hôm nay 20:09", status: "fresh" },
  { id: 2, author: "@tac_gia_2", text: "[Đoạn đầu bài viết…]", category: "cong-so", likes: 940, comments: 31, scrapedAt: "hôm nay 20:08", status: "fresh" },
  { id: 3, author: "@tac_gia_3", text: "[Đoạn đầu bài viết…]", category: "none", likes: 2100, comments: 77, scrapedAt: "hôm nay 08:12", status: "fresh" },
  { id: 4, author: "@tac_gia_4", text: "[Đoạn đầu bài viết…]", category: "drama", likes: 3300, comments: 120, scrapedAt: "hôm nay 08:11", status: "project" },
  { id: 5, author: "@tac_gia_5", text: "(không lấy được nội dung)", category: "none", likes: 0, comments: 0, scrapedAt: "hôm nay 08:10", status: "error" },
  { id: 6, author: "@tac_gia_6", text: "[Đoạn đầu bài viết…]", category: "hai", likes: 760, comments: 22, scrapedAt: "hôm qua 15:31", status: "project" },
  { id: 7, author: "@tac_gia_7", text: "[Đoạn đầu bài viết…]", category: "tam-su", likes: 1250, comments: 48, scrapedAt: "hôm qua 15:30", status: "fresh" },
  { id: 8, author: "@tac_gia_8", text: "[Đoạn đầu bài viết…]", category: "cong-so", likes: 530, comments: 18, scrapedAt: "hôm qua 08:05", status: "project" },
];

export const LIB_STATUS_LABEL: Record<LibPost["status"], { label: string; tone: Tone }> = {
  fresh: { label: "Chưa làm video", tone: "off" },
  project: { label: "Đã có project", tone: "ok" },
  error: { label: "Cào lỗi — nhập tay?", tone: "bad" },
};

export type EventKey = "run_done" | "run_error" | "account_login" | "hot_post" | "job_missed";

export const EVENTS: { key: EventKey; name: string; example: string; tg: boolean; dc: boolean }[] = [
  { key: "run_done", name: "Lượt chạy xong", example: "Số bài mới, bài nổi bật", tg: true, dc: false },
  { key: "run_error", name: "Lượt chạy lỗi", example: "Timeout, payload trống, Chrome crash", tg: true, dc: true },
  { key: "account_login", name: "Tài khoản cần đăng nhập lại", example: "Session hết hạn hoặc bị chặn tạm", tg: true, dc: true },
  { key: "hot_post", name: "Có bài hot", example: "Bài vượt ngưỡng like bên dưới", tg: true, dc: false },
  { key: "job_missed", name: "Job không chạy đúng giờ", example: "Máy tắt / app không mở lúc hẹn", tg: false, dc: false },
];

export const VIDEO_PROJECTS = ["video_002", "video_001"];
export const VOICES = ["vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"];

export type Segment = {
  id: string;
  title: string;
  sub: string;
  text: string;
  voice: string;
  seconds: number;
  kind: "intro" | "post" | "comment";
};

export const VIDEO_SEGMENTS: Segment[] = [
  { id: "intro", title: "Intro", sub: "hook", text: "[Câu mở đầu]", voice: VOICES[0], seconds: 3, kind: "intro" },
  { id: "post", title: "Bài gốc", sub: "@tac_gia_mau", text: "[Nội dung bài viết đã làm sạch]", voice: VOICES[0], seconds: 12, kind: "post" },
  { id: "c1", title: "Comment 1", sub: "@nguoi_dung_a", text: "[Comment 1]", voice: VOICES[1], seconds: 4, kind: "comment" },
  { id: "c2", title: "Comment 2", sub: "@nguoi_dung_b", text: "[Comment 2]", voice: VOICES[1], seconds: 6, kind: "comment" },
  { id: "c3", title: "Comment 3", sub: "@nguoi_dung_c", text: "[Comment 3]", voice: VOICES[1], seconds: 3, kind: "comment" },
  { id: "outro", title: "Outro", sub: "kêu gọi follow", text: "[Câu kết]", voice: VOICES[0], seconds: 3, kind: "intro" },
];

export const TIMELINE_GAP = 0.4;
