/** Schema hợp đồng chung với pipeline/timeline.py (nguồn: docs/SCHEMA.md) */

export type Word = {
  text: string;
  /** giây, tương đối đầu segment */
  start: number;
  end: number;
};

export type MemeRef = {
  file: string;
  at: number;
  duration: number;
  position: "top" | "center";
  /** tiếng của meme video (0..1); thiếu → 1, 0 = tắt tiếng */
  volume?: number | null;
};

export type SfxRef = {
  file: string;
  at: number;
  volume?: number | null;
};

/** Lời / giọng sửa tay ở app; `source` = text gốc lúc sửa */
export type SegmentOverride = {
  text: string;
  voice: string;
  source: string;
  /** lời đọc riêng cho TTS, khác chữ trên video; thiếu → đọc `text` */
  speech?: string | null;
};

/** Đoạn `kind: "chat"`: tin trong ảnh chat. Một thẻ cho cả nhóm (`group`), mở tới `reveal_bottom` khi tin bắt đầu. */
export type ChatRef = {
  /** id ảnh (chat<k>) */
  group: string;
  /** relative public/, vd. "projects/<p>/chats/chat1.png" */
  image: string;
  /** kích thước ảnh gốc (pixel) */
  width: number;
  height: number;
  /** cắt bỏ phía trên (thanh trạng thái, hoặc cả thanh tên khi style.chat_head = false) */
  crop_top: number;
  /** đáy tin này trong ảnh gốc */
  reveal_bottom: number;
  side: "L" | "R";
};

/** Ảnh trong bài/phần (chỉ để nhìn); file relative public/ */
export type ImageRef = { file: string; width: number; height: number };

/** `Segment.frame` = đứng riêng, không gom khung. Khớp FRAME_SOLO ở pipeline/timeline.py */
export const FRAME_SOLO = "-";

export type Segment = {
  id: string;
  /** text = lời tự viết (chữ to), image = một ảnh một lời đọc */
  kind: "post" | "comment" | "chat" | "text" | "image";
  author: string;
  /** chữ HIỆN trên thẻ + phụ đề (`words` là các từ của chữ này) */
  text: string;
  /** lời đang có audio khi khác `text` (chỉnh tay cho TTS); thiếu → đọc đúng `text` */
  speech?: string | null;
  /** đường dẫn tương đối từ public/, ví dụ "projects/video_001/audio/seg_00.mp3"; "" = chưa tạo giọng (khung nháp) */
  audio: string;
  duration: number;
  words: Word[];
  /** kiểu cũ (một meme); Python luôn ghi null — đọc qua `segmentMemes` */
  meme?: MemeRef | null;
  /** nhiều meme trong một đoạn, `at` tính từ đầu đoạn */
  memes?: MemeRef[];
  sfx?: SfxRef | null;
  /** giọng đã dùng tạo audio */
  voice?: string | null;
  override?: SegmentOverride | null;
  /** lượt thích từ input (hiện trên card kiểu Threads); thiếu → không hiện số */
  likes?: number | null;
  /** chỉ có khi kind === "chat" */
  chat?: ChatRef | null;
  /** kind "post": số phần trong chuỗi (1 = seg_00, n = part_NN); thiếu ở timeline cũ */
  part?: number | null;
  /** kind "post": ảnh của phần (hiện cùng câu cuối) */
  images?: ImageRef[] | null;
  /** ảnh đại diện của `author`, relative public/; thiếu → hình người mặc định. Không hiện khi `anonymize` */
  avatar?: string | null;
  /** kind "comment": id đoạn comment gốc của nhánh (trả lời lồng, đứng liền sau nó); thiếu → comment thường */
  reply_to?: string | null;
  /** kind "image": ảnh hiện trong khung */
  image?: ImageRef | null;
  /** post / comment: thiếu / null = gom khung tự động; FRAME_SOLO = đứng riêng; chuỗi khác = id khung (đoạn liền nhau) */
  frame?: string | null;
};

/** Mọi meme của segment (gộp `meme` kiểu cũ vào đầu `memes`). */
export function segmentMemes(seg: Segment): MemeRef[] {
  return seg.meme ? [seg.meme, ...(seg.memes ?? [])] : seg.memes ?? [];
}

export type MusicRef = {
  file: string;
  volume: number;
  /** hệ số nhạc khi đang có giọng; thiếu → 0.4 */
  duck?: number | null;
};

export type Style = {
  card: "dark" | "light" | "glass";
  /** cỡ chữ card bài gốc (comment nhỏ hơn 4px) */
  font_size: number;
  caption: "word" | "line" | "off";
  caption_pos: "top" | "below" | "middle" | "bottom";
  /** giây chạy hiệu ứng thẻ ảnh chat (0.2–3.0); thiếu → 0.75 */
  chat_anim?: number | null;
  /** giữ thanh tên người chat ở đầu ảnh; thiếu → true */
  chat_head?: boolean | null;
  /** phụ đề cho đoạn chat; thiếu → false */
  chat_caption?: boolean | null;
  /** bài hiện dần theo câu ("off" = mỗi phần hiện cả một lần); thiếu → "sentence" */
  post_reveal?: "sentence" | "off" | null;
  /** logo kênh ở giữa đỉnh khung suốt video; thiếu → false */
  logo?: boolean | null;
};

