import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deleteAssets, listLibrary, listTrash, moveAssets, renameAsset, restoreTrash, uploadAsset } from "../api/assetlib";
import type { AssetKind, Library, LibraryAsset } from "../api/assetlib";
import { ConfirmDialog, PromptDialog } from "../components/Dialogs";
import { FolderModal } from "../components/FolderModal";
import { ToastStack, useToasts } from "../components/Toasts";
import { TrashModal } from "../components/TrashModal";
import { base, dirOf, fmtDur, fmtSize, isAudio, isImage, isVideo, KIND_ICON, KIND_LABEL, KINDS, LazyThumb } from "../components/AssetThumb";
import { DuplicatesModal } from "../components/DuplicatesModal";
import { ErrorBox, Seg } from "../ui";

/**
 * Màn "Tài nguyên": xem / tìm / tải lên / chuyển / đổi tên / xoá asset trong assets/ (bg, meme, music, sfx).
 * Backend: pipeline/server/routes/assetlib.py. Asset đang được dự án dùng thì khoá chuyển / đổi tên / xoá.
 * Trạng thái bộ lọc nằm trên URL (#/assets?kind=bg&folder=…&q=…) để tải lại / chia sẻ giữ nguyên.
 */

type Kind = AssetKind;
type View = "grid" | "list";
type Sort = "name" | "new" | "size";
type Picking = "" | "move" | "browse" | "upload";
type UploadRow = { id: number; name: string; pct: number; status: "up" | "ok" | "bad"; error: string };

const ACCEPT: Record<Kind, string> = {
  bg: ".mp4,.webm,.mov",
  meme: ".mp4,.webm,.mov,.gif,.png,.jpg,.jpeg,.webp",
  music: ".mp3,.wav,.m4a,.ogg",
  sfx: ".mp3,.wav,.m4a,.ogg",
};
const ACCEPT_ALL = [...new Set(Object.values(ACCEPT).join(",").split(","))].join(",");
const DRAG_TYPE = "application/x-asset-paths";

const kindOfPath = (p: string): Kind | "" => (KINDS.includes(p.split("/")[1] as Kind) ? (p.split("/")[1] as Kind) : "");

// --- Trạng thái trên URL ---
type UrlState = { kind: Kind | "all"; folder: string; q: string; view: View; sort: Sort; unused: boolean; select: string };
const readUrl = (): UrlState => {
  const qs = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
  const k = qs.get("kind") ?? "";
  const s = qs.get("sort") ?? "";
  return {
    kind: KINDS.includes(k as Kind) ? (k as Kind) : "all",
    folder: /^assets\/[^:]*$/.test(qs.get("folder") ?? "") ? (qs.get("folder") as string) : "",
    q: qs.get("q") ?? "",
    view: qs.get("view") === "list" ? "list" : "grid",
    sort: s === "name" || s === "size" ? s : "new",
    unused: qs.get("unused") === "1",
    select: /^assets\/[^:]*$/.test(qs.get("select") ?? "") ? (qs.get("select") as string) : "", // mở sẵn asset này (liên kết từ màn khác)
  };
};
const writeUrl = (u: Omit<UrlState, "select">) => {
  const qs = new URLSearchParams();
  if (u.kind !== "all") qs.set("kind", u.kind);
  if (u.folder) qs.set("folder", u.folder);
  if (u.q) qs.set("q", u.q);
  if (u.view !== "grid") qs.set("view", u.view);
  if (u.sort !== "new") qs.set("sort", u.sort);
  if (u.unused) qs.set("unused", "1");
  const s = qs.toString();
  window.history.replaceState(null, "", `#/assets${s ? `?${s}` : ""}`); // replaceState: không kích hoạt hashchange
};

