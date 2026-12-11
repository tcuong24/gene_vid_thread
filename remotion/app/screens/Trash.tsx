// Màn Thùng rác: mọi thứ vừa xoá từ app — project (data/trash_projects) + tài nguyên (data/trash).
// Mới xoá nằm trên, nhóm theo ngày; khung phải là thông tin lúc xoá + khôi phục.
// Project không có "xoá hẳn" trong app (luật 7); tài nguyên giữ nút xoá hẳn như hộp thùng rác ở màn Tài nguyên.
import React, { useEffect, useMemo, useState } from "react";
import { listTrash, purgeTrash, restoreTrash } from "../api/assetlib";
import type { TrashItem } from "../api/assetlib";
import { listProjectTrash, restoreProject } from "../api/projects";
import type { ProjectTrashItem } from "../api/types";
import { KIND_LABEL, base, dirOf, fmtSize } from "../components/AssetThumb";
import { ToastStack, useToasts } from "../components/Toasts";
import { useApi } from "../hooks/useApi";
import { ErrorBox } from "../ui";

type Tab = "all" | "project" | "asset";
type Entry =
  | { type: "project"; key: string; at: Date; item: ProjectTrashItem }
  | { type: "asset"; key: string; at: Date; item: TrashItem };

const pad = (n: number) => String(n).padStart(2, "0");

/** "20261208-224616" (giờ máy, tên thư mục thùng rác) → Date */
function stampDate(stamp: string): Date {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(stamp);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : new Date(0);
}

