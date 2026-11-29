import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Audio,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { Background } from "./components/Background";
import { Captions } from "./components/Captions";
import { CommentCard } from "./components/CommentCard";
import { MemeOverlay } from "./components/MemeOverlay";
import { MissingAsset, isMissingPath, warnMissing } from "./components/MissingAsset";
import { PostCard } from "./components/PostCard";
import type { Segment, VideoProps } from "./types";

function segmentStarts(segments: Segment[], gap: number): number[] {
  const starts: number[] = [];
  let t = 0;
  for (const s of segments) {
    starts.push(t);
    t += s.duration + gap;
  }
  return starts;
}

const SegmentVisual: React.FC<{
  segment: Segment;
  anonymize?: boolean;
}> = ({ segment, anonymize }) => {
  return (
    <AbsoluteFill>
      {segment.kind === "post" ? (
        <PostCard
          author={segment.author}
          text={segment.text}
          anonymize={anonymize}
        />
      ) : (
        <CommentCard
          author={segment.author}
          text={segment.text}
          anonymize={anonymize}
        />
      )}
      <Captions words={segment.words} relative />
      {segment.meme ? <MemeOverlay meme={segment.meme} /> : null}
    </AbsoluteFill>
  );
};

export const Video: React.FC<VideoProps> = ({ timeline, anonymize }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const starts = useMemo(
    () => segmentStarts(timeline.segments, timeline.gap),
    [timeline.segments, timeline.gap],
  );

  const tSec = frame / fps;

  // Hạ nhạc nền còn 40% khi đang trong khoảng có giọng
  const inVoice = timeline.segments.some((seg, i) => {
    const start = starts[i] ?? 0;
    return tSec >= start && tSec < start + seg.duration;
  });
  const musicVolume =
    (timeline.music?.volume ?? 0.3) * (inVoice ? 0.4 : 1);

  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <Background src={timeline.bg} />

      {timeline.music && !isMissingPath(timeline.music.file) ? (
        <Audio
          src={staticFile(timeline.music.file)}
          volume={musicVolume}
          loop
        />
      ) : null}
      {timeline.music && isMissingPath(timeline.music.file)
        ? (warnMissing("music", timeline.music.file), null)
        : null}

      {timeline.segments.map((seg, i) => {
        const startSec = starts[i] ?? 0;
        const startFrame = Math.round(startSec * fps);
        const durFrames = Math.max(1, Math.round(seg.duration * fps));

        return (
          <Sequence
            key={seg.id}
            from={startFrame}
            durationInFrames={durFrames}
            name={seg.id}
          >
            <SegmentVisual segment={seg} anonymize={anonymize} />

            {!isMissingPath(seg.audio) ? (
              <Audio src={staticFile(seg.audio)} />
            ) : (
              <MissingAsset path={seg.audio} label="Thiếu audio segment" />
            )}

            {seg.sfx && !isMissingPath(seg.sfx.file) ? (
              <Sequence
                from={Math.round(seg.sfx.at * fps)}
                durationInFrames={Math.max(1, Math.round(2 * fps))}
              >
                <Audio
                  src={staticFile(seg.sfx.file)}
                  volume={seg.sfx.volume ?? 0.9}
                />
              </Sequence>
            ) : null}
            {seg.sfx && isMissingPath(seg.sfx.file)
              ? (warnMissing("sfx", seg.sfx.file), null)
              : null}
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
