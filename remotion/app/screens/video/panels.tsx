import React, { useCallback, useState } from "react";

export type Panel = "bin" | "player" | "config" | "timeline";
type Folded = Record<Panel, boolean>;

const KEY = "video.folded"; // nhớ khung đang thu gọn giữa các lần mở trang
const NONE: Folded = { bin: false, player: false, config: false, timeline: false };
const RAIL = "40px";

function load(): Folded {
  try {
    return { ...NONE, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Folded>) };
  } catch {
    return NONE;
  }
}

/** Khung nào của màn Cấu hình video đang thu gọn + kích thước lưới tương ứng (khung còn mở nhận phần trống). */
export function usePanels(logOpen: boolean) {
  const [folded, setFolded] = useState<Folded>(load);

  const fold = useCallback((panel: Panel, on: boolean) => {
    setFolded((f) => {
      if (f[panel] === on) return f;
      const next = { ...f, [panel]: on };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // chế độ riêng tư / hết chỗ: chỉ mất việc nhớ trạng thái
      }
      return next;
    });
  }, []);

  const vars: Record<string, string> = {};
  if (folded.player) vars["--w-player"] = RAIL;
  if (folded.config) vars["--w-config"] = RAIL;
  else if (folded.player) vars["--w-config"] = "minmax(0, 1fr)";
  if (folded.bin) vars["--w-bin"] = RAIL;
  else if (folded.player && folded.config) vars["--w-bin"] = "minmax(0, 1fr)";
  // Log trượt lên trong ô timeline nên khi mở log vẫn cần đủ chiều cao
  if (folded.timeline && !logOpen) vars["--h-tl"] = RAIL;

  return { folded, fold, gridVars: vars as React.CSSProperties };
}

/** Thanh hẹp hiện thay cho khung đã thu gọn */
export const Rail: React.FC<{ label: string; flat?: boolean; onOpen: () => void }> = ({ label, flat = false, onOpen }) => (
  <button type="button" className={`rail ${flat ? "flat" : "side"}`} aria-label={`Mở ${label}`} title={`Mở ${label}`} onClick={onOpen}>
    <span aria-hidden="true">{flat ? "▴" : "▸"}</span> {label}
  </button>
);
