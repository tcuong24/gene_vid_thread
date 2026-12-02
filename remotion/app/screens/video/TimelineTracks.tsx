import React, { useMemo, useState } from "react";
import type { AssetLists } from "../../api/types";
import { partStarts, timelineParts, totalDurationSeconds, type Segment, type Timeline } from "../../../src/types";
import { baseName, segTitle } from "./draft";

// Kiểu dữ liệu kéo thả từ Kho meme & SFX sang track
const DRAG_MIME = "application/x-threads-asset";
type MediaKind = "meme" | "sfx";
type DragAsset = { kind: MediaKind; path: string };
const MEME_DEFAULT_DUR = 2;
const SFX_BLOCK_SEC = 0.8; // chỉ để vẽ; Remotion phát sfx trong cửa sổ 2s
const round1 = (x: number) => Math.round(x * 10) / 10;

type Props = {
  draft: Timeline;
  assets: AssetLists;
  busy: boolean;
  onSegment: (seg: Segment) => void;
  log: (msg: string) => void;
};

export const TimelineTracks: React.FC<Props> = ({ draft, assets, busy, onSegment, log }) => {
  const [binQuery, setBinQuery] = useState("");
  const [dropLane, setDropLane] = useState<"" | MediaKind>("");
  const [selected, setSelected] = useState<{ segId: string; kind: MediaKind } | null>(null);

  const total = totalDurationSeconds(draft);
  const blocks = useMemo(() => {
    const starts = partStarts(draft);
    return timelineParts(draft).map((part, i) => ({ part, start: starts[i] ?? 0 }));
  }, [draft]);
  const segBlocks = blocks.flatMap(({ part, start }) => (part.kind === "segment" ? [{ seg: part.segment, start }] : []));

  const pct = (x: number) => `${total > 0 ? ((x / total) * 100).toFixed(2) : 0}%`;
  const ticks = Array.from({ length: Math.floor(total / 5) + 1 }, (_, i) => i * 5);
  const binMatch = (p: string) => baseName(p).toLowerCase().includes(binQuery.trim().toLowerCase());

  const onLaneDragOver = (kind: MediaKind) => (e: React.DragEvent) => {
    if (busy || !e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    setDropLane(kind);
  };

  // Thả asset vào track: tìm segment tại vị trí thả, gán meme/sfx với `at` tương đối đầu segment.
  // Intro/outro không có meme/sfx → thả vào đó thì gắn vào segment gần nhất.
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
    const t = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * total;
    const hit =
      segBlocks.find(({ seg, start }) => t >= start && t <= start + seg.duration + draft.gap) ??
      (t < segBlocks[0].start ? segBlocks[0] : segBlocks[segBlocks.length - 1]);
    const at = round1(Math.max(0, Math.min(hit.seg.duration - 0.1, t - hit.start)));
    const seg = hit.seg;
    onSegment(
      kind === "meme"
        ? { ...seg, meme: { file: asset.path, at, duration: seg.meme?.duration ?? MEME_DEFAULT_DUR, position: seg.meme?.position ?? "center" } }
        : { ...seg, sfx: { file: asset.path, at, volume: seg.sfx?.volume ?? null } },
    );
    setSelected({ segId: seg.id, kind });
    log(`${kind === "meme" ? "Meme" : "SFX"} ${baseName(asset.path)} → ${segTitle(draft, seg)} @${at}s (bấm Lưu timeline để ghi).`);
  };

  const dragStart = (asset: DragAsset) => (e: React.DragEvent) => {
    e.dataTransfer.setData(DRAG_MIME, JSON.stringify(asset));
    e.dataTransfer.effectAllowed = "copy";
  };

  const sel = selected ? draft.segments.find((s) => s.id === selected.segId) : undefined;
  const selMeme = selected?.kind === "meme" ? sel?.meme : undefined;
  const selSfx = selected?.kind === "sfx" ? sel?.sfx : undefined;

  const lanes = ["Giọng", "Meme", "SFX", "Nhạc"] as const;

  return (
    <section className="card timeline tl-split" aria-labelledby="tl">
      <aside className="bin" aria-labelledby="bin">
        <h2 id="bin">Kho meme &amp; SFX</h2>
        <input type="search" aria-label="Tìm asset" placeholder="Tìm…" value={binQuery} onChange={(e) => setBinQuery(e.target.value)} />
        <div className="bin-memes">
          {assets.meme.filter(binMatch).map((p) => (
            <div key={p} className="bin-meme" draggable={!busy} onDragStart={dragStart({ kind: "meme", path: p })} title={`Kéo vào track Meme — ${p}`}>
              {/\.(gif|png|jpe?g|webp)$/i.test(p) && <img src={`/${p}`} alt="" loading="lazy" />}
              <span>{baseName(p)}</span>
            </div>
          ))}
          {assets.meme.length === 0 && <p className="muted small bin-empty">Chưa có meme — bỏ file vào assets/meme/.</p>}
        </div>
        <ul className="bin-sfx">
          {assets.sfx.filter(binMatch).map((p) => (
            <li key={p} draggable={!busy} onDragStart={dragStart({ kind: "sfx", path: p })} title={`Kéo vào track SFX — ${p}`}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg>
              {baseName(p)}
            </li>
          ))}
          {assets.sfx.length === 0 && <li className="muted small">Chưa có SFX — bỏ file vào assets/sfx/.</li>}
        </ul>
      </aside>
      <div className="tl-main">
        <div className="card-head">
          <h2 id="tl">Timeline</h2>
          <span className="muted small">Kéo meme / SFX từ kho vào track · bấm khối để chỉnh · khối theo độ dài thật của từng đoạn</span>
        </div>
        <div className="tl-scroll">
          <div className="tl">
            <div className="tl-row ruler">
              <span className="tl-label" />
              <div className="tl-track">
                {ticks.map((t) => (<span key={t} style={{ left: pct(t) }}>{t}s</span>))}
              </div>
            </div>
            {lanes.map((name) => {
              const kind: MediaKind | null = name === "Meme" ? "meme" : name === "SFX" ? "sfx" : null;
              return (
                <div className="tl-row" key={name}>
                  <span className="tl-label">{name}</span>
                  <div
                    className={`tl-track lane ${kind && dropLane === kind ? "drop" : ""}`}
                    onDragOver={kind ? onLaneDragOver(kind) : undefined}
                    onDragLeave={() => setDropLane("")}
                    onDrop={kind ? onLaneDrop(kind) : undefined}
                  >
                    {name === "Giọng" && blocks.map(({ part, start }) => (
                      <div key={part.id} className={`block ${part.kind === "segment" ? part.segment.kind : "intro"}`} style={{ left: pct(start), width: pct(part.duration) }}>
                        {part.kind === "segment" ? segTitle(draft, part.segment) : part.kind === "intro" ? "Intro" : "Outro"}
                      </div>
                    ))}
                    {name === "Meme" && segBlocks.filter(({ seg }) => seg.meme).map(({ seg, start }) => (
                      <button
                        type="button"
                        key={seg.id}
                        className={`block meme ${selected?.segId === seg.id && selected.kind === "meme" ? "sel" : ""}`}
                        style={{ left: pct(start + (seg.meme?.at ?? 0)), width: pct(seg.meme?.duration ?? MEME_DEFAULT_DUR) }}
                        onClick={() => setSelected({ segId: seg.id, kind: "meme" })}
                      >
                        {baseName(seg.meme?.file ?? "")}
                      </button>
                    ))}
                    {name === "SFX" && segBlocks.filter(({ seg }) => seg.sfx).map(({ seg, start }) => (
                      <button
                        type="button"
                        key={seg.id}
                        className={`block sfx ${selected?.segId === seg.id && selected.kind === "sfx" ? "sel" : ""}`}
                        style={{ left: pct(start + (seg.sfx?.at ?? 0)), width: pct(SFX_BLOCK_SEC) }}
                        onClick={() => setSelected({ segId: seg.id, kind: "sfx" })}
                      >
                        {baseName(seg.sfx?.file ?? "")}
                      </button>
                    ))}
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
                  const at = round1(Math.max(0, Math.min(sel.duration - 0.1, Number(e.target.value) || 0)));
                  onSegment(selMeme ? { ...sel, meme: { ...selMeme, at } } : { ...sel, sfx: { ...selSfx!, at } });
                }}
              />
            </label>
            {selMeme && (
              <>
                <label>
                  Dài (s)
                  <input
                    type="number" min={0.1} max={30} step={0.1} disabled={busy} value={selMeme.duration}
                    onChange={(e) => onSegment({ ...sel, meme: { ...selMeme, duration: round1(Math.max(0.1, Math.min(30, Number(e.target.value) || 0.1))) } })}
                  />
                </label>
                <label>
                  Vị trí
                  <select disabled={busy} value={selMeme.position} onChange={(e) => onSegment({ ...sel, meme: { ...selMeme, position: e.target.value as "top" | "center" } })}>
                    <option value="center">Giữa</option>
                    <option value="top">Trên</option>
                  </select>
                </label>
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
              onClick={() => {
                onSegment(selMeme ? { ...sel, meme: null } : { ...sel, sfx: null });
                setSelected(null);
              }}
            >
              Xoá khối
            </button>
            <button type="button" className="pill sm" onClick={() => setSelected(null)}>Đóng</button>
          </div>
        )}
      </div>
    </section>
  );
};
