import React, { useMemo } from "react";
import {
  getRemotionEnvironment,
  AbsoluteFill,
  Audio,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { Background } from "./components/Background";
import { ChatReveal } from "./components/ChatReveal";
import { CHAT_CARD, MIN_MEME_SPACE, chatAnimOf, chatCardAt, chatGroups, type ChatGroup } from "./chatLayout";
import { ThreadStack } from "./components/ThreadStack";
import { threadGroups } from "./threadLayout";
import { BrandWatermark } from "./components/BrandLogo";
import { Bumper } from "./components/Bumper";
import { Captions } from "./components/Captions";
import { ImageBlock } from "./components/ImageBlock";
import { MemeOverlay } from "./components/MemeOverlay";
import { MissingAsset, isMissingPath, warnMissing } from "./components/MissingAsset";
import { ThreadsCard } from "./components/ThreadsCard";
import {
  DEFAULT_DUCK,
  DEFAULT_STYLE,
  partStarts,
  segmentMemes,
  timelineParts,
  type Segment,
  type Style,
  type VideoProps,
} from "./types";

const SegmentVisual: React.FC<{
  segment: Segment;
  postAuthor?: string;
  anonymize?: boolean;
  look: Style;
  /** thẻ + meme "Dưới thẻ" đã do ThreadStack vẽ (bài, phần tự nối, nhánh comment) */
  stacked: boolean;
}> = ({ segment, postAuthor, anonymize, look, stacked }) => {
  // meme "center" nằm ngay dưới thẻ (không đè lên thẻ dài); "top" vẫn phủ ở trên như cũ.
  // MemeOverlay tự ẩn ngoài [at, at+duration) nên nhiều meme nối nhau chỉ chiếm chỗ khi đang hiện.
  const memes = segmentMemes(segment);
  const below = memes.filter((m) => m.position !== "top");
  const over = memes.filter((m) => m.position === "top");
  if (segment.kind === "image") return <ImageBlock seg={segment} look={look} />;
  if (segment.kind === "text") {
    // Lời tự viết: chữ to giữa màn như intro "big"; meme "Dưới thẻ" xuống phần dưới màn (chữ ở giữa)
    return (
      <AbsoluteFill>
        <Bumper bumper={{ text: segment.text, voice: segment.voice ?? "", display: "big", audio: segment.audio, duration: segment.duration, words: segment.words }} />
        {below.length > 0 ? (
          <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: 220, paddingInline: 44 }}>
            {below.map((m, i) => (
              <MemeOverlay key={`b${i}`} meme={m} inline />
            ))}
          </AbsoluteFill>
        ) : null}
        {over.map((m, i) => (
          <MemeOverlay key={`o${i}`} meme={m} />
        ))}
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill>
      {stacked ? null : <AbsoluteFill
        style={{
          justifyContent: "flex-start",
          alignItems: "center",
          paddingTop: 300,
          paddingInline: 44,
          gap: 40,
        }}
      >
        <ThreadsCard
          kind="comment" /* bài vẽ ở ThreadStack, đoạn chat ở ChatSegmentVisual */
          author={segment.author}
          text={segment.text}
          likes={segment.likes}
          isAuthor={!!postAuthor && segment.author === postAuthor}
          anonymize={anonymize}
          avatar={segment.avatar}
          look={look}
        />
        {below.map((m, i) => (
          <MemeOverlay key={`b${i}`} meme={m} inline />
        ))}
      </AbsoluteFill>}
      {look.caption !== "off" ? (
        <Captions words={segment.words} relative mode={look.caption} pos={look.caption_pos} />
      ) : null}
      {over.map((m, i) => (
        <MemeOverlay key={`o${i}`} meme={m} />
      ))}
    </AbsoluteFill>
  );
};

/** Đoạn chat: thẻ ảnh do ChatReveal vẽ chung cho nhóm; ở đây chỉ meme (đặt dưới thẻ) + phụ đề tuỳ chọn. */
const ChatSegmentVisual: React.FC<{
  segment: Segment;
  group: ChatGroup | undefined;
  segStartSec: number;
  anim: number;
  look: Style;
}> = ({ segment, group, segStartSec, anim, look }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const memes = segmentMemes(segment);
  const below = memes.filter((m) => m.position !== "top");
  const over = memes.filter((m) => m.position === "top");
  const card = group ? chatCardAt(group, segStartSec + frame / fps, anim) : { height: 0 };
  const belowTop = CHAT_CARD.top + card.height + 40;
  // Dưới thẻ còn quá ít chỗ (thẻ gần cao tối đa) → meme phủ phần trên khung (che tin cũ, không che tin
  // đang đọc ở đáy thẻ) thay vì rơi ra ngoài video
  const fits = 1920 - belowTop >= MIN_MEME_SPACE;
  return (
    <AbsoluteFill>
      {!fits ? below.map((m, i) => <MemeOverlay key={`f${i}`} meme={{ ...m, position: "top" }} />) : null}
      {fits && below.length > 0 ? (
        <AbsoluteFill
          style={{
            justifyContent: "flex-start",
            alignItems: "center",
            paddingTop: belowTop,
            paddingInline: 44,
          }}
        >
          {below.map((m, i) => (
            <MemeOverlay key={`b${i}`} meme={m} inline />
          ))}
        </AbsoluteFill>
      ) : null}
      {(look.chat_caption ?? false) && look.caption !== "off" ? <Captions words={segment.words} relative mode={look.caption} pos={look.caption_pos} /> : null}
      {over.map((m, i) => (
        <MemeOverlay key={`o${i}`} meme={m} />
      ))}
    </AbsoluteFill>
  );
};

