import React, { useCallback, useEffect, useState } from "react";
import { listTrash, purgeTrash, restoreTrash } from "../api/assetlib";
import type { TrashItem } from "../api/assetlib";
import { ConfirmDialog } from "./Dialogs";

const fmtSize = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const fmtStamp = (s: string) => `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)} ${s.slice(9, 11)}:${s.slice(11, 13)}`;

/** Thùng rác asset (data/trash): khôi phục về đường dẫn cũ hoặc xoá hẳn. */
export const TrashModal: React.FC<{
  onClose: () => void;
  onChanged: (msg: string, bad?: boolean) => void; // báo lại màn cha để tải lại danh sách + hiện toast
}> = ({ onClose, onChanged }) => {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems((await listTrash()).items);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !confirmPurge && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, confirmPurge]);

  const ids = [...picked];
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      const msg = await fn();
      setPicked(new Set());
      onChanged(msg);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      await load();
    }
  };

  const restore = () =>
    run(async () => {
      const r = await restoreTrash(ids);
      const bad = r.errors.slice(0, 2).map((x) => x.error).join("; ");
      if (bad) setError(bad);
      return `Đã khôi phục ${r.restored.length} asset.${bad ? ` Lỗi: ${bad}` : ""}`;
    });

  const purge = () => {
    setConfirmPurge(false);
    return run(async () => `Đã xoá hẳn ${(await purgeTrash(ids)).purged.length} file khỏi thùng rác.`);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Thùng rác asset">
        <div className="modal-head">
          <strong>Thùng rác ({items.length})</strong>
          <button type="button" className="icon" aria-label="Đóng" onClick={onClose}>✕</button>
        </div>
        <ul className="folder-list" aria-label="File trong thùng rác">
          {!loaded && <li className="muted small" style={{ padding: 8 }}>Đang tải…</li>}
          {loaded && items.length === 0 && <li className="muted small" style={{ padding: 8 }}>Thùng rác trống.</li>}
          {items.map((it) => (
            <li key={it.id} className={picked.has(it.id) ? "on" : ""}>
              <label className="trash-row">
                <input type="checkbox" checked={picked.has(it.id)} onChange={() => toggle(it.id)} />
                <span className="trash-name">
                  <span className="strong">{it.path.split("/").pop()}</span>
                  <span className="muted small">{it.path.split("/").slice(0, -1).join("/")} · {fmtSize(it.size)} · xoá {fmtStamp(it.deleted)}</span>
                  {it.exists && <span className="tt-err small">Đường dẫn cũ đã có file khác — không khôi phục được cho đến khi đổi tên / chuyển file đó</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {error && <p className="tt-err" role="alert">{error}</p>}
        <div className="modal-foot">
          <span className="muted small grow">{picked.size ? `Đã chọn ${picked.size}` : "Tick file để khôi phục hoặc xoá hẳn"}</span>
          <button type="button" className="pill" disabled={busy || ids.length === 0} onClick={() => void restore()}>Khôi phục</button>
          <button type="button" className="pill danger" disabled={busy || ids.length === 0} onClick={() => setConfirmPurge(true)}>Xoá hẳn</button>
        </div>
      </div>
      {confirmPurge && (
        <ConfirmDialog title="Xoá hẳn khỏi thùng rác?" danger confirmLabel="Xoá hẳn"
          message="Không thể khôi phục sau bước này."
          lines={items.filter((i) => picked.has(i.id)).map((i) => i.path)}
          onConfirm={() => void purge()} onCancel={() => setConfirmPurge(false)} />
      )}
    </div>
  );
};
