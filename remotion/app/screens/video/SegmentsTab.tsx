import React, { useState } from "react";
import type { ChatPut } from "../../api/chats";
import type { ChatImage } from "../../api/types";
import type { Segment, Timeline } from "../../../src/types";
import { ChatGroupPanel } from "./ChatGroupPanel";
import { segTitle, wantedSpeech, withSpeech } from "./draft";
import { SpeechBox } from "./SpeechBox";
import { VoicePicker } from "./VoicePicker";

/** Thao tác ảnh chat từ tab Đoạn & giọng (Video.tsx lưu bản nháp trước rồi gọi API) */
export type ChatActions = {
  upload: (file: File, after: string) => void;
  put: (chatId: string, body: ChatPut) => void;
  redo: (chatId: string) => void;
  replace: (chatId: string, file: File) => void;
  remove: (chatId: string) => void;
};

type Props = {
  draft: Timeline;
  chats: ChatImage[];
  stale: string[];
  busy: boolean;
  onSegment: (seg: Segment) => void;
  onListen: (partId: string) => void;
  onRegenerate: (segId: string) => void;
  onError: (msg: string) => void;
  chat: ChatActions;
};

type Item = { type: "seg"; seg: Segment } | { type: "chat"; chat: ChatImage; segs: Segment[] };

/** Đoạn thường giữ nguyên; các đoạn chat liền nhau cùng ảnh gom thành một mục; ảnh không còn tin đọc → cuối danh sách */
function buildItems(draft: Timeline, chats: ChatImage[]): Item[] {
  const items: Item[] = [];
  const byId = new Map(chats.map((c) => [c.id, c]));
  const shown = new Set<string>();
  for (const s of draft.segments) {
    const g = s.kind === "chat" ? s.chat?.group : undefined;
    if (!g) {
      items.push({ type: "seg", seg: s });
      continue;
    }
    const last = items[items.length - 1];
    if (last?.type === "chat" && last.chat.id === g) last.segs.push(s);
    else if (byId.has(g)) {
      items.push({ type: "chat", chat: byId.get(g)!, segs: [s] });
      shown.add(g);
    }
  }
  for (const c of chats) if (!shown.has(c.id)) items.push({ type: "chat", chat: c, segs: [] });
  return items;
}

const firstImage = (dt: DataTransfer): File | null =>
  Array.from(dt.files).find((f) => /^image\/(png|jpeg|webp)$/.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name)) ?? null;

