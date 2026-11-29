/** Schema hợp đồng chung với pipeline/timeline.py */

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
  volume?: number;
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
  meme?: MemeRef;
  sfx?: SfxRef;
};

export type MusicRef = {
  file: string;
  volume: number;
};

export type Timeline = {
  fps: number;
  bg: string;
  music?: MusicRef;
  gap: number;
  segments: Segment[];
};

export type VideoProps = {
  project: string;
  timeline: Timeline;
  anonymize?: boolean;
};

export const defaultTimeline: Timeline = {
  fps: 30,
  bg: "assets/bg/.gitkeep",
  gap: 0.4,
  segments: [],
};

export function totalDurationSeconds(timeline: Timeline): number {
  if (timeline.segments.length === 0) return 0;
  const gaps = timeline.gap * Math.max(0, timeline.segments.length - 1);
  return (
    timeline.segments.reduce((sum, s) => sum + s.duration, 0) + gaps
  );
}
