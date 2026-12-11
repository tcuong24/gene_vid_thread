// Màn Quản lý project: mọi thư mục projects/<tên> (thiết kế canvas: artboard project/Projects.dc.html).
// Lọc theo trạng thái, xem chi tiết, chạy bước tiếp (build giọng / render / thử lại / huỷ), xem mp4 đã render,
// nhân bản / đổi tên / xoá (vào thùng rác data/trash_projects, khôi phục được).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { cancelJob } from "../api/client";
import { createProject } from "../api/chats";
import {
  deleteProject,
  duplicateProject,
  getProject,
  listProjects,
  openProjectFolder,
  renameProject,
  renderUrl,
  restoreProject,
  startBuild,
  startRender,
  startTts,
} from "../api/projects";
import type { JobInfo, JobStatus, ProjectInfo, ProjectRun, RenderFile } from "../api/types";
import { ConfirmDialog, PromptDialog } from "../components/Dialogs";
import { ToastStack, useToasts } from "../components/Toasts";
import { useApi } from "../hooks/useApi";
import { useJob } from "../hooks/useJob";
import { ErrorBox, fmtAgo, fmtTime } from "../ui";

type Status = "draft" | "built" | "run" | "done" | "err";
type Tab = "all" | Status;

const STATUS: Record<Status, { label: string; color: string }> = {
  draft: { label: "Chưa build", color: "#a3a3a3" },
  built: { label: "Đã tạo giọng", color: "#d97706" },
  run: { label: "Đang chạy", color: "#2563eb" },
  done: { label: "Đã render", color: "#16a34a" },
  err: { label: "Lỗi", color: "#dc2626" },
};
const TABS: Tab[] = ["all", "draft", "built", "run", "done", "err"];
const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_HINT = "Chỉ chữ không dấu, số, '_' hoặc '-' (tối đa 64 ký tự).";
const JOB_LABEL: Record<string, string> = {
  build: "build", tts: "tạo giọng", render: "render", render_preview: "render thử",
  rename: "đổi tên", duplicate: "nhân bản", delete: "xoá", restore: "khôi phục",
};

export function projectStatus(p: ProjectInfo): Status {
  if (p.job) return "run";
  if (p.broken || p.failed) return "err";
  if (p.renders.some((r) => r.file === "out.mp4")) return "done";
  if (p.has_timeline && p.silent === 0) return "built";
  return "draft";
}

// Server API cũ (chưa khởi động lại sau khi cập nhật) không trả các khoá mới → thiếu thì hiện "—", không sập màn
const fmtDur = (s: number | null | undefined) =>
  typeof s !== "number" || !Number.isFinite(s) ? "—" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const fmtSize = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const agoEpoch = (sec: number | null | undefined) =>
  typeof sec === "number" && Number.isFinite(sec) ? fmtAgo(new Date(sec * 1000).toISOString()) : "—";

/** Tên gợi ý cho bản sao: <tên>_2, _3… chưa có */
function freeName(base: string, taken: Set<string>): string {
  const stem = base.replace(/_\d+$/, "");
  for (let i = 2; i < 1000; i++) {
    const n = `${stem}_${i}`.slice(0, 64);
    if (!taken.has(n)) return n;
  }
  return `${stem}_copy`;
}

type NextStep = { label: string; run: () => Promise<JobInfo | null> };

function nextStep(p: ProjectInfo): NextStep | null {
  const st = projectStatus(p);
  const build = (): NextStep =>
    !p.has_timeline
      ? { label: "Build giọng", run: () => startBuild(p.name, { manual: true }) }
      : { label: p.pending ? `Build giọng (${p.pending} phần)` : "Build lại", run: () => startTts(p.name) };
  const render = (label: string, preview = false): NextStep => ({
    label, run: () => startRender(p.name, { preview }),
  });
  if (st === "run") {
    const job = p.job!;
    return { label: "Huỷ job", run: async () => { await cancelJob(job.id); return null; } };
  }
  if (p.broken) return null;
  if (st === "err") {
    const kind = p.last_run?.kind;
    if (kind === "render" || kind === "render_preview") return render("Thử lại", kind === "render_preview");
    return { ...build(), label: "Thử lại" };
  }
  if (st === "draft") return build();
  if (p.pending > 0) return { label: `Tạo giọng (${p.pending} phần)`, run: () => startTts(p.name) };
  if (st === "built") return render("Render");
  if (p.render_outdated) return render("Render lại");
  return null;
}

