// Bản nháp Timeline trên màn Cấu hình video: mọi tab sửa cùng một Timeline,
// Player phát bản nháp, nút Lưu gửi phần khác so với bản đã lưu (saved).
import type { SpeechText, TimelineSettings } from "../../api/projects";
import { VOICES } from "../../config";
import type { Bumper, Segment, Timeline } from "../../../src/types";

export const MISSING_BG = "assets/bg/.gitkeep";
export const baseName = (p: string) => p.split("/").pop() ?? p;

export const fmt = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

/** Giọng mặc định theo loại đoạn — khớp DEFAULT_POST_VOICE / DEFAULT_COMMENT_VOICE (pipeline/tts.py) */
export const defaultVoice = (kind: Segment["kind"]) => (kind === "post" ? VOICES[0] : VOICES[1]);

export const segTitle = (t: Timeline, seg: Segment): string => {
  if (seg.kind === "post") return "Bài gốc";
  const n = t.segments.filter((s) => s.kind === "comment").indexOf(seg) + 1;
  return `Comment ${n}`;
};

/** Lời / giọng sẽ dùng cho đoạn (override nếu có) */
export const wantedSpeech = (seg: Segment): { text: string; voice: string } =>
  seg.override
    ? { text: seg.override.text, voice: seg.override.voice }
    : { text: seg.text, voice: seg.voice ?? defaultVoice(seg.kind) };

/** Đặt lời/giọng mới cho đoạn trong bản nháp. Về đúng như audio hiện có → bỏ override. */
export function withSpeech(seg: Segment, text: string, voice: string): Segment {
  const current = seg.voice ?? defaultVoice(seg.kind);
  if (text === seg.text && voice === current && (!seg.override || seg.override.source === seg.text)) {
    return { ...seg, override: null };
  }
  return { ...seg, override: { text, voice, source: seg.override?.source ?? seg.text } };
}

/** Khớp `stale_parts` (pipeline/timeline.py), tính trên bản nháp */
export function staleParts(t: Timeline): string[] {
  const out: string[] = [];
  const noVoice = (b?: Bumper | null) => !!b && (!b.audio || b.duration <= 0);
  if (noVoice(t.intro)) out.push("intro");
  for (const s of t.segments) {
    if (s.override && (s.override.text !== s.text || s.override.voice !== s.voice)) out.push(s.id);
  }
  if (noVoice(t.outro)) out.push("outro");
  return out;
}

/** Đổi lời/giọng/hiển thị intro hoặc outro trong bản nháp; text rỗng → bỏ. Đổi lời/giọng → mất audio cũ. */
export function withBumper(prev: Bumper | null | undefined, sp: SpeechText | null): Bumper | null {
  if (!sp || !sp.text.trim()) return null;
  const display = sp.display ?? prev?.display ?? "big";
  if (prev && prev.text === sp.text.trim() && prev.voice === sp.voice) return { ...prev, display };
  return { text: sp.text, voice: sp.voice, display, audio: "", duration: 0, words: [] };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const speech = (b?: Bumper | null): SpeechText | null => (b ? { text: b.text.trim(), voice: b.voice, display: b.display } : null);

/** Phần khác giữa bản nháp và bản đã lưu → body PUT /timeline. Rỗng = không có gì để lưu. */
export function diffSettings(saved: Timeline, draft: Timeline): TimelineSettings {
  const body: TimelineSettings = {};
  if (draft.bg !== saved.bg) body.bg = draft.bg === MISSING_BG ? "" : draft.bg;
  if (!same(draft.music, saved.music)) body.music = draft.music ?? null;
  if (draft.gap !== saved.gap) body.gap = draft.gap;
  if (!same(draft.style, saved.style)) body.style = draft.style ?? null;
  const savedById = new Map(saved.segments.map((s) => [s.id, s]));
  for (const s of draft.segments) {
    const old = savedById.get(s.id);
    if (!old) continue;
    if (!same(s.meme, old.meme) || !same(s.sfx, old.sfx)) {
      (body.media ??= {})[s.id] = { meme: s.meme ?? null, sfx: s.sfx ?? null };
    }
    if (!same(s.override, old.override)) {
      (body.overrides ??= {})[s.id] = s.override ? { text: s.override.text, voice: s.override.voice } : null;
    }
  }
  if (!same(speech(draft.intro), speech(saved.intro))) body.intro = speech(draft.intro);
  if (!same(speech(draft.outro), speech(saved.outro))) body.outro = speech(draft.outro);
  return body;
}

export const isEmpty = (b: TimelineSettings) => Object.keys(b).length === 0;
