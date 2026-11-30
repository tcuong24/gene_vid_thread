import React, { useEffect, useState } from "react";
import { Library } from "./screens/Library";
import { Post } from "./screens/Post";
import { Scrape } from "./screens/Scrape";
import { Settings } from "./screens/Settings";
import { Video } from "./screens/Video";
import "./screens.css";

type Route = "#/auto" | "#/post" | "#/library" | "#/video" | "#/settings";

const NAV: { hash: Route; label: string }[] = [
  { hash: "#/auto", label: "Tự động cào" },
  { hash: "#/library", label: "Kho bài" },
  { hash: "#/video", label: "Cấu hình video" },
  { hash: "#/settings", label: "Cài đặt" },
];

const ROUTES: Route[] = ["#/auto", "#/post", "#/library", "#/video", "#/settings"];

const readRoute = (): Route => {
  const h = window.location.hash as Route;
  return ROUTES.includes(h) ? h : "#/auto";
};

export const App: React.FC = () => {
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = (hash: string) => {
    window.location.hash = hash;
  };

  // "Chi tiết bài" không có trong menu chính (mở từ Kho bài / Cấu hình video)
  const activeNav = route === "#/post" ? "#/library" : route;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">Threads Video</div>
        <nav aria-label="Chính" className="nav">
          {NAV.map((n) => (
            <a key={n.hash} href={n.hash} aria-current={activeNav === n.hash ? "page" : undefined} className={activeNav === n.hash ? "on" : ""}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="grow" />
        <span className="badge" title="Giao diện đã dựng; dữ liệu là mẫu, chưa nối backend">Chưa nối backend</span>
      </header>

      <main className="page">
        {route === "#/auto" && <Scrape />}
        {route === "#/post" && <Post go={go} />}
        {route === "#/library" && <Library go={go} />}
        {route === "#/video" && <Video go={go} />}
        {route === "#/settings" && <Settings />}
      </main>
    </div>
  );
};
