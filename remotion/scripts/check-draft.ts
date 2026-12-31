// Smoke cho hàm xếp khối thuần (app/screens/video/draft.ts):
// node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/check-draft.ts
import assert from "node:assert/strict";
import { sameComment, blocks, copyBlock, groupFrame, insertBlock, moveBlock, newBlock, removeBlock, toLayout, ungroup, diffSettings } from "../app/screens/video/draft.ts";
import { FRAME_SOLO, type Segment, type Timeline } from "../src/types.ts";

const seg = (id: string, kind: Segment["kind"], extra: Partial<Segment> = {}): Segment =>
  ({ id, kind, author: "a", text: id, audio: `${id}.mp3`, duration: 1, words: [], voice: "V", ...extra }) as Segment;
const chat = (id: string) => seg(id, "chat", { chat: { group: id.split("_")[0], image: "x.png", width: 1, height: 1, crop_top: 0, reveal_bottom: 1, side: "L" } });
const tl = (segments: Segment[]): Timeline => ({ fps: 30, bg: "", gap: 0.4, segments }) as Timeline;
const ids = (t: Timeline) => t.segments.map((s) => s.id);

const saved = tl([seg("seg_00", "post"), seg("seg_01", "comment"), chat("chat1_01"), chat("chat1_02"), chat("chat1_03"), seg("seg_02", "comment"), seg("text_01", "text")]);
// Nhóm ảnh chat là một khối; dời lên đầu giữ thứ tự tin
assert.deepEqual(blocks(saved).map((b) => b.length), [1, 1, 3, 1, 1]);
const moved = moveBlock(saved, "chat1_02", 0);
assert.deepEqual(ids(moved), ["chat1_01", "chat1_02", "chat1_03", "seg_00", "seg_01", "seg_02", "text_01"]);
assert.deepEqual(ids(moveBlock(saved, "seg_00", 4)), ["seg_01", "chat1_01", "chat1_02", "chat1_03", "seg_02", "text_01", "seg_00"]);
// Xoá cả nhóm; bản cũ không đổi (Hoàn tác = giữ bản trước)
assert.deepEqual(ids(removeBlock(saved, "chat1_03")), ["seg_00", "seg_01", "seg_02", "text_01"]);
assert.equal(saved.segments.length, 7);
// Gom khung: liền nhau + chỉ bài / comment
assert.equal(typeof groupFrame(saved, ["seg_00", "seg_02"]), "string"); // không liền nhau
assert.equal(typeof groupFrame(saved, ["seg_02", "text_01"]), "string"); // có khối chữ
const g = groupFrame(saved, ["seg_00", "seg_01"]);
assert.ok(typeof g !== "string");
assert.equal(g.segments[0].frame, g.segments[1].frame);
assert.match(g.segments[0].frame ?? "", /^[A-Za-z0-9_]{1,40}$/);
assert.equal(ungroup(g, "seg_01").segments[1].frame, FRAME_SOLO);
// Khối mới + nhân đôi → layout
const t1 = insertBlock(saved, 0, newBlock(saved, "text", { text: "Mở đầu", voice: "V" }));
const t2 = insertBlock(t1, 7, copyBlock(t1, "text_01"));
const t3 = insertBlock(t2, 8, newBlock(t2, "comment", { text: "c", voice: "V", author: "x", commentId: 42 }));
const lay = toLayout(t3, saved);
assert.deepEqual(lay[0], { new: "text", text: "Mở đầu", voice: "V" });
assert.deepEqual(lay[1], { id: "seg_00", frame: null });
assert.deepEqual(lay[3], { id: "chat1_01" }); // chat không gửi frame
assert.deepEqual(lay.slice(-2), [{ copy: "text_01" }, { new: "comment", comment_id: 42 }]);
assert.deepEqual(diffSettings(saved, t3).layout, lay);
assert.equal(diffSettings(saved, saved).layout, undefined); // không đổi thứ tự → không gửi layout
// Bản nhân đôi chưa lưu đã sửa lời / giọng → gửi như khối mới (không mất phần sửa)
const cp = copyBlock(saved, "text_01");
const t4 = insertBlock(saved, 5, { ...cp, text: "Lời khác", voice: "W" });
assert.deepEqual(toLayout(t4, saved).at(-1), { new: "text", text: "Lời khác", voice: "W" });
// Comment vừa thêm chưa lưu không gom khung được (chưa có id thật)
const t5 = insertBlock(saved, 2, newBlock(saved, "comment", { text: "c", voice: "V", author: "x", commentId: 7 }));
assert.equal(typeof groupFrame(t5, ["seg_01", "+cmt_7"]), "string");
// Comment đã có trong video: chữ đoạn đã làm sạch (bỏ emoji / @ / link, có thể bị cắt) vẫn khớp chữ gốc
assert.ok(sameComment("Còn tôi đứng giữa dòng người", "Còn tôi đứng giữa dòng người 🫠🫠🫠"));
assert.ok(sameComment("hỏi @ ở đây", "hỏi @huen.trgg ở đây https://x.co/a"));
assert.ok(sameComment("Câu đầu.", "Câu đầu. Câu sau rất dài"));
assert.ok(!sameComment("Câu khác", "Câu đầu"));
assert.ok(sameComment("", ":))"));
console.log("check-draft ok");