/** Intro / outro. audio "" + duration 0 = chưa tạo giọng (không phát, không tính thời lượng) */
export type Bumper = {
  text: string;
  voice: string;
  /** false = tắt (giữ lời/giọng để bật lại): không phát, không tính thời lượng; thiếu → true */
  enabled?: boolean;
  /** chữ lớn giữa màn | chỉ đọc | màn logo kênh + câu đang đọc */
  display: "big" | "voice" | "logo";
  /** lời đọc riêng, khác chữ hiện; thiếu → đọc `text` */
  speech?: string | null;
  audio: string;
  duration: number;
  words: Word[];
};

export type Timeline = {
  fps: number;
  bg: string;
  music?: MusicRef | null;
  gap: number;
  /** nghỉ giữa 2 tin cùng một ảnh chat (0–2); thiếu → 0.15 */
  chat_gap?: number | null;
  /** người dùng đã xếp tay ở tab Đoạn & giọng → build giữ thứ tự đoạn */
  arranged?: boolean;
  segments: Segment[];
  style?: Style | null;
  intro?: Bumper | null;
  outro?: Bumper | null;
};

export type VideoProps = {
  project: string;
  timeline: Timeline;
  anonymize?: boolean;
};

export const DEFAULT_STYLE: Style = {
  card: "dark",
  font_size: 36,
  caption: "word",
  caption_pos: "bottom",
  chat_anim: 0.75,
  chat_head: true,
  chat_caption: false,
  post_reveal: "sentence",
  logo: false,
};

export const DEFAULT_CHAT_GAP = 0.15;

export const DEFAULT_DUCK = 0.4;

export const defaultTimeline: Timeline = {
  fps: 30,
  bg: "assets/bg/.gitkeep",
  gap: 0.4,
  segments: [],
};

export type TimelinePart =
  | { kind: "intro" | "outro"; id: "intro" | "outro"; duration: number; bumper: Bumper }
  | { kind: "segment"; id: string; duration: number; segment: Segment };

/** Intro/outro đang bật (thiếu `enabled` → bật) — khớp `bumper_on` trong pipeline/timeline.py */
export const bumperOn = (b?: Bumper | null): b is Bumper => !!b && b.enabled !== false;
/** Đang bật và đã có giọng — khớp `bumper_plays` trong pipeline/timeline.py */
const hasVoice = (b?: Bumper | null): b is Bumper => bumperOn(b) && !!b.audio && b.duration > 0;

/** Màn logo ở cuối video giữ thêm chừng này giây sau khi đọc xong — khớp `LOGO_HOLD` trong pipeline/timeline.py */
export const LOGO_HOLD = 1.2;

/** Các phần phát lần lượt — khớp `timeline_parts` trong pipeline/timeline.py */
export function timelineParts(timeline: Timeline): TimelinePart[] {
  const parts: TimelinePart[] = [];
  if (hasVoice(timeline.intro)) parts.push({ kind: "intro", id: "intro", duration: timeline.intro.duration, bumper: timeline.intro });
  for (const s of timeline.segments) parts.push({ kind: "segment", id: s.id, duration: s.duration, segment: s });
  if (hasVoice(timeline.outro)) {
    const hold = timeline.outro.display === "logo" ? LOGO_HOLD : 0;
    parts.push({ kind: "outro", id: "outro", duration: timeline.outro.duration + hold, bumper: timeline.outro });
  }
  return parts;
}

const chatGroupOf = (p: TimelinePart | undefined): string | null =>
  p && p.kind === "segment" && p.segment.kind === "chat" && p.segment.chat ? p.segment.chat.group : null;

/** Khoảng nghỉ giữa phần i và i+1 — khớp `gap_after` trong pipeline/timeline.py:
 * `chat_gap` nếu cả hai là tin của cùng một ảnh chat, không thì `gap`. */
export function gapAfter(timeline: Timeline, parts: TimelinePart[], i: number): number {
  const g = chatGroupOf(parts[i]);
  if (g !== null && i + 1 < parts.length && g === chatGroupOf(parts[i + 1])) {
    return timeline.chat_gap ?? DEFAULT_CHAT_GAP;
  }
  return timeline.gap;
}

/** Giây bắt đầu của từng phần (cùng thứ tự timelineParts) */
export function partStarts(timeline: Timeline): number[] {
  const parts = timelineParts(timeline);
  const starts: number[] = [];
  let t = 0;
  parts.forEach((p, i) => {
    starts.push(t);
    t += p.duration + gapAfter(timeline, parts, i);
  });
  return starts;
}

export function totalDurationSeconds(timeline: Timeline): number {
  const parts = timelineParts(timeline);
  if (parts.length === 0) return 0;
  let total = 0;
  parts.forEach((p, i) => {
    total += p.duration + (i < parts.length - 1 ? gapAfter(timeline, parts, i) : 0);
  });
  return total;
}
