import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Timeline } from "../src/types";
import {
  AssetLists,
  ThreadInput,
  listAssets,
  listProjects,
  loadInput,
  loadTimeline,
} from "./api";
import { BuildConfig, initialConfig } from "./config";
import { ConfigForm } from "./components/ConfigForm";
import { Preview } from "./components/Preview";
import { SidePanel } from "./components/SidePanel";

const EMPTY_ASSETS: AssetLists = { bg: [], music: [], meme: [], sfx: [] };

export const App: React.FC = () => {
  const [projects, setProjects] = useState<string[]>([]);
  const [assets, setAssets] = useState<AssetLists>(EMPTY_ASSETS);
  const [config, setConfig] = useState<BuildConfig>(initialConfig(""));
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [input, setInput] = useState<ThreadInput | null>(null);
  const [logs, setLogs] = useState<string[]>([]);

  const log = useCallback((msg: string) => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev, `[${time}] ${msg}`]);
  }, []);

  const update = useCallback((patch: Partial<BuildConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  // Tải danh sách project + asset lúc mở trang (ref chặn StrictMode chạy 2 lần)
  const bootstrapped = useRef(false);
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    Promise.all([listProjects(), listAssets()]).then(([p, a]) => {
      setProjects(p);
      setAssets(a);
      if (p[0]) setConfig(initialConfig(p[0]));
      log("Danh sách project/asset đang là dữ liệu mẫu.");
    });
  }, [log]);

  // Đổi project → đọc timeline.json + input.json thật, lấy bg/music/gap làm giá trị form
  useEffect(() => {
    if (!config.project) return;
    let cancelled = false;
    Promise.all([loadTimeline(config.project), loadInput(config.project)]).then(([t, i]) => {
      if (cancelled) return;
      setTimeline(t);
      setInput(i);
      if (t) {
        update({
          bg: t.bg,
          music: t.music?.file ?? "",
          musicVolume: t.music?.volume ?? config.musicVolume,
          gap: t.gap,
        });
        log(`Đã tải timeline ${config.project} (${t.segments.length} đoạn).`);
      } else {
        log(`Chưa có timeline.json cho ${config.project} — chạy Build trước.`);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.project]);

  // Timeline dùng cho preview = timeline thật + chỉnh từ form (bg/music/gap)
  const previewTimeline = useMemo<Timeline | null>(() => {
    if (!timeline) return null;
    return {
      ...timeline,
      bg: config.bg,
      gap: config.gap,
      music: config.music ? { file: config.music, volume: config.musicVolume } : undefined,
    };
  }, [timeline, config.bg, config.gap, config.music, config.musicVolume]);

  const addProject = (name: string) => {
    setProjects((prev) => (prev.includes(name) ? prev : [...prev, name]));
    update({ project: name });
    log(`Tạo project tạm "${name}" (chưa lưu — cần backend).`);
  };

  return (
    <>
      <header className="topbar">
        <div className="brand">Threads Video</div>
        <div className="project-picker">
          <label htmlFor="project">Project</label>
          <select
            id="project"
            value={config.project}
            onChange={(e) => update({ project: e.target.value })}
          >
            {projects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              const name = window.prompt("Tên project mới (vd. video_002):")?.trim();
              if (name) addProject(name);
            }}
          >
            + Mới
          </button>
        </div>
        <span className="badge" title="Danh sách project/asset và nút hành động đang là mẫu">
          Chưa nối backend
        </span>
      </header>

      <main className="layout">
        <ConfigForm config={config} update={update} assets={assets} input={input} />
        <Preview project={config.project} timeline={previewTimeline} />
        <SidePanel config={config} logs={logs} log={log} />
      </main>
    </>
  );
};
