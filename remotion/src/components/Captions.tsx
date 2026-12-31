import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/google-fonts/Montserrat";
import type { Style, Word } from "../types";

// Caption: Montserrat Black chữ HOA (chốt 2026-12-09)
const { fontFamily } = loadFont("normal", {
  weights: ["900"],
  subsets: ["latin", "vietnamese"],
});

type Props = {
  words: Word[];
  /** giây — mốc bắt đầu segment trong composition (không dùng nếu frame đã relative) */
  segmentStartSec?: number;
  /** nếu true: frame hiện tại đã relative đầu Sequence */
  relative?: boolean;
  /** word = cửa sổ ~5 từ, tô vàng từ đang đọc; line = cụm ~8 từ chữ trắng, không tô */
  mode?: Exclude<Style["caption"], "off">;
  pos?: Style["caption_pos"];
};

// Viền chữ đọc rõ trên mọi nền
const OUTLINE =
  "0 0 8px rgba(0,0,0,0.9), 0 2px 0 #000, 2px 0 0 #000, -2px 0 0 #000, 0 -2px 0 #000, 3px 3px 0 #000";

const LINE_SIZE = 8;

const POS_STYLE: Record<Style["caption_pos"], React.CSSProperties> = {
  // Phụ đề nhỏ phía trên thẻ (thẻ bắt đầu ở y≈300)
  top: { justifyContent: "flex-start", paddingTop: 120 },
  bottom: { justifyContent: "flex-end", paddingBottom: 160 },
  middle: { justifyContent: "center" },
  // Dưới vùng card (card comment canh giữa hơi lệch lên, card post bắt đầu ở y=220)
  below: { justifyContent: "flex-start", paddingTop: 1260 },
};

export const Captions: React.FC<Props> = ({
  words,
  segmentStartSec = 0,
  relative = true,
  mode = "word",
  pos = "bottom",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = relative ? frame / fps : frame / fps - segmentStartSec;

  if (!words.length) return null;
  const small = pos === "top";

  // Từ cuối cùng đã bắt đầu đọc. Từ có thể không liền nhau (chỗ nghỉ giữa câu, xem `paced_word_timings`
  // trong pipeline/tts.py) → trong lúc nghỉ giữ từ vừa đọc; qua hết thì giữ từ cuối; chưa tới từ đầu → -1
  let highlight = -1;
  for (let i = 0; i < words.length && t >= words[i].start; i++) highlight = i;

  let start: number;
  let visible: Word[];
  if (mode === "line") {
    // Cụm cố định theo từ đang đọc (không trượt từng từ) → đọc như phụ đề
    start = Math.floor(Math.max(0, highlight) / LINE_SIZE) * LINE_SIZE;
    visible = words.slice(start, start + LINE_SIZE);
  } else {
    // Hiện cửa sổ ~5 từ quanh từ đang đọc
    start = Math.max(0, highlight - 2);
    visible = words.slice(start, start + 5);
  }

  return (
    <AbsoluteFill
      style={{
        alignItems: "center",
        paddingInline: 40,
        ...POS_STYLE[pos],
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          gap: "10px 14px",
          maxWidth: 980,
          fontFamily,
          fontWeight: 900,
          textTransform: "uppercase",
          // chữ HOA Montserrat rộng hơn Be Vietnam Pro nên nhỏ lại một chút để giữ số dòng
          fontSize: small ? 36 : mode === "line" ? 42 : 48,
          lineHeight: 1.25,
          textAlign: "center",
        }}
      >
        {visible.map((w, i) => {
          const globalIndex = start + i;
          const on = mode === "word" && globalIndex === highlight;
          return (
            <span
              key={`${globalIndex}-${w.start}`}
              style={{
                color: on ? "#FFE566" : "#FFFFFF",
                transform: on ? "scale(1.08)" : "scale(1)",
                display: "inline-block",
                textShadow: OUTLINE,
                transition: "none",
              }}
            >
              {w.text}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
