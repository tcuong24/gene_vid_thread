import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/google-fonts/BeVietnamPro";
import type { Word } from "../types";

const { fontFamily } = loadFont("normal", {
  weights: ["700", "800"],
  subsets: ["latin", "vietnamese"],
});

type Props = {
  words: Word[];
  /** giây — mốc bắt đầu segment trong composition (không dùng nếu frame đã relative) */
  segmentStartSec?: number;
  /** nếu true: frame hiện tại đã relative đầu Sequence */
  relative?: boolean;
};

export const Captions: React.FC<Props> = ({
  words,
  segmentStartSec = 0,
  relative = true,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = relative ? frame / fps : frame / fps - segmentStartSec;

  if (!words.length) return null;

  const activeIndex = words.findIndex((w) => t >= w.start && t < w.end);
  // Nếu đã qua hết, highlight từ cuối
  const highlight =
    activeIndex >= 0
      ? activeIndex
      : t >= (words[words.length - 1]?.end ?? 0)
        ? words.length - 1
        : -1;

  // Hiện cửa sổ ~5 từ quanh từ đang đọc
  const windowSize = 5;
  const start = Math.max(0, highlight - 2);
  const visible = words.slice(start, start + windowSize);

  return (
    <AbsoluteFill
      style={{
        justifyContent: "flex-end",
        alignItems: "center",
        paddingBottom: 160,
        paddingInline: 40,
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
          fontWeight: 800,
          fontSize: 52,
          lineHeight: 1.25,
          textAlign: "center",
        }}
      >
        {visible.map((w, i) => {
          const globalIndex = start + i;
          const on = globalIndex === highlight;
          return (
            <span
              key={`${globalIndex}-${w.start}`}
              style={{
                color: on ? "#FFE566" : "#FFFFFF",
                transform: on ? "scale(1.08)" : "scale(1)",
                display: "inline-block",
                // Viền chữ đọc rõ trên mọi nền
                textShadow:
                  "0 0 8px rgba(0,0,0,0.9), 0 2px 0 #000, 2px 0 0 #000, -2px 0 0 #000, 0 -2px 0 #000, 3px 3px 0 #000",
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
