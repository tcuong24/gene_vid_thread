// Smoke cho src/sentences.ts (hàm thuần): node --experimental-strip-types scripts/check-sentences.ts
import assert from "node:assert/strict";
import { sentenceTimes, splitSentences } from "../src/sentences.ts";

const t = "Nay sn 19 tuổi. Cũng k thấy gì!\nPeace, hpbd !";
const s = splitSentences(t);
assert.deepEqual(s.map((x) => t.slice(x.start, x.end).trim()), ["Nay sn 19 tuổi.", "Cũng k thấy gì!", "Peace, hpbd !"]);
assert.equal(s[s.length - 1].end, t.length); // phủ hết chữ
const words = ["Nay", "sn", "19", "tuổi.", "Cũng", "k", "thấy", "gì!", "Peace,", "hpbd", "!"].map((w, i) => ({ text: w, start: i * 0.5 }));
assert.deepEqual(sentenceTimes(t, words), [0, 2, 4]);
assert.deepEqual(sentenceTimes(t, []), [0, 0, 0]);
// "1." đầu dòng không phải chỗ ngắt; xuống dòng thì ngắt
const list = "1. Chạy bộ: abc.\n2. Bơi lội: xyz.";
assert.deepEqual(splitSentences(list).map((x) => list.slice(x.start, x.end).trim()), ["1. Chạy bộ: abc.", "2. Bơi lội: xyz."]);
// số thứ tự giữa dòng (clean_text gộp xuống dòng thành dấu cách) cũng không thành câu riêng
const flat = "trí nhớ. 2. Bơi lội: x. 10) Cờ: y.";
assert.deepEqual(splitSentences(flat).map((x) => flat.slice(x.start, x.end).trim()), ["trí nhớ.", "2. Bơi lội: x.", "10) Cờ: y."]);
// dòng trống + emoji nằm trong câu, không tạo câu rỗng
const e = "Chào 🥹\n\nHết.";
assert.deepEqual(splitSentences(e).map((x) => e.slice(x.start, x.end).trim()), ["Chào 🥹", "Hết."]);
assert.deepEqual(splitSentences(""), []);
// từ dài hơn câu (char_fallback lệch) vẫn ra mốc tăng dần
assert.deepEqual(sentenceTimes("A. B.", [{ text: "A.B.", start: 1 }]), [1, 1]);
console.log("check-sentences ok");
