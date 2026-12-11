import React, { useEffect, useId, useState } from "react";
import { VOICES } from "../../config";

// Một trình phát dùng chung: bấm nghe ở ô khác thì tiếng đang phát dừng lại.
// Trạng thái phát gửi cho mọi ô: "" | "loading:<ô>" | "<ô>" (ô = useId của VoicePicker)
let player: HTMLAudioElement | null = null;
const listeners = new Set<(playing: string) => void>();
const announce = (v: string) => listeners.forEach((fn) => fn(v));

/** Câu demo ngắn của giọng; server tạo lần đầu (VieNeu có thể mất ~10s) rồi lấy cache */
function playDemo(owner: string, voice: string, onError: (msg: string) => void) {
  player?.pause();
  const audio = new Audio(`/api/voice-preview?voice=${encodeURIComponent(voice)}`);
  player = audio;
  announce(`loading:${owner}`);
  audio.oncanplay = () => player === audio && announce(owner);
  audio.onended = () => player === audio && announce("");
  audio.onerror = () => {
    if (player !== audio) return;
    announce("");
    onError(`Không nghe thử được ${voice} (API chưa chạy hoặc giọng lỗi).`);
  };
  void audio.play().catch(() => undefined);
}

function stopDemo() {
  player?.pause();
  player = null;
  announce("");
}

type Props = {
  id?: string;
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (voice: string) => void;
  onError?: (msg: string) => void;
};

/** Ô chọn giọng + nút 🔊 nghe thử câu demo của giọng đang chọn */
export const VoicePicker: React.FC<Props> = ({ id, label, value, disabled, onChange, onError = console.warn }) => {
  const owner = useId(); // chỉ nút được bấm sáng, không phải mọi ô cùng giọng
  const [playing, setPlaying] = useState("");
  useEffect(() => {
    listeners.add(setPlaying);
    return () => void listeners.delete(setPlaying);
  }, []);
  const loading = playing === `loading:${owner}`;
  const on = playing === owner;

  return (
    <span className="voice-picker">
      <select id={id} aria-label={id ? undefined : label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {!VOICES.includes(value) && <option>{value}</option>}
        {VOICES.map((v) => (<option key={v}>{v}</option>))}
      </select>
      <button
        type="button"
        className={`icon voice-demo ${on ? "on" : ""}`}
        aria-label={on || loading ? `Dừng nghe thử ${value}` : `Nghe thử giọng ${value}`}
        title={loading ? "Đang tạo câu demo…" : on ? "Dừng" : "Nghe thử giọng"}
        onClick={() => (on || loading ? stopDemo() : playDemo(owner, value, onError))}
      >
        {loading ? "…" : on ? "■" : "🔊"}
      </button>
    </span>
  );
};
