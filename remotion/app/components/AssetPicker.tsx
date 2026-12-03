import React, { useEffect, useMemo, useRef, useState } from "react";
import { listLibrary } from "../api/assetlib";
import type { AssetKind, LibraryAsset } from "../api/assetlib";
import { base, dirOf, fmtSize, isAudio, KIND_LABEL, LazyThumb } from "./AssetThumb";

/**
 * Hộp chọn một asset (lưới có thumbnail + tìm kiếm) dùng ở màn Cấu hình video.
 * `value` = đường dẫn đang chọn; `allowNone` thêm nút "Không dùng". Bấm đúp / Enter để chọn nhanh.
 */
export const AssetPicker: React.FC<{
  kind: AssetKind;
  value: string;
  allowNone?: boolean;
  noneLabel?: string;
  onPick: (path: string) => void; // "" = không dùng
  onClose: () => void;
}> = ({ kind, value, allowNone, noneLabel = "Không dùng", onPick, onClose }) => {
  const [items, setItems] = useState<LibraryAsset[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(value);
  const [playing, setPlaying] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listLibrary()
      .then((l) => setItems(l.items.filter((a) => a.kind === kind)))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoaded(true));
    dialogRef.current?.focus();
  }, [kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return items.filter((a) => !k || a.path.toLowerCase().includes(k)).sort((a, b) => a.path.localeCompare(b.path));
  }, [items, q]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide-modal" role="dialog" aria-modal="true" aria-label={`Chọn ${KIND_LABEL[kind]}`} ref={dialogRef} tabIndex={-1}>
        <div className="modal-head">
          <strong>Chọn {KIND_LABEL[kind].toLowerCase()}</strong>
          <button type="button" className="icon" aria-label="Đóng" onClick={onClose}>✕</button>
        </div>
        <div className="picker-bar">
          <input type="search" autoFocus placeholder="Tìm theo tên / thư mục…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm asset" />
          {allowNone && <button type="button" className="pill" onClick={() => onPick("")}>{noneLabel}</button>}
        </div>
        {error && <p className="tt-err" role="alert">{error}</p>}
        {!loaded ? (
          <p className="muted small">Đang tải…</p>
        ) : shown.length === 0 ? (
          <p className="muted small">{items.length === 0 ? `Chưa có asset ${KIND_LABEL[kind].toLowerCase()} — thêm ở màn Tài nguyên.` : "Không khớp tìm kiếm."}</p>
        ) : (
          <ul className="as-grid picker-grid" role="listbox" aria-label="Asset">
            {shown.map((a) => (
              <li key={a.path} role="option" aria-selected={sel === a.path} className={sel === a.path ? "sel" : ""}>
                <button type="button" className="as-card" onClick={() => setSel(a.path)} onDoubleClick={() => onPick(a.path)}
                  onKeyDown={(e) => e.key === "Enter" && onPick(a.path)}>
                  <LazyThumb a={a} />
                  <span className="as-name" title={a.path}>{base(a.path)}</span>
                  <span className="muted small">{fmtSize(a.size)}{dirOf(a.path).split("/").length > 2 ? ` · ${dirOf(a.path).replace("assets/", "")}` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="modal-foot">
          {sel && isAudio(sel) && (
            playing === sel ? <audio src={`/${sel}`} controls autoPlay onEnded={() => setPlaying("")} /> :
              <button type="button" className="pill sm" onClick={() => setPlaying(sel)}>▶ Nghe thử</button>
          )}
          <span className="muted small grow">{sel ? base(sel) : "Chưa chọn"}</span>
          <button type="button" className="pill" onClick={onClose}>Huỷ</button>
          <button type="button" className="primary" disabled={!sel} onClick={() => onPick(sel)}>Chọn</button>
        </div>
      </div>
    </div>
  );
};
