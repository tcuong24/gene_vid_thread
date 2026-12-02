import React from "react";
import type { AssetLists } from "../../api/types";
import { Field } from "../../ui";
import { DEFAULT_DUCK, type Timeline } from "../../../src/types";
import { MISSING_BG } from "./draft";

type Props = {
  draft: Timeline;
  assets: AssetLists;
  onChange: (patch: Partial<Timeline>) => void;
};

export const AudioTab: React.FC<Props> = ({ draft, assets, onChange }) => {
  const music = draft.music ?? null;
  const duck = music?.duck ?? DEFAULT_DUCK;
  const setMusic = (patch: Partial<NonNullable<Timeline["music"]>>) => music && onChange({ music: { ...music, ...patch } });

  return (
    <div className="form-grid two pad">
      <Field label="Video nền" id="a1">
        <select id="a1" value={draft.bg === MISSING_BG ? "" : draft.bg} onChange={(e) => onChange({ bg: e.target.value || MISSING_BG })}>
          <option value="">Không có (khung báo thiếu)</option>
          {assets.bg.map((a) => (<option key={a} value={a}>{a}</option>))}
        </select>
      </Field>
      <Field label="Nhạc nền" id="a2">
        <select
          id="a2"
          value={music?.file ?? ""}
          onChange={(e) => onChange({ music: e.target.value ? { file: e.target.value, volume: music?.volume ?? 0.3, duck: music?.duck ?? null } : null })}
        >
          <option value="">Không nhạc</option>
          {assets.music.map((a) => (<option key={a} value={a}>{a}</option>))}
        </select>
      </Field>
      <Field label={`Âm lượng nhạc: ${(music?.volume ?? 0.3).toFixed(2)}`} id="a3">
        <input id="a3" type="range" min={0} max={100} value={Math.round((music?.volume ?? 0.3) * 100)} disabled={!music} onChange={(e) => setMusic({ volume: Number(e.target.value) / 100 })} />
      </Field>
      <Field label={`Giảm nhạc khi có giọng: ×${duck.toFixed(2)}`} id="a4">
        <input id="a4" type="range" min={0} max={100} value={Math.round(duck * 100)} disabled={!music} onChange={(e) => setMusic({ duck: Number(e.target.value) / 100 })} />
      </Field>
      <Field label={`Khoảng nghỉ giữa đoạn: ${draft.gap.toFixed(1)}s`} id="a5" wide>
        <input id="a5" type="range" min={0} max={20} value={Math.round(draft.gap * 10)} onChange={(e) => onChange({ gap: Number(e.target.value) / 10 })} />
      </Field>
    </div>
  );
};
