import React, { useEffect, useState } from "react";
import {
  AbsoluteFill,
  Img,
  OffthreadVideo,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { Gif } from "@remotion/gif";
import type { MemeRef } from "../types";
import { MissingAsset, isMissingPath, warnMissing } from "./MissingAsset";

type Props = {
  meme: MemeRef;
};

function extOf(path: string): string {
  const base = path.split("?")[0] ?? path;
  const i = base.lastIndexOf(".");
  return i >= 0 ? base.slice(i + 1).toLowerCase() : "";
}

export const MemeOverlay: React.FC<Props> = ({ meme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const [broken, setBroken] = useState(false);

  const startFrame = Math.round(meme.at * fps);
  const durFrames = Math.max(1, Math.round(meme.duration * fps));
  const local = frame - startFrame;
  const visible = local >= 0 && local < durFrames;

  useEffect(() => {
    if (isMissingPath(meme.file)) {
      warnMissing("meme", meme.file);
    }
  }, [meme.file]);

  if (!visible) return null;

  const enter = spring({
    frame: local,
    fps,
    config: { damping: 12, stiffness: 160 },
  });
  const scale = interpolate(enter, [0, 1], [0.4, 1]);
  const opacity = interpolate(enter, [0, 1], [0, 1]);

  const top = meme.position === "top" ? "12%" : "38%";

  if (isMissingPath(meme.file) || broken) {
    return (
      <AbsoluteFill style={{ top, height: "40%" }}>
        <MissingAsset path={meme.file} label="Thiếu meme" />
      </AbsoluteFill>
    );
  }

  const src = staticFile(meme.file);
  const ext = extOf(meme.file);
  const commonStyle: React.CSSProperties = {
    width: "72%",
    maxHeight: "100%",
    objectFit: "contain",
    transform: `scale(${scale})`,
    opacity,
    borderRadius: 16,
  };

  return (
    <AbsoluteFill
      style={{
        top,
        height: "42%",
        justifyContent: "flex-start",
        alignItems: "center",
        pointerEvents: "none",
      }}
    >
      {ext === "gif" ? (
        <Gif src={src} style={commonStyle} fit="contain" />
      ) : ext === "mp4" || ext === "webm" || ext === "mov" ? (
        <OffthreadVideo
          src={src}
          muted
          style={commonStyle}
          onError={() => {
            warnMissing("meme", meme.file);
            setBroken(true);
          }}
        />
      ) : (
        <Img
          src={src}
          style={commonStyle}
          onError={() => {
            warnMissing("meme", meme.file);
            setBroken(true);
          }}
        />
      )}
    </AbsoluteFill>
  );
};
