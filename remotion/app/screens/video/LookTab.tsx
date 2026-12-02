import React from "react";
import { Field, Switch } from "../../ui";
import type { Style } from "../../../src/types";

type Props = {
  look: Style;
  onLook: (patch: Partial<Style>) => void;
  anonymize: boolean;
  onAnonymize: (on: boolean) => void;
};

export const LookTab: React.FC<Props> = ({ look, onLook, anonymize, onAnonymize }) => (
  <div className="form-grid two pad">
    <Field label="Kiểu card" id="l1">
      <select id="l1" value={look.card} onChange={(e) => onLook({ card: e.target.value as Style["card"] })}>
        <option value="dark">Tối</option>
        <option value="light">Sáng (giống Threads)</option>
        <option value="glass">Trong suốt mờ</option>
      </select>
    </Field>
    <Field label={`Cỡ chữ card: ${look.font_size}px`} id="l2">
      <input id="l2" type="range" min={28} max={64} value={look.font_size} onChange={(e) => onLook({ font_size: Number(e.target.value) })} />
    </Field>
    <Field label="Kiểu caption" id="l3">
      <select id="l3" value={look.caption} onChange={(e) => onLook({ caption: e.target.value as Style["caption"] })}>
        <option value="word">Từng từ, tô vàng từ đang đọc</option>
        <option value="line">Cả câu, chữ trắng viền đen</option>
        <option value="off">Tắt caption</option>
      </select>
    </Field>
    <Field label="Vị trí caption" id="l4">
      <select id="l4" value={look.caption_pos} disabled={look.caption === "off"} onChange={(e) => onLook({ caption_pos: e.target.value as Style["caption_pos"] })}>
        <option value="bottom">Gần đáy</option>
        <option value="middle">Giữa màn</option>
        <option value="below">Dưới card</option>
      </select>
    </Field>
    <div className="wide">
      <div className="row-inline">
        <Switch on={anonymize} label="Ẩn tên tác giả" onChange={onAnonymize} />
        <span>
          <strong>Ẩn tên tác giả</strong>{" "}
          <span className="muted">— tên hiện dạng “a***z”; áp cho Player và lần render tiếp theo (không lưu vào timeline)</span>
        </span>
      </div>
    </div>
  </div>
);
