/** Tách câu + mốc giây từng câu cho khung chuỗi bài (hàm thuần, không import remotion để chạy được bằng node). */

export type SentenceSpan = { start: number; end: number };

const STOP = ".!?…";
const TRAIL = ".!?…\"'”’)»";
const NUMBERING = /^\s*\d+[.)]$/; // "1." / "2)" đầu câu (đầu dòng, hoặc giữa dòng khi xuống dòng đã bị gộp): số thứ tự

/** Khoảng ký tự của từng câu trong `text` (liền nhau, phủ hết chữ; khoảng trắng/dòng trống dính vào câu trước). */
export function splitSentences(text: string): SentenceSpan[] {
  const out: SentenceSpan[] = [];
  let start = 0;
  let lineStart = 0;
  const push = (end: number) => {
    if (end <= start) return;
    if (text.slice(start, end).trim() === "") {
      if (out.length === 0) return; // khoảng trắng đầu bài: để câu đầu nuốt
      out[out.length - 1].end = end;
    } else {
      out.push({ start, end });
    }
    start = end;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n") {
      push(i + 1);
      lineStart = i + 1;
      continue;
    }
    if (!STOP.includes(ch)) continue;
    let j = i + 1;
    while (j < text.length && TRAIL.includes(text[j])) j++;
    if (j < text.length && !/\s/.test(text[j])) {
      i = j - 1;
      continue;
    }
    if (!NUMBERING.test(text.slice(lineStart, j)) && !NUMBERING.test(text.slice(start, j))) push(j);
    i = j - 1;
  }
  push(text.length);
  return out;
}

const solid = (s: string): number => s.replace(/\s/g, "").length;

/** Mốc giây bắt đầu mỗi câu: câu có c ký tự không trắng đứng trước → `start` của từ đầu tiên mà tổng ký tự
 *  không trắng tích luỹ (tính cả từ đó) > c. `words` rỗng → toàn 0. Luôn không giảm. */
export function sentenceTimes(text: string, words: { text: string; start: number }[]): number[] {
  const spans = splitSentences(text);
  if (words.length === 0) return spans.map(() => 0);
  const cum: number[] = [];
  let acc = 0;
  for (const w of words) {
    acc += solid(w.text);
    cum.push(acc);
  }
  let prev = 0;
  return spans.map((sp) => {
    const c = solid(text.slice(0, sp.start));
    const k = cum.findIndex((n) => n > c);
    const t = Math.max(prev, k < 0 ? words[words.length - 1].start : words[k].start);
    prev = t;
    return t;
  });
}
