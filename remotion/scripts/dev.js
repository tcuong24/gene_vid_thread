/**
 * Chạy cùng lúc API Python (pipeline/server.py) + Remotion, một lệnh, một cửa sổ.
 *
 *   npm run dev            → server + app cấu hình (Vite, http://localhost:5173)
 *   npm run dev:studio     → server + Remotion Studio
 *   npm run dev:all        → server + app cấu hình + Remotion Studio (node run.js ở root gọi cái này)
 *
 *   npm run dev:reload     → như npm run dev, sửa code Python thì API tự khởi động lại (cờ --reload, ghép được với target khác)
 *
 * Không thêm thư viện (không dùng concurrently): spawn trực tiếp bằng node, gắn tiền tố log.
 * Một tiến trình thoát / Ctrl+C → dừng tiến trình còn lại (Windows: taskkill /T để dừng cả cây).
 * Đổi trình thông dịch Python bằng biến môi trường PYTHON (mặc định: python trên Windows, python3 nơi khác).
 */
const { spawn, spawnSync } = require("child_process");
const path = require("path");

const remotionDir = path.join(__dirname, "..");
const rootDir = path.join(remotionDir, "..");
const isWin = process.platform === "win32";
const python = process.env.PYTHON || (isWin ? "python" : "python3");
const argv = process.argv.slice(2);
const reload = argv.includes("--reload");
const target = argv.find((a) => a !== "--reload") || "app";

if (!["app", "studio", "all"].includes(target)) {
  console.error(`Không biết "${target}". Dùng: node scripts/dev.js [app|studio|all] [--reload]`);
  process.exit(1);
}

// sync-public trước (giống npm run app / studio)
const sync = spawnSync(process.execPath, [path.join(__dirname, "sync-public.js")], {
  cwd: remotionDir,
  stdio: "inherit",
});
if (sync.status !== 0) process.exit(sync.status ?? 1);

// Gọi thẳng file JS của CLI bằng node → khỏi cần shell / npx.cmd trên Windows
const FRONTS = {
  app: { name: "app", args: [path.join(remotionDir, "node_modules", "vite", "bin", "vite.js")] },
  // --no-open khi chạy "all": khỏi bật 2 tab trình duyệt cùng lúc
  studio: {
    name: "studio",
    args: [
      path.join(remotionDir, "node_modules", "@remotion", "cli", "remotion-cli.js"),
      "studio",
      "src/index.ts",
      ...(target === "all" ? ["--no-open"] : []),
    ],
  },
};
const fronts = target === "all" ? [FRONTS.app, FRONTS.studio] : [FRONTS[target]];

const procs = [
  {
    name: "server",
    child: spawn(python, ["-m", "pipeline.server", ...(reload ? ["--reload"] : [])], {
      cwd: rootDir,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
    }),
  },
  ...fronts.map((f) => ({ name: f.name, child: spawn(process.execPath, f.args, { cwd: remotionDir, env: process.env }) })),
];

const width = Math.max(...procs.map((p) => p.name.length));
const pipe = (name, stream, out) => {
  let buf = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buf += chunk;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    for (const line of lines) out.write(`[${name.padEnd(width)}] ${line}\n`);
  });
  stream.on("end", () => buf && out.write(`[${name.padEnd(width)}] ${buf}\n`));
};

let stopping = false;
const kill = (child) => {
  if (child.exitCode !== null || child.killed) return;
  if (isWin) spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" });
  else child.kill("SIGTERM");
};
const stopAll = (code) => {
  if (stopping) return;
  stopping = true;
  for (const { child } of procs) kill(child);
  process.exitCode = code;
};

for (const { name, child } of procs) {
  pipe(name, child.stdout, process.stdout);
  pipe(name, child.stderr, process.stderr);
  child.on("error", (err) => {
    console.error(`[${name}] không chạy được: ${err.message}${name === "server" ? ` (đặt PYTHON=<đường dẫn python>?)` : ""}`);
    stopAll(1);
  });
  child.on("exit", (code) => {
    if (!stopping) console.log(`[${name}] đã thoát (mã ${code}) → dừng các tiến trình còn lại.`);
    stopAll(code ?? 0);
  });
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
