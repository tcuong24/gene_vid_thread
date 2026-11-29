import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

type Props = {
  author: string;
  text: string;
  likes?: number;
  anonymize?: boolean;
};

function displayName(author: string, anonymize?: boolean): string {
  if (!anonymize) return author;
  if (author.length <= 2) return "***";
  return author[0] + "***" + author[author.length - 1];
}

export const CommentCard: React.FC<Props> = ({
  author,
  text,
  likes = 0,
  anonymize,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 140 },
  });
  const y = interpolate(enter, [0, 1], [80, 0]);
  const opacity = interpolate(enter, [0, 1], [0, 1]);
  const name = displayName(author, anonymize);
  const initial = (author[0] || "?").toUpperCase();

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        paddingInline: 48,
        paddingBottom: 280,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 920,
          background: "rgba(28,28,32,0.92)",
          borderRadius: 24,
          padding: "28px 32px",
          border: "1px solid rgba(255,255,255,0.1)",
          transform: `translateY(${y}px) scale(${interpolate(enter, [0, 1], [0.96, 1])})`,
          opacity,
          fontFamily: "system-ui, sans-serif",
          color: "#f2f2f2",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: "50%",
              background: "linear-gradient(135deg,#555,#2a2a2a)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 24,
              fontWeight: 700,
            }}
          >
            {initial}
          </div>
          <div style={{ fontSize: 26, fontWeight: 650 }}>{name}</div>
        </div>
        <div
          style={{
            marginTop: 18,
            fontSize: 32,
            lineHeight: 1.4,
            whiteSpace: "pre-wrap",
          }}
        >
          {text}
        </div>
        <div style={{ marginTop: 18, fontSize: 22, color: "#aaa" }}>
          ♥ {likes.toLocaleString("vi-VN")}
        </div>
      </div>
    </AbsoluteFill>
  );
};
