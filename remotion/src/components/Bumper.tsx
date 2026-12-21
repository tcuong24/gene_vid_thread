import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/google-fonts/BeVietnamPro";
import type { Bumper as BumperData } from "../types";
import { BrandCard } from "./BrandLogo";

const { fontFamily } = loadFont("normal", {
  weights: ["800"],
  subsets: ["latin", "vietnamese"],
});

/** Intro / outro: "big" = chữ lớn giữa màn; "voice" = chỉ đọc (không vẽ gì, nền vẫn chạy); "logo" = màn logo kênh */
export const Bumper: React.FC<{ bumper: BumperData }> = ({ bumper }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (bumper.display === "logo") return <BrandCard text={bumper.text} />;
  if (bumper.display !== "big") return null;

  const enter = spring({ frame, fps, config: { damping: 14, stiffness: 120 } });
  const scale = interpolate(enter, [0, 1], [0.85, 1]);
  const opacity = interpolate(enter, [0, 1], [0, 1]);
  // Câu dài → chữ nhỏ lại để vẫn nằm trong khung
  const fontSize = bumper.text.length > 120 ? 58 : bumper.text.length > 60 ? 70 : 84;

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        paddingInline: 70,
        background: "rgba(0,0,0,0.35)",
      }}
    >
      <div
        style={{
          fontFamily,
          fontWeight: 800,
          fontSize,
          lineHeight: 1.25,
          color: "#fff",
          textAlign: "center",
          transform: `scale(${scale})`,
          opacity,
          textShadow:
            "0 0 12px rgba(0,0,0,0.9), 0 3px 0 #000, 3px 0 0 #000, -3px 0 0 #000, 0 -3px 0 #000",
        }}
      >
        {bumper.text}
      </div>
    </AbsoluteFill>
  );
};
