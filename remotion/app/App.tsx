import React, { useEffect, useState } from "react";
import { listProjects } from "./api/projects";
import { Assets } from "./screens/Assets";
import { Library } from "./screens/Library";
import { Post } from "./screens/Post";
import { Projects } from "./screens/Projects";
import { Scrape } from "./screens/scrape";
import { Settings } from "./screens/Settings";
import { TikTok } from "./screens/TikTok";
import { Trash } from "./screens/Trash";
import { Video } from "./screens/Video";
import "./styles/screens.css";

type Screen = "auto" | "post" | "library" | "projects" | "video" | "tiktok" | "assets" | "trash" | "settings";

/** "#/post/12" → {screen: "post", arg: "12"}; "#/video?project=video_002" → {screen: "video", query: {project}} */
type Route = { screen: Screen; arg: string; query: URLSearchParams };

const SCREENS: Screen[] = ["auto", "post", "library", "projects", "video", "tiktok", "assets", "trash", "settings"];

const NAV: { screen: Screen; label: string }[] = [
  { screen: "auto", label: "Tự động cào" },
  { screen: "library", label: "Kho bài" },
  { screen: "projects", label: "Project" },
  { screen: "video", label: "Cấu hình video" },
  { screen: "tiktok", label: "Tải TikTok" },
  { screen: "assets", label: "Tài nguyên" },
  { screen: "trash", label: "Thùng rác" },
  { screen: "settings", label: "Cài đặt" },
];

function readRoute(): Route {
  const raw = window.location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const [first = "", arg = ""] = path.split("/");
  const screen = (SCREENS as string[]).includes(first) ? (first as Screen) : "auto";
  return { screen, arg: decodeURIComponent(arg), query: new URLSearchParams(query) };
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // null = đang kiểm tra; false = server Python chưa chạy
  const [apiOk, setApiOk] = useState<boolean | null>(null);
  useEffect(() => {
    if (apiOk) return;
    const check = () => void listProjects().then(() => setApiOk(true), () => setApiOk(false));
    if (apiOk === null) return check();
    // Server chưa chạy → thử lại đều đặn, chạy rồi thì nhãn tự mất
    const timer = window.setInterval(check, 5000);
    return () => window.clearInterval(timer);
  }, [apiOk]);

  const go = (hash: string) => {
    window.location.hash = hash;
  };

  // "Chi tiết bài" không có trong menu chính (mở từ Kho bài)
  const activeNav: Screen = route.screen === "post" ? "library" : route.screen;
  const postId = Number(route.arg);

  return (
    // Cấu hình video: kiểu phần mềm dựng video, khít một màn hình (xem phong-van/2026-12-07-layout-man-hinh-lon.md)
    <div className={`app ${route.screen === "video" ? "app-editor" : ""}`}>
      <header className="topbar">
        <div className="brand">Threads Video</div>
        <nav aria-label="Chính" className="nav">
          {NAV.map((n) => (
            <a key={n.screen} href={`#/${n.screen}`} aria-current={activeNav === n.screen ? "page" : undefined}
              className={activeNav === n.screen ? "on" : ""}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="grow" />
        {apiOk === false && (
          <span className="badge" title="Chạy: node run.js (hoặc python -m pipeline.server)">API chưa chạy</span>
        )}
      </header>

      <main className={`page page-${route.screen}`}>
        {route.screen === "auto" && <Scrape />}
        {route.screen === "post" &&
          (Number.isInteger(postId) && postId > 0 ? (
            <Post key={postId} postId={postId} go={go} />
          ) : (
            <p className="empty">Chọn một bài trong <a href="#/library">Kho bài</a>.</p>
          ))}
        {route.screen === "library" && <Library go={go} />}
        {route.screen === "projects" && <Projects key={route.query.get("p") ?? ""} go={go} initialProject={route.query.get("p") ?? ""} />}
        {route.screen === "video" && (
          <Video key={route.query.get("project") ?? ""} go={go} initialProject={route.query.get("project") ?? ""} />
        )}
        {route.screen === "tiktok" && <TikTok />}
        {route.screen === "assets" && <Assets />}
        {route.screen === "trash" && <Trash go={go} />}
        {route.screen === "settings" && <Settings />}
      </main>
    </div>
  );
};
