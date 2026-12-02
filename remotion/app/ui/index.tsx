import React from "react";

export type Tone = "ok" | "warn" | "bad" | "run" | "off";

export const TONE_COLOR: Record<Tone, string> = {
  ok: "#16a34a",
  warn: "#d97706",
  bad: "#dc2626",
  run: "#0a0a0a",
  off: "#a3a3a3",
};

export { fmtAgo, fmtNum, fmtTime } from "./format";

export const Switch: React.FC<{ on: boolean; onChange: (on: boolean) => void; label: string }> = ({
  on,
  onChange,
  label,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    className="switch"
    onClick={() => onChange(!on)}
  >
    <span className={`track ${on ? "on" : ""}`} aria-hidden="true">
      <span className="knob" />
    </span>
  </button>
);

export const Dot: React.FC<{ tone: Tone }> = ({ tone }) => (
  <span aria-hidden="true" className="dot" style={{ background: TONE_COLOR[tone] }} />
);

export const Seg = <T extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) => (
  <div role="radiogroup" aria-label={label} className={`seg ${className}`}>
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        role="radio"
        aria-checked={o.value === value}
        data-value={o.value}
        className={o.value === value ? "on" : ""}
        onClick={() => onChange(o.value)}
      >
        {o.label}
      </button>
    ))}
  </div>
);

export const Field: React.FC<{
  label: string;
  children: React.ReactNode;
  id?: string;
  wide?: boolean;
}> = ({ label, children, id, wide }) => (
  <div className={`field ${wide ? "wide" : ""}`}>
    <label htmlFor={id}>{label}</label>
    {children}
  </div>
);

export const StatusDot: React.FC<{ tone: Tone; children: React.ReactNode }> = ({ tone, children }) => (
  <span className="status">
    <Dot tone={tone} />
    {children}
  </span>
);

/** Hộp lỗi tải dữ liệu + nút thử lại */
export const ErrorBox: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="error-box" role="alert">
    <span>{message}</span>
    {onRetry && (
      <button type="button" className="pill sm" onClick={onRetry}>
        Thử lại
      </button>
    )}
  </div>
);

/** Phân trang: Trước · 1 2 … · Sau (rút gọn khi nhiều trang) */
export const Pager: React.FC<{ page: number; pages: number; onPage: (p: number) => void }> = ({ page, pages, onPage }) => {
  const nums: (number | "…")[] = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) nums.push(n);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  return (
    <nav aria-label="Phân trang" className="pager">
      <button type="button" className="page-btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>Trước</button>
      {nums.map((n, i) =>
        n === "…" ? (
          <span key={`gap${i}`} className="muted" aria-hidden="true">…</span>
        ) : (
          <button key={n} type="button" className={`page-btn num-btn ${n === page ? "on" : ""}`}
            aria-current={n === page ? "page" : undefined} onClick={() => onPage(n)}>
            {n}
          </button>
        ),
      )}
      <button type="button" className="page-btn" disabled={page >= pages} onClick={() => onPage(page + 1)}>Sau</button>
    </nav>
  );
};

