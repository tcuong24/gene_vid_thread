import React, { useLayoutEffect, useState } from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { CHAT_CARD, MIN_MEME_SPACE } from "../chatLayout";
import { segmentMemes, type Segment, type Style } from "../types";
import { Captions } from "./Captions";
import { MemeOverlay } from "./MemeOverlay";
import { isMissingPath, warnMissing } from "./MissingAsset";
import { PALETTE } from "./ThreadsCard";

/** Khối ảnh (kind "image", tab Đoạn & giọng): một ảnh, một lời đọc. Khung cùng chỗ / bề ngang với thẻ ảnh chat,
 *  ảnh vừa khung (contain, cao tối đa như thẻ chat), nền theo `style.card`; meme "Dưới thẻ" đặt dưới khung. */
export const ImageBlock: React.FC<{ seg: Segment; look: Style }> = ({ seg, look }) => {
  const p = PALETTE[look.card] ?? PALETTE.dark;
  const im = seg.image;
  const [broken, setBroken] = useState(false);
  const missing = !im || isMissingPath(im.file) || broken;
  useLayoutEffect(() => {
    if (!im || isMissingPath(im.file)) warnMissing("ảnh khối", im?.file ?? "");
  }, [im]);
  const ratio = im && im.width > 0 && im.height > 0 ? im.height / im.width : 0.75;
  const height = Math.min(Math.round(CHAT_CARD.width * ratio), CHAT_CARD.maxHeight);
  const memes = segmentMemes(seg);
  const below = memes.filter((m) => m.position !== "top");
  const over = memes.filter((m) => m.position === "top");
  const belowTop = CHAT_CARD.top + height + 40;
  const fits = 1920 - belowTop >= MIN_MEME_SPACE;
  return (
    <AbsoluteFill>
      <div
        style={{
          position: "absolute",
          left: CHAT_CARD.left,
          top: CHAT_CARD.top,
          width: CHAT_CARD.width,
          height,
          borderRadius: CHAT_CARD.radius,
          overflow: "hidden",
          background: missing ? "rgba(180,30,30,0.85)" : p.bg,
          border: missing ? "2px solid #ffaaaa" : `1px solid ${p.border}`,
          boxSizing: "border-box",
          ...p.extra,
        }}
      >
        {missing ? (
          <div style={{ color: "#fff", fontFamily: "sans-serif", fontSize: 28, padding: 32 }}>
            Thiếu ảnh: {im?.file || "(trống)"}
          </div>
        ) : (
          <Img
            src={staticFile(im.file)}
            onError={() => {
              warnMissing("ảnh khối", im.file);
              setBroken(true);
            }}
            style={{ width: "100%", height: "100%", objectFit: "contain" }}
          />
        )}
      </div>
      {!fits ? below.map((m, i) => <MemeOverlay key={`f${i}`} meme={{ ...m, position: "top" }} />) : null}
      {fits && below.length > 0 ? (
        <AbsoluteFill style={{ justifyContent: "flex-start", alignItems: "center", paddingTop: belowTop, paddingInline: 44 }}>
          {below.map((m, i) => (
            <MemeOverlay key={`b${i}`} meme={m} inline />
          ))}
        </AbsoluteFill>
      ) : null}
      {look.caption !== "off" ? <Captions words={seg.words} relative mode={look.caption} pos={look.caption_pos} /> : null}
      {over.map((m, i) => (
        <MemeOverlay key={`o${i}`} meme={m} />
      ))}
    </AbsoluteFill>
  );
};
