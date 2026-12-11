/** Bố cục thẻ ảnh chat "kéo dài ảnh" (spec 2026-12-10 §4, §7.5) — hàm thuần, không đụng React. */
import { Easing, interpolate } from "remotion";
import { DEFAULT_STYLE, partStarts, timelineParts, type Timeline } from "./types";

/** Thẻ: rộng 1080 − 2×32, top 140, bo 48px, cao tối đa 78% khung (không bóng, không lớp mờ). */
export const CHAT_CARD = { left: 32, top: 140, width: 1016, radius: 48, maxHeight: Math.round(1920 * 0.78) };

export const REVEAL_PAD = 4;

/** Chỗ trống tối thiểu dưới thẻ (ảnh chat / chuỗi bài) để đặt meme "Dưới thẻ" (meme inline cao tới 620px) */
export const MIN_MEME_SPACE = 480;

export type ChatGroup = {
  group: string;
  image: string;
  width: number;
  height: number;
  cropTop: number;
  startSec: number;
  endSec: number;
  /** mỗi tin: lúc bắt đầu đọc + đáy tin trong ảnh gốc */
  steps: { startSec: number; bottom: number }[];
};

/** Gom các đoạn chat liền nhau cùng `chat.group` thành một thẻ (sống suốt các tin, kể cả chat_gap). */
export function chatGroups(timeline: Timeline): ChatGroup[] {
  const parts = timelineParts(timeline);
  const starts = partStarts(timeline);
  const out: ChatGroup[] = [];
  let cur: ChatGroup | null = null;
  parts.forEach((p, i) => {
    const chat = p.kind === "segment" && p.segment.kind === "chat" ? p.segment.chat : null;
    if (!chat) {
      cur = null;
      return;
    }
    const start = starts[i] ?? 0;
    if (!cur || cur.group !== chat.group) {
      cur = {
        group: chat.group,
        image: chat.image,
        width: chat.width,
        height: chat.height,
        cropTop: chat.crop_top,
        startSec: start,
        endSec: start + p.duration,
        steps: [],
      };
      out.push(cur);
    }
    cur.steps.push({ startSec: start, bottom: chat.reveal_bottom });
    cur.endSec = start + p.duration;
  });
  return out;
}

/** Tốc độ hiệu ứng (giây) theo style; thiếu → 0.75. */
export const chatAnimOf = (timeline: Timeline): number =>
  timeline.style?.chat_anim ?? DEFAULT_STYLE.chat_anim ?? 0.75;

/** Chiều cao thẻ + độ trượt ảnh lên tại giây `tSec` (tính từ đầu video). */
export function chatCardAt(g: ChatGroup, tSec: number, anim: number): { height: number; shift: number } {
  if (g.steps.length === 0 || g.width <= 0) return { height: 0, shift: 0 };
  const scale = CHAT_CARD.width / g.width;
  // +4px dưới đáy tin: khe giữa 2 bong bóng Messenger chỉ ~6px (ảnh 828px) — +8 sẽ lộ mép tin sau
  const want = (i: number) => (i < 0 ? 0 : Math.max(0, (g.steps[i].bottom + REVEAL_PAD - g.cropTop) * scale));
  let i = 0;
  for (let k = 0; k < g.steps.length; k++) if (g.steps[k].startSec <= tSec) i = k;
  const t0 = g.steps[i].startSec;
  const w = interpolate(tSec, [t0, t0 + Math.max(0.01, anim)], [want(i - 1), want(i)], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const height = Math.min(w, CHAT_CARD.maxHeight);
  return { height, shift: w - height };
}
