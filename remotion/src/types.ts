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
};

export type Segment = {
  id: string;
  kind: "post" | "comment";
  author: string;
  text: string;
  /** đường dẫn tương đối từ public/, ví dụ "projects/video_001/audio/seg_00.mp3" */
  audio: string;
  duration: number;
  words: Word[];
  meme?: MemeRef | null;
  sfx?: SfxRef | null;
  /** giọng đã dùng tạo audio */
  voice?: string | null;
  override?: SegmentOverride | null;
};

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
  caption_pos: "below" | "middle" | "bottom";
};

/** Intro / outro. audio "" + duration 0 = chưa tạo giọng (không phát, không tính thời lượng) */
export type Bumper = {
  text: string;
  voice: string;
  display: "big" | "voice";
  audio: string;
  duration: number;
  words: Word[];
};

export type Timeline = {
  fps: number;
  bg: string;
  music?: MusicRef | null;
  gap: number;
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
};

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

const hasVoice = (b?: Bumper | null): b is Bumper => !!b && !!b.audio && b.duration > 0;

/** Các phần phát lần lượt — khớp `timeline_parts` trong pipeline/timeline.py */
export function timelineParts(timeline: Timeline): TimelinePart[] {
  const parts: TimelinePart[] = [];
  if (hasVoice(timeline.intro)) parts.push({ kind: "intro", id: "intro", duration: timeline.intro.duration, bumper: timeline.intro });
  for (const s of timeline.segments) parts.push({ kind: "segment", id: s.id, duration: s.duration, segment: s });
  if (hasVoice(timeline.outro)) parts.push({ kind: "outro", id: "outro", duration: timeline.outro.duration, bumper: timeline.outro });
  return parts;
}

/** Giây bắt đầu của từng phần (cùng thứ tự timelineParts) */
export function partStarts(timeline: Timeline): number[] {
  const starts: number[] = [];
  let t = 0;
  for (const p of timelineParts(timeline)) {
    starts.push(t);
    t += p.duration + timeline.gap;
  }
  return starts;
}

export function totalDurationSeconds(timeline: Timeline): number {
  const parts = timelineParts(timeline);
  if (parts.length === 0) return 0;
  return parts.reduce((sum, p) => sum + p.duration, 0) + timeline.gap * (parts.length - 1);
}
