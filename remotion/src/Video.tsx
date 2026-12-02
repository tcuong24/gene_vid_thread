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
import { Bumper } from "./components/Bumper";
import { Captions } from "./components/Captions";
import { CommentCard } from "./components/CommentCard";
import { MemeOverlay } from "./components/MemeOverlay";
import { MissingAsset, isMissingPath, warnMissing } from "./components/MissingAsset";
import { PostCard } from "./components/PostCard";
import {
  DEFAULT_DUCK,
  DEFAULT_STYLE,
  partStarts,
  timelineParts,
  type Segment,
  type Style,
  type VideoProps,
} from "./types";

const SegmentVisual: React.FC<{
  segment: Segment;
  anonymize?: boolean;
  look: Style;
}> = ({ segment, anonymize, look }) => {
  return (
    <AbsoluteFill>
      {segment.kind === "post" ? (
        <PostCard
          author={segment.author}
          text={segment.text}
          anonymize={anonymize}
          look={look}
        />
      ) : (
        <CommentCard
          author={segment.author}
          text={segment.text}
          anonymize={anonymize}
          look={look}
        />
      )}
      {look.caption !== "off" ? (
        <Captions words={segment.words} relative mode={look.caption} pos={look.caption_pos} />
      ) : null}
      {segment.meme ? <MemeOverlay meme={segment.meme} /> : null}
    </AbsoluteFill>
  );
};

export const Video: React.FC<VideoProps> = ({ timeline, anonymize }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const look = timeline.style ?? DEFAULT_STYLE;
  const parts = useMemo(() => timelineParts(timeline), [timeline]);
  const starts = useMemo(() => partStarts(timeline), [timeline]);

  const tSec = frame / fps;

  // Hạ nhạc nền (mặc định còn 40%) khi đang trong khoảng có giọng — kể cả intro/outro
  const inVoice = parts.some((p, i) => {
    const start = starts[i] ?? 0;
    return tSec >= start && tSec < start + p.duration;
  });
  const duck = timeline.music?.duck ?? DEFAULT_DUCK;
  const musicVolume = (timeline.music?.volume ?? 0.3) * (inVoice ? duck : 1);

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

      {parts.map((part, i) => {
        const startSec = starts[i] ?? 0;
        const startFrame = Math.round(startSec * fps);
        const durFrames = Math.max(1, Math.round(part.duration * fps));
        const audio = part.kind === "segment" ? part.segment.audio : part.bumper.audio;

        return (
          <Sequence
            key={part.id}
            from={startFrame}
            durationInFrames={durFrames}
            name={part.id}
          >
            {part.kind === "segment" ? (
              <SegmentVisual segment={part.segment} anonymize={anonymize} look={look} />
            ) : (
              <Bumper bumper={part.bumper} />
            )}

            {!isMissingPath(audio) ? (
              <Audio src={staticFile(audio)} />
            ) : (
              <MissingAsset path={audio} label="Thiếu audio segment" />
            )}

            {part.kind === "segment" && part.segment.sfx && !isMissingPath(part.segment.sfx.file) ? (
              <Sequence
                from={Math.round(part.segment.sfx.at * fps)}
                durationInFrames={Math.max(1, Math.round(2 * fps))}
              >
                <Audio
                  src={staticFile(part.segment.sfx.file)}
                  volume={part.segment.sfx.volume ?? 0.9}
                />
              </Sequence>
            ) : null}
            {part.kind === "segment" && part.segment.sfx && isMissingPath(part.segment.sfx.file)
              ? (warnMissing("sfx", part.segment.sfx.file), null)
              : null}
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
