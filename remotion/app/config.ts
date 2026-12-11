// Hằng số dùng chung giữa các màn (không phải dữ liệu mẫu).
import type { ScrapeJobInput, Source } from "./api/types";

// Hai mục đầu = giọng mặc định bài gốc / comment (khớp pipeline/tts.py)
export const VOICES = [
  "vieneu:Ngọc Huyền",
  "vieneu:Hải Đăng",
  "vieneu:Trúc Ly",
  "vieneu:Mai Anh",
  "vieneu:Thùy Dung",
  "vieneu:Thiện Minh",
  "vieneu:Quốc Tuấn",
  "vieneu:Adam bựa",
  "vi-VN-HoaiMyNeural",
  "vi-VN-NamMinhNeural",
];

export const SOURCE_LABEL: Record<Source, string> = {
  feed: "Feed “Dành cho bạn”",
  users: "Theo tài khoản",
  search: "Từ khoá",
  urls: "Danh sách URL",
};

export const SOURCE_HELP: Record<Source, string> = {
  feed: "Cuộn feed của tài khoản đang dùng, lấy bài đạt lọc.",
  users: "Lấy bài mới của các tài khoản dưới đây (bỏ bài repost của người khác).",
  search: "Tìm theo từ khoá trên Threads, lấy bài trong kết quả.",
  urls: "Cào đúng các link dán vào.",
};

export const SOURCE_LIST_HINT: Record<Source, [label: string, placeholder: string]> = {
  feed: ["", ""],
  users: ["Danh sách @username (mỗi dòng một)", "@tai_khoan_1\n@tai_khoan_2"],
  search: ["Từ khoá (mỗi dòng một)", "tâm sự\ncrush"],
  urls: ["URL bài (mỗi dòng một)", "https://www.threads.com/@user/post/XXXX"],
};

export const DAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

/** Giá trị mặc định khi bấm "+ Job mới" (khớp mặc định ScrapeJobIn phía server) */
export const NEW_JOB: ScrapeJobInput = {
  name: "Job mới",
  source: "feed",
  source_list: "",
  account: null,
  fallback: true,
  max_posts: 10,
  min_likes: 0,
  min_comments: 0,
  category: null,
  skip_existing: true,
  headless: true,
  delay_min_s: 2,
  delay_max_s: 5,
  scroll_count: 8,
  timeout_s: 60,
  schedule: { mode: "manual", interval_hours: 6, time: "08:00", jitter_min: 15, days: [true, true, true, true, true, true, true] },
  enabled: false,
};

export const STATUS_LABEL = {
  fresh: { label: "Chưa làm video", tone: "off" },
  project: { label: "Đã có project", tone: "ok" },
  error: { label: "Cào lỗi — nhập tay?", tone: "bad" },
} as const;
