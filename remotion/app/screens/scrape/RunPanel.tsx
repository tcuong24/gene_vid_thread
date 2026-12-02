import React from "react";
import type { JobState } from "../../hooks/useJob";

/** "Lượt đang chạy": log trực tiếp của lượt cào + thanh tiến độ (bài mới / tối đa) + nút dừng. */
export const RunPanel: React.FC<{ run: JobState; jobName: string; maxPosts: number }> = ({ run, jobName, maxPosts }) => {
  // Đếm từ log runner: "Bài n (...): đạt lọc → vào kho" / "Bài n ..." (mọi bài đã xét)
  const added = run.lines.filter((l) => l.includes("→ vào kho")).length;
  const seen = run.lines.filter((l) => /^Bài \d+ /.test(l)).length;
  const pct = maxPosts > 0 ? Math.min(100, Math.round((added / maxPosts) * 100)) : 0;
  const title = run.running ? "Lượt đang chạy" : "Lượt gần nhất";
  const statusText = { running: "", ok: "Xong", failed: "Thất bại", cancelled: "Đã dừng" }[run.status ?? "running"];

  return (
    <section className="card pad">
      <div className="card-head bare">
        <h2>{title}</h2>
        <div className="grow" />
        <span className="muted small">
          {jobName} · {seen} bài đã xét / {added} vào kho{statusText ? ` · ${statusText}` : ""}
        </span>
      </div>
      <div className="progress" role="progressbar" aria-label="Tiến độ lượt chạy" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${run.running ? Math.max(pct, 4) : pct}%` }} />
      </div>
      <ol className="log" aria-live="polite">
        {run.lines.slice(-8).map((l, i, arr) => (
          <li key={i} className={run.running && i === arr.length - 1 ? "current" : ""}>{l}</li>
        ))}
      </ol>
      <button type="button" className="danger-outline" disabled={!run.running} onClick={() => void run.cancel()}>
        {run.running ? "Dừng lượt chạy" : "Đã dừng"}
      </button>
    </section>
  );
};