export const SegmentsTab: React.FC<Props> = ({ draft, chats, stale, busy, onSegment, onListen, onRegenerate, onError, chat }) => {
  const [dragging, setDragging] = useState(false);
  const [over, setOver] = useState<string | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set()); // đoạn đang thu gọn (chỉ hiện một dòng)
  const items = buildItems(draft, chats);
  const foldable = draft.segments.filter((s) => s.kind !== "chat").map((s) => s.id);
  const allClosed = foldable.length > 0 && foldable.every((id) => closed.has(id));
  const toggle = (id: string) =>
    setClosed((c) => {
      const next = new Set(c);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  /** Vùng thả ảnh: chèn nhóm ảnh chat sau đoạn `after` ("start" = đầu video) */
  const dropZone = (after: string, label: string, always = false) =>
    dragging || always ? (
      <li
        key={`drop-${after}`}
        className={`seg-drop ${over === after ? "over" : ""}`}
        onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(after); } }}
        onDragLeave={() => setOver((o) => (o === after ? null : o))}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          setOver(null);
          const f = firstImage(e.dataTransfer);
          if (!f) return onError("Chỉ nhận ảnh png, jpg, webp.");
          if (!busy) chat.upload(f, after);
        }}
      >
        📷 {label}
      </li>
    ) : null;

  // "after" của vùng thả = đoạn bài/comment gần nhất phía trên (đoạn chat không làm neo)
  const out: React.ReactNode[] = [];
  out.push(dropZone("start", items.length ? "thả vào đây = chèn ảnh chat lên đầu video" : "Thả ảnh chụp tin nhắn vào đây (png, jpg, webp)", items.length === 0));
  // Bài + phần tự nối: một nhóm "Bài viết"; ảnh chat thả sau nhóm (không chen giữa chuỗi) neo vào seg_00
  const postRun = (k: number) => {
    let n = 0;
    while (items[k + n]?.type === "seg" && (items[k + n] as { seg: Segment }).seg.kind === "post") n++;
    return n;
  };
  for (const [k, it] of items.entries()) {
    if (it.type === "seg" && it.seg.kind === "post" && (k === 0 || !(items[k - 1].type === "seg" && (items[k - 1] as { seg: Segment }).seg.kind === "post"))) {
      const n = postRun(k);
      out.push(
        <li key={`post-head-${it.seg.id}`} className="seg-group-head">
          📝 Bài viết{n > 1 ? ` · ${n} phần` : ""}
          <span className="muted"> — ảnh trong bài chỉ để xem, không đọc</span>
        </li>,
      );
    }
    if (it.type === "chat") {
      out.push(
        <ChatGroupPanel
          key={it.chat.id}
          chat={it.chat}
          segments={it.segs}
          stale={stale}
          busy={busy}
          onPut={(body) => chat.put(it.chat.id, body)}
          onSegment={onSegment}
          onListen={onListen}
          onRedo={() => chat.redo(it.chat.id)}
          onReplace={(f) => chat.replace(it.chat.id, f)}
          onDelete={() => chat.remove(it.chat.id)}
          onError={onError}
        />,
      );
      out.push(dropZone(it.chat.id, `thả vào đây = chèn ảnh chat sau Ảnh chat ${it.chat.id.replace(/^chat/, "")}`));
      continue;
    }
    const s = it.seg;
    const title = segTitle(draft, s);
    const want = wantedSpeech(s);
    const isStale = stale.includes(s.id);
    const isClosed = closed.has(s.id);
    out.push(
      <li key={s.id} className={`seg-row ${s.kind === "post" || s.reply_to ? "in-group" : ""} ${isClosed ? "folded" : ""}`}>
        <div className="col seg-name">
          <button type="button" className="link seg-toggle" aria-expanded={!isClosed} onClick={() => toggle(s.id)}>
            {isClosed ? "▸" : "▾"} {title}
          </button>
          <span className="sub">@{s.author}</span>
          {isStale && <span className="stale-tag" title="Chưa có giọng, hoặc lời / giọng đã đổi — bấm Tạo giọng để áp dụng">cần tạo giọng</span>}
        </div>
        {isClosed && <span className="seg-brief muted small">{want.text}</span>}
        {!isClosed && (<>
        <div className="field grow">
          <label className="small muted" htmlFor={`t-${s.id}`}>Chữ trên video<span className="sr-only"> {title}</span></label>
          <textarea
            id={`t-${s.id}`}
            rows={2}
            maxLength={600}
            value={want.text}
            disabled={busy}
            onChange={(e) => onSegment(withSpeech(s, { text: e.target.value }))}
          />
          <SpeechBox id={`sp-${s.id}`} title={title} text={want.text} speech={want.speech} disabled={busy}
            onChange={(speech) => onSegment(withSpeech(s, { speech }))} />
          {s.images && s.images.length > 0 && (
            <div className="seg-images" aria-label={`Ảnh của ${title}`}>
              {s.images.map((im) => (
                <img key={im.file} src={`/${im.file}`} alt="" title={`${im.width}×${im.height} — chỉ hiện, không đọc`} />
              ))}
            </div>
          )}
        </div>
        <div className="seg-ctrl">
          <VoicePicker label={`Giọng đọc ${title}`} value={want.voice} disabled={busy} onChange={(v) => onSegment(withSpeech(s, { voice: v }))} onError={onError} />
          <button type="button" className="icon" aria-label={`Nghe ${title}`} title="Phát đoạn này trên Player (giọng đã tạo)" onClick={() => onListen(s.id)}>▶</button>
          <button
            type="button"
            className="pill sm"
            disabled={busy || !want.text.trim()}
            title={isStale ? "Tạo giọng theo lời/giọng mới" : "Tạo giọng mới hẳn (bỏ qua cache)"}
            onClick={() => onRegenerate(s.id)}
          >
            {isStale ? "Tạo giọng" : "Tạo lại giọng"}
          </button>
        </div>
        </>)}
      </li>,
    );
    if (s.kind === "post") {
      const next = items[k + 1];
      if (next?.type === "seg" && next.seg.kind === "post") continue; // giữa chuỗi bài: không có chỗ thả
      out.push(dropZone("seg_00", "thả vào đây = chèn ảnh chat sau Bài viết"));
      continue;
    }
    const after = items[k + 1];
    if (after?.type === "seg" && after.seg.reply_to) continue; // giữa nhánh trả lời lồng: không có chỗ thả
    out.push(dropZone(s.id, `thả vào đây = chèn ảnh chat sau ${title}`));
  }

  return (
    <ul
      className="seg-list"
      onDragEnter={(e) => { if (hasFiles(e)) setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setDragging(false); setOver(null); } }}
      onDrop={() => { setDragging(false); setOver(null); }}
    >
      {foldable.length > 1 && (
        <li className="seg-fold-all">
          <button type="button" className="link small" onClick={() => setClosed(new Set(allClosed ? [] : foldable))}>
            {allClosed ? "Mở tất cả đoạn" : "Thu gọn tất cả đoạn"}
          </button>
        </li>
      )}
      {out}
    </ul>
  );
};
