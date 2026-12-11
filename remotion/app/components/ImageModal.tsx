import React, { useCallback, useEffect, useRef } from "react";
import type { PostMedia } from "../api/types";

/** Xem ảnh lớn ngay trong app. Esc / bấm nền / ✕ để đóng; nhiều ảnh thì ‹ › hoặc phím mũi tên. */
export const ImageModal: React.FC<{
  images: PostMedia[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}> = ({ images, index, onIndex, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const many = images.length > 1;
  const move = useCallback((step: number) => onIndex((index + step + images.length) % images.length), [images.length, index, onIndex]);

  // Mở thì focus vào hộp, đóng thì trả focus về ảnh vừa bấm
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => before?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (many && e.key === "ArrowLeft") move(-1);
      else if (many && e.key === "ArrowRight") move(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [many, move, onClose]);

  const image = images[index];
  if (!image) return null;
  return (
    <div className="modal-backdrop img-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="img-modal" role="dialog" aria-modal="true" aria-label={many ? `Ảnh ${index + 1} / ${images.length}` : "Ảnh"} ref={ref} tabIndex={-1}>
        <img src={image.url} alt="" width={image.width || undefined} height={image.height || undefined} />
        <button type="button" className="img-btn img-close" aria-label="Đóng" onClick={onClose}>✕</button>
        {many && (
          <>
            <button type="button" className="img-btn img-prev" aria-label="Ảnh trước" onClick={() => move(-1)}>‹</button>
            <button type="button" className="img-btn img-next" aria-label="Ảnh sau" onClick={() => move(1)}>›</button>
            <span className="img-count">{index + 1} / {images.length}</span>
          </>
        )}
      </div>
    </div>
  );
};
