import React, { useEffect, useMemo, useState } from "react";
import { listDuplicates } from "../api/assetlib";
import type { DuplicateGroup } from "../api/assetlib";
import { base, dirOf, fmtSize } from "./AssetThumb";

/** Mặc định giữ bản đang được dự án dùng, không có thì bản cũ nhất (ngày sửa nhỏ nhất, rồi theo tên). */
const defaultKeep = (g: DuplicateGroup): string =>
  (g.items.find((i) => i.used.length > 0) ?? [...g.items].sort((a, b) => a.added.localeCompare(b.added) || a.path.localeCompare(b.path))[0]).path;

/** Danh sách asset trùng nội dung: chọn bản giữ lại cho từng nhóm, xoá các bản còn lại (vào thùng rác). */
export const DuplicatesModal: React.FC<{
  onClose: () => void;
  onDelete: (paths: string[]) => void; // màn cha xoá + hiện toast Hoàn tác
}> = ({ onClose, onDelete }) => {
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [keep, setKeep] = useState<Record<number, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    listDuplicates()
      .then((r) => {
        setGroups(r.groups);
        setKeep(Object.fromEntries(r.groups.map((g, i) => [i, defaultKeep(g)])));
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Bản bị xoá = không phải bản giữ và không đang được dự án dùng (asset đang dùng luôn được giữ)
  const doomed = useMemo(
    () => groups.flatMap((g, i) => g.items.filter((it) => it.path !== keep[i] && it.used.length === 0)),
    [groups, keep],
  );
  const freed = useMemo(
    () => groups.reduce((sum, g, i) => sum + g.size * g.items.filter((it) => it.path !== keep[i] && it.used.length === 0).length, 0),
    [groups, keep],
  );

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide-modal" role="dialog" aria-modal="true" aria-label="File trùng lặp">
        <div className="modal-head">
          <strong>File trùng lặp ({groups.length} nhóm)</strong>
          <button type="button" className="icon" aria-label="Đóng" onClick={onClose}>✕</button>
        </div>
        <p className="muted small">Các file có nội dung giống hệt nhau (cùng mã băm). Chọn bản giữ lại; bản đang được dự án dùng luôn được giữ.</p>
        <div className="dup-list">
          {!loaded && <p className="muted small">Đang quét…</p>}
          {loaded && groups.length === 0 && !error && <p className="muted small">Không có file trùng lặp. 🎉</p>}
          {groups.map((g, gi) => (
            <fieldset key={g.items[0].path} className="dup-group">
              <legend className="small">{fmtSize(g.size)} × {g.items.length} bản</legend>
              {g.items.map((it) => {
                const protectedUse = it.used.length > 0;
                return (
                  <label key={it.path} className={`dup-row ${keep[gi] === it.path ? "keep" : ""}`}>
                    <input type="radio" name={`dup-${gi}`} checked={keep[gi] === it.path} onChange={() => setKeep((k) => ({ ...k, [gi]: it.path }))} />
                    <span className="trash-name">
                      <span className="strong">{base(it.path)}</span>
                      <span className="muted small">{dirOf(it.path)} · {it.added}{protectedUse ? ` · đang dùng ở ${it.used.join(", ")}` : ""}</span>
                    </span>
                    <span className="small">{keep[gi] === it.path ? "Giữ" : protectedUse ? "Giữ (đang dùng)" : "Xoá"}</span>
                  </label>
                );
              })}
            </fieldset>
          ))}
        </div>
        {error && <p className="tt-err" role="alert">{error}</p>}
        <div className="modal-foot">
          <span className="muted small grow">{doomed.length ? `Sẽ xoá ${doomed.length} file, giải phóng ${fmtSize(freed)}` : "Không có gì để xoá"}</span>
          <button type="button" className="pill" onClick={onClose}>Đóng</button>
          <button type="button" className="primary danger-fill" disabled={doomed.length === 0} onClick={() => onDelete(doomed.map((d) => d.path))}>
            Xoá bản trùng
          </button>
        </div>
      </div>
    </div>
  );
};
