import React, { useMemo, useState } from "react";
import type { ChatPut } from "../../api/chats";
import type { ChatImage, PostComment } from "../../api/types";
import { FRAME_SOLO, type ImageRef, type Segment, type Timeline } from "../../../src/types";
import { threadGroups } from "../../../src/threadLayout";
import { AddBlockMenu } from "./AddBlockMenu";
import { ChatGroupPanel } from "./ChatGroupPanel";
import {
  blocks, copyBlock, defaultVoice, groupFrame, insertBlock, isNewId, moveBlock, newBlock, removeBlock, segTitle, ungroup,
  wantedSpeech, withSpeech,
} from "./draft";
import { SpeechBox } from "./SpeechBox";
import { VoicePicker } from "./VoicePicker";

/** Thao tác ảnh chat từ tab Đoạn & giọng (Video.tsx lưu bản nháp trước rồi gọi API) */
export type ChatActions = {
  upload: (file: File, after: string) => void;
  /** "Đọc từng tin nhắn" cho ảnh đã có trong project */
  fromImage: (file: string, after: string) => void;
  put: (chatId: string, body: ChatPut) => void;
  redo: (chatId: string) => void;
  replace: (chatId: string, file: File) => void;
  remove: (chatId: string) => void;
};

type Props = {
  draft: Timeline;
  saved: Timeline | null;
  chats: ChatImage[];
  stale: string[];
  busy: boolean;
  postId: number | null;
  onSegment: (seg: Segment) => void;
  /** thay cả bản nháp (đổi thứ tự / thêm / xoá khối) */
  onDraft: (t: Timeline) => void;
  onListen: (partId: string) => void;
  /** "" = lưu rồi tạo giọng mọi phần cần (khối mới chưa có id thật) */
  onRegenerate: (segId: string) => void;
  onUpload: (file: File) => Promise<ImageRef | null>;
  /** null = project chỉ có ảnh chat (không Chi tiết bài) → ẩn "Xếp lại theo Chi tiết bài" */
  onResetLayout: (() => void) | null;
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

const BLOCK_MIME = "application/x-seg-block";
const ANCHOR_RE = /^(seg|text|img)_\d{2,}$/;

/** Nhãn loại khối (màu theo loại) */
function kindPill(t: Timeline, s: Segment): { label: string; cls: string } {
  if (s.kind === "post") return { label: s.id === "seg_00" ? "Bài" : "Phần bài", cls: "k-post" };
  if (s.kind === "comment") return { label: s.reply_to ? "Trả lời" : "Comment", cls: "k-comment" };
  if (s.kind === "text") return { label: "Lời tự viết", cls: "k-text" };
  if (s.kind === "image") return { label: "Ảnh", cls: "k-image" };
  return { label: segTitle(t, s), cls: "k-chat" };
}

export const SegmentsTab: React.FC<Props> = ({
  draft, saved, chats, stale, busy, postId, onSegment, onDraft, onListen, onRegenerate, onUpload, onResetLayout, onError, chat,
}) => {
  const [dragging, setDragging] = useState(false); // đang kéo file ảnh từ máy vào danh sách
  const [over, setOver] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null); // khối đang kéo để đổi chỗ
  const [moveOver, setMoveOver] = useState<number | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set()); // đoạn đang thu gọn (chỉ hiện một dòng)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set()); // tick để gom khung
  const [adding, setAdding] = useState<number | null>(null); // "+ Thêm" đang mở trước khối thứ n
  const [undo, setUndo] = useState<{ prev: Timeline; label: string } | null>(null);
  const [pickErr, setPickErr] = useState(""); // lý do không gom được khung (hiện ngay cạnh nút)
  const items = buildItems(draft, chats);
  const bl = blocks(draft);
  const blockIndex = (id: string) => bl.findIndex((b) => b.includes(id));
  const savedIds = useMemo(() => new Set(saved?.segments.map((s) => s.id) ?? []), [saved]);
  // Đoạn nằm trong khung (ThreadStack): viền xanh bên trái, như trên video
  const frameOf = useMemo(() => {
    const m = new Map<string, number>();
    threadGroups(draft).filter((g) => g.parts.length > 1).forEach((g, gi) => g.parts.forEach((p) => m.set(p.seg.id, gi)));
    return m;
  }, [draft]);
  const foldable = draft.segments.filter((s) => s.kind !== "chat").map((s) => s.id);
  const allClosed = foldable.length > 0 && foldable.every((id) => closed.has(id));
  const toggle = (id: string) =>
    setClosed((c) => {
      const next = new Set(c);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  const isBlockDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes(BLOCK_MIME);

  const edit = (t: Timeline) => {
    setUndo(null);
    onDraft(t);
  };
  /** Neo cho ảnh chat chèn trước khối thứ `at`: khối đã lưu gần nhất phía trên (seg_/text_/img_ hoặc ảnh chat) */
  const anchorBefore = (at: number): string => {
    for (let i = at - 1; i >= 0; i--) {
      const ids = bl[i];
      const s = draft.segments.find((x) => x.id === ids[0]);
      if (s?.kind === "chat" && s.chat?.group) return s.chat.group;
      const id = ids[ids.length - 1];
      if (savedIds.has(id) && ANCHOR_RE.test(id)) return id;
    }
    return "start";
  };
  const move = (id: string, by: number) => edit(moveBlock(draft, id, blockIndex(id) + by));
  const remove = (s: Segment) => {
    onDraft(removeBlock(draft, s.id));
    setUndo({ prev: draft, label: `${segTitle(draft, s)}${s.author ? ` @${s.author}` : ""}` });
  };

  /** Vùng thả ảnh chat (file từ máy): chèn nhóm ảnh chat sau `after` ("start" = đầu video) */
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

  /** Hàng "+ Thêm" trước khối thứ `at` (at = số khối → cuối) */
  const addRow = (at: number) => {
    const insert = (seg: Segment) => {
      edit(insertBlock(draft, at, seg));
      setAdding(null);
    };
    return (
      <li key={`add-${at}`} className={`seg-add ${adding === at ? "open" : ""} ${moveOver === at ? "move-over" : ""}`}
        onDragOver={(e) => { if (isBlockDrag(e)) { e.preventDefault(); setMoveOver(at); } }}
        onDragLeave={() => setMoveOver((m) => (m === at ? null : m))}
        onDrop={(e) => {
          if (!isBlockDrag(e)) return;
          e.preventDefault();
          const id = e.dataTransfer.getData(BLOCK_MIME);
          setMoving(null);
          setMoveOver(null);
          const from = blockIndex(id);
          if (from >= 0) edit(moveBlock(draft, id, from < at ? at - 1 : at));
        }}
      >
        {adding === at ? (
          <AddBlockMenu
            draft={draft}
            postId={postId}
            busy={busy}
            onText={() => insert(newBlock(draft, "text", { text: "", voice: defaultVoice("post") }))}
            onImage={(image: ImageRef) => insert(newBlock(draft, "image", { text: "", voice: defaultVoice("post"), image }))}
            onChat={(file) => { setAdding(null); chat.fromImage(file, anchorBefore(at)); }}
            onComment={(c: PostComment) =>
              insert(newBlock(draft, "comment", { text: c.text, voice: defaultVoice("comment"), author: c.author, commentId: c.id, likes: c.likes }))}
            upload={onUpload}
            onClose={() => setAdding(null)}
            onError={onError}
          />
        ) : (
          <button type="button" className="link small add-btn" disabled={busy} onClick={() => setAdding(at)}
            aria-label={at >= bl.length ? "Thêm khối ở cuối" : `Thêm khối trước khối ${at + 1}`}>
            + Thêm
          </button>
        )}
      </li>
    );
  };

  /** Tay nắm kéo + ↑↓ cho một khối */
  const mover = (id: string, label: string) => {
    const i = blockIndex(id);
    return (
      <span className="blk-move">
        <span
          className="drag-handle"
          draggable={!busy}
          title="Kéo để đổi chỗ"
          aria-hidden
          onDragStart={(e) => {
            e.dataTransfer.setData(BLOCK_MIME, id);
            e.dataTransfer.effectAllowed = "move";
            setMoving(id);
          }}
          onDragEnd={() => { setMoving(null); setMoveOver(null); }}
        >⠿</span>
        <button type="button" className="icon xs" disabled={busy || i <= 0} aria-label={`Đưa ${label} lên`} onClick={() => move(id, -1)}>↑</button>
        <button type="button" className="icon xs" disabled={busy || i < 0 || i >= bl.length - 1} aria-label={`Đưa ${label} xuống`} onClick={() => move(id, 1)}>↓</button>
      </span>
    );
  };

  const out: React.ReactNode[] = [];
  out.push(dropZone("start", items.length ? "thả vào đây = chèn ảnh chat lên đầu video" : "Thả ảnh chụp tin nhắn vào đây (png, jpg, webp)", items.length === 0));
  for (const it of items) {
    const firstId = it.type === "seg" ? it.seg.id : it.segs[0]?.id;
    const at = firstId ? blockIndex(firstId) : -1;
    if (at >= 0) out.push(addRow(at));
    if (it.type === "chat") {
      if (firstId) {
        out.push(
          <li key={`mv-${it.chat.id}`} className={`seg-chat-move ${moving === firstId ? "moving" : ""}`}>
            {mover(firstId, `ảnh chat ${it.chat.id.replace(/^chat/, "")}`)}
            <span className="muted small">Ảnh chat {it.chat.id.replace(/^chat/, "")} · {it.segs.length} tin — dời cả nhóm</span>
          </li>,
        );
      }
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
    const isNew = isNewId(s.id);
    const title = segTitle(draft, s);
    const want = isNew ? { text: s.text, speech: null, voice: s.voice ?? defaultVoice(s.kind) } : wantedSpeech(s);
    const isStale = stale.includes(s.id);
    const isClosed = closed.has(s.id);
    const pill = kindPill(draft, s);
    const frameable = s.kind === "post" || s.kind === "comment";
    const inFrame = frameOf.get(s.id);
    const ownText = s.kind === "text" || s.kind === "image";
    // Comment vừa thêm: server điền lời + giọng từ kho khi lưu → sửa được sau khi lưu
    const locked = busy || s.id.startsWith("+cmt_");
    const setText = (text: string) =>
      onSegment(isNew ? { ...s, text, duration: text.trim() ? Math.max(1, text.trim().length / 14) : 2 } : withSpeech(s, { text }));
    const setVoice = (voice: string) => onSegment(isNew ? { ...s, voice } : withSpeech(s, { voice }));
    out.push(
      <li key={s.id}
        className={`seg-row ${inFrame !== undefined ? `in-frame f${inFrame % 4}` : ""} ${isClosed ? "folded" : ""} ${moving === s.id ? "moving" : ""}`}>
        <div className="col seg-name">
          <div className="blk-top">
            {mover(s.id, title)}
            {frameable && (
              <input type="checkbox" aria-label={`Chọn ${title} để gom khung`} checked={picked.has(s.id)} disabled={busy}
                onChange={() => { setPickErr(""); setPicked((p) => { const n = new Set(p); if (!n.delete(s.id)) n.add(s.id); return n; }); }} />
            )}
          </div>
          <button type="button" className="link seg-toggle" aria-expanded={!isClosed} onClick={() => toggle(s.id)}>
            {isClosed ? "▸" : "▾"} <span className={`kind-pill ${pill.cls}`}>{pill.label}</span>
          </button>
          {s.author && <span className="sub">@{s.author}</span>}
          {isNew && <span className="stale-tag new-tag" title="Bấm Lưu timeline để ghi khối này">chưa lưu</span>}
          {isStale && !isNew && <span className="stale-tag" title="Chưa có giọng, hoặc lời / giọng đã đổi — bấm Tạo giọng để áp dụng">cần tạo giọng</span>}
          {!want.text.trim() && <span className="stale-tag warn-tag">chưa có lời đọc</span>}
        </div>
        {isClosed && <span className="seg-brief muted small">{want.text}</span>}
        {!isClosed && (<>
        <div className="field grow">
          {s.kind === "image" && s.image && <img className="blk-thumb" src={`/${s.image.file}`} alt="" />}
          <label className="small muted" htmlFor={`t-${s.id}`}>
            {ownText ? (s.kind === "text" ? "Lời đọc (hiện chữ to giữa màn)" : "Lời đọc (hiện làm phụ đề)") : "Chữ trên video"}
            <span className="sr-only"> {title}</span>
          </label>
          <textarea
            id={`t-${s.id}`}
            rows={2}
            maxLength={s.kind === "text" || s.kind === "image" ? 5000 : 600}
            value={want.text}
            disabled={locked}
            title={locked && !busy ? "Comment vừa thêm — bấm Lưu timeline rồi mới sửa lời / giọng" : undefined}
            onChange={(e) => setText(e.target.value)}
          />
          {!ownText && !isNew && (
            <SpeechBox id={`sp-${s.id}`} title={title} text={want.text} speech={want.speech} disabled={busy}
              onChange={(speech) => onSegment(withSpeech(s, { speech }))} />
          )}
          {s.images && s.images.length > 0 && (
            <div className="seg-images" aria-label={`Ảnh của ${title}`}>
              {s.images.map((im) => (
                <img key={im.file} src={`/${im.file}`} alt="" title={`${im.width}×${im.height} — chỉ hiện; muốn đọc thì "+ Thêm → Ảnh trong bài"`} />
              ))}
            </div>
          )}
        </div>
        <div className="seg-ctrl">
          <VoicePicker label={`Giọng đọc ${title}`} value={want.voice} disabled={locked} onChange={setVoice} onError={onError} />
          <button type="button" className="icon" aria-label={`Nghe ${title}`} disabled={isNew} title="Phát đoạn này trên Player (giọng đã tạo)" onClick={() => onListen(s.id)}>▶</button>
          <button
            type="button"
            className="pill sm"
            disabled={busy || !want.text.trim()}
            title={isNew ? "Lưu timeline rồi tạo giọng mọi phần cần" : isStale ? "Tạo giọng theo lời/giọng mới" : "Tạo giọng mới hẳn (bỏ qua cache)"}
            onClick={() => onRegenerate(isNew ? "" : s.id)}
          >
            {isNew || isStale ? "Tạo giọng" : "Tạo lại giọng"}
          </button>
          <details className="blk-menu">
            <summary aria-label={`Thêm thao tác cho ${title}`}>⋯</summary>
            <div className="blk-menu-list">
              {ownText && (
                <button type="button" className="link small" disabled={busy}
                  onClick={() => edit(insertBlock(draft, blockIndex(s.id) + 1, copyBlock(draft, s.id)))}>Nhân đôi</button>
              )}
              {frameable && inFrame !== undefined && (
                <button type="button" className="link small" disabled={busy} onClick={() => edit(ungroup(draft, s.id))}>Tách khỏi khung</button>
              )}
              {frameable && s.frame && (
                <button type="button" className="link small" disabled={busy} onClick={() => edit({ ...draft, segments: draft.segments.map((x) => (x.id === s.id ? { ...x, frame: null } : x)) })}>
                  {s.frame === FRAME_SOLO ? "Cho gom khung tự động lại" : "Bỏ khung gom tay"}
                </button>
              )}
              {s.id !== "seg_00" ? (
                <button type="button" className="link small danger" disabled={busy} onClick={() => remove(s)}>Xoá khỏi video</button>
              ) : (
                <span className="muted small">Phần đầu của bài không xoá được</span>
              )}
            </div>
          </details>
        </div>
        </>)}
      </li>,
    );
    out.push(dropZone(s.id, `thả vào đây = chèn ảnh chat sau ${title}`));
  }
  out.push(addRow(bl.length));

  const pickedIds = draft.segments.filter((s) => picked.has(s.id)).map((s) => s.id);
  return (
    <ul
      className="seg-list"
      onDragEnter={(e) => { if (hasFiles(e)) setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setDragging(false); setOver(null); } }}
      onDrop={() => { setDragging(false); setOver(null); }}
    >
      {saved?.arranged && (
        <li className="seg-note small">
          Đã xếp tay: build lại giữ thứ tự này, comment chọn thêm ở Chi tiết bài vào cuối.{" "}
          {onResetLayout && (
            <button type="button" className="link small" disabled={busy} onClick={onResetLayout}>Xếp lại theo Chi tiết bài</button>
          )}
        </li>
      )}
      {undo && (
        <li className="seg-undo small" role="status">
          Đã xoá {undo.label} (chưa lưu).{" "}
          <button type="button" className="link small" onClick={() => { onDraft(undo.prev); setUndo(null); }}>Hoàn tác</button>
        </li>
      )}
      {pickedIds.length >= 2 && (
        <li className="seg-pickbar small">
          Đã chọn {pickedIds.length} đoạn.{" "}
          <button type="button" className="pill sm" disabled={busy} onClick={() => {
            const r = groupFrame(draft, pickedIds);
            if (typeof r === "string") return setPickErr(r);
            edit(r);
            setPicked(new Set());
            setPickErr("");
          }}>Gom chung khung</button>{" "}
          <button type="button" className="link small" onClick={() => { setPicked(new Set()); setPickErr(""); }}>Bỏ chọn</button>
          {pickErr && <span className="pick-err" role="alert"> {pickErr}</span>}
        </li>
      )}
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
