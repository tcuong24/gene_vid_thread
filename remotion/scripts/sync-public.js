/**
 * Sync ../assets và ../projects vào remotion/public/
 * Trên Windows: luôn copy (Remotion bundler không forward junction ổn định).
 * Trên macOS/Linux: assets thử symlink, fallback copy.
 * projects/ luôn copy có lọc: bỏ render/ (mp4 xuất ra) + file debug — Remotion/Vite không cần,
 * và tránh nhân bản video nặng vào public/ rồi out/app/.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");

const publicDir = path.join(__dirname, "..", "public");
const pairs = [
  {
    src: path.join(__dirname, "..", "..", "assets"),
    dest: path.join(publicDir, "assets"),
  },
  {
    src: path.join(__dirname, "..", "..", "projects"),
    dest: path.join(publicDir, "projects"),
    copyOnly: true,
    skip: (entry) =>
      (entry.isDirectory() && entry.name === "render") ||
      (entry.isFile() && ["debug_payload.json", "summary.md"].includes(entry.name)),
  },
];

function rimraf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

const statOrNull = (p) => fs.lstatSync(p, { throwIfNoEntry: false });

/**
 * Làm `dest` giống `src`: chỉ chép file đã đổi, gỡ thứ thừa; file không đổi thì không đụng.
 * Không xoá cả thư mục rồi chép lại: Vite theo dõi public/, thấy file bị xoá thì trong chốc lát trả index.html
 * thay cho timeline.json → app báo "chưa có timeline" ngay sau khi tạo giọng.
 */
function mirror(src, dest, skip) {
  const d0 = statOrNull(dest);
  if (d0 && !d0.isDirectory()) rimraf(dest);
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true }).filter((e) => !(skip && skip(e)));
  const keep = new Set(entries.map((e) => e.name));
  for (const name of fs.readdirSync(dest)) {
    if (!keep.has(name)) fs.rmSync(path.join(dest, name), { recursive: true, force: true });
  }
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      mirror(s, d, skip);
      continue;
    }
    const from = fs.statSync(s);
    const to = statOrNull(d);
    if (to && !to.isFile()) fs.rmSync(d, { recursive: true, force: true });
    // Bản chép mang đúng mtime của nguồn → cùng cỡ + cùng mtime = không đổi
    else if (to && to.size === from.size && Math.abs(to.mtimeMs - from.mtimeMs) < 2) continue;
    fs.copyFileSync(s, d);
    fs.utimesSync(d, from.atime, from.mtime);
  }
}

function linkOrCopy(src, dest, { copyOnly = false, skip } = {}) {
  const preferCopy = copyOnly || os.platform() === "win32";
  if (!preferCopy) {
    rimraf(dest);
    try {
      fs.symlinkSync(src, dest, "dir");
      console.log(`symlink: ${dest} -> ${src}`);
      return;
    } catch (err) {
      console.warn(`symlink thất bại (${err.message}), fallback copy...`);
    }
  }
  mirror(src, dest, skip);
  console.log(`copied: ${src} -> ${dest}`);
}

if (require.main === module) {
  fs.mkdirSync(publicDir, { recursive: true });
  for (const { src, dest, ...opts } of pairs) {
    if (!fs.existsSync(src)) {
      console.warn(`Bỏ qua (không tồn tại): ${src}`);
      continue;
    }
    linkOrCopy(src, dest, opts);
  }
  console.log("sync-public xong.");
}

module.exports = { mirror };