const StatusBadge: React.FC<{ status: Status }> = ({ status }) => (
  <span className="pj-badge" style={{ background: STATUS[status].color }}>{STATUS[status].label}</span>
);

const Card: React.FC<{ p: ProjectInfo; on: boolean; onPick: () => void }> = ({ p, on, onPick }) => {
  const st = projectStatus(p);
  return (
    <li>
      <button type="button" className={`pj-card ${on ? "on" : ""}`} aria-pressed={on} onClick={onPick}>
        <span className="pj-thumb">
          <span className="pj-thumb-top">
            <StatusBadge status={st} />
            <span className="pj-dur tabular">{fmtDur(p.duration)}</span>
          </span>
          <span className="pj-post">
            <span className="pj-author">{p.author ? `@${p.author}` : "Chưa có bài"}</span>
            <span className="pj-excerpt">{p.excerpt ?? (p.broken ? "timeline.json bị lỗi" : "—")}</span>
          </span>
          {st === "run" && (
            <span className="pj-run" aria-hidden="true"><span /></span>
          )}
        </span>
        <span className="pj-name">{p.name}</span>
        <span className="pj-meta muted small">
          {st === "run" ? `Đang ${JOB_LABEL[p.job!.kind] ?? p.job!.kind}…` : `cập nhật ${agoEpoch(p.updated)}`}
        </span>
      </button>
    </li>
  );
};

const RUN_LABEL: Record<ProjectRun["kind"], string> = { build: "Build", render: "Render", render_preview: "Render thử 10s" };

const RunRow: React.FC<{ r: ProjectRun }> = ({ r }) => {
  const tone = r.status === "ok" ? STATUS.done.color : r.status === "running" ? STATUS.run.color : STATUS.err.color;
  const what = r.status === "ok" ? "xong" : r.status === "running" ? "đang chạy" : r.error === "cancelled" ? "đã huỷ" : "lỗi";
  return (
    <li className="pj-run-row">
      <span className="dot" style={{ background: tone }} aria-hidden="true" />
      <span className="col">
        <span>
          <strong>{RUN_LABEL[r.kind]}</strong> {what}
          {r.duration_s !== null && <span className="muted"> · {Math.round(r.duration_s)}s</span>}
        </span>
        <span className="muted small">{fmtTime(r.started_at)}</span>
        {r.status === "failed" && r.error && r.error !== "cancelled" && (
          <span className="pj-err small" title={r.error}>{r.error}</span>
        )}
      </span>
    </li>
  );
};

type Dialog =
  | { kind: "create" }
  | { kind: "rename" | "duplicate"; project: string }
  | { kind: "delete"; project: ProjectInfo }
  | { kind: "video"; project: string; file: RenderFile }
  | null;

