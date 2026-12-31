import React, { useEffect, useRef, useState } from "react";
import { getPost } from "../../api/posts";
import type { PostComment } from "../../api/types";
import type { ImageRef, Segment, Timeline } from "../../../src/types";
import { sameComment } from "./draft";

/** Ảnh chọn để thêm: "Một lời đọc" = khối ảnh; "Đọc từng tin nhắn" = ảnh chat (OCR) */
type Pending = { image: ImageRef };

type Props = {
  draft: Timeline;
  postId: number | null;
  busy: boolean;
  onText: () => void;
  onImage: (image: ImageRef) => void;
  onChat: (file: string) => void;
  onComment: (c: PostComment) => void;
  upload: (file: File) => Promise<ImageRef | null>;
  onClose: () => void;
  onError: (msg: string) => void;
};

/** Bảng "+ Thêm" giữa hai khối (tab Đoạn & giọng) */
export const AddBlockMenu: React.FC<Props> = ({ draft, postId, busy, onText, onImage, onChat, onComment, upload, onClose, onError }) => {
  const [mode, setMode] = useState<"menu" | "post-img" | "comment">("menu");
  const [pending, setPending] = useState<Pending | null>(null);
  const [comments, setComments] = useState<PostComment[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Ảnh trong bài = ảnh của các đoạn bài đã có trong project (đã chép vào projects/<p>/images/)
  const postImages = draft.segments.filter((s) => s.kind === "post").flatMap((s) => s.images ?? []);

  useEffect(() => {
    if (mode !== "comment" || comments !== null || postId === null) return;
    getPost(postId)
      .then((p) => setComments(p.comments_list))
      .catch((e: Error) => {
        onError(`Không tải được comment của bài: ${e.message}`);
        setComments([]);
      });
  }, [mode, comments, postId, onError]);

  const inVideo = (c: PostComment) =>
    draft.segments.some(
      (s: Segment) => s.id === `+cmt_${c.id}` || (s.kind === "comment" && s.author === c.author && sameComment(s.override?.source ?? s.text, c.text)),
    );

  if (pending) {
    return (
      <div className="add-panel" role="group" aria-label="Cách dùng ảnh">
        <img className="add-thumb" src={`/${pending.image.file}`} alt="" />
        <button type="button" className="pill sm" disabled={busy} onClick={() => onImage(pending.image)}>Một lời đọc</button>
        <button type="button" className="pill sm" disabled={busy} onClick={() => onChat(pending.image.file)}
          title="Ảnh chụp tin nhắn: đọc từng bong bóng (OCR), lưu bản nháp trước">
          Đọc từng tin nhắn
        </button>
        <button type="button" className="link small" onClick={() => setPending(null)}>Chọn ảnh khác</button>
      </div>
    );
  }

  return (
    <div className="add-panel" role="group" aria-label="Thêm khối">
      {mode === "menu" && (
        <>
          <button type="button" className="pill sm" disabled={busy} onClick={onText}>✍️ Lời tự viết</button>
          <button type="button" className="pill sm" disabled={busy || postImages.length === 0}
            title={postImages.length ? "" : "Bài không có ảnh"} onClick={() => setMode("post-img")}>🖼 Ảnh trong bài</button>
          <button type="button" className="pill sm" disabled={busy || uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? "Đang tải ảnh…" : "📁 Ảnh từ máy"}
          </button>
          <button type="button" className="pill sm" disabled={busy || postId === null}
            title={postId === null ? "Project không gắn bài trong kho" : ""} onClick={() => setMode("comment")}>💬 Comment khác của bài</button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              setUploading(true);
              void upload(f).then((im) => {
                setUploading(false);
                if (im) setPending({ image: im });
              });
            }}
          />
        </>
      )}
      {mode === "post-img" && (
        <div className="add-images">
          {postImages.map((im) => (
            <button key={im.file} type="button" className="add-img" onClick={() => setPending({ image: im })} title={`${im.width}×${im.height}`}>
              <img src={`/${im.file}`} alt="" />
            </button>
          ))}
        </div>
      )}
      {mode === "comment" && (
        <ul className="add-comments">
          {comments === null && <li className="muted small">Đang tải comment…</li>}
          {comments?.filter((c) => !inVideo(c)).map((c) => (
            <li key={c.id}>
              <button type="button" className="link" disabled={busy} onClick={() => onComment(c)}>
                <b>@{c.author}</b> <span className="muted small">♥ {c.likes}</span> — {c.text}
              </button>
            </li>
          ))}
          {comments && comments.every(inVideo) && <li className="muted small">Mọi comment của bài đã có trong video.</li>}
        </ul>
      )}
      <button type="button" className="link small" onClick={mode === "menu" ? onClose : () => setMode("menu")}>
        {mode === "menu" ? "Đóng" : "← Quay lại"}
      </button>
    </div>
  );
};
