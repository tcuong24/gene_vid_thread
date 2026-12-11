import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/google-fonts/Inter";
import type { Style } from "../types";
import { CardAvatar } from "./CardAvatar";

// Thẻ giống ảnh chụp bài Threads: avatar + tên + giờ + "···", lời, hàng icon (tim / bình luận / đăng lại / chia sẻ)
export const { fontFamily } = loadFont("normal", {
  weights: ["400", "600", "700"],
  subsets: ["latin", "vietnamese"],
});

export type Palette = {
  bg: string;
  border: string;
  text: string;
  muted: string;
  avatar: string;
  avatarFg: string;
  badgeBg: string;
  badgeFg: string;
  extra?: React.CSSProperties;
};

// dark / light = màu thật của app Threads; glass giữ kiểu trong suốt cũ
export const PALETTE: Record<Style["card"], Palette> = {
  dark: {
    bg: "#101010",
    border: "rgba(255,255,255,0.10)",
    text: "#f3f5f7",
    muted: "#777777",
    avatar: "#3a3a3a",
    avatarFg: "#8e8e8e",
    badgeBg: "rgba(0,149,246,0.18)",
    badgeFg: "#4cb5f9",
    extra: { boxShadow: "0 18px 50px rgba(0,0,0,0.5)" },
  },
  light: {
    bg: "#ffffff",
    border: "rgba(0,0,0,0.10)",
    text: "#000000",
    muted: "#999999",
    avatar: "#dbdbdb",
    avatarFg: "#ffffff",
    badgeBg: "rgba(0,149,246,0.12)",
    badgeFg: "#0095f6",
    extra: { boxShadow: "0 18px 50px rgba(0,0,0,0.35)" },
  },
  glass: {
    bg: "rgba(20,20,22,0.45)",
    border: "rgba(255,255,255,0.28)",
    text: "#ffffff",
    muted: "rgba(255,255,255,0.7)",
    avatar: "rgba(255,255,255,0.25)",
    avatarFg: "rgba(255,255,255,0.85)",
    badgeBg: "rgba(255,255,255,0.2)",
    badgeFg: "#ffffff",
    extra: { backdropFilter: "blur(18px)", boxShadow: "0 18px 50px rgba(0,0,0,0.3)" },
  },
};

export function displayName(author: string, anonymize?: boolean): string {
  if (!anonymize) return author;
  if (author.length <= 2) return "***";
  return author[0] + "***" + author[author.length - 1];
}

/** 5700 → "5.7K", 12 → "12" (giống cách Threads rút gọn) */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  const [div, unit] = n >= 1_000_000 ? [1_000_000, "M"] : [1000, "K"];
  const v = n / div;
  return `${v >= 10 ? Math.floor(v) : Math.floor(v * 10) / 10}${unit}`;
}

export const Icon: React.FC<{ d: string; size: number; color: string }> = ({ d, size, color }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

export const ICONS = {
  heart: "M12 20.5s-7.5-4.6-9.3-9.3C1.4 7.6 3.7 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.3 0 5.6 3.1 4.3 6.7-1.8 4.7-9.3 9.3-9.3 9.3z",
  comment: "M20.7 16.6A9 9 0 1 0 17 20.3l3.8 1-1.1-4.7z",
  repost: "M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4",
  share: "M21 3 10 14M21 3l-7 18-4-7-7-4 18-7z",
} as const;

/** Nhãn "Tác giả" cạnh tên, khi người comment là tác giả bài */
export const AuthorBadge: React.FC<{ p: Palette; fontSize: number }> = ({ p, fontSize }) => (
  <span
    style={{
      background: p.badgeBg,
      color: p.badgeFg,
      fontSize: Math.round(fontSize * 0.6),
      fontWeight: 600,
      padding: `${Math.round(fontSize / 12)}px ${Math.round(fontSize / 3)}px`,
      borderRadius: 8,
      whiteSpace: "nowrap",
    }}
  >
    Tác giả
  </span>
);

type Props = {
  kind: "post" | "comment";
  author: string;
  text: string;
  likes?: number | null;
  /** comment của chính tác giả bài → nhãn "Tác giả" */
  isAuthor?: boolean;
  anonymize?: boolean;
  /** ảnh đại diện, relative public/ */
  avatar?: string | null;
  look: Style;
};

export const ThreadsCard: React.FC<Props> = ({ kind, author, text, likes, isAuthor, anonymize, avatar, look }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 140 } });
  const p = PALETTE[look.card] ?? PALETTE.dark;
  const post = kind === "post";
  // Cỡ chữ: bài gốc = font_size, comment nhỏ hơn 4px (như trước)
  const fontSize = post ? look.font_size : look.font_size - 4;
  const unit = fontSize / 36; // mọi kích thước khác co giãn theo cỡ chữ
  const iconSize = Math.round(34 * unit);

  return (
    <div
      style={{
        width: "100%",
        background: p.bg,
        border: `1px solid ${p.border}`,
        borderRadius: 26,
        padding: `${Math.round(30 * unit)}px ${Math.round(32 * unit)}px ${Math.round(26 * unit)}px`,
        display: "flex",
        gap: Math.round(20 * unit),
        fontFamily,
        color: p.text,
        opacity: interpolate(enter, [0, 1], [0, 1]),
        transform: `translateY(${interpolate(enter, [0, 1], [50, 0])}px) scale(${interpolate(enter, [0, 1], [0.97, 1])})`,
        ...p.extra,
      }}
    >
      <CardAvatar file={avatar} size={Math.round(66 * unit)} bg={p.avatar} fg={p.avatarFg} anonymize={anonymize} />

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: Math.round(12 * unit), fontSize: Math.round(fontSize * 0.86) }}>
          <span style={{ fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {displayName(author, anonymize)}
          </span>
          {isAuthor && !post ? (
            <AuthorBadge p={p} fontSize={fontSize} />
          ) : null}
          <div style={{ flex: 1 }} />
          <span style={{ color: p.text, fontSize: Math.round(fontSize * 0.9), letterSpacing: 2, lineHeight: 1 }}>···</span>
        </div>

        <div style={{ marginTop: Math.round(8 * unit), fontSize, lineHeight: 1.42, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {text}
        </div>

        <div
          style={{
            marginTop: Math.round(22 * unit),
            display: "flex",
            alignItems: "center",
            gap: Math.round(34 * unit),
            color: p.text,
            fontSize: Math.round(fontSize * 0.7),
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: Math.round(8 * unit) }}>
            <Icon d={ICONS.heart} size={iconSize} color={p.text} />
            {likes ? compactCount(likes) : null}
          </span>
          <Icon d={ICONS.comment} size={iconSize} color={p.text} />
          <Icon d={ICONS.repost} size={iconSize} color={p.text} />
          <Icon d={ICONS.share} size={iconSize} color={p.text} />
        </div>
      </div>
    </div>
  );
};
