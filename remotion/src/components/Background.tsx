import React, { useEffect, useState } from "react";
import {
  AbsoluteFill,
  Loop,
  OffthreadVideo,
  staticFile,
  useVideoConfig,
} from "remotion";
import { MissingAsset, isMissingPath, warnMissing } from "./MissingAsset";

type Props = {
  src: string;
  /** frames mỗi vòng lặp bg — mặc định 4s */
  loopFrames?: number;
};

export const Background: React.FC<Props> = ({ src, loopFrames }) => {
  const { fps } = useVideoConfig();
  const [broken, setBroken] = useState(false);
  const missing = isMissingPath(src) || broken;
  const period = loopFrames ?? Math.round(4 * fps);

  useEffect(() => {
    if (isMissingPath(src)) {
      warnMissing("background", src);
    }
  }, [src]);

  if (missing) {
    return (
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(160deg, #0a0a12 0%, #1a1030 45%, #0a2030 100%)",
        }}
      >
        <MissingAsset path={src || "(empty)"} label="Thiếu background video" />
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <Loop durationInFrames={period}>
        <OffthreadVideo
          src={staticFile(src)}
          muted
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
          onError={() => {
            warnMissing("background", src);
            setBroken(true);
          }}
        />
      </Loop>
      <AbsoluteFill style={{ background: "rgba(0,0,0,0.35)" }} />
    </AbsoluteFill>
  );
};
