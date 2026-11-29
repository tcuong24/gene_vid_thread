import React, { useEffect, useRef } from "react";
import { Action, runAction } from "../api";
import { BuildConfig, buildCommand, renderCommand } from "../config";

type Props = {
  config: BuildConfig;
  logs: string[];
  log: (msg: string) => void;
};

const STEPS = ["Scrape", "Clean", "TTS", "Timeline", "Render"];

export const SidePanel: React.FC<Props> = ({ config, logs, log }) => {
  const logRef = useRef<HTMLPreElement>(null);
  const cmd = buildCommand(config);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [logs]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      log("Đã copy lệnh.");
    } catch {
      log("Không copy được — hãy bôi đen và copy tay.");
    }
  };

  const run = async (action: Action) => log(await runAction(action, config.project));

  return (
    <aside className="side">
      <div className="card">
        <h3>Lệnh build</h3>
        <pre className="cmd">{cmd}</pre>
        <button type="button" className="ghost small" onClick={() => copy(cmd)}>
          Copy
        </button>
      </div>

      <div className="card actions">
        <h3>Hành động</h3>
        <button type="button" className="primary" onClick={() => run("build")}>
          Build dữ liệu
        </button>
        <button type="button" onClick={() => run("render")}>
          Render MP4
        </button>
        <button
          type="button"
          className="ghost small"
          onClick={() => copy(`cd remotion && ${renderCommand(config.project)}`)}
        >
          Copy lệnh render
        </button>
      </div>

      <div className="card">
        <h3>Trạng thái</h3>
        <ol className="steps">
          {STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </div>

      <div className="card">
        <h3>Log</h3>
        <pre ref={logRef} className="log">
          {logs.join("\n")}
        </pre>
      </div>
    </aside>
  );
};
