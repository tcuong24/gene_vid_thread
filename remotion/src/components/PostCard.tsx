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

export const PostCard: React.FC<Props> = ({
  author,
  text,
  likes = 0,
  anonymize,
  look = DEFAULT_STYLE,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const y = interpolate(enter, [0, 1], [60, 0]);
  const opacity = interpolate(enter, [0, 1], [0, 1]);
  const name = displayName(author, anonymize);
  const initial = (author[0] || "?").toUpperCase();
  const theme = cardTheme(look.card, "post");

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
          borderRadius: 28,
          padding: "36px 40px",
          ...theme.card,
          transform: `translateY(${y}px)`,
          opacity,
          fontFamily: "system-ui, sans-serif",
          color: theme.text,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: "50%",
              background: theme.avatar,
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
            <div style={{ fontSize: 22, color: theme.muted }}>Threads</div>
          </div>
        </div>
        <div
          style={{
            marginTop: 28,
            fontSize: look.font_size,
            lineHeight: 1.45,
            whiteSpace: "pre-wrap",
          }}
        >
          {text}
        </div>
        <div style={{ marginTop: 28, fontSize: 24, color: theme.muted }}>
          ♥ {likes.toLocaleString("vi-VN")}
        </div>
      </div>
    </AbsoluteFill>
  );
};
