import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { DEFAULT_STYLE, type Style } from "../types";
import { cardTheme } from "./cardTheme";

type Props = {
  author: string;
  text: string;
  likes?: number;
  anonymize?: boolean;
  look?: Style;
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
  look = DEFAULT_STYLE,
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
  const theme = cardTheme(look.card, "comment");
  // Comment nhỏ hơn bài gốc 4px (mặc định 36 → 32 như cũ)
  const fontSize = look.font_size - 4;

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
          borderRadius: 24,
          padding: "28px 32px",
          ...theme.card,
          transform: `translateY(${y}px) scale(${interpolate(enter, [0, 1], [0.96, 1])})`,
          opacity,
          fontFamily: "system-ui, sans-serif",
          color: theme.text,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: "50%",
              background: theme.avatar,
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
            fontSize,
            lineHeight: 1.4,
            whiteSpace: "pre-wrap",
          }}
        >
          {text}
        </div>
        <div style={{ marginTop: 18, fontSize: 22, color: theme.muted }}>
          ♥ {likes.toLocaleString("vi-VN")}
        </div>
      </div>
    </AbsoluteFill>
  );
};
