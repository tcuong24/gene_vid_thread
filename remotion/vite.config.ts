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
    // Bước sau: proxy "/api" sang server Python chạy pipeline.
  },
  build: {
    outDir: "../out/app",
    emptyOutDir: true,
  },
});
