/** Khung chuỗi bài viết (spec chuỗi bài 2026-12-10 §6) + khung nhánh comment — hàm thuần, không đụng React. */
import { partStarts, timelineParts, type Segment, type Timeline } from "./types";

export type ThreadGroup = {
  /** "post" = bài + phần tự nối; "comment" = comment gốc + các trả lời lồng của nó */
  kind: "post" | "comment";
  startSec: number;
  endSec: number;
  parts: { seg: Segment; startSec: number }[];
};

/** Gom thành một khung, sống cả khoảng `gap` giữa các đoạn: các đoạn `post` liền nhau (seg_00, part_NN…), và comment có
 *  trả lời lồng đứng ngay sau (`reply_to` = id của nó). Comment không có trả lời không vào đây (vẽ bằng ThreadsCard). */
export function threadGroups(timeline: Timeline): ThreadGroup[] {
  const parts = timelineParts(timeline);
  const starts = partStarts(timeline);
  const out: ThreadGroup[] = [];
  let cur: ThreadGroup | null = null;
  parts.forEach((p, i) => {
    if (p.kind !== "segment" || p.segment.kind === "chat") {
      cur = null;
      return;
    }
    const start = starts[i] ?? 0;
    const { kind } = p.segment;
    const joins = cur !== null && cur.kind === kind && (kind === "post" || p.segment.reply_to === cur.parts[0].seg.id);
    if (!cur || !joins) {
      cur = { kind, startSec: start, endSec: start, parts: [] };
      out.push(cur);
    }
    cur.parts.push({ seg: p.segment, startSec: start });
    cur.endSec = start + p.duration;
  });
  return out.filter((g) => g.kind === "post" || g.parts.length > 1);
}