function dayLabel(d: Date): string {
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86_400_000);
  if (diff === 0) return "Hôm nay";
  if (diff === 1) return "Hôm qua";
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fullTime = (d: Date) => `${hm(d)} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const fmtDur = (s: number | null | undefined) =>
  typeof s === "number" && Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "—";
const RUN_LABEL = { build: "Build", render: "Render", render_preview: "Render thử" } as const;

function entryName(e: Entry): string {
  return e.type === "project" ? e.item.name : base(e.item.path);
}

function entrySize(e: Entry): number | null {
  return e.type === "project" ? e.item.size ?? null : e.item.size;
}

const Thumb: React.FC<{ e: Entry; big?: boolean }> = ({ e, big }) =>
  e.type === "project" ? (
    <span className={`tr-thumb tr-thumb-project ${big ? "big" : ""}`} aria-hidden="true">
      <span className="tr-thumb-post">
        <b>{e.item.author ? `@${e.item.author}` : e.item.name}</b>
        {big && <span>{(e.item.excerpt ?? "").slice(0, 60)}</span>}
      </span>
    </span>
  ) : (
    // Thiết kế: ô đuôi file (GIF / MP3…) thay vì emoji
    <span className={`tr-thumb tr-thumb-asset ${big ? "big" : ""}`} aria-hidden="true">
      {(e.item.path.split(".").pop() ?? "").toUpperCase().slice(0, 4)}
    </span>
  );

export const Trash: React.FC<{ go: (hash: string) => void }> = ({ go }) => {
  const projects = useApi(listProjectTrash, []);
  const assets = useApi(listTrash, []);
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Xác nhận xoá hẳn nằm ngay trong khung phải (thiết kế): "picked" = các tài nguyên đã tích, "sel" = mục đang xem
  const [confirm, setConfirm] = useState<"picked" | "sel" | null>(null);
  const { toasts, push, dismiss } = useToasts();

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [
      ...(projects.data?.items ?? []).map((item): Entry => ({ type: "project", key: `p:${item.id}`, at: stampDate(item.id), item })),
      ...(assets.data?.items ?? []).map((item): Entry => ({ type: "asset", key: `a:${item.id}`, at: stampDate(item.deleted), item })),
    ];
    return out.sort((a, b) => b.at.getTime() - a.at.getTime() || entryName(a).localeCompare(entryName(b)));
  }, [projects.data, assets.data]);

  const counts = { all: entries.length, project: 0, asset: 0 };
  for (const e of entries) counts[e.type]++;
  const totalSize = entries.reduce((s, e) => s + (entrySize(e) ?? 0), 0);

  const needle = q.trim().toLowerCase();
  const shown = entries.filter((e) => {
    if (tab !== "all" && e.type !== tab) return false;
    if (!needle) return true;
    const hay = e.type === "project" ? [e.item.name, e.item.author ?? "", e.item.excerpt ?? ""] : [e.item.path, KIND_LABEL[e.item.kind]];
    return hay.some((s) => s.toLowerCase().includes(needle));
  });
  const groups: { label: string; items: Entry[] }[] = [];
  for (const e of shown) {
    const label = dayLabel(e.at);
    if (groups[groups.length - 1]?.label !== label) groups.push({ label, items: [] });
    groups[groups.length - 1].items.push(e);
  }

  const cur = entries.find((e) => e.key === sel) ?? null;
  useEffect(() => {
    if (!projects.loading && !assets.loading && !cur && shown.length) setSel(shown[0].key);
  }, [projects.loading, assets.loading, cur, shown]);

  const loading = projects.loading || assets.loading;
  const reload = async () => {
    await Promise.all([projects.reload(), assets.reload()]);
  };

  const toggle = (key: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const pickedEntries = entries.filter((e) => picked.has(e.key));
  const allShownPicked = shown.length > 0 && shown.every((e) => picked.has(e.key));
  const togglePickAll = () =>
    setPicked((s) => {
      const n = new Set(s);
      for (const e of shown) {
        if (allShownPicked) n.delete(e.key);
        else n.add(e.key);
      }
      return n;
    });

  /** Khôi phục một nhóm mục; project từng cái một, tài nguyên một lượt */
  const restore = async (list: Entry[]) => {
    setBusy(true);
    const errors: string[] = [];
    let ok = 0;
    let lastProject = "";
    try {
      for (const e of list) {
        if (e.type !== "project") continue;
        try {
          const p = await restoreProject(e.item.id);
          ok++;
          lastProject = p.name;
          if (p.warning) errors.push(p.warning);
        } catch (err) {
          errors.push(`${e.item.name}: ${(err as Error).message}`);
        }
      }
      const ids = list.filter((e) => e.type === "asset").map((e) => (e.item as TrashItem).id);
      if (ids.length) {
        try {
          const r = await restoreTrash(ids);
          ok += r.restored.length;
          errors.push(...r.errors.map((x) => x.error));
          if (r.sync_error) errors.push(r.sync_error);
        } catch (err) {
          errors.push((err as Error).message);
        }
      }
      if (ok) {
        const one = list.length === 1 && lastProject;
        push(one ? `Đã khôi phục project ${lastProject}.` : `Đã khôi phục ${ok} mục.`, {
          action: one ? { label: "Mở", run: () => go(`#/projects?p=${encodeURIComponent(lastProject)}`) } : undefined,
        });
      }
      if (errors.length) push(errors.slice(0, 3).join(" · "), { tone: "bad" });
      setPicked(new Set());
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const purge = async (items: TrashItem[]) => {
    setConfirm(null);
    setBusy(true);
    try {
      const r = await purgeTrash(items.map((i) => i.id));
      push(`Đã xoá hẳn ${r.purged.length} file.`);
      if (r.errors.length) push(r.errors.slice(0, 3).map((x) => x.error).join(" · "), { tone: "bad" });
      setPicked(new Set());
      await assets.reload();
    } catch (err) {
      push((err as Error).message, { tone: "bad" });
    } finally {
      setBusy(false);
    }
  };

  const pickedAssets = pickedEntries.filter((e) => e.type === "asset").map((e) => e.item as TrashItem);
  const confirmItems: TrashItem[] =
    confirm === "picked" ? pickedAssets : confirm === "sel" && cur?.type === "asset" ? [cur.item] : [];
  const pick = (key: string) => {
    setSel(key);
    setConfirm(null);
  };
  const askPurgePicked = () => {
    if (!pickedAssets.length) return;
    // Hộp xác nhận nằm trong khung phải → cho khung phải hiện một trong các tài nguyên sắp xoá (không để dưới project)
    if (!cur || cur.type !== "asset" || !pickedAssets.some((a) => a.id === cur.item.id)) setSel(`a:${pickedAssets[0].id}`);
    setConfirm("picked");
  };

  return (
    <div className="screen trash">
      <div className="pj-head">
        <h1>Thùng rác</h1>
        <span className="muted">
          {loading && !entries.length ? "…" : `${entries.length} mục · ${fmtSize(totalSize)} · mới xoá nằm trên`}
        </span>
        <div className="grow" />
        <input type="search" aria-label="Tìm trong thùng rác" placeholder="Tìm tên, @tác giả, đường dẫn…" value={q}
          onChange={(e) => setQ(e.target.value)} className="pj-search" />
      </div>

      <div role="tablist" aria-label="Loại mục đã xoá" className="pj-tabs">
        {([["all", "Tất cả"], ["project", "Project"], ["asset", "Tài nguyên"]] as const).map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {label}
            <span className="pj-count tabular">{counts[t]}</span>
          </button>
        ))}
      </div>

      {projects.error && <ErrorBox message={`Project: ${projects.error}`} onRetry={() => void projects.reload()} />}
      {assets.error && <ErrorBox message={`Tài nguyên: ${assets.error}`} onRetry={() => void assets.reload()} />}

      <div className="pj-layout">
        <section className="card tr-list" aria-label="Mục đã xoá" aria-busy={loading}>
          <div className="tr-bar">
            <label className="check">
              <input type="checkbox" checked={allShownPicked} disabled={!shown.length} onChange={togglePickAll} />
              <span>{picked.size ? `Đã chọn ${picked.size}` : "Chọn tất cả"}</span>
            </label>
            <div className="grow" />
            <button type="button" className="pill sm" disabled={busy || !picked.size} onClick={() => void restore(pickedEntries)}>
              Khôi phục
            </button>
            <button type="button" className="pill sm danger" disabled={busy || !pickedAssets.length}
              title="Chỉ tài nguyên mới xoá hẳn được; project xoá tay trong data/trash_projects/"
              onClick={askPurgePicked}>
              Xoá hẳn{pickedAssets.length && pickedAssets.length !== picked.size ? ` (${pickedAssets.length} tài nguyên)` : ""}
            </button>
          </div>

          {groups.map((g) => (
            <div key={g.label} className="tr-group">
              <h2 className="tr-day">{g.label}</h2>
              <ul className="list">
                {g.items.map((e) => (
                  <li key={e.key} className={`tr-row ${e.key === sel ? "on" : ""}`}>
                    <input type="checkbox" aria-label={`Chọn ${entryName(e)}`} checked={picked.has(e.key)} onChange={() => toggle(e.key)} />
                    <button type="button" className="tr-main" aria-pressed={e.key === sel} onClick={() => pick(e.key)}>
                      <Thumb e={e} />
                      <span className="col tr-text">
                        <span className="tr-name">
                          <strong>{entryName(e)}</strong>
                          <span className="tag">{e.type === "project" ? "Project" : KIND_LABEL[e.item.kind]}</span>
                        </span>
                        <span className="muted small tr-sub">
                          {e.type === "project"
                            ? [
                                e.item.author && `@${e.item.author}`,
                                e.item.segments != null && `${e.item.segments} đoạn`,
                                e.item.duration != null && fmtDur(e.item.duration),
                                e.item.renders ? `${e.item.renders} mp4` : "chưa render",
                              ].filter(Boolean).join(" · ")
                            : dirOf(e.item.path)}
                        </span>
                        {e.item.exists && (
                          <span className="pj-err small">
                            {e.type === "project" ? "Đã có project trùng tên — chưa khôi phục được" : "Chỗ cũ đã có file trùng tên"}
                          </span>
                        )}
                      </span>
                      <span className="tr-right muted small tabular">
                        <span>{hm(e.at)}</span>
                        <span>{entrySize(e) != null ? fmtSize(entrySize(e)!) : ""}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {!loading && shown.length === 0 && (
            <p className="empty">{entries.length ? "Không có mục khớp bộ lọc." : "Thùng rác trống — chưa xoá gì."}</p>
          )}
          <p className="muted small tr-foot">
            Project chỉ khôi phục được, không xoá hẳn trong app — muốn xoá hẳn thì xoá tay thư mục trong{" "}
            <code>data/trash_projects/</code>. Tài nguyên xoá hẳn được.
          </p>
        </section>

        <aside className="pj-side card tr-side" aria-label="Thông tin mục đã xoá">
          {!cur ? (
            <p className="empty">{loading ? "Đang tải…" : "Chọn một mục để xem thông tin lúc xoá."}</p>
          ) : (
            <Detail e={cur} busy={busy} go={go} onRestore={() => void restore([cur])}
              onPurge={cur.type === "asset" ? () => setConfirm("sel") : undefined}
              confirmItems={confirmItems} onConfirmPurge={() => void purge(confirmItems)} onCancelPurge={() => setConfirm(null)} />
          )}
        </aside>
      </div>

      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </div>
  );
};

const runText = (r: NonNullable<ProjectTrashItem["last_run"]>) => {
  const what = RUN_LABEL[r.kind] ?? r.kind;
  if (r.status === "ok") return `${what} xong`;
  if (r.status === "running") return `${what} đang chạy`;
  if (r.error === "cancelled") return `${what} đã huỷ`;
  return `${what} lỗi${r.error ? ` — ${r.error}` : ""}`;
};
const runTone = (r: NonNullable<ProjectTrashItem["last_run"]>) =>
  r.status === "ok" ? "ok" : r.status === "running" ? "run" : r.error === "cancelled" ? "idle" : "bad";

const Detail: React.FC<{
  e: Entry;
  busy: boolean;
  go: (hash: string) => void;
  onRestore: () => void;
  onPurge?: () => void;
  confirmItems: TrashItem[];
  onConfirmPurge: () => void;
  onCancelPurge: () => void;
}> = ({ e, busy, go, onRestore, onPurge, confirmItems, onConfirmPurge, onCancelPurge }) => (
  <>
    <div className="tr-head">
      <Thumb e={e} big />
      <div className="col tr-head-text">
        <h2 className="pj-title">{entryName(e)}</h2>
        <span className="tag">{e.type === "project" ? "Project" : KIND_LABEL[e.item.kind]}</span>
        <span className="muted small">Xoá lúc {fullTime(e.at)}</span>
      </div>
    </div>

    {e.item.exists && (
      <p className="tr-conflict">
        {e.type === "project"
          ? `Đã có project tên ${e.item.name}. Đổi tên project đó ở màn Project rồi mới khôi phục được.`
          : `Đã có file khác ở ${e.item.path}. Đổi tên hoặc chuyển file đó ở màn Tài nguyên rồi mới khôi phục được.`}
      </p>
    )}

    <div className="pj-actions">
      <button type="button" className="primary block" disabled={busy || e.item.exists} onClick={onRestore}>
        {e.type === "project" ? `Khôi phục về projects/${e.item.name}` : "Khôi phục về chỗ cũ"}
      </button>
      {onPurge && (
        <button type="button" className="pill block danger" disabled={busy} onClick={onPurge}>Xoá hẳn</button>
      )}
    </div>

    {e.type === "project" ? (
      <>
        {e.item.post_id ? (
          <a href={`#/post/${e.item.post_id}`} className="pj-source" onClick={(ev) => { ev.preventDefault(); go(`#/post/${e.item.post_id}`); }}>
            <span className="muted small">Bài nguồn · khôi phục sẽ gắn lại</span>
            <span className="clamp">
              <strong>{e.item.author ? `@${e.item.author}` : `Bài #${e.item.post_id}`}</strong>
              {e.item.excerpt ? ` — ${e.item.excerpt}` : ""}
            </span>
          </a>
        ) : (
          <p className="muted small">Bài nguồn: {e.item.author ? `@${e.item.author} — ` : ""}không gắn bài trong kho.</p>
        )}
        <dl className="pj-stats">
          <div><dt>Thời lượng</dt><dd className="tabular">{fmtDur(e.item.duration)}</dd></div>
          <div><dt>Số đoạn</dt><dd className="tabular">{e.item.segments ?? "—"}{e.item.silent ? ` (${e.item.silent} chưa giọng)` : ""}</dd></div>
          <div><dt>Meme/SFX</dt><dd className="tabular">{e.item.media ?? "—"}</dd></div>
          <div><dt>Dung lượng</dt><dd className="tabular">{e.item.size != null ? `${fmtSize(e.item.size)} · ${e.item.files} file` : "—"}</dd></div>
        </dl>
        <div className="pj-block">
          <h3>Video đã render</h3>
          {e.item.render_files?.length ? (
            <ul className="list tr-files">
              {e.item.render_files.map((r) => (
                <li key={r.file}><span>{r.file}</span><span className="muted tabular">{fmtSize(r.size)}</span></li>
              ))}
            </ul>
          ) : (
            <p className="muted small">{e.item.renders ? `${e.item.renders} file mp4` : "Chưa render."}</p>
          )}
        </div>
        <div className="pj-block">
          <h3>Lượt chạy cuối</h3>
          {e.item.last_run ? (
            <p className="small tr-run"><span className={`tr-dot ${runTone(e.item.last_run)}`} aria-hidden="true" />{runText(e.item.last_run)}</p>
          ) : (
            <p className="muted small">{e.item.last_run === null ? "Chưa chạy lần nào." : "Không ghi lại (xoá trước khi app lưu thông tin này)."}</p>
          )}
        </div>
        <p className="muted small tr-where">
          Nằm ở <code>data/trash_projects/{e.item.id}/</code>. Lịch sử build/render trong DB vẫn giữ — khôi phục là thấy lại.
        </p>
      </>
    ) : (
      <>
        <dl className="pj-stats">
          <div><dt>Loại</dt><dd>{KIND_LABEL[e.item.kind]}</dd></div>
          <div><dt>Dung lượng</dt><dd className="tabular">{fmtSize(e.item.size)}</dd></div>
        </dl>
        <div className="pj-block">
          <h3>Đường dẫn cũ</h3>
          <code className="tr-path">{e.item.path}</code>
        </div>
        <p className="muted small tr-where">
          Nằm ở <code>data/trash/{e.item.id}</code>. Khôi phục trả file về đúng thư mục cũ (tạo lại thư mục nếu mất).
        </p>
      </>
    )}

    {confirmItems.length > 0 && (
      <div role="alertdialog" aria-label="Xác nhận xoá hẳn" className="tr-confirm">
        <span>
          Xoá hẳn <strong>{confirmItems.length === 1 ? base(confirmItems[0].path) : `${confirmItems.length} tài nguyên`}</strong>? Không khôi phục được sau bước này.
        </span>
        <div className="tr-confirm-actions">
          <button type="button" className="pill sm" onClick={onCancelPurge} autoFocus>Giữ lại</button>
          <button type="button" className="primary sm danger-fill" disabled={busy} onClick={onConfirmPurge}>Xoá hẳn</button>
        </div>
      </div>
    )}
  </>
);
