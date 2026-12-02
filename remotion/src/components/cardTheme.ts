import type React from "react";
import type { Style } from "../types";

type Theme = {
  card: React.CSSProperties;
  text: string;
  muted: string;
  avatar: string;
};

// dark = giao diện cũ (trước khi có Style) — giữ y nguyên để video cũ render như trước
export function cardTheme(card: Style["card"], kind: "post" | "comment"): Theme {
  if (card === "light") {
    return {
      card: {
        background: "rgba(255,255,255,0.97)",
        border: "1px solid rgba(0,0,0,0.08)",
        boxShadow: "0 24px 60px rgba(0,0,0,0.35)",
      },
      text: "#101010",
      muted: "#6b6b6b",
      avatar: "linear-gradient(135deg,#d9d9d9,#a8a8a8)",
    };
  }
  if (card === "glass") {
    return {
      card: {
        background: "rgba(255,255,255,0.14)",
        border: "1px solid rgba(255,255,255,0.28)",
        backdropFilter: "blur(18px)",
        boxShadow: "0 24px 60px rgba(0,0,0,0.3)",
      },
      text: "#ffffff",
      muted: "rgba(255,255,255,0.75)",
      avatar: "linear-gradient(135deg,rgba(255,255,255,0.5),rgba(255,255,255,0.15))",
    };
  }
  return kind === "post"
    ? {
        card: {
          background: "rgba(20,20,22,0.88)",
          border: "1px solid rgba(255,255,255,0.08)",
          boxShadow: "0 24px 60px rgba(0,0,0,0.45)",
        },
        text: "#f5f5f5",
        muted: "#9a9a9a",
        avatar: "linear-gradient(135deg,#444,#222)",
      }
    : {
        card: {
          background: "rgba(28,28,32,0.92)",
          border: "1px solid rgba(255,255,255,0.1)",
        },
        text: "#f2f2f2",
        muted: "#aaa",
        avatar: "linear-gradient(135deg,#555,#2a2a2a)",
      };
}
