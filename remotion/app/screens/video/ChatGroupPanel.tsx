import React, { useMemo, useRef, useState } from "react";
import type { ChatPut } from "../../api/chats";
import type { ChatBubble, ChatImage } from "../../api/types";
import type { Segment } from "../../../src/types";
import { defaultVoice, wantedSpeech, withSpeech } from "./draft";
import { VoicePicker } from "./VoicePicker";

/** Dòng độ tin cậy OCR thấp hơn ngưỡng này thì tô đỏ (dấu nặng, số 0/chữ O hay sai) */
export const LOW_CONF = 0.6;

const pad2 = (n: number) => String(n).padStart(2, "0");
export const chatNumber = (chatId: string) => chatId.replace(/^chat/, "");

type Props = {
  chat: ChatImage;
  /** đoạn chat của ảnh này trong bản nháp (thứ tự phát) */
  segments: Segment[];
  stale: string[];
  busy: boolean;
  onPut: (body: ChatPut) => void;
  onSegment: (seg: Segment) => void;
  onListen: (segId: string) => void;
  onRedo: () => void;
  onReplace: (file: File) => void;
  onDelete: () => void;
  onError: (msg: string) => void;
};

/** Nhóm "📷 Ảnh chat k · n tin" ở tab Đoạn & giọng: ảnh thu nhỏ có khung số từng tin ↔ danh sách tin;
 *  bấm khung hoặc dòng đều chọn cùng tin; ô dưới sửa lời đọc / bên / gộp / bỏ của tin đang chọn. */
