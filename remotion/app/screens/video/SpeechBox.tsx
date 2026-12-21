import React from "react";
import { cleanSpeech } from "./draft";

type Props = {
  id: string;
  title: string;
  /** chữ trên video */
  text: string;
  /** lời đọc riêng đang gõ; null = đi theo chữ trên video */
  speech: string | null;
  disabled: boolean;
  onChange: (speech: string | null) => void;
};

/** Ô "Lời đọc (TTS)": giọng đọc đúng y chữ ở đây, không tự đổi gì. Chưa sửa thì đi theo chữ trên video. */
export const SpeechBox: React.FC<Props> = ({ id, title, text, speech, disabled, onChange }) => {
  const own = cleanSpeech(text, speech) !== null;
  return (
    <div className="col">
      <div className="speech-head small muted">
        <label htmlFor={id}>Lời đọc (TTS)<span className="sr-only"> {title}</span></label>
        {own ? <span className="tag">· khác chữ trên video</span> : <span>· đang theo chữ trên video</span>}
        <div className="grow" />
        {speech !== null && (
          <button type="button" className="link small" disabled={disabled} title="Bỏ lời đọc riêng, đọc theo chữ trên video" onClick={() => onChange(null)}>
            Lấy lại chữ trên video
          </button>
        )}
      </div>
      <textarea
        id={id}
        className={`speech-text ${own ? "own" : ""}`}
        rows={2}
        maxLength={600}
        value={speech ?? text}
        disabled={disabled}
        placeholder="Để trống = đọc theo chữ trên video"
        onChange={(e) => onChange(e.target.value === text ? null : e.target.value)}
      />
    </div>
  );
};
