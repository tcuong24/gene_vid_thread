#!/usr/bin/env node
/**
 * Chạy toàn bộ dự án bằng một lệnh, từ thư mục gốc (Windows / macOS / Linux):
 *
 *   node run.js              → kiểm tra môi trường, nâng cấp DB, chạy API + app cấu hình + Remotion Studio
 *   node run.js app          → API + app cấu hình
 *   node run.js studio       → API + Remotion Studio
 *   node run.js --setup      → cài phần còn thiếu (pip, Chromium cho Playwright, npm) rồi chạy
 *   node run.js --reload     → như trên, sửa code Python (pipeline/) thì API tự khởi động lại; ghép được với app|studio
 *   node run.js --check      → chỉ kiểm tra, không chạy
 *
 * Ctrl+C dừng tất cả. Đổi Python bằng biến PYTHON (mặc định: python trên Windows, python3 nơi khác).
 * Không thêm thư viện: chỉ dùng module có sẵn của Node.
 */
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const net = require("net");
const path = require("path");

const ROOT = __dirname;
const REMOTION = path.join(ROOT, "remotion");
const isWin = process.platform === "win32";
const PYTHON = process.env.PYTHON || (isWin ? "python" : "python3");
const NPM = isWin ? "npm.cmd" : "npm";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const target = args.find((a) => !a.startsWith("--")) || "all";
const USAGE = "Dùng: node run.js [all|app|studio] [--setup] [--check] [--reload]";
if (!["all", "app", "studio"].includes(target) || [...flags].some((f) => !["--setup", "--check", "--reload", "--help"].includes(f))) {
  console.error(`Tham số không hợp lệ: ${args.join(" ")}
${USAGE}`);
  process.exit(1);
}
if (flags.has("--help")) {
  console.log(USAGE);
  process.exit(0);
}

const PY_MODULES = ["edge_tts", "playwright", "pydantic", "typer", "rich", "mutagen"];
const NODE_BINS = [
  ["vite", path.join(REMOTION, "node_modules", "vite", "bin", "vite.js")],
  ["@remotion/cli", path.join(REMOTION, "node_modules", "@remotion", "cli", "remotion-cli.js")],
  ["@remotion/player", path.join(REMOTION, "node_modules", "@remotion", "player", "package.json")],
];

const ok = (m) => console.log(`  ✓ ${m}`);
const warn = (m) => console.log(`  ! ${m}`);
const bad = (m) => console.log(`  ✗ ${m}`);

/** Chạy lệnh đồng bộ, trả {status, out}. shell chỉ bật cho npm.cmd trên Windows. */
function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, {
    cwd: opts.cwd || ROOT,
    encoding: "utf8",
    stdio: opts.inherit ? "inherit" : "pipe",
    shell: isWin && cmd.endsWith(".cmd"),
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  });
  return { status: r.error ? -1 : r.status, out: `${r.stdout || ""}${r.stderr || ""}`.trim(), error: r.error };
}

const onPath = (name) => run(isWin ? "where" : "which", [name]).status === 0;

function checkPython() {
  const v = run(PYTHON, ["-c", "import sys; print('%d.%d' % sys.version_info[:2])"]);
  if (v.status !== 0) {
    bad(`Không chạy được "${PYTHON}" — cài Python ≥ 3.10 hoặc đặt PYTHON=<đường dẫn>.`);
    return { python: false, missing: [] };
  }
  const [maj, min] = v.out.split(".").map(Number);
  if (maj < 3 || (maj === 3 && min < 10)) {
    bad(`Python ${v.out} quá cũ (cần ≥ 3.10).`);
    return { python: false, missing: [] };
  }
  ok(`Python ${v.out} (${PYTHON})`);
  const probe = `import importlib.util as u; print(' '.join(m for m in ${JSON.stringify(PY_MODULES)} if u.find_spec(m) is None))`;
  const missing = run(PYTHON, ["-c", probe]).out.split(/\s+/).filter(Boolean);
  if (missing.length) bad(`Thiếu thư viện Python: ${missing.join(", ")}`);
  else ok("Thư viện Python đủ (requirements.txt)");
  return { python: true, missing };
}

function checkChromium() {
  // Playwright lưu Chromium ngoài venv; hỏi chính Playwright đường dẫn file chạy
  const code =
    "from playwright.sync_api import sync_playwright\n" +
    "import os\n" +
    "p = sync_playwright().start()\n" +
    "print(os.path.exists(p.chromium.executable_path))\n" +
    "p.stop()";
  const r = run(PYTHON, ["-c", code]);
  const has = r.status === 0 && r.out.endsWith("True");
  if (has) ok("Chromium cho Playwright");
  else bad("Chưa cài Chromium cho Playwright (cần cho cào + đăng nhập Threads).");
  return has;
}

function checkNode() {
  const missing = NODE_BINS.filter(([, p]) => !fs.existsSync(p)).map(([n]) => n);
  if (missing.length) bad(`Thiếu package Node trong remotion/node_modules: ${missing.join(", ")}`);
  else ok(`Node ${process.version} + remotion/node_modules`);
  return missing.length === 0;
}

