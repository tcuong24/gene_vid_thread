import React, { forwardRef, useMemo } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import { Video } from "../../../src/Video";
import { totalDurationSeconds, type Timeline } from "../../../src/types";

type Props = { project: string; timeline: Timeline | null; anonymize: boolean };

// Dùng lại đúng component Video của composition ThreadsVideo → bản nháp hiện y như khi render
export const PreviewPlayer = forwardRef<PlayerRef, Props>(({ project, timeline, anonymize }, ref) => {
  const inputProps = useMemo(() => (timeline ? { project, timeline, anonymize } : null), [project, timeline, anonymize]);

  if (!timeline || !inputProps || timeline.segments.length === 0) {
    return <div className="player-empty muted">Chưa có timeline — bấm Build để tạo giọng.</div>;
  }
  const fps = timeline.fps || 30;
  const durationInFrames = Math.max(1, Math.ceil(totalDurationSeconds(timeline) * fps));

  return (
    <Player
      ref={ref}
      component={Video}
      inputProps={inputProps}
      durationInFrames={durationInFrames}
      fps={fps}
      compositionWidth={1080}
      compositionHeight={1920}
      className="player-box"
      style={{ width: "100%", aspectRatio: "9 / 16" }}
      controls
      acknowledgeRemotionLicense
    />
  );
});
PreviewPlayer.displayName = "PreviewPlayer";
