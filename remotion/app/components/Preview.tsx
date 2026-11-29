import React from "react";
import { Player } from "@remotion/player";
import { Video } from "../../src/Video";
import { Timeline, totalDurationSeconds } from "../../src/types";

type Props = {
  project: string;
  timeline: Timeline | null;
};

// Dùng lại đúng component Video của composition ThreadsVideo
export const Preview: React.FC<Props> = ({ project, timeline }) => {
  if (!timeline || timeline.segments.length === 0) {
    return (
      <section className="preview card">
        <h3>Xem trước</h3>
        <div className="preview-empty">Chưa có timeline để xem trước.</div>
      </section>
    );
  }

  const fps = timeline.fps || 30;
  const durationInFrames = Math.max(1, Math.ceil(totalDurationSeconds(timeline) * fps));

  return (
    <section className="preview card">
      <h3>
        Xem trước <span className="muted">· {(durationInFrames / fps).toFixed(1)}s</span>
      </h3>
      <Player
        component={Video}
        inputProps={{ project, timeline, anonymize: false }}
        durationInFrames={durationInFrames}
        fps={fps}
        compositionWidth={1080}
        compositionHeight={1920}
        style={{ width: "100%", aspectRatio: "9 / 16", borderRadius: 8, overflow: "hidden" }}
        controls
        acknowledgeRemotionLicense
      />
    </section>
  );
};
