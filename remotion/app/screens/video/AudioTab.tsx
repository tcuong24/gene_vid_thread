import React, { useState } from "react";
import { AssetPicker } from "../../components/AssetPicker";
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
  const [picking, setPicking] = useState<"" | "bg" | "music">("");
  const music = draft.music ?? null;
  const bgValue = draft.bg === MISSING_BG ? "" : draft.bg;
  const duck = music?.duck ?? DEFAULT_DUCK;
  const setMusic = (patch: Partial<NonNullable<Timeline["music"]>>) => music && onChange({ music: { ...music, ...patch } });

  return (
    <div className="form-grid two pad">
      <Field label="Video nền" id="a1">
        <div className="folder-pick">
          <input id="a1" readOnly value={bgValue || "Không có (khung báo thiếu)"} title={bgValue} onClick={() => setPicking("bg")} />
          <button type="button" className="pill" onClick={() => setPicking("bg")}>Chọn…</button>
        </div>
      </Field>
      <Field label="Nhạc nền" id="a2">
        <div className="folder-pick">
          <input id="a2" readOnly value={music?.file ?? "Không nhạc"} title={music?.file ?? ""} onClick={() => setPicking("music")} />
          <button type="button" className="pill" onClick={() => setPicking("music")}>Chọn…</button>
        </div>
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
      {picking === "bg" && (
        <AssetPicker kind="bg" value={bgValue} allowNone noneLabel="Không có video nền" onClose={() => setPicking("")}
          onPick={(p) => { onChange({ bg: p || MISSING_BG }); setPicking(""); }} />
      )}
      {picking === "music" && (
        <AssetPicker kind="music" value={music?.file ?? ""} allowNone noneLabel="Không nhạc" onClose={() => setPicking("")}
          onPick={(p) => { onChange({ music: p ? { file: p, volume: music?.volume ?? 0.3, duck: music?.duck ?? null } : null }); setPicking(""); }} />
      )}
    </div>
  );
};
