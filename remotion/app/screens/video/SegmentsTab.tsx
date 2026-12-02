import React from "react";
import { VOICES } from "../../config";
import type { Segment, Timeline } from "../../../src/types";
import { segTitle, wantedSpeech, withSpeech } from "./draft";

type Props = {
  draft: Timeline;
  stale: string[];
  busy: boolean;
  onSegment: (seg: Segment) => void;
  onListen: (partId: string) => void;
  onRegenerate: (segId: string) => void;
};

export const SegmentsTab: React.FC<Props> = ({ draft, stale, busy, onSegment, onListen, onRegenerate }) => (
  <ul className="seg-list">
    {draft.segments.map((s) => {
      const title = segTitle(draft, s);
      const want = wantedSpeech(s);
      const isStale = stale.includes(s.id);
      return (
        <li key={s.id} className="seg-row">
          <div className="col seg-name">
            <span className="strong">{title}</span>
            <span className="sub">@{s.author}</span>
            {isStale && <span className="stale-tag" title="Lời hoặc giọng đã đổi — bấm Tạo giọng để áp dụng">cần tạo giọng</span>}
          </div>
          <div className="field grow">
            <label className="sr-only" htmlFor={`t-${s.id}`}>Lời đọc {title}</label>
            <textarea
              id={`t-${s.id}`}
              rows={2}
              maxLength={600}
              value={want.text}
              disabled={busy}
              onChange={(e) => onSegment(withSpeech(s, e.target.value, want.voice))}
            />
          </div>
          <div className="seg-ctrl">
            <select aria-label={`Giọng đọc ${title}`} value={want.voice} disabled={busy} onChange={(e) => onSegment(withSpeech(s, want.text, e.target.value))}>
              {VOICES.map((v) => (<option key={v}>{v}</option>))}
            </select>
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
        </li>
      );
    })}
  </ul>
);
