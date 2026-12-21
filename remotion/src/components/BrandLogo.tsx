import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont as loadBody } from "@remotion/google-fonts/BeVietnamPro";
import { loadFont as loadName } from "@remotion/google-fonts/Poppins";

// Poppins không có dấu tiếng Việt → chỉ dùng cho tên kênh; câu tiếng Việt dùng Be Vietnam Pro
const { fontFamily: nameFont } = loadName("normal", { weights: ["600"], subsets: ["latin"] });
const { fontFamily: bodyFont } = loadBody("normal", { weights: ["500", "800"], subsets: ["latin", "vietnamese"] });

export const BRAND = { name: "eachstory", tagline: "Pha ly cà phê, nghe một câu chuyện." };

const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Tách cà phê (cùng nét với brand/eachstory/icon_*.svg, cắt sát hình). `steamSec` có giá trị → khói bay lên theo thời gian. */
const Cup: React.FC<{ height: number; steamSec?: number }> = ({ height, steamSec }) => (
  <svg viewBox="40 22 121 136" height={height} width={(height * 121) / 136} style={{ overflow: "visible", flex: "none" }}>
    <g fill="none" stroke="currentColor" strokeWidth={12} strokeLinecap="round" strokeLinejoin="round">
      <path d="M48 88 H124 V112 A38 38 0 0 1 48 112 Z" fill="currentColor" />
      <path d="M126 97 H134 A19 19 0 0 1 134 135 H118" />
      {[73, 99].map((x, i) => {
        // Hai làn khói nhấp nhô lệch pha nhau
        const wave = steamSec === undefined ? 0 : Math.sin(steamSec * 2.6 + i * 1.5);
        return (
          <path
            key={x}
            strokeWidth={10}
            d={`M${x} 68 c-11 -12.2 11 -21.8 0 -34`}
            transform={`translate(0 ${wave * 2.5})`}
            opacity={1 - (wave + 1) * 0.12}
          />
        );
      })}
    </g>
  </svg>
);

/** Logo nhỏ suốt video: giữa đỉnh khung, trên thẻ (thẻ bắt đầu ở y=140, phụ đề "top" ở y=120). */
export const BrandWatermark: React.FC = () => (
  <AbsoluteFill style={{ alignItems: "center", paddingTop: 42, pointerEvents: "none" }}>
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        color: "#fff",
        opacity: 0.92,
        filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.75))",
      }}
    >
      <div style={{ display: "flex", marginBottom: 10 }}>
        <Cup height={58} />
      </div>
      <span style={{ fontFamily: nameFont, fontWeight: 600, fontSize: 42, lineHeight: 1.2, letterSpacing: "-0.02em" }}>{BRAND.name}</span>
    </div>
  </AbsoluteFill>
);

/** Màn logo (intro/outro `display: "logo"`): nền tối dần, tách nảy vào, rồi tên kênh, khẩu hiệu, câu đang đọc. */
export const BrandCard: React.FC<{ text: string }> = ({ text }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 13, stiffness: 130 } });
  const rise = (delay: number): React.CSSProperties => {
    const p = spring({ frame: frame - delay, fps, config: { damping: 18, stiffness: 110 } });
    return { opacity: interpolate(p, [0, 1], [0, 1], CLAMP), transform: `translateY(${interpolate(p, [0, 1], [36, 0])}px)` };
  };
  // Câu dài → chữ nhỏ lại để vẫn nằm trong khung
  const fontSize = text.length > 160 ? 40 : text.length > 90 ? 46 : 54;

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        // Chừa thêm phía dưới và bên phải cho nút của Shorts/TikTok
        padding: "0 110px 160px",
        color: "#fff",
        textAlign: "center",
        background: `rgba(0,0,0,${interpolate(frame, [0, 0.35 * fps], [0, 0.82], CLAMP)})`,
      }}
    >
      <div style={{ transform: `scale(${interpolate(pop, [0, 1], [0.6, 1])})`, opacity: interpolate(pop, [0, 1], [0, 1], CLAMP) }}>
        <Cup height={300} steamSec={frame / fps} />
      </div>
      <div style={{ ...rise(6), fontFamily: nameFont, fontWeight: 600, fontSize: 124, lineHeight: 1.2, letterSpacing: "-0.02em", marginTop: 36 }}>
        {BRAND.name}
      </div>
      <div style={{ ...rise(12), fontFamily: bodyFont, fontWeight: 500, fontSize: 40, lineHeight: 1.4, color: "#c8c8c8", marginTop: 8 }}>
        {BRAND.tagline}
      </div>
      <div style={{ ...rise(20), fontFamily: bodyFont, fontWeight: 800, fontSize, lineHeight: 1.35, marginTop: 90, textWrap: "balance" }}>
        {/* Mỗi câu một khối để không ngắt dòng giữa hai câu */}
        {text.split(/(?<=[.?!…])\s+/).map((sentence, i) => (
          <div key={i}>{sentence}</div>
        ))}
      </div>
    </AbsoluteFill>
  );
};
