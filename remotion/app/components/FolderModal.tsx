import React, { useCallback, useEffect, useRef, useState } from "react";
import { editTikTokFolder, listTikTokFolders } from "../api/tiktok";
import type { FolderInfo } from "../api/tiktok";

/**
 * Modal chọn thư mục lưu trong assets/: xem cây thư mục, thêm thư mục con, đổi tên / xoá thư mục RỖNG.
 * (Thư mục có file không đổi tên / xoá được — dự án có thể đang tham chiếu theo đường dẫn.)
 */
export const FolderModal: React.FC<{
  current: string;
  title?: string;
  onPick: (path: string) => void;
  onClose: () => void;
}> = ({ current, title = "Chọn thư mục lưu", onPick, onClose }) => {
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [selected, setSelected] = useState(current);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameTo, setRenameTo] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setFolders((await listTikTokFolders()).folders);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    dialogRef.current?.focus();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const edit = async (body: Parameters<typeof editTikTokFolder>[0], then?: (path: string) => void) => {
    setBusy(true);
    try {
      const r = await editTikTokFolder(body);
      setFolders(r.folders);
      setError("");
      then?.(r.path);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const parent = selected && folders.some((f) => f.path === selected) ? selected : "assets";
  const create = () => {
    const name = newName.trim();
    if (!name) return;
    void edit({ action: "create", path: `${parent}/${name}` }, (p) => {
      setNewName("");
      setSelected(p);
    });
  };

  const submitRename = (f: FolderInfo) => {
    const name = renameTo.trim();
    if (!name || name === f.name) {
      setRenaming(null);
      return;
    }
    void edit({ action: "rename", path: f.path, name }, (p) => {
      setRenaming(null);
      if (selected === f.path) setSelected(p);
    });
  };

  const remove = (f: FolderInfo) => {
    if (!window.confirm(`Xoá thư mục rỗng ${f.path}?`)) return;
    void edit({ action: "delete", path: f.path }, () => {
      if (selected === f.path) setSelected("");
    });
  };

  const canPick = folders.some((f) => f.path === selected);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={dialogRef} tabIndex={-1}>
        <div className="modal-head">
          <strong>{title}</strong>
          <button type="button" className="icon" aria-label="Đóng" onClick={onClose}>✕</button>
        </div>

        <ul className="folder-list" role="listbox" aria-label="Thư mục trong assets/">
          {folders.map((f) => {
            const locked = f.protected ? "Thư mục gốc được bảo vệ" : f.files > 0 ? "Có file bên trong — chỉ sửa được thư mục rỗng" : "";
            return (
              <li key={f.path} role="option" aria-selected={f.path === selected}
                className={f.path === selected ? "on" : ""} style={{ paddingLeft: 8 + (f.depth - 1) * 18 }}>
                {renaming === f.path ? (
                  <input className="folder-rename" autoFocus value={renameTo} onChange={(e) => setRenameTo(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") submitRename(f);
                      if (e.key === "Escape") { e.stopPropagation(); setRenaming(null); }
                    }}
                    onBlur={() => setRenaming(null)} />
                ) : (
                  <button type="button" className="folder-name" onClick={() => setSelected(f.path)}
                    onDoubleClick={() => onPick(f.path)}>
                    <span aria-hidden="true">{f.protected ? "🔒" : "📁"}</span> {f.name}
                    <span className="muted small"> · {f.files} file</span>
                  </button>
                )}
                <span className="folder-actions">
                  <button type="button" className="pill sm" disabled={busy || Boolean(locked)} title={locked || "Đổi tên"}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { setRenaming(f.path); setRenameTo(f.name); }}>Đổi tên</button>
                  <button type="button" className="pill sm danger-text" disabled={busy || Boolean(locked)} title={locked || "Xoá"}
                    onClick={() => remove(f)}>Xoá</button>
                </span>
              </li>
            );
          })}
          {folders.length === 0 && !error && <li className="muted small" style={{ padding: 8 }}>Chưa có thư mục nào trong assets/.</li>}
        </ul>

        <div className="folder-new">
          <input value={newName} placeholder={`Thư mục mới trong ${parent}/`} onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()} aria-label="Tên thư mục mới" />
          <button type="button" className="pill" disabled={busy || !newName.trim()} onClick={create}>+ Thêm</button>
        </div>
        <p className="muted small">Nên tạo trong bg / meme / sfx / music để Remotion nhận đúng loại. Chỉ đổi tên / xoá được thư mục rỗng.</p>
        {error && <p className="tt-err" role="alert">{error}</p>}

        <div className="modal-foot">
          <span className="muted small grow">{canPick ? selected : "Chọn một thư mục"}</span>
          <button type="button" className="pill" onClick={onClose}>Huỷ</button>
          <button type="button" className="primary" disabled={!canPick} onClick={() => onPick(selected)}>Chọn thư mục này</button>
        </div>
      </div>
    </div>
  );
};
