import React from "react";
import { Field, Switch } from "../../ui";
import type { Style } from "../../../src/types";

type Props = {
  look: Style;
  onLook: (patch: Partial<Style>) => void;
  anonymize: boolean;
  onAnonymize: (on: boolean) => void;
};

// Mẫu nhanh: một cú bấm ra kiểu đã chốt, sau đó vẫn chỉnh từng ô được
const PRESETS: { label: string; hint: string; style: Style }[] = [
  {
    label: "Kiểu video Threads",
    hint: "thẻ Threads tối, phụ đề nhỏ phía trên, meme dưới thẻ",
    style: { card: "dark", font_size: 36, caption: "line", caption_pos: "top" },
  },
  {
    label: "Threads sáng",
    hint: "thẻ trắng, phụ đề từng từ gần đáy",
    style: { card: "light", font_size: 36, caption: "word", caption_pos: "bottom" },
  },
  {
    label: "Chỉ thẻ",
    hint: "không phụ đề, chữ thẻ to hơn",
    style: { card: "dark", font_size: 42, caption: "off", caption_pos: "bottom" },
  },
];

const same = (a: Style, b: Style) =>
  a.card === b.card && a.font_size === b.font_size && a.caption === b.caption && a.caption_pos === b.caption_pos;

export const LookTab: React.FC<Props> = ({ look, onLook, anonymize, onAnonymize }) => (
  <div className="form-grid two pad">
    <div className="wide">
      <div className="row-inline" role="group" aria-label="Mẫu giao diện">
        {PRESETS.map((p) => (
          <button key={p.label} type="button" title={p.hint} className={`chip ${same(look, p.style) ? "on" : ""}`} onClick={() => onLook(p.style)}>
            {p.label}
          </button>
        ))}
      </div>
    </div>
    <Field label="Kiểu thẻ" id="l1">
      <select id="l1" value={look.card} onChange={(e) => onLook({ card: e.target.value as Style["card"] })}>
        <option value="dark">Threads tối</option>
        <option value="light">Threads sáng</option>
        <option value="glass">Trong suốt mờ</option>
      </select>
    </Field>
    <Field label={`Cỡ chữ thẻ: ${look.font_size}px (comment nhỏ hơn 4px)`} id="l2">
      <input id="l2" type="range" min={28} max={64} value={look.font_size} onChange={(e) => onLook({ font_size: Number(e.target.value) })} />
    </Field>
    <Field label="Phụ đề" id="l3">
      <select id="l3" value={look.caption} onChange={(e) => onLook({ caption: e.target.value as Style["caption"] })}>
        <option value="word">Từng từ, tô vàng từ đang đọc</option>
        <option value="line">Cả câu, chữ trắng viền đen</option>
        <option value="off">Tắt phụ đề</option>
      </select>
    </Field>
    <Field label="Vị trí phụ đề" id="l4">
      <select id="l4" value={look.caption_pos} disabled={look.caption === "off"} onChange={(e) => onLook({ caption_pos: e.target.value as Style["caption_pos"] })}>
        <option value="top">Trên thẻ (nhỏ)</option>
        <option value="bottom">Gần đáy</option>
        <option value="middle">Giữa màn</option>
        <option value="below">Dưới thẻ</option>
      </select>
    </Field>
    <Field label={`Tốc độ hiệu ứng ảnh chat: ${(look.chat_anim ?? 0.75).toFixed(2)}s`} id="l5">
      <input id="l5" type="range" min={20} max={300} step={5} value={Math.round((look.chat_anim ?? 0.75) * 100)}
        onChange={(e) => onLook({ chat_anim: Number(e.target.value) / 100 })} />
    </Field>
    <div className="row-inline">
      <Switch on={look.chat_head ?? true} label="Giữ thanh tên người chat" onChange={(on) => onLook({ chat_head: on })} />
      <span><strong>Giữ thanh tên</strong> <span className="muted">— đầu ảnh chat (tên, ảnh đại diện)</span></span>
    </div>
    <div className="row-inline">
      <Switch on={(look.post_reveal ?? "sentence") === "sentence"} label="Hiện bài theo câu" onChange={(on) => onLook({ post_reveal: on ? "sentence" : "off" })} />
      <span><strong>Hiện bài theo câu</strong> <span className="muted">— tắt thì mỗi phần của bài hiện cả một lần</span></span>
    </div>
    <div className="row-inline">
      <Switch on={look.chat_caption ?? false} label="Phụ đề cho ảnh chat" onChange={(on) => onLook({ chat_caption: on })} />
      <span><strong>Phụ đề cho ảnh chat</strong> <span className="muted">— mặc định tắt vì chữ đã nằm trên ảnh</span></span>
    </div>
    <div className="row-inline">
      <Switch on={look.logo ?? false} label="Logo kênh trên video" onChange={(on) => onLook({ logo: on })} />
      <span><strong>Logo kênh trên video</strong> <span className="muted">— tách cà phê eachstory, giữa đỉnh khung</span></span>
    </div>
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
