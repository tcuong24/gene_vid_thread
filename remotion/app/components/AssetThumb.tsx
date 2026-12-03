import React, { useEffect, useRef, useState } from "react";
import type { AssetKind, LibraryAsset } from "../api/assetlib";

// Tiện ích hiển thị asset dùng chung (màn Tài nguyên, hộp chọn asset, hộp file trùng)
export const KINDS: AssetKind[] = ["bg", "meme", "music", "sfx"];
export const KIND_LABEL: Record<AssetKind, string> = { bg: "Video nền", meme: "Meme / clip", music: "Nhạc nền", sfx: "Hiệu ứng" };
export const KIND_ICON: Record<AssetKind, string> = { bg: "🎬", meme: "🖼️", music: "🎵", sfx: "🔔" };

export const fmtSize = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
export const fmtDur = (s: number | null) =>
  s === null ? "—" : s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `0:${String(s).padStart(2, "0")}`;
export const base = (p: string) => p.split("/").pop() ?? p;
export const dirOf = (p: string) => p.split("/").slice(0, -1).join("/");
export const isVideo = (p: string) => /\.(mp4|webm|mov)$/i.test(p);
export const isImage = (p: string) => /\.(gif|png|jpe?g|webp)$/i.test(p);
export const isAudio = (p: string) => /\.(mp3|wav|m4a|ogg)$/i.test(p);

/** Thumbnail thật (ảnh / frame đầu video), chỉ nạp khi cuộn tới; lỗi (file chưa sync-public) → icon theo loại. */
export const LazyThumb: React.FC<{ a: Pick<LibraryAsset, "path" | "kind" | "dur"> }> = ({ a }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setVisible(true);
        io.disconnect();
      }
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const src = `/${a.path}`;
  const media = visible && !failed;
  return (
    <div ref={ref} className={`as-thumb ${a.kind}`} aria-hidden="true">
      {media && isImage(a.path) && <img className="as-media" src={src} alt="" loading="lazy" onError={() => setFailed(true)} />}
      {media && isVideo(a.path) && (
        <video className="as-media" src={`${src}#t=0.1`} muted preload="metadata" playsInline onError={() => setFailed(true)} />
      )}
      {!(media && (isImage(a.path) || isVideo(a.path))) && <span>{KIND_ICON[a.kind]}</span>}
      {a.dur !== null && <em>{fmtDur(a.dur)}</em>}
    </div>
  );
};
