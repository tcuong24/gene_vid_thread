// Bản nháp Timeline trên màn Cấu hình video: mọi tab sửa cùng một Timeline,
// Player phát bản nháp, nút Lưu gửi phần khác so với bản đã lưu (saved).
import type { LayoutEntry, SpeechText, TimelineSettings } from "../../api/projects";
import { VOICES } from "../../config";
import { FRAME_SOLO, bumperOn, segmentMemes, type Bumper, type ImageRef, type Segment, type Timeline } from "../../../src/types";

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
  if (seg.kind === "text") return "Lời tự viết";
  if (seg.kind === "image") return "Ảnh";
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
  const noVoice = (b?: Bumper | null) => bumperOn(b) && (!b.audio || b.duration <= 0);
  if (noVoice(t.intro)) out.push("intro");
  for (const s of t.segments) {
    const ov = s.override;
    if (!s.audio || (ov && (ov.text !== s.text || cleanSpeech(ov.text, ov.speech) !== (s.speech ?? null) || ov.voice !== s.voice))) out.push(s.id);
  }
  if (noVoice(t.outro)) out.push("outro");
  return out;
}

/** Đổi lời/giọng/hiển thị/bật-tắt intro hoặc outro trong bản nháp; text rỗng → bỏ. Đổi lời/giọng → mất audio cũ. */
export function withBumper(prev: Bumper | null | undefined, sp: SpeechText | null): Bumper | null {
  if (!sp || !sp.text.trim()) return null;
  const display = sp.display ?? prev?.display ?? "big";
  const enabled = sp.enabled ?? prev?.enabled ?? true;
  const speech = sp.speech ?? null;
  const sameSpeech = prev && cleanSpeech(prev.text, prev.speech) === cleanSpeech(sp.text, speech);
  if (prev && prev.text === sp.text.trim() && sameSpeech && prev.voice === sp.voice) return { ...prev, speech, display, enabled };
  return { text: sp.text, speech, voice: sp.voice, display, enabled, audio: "", duration: 0, words: [] };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const speech = (b?: Bumper | null): SpeechText | null =>
  b ? { text: b.text.trim(), speech: cleanSpeech(b.text, b.speech), voice: b.voice, display: b.display, enabled: b.enabled !== false } : null;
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
  if (layoutChanged(saved, draft)) body.layout = toLayout(draft, saved);
  if (!same(speech(draft.intro), speech(saved.intro))) body.intro = speech(draft.intro);
  if (!same(speech(draft.outro), speech(saved.outro))) body.outro = speech(draft.outro);
  return body;
}

export const isEmpty = (b: TimelineSettings) => Object.keys(b).length === 0;

// --- Xếp khối ở tab Đoạn & giọng (bản nháp; lưu = gửi `layout`, pipeline/layout.py) ---
// Khối chưa lưu mang id tạm bắt đầu bằng "+": "+text_N" / "+img_N" (khối mới), "+cmt_<comment id>",
// "+copy_N_<id gốc>" (nhân đôi khối đã lưu). Server cấp id thật khi lưu.

export const isNewId = (id: string) => id.startsWith("+");

/** Chỉ giữ chữ và số (bỏ link, @tên, emoji, dấu câu, khoảng trắng) để so khớp */
const letters = (s: string) =>
  s.replace(/https?:\/\/\S+|www\.\S+/gi, "").replace(/@[\w.]+/g, "").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

/** Chữ của đoạn comment (đã làm sạch, có thể bị cắt) có phải từ comment gốc `raw` không */
export const sameComment = (segText: string, raw: string): boolean => {
  const a = letters(segText);
  const b = letters(raw);
  return a === b || (a.length > 0 && b.startsWith(a));
};
const chatGroup = (s: Segment) => (s.kind === "chat" ? (s.chat?.group ?? s.id.replace(/_\d+$/, "")) : null);
const nextTemp = (t: Timeline) =>
  Math.max(0, ...t.segments.map((s) => Number(/^\+(?:text|img|copy)_(\d+)/.exec(s.id)?.[1] ?? 0))) + 1;

/** Khối theo thứ tự: một đoạn, hoặc mọi tin liền nhau của một ảnh chat (dời / xoá cùng nhau) */
export function blocks(t: Timeline): string[][] {
  const out: string[][] = [];
  let last: string | null = null;
  for (const s of t.segments) {
    const g = chatGroup(s);
    if (g !== null && g === last) out[out.length - 1].push(s.id);
    else out.push([s.id]);
    last = g;
  }
  return out;
}

const withOrder = (t: Timeline, order: string[][]): Timeline => {
  const byId = new Map(t.segments.map((s) => [s.id, s]));
  return { ...t, segments: order.flat().map((id) => byId.get(id)!) };
};

/** Dời khối chứa `id` tới vị trí khối thứ `to` (tính trong danh sách khối sau khi đã nhấc khối ra) */
export function moveBlock(t: Timeline, id: string, to: number): Timeline {
  const bs = blocks(t);
  const i = bs.findIndex((b) => b.includes(id));
  if (i < 0) return t;
  const [b] = bs.splice(i, 1);
  bs.splice(Math.max(0, Math.min(to, bs.length)), 0, b);
  return withOrder(t, bs);
}

