import React, { useCallback, useEffect, useRef, useState } from "react";

/** Thông báo nổi: thành công tự tắt sau vài giây, lỗi giữ đến khi đóng. `action` = nút phụ (vd. Hoàn tác). */
export type Toast = {
  id: number;
  text: string;
  tone: "ok" | "bad";
  action?: { label: string; run: () => void };
};

type PushOpts = { tone?: "ok" | "bad"; action?: Toast["action"]; ms?: number };

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const push = useCallback(
    (text: string, opts: PushOpts = {}) => {
      const id = ++seq.current;
      const tone = opts.tone ?? "ok";
      setToasts((t) => [...t.slice(-3), { id, text, tone, action: opts.action }]);
      const ms = opts.ms ?? (tone === "bad" ? 0 : opts.action ? 8000 : 4500);
      if (ms > 0) timers.current.set(id, window.setTimeout(() => dismiss(id), ms));
      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => window.clearTimeout(t));
  }, []);

  return { toasts, push, dismiss };
}

export const ToastStack: React.FC<{ toasts: Toast[]; onDismiss: (id: number) => void }> = ({ toasts, onDismiss }) => (
  <div className="toast-stack" aria-live="polite">
    {toasts.map((t) => (
      <div key={t.id} className={`toast ${t.tone}`} role={t.tone === "bad" ? "alert" : "status"}>
        <span className="toast-text">{t.text}</span>
        {t.action && (
          <button type="button" className="pill sm" onClick={() => { t.action?.run(); onDismiss(t.id); }}>{t.action.label}</button>
        )}
        <button type="button" className="icon" aria-label="Đóng thông báo" onClick={() => onDismiss(t.id)}>✕</button>
      </div>
    ))}
  </div>
);
