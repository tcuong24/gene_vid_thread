import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  Sequence,
  continueRender,
  delayRender,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { CHAT_CARD, MIN_MEME_SPACE } from "../chatLayout";
import { sentenceTimes, splitSentences } from "../sentences";
import type { ThreadGroup } from "../threadLayout";
import { DEFAULT_STYLE, segmentMemes, type ImageRef, type Style } from "../types";
import { CardAvatar } from "./CardAvatar";
import { MemeOverlay } from "./MemeOverlay";
import { isMissingPath, warnMissing } from "./MissingAsset";
import { AuthorBadge, ICONS, Icon, PALETTE, compactCount, displayName, fontFamily } from "./ThreadsCard";

/** Một nấc hiện: câu `sentence` của phần `part` (null = cả phần: câu cuối kèm ảnh + hàng icon). */
type Step = { t: number; part: number; sentence: number | null };

const SENTENCE_PAD = 22; // khoảng dưới câu đang đọc (dòng chữ cao hơn hộp inline)

/** Khung chuỗi bài (hoặc comment + trả lời lồng, thụt vào như app Threads): mọi đoạn của `group` trong một thẻ cố định (kích thước như thẻ ảnh chat), hiện dần
 *  theo câu đang đọc; cao tới ~78% khung thì nội dung trượt lên bên trong. Đặt trong Sequence bắt đầu ở
 *  `group.startSec`. Nội dung luôn dựng đủ (chưa tới giờ = `visibility: hidden`) để bố cục không nhảy và đo
 *  được đáy từng nấc một lần. */