export const ChatGroupPanel: React.FC<Props> = ({
  chat, segments, stale, busy, onPut, onSegment, onListen, onRedo, onReplace, onDelete, onError,
}) => {
  const [open, setOpen] = useState(true);
  const [sel, setSel] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const k = chatNumber(chat.id);

  // Tin nào thuộc đoạn nào: tin gộp (merge_up) theo tin đọc gần nhất phía trên; tin bỏ → không đoạn
  const { ordered, owner, top } = useMemo(() => {
    const ordered = [...chat.bubbles].sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
    const owner = new Map<number, number | null>();
    let head: number | null = null;
    for (const b of ordered) {
      if (b.skip) owner.set(b.n, null);
      else if (b.merge_up && head !== null) owner.set(b.n, head);
      else owner.set(b.n, (head = b.n));
    }
    return { ordered, owner, top: ordered[0]?.n ?? null };
  }, [chat.bubbles]);
  const segOf = (n: number | null | undefined) =>
    n == null ? undefined : segments.find((s) => s.id === `${chat.id}_${pad2(n)}`);

  const selB = ordered.find((b) => b.n === sel) ?? null;
  const selHead = selB ? owner.get(selB.n) ?? null : null;
  const selSeg = segOf(selHead);
  const nStale = segments.filter((s) => stale.includes(s.id)).length;
  const voiceL = chat.voice_left ?? defaultVoice("comment");
  const voiceR = chat.voice_right ?? defaultVoice("post");
  const bubblePut = (b: ChatBubble, patch: { side?: "L" | "R"; skip?: boolean; merge_up?: boolean }) =>
    onPut({ bubbles: [{ n: b.n, ...patch }] });

  return (
    <li className="chat-group">
      <div className="chat-head">
        <button type="button" className="link chat-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "▾" : "▸"} 📷 Ảnh chat {k} · {segments.length} tin
        </button>
        {nStale > 0 && <span className="stale-tag">{nStale} cần tạo giọng</span>}
        <div className="grow" />
        <button type="button" className="pill sm" disabled={busy} title="Đọc lại chữ trong ảnh (giữ số tin, meme, lời sửa)" onClick={onRedo}>OCR lại</button>
        <button type="button" className="pill sm" disabled={busy} title="Thay ảnh khác cùng chỗ (ảnh cũ vào thùng rác)" onClick={() => fileRef.current?.click()}>Đổi ảnh</button>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onReplace(f); }} />
        <button type="button" className="danger-outline sm" disabled={busy}
          onClick={() => window.confirm(`Xoá ảnh chat ${k}? Ảnh vào thùng rác (data/trash/chats), các tin của nó bỏ khỏi video (mất meme/SFX gắn trên tin).`) && onDelete()}>
          Xoá
        </button>
      </div>

      {open && (
        <>
          <div className="chat-voices">
            <span className="muted small">Giọng A (trái ◀)</span>
            <VoicePicker label={`Giọng bên trái ảnh ${k}`} value={voiceL} disabled={busy} onChange={(v) => onPut({ voice_left: v })} onError={onError} />
            <span className="muted small">Giọng B (phải ▶)</span>
            <VoicePicker label={`Giọng bên phải ảnh ${k}`} value={voiceR} disabled={busy} onChange={(v) => onPut({ voice_right: v })} onError={onError} />
          </div>
          <div className="chat-body">
            <div className="chat-thumb" style={{ aspectRatio: `${chat.width} / ${chat.height}` }}>
              <img src={`/${chat.image}`} alt={`Ảnh chat ${k}`} />
              {ordered.map((b) => (
                <button
                  key={b.n}
                  type="button"
                  className={`chat-box ${b.side} ${sel === b.n ? "on" : ""} ${b.skip ? "skip" : ""} ${b.conf < LOW_CONF ? "low" : ""}`}
                  style={{
                    left: `${(b.box[0] / chat.width) * 100}%`,
                    top: `${(b.box[1] / chat.height) * 100}%`,
                    width: `${((b.box[2] - b.box[0]) / chat.width) * 100}%`,
                    height: `${((b.box[3] - b.box[1]) / chat.height) * 100}%`,
                  }}
                  aria-label={`Chọn tin ${b.n}`}
                  onClick={() => setSel(b.n)}
                >
                  <span>{b.n}</span>
                </button>
              ))}
            </div>
            <ol className="chat-rows">
              {ordered.map((b) => {
                const head = owner.get(b.n);
                const seg = head === b.n ? segOf(b.n) : undefined;
                const text = seg ? wantedSpeech(seg).text : b.ocr_text;
                return (
                  <li key={b.n}>
                    <button
                      type="button"
                      className={`chat-row ${sel === b.n ? "on" : ""} ${b.skip ? "skip" : ""} ${b.conf < LOW_CONF ? "low" : ""}`}
                      title={b.conf < LOW_CONF ? `Máy không chắc (độ tin cậy ${Math.round(b.conf * 100)}%) — rà lại chữ` : undefined}
                      onClick={() => setSel(b.n)}
                    >
                      <span className="chat-n tabular">{b.n}</span>
                      <span className={`chat-side ${b.side}`}>{b.side === "L" ? "◀" : "▶"}</span>
                      <span className="chat-text">
                        {b.skip ? <em className="muted">bỏ, không đọc · </em> : head !== b.n ? <em className="muted">↑ gộp tin {head} · </em> : null}
                        {text}
                      </span>
                      <span className="chat-voice muted small">{b.side === "L" ? "A" : "B"}</span>
                      {seg && stale.includes(seg.id) && <span className="chat-dot" title="cần tạo giọng" />}
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>

          {selB ? (
            <div className="chat-edit">
              <div className="chat-edit-head">
                <span className="strong">Tin {selB.n}</span>
                <span className="muted small">— chữ trong ảnh: “{selB.ocr_text}”{selB.conf < LOW_CONF ? ` (máy không chắc, ${Math.round(selB.conf * 100)}%)` : ""}</span>
              </div>
              {selSeg && selHead === selB.n ? (
                <div className="chat-edit-text">
                  <label className="sr-only" htmlFor={`ct-${selSeg.id}`}>Lời đọc tin {selB.n}</label>
                  <textarea
                    id={`ct-${selSeg.id}`} rows={2} maxLength={600} disabled={busy}
                    value={wantedSpeech(selSeg).text}
                    onChange={(e) => onSegment(withSpeech(selSeg, e.target.value, wantedSpeech(selSeg).voice))}
                  />
                  <VoicePicker label={`Giọng tin ${selB.n}`} value={wantedSpeech(selSeg).voice} disabled={busy}
                    onChange={(v) => onSegment(withSpeech(selSeg, wantedSpeech(selSeg).text, v))} onError={onError} />
                </div>
              ) : (
                <p className="muted small">
                  {selB.skip ? "Tin này đang bị bỏ (không đọc, vẫn hiện trên ảnh)." : `Tin này gộp vào tin ${selHead} — sửa lời ở tin ${selHead}.`}
                </p>
              )}
              <div className="row-inline">
                <button type="button" className="pill sm" disabled={busy} onClick={() => bubblePut(selB, { side: selB.side === "L" ? "R" : "L" })}>
                  {selB.side === "L" ? "◀ Trái" : "Phải ▶"} ⇄ đổi bên
                </button>
                <button type="button" className={`pill sm ${selB.merge_up ? "on" : ""}`} disabled={busy || selB.n === top}
                  aria-pressed={selB.merge_up} onClick={() => bubblePut(selB, { merge_up: !selB.merge_up })}>
                  Gộp với tin trên
                </button>
                <button type="button" className={`pill sm ${selB.skip ? "on" : ""}`} disabled={busy}
                  aria-pressed={selB.skip} onClick={() => bubblePut(selB, { skip: !selB.skip })}>
                  Bỏ, không đọc
                </button>
                <button type="button" className="pill sm" disabled={!selSeg} title="Phát tin này trên Player (giọng đã tạo)"
                  onClick={() => selSeg && onListen(selSeg.id)}>▶ Nghe thử</button>
              </div>
              <p className="muted small">Sửa lời rồi bấm “Tạo giọng” — chỉ tin đã đổi được tạo lại giọng.</p>
            </div>
          ) : (
            <p className="muted small pad-x">Bấm một khung trên ảnh hoặc một dòng để rà / sửa tin đó. Dòng đỏ = máy đọc không chắc.</p>
          )}
        </>
      )}
    </li>
  );
};
