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
  if (!fs.existsSync(p)) return;
  fs.rmSync(p, { recursive: true, force: true });
}

function copyRecursive(src, dest, skip) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip && skip(entry)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyRecursive(s, d, skip);
    else fs.copyFileSync(s, d);
  }
}

function linkOrCopy(src, dest, { copyOnly = false, skip } = {}) {
  rimraf(dest);
  const preferCopy = copyOnly || os.platform() === "win32";
  if (!preferCopy) {
    try {
      fs.symlinkSync(src, dest, "dir");
      console.log(`symlink: ${dest} -> ${src}`);
      return;
    } catch (err) {
      console.warn(`symlink thất bại (${err.message}), fallback copy...`);
    }
  }
  copyRecursive(src, dest, skip);
  console.log(`copied: ${src} -> ${dest}`);
}

fs.mkdirSync(publicDir, { recursive: true });
for (const { src, dest, ...opts } of pairs) {
  if (!fs.existsSync(src)) {
    console.warn(`Bỏ qua (không tồn tại): ${src}`);
    continue;
  }
  linkOrCopy(src, dest, opts);
}
console.log("sync-public xong.");