export const Assets: React.FC = () => {
  const initial = useMemo(readUrl, []);
  const [lib, setLib] = useState<Library>({ items: [], folders: [] });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [trashCount, setTrashCount] = useState(0);

  const [kind, setKind] = useState<Kind | "all">(initial.kind);
  const [folder, setFolder] = useState(initial.folder);
  const [q, setQ] = useState(initial.q);
  const [sort, setSort] = useState<Sort>(initial.sort);
  const [view, setView] = useState<View>(initial.view);
  const [unusedOnly, setUnusedOnly] = useState(initial.unused);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const [picked, setPicked] = useState<Set<string>>(new Set(initial.select ? [initial.select] : []));
  const [anchor, setAnchor] = useState(initial.select);
  const [focus, setFocus] = useState(initial.select);
  const [playing, setPlaying] = useState(false);

  const [picking, setPicking] = useState<Picking>("");
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [renameFor, setRenameFor] = useState<LibraryAsset | null>(null);
  const [deleteFor, setDeleteFor] = useState<LibraryAsset[] | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [fileDrag, setFileDrag] = useState(false);
  const [dropTarget, setDropTarget] = useState("");

  const fileRef = useRef<HTMLInputElement>(null);
  const { toasts, push, dismiss } = useToasts();
  const say = useCallback((msg: string, bad = false) => push(msg, { tone: bad ? "bad" : "ok" }), [push]);

  useEffect(() => writeUrl({ kind, folder, q, view, sort, unused: unusedOnly }), [kind, folder, q, view, sort, unusedOnly]);

  const refreshTrash = useCallback(async () => {
    try {
      setTrashCount((await listTrash()).items.length);
    } catch {
      /* đếm thùng rác chỉ để hiển thị */
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const l = await listLibrary();
      setLib(l);
      setLoadError("");
      const have = new Set(l.items.map((a) => a.path));
      setPicked((s) => new Set([...s].filter((p) => have.has(p))));
      setFocus((f) => (have.has(f) ? f : ""));
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoaded(true);
    }
    void refreshTrash();
  }, [refreshTrash]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setPlaying(false), [focus]);

  const items = lib.items;
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const a of items) c[a.kind] = (c[a.kind] ?? 0) + 1;
    return c;
  }, [items]);

  // Cây thư mục của loại đang lọc: số file gồm cả thư mục con; ẩn nhánh đã thu gọn
  const tree = useMemo(() => {
    const flds = lib.folders.filter((f) => kind === "all" || f.path === `assets/${kind}` || f.path.startsWith(`assets/${kind}/`));
    const paths = new Set(flds.map((f) => f.path));
    const hasChild = new Set(flds.map((f) => dirOf(f.path)).filter((p) => paths.has(p)));
    return flds
      .filter((f) => ![...collapsed].some((c) => f.path.startsWith(`${c}/`)))
      .map((f) => ({ ...f, total: items.filter((a) => a.path.startsWith(`${f.path}/`)).length, hasChild: hasChild.has(f.path) }));
  }, [lib.folders, items, kind, collapsed]);

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    const list = items.filter((a) => (kind === "all" || a.kind === kind) && (!folder || a.path.startsWith(`${folder}/`))
      && (!k || a.path.toLowerCase().includes(k)) && (!unusedOnly || a.used.length === 0));
    return list.sort((a, b) => (sort === "name" ? a.path.localeCompare(b.path) : sort === "size" ? b.size - a.size : b.added.localeCompare(a.added) || a.path.localeCompare(b.path)));
  }, [items, kind, folder, q, sort, unusedOnly]);

  const detail = items.find((a) => a.path === focus);
  const pickedList = items.filter((a) => picked.has(a.path));
  const blocked = pickedList.filter((a) => a.used.length > 0);
  const kindSize = useMemo(() => {
    const s: Record<string, number> = { all: 0 };
    for (const a of items) {
      s[a.kind] = (s[a.kind] ?? 0) + a.size;
      s.all += a.size;
    }
    return s;
  }, [items]);
  const unusedList = useMemo(() => items.filter((a) => a.used.length === 0 && (kind === "all" || a.kind === kind)), [items, kind]);
  const unusedSize = unusedList.reduce((n, a) => n + a.size, 0);
  const allShownPicked = shown.length > 0 && shown.every((a) => picked.has(a.path));

  // --- Chọn: click = chọn một, Ctrl/⌘ = thêm/bớt, Shift = chọn dải; ô tick = thêm/bớt (Shift = dải) ---
  const selectRange = (to: string) => {
    const a = shown.findIndex((x) => x.path === anchor);
    const b = shown.findIndex((x) => x.path === to);
    if (a < 0 || b < 0) return false;
    const [lo, hi] = a < b ? [a, b] : [b, a];
    setPicked((s) => new Set([...s, ...shown.slice(lo, hi + 1).map((x) => x.path)]));
    return true;
  };
  const toggleOne = (p: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const clickItem = (a: LibraryAsset, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    if (e.shiftKey && anchor) selectRange(a.path);
    else if (e.ctrlKey || e.metaKey) toggleOne(a.path);
    else setPicked(new Set([a.path]));
    if (!e.shiftKey) setAnchor(a.path);
    setFocus(a.path);
  };
  const clickBox = (a: LibraryAsset, shift: boolean) => {
    if (shift && anchor && selectRange(a.path)) return;
    toggleOne(a.path);
    setAnchor(a.path);
  };

  // --- Thao tác ghi ---
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setBusy(false);
      await load();
    }
  };

  const errLine = (errors: { path: string; error: string }[]) => errors.slice(0, 3).map((e) => `${base(e.path)}: ${e.error}`).join(" · ");

  const doMove = (to: string, paths: string[]) =>
    act(async () => {
      const kinds = new Set(paths.map(kindOfPath));
      if (kinds.size > 1 || (kinds.size === 1 && !kinds.has(kindOfPath(to)))) {
        say(`Chỉ chuyển được trong cùng loại: ${paths.length > 1 ? "các asset đã chọn" : base(paths[0])} → ${to}`, true);
        return;
      }
      const r = await moveAssets(paths, to);
      setPicked(new Set());
      if (r.moved.length) push(`Đã chuyển ${r.moved.length} asset vào ${to}.${r.sync_error ? " (sync-public lỗi — xem preview sau khi chạy lại)" : ""}`);
      if (r.errors.length) say(errLine(r.errors), true);
    });

  const doRename = (a: LibraryAsset, name: string) => {
    setRenameFor(null);
    void act(async () => {
      const r = await renameAsset(a.path, name);
      setFocus(r.path);
      setPicked(new Set([r.path]));
      push(`Đã đổi tên thành ${base(r.path)}.`);
    });
  };

  const doDelete = (list: LibraryAsset[]) => deletePaths(list.map((a) => a.path));

  const deletePaths = (paths: string[]) => {
    setDeleteFor(null);
    setDupOpen(false);
    void act(async () => {
      const r = await deleteAssets(paths);
      setPicked(new Set());
      if (r.deleted.length) {
        push(`Đã xoá ${r.deleted.length} asset (vào thùng rác).`, {
          action: {
            label: "Hoàn tác",
            run: () => void act(async () => {
              const back = await restoreTrash(r.trash_ids);
              if (back.restored.length) push(`Đã khôi phục ${back.restored.length} asset.`);
              if (back.errors.length) say(errLine(back.errors), true);
            }),
          },
        });
      }
      if (r.errors.length) say(errLine(r.errors), true);
    });
  };

  // --- Tải lên ---
  const uploadTarget = folder || (kind !== "all" ? `assets/${kind}` : "");
  const uploadAccept = uploadTarget ? ACCEPT[kindOfPath(uploadTarget) || "bg"] : ACCEPT_ALL;

  const runUpload = (files: File[], target: string) => {
    const rows = files.map((f, i) => ({ id: Date.now() + i, name: f.name, pct: 0, status: "up" as const, error: "" }));
    setUploads((u) => [...u.filter((x) => x.status === "up"), ...rows]);
    const patch = (id: number, p: Partial<UploadRow>) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, ...p } : x)));
    void act(async () => {
      let ok = 0;
      for (const [i, f] of files.entries()) {
        try {
          await uploadAsset(`${target}/${f.name}`, f, (pct) => patch(rows[i].id, { pct }));
          patch(rows[i].id, { pct: 100, status: "ok" });
          ok += 1;
        } catch (e) {
          patch(rows[i].id, { status: "bad", error: (e as Error).message });
        }
      }
      if (ok) push(`Đã tải lên ${ok}/${files.length} file vào ${target}.`);
      if (ok < files.length) say(`${files.length - ok} file tải lên lỗi — xem danh sách bên dưới.`, true);
      window.setTimeout(() => setUploads((u) => u.filter((x) => x.status !== "ok")), 6000);
    });
  };

  const startUpload = (list: FileList | File[] | null) => {
    const files = list ? [...list] : [];
    if (files.length === 0) return;
    if (!uploadTarget) {
      setPendingFiles(files); // chưa biết lưu vào đâu → hỏi thư mục
      setPicking("upload");
      return;
    }
    runUpload(files, uploadTarget);
  };

  // --- Phím tắt ---
  const dialogOpen = picking !== "" || renameFor !== null || deleteFor !== null || trashOpen || dupOpen;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (dialogOpen || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && (t as HTMLInputElement).type !== "checkbox")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setPicked(new Set(shown.map((a) => a.path)));
      } else if (/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key) && shown.length) {
        e.preventDefault();
        const cur = shown.findIndex((a) => a.path === focus);
        const grid = document.querySelector(".as-grid");
        const cols = view === "grid" && grid ? Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(" ").length) : 1;
        const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" ? -cols : e.key === "ArrowDown" ? cols : 0;
        const next = e.key === "Home" ? 0 : e.key === "End" ? shown.length - 1 : Math.min(shown.length - 1, Math.max(0, (cur < 0 ? 0 : cur + step)));
        const a = shown[next];
        setFocus(a.path);
        setAnchor((x) => (e.shiftKey ? x || a.path : a.path));
        if (e.shiftKey) selectRange(a.path);
        else setPicked(new Set([a.path]));
        window.requestAnimationFrame(() => document.querySelector(".as-grid li.focus, tr.focus")?.scrollIntoView({ block: "nearest" }));
      } else if (e.key === " " && detail) {
        e.preventDefault();
        toggleOne(detail.path);
      } else if (e.key === "Enter" && detail) {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "Escape") setPicked(new Set());
      else if (e.key === "Delete" && pickedList.length && !blocked.length) setDeleteFor(pickedList);
      else if (e.key === "F2" && detail && !detail.used.length) {
        e.preventDefault();
        setRenameFor(detail);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, shown, pickedList, blocked.length, detail, focus, view, anchor]);

  // --- Kéo thả ---
  const hasType = (e: React.DragEvent, type: string) => [...e.dataTransfer.types].includes(type);
  const onDragStartItem = (a: LibraryAsset, e: React.DragEvent) => {
    const paths = picked.has(a.path) ? [...picked] : [a.path];
    if (!picked.has(a.path)) setPicked(new Set([a.path]));
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(paths));
    e.dataTransfer.effectAllowed = "move";
  };
  const onDropFolder = (to: string, e: React.DragEvent) => {
    e.preventDefault();
    setDropTarget("");
    try {
      const paths = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as string[];
      if (paths.length) void doMove(to, paths);
    } catch {
      /* không phải kéo asset */
    }
  };

  const used = (a: LibraryAsset) => a.used.length > 0;

  return (
    <div className="screen assets">
      <section className="card as-side">
        <h2 className="card-title">Loại</h2>
        <ul className="as-kinds">
          {(["all", ...KINDS] as const).map((k) => (
            <li key={k}>
              <button type="button" className={kind === k ? "on" : ""} onClick={() => { setKind(k); setFolder(""); }}>
                <span>{k === "all" ? "Tất cả" : KIND_LABEL[k]}</span><span className="muted small">{counts[k] ?? 0} · {fmtSize(kindSize[k] ?? 0)}</span>
              </button>
            </li>
          ))}
        </ul>
        <h2 className="card-title">Thư mục</h2>
        <ul className="as-kinds as-tree">
          <li><button type="button" className={folder === "" ? "on" : ""} onClick={() => setFolder("")}><span>Mọi thư mục</span></button></li>
          {tree.map((f) => {
            const open = !collapsed.has(f.path);
            return (
              <li key={f.path} style={{ paddingLeft: (f.depth - 1) * 14 }}>
                <span className="as-tree-row">
                  {f.hasChild ? (
                    <button type="button" className="as-twisty" aria-label={open ? "Thu gọn" : "Mở rộng"} aria-expanded={open}
                      onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n; })}>
                      {open ? "▾" : "▸"}
                    </button>
                  ) : <span className="as-twisty" />}
                  <button type="button" className={`${folder === f.path ? "on" : ""} ${dropTarget === f.path ? "drop" : ""}`}
                    onClick={() => setFolder(f.path)}
                    onDragOver={(e) => { if (hasType(e, DRAG_TYPE)) { e.preventDefault(); setDropTarget(f.path); } }}
                    onDragLeave={() => setDropTarget((t) => (t === f.path ? "" : t))}
                    onDrop={(e) => onDropFolder(f.path, e)}>
                    <span className="as-path">📁 {f.name}</span><span className="muted small">{f.total}</span>
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="pad as-side-foot">
          <button type="button" className="pill" onClick={() => setPicking("browse")}>Quản lý thư mục…</button>
          <button type="button" className="pill" disabled={unusedList.length === 0 || busy} onClick={() => setDeleteFor(unusedList)}
            title="Chọn mọi asset chưa được dự án nào dùng (theo loại đang lọc) để xoá vào thùng rác">
            🧹 Dọn chưa dùng{unusedList.length ? ` (${unusedList.length} · ${fmtSize(unusedSize)})` : ""}
          </button>
          <button type="button" className="pill" onClick={() => setDupOpen(true)}>⧉ File trùng lặp…</button>
          <button type="button" className="pill" onClick={() => setTrashOpen(true)}>🗑 Thùng rác{trashCount ? ` (${trashCount})` : ""}</button>
        </div>
      </section>

      <section className="card as-main"
        onDragOver={(e) => { if (hasType(e, "Files")) { e.preventDefault(); setFileDrag(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileDrag(false); }}
        onDrop={(e) => { if (hasType(e, "Files")) { e.preventDefault(); setFileDrag(false); startUpload(e.dataTransfer.files); } }}>
        {fileDrag && (
          <div className="as-dropzone" aria-hidden="true">
            Thả file để tải lên {uploadTarget ? <b>{uploadTarget}/</b> : "(sẽ hỏi thư mục)"}
          </div>
        )}
        <div className="card-head wrap">
          <input className="as-search" type="search" placeholder="Tìm theo tên / đường dẫn…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm asset" />
          <label className="check"><input type="checkbox" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} /><span>Chưa dùng</span></label>
          <div className="grow" />
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sắp xếp">
            <option value="new">Mới nhất</option><option value="name">Tên A–Z</option><option value="size">Dung lượng</option>
          </select>
          <Seg<View> label="Kiểu xem" className="mini" value={view} onChange={setView}
            options={[{ value: "grid", label: "Lưới" }, { value: "list", label: "Danh sách" }]} />
          <button type="button" className="pill" aria-label="Làm mới" title="Làm mới danh sách" disabled={busy} onClick={() => void load()}>↻</button>
          <input ref={fileRef} type="file" multiple hidden accept={uploadAccept}
            onChange={(e) => { startUpload(e.target.files); e.target.value = ""; }} />
          <button type="button" className="primary" disabled={busy}
            title={uploadTarget ? `Tải lên ${uploadTarget}/ (hoặc kéo file thả vào đây)` : "Tải lên — sẽ hỏi thư mục (hoặc kéo file thả vào đây)"}
            onClick={() => fileRef.current?.click()}>⬆ Tải lên</button>
        </div>

        {uploads.length > 0 && (
          <ul className="as-uploads" aria-label="Tiến độ tải lên">
            {uploads.map((u) => (
              <li key={u.id} className={u.status}>
                <span className="as-up-name">{u.name}</span>
                {u.status === "bad" ? <span className="tt-err small">{u.error}</span>
                  : <progress value={u.pct} max={100} aria-label={`Tải ${u.name}`} />}
                <span className="muted small">{u.status === "ok" ? "xong" : u.status === "bad" ? "lỗi" : `${u.pct}%`}</span>
                {u.status === "bad" && <button type="button" className="icon" aria-label="Bỏ qua" onClick={() => setUploads((x) => x.filter((r) => r.id !== u.id))}>✕</button>}
              </li>
            ))}
          </ul>
        )}

        <div className="as-bulk" role="status">
          <label className="check" title="Chọn / bỏ chọn tất cả asset đang lọc (Ctrl+A)">
            <input type="checkbox" checked={allShownPicked} disabled={shown.length === 0}
              onChange={() => setPicked(allShownPicked ? new Set() : new Set(shown.map((a) => a.path)))} />
            <span>{picked.size ? `Đã chọn ${picked.size}` : `Chọn tất cả (${shown.length})`}</span>
          </label>
          {picked.size > 0 && (
            <>
              <button type="button" className="pill sm" disabled={busy || blocked.length > 0} onClick={() => setPicking("move")}
                title={blocked.length ? "Có asset đang được dự án dùng" : "Chuyển sang thư mục khác (cùng loại) — hoặc kéo thả vào cột thư mục"}>Chuyển thư mục…</button>
              <button type="button" className="pill sm" disabled={busy || picked.size !== 1 || blocked.length > 0} onClick={() => setRenameFor(pickedList[0])}>Đổi tên (F2)</button>
              <button type="button" className="pill sm danger" disabled={busy || blocked.length > 0}
                title={blocked.length ? `${blocked.length} asset đang được dự án dùng — không xoá được` : "Xoá vào thùng rác (Delete)"}
                onClick={() => setDeleteFor(pickedList)}>Xoá</button>
              {blocked.length > 0 && <span className="small tt-err">{blocked.length} asset đang được dùng nên bị khoá.</span>}
              <div className="grow" />
              <button type="button" className="pill sm" onClick={() => setPicked(new Set())}>Bỏ chọn (Esc)</button>
            </>
          )}
        </div>
        {loadError && <div className="pad"><ErrorBox message={loadError} onRetry={() => void load()} /></div>}

        {!loaded ? (
          <ul className="as-grid" aria-busy="true" aria-label="Đang tải">
            {Array.from({ length: 8 }, (_, i) => (<li key={i} className="as-skel"><div /><span /><span /></li>))}
          </ul>
        ) : shown.length === 0 ? (
          <div className="as-empty pad">
            <p className="muted">{items.length === 0 ? "Chưa có asset nào." : "Không có asset nào khớp bộ lọc."}</p>
            {items.length === 0
              ? <p className="muted small">Kéo file vào đây để tải lên, hoặc dùng màn <a href="#/tiktok">Tải TikTok</a>.</p>
              : <button type="button" className="pill" onClick={() => { setQ(""); setUnusedOnly(false); setFolder(""); setKind("all"); }}>Xoá bộ lọc</button>}
          </div>
        ) : view === "grid" ? (
          <ul className="as-grid">
            {shown.map((a) => (
              <li key={a.path} draggable onDragStart={(e) => onDragStartItem(a, e)}
                className={`${picked.has(a.path) ? "sel" : ""} ${focus === a.path ? "focus" : ""}`}>
                <input type="checkbox" aria-label={`Chọn ${base(a.path)}`} checked={picked.has(a.path)} onChange={() => undefined}
                  onClick={(e) => { e.stopPropagation(); clickBox(a, e.shiftKey); }} />
                <button type="button" className="as-card" onClick={(e) => clickItem(a, e)}>
                  <LazyThumb key={a.path} a={a} />
                  <span className="as-name" title={a.path}>{base(a.path)}</span>
                  <span className="muted small">{fmtSize(a.size)} · {used(a) ? `dùng ở ${a.used.length} dự án` : "chưa dùng"}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th className="check-col" /><th>Tên</th><th>Loại</th><th>Thư mục</th><th>Dung lượng</th><th>Thời lượng</th><th>Đang dùng</th></tr></thead>
              <tbody>
                {shown.map((a) => (
                  <tr key={a.path} draggable onDragStart={(e) => onDragStartItem(a, e)}
                    className={`${focus === a.path ? "focus" : ""} ${picked.has(a.path) ? "sel" : ""}`} onClick={(e) => clickItem(a, e)}>
                    <td className="check-col"><input type="checkbox" aria-label={`Chọn ${base(a.path)}`} checked={picked.has(a.path)} onChange={() => undefined}
                      onClick={(e) => { e.stopPropagation(); clickBox(a, e.shiftKey); }} /></td>
                    <td className="strong">{KIND_ICON[a.kind]} {base(a.path)}</td>
                    <td>{KIND_LABEL[a.kind]}</td>
                    <td className="muted small">{dirOf(a.path)}</td>
                    <td>{fmtSize(a.size)}</td>
                    <td>{fmtDur(a.dur)}</td>
                    <td>{used(a) ? a.used.join(", ") : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small pad">{shown.length} / {items.length} asset · click chọn, Ctrl/⌘ thêm, Shift chọn dải, ←↑↓→ di chuyển, Space chọn, Enter xem trước, kéo thẻ vào cột thư mục để chuyển</p>
      </section>

      <aside className="card pad as-detail" aria-label="Chi tiết asset">
        {detail ? (
          <>
            {playing && isVideo(detail.path) ? <video className="as-player" src={`/${detail.path}`} controls autoPlay muted playsInline />
              : playing && isAudio(detail.path) ? <audio className="as-player" src={`/${detail.path}`} controls autoPlay />
                : playing && isImage(detail.path) ? <img className="as-player" src={`/${detail.path}`} alt={base(detail.path)} />
                  : <LazyThumb key={detail.path} a={detail} />}
            <h3 className="as-name" title={detail.path}>{base(detail.path)}</h3>
            <dl className="as-meta">
              <dt>Đường dẫn</dt><dd>{detail.path}</dd>
              <dt>Loại</dt><dd>{KIND_LABEL[detail.kind]}</dd>
              <dt>Dung lượng</dt><dd>{fmtSize(detail.size)}</dd>
              <dt>Thời lượng</dt><dd>{fmtDur(detail.dur)}</dd>
              <dt>Sửa ngày</dt><dd>{detail.added}</dd>
              <dt>Đang dùng</dt>
              <dd>{used(detail)
                ? detail.used.map((p, i) => (<React.Fragment key={p}>{i > 0 && ", "}<a href={`#/video?project=${encodeURIComponent(p)}`}>{p}</a></React.Fragment>))
                : "Chưa dự án nào dùng"}</dd>
            </dl>
            <div className="as-actions">
              <button type="button" className="pill" onClick={() => setPlaying((p) => !p)}>{playing ? "■ Dừng" : "▶ Xem trước"}</button>
              <button type="button" className="pill" disabled={busy || used(detail)} onClick={() => setRenameFor(detail)}
                title={used(detail) ? "Đang được dự án dùng" : "Đổi tên (F2)"}>Đổi tên</button>
              <button type="button" className="pill" disabled={busy || used(detail)}
                onClick={() => { setPicked(new Set([detail.path])); setPicking("move"); }}
                title={used(detail) ? "Đang được dự án dùng" : "Chuyển thư mục"}>Chuyển…</button>
              <button type="button" className="pill danger" disabled={busy || used(detail)}
                title={used(detail) ? "Đang được dự án dùng" : "Xoá vào thùng rác"} onClick={() => setDeleteFor([detail])}>Xoá</button>
            </div>
            {playing && <p className="muted small">Xem trước đọc file từ remotion/public — asset mới có sau sync-public (tự chạy sau mỗi thao tác).</p>}
          </>
        ) : (
          <p className="muted small">Chọn một asset để xem chi tiết, xem trước và thao tác.</p>
        )}
      </aside>

      {picking !== "" && (
        <FolderModal
          title={picking === "move" ? "Chuyển tới thư mục" : picking === "upload" ? "Tải lên vào thư mục" : "Quản lý thư mục"}
          current={picking === "move" ? dirOf(pickedList[0]?.path ?? "") : folder || "assets"}
          onClose={() => { setPicking(""); setPendingFiles([]); void load(); }}
          onPick={(p) => {
            const mode = picking;
            setPicking("");
            if (mode === "move") void doMove(p, pickedList.map((a) => a.path));
            else if (mode === "upload") {
              runUpload(pendingFiles, p);
              setPendingFiles([]);
            } else {
              setFolder(p);
              void load();
            }
          }}
        />
      )}
      {renameFor && (
        <PromptDialog title="Đổi tên asset" label="Tên mới (đuôi file được giữ nguyên)" initial={base(renameFor.path)} confirmLabel="Đổi tên"
          hint="Chỉ gồm chữ, số, '-', '_', dấu cách / chấm ở giữa."
          onSubmit={(name) => doRename(renameFor, name)} onCancel={() => setRenameFor(null)} />
      )}
      {deleteFor && (
        <ConfirmDialog title={`Xoá ${deleteFor.length} asset (${fmtSize(deleteFor.reduce((n, a) => n + a.size, 0))})?`} danger confirmLabel="Xoá vào thùng rác"
          message="File được chuyển vào thùng rác, bạn có thể khôi phục (nút Hoàn tác hoặc Thùng rác)."
          lines={deleteFor.map((a) => a.path)} onConfirm={() => doDelete(deleteFor)} onCancel={() => setDeleteFor(null)} />
      )}
      {dupOpen && <DuplicatesModal onClose={() => setDupOpen(false)} onDelete={deletePaths} />}
      {trashOpen && (
        <TrashModal onClose={() => { setTrashOpen(false); void load(); }}
          onChanged={(msg, bad) => { say(msg, bad); void load(); }} />
      )}
      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </div>
  );
};