export const Projects: React.FC<{ go: (hash: string) => void; initialProject?: string }> = ({ go, initialProject = "" }) => {
  const list = useApi(listProjects, []);
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(initialProject);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const { toasts, push, dismiss } = useToasts();

  const projects = useMemo(
    () => [...(list.data ?? [])].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0) || a.name.localeCompare(b.name)),
    [list.data],
  );
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: projects.length, draft: 0, built: 0, run: 0, done: 0, err: 0 };
    for (const p of projects) c[projectStatus(p)]++;
    return c;
  }, [projects]);
  // API cũ chưa có khoá `updated` → màn vẫn hiện được nhưng thiếu số liệu, rename/xoá… trả 404
  const staleApi = projects.length > 0 && projects.some((p) => typeof p.updated !== "number");
  const needle = q.trim().toLowerCase();
  const shown = projects.filter(
    (p) =>
      (tab === "all" || projectStatus(p) === tab) &&
      (!needle || [p.name, p.author ?? "", p.excerpt ?? ""].some((s) => s.toLowerCase().includes(needle))),
  );
  const cur = projects.find((p) => p.name === sel) ?? null;

  // Chọn sẵn project đầu tiên; project đang chọn biến mất (xoá / đổi tên ngoài app) → chọn lại
  useEffect(() => {
    // đang tải lại (vừa đổi tên / nhân bản) thì chờ: tên mới chưa có trong danh sách cũ
    if (list.data && !list.loading && !cur && shown.length) setSel(shown[0].name);
  }, [list.data, list.loading, cur, shown]);

  const detail = useApi(() => (sel ? getProject(sel) : Promise.resolve(null)), [sel]);
  const reloadAll = useCallback(async () => {
    await list.reload();
    await detail.reload();
  }, [list, detail]);

  const job = useJob((status: JobStatus, j: JobInfo) => {
    const what = JOB_LABEL[j.kind] ?? j.kind;
    if (status === "ok") push(`${j.project}: ${what} xong.`);
    else if (status === "cancelled") push(`${j.project}: đã huỷ ${what}.`);
    else push(`${j.project}: ${what} thất bại — xem log.`, { tone: "bad" });
    void reloadAll();
  });

  // Đang có job (của app này hay tab khác) → tải lại danh sách định kỳ để thẻ cập nhật trạng thái
  const anyRunning = projects.some((p) => p.job);
  const reloadList = list.reload;
  useEffect(() => {
    if (!anyRunning) return;
    const t = window.setInterval(() => void reloadList(), 3000);
    return () => window.clearInterval(t);
  }, [anyRunning, reloadList]);

  // Project đang chọn có job chạy (vd. bắt đầu ở màn khác) → theo dõi log của job đó
  const curJob = cur?.job ?? null;
  useEffect(() => {
    if (curJob && job.job?.id !== curJob.id && ["build", "tts", "render", "render_preview"].includes(curJob.kind)) {
      job.follow(curJob);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curJob?.id]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      push((e as Error).message, { tone: "bad" });
    } finally {
      setBusy(false);
    }
  };

  const runStep = (step: NextStep) =>
    act(async () => {
      const started = await step.run();
      if (started) job.follow(started);
      await list.reload();
    });

  const restore = (item: { id: string; name: string }) =>
    act(async () => {
      const p = await restoreProject(item.id);
      push(`Đã khôi phục ${p.name}.${p.warning ? ` (${p.warning})` : ""}`);
      setSel(p.name);
      await reloadAll();
    });

  const submitName = (kind: "rename" | "duplicate", project: string, name: string) => {
    if (!NAME_RE.test(name)) return push(`Tên “${name}” không hợp lệ. ${NAME_HINT}`, { tone: "bad" });
    setDialog(null);
    void act(async () => {
      const p = kind === "rename" ? await renameProject(project, name) : await duplicateProject(project, name);
      push(kind === "rename" ? `Đã đổi tên ${project} → ${p.name}.` : `Đã nhân bản ${project} thành ${p.name}.`);
      if (p.warning) push(p.warning, { tone: "bad" });
      setSel(p.name);
      await reloadAll();
    });
  };

  const createEmpty = (name: string) => {
    if (!NAME_RE.test(name)) return push(`Tên “${name}” không hợp lệ. ${NAME_HINT}`, { tone: "bad" });
    setDialog(null);
    void act(async () => {
      const p = await createProject(name);
      if (p.warning) push(p.warning, { tone: "bad" });
      go(`#/video?project=${encodeURIComponent(p.name)}`);
    });
  };

  const remove = (p: ProjectInfo) => {
    setDialog(null);
    void act(async () => {
      const t = await deleteProject(p.name);
      push(`Đã chuyển ${p.name} vào thùng rác.`, { action: { label: "Hoàn tác", run: () => void restore(t) } });
      setSel("");
      await list.reload();
    });
  };

  // Hộp xem video: Esc để đóng (các hộp khác tự lo Esc)
  const videoOpen = dialog?.kind === "video";
  useEffect(() => {
    if (!videoOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDialog(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [videoOpen]);

  const d = detail.data && detail.data.name === sel ? detail.data : null;
  const st = cur ? projectStatus(cur) : null;
  const step = cur ? nextStep(cur) : null;
  const following = job.job && cur && job.job.project === cur.name;
  const taken = new Set(projects.map((p) => p.name));

  return (
    <div className="screen projects">
      <div className="pj-head">
        <h1>Project</h1>
        <span className="muted">{list.data ? `${projects.length} video` : "…"}</span>
        <div className="grow" />
        <input type="search" aria-label="Tìm project" placeholder="Tìm tên, @tác giả, nội dung…" value={q}
          onChange={(e) => setQ(e.target.value)} className="pj-search" />
        <button type="button" className="pill" onClick={() => go("#/trash")}>Thùng rác</button>
        <button type="button" className="pill" title="Video chỉ có ảnh chat: tạo project rồi thả ảnh tin nhắn vào"
          onClick={() => setDialog({ kind: "create" })}>+ Tạo project trống</button>
        <button type="button" className="primary" onClick={() => go("#/library")}>+ Tạo từ kho bài</button>
      </div>

      <div role="tablist" aria-label="Trạng thái" className="pj-tabs">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""}
            onClick={() => setTab(t)}>
            {t !== "all" && <span className="dot" style={{ background: STATUS[t].color }} aria-hidden="true" />}
            {t === "all" ? "Tất cả" : STATUS[t].label}
            <span className="pj-count tabular">{counts[t]}</span>
          </button>
        ))}
      </div>

      {list.error && <ErrorBox message={list.error} onRetry={() => void list.reload()} />}
      {staleApi && (
        <ErrorBox message="Server API đang chạy bản cũ (thiếu dữ liệu màn Project) — dừng rồi chạy lại `node run.js` (hoặc `python -m pipeline.server`)."
          onRetry={() => void list.reload()} />
      )}

      <div className="pj-layout">
        <section aria-label="Danh sách project" aria-busy={list.loading}>
          {list.data && shown.length === 0 && (
            <p className="empty">
              {projects.length === 0 ? (
                <>Chưa có project nào. <a href="#/library">Chọn một bài trong Kho bài</a> để tạo video.</>
              ) : "Không có project khớp bộ lọc."}
            </p>
          )}
          <ul className="pj-grid">
            {shown.map((p) => (
              <Card key={p.name} p={p} on={p.name === sel} onPick={() => setSel(p.name)} />
            ))}
          </ul>
        </section>

        <aside className="pj-side card" aria-label="Chi tiết project">
          {!cur ? (
            <p className="empty">{list.loading ? "Đang tải…" : "Chọn một project."}</p>
          ) : (
            <>
              <div className="pj-side-head">
                <h2 className="pj-title">{cur.name}</h2>
                {st && <StatusBadge status={st} />}
              </div>
              {cur.broken && <p className="pj-err">timeline.json đọc lỗi — mở thư mục để sửa tay hoặc build lại.</p>}
              {cur.failed && cur.last_run?.error && (
                <p className="pj-err" title={cur.last_run.error}>
                  {RUN_LABEL[cur.last_run.kind]} lỗi: {cur.last_run.error}
                </p>
              )}

              <div className="pj-actions">
                <button type="button" className="primary block" disabled={!cur.has_timeline}
                  onClick={() => go(`#/video?project=${encodeURIComponent(cur.name)}`)}>
                  Mở cấu hình
                </button>
                {step && (
                  <button type="button" className={`pill block ${st === "run" ? "danger" : "outline"}`} disabled={busy}
                    onClick={() => void runStep(step)}>
                    {step.label}
                  </button>
                )}
              </div>

              {following && job.lines.length > 0 && (
                <ol className="log pj-log" aria-live="polite">
                  {job.lines.slice(-6).map((l, i, arr) => (
                    <li key={i} className={i === arr.length - 1 && job.running ? "current" : ""}>{l}</li>
                  ))}
                </ol>
              )}

              <div className="pj-block">
                <h3>Bài nguồn</h3>
                {cur.post_id ? (
                  <a href={`#/post/${cur.post_id}`} className="pj-source">
                    <strong>{cur.author ? `@${cur.author}` : `Bài #${cur.post_id}`}</strong>
                    <span className="clamp muted">{cur.excerpt}</span>
                  </a>
                ) : (
                  <p className="muted small">
                    {cur.author ? `@${cur.author} — ` : ""}không gắn bài trong kho (nhập tay / bản đã xoá).
                  </p>
                )}
              </div>

              <dl className="pj-stats">
                <div><dt>Thời lượng</dt><dd className="tabular">{fmtDur(cur.duration)}</dd></div>
                <div><dt>Đoạn</dt><dd className="tabular">{cur.segments ?? "—"}{cur.silent ? ` (${cur.silent} chưa giọng)` : ""}</dd></div>
                <div><dt>Meme + SFX</dt><dd className="tabular">{cur.media ?? "—"}</dd></div>
                <div><dt>Cập nhật</dt><dd>{agoEpoch(cur.updated)}</dd></div>
              </dl>

              <div className="pj-block">
                <div className="pj-block-head">
                  <h3>Video đã render</h3>
                  <button type="button" className="link small" disabled={busy}
                    onClick={() => void act(async () => { await openProjectFolder(cur.name, "render"); })}>
                    Mở thư mục
                  </button>
                </div>
                {cur.renders.length === 0 ? (
                  <p className="muted small">Chưa render.</p>
                ) : (
                  <ul className="list pj-renders">
                    {cur.renders.map((r) => (
                      <li key={r.file}>
                        <button type="button" className="pj-render" onClick={() => setDialog({ kind: "video", project: cur.name, file: r })}>
                          <span aria-hidden="true" className="pj-play">▶</span>
                          <span className="col">
                            <strong>{r.file}</strong>
                            <span className="muted small">{fmtSize(r.size)} · {agoEpoch(r.mtime)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {cur.render_outdated && <p className="muted small">Timeline đã sửa sau lần render cuối.</p>}
              </div>

              <div className="pj-block">
                <h3>Lịch sử build / render</h3>
                {d && d.runs.length > 0 ? (
                  <ol className="list pj-runs">{d.runs.slice(0, 8).map((r) => <RunRow key={r.id} r={r} />)}</ol>
                ) : (
                  <p className="muted small">{detail.loading ? "Đang tải…" : "Chưa có lượt nào trong DB."}</p>
                )}
              </div>

              <div className="pj-foot">
                <button type="button" className="pill sm" disabled={busy || !!cur.job}
                  onClick={() => setDialog({ kind: "duplicate", project: cur.name })}>Nhân bản</button>
                <button type="button" className="pill sm" disabled={busy || !!cur.job}
                  onClick={() => setDialog({ kind: "rename", project: cur.name })}>Đổi tên</button>
                <button type="button" className="pill sm" disabled={busy}
                  onClick={() => void act(async () => { await openProjectFolder(cur.name); })}>Thư mục</button>
                <div className="grow" />
                <button type="button" className="pill sm danger" disabled={busy || !!cur.job}
                  onClick={() => setDialog({ kind: "delete", project: cur })}>Xoá</button>
              </div>
            </>
          )}
        </aside>
      </div>

      {dialog?.kind === "create" && (
        <PromptDialog title="Tạo project trống" label="Tên project" initial={freeName("chat_video", taken)} allowUnchanged
          confirmLabel="Tạo" hint={`${NAME_HINT} Mở màn Cấu hình video để thả ảnh chat (video chỉ có ảnh chat).`}
          onSubmit={(v) => createEmpty(v)} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === "rename" && (
        <PromptDialog title="Đổi tên project" label="Tên mới" initial={dialog.project} confirmLabel="Đổi tên"
          hint={`${NAME_HINT} Thư mục, đường dẫn audio trong timeline và DB được đổi theo.`}
          onSubmit={(v) => submitName("rename", dialog.project, v)} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === "duplicate" && (
        <PromptDialog title={`Nhân bản ${dialog.project}`} label="Tên bản sao" allowUnchanged
          initial={freeName(dialog.project, taken)} confirmLabel="Nhân bản"
          hint={`${NAME_HINT} Chép timeline, input, audio (không chép video đã render).`}
          onSubmit={(v) => submitName("duplicate", dialog.project, v)} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog title={`Xoá ${dialog.project.name}?`} danger confirmLabel="Chuyển vào thùng rác"
          message="Cả thư mục project được chuyển vào thùng rác (data/trash_projects), khôi phục lại được. Bài nguồn trở về “chưa có project”."
          lines={[
            `${dialog.project.segments} đoạn · ${fmtDur(dialog.project.duration)}`,
            ...dialog.project.renders.map((r) => `render/${r.file} (${fmtSize(r.size)})`),
          ]}
          onConfirm={() => remove(dialog.project)} onCancel={() => setDialog(null)} />
      )}
      {dialog?.kind === "video" && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setDialog(null)}>
          <div className="modal pj-video-modal" role="dialog" aria-modal="true" aria-label={`Xem ${dialog.file.file}`}>
            <div className="modal-head">
              <strong>{dialog.project} / {dialog.file.file}</strong>
              <button type="button" className="icon" aria-label="Đóng" onClick={() => setDialog(null)}>✕</button>
            </div>
            <video className="pj-video" controls autoPlay src={renderUrl(dialog.project, dialog.file.file, dialog.file.mtime)} />
          </div>
        </div>
      )}
      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </div>
  );
};
