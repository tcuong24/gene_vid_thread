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

export const PostCard: React.FC<Props> = ({
  author,
  text,
  likes = 0,
  anonymize,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const y = interpolate(enter, [0, 1], [60, 0]);
  const opacity = interpolate(enter, [0, 1], [0, 1]);
  const name = displayName(author, anonymize);
  const initial = (author[0] || "?").toUpperCase();

  return (
    <AbsoluteFill
      style={{
        justifyContent: "flex-start",
        alignItems: "center",
        paddingTop: 220,
        paddingInline: 48,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 960,
          background: "rgba(20,20,22,0.88)",
          borderRadius: 28,
          padding: "36px 40px",
          border: "1px solid rgba(255,255,255,0.08)",
          transform: `translateY(${y}px)`,
          opacity,
          boxShadow: "0 24px 60px rgba(0,0,0,0.45)",
          fontFamily: "system-ui, sans-serif",
          color: "#f5f5f5",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: "50%",
              background: "linear-gradient(135deg,#444,#222)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 32,
              fontWeight: 700,
            }}
          >
            {initial}
          </div>
          <div>
            <div style={{ fontSize: 30, fontWeight: 700 }}>{name}</div>
            <div style={{ fontSize: 22, color: "#9a9a9a" }}>Threads</div>
          </div>
        </div>
        <div
          style={{
            marginTop: 28,
            fontSize: 36,
            lineHeight: 1.45,
            whiteSpace: "pre-wrap",
          }}
        >
          {text}
        </div>
        <div style={{ marginTop: 28, fontSize: 24, color: "#b0b0b0" }}>
          ♥ {likes.toLocaleString("vi-VN")}
        </div>
      </div>
    </AbsoluteFill>
  );
};
