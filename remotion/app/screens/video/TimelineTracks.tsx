import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  gapAfter,
  partStarts,
  segmentMemes,
  timelineParts,
  totalDurationSeconds,
  type MemeRef,
  type Segment,
  type Timeline,
} from "../../../src/types";
import { chatGroups } from "../../../src/chatLayout";
import { threadGroups } from "../../../src/threadLayout";
import { baseName, isNewId, segTitle } from "./draft";
import { DRAG_MIME, type DragAsset, type MediaKind } from "./MediaBin";

const MEME_DEFAULT_DUR = 2;
const MIN_FIT = 1; // meme thả sát cuối đoạn vẫn hiện ít nhất 1s (meme bị cắt ở cuối đoạn)
const SFX_BLOCK_SEC = 0.8; // độ dài vẽ tạm khi chưa đọc được độ dài thật của file sfx
const ROW_H = 30; // chiều cao một hàng meme (meme chồng thời gian thì xuống hàng dưới)
const ZOOMS = [0, 20, 40, 80] as const; // px mỗi giây; 0 = vừa khung
const round1 = (x: number) => Math.round(x * 10) / 10;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

type Props = {
  draft: Timeline;
  busy: boolean;
  onSegment: (seg: Segment) => void;
  log: (msg: string) => void;
  onFold: () => void;
};

type Sel = { segId: string; kind: MediaKind; index: number };
type SegBlock = { seg: Segment; start: number; gap: number };
type Drag = Sel & {
  mode: "move" | "resize";
  x0: number;
  secPerPx: number;
  t0: number; // giây tuyệt đối lúc bắt đầu kéo (đầu khối)
  dur0: number;
  dt: number; // giây đã kéo
  moved: boolean;
};

