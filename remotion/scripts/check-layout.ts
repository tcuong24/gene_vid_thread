// Smoke cho src/threadLayout.ts (hàm thuần): node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/check-layout.ts
import assert from "node:assert/strict";
import { threadGroups } from "../src/threadLayout.ts";
import { FRAME_SOLO, type Segment, type Timeline } from "../src/types.ts";

const seg = (id: string, kind: Segment["kind"], extra: Partial<Segment> = {}): Segment =>
  ({ id, kind, author: "a", text: id, audio: `${id}.mp3`, duration: 1, words: [], ...extra }) as Segment;
const tl = (segments: Segment[]): Timeline => ({ fps: 30, bg: "", gap: 0.4, segments }) as Timeline;
const ids = (t: Timeline) => threadGroups(t).map((g) => g.parts.map((p) => p.seg.id));

// Khung tay: bài + comment cùng khung; trả lời tự động không chen vào khung tay; "-" = đứng riêng
assert.deepEqual(ids(tl([seg("seg_00", "post", { frame: "A" }), seg("seg_01", "comment", { frame: "A" }),
  seg("seg_02", "comment", { reply_to: "seg_01" }), seg("seg_03", "comment", { frame: FRAME_SOLO }),
  seg("seg_04", "comment", { reply_to: "seg_03" })])), [["seg_00", "seg_01"]]);
// Kind của khung trộn = đoạn đầu
assert.equal(threadGroups(tl([seg("seg_01", "comment", { frame: "k" }), seg("seg_00", "post", { frame: "k" })]))[0].kind, "comment");
// Cùng mã khung nhưng không liền nhau (khối text chen giữa) → hai khung, khung 1 comment không vẽ ThreadStack
assert.deepEqual(ids(tl([seg("seg_01", "comment", { frame: "k" }), seg("text_01", "text"), seg("seg_02", "comment", { frame: "k" })])), []);
// Bài đứng riêng: phần tự nối không gom vào
assert.deepEqual(ids(tl([seg("seg_00", "post", { frame: FRAME_SOLO }), seg("part_02", "post")])), [["seg_00"], ["part_02"]]);
// Không có frame → như cũ: chuỗi bài + nhánh trả lời; khối ảnh / chữ cắt khung
assert.deepEqual(ids(tl([seg("seg_00", "post"), seg("part_02", "post"), seg("seg_01", "comment"),
  seg("seg_02", "comment", { reply_to: "seg_01" }), seg("img_01", "image"), seg("seg_03", "comment", { reply_to: "seg_01" })])),
  [["seg_00", "part_02"], ["seg_01", "seg_02"]]);
console.log("check-layout ok");
