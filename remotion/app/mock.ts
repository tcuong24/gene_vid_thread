// Dữ liệu mẫu còn lại: chỉ màn Cài đặt (thông báo Telegram/Discord chưa có backend — ngoài phạm vi).
// Các màn khác đã dùng API thật (api/*).

export type EventKey = "run_done" | "run_error" | "account_login" | "hot_post" | "job_missed";

export const EVENTS: { key: EventKey; name: string; example: string; tg: boolean; dc: boolean }[] = [
  { key: "run_done", name: "Lượt chạy xong", example: "Số bài mới, bài nổi bật", tg: true, dc: false },
  { key: "run_error", name: "Lượt chạy lỗi", example: "Timeout, payload trống, Chrome crash", tg: true, dc: true },
  { key: "account_login", name: "Tài khoản cần đăng nhập lại", example: "Session hết hạn hoặc bị chặn tạm", tg: true, dc: true },
  { key: "hot_post", name: "Có bài hot", example: "Bài vượt ngưỡng like bên dưới", tg: true, dc: false },
  { key: "job_missed", name: "Job không chạy đúng giờ", example: "Máy tắt / app không mở lúc hẹn", tg: false, dc: false },
];
