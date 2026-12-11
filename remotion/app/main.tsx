import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { loadFont } from "@remotion/google-fonts/Inter";

// Font giao diện app: Inter có dấu tiếng Việt (chốt 2026-12-09); CSS dùng family "Inter"
loadFont("normal", { weights: ["400", "500", "600", "700", "800"], subsets: ["latin", "vietnamese"] });
import "./styles/legacy.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