/** Độ dài thật (giây) của các file âm thanh, đọc metadata bằng <audio> trong trình duyệt. */
function useAudioDurations(files: string[]): Record<string, number> {
  const [durs, setDurs] = useState<Record<string, number>>({});
  const key = [...new Set(files)].sort().join("|");
  useEffect(() => {
    const els: HTMLAudioElement[] = [];
    for (const f of key ? key.split("|") : []) {
      if (durs[f] !== undefined) continue;
      const a = new Audio();
      a.preload = "metadata";
      a.onloadedmetadata = () => {
        if (Number.isFinite(a.duration)) setDurs((d) => ({ ...d, [f]: a.duration }));
      };
      a.src = `/${f}`;
      els.push(a);
    }
    return () => els.forEach((a) => (a.src = ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return durs;
}

/** Xếp meme vào hàng: khối chồng thời gian với khối trước thì xuống hàng dưới. */
function stackRows(items: { start: number; end: number }[]): number[] {
  const rowEnds: number[] = [];
  const order = items.map((_, i) => i).sort((a, b) => items[a].start - items[b].start);
  const rows = new Array<number>(items.length).fill(0);
  for (const i of order) {
    let r = rowEnds.findIndex((end) => end <= items[i].start + 1e-6);
    if (r < 0) r = rowEnds.length;
    rowEnds[r] = items[i].end;
    rows[i] = r;
  }
  return rows;
}

export const TimelineTracks: React.FC<Props> = ({ draft, busy, onSegment, log, onFold }) => {
  const [dropLane, setDropLane] = useState<"" | MediaKind>("");
  const [selected, setSelected] = useState<Sel | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [zoom, setZoom] = useState(0);
  const dragRef = useRef<Drag | null>(null);

  const total = totalDurationSeconds(draft);
  const blocks = useMemo(() => {
    const starts = partStarts(draft);
    const parts = timelineParts(draft);
    return parts.map((part, i) => ({ part, start: starts[i] ?? 0, gap: gapAfter(draft, parts, i) }));
  }, [draft]);
  const sfxDur = useAudioDurations(draft.segments.flatMap((x) => (x.sfx ? [x.sfx.file] : [])));
  const segBlocks: SegBlock[] = blocks.flatMap(({ part, start, gap }) => (part.kind === "segment" ? [{ seg: part.segment, start, gap }] : []));

  const pct = (x: number) => `${total > 0 ? ((x / total) * 100).toFixed(2) : 0}%`;
  const tickStep = zoom >= 40 ? 1 : zoom >= 20 ? 2 : 5;
  const ticks = Array.from({ length: Math.floor(total / tickStep) + 1 }, (_, i) => i * tickStep);
  const tlStyle: React.CSSProperties | undefined = zoom > 0 ? { width: 72 + total * zoom, minWidth: "100%" } : undefined;

  /** Đoạn (segment) chứa thời điểm t; rơi vào intro/outro/khoảng lặng cuối thì lấy đoạn gần nhất. */
  const segmentAt = (t: number): SegBlock => {
    const hit = segBlocks.find(({ seg, start, gap }) => t >= start && t < start + seg.duration + gap);
    if (hit) return hit;
    return t < segBlocks[0].start ? segBlocks[0] : segBlocks[segBlocks.length - 1];
  };

  /** Đặt khối dài `dur` vào đoạn tại t: nằm đúng chỗ thả; chỉ lùi lại khi sát cuối đoạn đến mức còn < MIN_FIT giây. */
  const placeAt = (t: number, dur: number) => {
    const hit = segmentAt(t);
    const maxAt = Math.max(0, hit.seg.duration - 0.1);
    let at = clamp(t - hit.start, 0, maxAt);
    const need = Math.min(dur, MIN_FIT);
    if (need > 0 && hit.seg.duration - at < need) at = Math.max(0, hit.seg.duration - need);
    return { hit, at: round1(at) };
  };

  const onLaneDragOver = (kind: MediaKind) => (e: React.DragEvent) => {
    if (busy || !e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    setDropLane(kind);
  };

  // Thả asset vào track: meme được THÊM vào đoạn tại vị trí chuột (một đoạn có nhiều meme);
  // sfx mỗi đoạn một cái nên thay cái cũ.
  const onLaneDrop = (kind: MediaKind) => (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDropLane("");
    let asset: DragAsset;
    try {
      asset = JSON.parse(e.dataTransfer.getData(DRAG_MIME)) as DragAsset;
    } catch {
      return;
    }
    if (asset.kind !== kind || total <= 0 || segBlocks.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const t = clamp((e.clientX - rect.left) / rect.width, 0, 1) * total;
    // Khối chưa lưu chưa có id thật → meme/SFX gắn theo id sẽ lạc khi lưu
    if (isNewId(placeAt(t, 0).hit.seg.id)) {
      log("Khối mới chưa lưu — bấm Lưu timeline trước rồi hãy gắn meme / SFX vào nó.");
      return;
    }
    if (kind === "meme") {
      const { hit, at } = placeAt(t, MEME_DEFAULT_DUR);
      const seg = hit.seg;
      const memes = [...segmentMemes(seg), { file: asset.path, at, duration: Math.min(MEME_DEFAULT_DUR, round1(Math.max(0.1, seg.duration - at))), position: "center", volume: null } satisfies MemeRef];
      memes.sort((a, b) => a.at - b.at);
      const index = memes.findIndex((m) => m.file === asset.path && m.at === at);
      onSegment({ ...seg, meme: null, memes });
      setSelected({ segId: seg.id, kind, index });
      log(`Meme ${baseName(asset.path)} → ${segTitle(draft, seg)} @${at}s (bấm Lưu timeline để ghi).`);
    } else {
      const { hit, at } = placeAt(t, 0);
      const seg = hit.seg;
      onSegment({ ...seg, sfx: { file: asset.path, at, volume: seg.sfx?.volume ?? null } });
      setSelected({ segId: seg.id, kind, index: 0 });
      log(`SFX ${baseName(asset.path)} → ${segTitle(draft, seg)} @${at}s (bấm Lưu timeline để ghi).`);
    }
  };

  // --- Kéo khối có sẵn: giữa khối = dời (sang được đoạn khác), mép phải meme = đổi độ dài ---
  const startDrag = (sel: Sel, mode: Drag["mode"], t0: number, dur0: number) => (e: React.PointerEvent<HTMLElement>) => {
    if (busy || e.button !== 0) return;
    e.stopPropagation();
    const track = e.currentTarget.closest(".tl-track");
    const width = track?.getBoundingClientRect().width ?? 0;
    if (width <= 0 || total <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const d: Drag = { ...sel, mode, x0: e.clientX, secPerPx: total / width, t0, dur0, dt: 0, moved: false };
    dragRef.current = d;
    setDrag(d);
  };

  const onDragMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    const next = { ...d, dt: dx * d.secPerPx, moved: d.moved || Math.abs(dx) > 3 };
    dragRef.current = next;
    setDrag(next);
  };

  const endDrag = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d) return;
    const sel: Sel = { segId: d.segId, kind: d.kind, index: d.index };
    if (!d.moved) {
      setSelected(sel);
      return;
    }
    const src = draft.segments.find((s) => s.id === d.segId);
    if (!src) return;

    if (d.kind === "sfx") {
      if (!src.sfx) return;
      const { hit, at } = placeAt(clamp(d.t0 + d.dt, 0, total), 0);
      if (hit.seg.id === src.id) onSegment({ ...src, sfx: { ...src.sfx, at } });
      else {
        onSegment({ ...src, sfx: null });
        onSegment({ ...hit.seg, sfx: { ...src.sfx, at } });
      }
      setSelected({ segId: hit.seg.id, kind: "sfx", index: 0 });
      return;
    }

    const memes = segmentMemes(src);
    const meme = memes[d.index];
    if (!meme) return;
    if (d.mode === "resize") {
      const maxDur = Math.max(0.1, src.duration - meme.at);
      const duration = round1(clamp(d.dur0 + d.dt, 0.1, Math.min(30, maxDur)));
      onSegment({ ...src, meme: null, memes: memes.map((m, i) => (i === d.index ? { ...m, duration } : m)) });
      setSelected(sel);
      return;
    }
    const { hit, at } = placeAt(clamp(d.t0 + d.dt, 0, total), meme.duration);
    const moved: MemeRef = { ...meme, at, duration: round1(Math.min(meme.duration, Math.max(0.1, hit.seg.duration - at))) };
    const rest = memes.filter((_, i) => i !== d.index);
    if (hit.seg.id === src.id) {
      const list = [...rest, moved].sort((a, b) => a.at - b.at);
      onSegment({ ...src, meme: null, memes: list });
      setSelected({ segId: src.id, kind: "meme", index: list.indexOf(moved) });
    } else {
      onSegment({ ...src, meme: null, memes: rest });
      const list = [...segmentMemes(hit.seg), moved].sort((a, b) => a.at - b.at);
      onSegment({ ...hit.seg, meme: null, memes: list });
      setSelected({ segId: hit.seg.id, kind: "meme", index: list.indexOf(moved) });
      log(`Dời meme ${baseName(meme.file)} → ${segTitle(draft, hit.seg)} @${at}s.`);
    }
  };

  // Khối meme (vị trí tuyệt đối) + hàng xếp chồng
  const memeItems = segBlocks.flatMap(({ seg, start }) =>
    segmentMemes(seg).map((meme, index) => {
      const dragging = drag && drag.kind === "meme" && drag.segId === seg.id && drag.index === index ? drag : null;
      const s = dragging?.mode === "move" ? clamp(start + meme.at + dragging.dt, 0, total) : start + meme.at;
      const dur = dragging?.mode === "resize" ? Math.max(0.1, meme.duration + dragging.dt) : meme.duration;
      return { seg, start, meme, index, s, dur, dragging: !!dragging };
    }),
  );
  const memeRows = stackRows(memeItems.map((m) => ({ start: m.s, end: m.s + m.dur })));
  const nRows = Math.max(1, ...memeRows.map((r) => r + 1));

  const sel = selected ? draft.segments.find((s) => s.id === selected.segId) : undefined;
  const selMemes = sel ? segmentMemes(sel) : [];
  const selMeme = selected?.kind === "meme" ? selMemes[selected.index] : undefined;
  const selSfx = selected?.kind === "sfx" ? sel?.sfx ?? undefined : undefined;
  const setSelMeme = (patch: Partial<MemeRef>) => {
    if (!sel || !selected || !selMeme) return;
    onSegment({ ...sel, meme: null, memes: selMemes.map((m, i) => (i === selected.index ? { ...m, ...patch } : m)) });
  };

  /** Xoá một khối meme/sfx khỏi bản nháp (chưa ghi file tới khi bấm Lưu timeline). */
  const removeBlock = (target: Sel) => {
    const seg = draft.segments.find((x) => x.id === target.segId);
    if (!seg || busy) return;
    if (target.kind === "meme") {
      const memes = segmentMemes(seg);
      const gone = memes[target.index];
      onSegment({ ...seg, meme: null, memes: memes.filter((_, i) => i !== target.index) });
      if (gone) log(`Đã bỏ meme ${baseName(gone.file)} khỏi ${segTitle(draft, seg)} (bấm Lưu timeline để ghi).`);
    } else {
      if (seg.sfx) log(`Đã bỏ SFX ${baseName(seg.sfx.file)} khỏi ${segTitle(draft, seg)} (bấm Lưu timeline để ghi).`);
      onSegment({ ...seg, sfx: null });
    }
    setSelected(null);
  };
  const onBlockKey = (target: Sel) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter") setSelected(target);
    else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeBlock(target);
    }
  };
  const delBtn = (target: Sel) => (
    <span
      className="x"
      role="button"
      aria-label="Xoá khối"
      title="Xoá khối (hoặc chọn khối rồi bấm Delete)"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        removeBlock(target);
      }}
    >
      ✕
    </span>
  );

  const lanes = ["Giọng", "Meme", "SFX", "Nhạc"] as const;
  const groups = chatGroups(draft);
  const threads = threadGroups(draft);

  return (
    <section className="card timeline" aria-labelledby="tl">
      <div className="tl-main">
        <div className="card-head">
          <h2 id="tl">Timeline</h2>
          <span className="muted small">Kéo meme / SFX từ kho vào track · kéo khối để dời · kéo mép phải để đổi độ dài · ✕ hoặc Delete để xoá</span>
          <div className="tl-zoom" role="group" aria-label="Thu phóng timeline">
            <span className="muted small">Thu phóng</span>
            {ZOOMS.map((z) => (
              <button key={z} type="button" className={`pill sm ${zoom === z ? "on" : ""}`} aria-pressed={zoom === z} onClick={() => setZoom(z)}>
                {z === 0 ? "Vừa" : `${z / 20}×`}
              </button>
            ))}
            <button type="button" className="icon fold" aria-label="Thu gọn Timeline" title="Thu gọn Timeline" onClick={onFold}>▾</button>
          </div>
        </div>
        {/* luôn chiếm chỗ (kể cả khi chưa chọn) để track không nhảy xuống khi bấm khối */}
        {!(sel && (selMeme || selSfx)) && (
          <div className="block-edit empty">
            <span className="muted small">Bấm một khối meme / SFX để chỉnh tiếng, độ dài, vị trí — hoặc xoá bằng ✕ / phím Delete.</span>
          </div>
        )}
        {sel && (selMeme || selSfx) && (
          <div className="block-edit" aria-label="Chỉnh khối đang chọn">
            <span className="strong">{selMeme ? "Meme" : "SFX"} · {segTitle(draft, sel)}</span>
            <span className="muted small">{baseName((selMeme ?? selSfx)!.file)}</span>
            <label>
              Bắt đầu (s, tính từ đầu đoạn)
              <input
                type="number" min={0} max={round1(sel.duration - 0.1)} step={0.1} disabled={busy}
                value={(selMeme ?? selSfx)!.at}
                onChange={(e) => {
                  const at = round1(clamp(Number(e.target.value) || 0, 0, sel.duration - 0.1));
                  if (selMeme) setSelMeme({ at });
                  else onSegment({ ...sel, sfx: { ...selSfx!, at } });
                }}
              />
            </label>
            {selMeme && (
              <>
                <label>
                  Dài (s)
                  <input
                    type="number" min={0.1} max={30} step={0.1} disabled={busy} value={selMeme.duration}
                    onChange={(e) => setSelMeme({ duration: round1(clamp(Number(e.target.value) || 0.1, 0.1, 30)) })}
                  />
                </label>
                <label>
                  Vị trí
                  <select disabled={busy} value={selMeme.position} onChange={(e) => setSelMeme({ position: e.target.value as "top" | "center" })}>
                    <option value="center">Dưới thẻ</option>
                    <option value="top">Trên cùng (đè)</option>
                  </select>
                </label>
                {/\.(mp4|webm|mov)$/i.test(selMeme.file) ? (
                  <label>
                    Tiếng meme: {Math.round((selMeme.volume ?? 1) * 100)}%
                    <input
                      type="range" min={0} max={100} disabled={busy} value={Math.round((selMeme.volume ?? 1) * 100)}
                      onChange={(e) => setSelMeme({ volume: Number(e.target.value) / 100 })}
                    />
                  </label>
                ) : (
                  <span className="muted small">Ảnh / GIF không có tiếng — kéo thêm SFX nếu cần.</span>
                )}
                {selMeme.at + selMeme.duration > sel.duration + 0.05 && (
                  <span className="muted small">Meme bị cắt ở cuối đoạn ({round1(sel.duration)}s).</span>
                )}
              </>
            )}
            {selSfx && (
              <label>
                Âm lượng: {(selSfx.volume ?? 0.9).toFixed(2)}
                <input
                  type="range" min={0} max={100} disabled={busy} value={Math.round((selSfx.volume ?? 0.9) * 100)}
                  onChange={(e) => onSegment({ ...sel, sfx: { ...selSfx, volume: Number(e.target.value) / 100 } })}
                />
              </label>
            )}
            <div className="grow" />
            <button
              type="button" className="danger-outline sm" disabled={busy}
              onClick={() => selected && removeBlock(selected)}
            >
              Xoá khối
            </button>
            <button type="button" className="pill sm" onClick={() => setSelected(null)}>Đóng</button>
          </div>
        )}
        <div className="tl-scroll">
          <div className="tl" style={tlStyle} onPointerMove={drag ? onDragMove : undefined} onPointerUp={drag ? endDrag : undefined} onPointerCancel={drag ? endDrag : undefined}>
            <div className="tl-row ruler">
              <span className="tl-label" />
              <div className="tl-track">
                {ticks.map((t) => (<span key={t} style={{ left: pct(t) }}>{t}s</span>))}
              </div>
            </div>
            {(groups.length > 0 || threads.length > 0) && (
              <div className="tl-row chat-lane">
                <span className="tl-label">Khung</span>
                <div className="tl-track">
                  {/* khung chuỗi bài / nhánh comment: các đoạn liền nhau dùng chung một thẻ */}
                  {threads.map((g) => {
                    // khung gom tay (tab Đoạn & giọng) có thể trộn bài + comment
                    const label = g.frame !== null
                      ? `🧩 Khung gom tay · ${g.parts.length} đoạn`
                      : g.kind === "post"
                        ? `📝 Bài viết${g.parts.length > 1 ? ` · ${g.parts.length} phần` : ""}`
                        : `💬 ${segTitle(draft, g.parts[0].seg)} · ${g.parts.length - 1} trả lời`;
                    return (
                      <div key={`thread-${g.startSec}`} className="block chatgroup threadgroup" title={label}
                        style={{ left: pct(g.startSec), width: pct(g.endSec - g.startSec) }}>
                        {label}
                      </div>
                    );
                  })}
                  {groups.map((g) => (
                    <div key={`${g.group}-${g.startSec}`} className="block chatgroup" title={`Ảnh chat ${g.group.replace(/^chat/, "")} · ${g.steps.length} tin`}
                      style={{ left: pct(g.startSec), width: pct(g.endSec - g.startSec) }}>
                      📷 Ảnh chat {g.group.replace(/^chat/, "")} · {g.steps.length} tin
                    </div>
                  ))}
                </div>
              </div>
            )}
            {lanes.map((name) => {
              const kind: MediaKind | null = name === "Meme" ? "meme" : name === "SFX" ? "sfx" : null;
              return (
                <div className="tl-row" key={name}>
                  <span className="tl-label">{name}</span>
                  <div
                    className={`tl-track lane ${kind === "meme" ? "memes" : ""} ${kind && dropLane === kind ? "drop" : ""}`}
                    style={kind === "meme" ? { height: 8 + nRows * ROW_H } : undefined}
                    onDragOver={kind ? onLaneDragOver(kind) : undefined}
                    onDragLeave={() => setDropLane("")}
                    onDrop={kind ? onLaneDrop(kind) : undefined}
                  >
                    {name === "Giọng" && blocks.map(({ part, start }) => (
                      <div
                        key={part.id}
                        className={`block ${part.kind === "segment" ? part.segment.kind : "intro"} ${part.kind === "segment" && part.segment.chat ? part.segment.chat.side : ""} ${part.kind === "segment" && !part.segment.audio ? "silent" : ""}`}
                        style={{ left: pct(start), width: pct(part.duration) }}
                        title={part.kind === "segment" ? `${segTitle(draft, part.segment)}${part.segment.audio ? "" : " — cần tạo giọng"}` : undefined}
                      >
                        {part.kind === "segment"
                          ? part.segment.kind === "chat" ? Number(part.segment.id.split("_").pop()) : segTitle(draft, part.segment)
                          : part.kind === "intro" ? "Intro" : "Outro"}
                      </div>
                    ))}
                    {name === "Meme" && memeItems.map((m, i) => {
                      const isSel = selected?.kind === "meme" && selected.segId === m.seg.id && selected.index === m.index;
                      return (
                        <div
                          key={`${m.seg.id}-${m.index}`}
                          role="button"
                          tabIndex={0}
                          title={`${baseName(m.meme.file)} · ${segTitle(draft, m.seg)} @${m.meme.at}s · ${m.meme.duration}s`}
                          className={`block meme ${isSel ? "sel" : ""} ${m.dragging ? "dragging" : ""}`}
                          style={{ left: pct(m.s), width: pct(m.dur), top: 4 + memeRows[i] * ROW_H, height: ROW_H - 4, bottom: "auto" }}
                          onPointerDown={startDrag({ segId: m.seg.id, kind: "meme", index: m.index }, "move", m.start + m.meme.at, m.meme.duration)}
                          onKeyDown={onBlockKey({ segId: m.seg.id, kind: "meme", index: m.index })}
                        >
                          {delBtn({ segId: m.seg.id, kind: "meme", index: m.index })}
                          {m.meme.volume === 0 && <span className="mute" aria-label="tắt tiếng">🔇</span>}
                          {baseName(m.meme.file)}
                          <span
                            className="grip"
                            aria-hidden="true"
                            onPointerDown={startDrag({ segId: m.seg.id, kind: "meme", index: m.index }, "resize", m.start + m.meme.at, m.meme.duration)}
                          />
                        </div>
                      );
                    })}
                    {name === "SFX" && segBlocks.filter(({ seg }) => seg.sfx).map(({ seg, start }) => {
                      const dragging = drag?.kind === "sfx" && drag.segId === seg.id ? drag : null;
                      const s = dragging ? clamp(start + (seg.sfx?.at ?? 0) + dragging.dt, 0, total) : start + (seg.sfx?.at ?? 0);
                      return (
                        <div
                          key={seg.id}
                          role="button"
                          tabIndex={0}
                          className={`block sfx ${selected?.segId === seg.id && selected.kind === "sfx" ? "sel" : ""} ${dragging ? "dragging" : ""}`}
                          title={`${baseName(seg.sfx?.file ?? "")} · ${segTitle(draft, seg)} @${seg.sfx?.at ?? 0}s${sfxDur[seg.sfx?.file ?? ""] ? ` · ${round1(sfxDur[seg.sfx!.file])}s` : ""}`}
                          style={{ left: pct(s), width: pct(Math.min(sfxDur[seg.sfx?.file ?? ""] ?? SFX_BLOCK_SEC, Math.max(0.1, total - s))) }}
                          onPointerDown={startDrag({ segId: seg.id, kind: "sfx", index: 0 }, "move", start + (seg.sfx?.at ?? 0), SFX_BLOCK_SEC)}
                          onKeyDown={onBlockKey({ segId: seg.id, kind: "sfx", index: 0 })}
                        >
                          {delBtn({ segId: seg.id, kind: "sfx", index: 0 })}
                          {baseName(seg.sfx?.file ?? "")}
                        </div>
                      );
                    })}
                    {name === "Nhạc" && (
                      <div className="block music" style={{ left: "0%", width: "100%" }}>
                        {draft.music ? `${baseName(draft.music.file)} (giảm khi có giọng)` : "không nhạc"}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

      </div>
    </section>
  );
};
