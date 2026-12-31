import React from "react";
import { VOICES } from "../../config";
import { Field } from "../../ui";
import { bumperOn, type Bumper, type Timeline } from "../../../src/types";
import { withBumper } from "./draft";
import { SpeechBox } from "./SpeechBox";
import { VoicePicker } from "./VoicePicker";

type Props = {
  draft: Timeline;
  stale: string[];
  busy: boolean;
  onChange: (patch: Partial<Timeline>) => void;
  onListen: (partId: string) => void;
  saveDefault: boolean;
  onSaveDefault: (on: boolean) => void;
  onError: (msg: string) => void;
};

const BumperField: React.FC<{
  id: "intro" | "outro";
  label: string;
  placeholder: string;
  bumper: Bumper | null | undefined;
  stale: boolean;
  busy: boolean;
  onSet: (b: Bumper | null) => void;
  onListen: () => void;
  onError: (msg: string) => void;
}> = ({ id, label, placeholder, bumper, stale, busy, onSet, onListen, onError }) => {
  const voice = bumper?.voice ?? VOICES[0];
  const display = bumper?.display ?? "big";
  const speech = bumper?.speech ?? null;
  const on = bumperOn(bumper);
  return (
    <div className={`bumper${bumper && !on ? " off" : ""}`}>
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          disabled={busy || !bumper}
          onChange={(e) => bumper && onSet(withBumper(bumper, { text: bumper.text, speech, voice, display, enabled: e.target.checked }))}
        />
        <span>{bumper ? `Có ${id} trong video` : `Có ${id} trong video (nhập câu bên dưới để bật)`}</span>
      </label>
      <Field label={label} id={`b-${id}`} wide>
        <input
          id={`b-${id}`}
          value={bumper?.text ?? ""}
          maxLength={600}
          disabled={busy}
          placeholder={placeholder}
          onChange={(e) => onSet(withBumper(bumper, { text: e.target.value, speech, voice, display }))}
        />
      </Field>
      {bumper && (
        <SpeechBox id={`bs-${id}`} title={label} text={bumper.text} speech={speech} disabled={busy}
          onChange={(v) => onSet(withBumper(bumper, { text: bumper.text, speech: v, voice, display }))} />
      )}
      <div className="form-grid two">
        <Field label="Giọng" id={`bv-${id}`}>
          <VoicePicker id={`bv-${id}`} label={`Giọng ${label}`} value={voice} disabled={busy || !bumper} onError={onError}
            onChange={(v) => onSet(withBumper(bumper, { text: bumper?.text ?? "", speech, voice: v, display }))} />
        </Field>
        <Field label="Hiển thị" id={`bd-${id}`}>
          <select id={`bd-${id}`} value={display} disabled={busy || !bumper} onChange={(e) => onSet(withBumper(bumper, { text: bumper?.text ?? "", speech, voice, display: e.target.value as Bumper["display"] }))}>
            <option value="big">Chữ lớn giữa màn</option>
            <option value="logo">Màn logo kênh + câu đọc</option>
            <option value="voice">Chỉ đọc, không chữ</option>
          </select>
        </Field>
      </div>
      {bumper && (
        <div className="row-inline small">
          {!on
            ? <span className="muted">Đang tắt — không có trong video (giữ lời để bật lại)</span>
            : stale ? <span className="stale-tag">cần tạo giọng</span> : <span className="muted">{bumper.duration.toFixed(1)}s</span>}
          <button type="button" className="icon" aria-label={`Nghe ${label}`} disabled={stale || !bumper.audio || bumper.duration <= 0} onClick={onListen}>▶</button>
        </div>
      )}
    </div>
  );
};

export const IntroTab: React.FC<Props> = ({ draft, stale, busy, onChange, onListen, saveDefault, onSaveDefault, onError }) => (
  <div className="form-stack pad">
    <BumperField
      id="intro"
      label="Câu mở đầu (hook)"
      placeholder="VD: Bài này đang gây tranh cãi trên Threads…"
      bumper={draft.intro}
      stale={stale.includes("intro")}
      busy={busy}
      onSet={(b) => onChange({ intro: b })}
      onListen={() => onListen("intro")}
      onError={onError}
    />
    <BumperField
      id="outro"
      label="Câu kết (outro)"
      placeholder="VD: Bạn đứng về phía ai? Follow để xem phần sau."
      bumper={draft.outro}
      stale={stale.includes("outro")}
      busy={busy}
      onSet={(b) => onChange({ outro: b })}
      onListen={() => onListen("outro")}
      onError={onError}
    />
    <label className="check">
      <input type="checkbox" checked={saveDefault} onChange={(e) => onSaveDefault(e.target.checked)} />
      <span>Dùng làm mẫu mặc định cho video mới (nền, nhạc, gap, giao diện, intro/outro — lưu khi bấm Lưu timeline)</span>
    </label>
  </div>
);
