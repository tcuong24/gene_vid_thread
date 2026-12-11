import React, { useEffect, useState } from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { CHAT_CARD, chatCardAt, type ChatGroup } from "../chatLayout";
import { MissingAsset, isMissingPath, warnMissing } from "./MissingAsset";

/** Một thẻ ảnh chat cho cả nhóm: dài dần tới đáy tin đang đọc, chạm ~78% khung thì ảnh trượt lên bên trong.
 *  Đặt trong Sequence bắt đầu ở `group.startSec` (frame tương đối đầu nhóm). */
export const ChatReveal: React.FC<{ group: ChatGroup; anim: number }> = ({ group, anim }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const [broken, setBroken] = useState(false);
  const missing = isMissingPath(group.image) || broken;

  useEffect(() => {
    if (isMissingPath(group.image)) warnMissing("ảnh chat", group.image);
  }, [group.image]);

  if (missing) return <MissingAsset path={group.image || "(empty)"} label="Thiếu ảnh chat" />;

  const { height, shift } = chatCardAt(group, group.startSec + frame / fps, anim);
  const scale = CHAT_CARD.width / Math.max(1, group.width);
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: CHAT_CARD.left,
          top: CHAT_CARD.top,
          width: CHAT_CARD.width,
          height,
          borderRadius: CHAT_CARD.radius,
          overflow: "hidden",
          background: "#fff",
        }}
      >
        <Img
          src={staticFile(group.image)}
          onError={() => {
            warnMissing("ảnh chat", group.image);
            setBroken(true);
          }}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: CHAT_CARD.width,
            height: group.height * scale,
            translate: `0px ${-(group.cropTop * scale) - shift}px`,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
