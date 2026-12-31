/** Khung chuỗi bài viết (spec chuỗi bài 2026-12-10 §6) + khung nhánh comment — hàm thuần, không đụng React. */
import { FRAME_SOLO, partStarts, timelineParts, type Segment, type Timeline } from "./types";

export type ThreadGroup = {
  /** "post" = bài + phần tự nối; "comment" = comment gốc + các trả lời lồng của nó */
  kind: "post" | "comment";
  /** Mã khung người dùng gom tay (`Segment.frame`); null = khung tự động */
  frame: string | null;
  startSec: number;
  endSec: number;
  parts: { seg: Segment; startSec: number }[];
};

/** Gom thành một khung, sống cả khoảng `gap` giữa các đoạn: các đoạn `post` liền nhau (seg_00, part_NN…), và comment có
 *  trả lời lồng đứng ngay sau (`reply_to` = id của nó). Comment không có trả lời không vào đây (vẽ bằng ThreadsCard).
 *  Đoạn có `frame` (xếp tay) thắng quy tắc trên: các đoạn LIỀN NHAU cùng mã = một khung (trộn bài + comment được,
 *  kind = đoạn đầu); FRAME_SOLO = đứng riêng. Đoạn tự động không vào khung tay và ngược lại. */
export function threadGroups(timeline: Timeline): ThreadGroup[] {
  const parts = timelineParts(timeline);
  const starts = partStarts(timeline);
  const out: ThreadGroup[] = [];
  let cur: ThreadGroup | null = null;
  parts.forEach((p, i) => {
    if (p.kind !== "segment" || (p.segment.kind !== "post" && p.segment.kind !== "comment")) {
      cur = null;
      return;
    }
    const start = starts[i] ?? 0;
    const { kind } = p.segment;
    const frame = p.segment.frame ?? null;
    const joins =
      cur === null
        ? false
        : frame !== null
          ? frame !== FRAME_SOLO && cur.frame === frame
          : cur.frame === null && cur.kind === kind && (kind === "post" || p.segment.reply_to === cur.parts[0].seg.id);
    if (!cur || !joins) {
      cur = { kind, frame, startSec: start, endSec: start, parts: [] };
      out.push(cur);
    }
    cur.parts.push({ seg: p.segment, startSec: start });
    cur.endSec = start + p.duration;
  });
  return out.filter((g) => g.kind === "post" || g.parts.length > 1);
}
