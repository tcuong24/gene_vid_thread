import React, { useEffect, useRef, useState } from "react";

/** Khung modal dùng chung: Esc / bấm nền để đóng, tự focus vào hộp. */
const Shell: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal small-modal" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="modal-head">
          <strong>{title}</strong>
          <button type="button" className="icon" aria-label="Đóng" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
};

/** Hộp xác nhận (thay window.confirm). `lines` = danh sách chi tiết (vd. tên file sắp xoá). */
export const ConfirmDialog: React.FC<{
  title: string;
  message?: string;
  lines?: string[];
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ title, message, lines, confirmLabel, danger, onConfirm, onCancel }) => (
  <Shell title={title} onClose={onCancel}>
    {message && <p className="dlg-msg">{message}</p>}
    {lines && lines.length > 0 && (
      <ul className="dlg-lines">
        {lines.slice(0, 6).map((l) => (<li key={l} className="small">{l}</li>))}
        {lines.length > 6 && <li className="small muted">… và {lines.length - 6} mục nữa</li>}
      </ul>
    )}
    <div className="modal-foot">
      <div className="grow" />
      <button type="button" className="pill" onClick={onCancel}>Huỷ</button>
      <button type="button" className={danger ? "primary danger-fill" : "primary"} autoFocus onClick={onConfirm}>{confirmLabel}</button>
    </div>
  </Shell>
);

/** Hộp nhập một dòng (thay window.prompt). `onSubmit` trả về chuỗi đã trim, không rỗng. */
export const PromptDialog: React.FC<{
  title: string;
  label: string;
  initial: string;
  confirmLabel: string;
  hint?: string;
  /** cho bấm xác nhận khi chưa sửa giá trị gợi ý (vd. tên bản sao đề xuất sẵn) */
  allowUnchanged?: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}> = ({ title, label, initial, confirmLabel, hint, allowUnchanged, onSubmit, onCancel }) => {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length); // chọn phần tên, giữ nguyên đuôi
  }, [initial]);
  const ok = value.trim() !== "" && (allowUnchanged || value.trim() !== initial);
  return (
    <Shell title={title} onClose={onCancel}>
      <label className="dlg-label" htmlFor="dlg-input">{label}</label>
      <input id="dlg-input" ref={inputRef} value={value} onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && ok && onSubmit(value.trim())} />
      {hint && <p className="muted small">{hint}</p>}
      <div className="modal-foot">
        <div className="grow" />
        <button type="button" className="pill" onClick={onCancel}>Huỷ</button>
        <button type="button" className="primary" disabled={!ok} onClick={() => onSubmit(value.trim())}>{confirmLabel}</button>
      </div>
    </Shell>
  );
};