export function removeBlock(t: Timeline, id: string): Timeline {
  const b = blocks(t).find((x) => x.includes(id)) ?? [];
  return { ...t, segments: t.segments.filter((s) => !b.includes(s.id)) };
}

/** Chèn đoạn mới trước khối thứ `at` (at = số khối → cuối) */
export function insertBlock(t: Timeline, at: number, seg: Segment): Timeline {
  const bs = blocks(t);
  bs.splice(Math.max(0, Math.min(at, bs.length)), 0, [seg.id]);
  return withOrder({ ...t, segments: [...t.segments, seg] }, bs);
}

/** Thời lượng xem trước cho khối chưa có giọng (Tạo giọng điền thật) — gần đúng `estimate_duration` */
const draftDuration = (text: string) => (text.trim() ? Math.max(1, text.trim().length / 14) : 2);

export function newBlock(
  t: Timeline,
  kind: "text" | "image" | "comment",
  o: { text: string; voice: string; image?: ImageRef; author?: string; commentId?: number; likes?: number; avatar?: string | null },
): Segment {
  const id = kind === "comment" ? `+cmt_${o.commentId}` : `+${kind === "text" ? "text" : "img"}_${nextTemp(t)}`;
  return {
    id, kind, author: o.author ?? "", text: o.text, voice: o.voice, audio: "", duration: draftDuration(o.text), words: [],
    ...(kind === "image" ? { image: o.image ?? null } : {}),
    ...(kind === "comment" ? { likes: o.likes, avatar: o.avatar ?? null } : {}),
  } as Segment;
}

/** Nhân đôi khối text / image (đã lưu → server chép cả giọng; chưa lưu → khối mới cùng nội dung) */
export function copyBlock(t: Timeline, id: string): Segment {
  const s = t.segments.find((x) => x.id === id)!;
  const n = nextTemp(t);
  if (isNewId(id)) return { ...s, id: `+${s.kind === "text" ? "text" : "img"}_${n}` };
  return { ...s, id: `+copy_${n}_${id}` };
}

/** Gom các đoạn đã chọn vào một khung: phải liền nhau, chỉ bài / comment, ≥ 2. Lỗi → chuỗi lý do */
export function groupFrame(t: Timeline, ids: string[]): Timeline | string {
  if (ids.length < 2) return "Chọn ít nhất 2 đoạn để gom chung khung.";
  const pos = ids.map((id) => t.segments.findIndex((s) => s.id === id)).sort((a, b) => a - b);
  if (pos.some((p) => p < 0)) return "Có đoạn không còn trong danh sách.";
  if (ids.some(isNewId)) return "Có comment vừa thêm chưa lưu — bấm Lưu timeline trước rồi gom khung.";
  if (pos.some((p) => !["post", "comment"].includes(t.segments[p].kind))) return "Chỉ gom được bài và comment (ảnh, lời tự viết, ảnh chat đứng riêng).";
  if (pos.some((p, i) => i > 0 && p !== pos[i - 1] + 1)) return "Chỉ gom được các đoạn liền nhau — kéo chúng lại cạnh nhau trước.";
  const n = Math.max(0, ...t.segments.map((s) => Number(/^f(\d+)$/.exec(s.frame ?? "")?.[1] ?? 0))) + 1;
  const pick = new Set(ids);
  return { ...t, segments: t.segments.map((s) => (pick.has(s.id) ? { ...s, frame: `f${n}` } : s)) };
}

/** Tách đoạn khỏi khung (đứng riêng, kể cả khung tự động của chuỗi bài / nhánh trả lời) */
export const ungroup = (t: Timeline, id: string): Timeline => ({
  ...t, segments: t.segments.map((s) => (s.id === id ? { ...s, frame: FRAME_SOLO } : s)),
});

const frameOf = (s: Segment) => s.frame ?? null;

/** Thứ tự / khung / khối mới khác bản đã lưu → cần gửi `layout` */
export function layoutChanged(saved: Timeline, draft: Timeline): boolean {
  if (saved.segments.length !== draft.segments.length) return true;
  return draft.segments.some((s, i) => s.id !== saved.segments[i].id || frameOf(s) !== frameOf(saved.segments[i]));
}

/** Bản nháp → `layout` (thứ tự đầy đủ; đoạn không có = xoá) */
export function toLayout(draft: Timeline, saved: Timeline): LayoutEntry[] {
  const known = new Set(saved.segments.map((s) => s.id));
  return draft.segments.map((s): LayoutEntry => {
    if (known.has(s.id)) return s.kind === "post" || s.kind === "comment" ? { id: s.id, frame: frameOf(s) } : { id: s.id };
    const copy = /^\+copy_\d+_(.+)$/.exec(s.id);
    const orig = copy ? saved.segments.find((x) => x.id === copy[1]) : undefined;
    // Bản sao chưa sửa → server chép cả giọng; đã sửa lời / giọng → gửi như khối mới
    if (orig && s.text === orig.text && (s.voice ?? null) === (orig.voice ?? null)) return { copy: orig.id };
    const voice = s.voice ?? defaultVoice(s.kind);
    if (s.kind === "comment") return { new: "comment", comment_id: Number(s.id.replace(/^\+cmt_/, "")) };
    if (s.kind === "image") return { new: "image", file: s.image?.file ?? "", text: s.text, voice };
    return { new: "text", text: s.text, voice };
  });
}
