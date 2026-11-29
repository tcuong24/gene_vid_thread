import React from "react";
import { AbsoluteFill } from "remotion";

type Props = {
  path: string;
  label?: string;
};

/** Khung lỗi trong Studio — không crash render. */
export const MissingAsset: React.FC<Props> = ({ path, label }) => {
  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          background: "rgba(180,30,30,0.85)",
          color: "#fff",
          padding: "24px 32px",
          borderRadius: 16,
          maxWidth: 900,
          fontFamily: "sans-serif",
          fontSize: 28,
          textAlign: "center",
          border: "2px solid #ffaaaa",
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: 8 }}>
          {label ?? "Thiếu asset"}
        </div>
        <div style={{ fontSize: 22, opacity: 0.95, wordBreak: "break-all" }}>
          {path}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export function isMissingPath(src: string | undefined | null): boolean {
  if (!src) return true;
  const base = src.split("/").pop() ?? src;
  return base === ".gitkeep" || base.trim() === "";
}

export function warnMissing(kind: string, path: string): void {
  // eslint-disable-next-line no-console
  console.warn(`[threads-video] Thiếu ${kind}: ${path}`);
}