export const Video: React.FC<VideoProps> = ({ timeline, anonymize }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const look = timeline.style ?? DEFAULT_STYLE;
  const parts = useMemo(() => timelineParts(timeline), [timeline]);
  const starts = useMemo(() => partStarts(timeline), [timeline]);
  const postAuthor = (timeline.segments.find((s) => s.id === "seg_00") ?? timeline.segments.find((s) => s.kind === "post"))?.author;
  const threads = useMemo(() => threadGroups(timeline), [timeline]);
  const stacked = useMemo(() => new Set(threads.flatMap((g) => g.parts.map((x) => x.seg.id))), [threads]);
  const groups = useMemo(() => chatGroups(timeline), [timeline]);
  const chatAnim = chatAnimOf(timeline);

  const tSec = frame / fps;

  // Hạ nhạc nền (mặc định còn 40%) khi đang trong khoảng có giọng — kể cả intro/outro
  const inVoice = parts.some((p, i) => {
    const start = starts[i] ?? 0;
    // Bumper: chỉ tính lúc đang đọc, đoạn giữ màn logo (LOGO_HOLD) thì nhạc lên lại
    return tSec >= start && tSec < start + (p.kind === "segment" ? p.duration : p.bumper.duration);
  });
  const duck = timeline.music?.duck ?? DEFAULT_DUCK;
  const musicVolume = (timeline.music?.volume ?? 0.3) * (inVoice ? duck : 1);

  // Logo nhỏ ẩn khi đang ở màn logo (intro/outro display "logo") để không có hai logo
  const onBrandCard = parts.some((p, i) => {
    const start = starts[i] ?? 0;
    return p.kind !== "segment" && p.bumper.display === "logo" && tSec >= start && tSec < start + p.duration;
  });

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

      {/* Ảnh chat: một thẻ liên tục cho mỗi nhóm tin liền nhau (dưới lớp meme của từng đoạn) */}
      {groups.map((g) => (
        <Sequence
          key={`chat-${g.group}-${g.startSec}`}
          from={Math.round(g.startSec * fps)}
          durationInFrames={Math.max(1, Math.round((g.endSec - g.startSec) * fps))}
          name={`ảnh ${g.group}`}
        >
          <ChatReveal group={g} anim={chatAnim} />
        </Sequence>
      ))}

      {/* Bài + phần tự nối, comment + trả lời lồng: một khung chuỗi cho mỗi nhóm đoạn liền nhau */}
      {threads.map((g) => (
        <Sequence
          key={`thread-${g.startSec}`}
          from={Math.round(g.startSec * fps)}
          durationInFrames={Math.max(1, Math.round((g.endSec - g.startSec) * fps))}
          name={g.frame !== null ? "khung gom tay" : g.kind === "post" ? "khung bài" : "khung nhánh comment"}
        >
          <ThreadStack group={g} look={look} postAuthor={postAuthor} anonymize={anonymize} anim={chatAnim} />
        </Sequence>
      ))}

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
            {part.kind === "segment" && part.segment.kind === "chat" ? (
              <ChatSegmentVisual
                segment={part.segment}
                group={groups.find((g) => g.steps.some((st) => Math.abs(st.startSec - startSec) < 1e-6) && g.group === part.segment.chat?.group)}
                segStartSec={startSec}
                anim={chatAnim}
                look={look}
              />
            ) : part.kind === "segment" ? (
              <SegmentVisual segment={part.segment} postAuthor={postAuthor} anonymize={anonymize} look={look} stacked={stacked.has(part.segment.id)} />
            ) : (
              <Bumper bumper={part.bumper} />
            )}

            {!isMissingPath(audio) ? (
              <Audio src={staticFile(audio)} />
            ) : audio === "" && !getRemotionEnvironment().isRendering ? null /* chưa tạo giọng: xem trước im lặng */ : (
              <MissingAsset path={audio} label="Thiếu audio segment" />
            )}

            {part.kind === "segment" && part.segment.sfx && isMissingPath(part.segment.sfx.file)
              ? (warnMissing("sfx", part.segment.sfx.file), null)
              : null}
          </Sequence>
        );
      })}

      {look.logo && !onBrandCard ? <BrandWatermark /> : null}

      {/* SFX nằm ngoài Sequence của đoạn: phát hết độ dài thật của file, kể cả khi tràn sang đoạn sau */}
      {parts.map((part, i) => {
        if (part.kind !== "segment" || !part.segment.sfx || isMissingPath(part.segment.sfx.file)) return null;
        const sfx = part.segment.sfx;
        return (
          <Sequence key={`sfx-${part.id}`} from={Math.round(((starts[i] ?? 0) + sfx.at) * fps)} name={`sfx ${part.id}`} layout="none">
            <Audio src={staticFile(sfx.file)} volume={sfx.volume ?? 0.9} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
