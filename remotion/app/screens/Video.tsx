import React, { useMemo, useState } from "react";
import { runAction } from "../api";
import { POST, Segment, TIMELINE_GAP, VIDEO_PROJECTS, VIDEO_SEGMENTS, VOICES } from "../mock";
import { Field, Seg, Switch } from "../ui";

type Tab = "seg" | "look" | "audio" | "intro";

const fmt = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

export const Video: React.FC<{ go: (hash: string) => void }> = ({ go }) => {
  const [project, setProject] = useState(VIDEO_PROJECTS[0]);
  const [tab, setTab] = useState<Tab>("seg");
  const [segs, setSegs] = useState<Segment[]>(VIDEO_SEGMENTS);
  const [anon, setAnon] = useState(false);
  const [cardStyle, setCardStyle] = useState("light");
  const [cardSize, setCardSize] = useState(42);
  const [capStyle, setCapStyle] = useState("word");
  const [capPos, setCapPos] = useState("below");
  const [bg, setBg] = useState("assets/bg/dark_loop.mp4");
  const [music, setMusic] = useState("none");
  const [musicVol, setMusicVol] = useState(30);
  const [duck, setDuck] = useState(40);
  const [gap, setGap] = useState(4);
  const [hook, setHook] = useState("");
  const [outro, setOutro] = useState("");
  const [introStyle, setIntroStyle] = useState("big");
  const [saveDefault, setSaveDefault] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [log, setLog] = useState<string[]>(["Sẵn sàng. Chưa build."]);
  const [busy, setBusy] = useState<"" | "build" | "render">("");

  const gapSec = gap / 10;
  const total = useMemo(() => segs.reduce((a, s) => a + s.seconds, 0) + gapSec * Math.max(0, segs.length - 1), [segs, gapSec]);

  // Vị trí các khối trên timeline (tính theo %)
  const blocks = useMemo(() => {
    let t = 0;
    return segs.map((s) => {
      const start = t;
      t += s.seconds + gapSec;
      return { seg: s, start };
    });
  }, [segs, gapSec]);

  const pct = (x: number) => `${((x / total) * 100).toFixed(2)}%`;
  const width = (x: number) => `${((x / total) * 100).toFixed(2)}%`;
  const memeStart = blocks[1]?.start ?? 0;
  const ticks = Array.from({ length: Math.floor(total / 5) + 1 }, (_, i) => i * 5);

  const updateSeg = (id: string, patch: Partial<Segment>) => {
    setSegs((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    setDirty(true);
  };

  const append = (msg: string) => setLog((l) => [...l, msg]);

  const doAction = async (action: "build" | "render") => {
    setBusy(action);
    append(action === "build" ? "build: đang tạo giọng…" : "render: đang ghép mp4…");
    const msg = await runAction(action, project);
    append(msg);
    setBusy("");
    setDirty(false);
  };

  const save = () => {
    setDirty(false);
    append("Đã lưu timeline (trên trình duyệt — chưa nối backend).");
  };

  const tabs: { value: Tab; label: string }[] = [
    { value: "seg", label: "Đoạn & giọng" },
    { value: "look", label: "Giao diện" },
    { value: "audio", label: "Nền & nhạc" },
    { value: "intro", label: "Intro / outro" },
  ];

  return (
    <div className="screen video">
      <div className="crumb sticky">
        <button type="button" className="link" onClick={() => go("#/post")}>← Chi tiết bài</button>
        <span aria-hidden="true">/</span>
        <label className="sr-only" htmlFor="proj">Project</label>
        <select id="proj" className="project-select" value={project} onChange={(e) => setProject(e.target.value)}>
          {VIDEO_PROJECTS.map((p) => (<option key={p}>{p}</option>))}
        </select>
        <span className="muted">@{POST.author} · {segs.filter((s) => s.kind === "comment").length} comment · ~{fmt(total)}</span>
        <div className="grow" />
        {dirty && <span className="status"><span className="dot" style={{ background: "#d97706" }} />Có thay đổi chưa build</span>}
        <button type="button" className="pill" onClick={save}>Lưu timeline</button>
        <button type="button" className="pill outline" disabled={!!busy} onClick={() => doAction("build")}>Build (tạo giọng)</button>
        <button type="button" className="primary" disabled={!!busy} onClick={() => doAction("render")}>Render mp4</button>
      </div>

      <div className="split video-top">
        <section className="card phone-wrap" aria-label="Xem trước">
          <div className={`phone ${cardStyle}`}>
            <div className="phone-card">
              <div className="post-author">
                <span className="avatar sm" aria-hidden="true" />
                <span className="strong" style={{ fontSize: 11 }}>{anon ? "@người_dùng_1" : `@${POST.author}`}</span>
              </div>
              <div style={{ fontSize: cardSize / 4 }}>[Nội dung bài viết hiển thị trên card…]</div>
            </div>
            {capStyle !== "off" && <div className="caption-chip">{capStyle === "word" ? "CAPTION THEO TỪ" : "CẢ CÂU"}</div>}
            <div className="meme-ph">meme</div>
          </div>
          <div className="player">
            <button type="button" className="play" aria-label={playing ? "Tạm dừng" : "Phát"} onClick={() => setPlaying((p) => !p)}>
              {playing ? "❚❚" : "▶"}
            </button>
            <span className="tabular">{playing ? "0:07" : "0:00"} / {fmt(total)}</span>
            <div className="grow" />
            <span className="muted small">1080×1920 · 30fps</span>
          </div>
        </section>

        <section className="card grow-card" aria-label="Tuỳ chỉnh">
          <div className="tabs" role="tablist" aria-label="Nhóm tuỳ chỉnh">
            {tabs.map((t) => (
              <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} className={`chip ${tab === t.value ? "on" : ""}`} onClick={() => setTab(t.value)}>
                {t.label}
              </button>
            ))}
          </div>

          {tab === "seg" && (
            <ul className="seg-list">
              {segs.map((s) => (
                <li key={s.id} className="seg-row">
                  <div className="col seg-name">
                    <span className="strong">{s.title}</span>
                    <span className="sub">{s.sub}</span>
                  </div>
                  <div className="field grow">
                    <label className="sr-only" htmlFor={`t-${s.id}`}>Lời đọc {s.title}</label>
                    <textarea id={`t-${s.id}`} rows={2} value={s.text} onChange={(e) => updateSeg(s.id, { text: e.target.value })} />
                  </div>
                  <div className="seg-ctrl">
                    <select aria-label="Giọng đọc" value={s.voice} onChange={(e) => updateSeg(s.id, { voice: e.target.value })}>
                      {VOICES.map((v) => (<option key={v}>{v}</option>))}
                    </select>
                    <button type="button" className="icon" aria-label="Nghe đoạn này" onClick={() => append(`Nghe thử “${s.title}” — chưa nối backend.`)}>▶</button>
                    <button type="button" className="pill sm" onClick={() => append(`Tạo lại giọng “${s.title}” — chưa nối backend.`)}>Tạo lại giọng</button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {tab === "look" && (
            <div className="form-grid two pad">
              <Field label="Kiểu card" id="l1">
                <select id="l1" value={cardStyle} onChange={(e) => setCardStyle(e.target.value)}>
                  <option value="light">Sáng (giống Threads)</option>
                  <option value="dark">Tối</option>
                  <option value="glass">Trong suốt mờ</option>
                </select>
              </Field>
              <Field label={`Cỡ chữ card: ${cardSize}px`} id="l2">
                <input id="l2" type="range" min={28} max={64} value={cardSize} onChange={(e) => setCardSize(Number(e.target.value))} />
              </Field>
              <Field label="Kiểu caption" id="l3">
                <select id="l3" value={capStyle} onChange={(e) => setCapStyle(e.target.value)}>
                  <option value="word">Từng từ, tô vàng từ đang đọc</option>
                  <option value="line">Cả câu, chữ trắng viền đen</option>
                  <option value="off">Tắt caption</option>
                </select>
              </Field>
              <Field label="Vị trí caption" id="l4">
                <select id="l4" value={capPos} onChange={(e) => setCapPos(e.target.value)}>
                  <option value="below">Dưới card</option>
                  <option value="middle">Giữa màn</option>
                  <option value="bottom">Gần đáy</option>
                </select>
              </Field>
              <div className="wide">
                <div className="row-inline">
                  <Switch on={anon} label="Ẩn tên tác giả" onChange={setAnon} />
                  <span><strong>Ẩn tên tác giả</strong> <span className="muted">— hiện “@người_dùng_1, 2…” thay tên thật</span></span>
                </div>
              </div>
            </div>
          )}

          {tab === "audio" && (
            <div className="form-grid two pad">
              <Field label="Video nền" id="a1">
                <select id="a1" value={bg} onChange={(e) => setBg(e.target.value)}>
                  <option value="assets/bg/dark_loop.mp4">assets/bg/dark_loop.mp4</option>
                </select>
              </Field>
              <Field label="Nhạc nền" id="a2">
                <select id="a2" value={music} onChange={(e) => setMusic(e.target.value)}>
                  <option value="none">Không nhạc</option>
                  <option value="music1">assets/music/[file].mp3</option>
                </select>
              </Field>
              <Field label={`Âm lượng nhạc: ${(musicVol / 100).toFixed(2)}`} id="a3">
                <input id="a3" type="range" min={0} max={100} value={musicVol} onChange={(e) => setMusicVol(Number(e.target.value))} />
              </Field>
              <Field label={`Giảm nhạc khi có giọng: ×${(duck / 100).toFixed(1)}`} id="a4">
                <input id="a4" type="range" min={0} max={100} value={duck} onChange={(e) => setDuck(Number(e.target.value))} />
              </Field>
              <Field label={`Khoảng nghỉ giữa đoạn: ${gapSec.toFixed(1)}s`} id="a5" wide>
                <input id="a5" type="range" min={0} max={20} value={gap} onChange={(e) => { setGap(Number(e.target.value)); setDirty(true); }} />
              </Field>
            </div>
          )}

          {tab === "intro" && (
            <div className="form-stack pad">
              <Field label="Câu mở đầu (hook)" id="i1" wide>
                <input id="i1" value={hook} placeholder="VD: Bài này đang gây tranh cãi trên Threads…" onChange={(e) => setHook(e.target.value)} />
              </Field>
              <Field label="Câu kết (outro)" id="i2" wide>
                <input id="i2" value={outro} placeholder="VD: Bạn đứng về phía ai? Follow để xem phần sau." onChange={(e) => setOutro(e.target.value)} />
              </Field>
              <div className="form-grid two">
                <Field label="Giọng intro/outro" id="i3">
                  <select id="i3">{VOICES.map((v) => (<option key={v}>{v}</option>))}</select>
                </Field>
                <Field label="Hiển thị" id="i4">
                  <select id="i4" value={introStyle} onChange={(e) => setIntroStyle(e.target.value)}>
                    <option value="big">Chữ lớn giữa màn</option>
                    <option value="voice">Chỉ đọc, không chữ</option>
                  </select>
                </Field>
              </div>
              <label className="check">
                <input type="checkbox" checked={saveDefault} onChange={(e) => setSaveDefault(e.target.checked)} />
                <span>Dùng làm mẫu mặc định cho video mới</span>
              </label>
            </div>
          )}
        </section>

        <section className="card side-build" aria-labelledby="rd">
          <h2 id="rd" className="card-title">Build &amp; render</h2>
          <div className="col">
            <div className="row-inline"><span>Render mp4</span><span className="grow" /><span className="muted tabular">{busy === "render" ? "đang chạy" : "—"}</span></div>
            <div className="progress" role="progressbar" aria-label="Tiến độ render" aria-valuenow={busy === "render" ? 50 : 0} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: busy === "render" ? "50%" : "0%" }} />
            </div>
          </div>
          <ol className="log">
            {log.map((l, i) => (<li key={i} className={i === log.length - 1 ? "current" : ""}>{l}</li>))}
          </ol>
          <button type="button" className="danger-outline" disabled={!busy}>Huỷ</button>
          <h3 className="sub-title">Bản đã render</h3>
          <ul className="renders">
            <li><span className="grow">out.mp4 · {fmt(total)}</span><button type="button" className="link">Mở</button><button type="button" className="link">Thư mục</button></li>
            <li><span className="grow">preview_10s.mp4</span><button type="button" className="link">Mở</button></li>
          </ul>
          <button type="button" className="pill">Render thử 10 giây</button>
        </section>
      </div>

      <section className="card timeline" aria-labelledby="tl">
        <div className="card-head">
          <h2 id="tl">Timeline</h2>
          <span className="muted small">Khối theo độ dài thật của từng đoạn · kéo thả meme/SFX sẽ có ở bước sau</span>
          <div className="grow" />
          {saveDefault && <span className="muted small">Lưu làm mẫu khi bấm Lưu timeline</span>}
        </div>
        <div className="tl-scroll">
          <div className="tl">
            <div className="tl-row ruler">
              <span className="tl-label" />
              <div className="tl-track">
                {ticks.map((t) => (<span key={t} style={{ left: pct(t) }}>{t}s</span>))}
              </div>
            </div>
            {(["Giọng", "Meme", "SFX", "Nhạc"] as const).map((name) => (
              <div className="tl-row" key={name}>
                <span className="tl-label">{name}</span>
                <div className="tl-track lane">
                  {name === "Giọng" && blocks.map(({ seg, start }) => (
                    <div key={seg.id} className={`block ${seg.kind}`} style={{ left: pct(start), width: width(seg.seconds) }}>{seg.title}</div>
                  ))}
                  {name === "Meme" && (
                    <>
                      <div className="block meme" style={{ left: pct(memeStart + 0.4), width: width(2) }}>shock.gif</div>
                      <div className="block meme" style={{ left: pct((blocks[3]?.start ?? 0) + 1), width: width(2.5) }}>cười.mp4</div>
                    </>
                  )}
                  {name === "SFX" && (
                    <>
                      <div className="block sfx" style={{ left: pct(memeStart + 0.4), width: width(0.8) }}>pop</div>
                      <div className="block sfx" style={{ left: pct(blocks[2]?.start ?? 0), width: width(0.8) }}>ting</div>
                      <div className="block sfx" style={{ left: pct(blocks[5]?.start ?? 0), width: width(0.8) }}>boom</div>
                    </>
                  )}
                  {name === "Nhạc" && (
                    <div className="block music" style={{ left: "0%", width: "100%" }}>{music === "none" ? "không nhạc" : "nhạc nền (giảm khi có giọng)"}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
