import React from "react";
import type { JobRun, ScrapeJob } from "../../api/types";
import { SOURCE_LABEL } from "../../config";
import { StatusDot, Switch, Tone, fmtAgo } from "../../ui";

export const scheduleText = (s: ScrapeJob["schedule"]): string => {
  switch (s.mode) {
    case "manual":
      return "Chỉ chạy tay";
    case "interval":
      return `Mỗi ${s.interval_hours} giờ`;
    case "daily":
      return `Hằng ngày ${s.time}`;
    case "weekly":
      return `Hằng tuần ${s.time}`;
  }
};

export function runStatus(r: JobRun | null): { label: string; tone: Tone } {
  if (!r) return { label: "Chưa chạy", tone: "off" };
  switch (r.status) {
    case "running":
      return { label: "Đang chạy", tone: "run" };
    case "ok":
      return r.errors
        ? { label: `OK, ${r.errors} lỗi · ${fmtAgo(r.started_at)}`, tone: "warn" }
        : { label: `OK · ${fmtAgo(r.started_at)}`, tone: "ok" };
    case "cancelled":
      return { label: `Đã dừng · ${fmtAgo(r.started_at)}`, tone: "off" };
    default:
      return { label: `Lỗi · ${fmtAgo(r.started_at)}`, tone: "bad" };
  }
}

export const JobList: React.FC<{
  jobs: ScrapeJob[];
  selectedId: number | null;
  onSelect: (j: ScrapeJob) => void;
  onToggle: (j: ScrapeJob, on: boolean) => void;
  onNew: () => void;
}> = ({ jobs, selectedId, onSelect, onToggle, onNew }) => (
  <section className="card">
    <div className="card-head wrap">
      <h2>Job cào</h2>
      <span className="muted small">Công tắc = bật lịch (chỉ lưu, chưa tự chạy). Dùng “Chạy ngay” để cào.</span>
      <div className="grow" />
      <button type="button" className="primary sm" onClick={onNew}>+ Job mới</button>
    </div>
    <ul className="list">
      {jobs.map((j) => {
        const st = runStatus(j.last_run);
        return (
          <li key={j.id} className={`row-job ${j.id === selectedId ? "sel" : ""}`}>
            <Switch on={j.enabled} label={`Bật lịch ${j.name}`} onChange={(on) => onToggle(j, on)} />
            <button type="button" className="row-job-body" aria-pressed={j.id === selectedId} onClick={() => onSelect(j)}>
              <span className="col grow">
                <span className="strong">{j.name}</span>
                <span className="sub">{SOURCE_LABEL[j.source]}{j.source === "urls" ? "" : ` · ≥${j.min_likes} like`} · tối đa {j.max_posts} bài</span>
              </span>
              <span className="cell">{scheduleText(j.schedule)}</span>
              <span className="cell">{j.account ? `@${j.account}` : "Xoay vòng"}</span>
              <span className="cell"><StatusDot tone={st.tone}>{st.label}</StatusDot></span>
            </button>
          </li>
        );
      })}
      {jobs.length === 0 && <li className="row-job muted">Chưa có job — bấm “+ Job mới”.</li>}
    </ul>
  </section>
);

export const RunHistory: React.FC<{ runs: JobRun[] | null }> = ({ runs }) => (
  <section className="card">
    <h2 className="card-title">Lịch sử lượt chạy</h2>
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Bắt đầu</th><th>Job</th><th>Tài khoản</th><th className="num">Đã xét</th><th className="num">Bài mới</th>
            <th className="num">Đã có</th><th className="num">Lỗi</th><th>Trạng thái</th>
          </tr>
        </thead>
        <tbody>
          {runs?.map((r) => {
            const st = runStatus(r);
            return (
              <tr key={r.id}>
                <td className="nowrap">{fmtAgo(r.started_at)}</td>
                <td>{r.job_name}</td>
                <td>{r.accounts_used ?? "—"}</td>
                <td className="num">{r.posts_seen}</td>
                <td className="num">{r.posts_new}</td>
                <td className="num">{r.posts_skipped}</td>
                <td className="num">{r.errors}</td>
                <td title={r.error ?? undefined}><StatusDot tone={st.tone}>{st.label.split(" · ")[0]}</StatusDot></td>
              </tr>
            );
          })}
          {runs?.length === 0 && (<tr><td colSpan={8} className="empty">Chưa có lượt chạy nào.</td></tr>)}
        </tbody>
      </table>
    </div>
  </section>
);