export const ThreadStack: React.FC<{ group: ThreadGroup; look: Style; postAuthor?: string; anonymize?: boolean; anim: number }> = ({
  group,
  postAuthor,
  look,
  anonymize,
  anim,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tSec = group.startSec + frame / fps;
  const p = PALETTE[look.card] ?? PALETTE.dark;
  const reveal = look.post_reveal ?? DEFAULT_STYLE.post_reveal ?? "sentence";
  const branch = group.kind === "comment";
  const fontSize = branch ? look.font_size - 4 : look.font_size; // cỡ chữ như thẻ comment / thẻ bài
  const unit = fontSize / 36;
  const avatar = Math.round(66 * unit);
  // Nhánh comment: trả lời lồng thụt vào, avatar nhỏ hơn, nối với avatar comment gốc bằng đường cong
  const replyAvatar = Math.round(54 * unit);
  const indent = Math.round(62 * unit);
  const lineW = Math.max(2, Math.round(3 * unit));
  const lineLeft = Math.round((avatar - lineW) / 2) - indent; // trục đường nối, tính từ mép hàng trả lời
  const iconSize = Math.round(34 * unit);

  const layout = useMemo(() => {
    const steps: Step[] = [];
    const parts = group.parts.map(({ seg, startSec }, pi) => {
      const spans = reveal === "sentence" ? splitSentences(seg.text) : [];
      const times = sentenceTimes(seg.text, seg.words);
      const stepOf: number[] = [];
      spans.forEach((_, si) => {
        stepOf.push(steps.length);
        steps.push({ t: startSec + (times[si] ?? 0), part: pi, sentence: si === spans.length - 1 ? null : si });
      });
      if (spans.length === 0) steps.push({ t: startSec, part: pi, sentence: null });
      return { spans, stepOf, rowStep: steps.length - 1 };
    });
    return { steps, parts };
  }, [group, reveal]);
  const { steps } = layout;

  const rootRef = useRef<HTMLDivElement>(null);
  const stepRefs = useRef<(HTMLElement | null)[]>([]);
  const [bottoms, setBottoms] = useState<number[] | null>(null);
  const measureKey = `${JSON.stringify(group.parts.map((x) => [x.seg.id, x.seg.text, x.seg.images]))}|${reveal}|${fontSize}|${look.card}|${anonymize}|${group.kind}`;

  useLayoutEffect(() => {
    const handle = delayRender("Đo khung chuỗi bài");
    let cancelled = false;
    const measure = () => {
      const root = rootRef.current;
      if (!cancelled && root) {
        const rootRect = root.getBoundingClientRect();
        // Studio thu nhỏ khung bằng transform → đổi về px thật của video
        const scale = root.offsetHeight > 0 ? rootRect.height / root.offsetHeight : 1;
        setBottoms(
          steps.map((st, k) => {
            const el = stepRefs.current[k];
            if (!el) return 0;
            if (st.sentence === null) return (el.getBoundingClientRect().bottom - rootRect.top) / scale;
            const rects = el.getClientRects();
            const last = rects.length > 0 ? rects[rects.length - 1] : el.getBoundingClientRect();
            return (last.bottom - rootRect.top) / scale + SENTENCE_PAD * unit;
          }),
        );
      }
      continueRender(handle);
    };
    document.fonts.ready.then(measure, measure);
    return () => {
      cancelled = true;
      continueRender(handle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureKey]);

  // Nấc đang hiện + chiều cao thẻ (nội suy từ nấc trước trong `anim` giây, như thẻ ảnh chat)
  let cur = 0;
  steps.forEach((st, k) => {
    if (st.t <= tSec) cur = k;
  });
  const want = (k: number) => (k < 0 || !bottoms ? 0 : (bottoms[k] ?? 0));
  const t0 = steps[cur]?.t ?? group.startSec;
  const full = interpolate(tSec, [t0, t0 + Math.max(0.01, anim)], [want(cur - 1), want(cur)], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const height = Math.min(full, CHAT_CARD.maxHeight);
  const shift = full - height;
  const shown = (k: number) => k <= cur && (steps[k]?.t ?? Infinity) <= tSec;
  const setRef = (k: number) => (el: HTMLElement | null) => {
    stepRefs.current[k] = el;
  };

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
          background: p.bg,
          border: height > 0 ? `1px solid ${p.border}` : "none",
          boxSizing: "border-box",
        }}
      >
        <div
          ref={rootRef}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: "100%",
            translate: `0px ${-shift}px`,
            padding: `${Math.round(30 * unit)}px ${Math.round(32 * unit)}px ${Math.round(6 * unit)}px`,
            boxSizing: "border-box",
            fontFamily,
            color: p.text,
          }}
        >
          {group.parts.map(({ seg }, pi) => {
            const info = layout.parts[pi];
            const started = shown(info.stepOf[0] ?? info.rowStep);
            const done = shown(info.rowStep);
            const last = pi === group.parts.length - 1;
            // Thụt vào khi là trả lời lồng mà comment gốc nằm phía trên trong CÙNG khung (khung tay có thể không có gốc)
            const isReply =
              pi > 0 && seg.kind === "comment" && !!seg.reply_to && group.parts.slice(0, pi).some((x) => x.seg.id === seg.reply_to);
            // Khung trộn (gom tay): mỗi dòng giữ cỡ chữ của loại nó (bài / comment)
            const rowFont = seg.kind === "comment" ? look.font_size - 4 : look.font_size;
            const images = seg.images ?? [];
            return (
              <div
                key={seg.id}
                ref={setRef(info.rowStep)}
                style={{
                  display: "flex",
                  gap: Math.round(20 * unit),
                  paddingBottom: Math.round(26 * unit),
                  visibility: started ? "visible" : "hidden",
                  ...(isReply ? { position: "relative", marginLeft: indent } : null),
                }}
              >
                {isReply ? (
                  <div
                    style={{
                      position: "absolute",
                      left: lineLeft,
                      top: 0,
                      width: -lineLeft - Math.round(6 * unit),
                      height: Math.round(replyAvatar / 2),
                      boxSizing: "border-box",
                      borderLeft: `${lineW}px solid ${p.border}`,
                      borderBottom: `${lineW}px solid ${p.border}`,
                      borderBottomLeftRadius: Math.round(20 * unit),
                    }}
                  />
                ) : null}
                {isReply && !last ? (
                  <div
                    style={{
                      position: "absolute",
                      left: lineLeft,
                      top: 0,
                      bottom: 0,
                      width: lineW,
                      background: p.border,
                      visibility: done ? "visible" : "hidden",
                    }}
                  />
                ) : null}
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0 }}>
                  <CardAvatar file={seg.avatar} size={isReply ? replyAvatar : avatar} bg={p.avatar} fg={p.avatarFg} anonymize={anonymize} />
                  {/* đường nối sang avatar phần sau (như app Threads) */}
                  {!last && !isReply ? (
                    <div
                      style={{
                        flex: 1,
                        width: lineW,
                        marginTop: Math.round(10 * unit),
                        marginBottom: -Math.round((branch ? 26 : 18) * unit),
                        borderRadius: branch ? 0 : 2,
                        background: p.border,
                        visibility: done ? "visible" : "hidden",
                      }}
                    />
                  ) : null}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: Math.round(12 * unit), fontSize: Math.round(rowFont * 0.86) }}>
                    <span style={{ fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {displayName(seg.author, anonymize)}
                    </span>
                    {seg.kind === "comment" && postAuthor && seg.author === postAuthor ? <AuthorBadge p={p} fontSize={rowFont} /> : null}
                    <div style={{ flex: 1 }} />
                    <span style={{ fontSize: Math.round(fontSize * 0.9), letterSpacing: 2, lineHeight: 1 }}>···</span>
                  </div>

                  {seg.text.trim() ? (
                    <div style={{ marginTop: Math.round(8 * unit), fontSize: rowFont, lineHeight: 1.42, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                      {info.spans.length === 0
                        ? seg.text.trim()
                        : info.spans.map((sp, si) => {
                            const raw = seg.text.slice(sp.start, sp.end);
                            const body = si === info.spans.length - 1 ? raw.trimEnd() : raw.replace(/\s+$/, "");
                            const tail = si === info.spans.length - 1 ? "" : raw.slice(body.length);
                            const k = info.stepOf[si];
                            return (
                              <React.Fragment key={si}>
                                {/* câu cuối: nấc đo theo cả hàng của phần (ref ở div ngoài) */}
                                <span ref={k === info.rowStep ? undefined : setRef(k)} style={{ visibility: shown(k) ? "visible" : "hidden" }}>
                                  {si === 0 ? body.trimStart() : body}
                                </span>
                                {tail}
                              </React.Fragment>
                            );
                          })}
                    </div>
                  ) : null}

                  <div style={{ visibility: done ? "visible" : "hidden" }}>
                    {images.length > 0 ? <PostImages images={images} unit={unit} /> : null}
                    <div
                      style={{
                        marginTop: Math.round(22 * unit),
                        display: "flex",
                        alignItems: "center",
                        gap: Math.round(34 * unit),
                        fontSize: Math.round(fontSize * 0.7),
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: Math.round(8 * unit) }}>
                        <Icon d={ICONS.heart} size={iconSize} color={p.text} />
                        {seg.likes ? compactCount(seg.likes) : null}
                      </span>
                      <Icon d={ICONS.comment} size={iconSize} color={p.text} />
                      <Icon d={ICONS.repost} size={iconSize} color={p.text} />
                      <Icon d={ICONS.share} size={iconSize} color={p.text} />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* meme "Dưới thẻ" của từng phần: ngay dưới khung; khung gần cao tối đa → phủ phần trên (như ảnh chat) */}
      {group.parts.map(({ seg, startSec }) => {
        const below = segmentMemes(seg).filter((m) => m.position !== "top");
        if (below.length === 0) return null;
        const belowTop = CHAT_CARD.top + height + 40;
        const fits = 1920 - belowTop >= MIN_MEME_SPACE;
        return (
          <Sequence
            key={`m-${seg.id}`}
            from={Math.round((startSec - group.startSec) * fps)}
            durationInFrames={Math.max(1, Math.round(seg.duration * fps))}
            name={`meme ${seg.id}`}
          >
            {fits ? (
              <AbsoluteFill style={{ justifyContent: "flex-start", alignItems: "center", paddingTop: belowTop, paddingInline: 44 }}>
                {below.map((m, i) => (
                  <MemeOverlay key={i} meme={m} inline />
                ))}
              </AbsoluteFill>
            ) : (
              below.map((m, i) => <MemeOverlay key={i} meme={{ ...m, position: "top" }} />)
            )}
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

const IMG_GAP = 10;
const SINGLE_MAX_H = 900; // một ảnh: rộng hết cột chữ, cao tối đa chừng này (cắt giữa)
const ROW_H = 460; // nhiều ảnh: một hàng cao cố định, tràn sang phải như băng chuyền của Threads

/** Ảnh trong phần bài: 1 ảnh full cột chữ; nhiều ảnh xếp ngang cùng chiều cao (ảnh cuối bị cắt ở mép như app). */
const PostImages: React.FC<{ images: ImageRef[]; unit: number }> = ({ images, unit }) => {
  const single = images.length === 1;
  return (
    <div
      style={{
        marginTop: Math.round(16 * unit),
        display: "flex",
        gap: IMG_GAP,
        overflow: "hidden",
        width: single ? "100%" : undefined,
      }}
    >
      {images.map((im, i) => {
        const ratio = im.width > 0 && im.height > 0 ? im.width / im.height : 1;
        const style: React.CSSProperties = single
          ? { width: "100%", aspectRatio: `${Math.max(ratio, 860 / SINGLE_MAX_H)}` }
          : { height: ROW_H, width: Math.round(ROW_H * ratio), flexShrink: 0 };
        return <PostImage key={`${im.file}-${i}`} file={im.file} style={style} />;
      })}
    </div>
  );
};

const PostImage: React.FC<{ file: string; style: React.CSSProperties }> = ({ file, style }) => {
  const [broken, setBroken] = useState(false);
  const missing = isMissingPath(file) || broken;
  useLayoutEffect(() => {
    if (isMissingPath(file)) warnMissing("ảnh bài", file);
  }, [file]);
  const box: React.CSSProperties = { ...style, borderRadius: 16, overflow: "hidden", boxSizing: "border-box" };
  if (missing) {
    return (
      <div
        style={{
          ...box,
          background: "rgba(180,30,30,0.85)",
          border: "2px solid #ffaaaa",
          color: "#fff",
          fontFamily: "sans-serif",
          fontSize: 22,
          padding: 16,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          wordBreak: "break-all",
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: 6 }}>Thiếu ảnh bài</div>
        <div>{file || "(empty)"}</div>
      </div>
    );
  }
  return (
    <Img
      src={staticFile(file)}
      onError={() => {
        warnMissing("ảnh bài", file);
        setBroken(true);
      }}
      style={{ ...box, objectFit: "cover", display: "block" }}
    />
  );
};
