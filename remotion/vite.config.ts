import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// App cấu hình: dùng chung public/ với Remotion Studio để staticFile()
// trả "/assets/..." và "/projects/..." đúng như khi render.
export default defineConfig({
  root: "app",
  publicDir: "../public",
  plugins: [react()],
  server: {
    port: 5173,
    // API local: `python -m pipeline.server` (stdlib, cổng 8765).
    // Source của app nằm ở app/api/*.ts → Vite phục vụ dưới "/api/<tên>.ts", trùng tiền tố với API.
    // Regex (key bắt đầu "^") chỉ proxy đường dẫn KHÔNG kết thúc .ts/.tsx (trước "?"), nếu không module bị proxy → 404, trang trắng.
    // THREADS_API_PORT: trỏ sang server khác (vd. server test) mà không sửa file này.
    proxy: {
      "^/api/(?![^?]*\\.tsx?(\\?|$))": `http://127.0.0.1:${process.env.THREADS_API_PORT || 8765}`,
    },
  },
  build: {
    outDir: "../out/app",
    emptyOutDir: true,
  },
});
