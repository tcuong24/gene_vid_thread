import React, { useRef, useState } from "react";
import type { AssetLists } from "../../api/types";
import { baseName } from "./draft";

// Kiểu dữ liệu kéo thả từ Kho meme & SFX sang track của TimelineTracks
export const DRAG_MIME = "application/x-threads-asset";
export type MediaKind = "meme" | "sfx";
export type DragAsset = { kind: MediaKind; path: string };

type Props = { assets: AssetLists; busy: boolean; onClose?: () => void; onFold: () => void; onChatFile?: (file: File) => void };

/** Kho meme & SFX (cột trái màn Cấu hình video): kéo thả vào track Meme / SFX ở timeline */
export const MediaBin: React.FC<Props> = ({ assets, busy, onClose, onFold, onChatFile }) => {
  const [query, setQuery] = useState("");
  const [chatOver, setChatOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const match = (p: string) => baseName(p).toLowerCase().includes(query.trim().toLowerCase());

  const dragStart = (asset: DragAsset) => (e: React.DragEvent) => {
    e.dataTransfer.setData(DRAG_MIME, JSON.stringify(asset));
    e.dataTransfer.effectAllowed = "copy";
  };

  return (
    <>
      <div className="bin-head">
        <h2 id="bin">Kho meme &amp; SFX</h2>
        <button type="button" className="icon fold" aria-label="Thu gọn Kho meme & SFX" title="Thu gọn kho" onClick={onFold}>◂</button>
        {onClose && <button type="button" className="icon bin-close" aria-label="Đóng kho" onClick={onClose}>✕</button>}
      </div>
      {onChatFile && (
        <div
          role="button"
          tabIndex={0}
          aria-disabled={busy}
          className={`chat-drop ${chatOver ? "over" : ""} ${busy ? "off" : ""}`}
          title="Ảnh chụp tin nhắn Messenger / IG: máy đọc chữ, mỗi tin thành một đoạn có giọng (thêm vào cuối video)"
          onClick={() => !busy && fileRef.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !busy && fileRef.current?.click()}
          onDragOver={(e) => { if (Array.from(e.dataTransfer.types).includes("Files")) { e.preventDefault(); setChatOver(true); } }}
          onDragLeave={() => setChatOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setChatOver(false);
            const f = e.dataTransfer.files[0];
            if (f && !busy) onChatFile(f);
          }}
        >
          📷 Thả ảnh chat vào đây <span className="muted small">hoặc bấm để chọn · kéo thẳng vào danh sách đoạn để chọn chỗ chèn</span>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onChatFile(f); }} />
        </div>
      )}
      <input type="search" aria-label="Tìm asset" placeholder="Tìm…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="bin-scroll">
        <div className="bin-memes">
          {assets.meme.filter(match).map((p) => (
            <div key={p} className="bin-meme" draggable={!busy} onDragStart={dragStart({ kind: "meme", path: p })} title={`Kéo vào track Meme — ${p}`}>
              {/\.(gif|png|jpe?g|webp)$/i.test(p) && <img src={`/${p}`} alt="" loading="lazy" />}
              {/\.(mp4|webm|mov)$/i.test(p) && (
                // khung hình 0.5s làm ảnh nhỏ; rê chuột vào thì phát (tắt tiếng) để xem nhanh
                <video
                  src={`/${p}#t=0.5`} muted playsInline preload="metadata" loop
                  onMouseEnter={(e) => void e.currentTarget.play().catch(() => undefined)}
                  onMouseLeave={(e) => e.currentTarget.pause()}
                />
              )}
              <span>{baseName(p)}</span>
            </div>
          ))}
          {assets.meme.length === 0 && <p className="muted small bin-empty">Chưa có meme — bỏ file vào assets/meme/.</p>}
        </div>
        <ul className="bin-sfx">
          {assets.sfx.filter(match).map((p) => (
            <li key={p} draggable={!busy} onDragStart={dragStart({ kind: "sfx", path: p })} title={`Kéo vào track SFX — ${p}`}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg>
              {baseName(p)}
            </li>
          ))}
          {assets.sfx.length === 0 && <li className="muted small">Chưa có SFX — bỏ file vào assets/sfx/.</li>}
        </ul>
      </div>
    </>
  );
};
