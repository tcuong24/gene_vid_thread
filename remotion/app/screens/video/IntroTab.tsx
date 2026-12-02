import React from "react";
import { VOICES } from "../../config";
import { Field } from "../../ui";
import type { Bumper, Timeline } from "../../../src/types";
import { withBumper } from "./draft";

type Props = {
  draft: Timeline;
  stale: string[];
  busy: boolean;
  onChange: (patch: Partial<Timeline>) => void;
  onListen: (partId: string) => void;
  saveDefault: boolean;
  onSaveDefault: (on: boolean) => void;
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
}> = ({ id, label, placeholder, bumper, stale, busy, onSet, onListen }) => {
  const voice = bumper?.voice ?? VOICES[0];
  const display = bumper?.display ?? "big";
  return (
    <div className="bumper">
      <Field label={label} id={`b-${id}`} wide>
        <input
          id={`b-${id}`}
          value={bumper?.text ?? ""}
          maxLength={600}
          disabled={busy}
          placeholder={placeholder}
          onChange={(e) => onSet(withBumper(bumper, { text: e.target.value, voice, display }))}
        />
      </Field>
      <div className="form-grid two">
        <Field label="Giọng" id={`bv-${id}`}>
          <select id={`bv-${id}`} value={voice} disabled={busy || !bumper} onChange={(e) => onSet(withBumper(bumper, { text: bumper?.text ?? "", voice: e.target.value, display }))}>
            {VOICES.map((v) => (<option key={v}>{v}</option>))}
          </select>
        </Field>
        <Field label="Hiển thị" id={`bd-${id}`}>
          <select id={`bd-${id}`} value={display} disabled={busy || !bumper} onChange={(e) => onSet(withBumper(bumper, { text: bumper?.text ?? "", voice, display: e.target.value as Bumper["display"] }))}>
            <option value="big">Chữ lớn giữa màn</option>
            <option value="voice">Chỉ đọc, không chữ</option>
          </select>
        </Field>
      </div>
      {bumper && (
        <div className="row-inline small">
          {stale ? <span className="stale-tag">cần tạo giọng</span> : <span className="muted">{bumper.duration.toFixed(1)}s</span>}
          <button type="button" className="icon" aria-label={`Nghe ${label}`} disabled={stale} onClick={onListen}>▶</button>
        </div>
      )}
    </div>
  );
};

export const IntroTab: React.FC<Props> = ({ draft, stale, busy, onChange, onListen, saveDefault, onSaveDefault }) => (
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
    />
    <label className="check">
      <input type="checkbox" checked={saveDefault} onChange={(e) => onSaveDefault(e.target.checked)} />
      <span>Dùng làm mẫu mặc định cho video mới (nền, nhạc, gap, giao diện, intro/outro — lưu khi bấm Lưu timeline)</span>
    </label>
  </div>
);