function checkFfmpeg() {
  const missing = ["ffmpeg", "ffprobe"].filter((n) => !onPath(n));
  // Chỉ cảnh báo: app/Studio vẫn mở được, riêng Build (TTS) cần ffmpeg + ffprobe
  if (missing.length) warn(`Không thấy ${missing.join(" + ")} trong PATH — nút Build (tạo giọng) sẽ lỗi.`);
  else ok("ffmpeg + ffprobe");
}

function setup(state) {
  console.log("\nCài phần còn thiếu…");
  if (state.pyMissing.length) {
    if (run(PYTHON, ["-m", "pip", "install", "-r", "requirements.txt"], { inherit: true }).status !== 0) return false;
  }
  if (!state.chromium) {
    if (run(PYTHON, ["-m", "playwright", "install", "chromium"], { inherit: true }).status !== 0) return false;
  }
  if (!state.node) {
    if (run(NPM, ["install"], { cwd: REMOTION, inherit: true }).status !== 0) return false;
  }
  return true;
}

function checkAll() {
  console.log("Kiểm tra môi trường:");
  const py = checkPython();
  const state = { python: py.python, pyMissing: py.missing, chromium: true, node: checkNode() };
  if (py.python && !py.missing.includes("playwright")) state.chromium = checkChromium();
  checkFfmpeg();
  state.ready = state.python && state.pyMissing.length === 0 && state.chromium && state.node;
  return state;
}

let state = checkAll();
if (!state.ready && state.python && flags.has("--setup")) {
  if (!setup(state)) {
    console.error("\nCài đặt thất bại — xem log phía trên.");
    process.exit(1);
  }
  console.log("");
  state = checkAll();
}
if (!state.ready) {
  console.error(
    state.python
      ? "\nChưa đủ môi trường. Chạy lại với --setup để tự cài (pip, Chromium, npm install)."
      : "\nCài Python trước rồi chạy lại.",
  );
  process.exit(1);
}

// DB: connect() tự chạy migration còn thiếu
const db = run(PYTHON, ["-m", "pipeline.db", "init"]);
if (db.status !== 0) {
  console.error(`\nKhông mở được DB:\n${db.out}`);
  process.exit(1);
}
ok(db.out.split(/\r?\n/).pop());

if (flags.has("--check")) {
  console.log("\nMôi trường OK.");
  process.exit(0);
}

const SERVICES = [
  { name: "API", port: 8765, url: "http://127.0.0.1:8765/api/projects", on: true },
  { name: "App", port: 5173, url: "http://localhost:5173", on: target !== "studio" },
  { name: "Studio", port: 3000, url: "http://localhost:3000", on: target !== "app" },
].filter((s) => s.on);

/** Có tiến trình đang nghe cổng này không (thử cả IPv4 lẫn IPv6 — Vite hay nghe ::1). */
function portBusy(port) {
  const tryHost = (host) =>
    new Promise((resolve) => {
      const sock = net.connect({ host, port });
      const done = (busy) => {
        sock.destroy();
        resolve(busy);
      };
      sock.setTimeout(800, () => done(false));
      sock.once("connect", () => done(true));
      sock.once("error", () => done(false));
    });
  return Promise.all([tryHost("127.0.0.1"), tryHost("::1")]).then((r) => r.some(Boolean));
}

(async () => {
  // Cổng bận = thường là lần chạy trước chưa tắt hẳn. Chạy chồng thì Vite nhảy sang cổng khác
  // và (trên Windows) có thể có 2 API cùng cổng → báo rõ thay vì chạy nhầm.
  const busy = [];
  for (const s of SERVICES) if (await portBusy(s.port)) busy.push(s);
  if (busy.length) {
    console.error(
      `\nCổng đang bị chiếm: ${busy.map((s) => `${s.port} (${s.name})`).join(", ")}.\n` +
        "Có thể lần chạy trước (run.js / npm run dev / npm run app / studio) vẫn đang chạy — tắt nó (Ctrl+C ở cửa sổ đó) rồi chạy lại.\n" +
        (isWin ? `Tìm tiến trình: netstat -ano | findstr ":${busy[0].port}"` : `Tìm tiến trình: lsof -i :${busy[0].port}`),
    );
    process.exit(1);
  }

  const urls = SERVICES.map((s) => `  ${s.name.padEnd(10)} ${s.url}`);
  console.log(`\nKhởi động (${target}) — Ctrl+C để dừng tất cả:\n${urls.join("\n")}\n`);

  // dev.js lo sync-public, gắn tiền tố log và dừng cả cây tiến trình
  const child = spawn(process.execPath, [path.join(REMOTION, "scripts", "dev.js"), target, ...(flags.has("--reload") ? ["--reload"] : [])], {
    cwd: REMOTION,
    stdio: "inherit",
    env: { ...process.env, PYTHON },
  });
  // Ctrl+C gửi tới cả nhóm tiến trình; dev.js tự dọn, ở đây chỉ chờ nó thoát
  process.on("SIGINT", () => {});
  process.on("SIGTERM", () => {
    if (isWin) spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" });
    else child.kill("SIGTERM");
  });
  child.on("exit", (code) => process.exit(code ?? 0));
})();
