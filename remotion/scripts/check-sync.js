/** Kiểm sync-public trên thư mục tạm: node scripts/check-sync.js */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { mirror } = require("./sync-public.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-"));
const src = path.join(tmp, "src");
const dest = path.join(tmp, "dest");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true });
  fs.writeFileSync(path.join(src, rel), text);
};
const read = (rel) => fs.readFileSync(path.join(dest, rel), "utf8");
const skip = (e) => e.isDirectory() && e.name === "render";
try {
  put("a/timeline.json", "1");
  put("a/render/out.mp4", "nặng");
  put("a/audio/x.mp3", "x");
  mirror(src, dest, skip);
  assert.equal(read("a/timeline.json"), "1");
  assert.ok(!fs.existsSync(path.join(dest, "a/render")), "bỏ render/");

  // File không đổi phải giữ nguyên (không xoá rồi tạo lại) — nếu không Vite tưởng mất file và trả index.html
  const born = () => fs.statSync(path.join(dest, "a/timeline.json"), { bigint: true });
  const before = born();
  put("a/audio/y.mp3", "y");
  mirror(src, dest, skip);
  assert.equal(born().ino, before.ino);
  assert.equal(born().ctimeNs, before.ctimeNs, "file không đổi thì không ghi");
  assert.equal(read("a/audio/y.mp3"), "y");

  // Cùng độ dài, mtime cũ hơn (thay bằng file cũ) vẫn phải chép; file đổi thì ghi đè tại chỗ
  put("a/timeline.json", "2");
  fs.utimesSync(path.join(src, "a/timeline.json"), 1000, 1000);
  mirror(src, dest, skip);
  assert.equal(read("a/timeline.json"), "2");
  assert.equal(born().ino, before.ino, "ghi đè tại chỗ");

  // Nguồn xoá → đích xoá; file ⇄ thư mục cùng tên; thứ trước đây lọt vào mà nay bị bỏ qua
  fs.rmSync(path.join(src, "a/audio"), { recursive: true });
  put("a/audio", "giờ là file");
  fs.mkdirSync(path.join(dest, "a/render"));
  fs.mkdirSync(path.join(dest, "cu"));
  mirror(src, dest, skip);
  assert.equal(read("a/audio"), "giờ là file");
  assert.deepEqual(fs.readdirSync(dest), ["a"]);
  assert.deepEqual(fs.readdirSync(path.join(dest, "a")).sort(), ["audio", "timeline.json"]);
  console.log("check-sync ok");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
