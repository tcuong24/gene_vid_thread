// Định dạng thời gian / số theo kiểu hiển thị trong app (giờ máy người dùng).

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO UTC → "hôm nay 20:09" / "hôm qua 15:31" / "28/11 08:05" / "28/11/2025" */
export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((day(now) - day(d)) / 86_400_000);
  if (diffDays === 0) return `hôm nay ${hm}`;
  if (diffDays === 1) return `hôm qua ${hm}`;
  if (d.getFullYear() === now.getFullYear()) return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${hm}`;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** ISO UTC → "5 phút trước" / "3 giờ trước" / fmtTime nếu lâu hơn 1 ngày */
export function fmtAgo(iso: string | null | undefined): string {
  if (!iso) return "chưa";
  const sec = (Date.now() - new Date(iso).getTime()) / 1000;
  if (sec < 60) return "vừa xong";
  if (sec < 3600) return `${Math.floor(sec / 60)} phút trước`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)} giờ trước`;
  return fmtTime(iso);
}

/** 1800 → "1.800" */
export const fmtNum = (n: number | null | undefined): string => (n === null || n === undefined ? "?" : n.toLocaleString("vi-VN"));
