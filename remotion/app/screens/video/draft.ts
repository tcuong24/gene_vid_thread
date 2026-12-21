// Bản nháp Timeline trên màn Cấu hình video: mọi tab sửa cùng một Timeline,
// Player phát bản nháp, nút Lưu gửi phần khác so với bản đã lưu (saved).
import type { SpeechText, TimelineSettings } from "../../api/projects";
import { VOICES } from "../../config";
import { segmentMemes, type Bumper, type Segment, type Timeline } from "../../../src/types";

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
  if (seg.kind === "post") return seg.id === "seg_00" ? "Bài gốc" : `Phần ${seg.part ?? Number(seg.id.replace(/^part_/, ""))}`;
  if (seg.kind === "chat") {
    // id chat<k>_<nn>: nn là số định danh của tin trong ảnh
    const m = /^chat(\d+)_(\d+)$/.exec(seg.id);
    return m ? `Ảnh ${m[1]} · tin ${Number(m[2])}` : seg.id;
  }
  // Trả lời lồng đánh số theo comment gốc: "Trả lời 2.1" = trả lời đầu của Comment 2
  const heads = t.segments.filter((s) => s.kind === "comment" && !s.reply_to);
  if (seg.reply_to) {
    const root = heads.findIndex((s) => s.id === seg.reply_to) + 1;
    return `Trả lời ${root}.${t.segments.filter((s) => s.reply_to === seg.reply_to).indexOf(seg) + 1}`;
  }
  return `Comment ${heads.indexOf(seg) + 1}`;
};

const squash = (s: string) => s.trim().split(/\s+/).join(" ");

/** Lời đọc riêng có hiệu lực: rỗng hoặc trùng chữ trên video → null (đọc theo chữ). Khớp `clean_speech` (pipeline/timeline.py) */
export const cleanSpeech = (text: string, speech?: string | null): string | null =>
  !speech || !speech.trim() || squash(speech) === squash(text) ? null : speech.trim();

/** Chữ trên video / lời đọc riêng / giọng sẽ dùng cho đoạn (override nếu có). `speech` giữ nguyên chữ đang gõ (có thể rỗng). */
export const wantedSpeech = (seg: Segment): { text: string; speech: string | null; voice: string } =>
  seg.override
    ? { text: seg.override.text, speech: seg.override.speech ?? null, voice: seg.override.voice }
    : { text: seg.text, speech: seg.speech ?? null, voice: seg.voice ?? defaultVoice(seg.kind) };

/** Đổi chữ trên video / lời đọc riêng / giọng của đoạn trong bản nháp. Về đúng như audio hiện có → bỏ override.
 *  Đoạn đang có lời đọc riêng thì luôn giữ override: build lại đọc lời sửa từ đó. */
export function withSpeech(seg: Segment, patch: { text?: string; speech?: string | null; voice?: string }): Segment {
  const { text, speech, voice } = { ...wantedSpeech(seg), ...patch };
  const current = seg.voice ?? defaultVoice(seg.kind);
  if (text === seg.text && speech === null && !seg.speech && voice === current && (!seg.override || seg.override.source === seg.text)) {
    return { ...seg, override: null };
  }
  return { ...seg, override: { text, voice, source: seg.override?.source ?? seg.text, speech } };
}

/** Khớp `stale_parts` (pipeline/timeline.py), tính trên bản nháp */
export function staleParts(t: Timeline): string[] {
  const out: string[] = [];
  const noVoice = (b?: Bumper | null) => !!b && (!b.audio || b.duration <= 0);
  if (noVoice(t.intro)) out.push("intro");
  for (const s of t.segments) {
    const ov = s.override;
    if (!s.audio || (ov && (ov.text !== s.text || cleanSpeech(ov.text, ov.speech) !== (s.speech ?? null) || ov.voice !== s.voice))) out.push(s.id);
  }
  if (noVoice(t.outro)) out.push("outro");
  return out;
}

/** Đổi lời/giọng/hiển thị intro hoặc outro trong bản nháp; text rỗng → bỏ. Đổi lời/giọng → mất audio cũ. */
export function withBumper(prev: Bumper | null | undefined, sp: SpeechText | null): Bumper | null {
  if (!sp || !sp.text.trim()) return null;
  const display = sp.display ?? prev?.display ?? "big";
  const speech = sp.speech ?? null;
  const sameSpeech = prev && cleanSpeech(prev.text, prev.speech) === cleanSpeech(sp.text, speech);
  if (prev && prev.text === sp.text.trim() && sameSpeech && prev.voice === sp.voice) return { ...prev, speech, display };
  return { text: sp.text, speech, voice: sp.voice, display, audio: "", duration: 0, words: [] };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const speech = (b?: Bumper | null): SpeechText | null =>
  b ? { text: b.text.trim(), speech: cleanSpeech(b.text, b.speech), voice: b.voice, display: b.display } : null;
const override = (s: Segment): SpeechText | null =>
  s.override ? { text: s.override.text, speech: cleanSpeech(s.override.text, s.override.speech), voice: s.override.voice } : null;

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
    if (!same(segmentMemes(s), segmentMemes(old)) || !same(s.sfx, old.sfx)) {
      (body.media ??= {})[s.id] = { memes: segmentMemes(s), sfx: s.sfx ?? null };
    }
    if (!same(override(s), override(old))) {
      (body.overrides ??= {})[s.id] = override(s);
    }
  }
  if (!same(speech(draft.intro), speech(saved.intro))) body.intro = speech(draft.intro);
  if (!same(speech(draft.outro), speech(saved.outro))) body.outro = speech(draft.outro);
  return body;
}

export const isEmpty = (b: TimelineSettings) => Object.keys(b).length === 0;
