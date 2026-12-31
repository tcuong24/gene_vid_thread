import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import { chatFromImage, deleteChat, getChats, putChat, redoChat, replaceChatImage, uploadChat, uploadProjectImage, type ChatPut } from "../api/chats";
import { cancelJob, streamLog } from "../api/client";
import {
  listAssets,
  listProjects,
  loadTimeline,
  resetLayout,
  saveTemplate,
  saveTimeline,
  startBuild,
  startRender,
  startTts,
} from "../api/projects";
import type { AssetLists, ChatImage, JobInfo, ProjectInfo } from "../api/types";
import { DEFAULT_STYLE, partStarts, timelineParts, totalDurationSeconds, type Bumper, type Segment, type Style, type Timeline } from "../../src/types";
import { AudioTab } from "./video/AudioTab";
import { cleanSpeech, diffSettings, fmt, isEmpty, staleParts } from "./video/draft";
import { IntroTab } from "./video/IntroTab";
import { MediaBin } from "./video/MediaBin";
import { LookTab } from "./video/LookTab";
import { PreviewPlayer } from "./video/PreviewPlayer";
import { SegmentsTab, type ChatActions } from "./video/SegmentsTab";
import { TimelineTracks } from "./video/TimelineTracks";
import { Rail, usePanels } from "./video/panels";

const MAX_LOG = 400;

type Tab = "seg" | "look" | "audio" | "intro";

const TABS: { value: Tab; label: string }[] = [
  { value: "seg", label: "Đoạn & giọng" },
  { value: "look", label: "Giao diện" },
  { value: "audio", label: "Nền & nhạc" },
  { value: "intro", label: "Intro / outro" },
];

const JOB_LABEL: Record<string, string> = {
  build: "Build",
  tts: "Tạo giọng",
  render: "Render mp4",
  render_preview: "Render thử 10s",
  ocr: "Đọc ảnh chat",
};

/** Intro/outro nháp gõ lại đúng như bản đã lưu → lấy lại bản đã lưu (còn audio) */
function restoreBumper(saved: Bumper | null | undefined, next: Bumper | null | undefined): Bumper | null {
  if (!next) return null;
  const sameSpeech = saved && cleanSpeech(saved.text, saved.speech) === cleanSpeech(next.text, next.speech);
  if (saved && saved.text === next.text.trim() && sameSpeech && saved.voice === next.voice) {
    return { ...saved, speech: next.speech, display: next.display, enabled: next.enabled };
  }
  return next;
}

export const Video: React.FC<{ go: (hash: string) => void; initialProject?: string }> = ({ go, initialProject = "" }) => {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [project, setProject] = useState("");
  const [assets, setAssets] = useState<AssetLists>({ bg: [], music: [], meme: [], sfx: [] });
  const [tab, setTab] = useState<Tab>("seg");
  // saved = timeline.json đang có trên đĩa; draft = bản đang sửa (Player phát bản này)
  const [saved, setSaved] = useState<Timeline | null>(null);
  const [chats, setChats] = useState<ChatImage[]>([]);
  const [draft, setDraft] = useState<Timeline | null>(null);
  const [anon, setAnon] = useState(false);
  const [saveDefault, setSaveDefault] = useState(false);
  const [log, setLog] = useState<string[]>(["Đang tải…"]);
  const [busy, setBusy] = useState<"" | JobInfo["kind"]>("");
  const [saving, setSaving] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [binOpen, setBinOpen] = useState(false); // ngăn Kho khi màn hẹp (≤1400px)
  const [logOpen, setLogOpen] = useState(false); // ngăn log trượt lên trên timeline
  const { folded, fold, gridVars } = usePanels(logOpen);
  const stopStream = useRef<(() => void) | null>(null);
  const logRef = useRef<HTMLOListElement>(null);
  const playerRef = useRef<PlayerRef>(null);
  const rendersMenu = useRef<HTMLDetailsElement>(null);

  const info = projects.find((p) => p.name === project);
  const total = draft ? totalDurationSeconds(draft) : 0;
  const stale = useMemo(() => (draft ? staleParts(draft) : []), [draft]);
  const silent = draft?.segments.some((s) => !s.audio) ?? false; // khung mới dựng: chưa tạo giọng → chưa render được
  const changes = useMemo(() => (saved && draft ? diffSettings(saved, draft) : {}), [saved, draft]);
  const dirty = !isEmpty(changes);
  const locked = !!busy || saving;
  const postAuthor = draft?.segments.find((s) => s.kind === "post")?.author;
  const look: Style = draft?.style ?? DEFAULT_STYLE;

  const append = useCallback((msg: string) => setLog((l) => [...l, msg].slice(-MAX_LOG)), []);

  const refreshProjects = useCallback(async () => {
    try {
      const list = await listProjects();
      setProjects(list);
      return list;
    } catch (e) {
      append((e as Error).message);
      return null;
    }
  }, [append]);

  const reloadChats = useCallback(async (name: string) => {
    try {
      setChats((await getChats(name)).chats);
    } catch {
      setChats([]);
    }
  }, []);

  const reloadTimeline = useCallback(async (name: string, waitMs = 0) => {
    const t = await loadTimeline(name, waitMs);
    setSaved(t);
    setDraft(t);
    void reloadChats(name);
    if (!t) append(`${name}: chưa có timeline.json — bấm Build.`);
  }, [append, reloadChats]);

  const follow = useCallback((job: JobInfo) => {
    stopStream.current?.();
    setBusy(job.kind);
    setJobId(job.id);
    setLogOpen(true);
    setProgress(0);
    stopStream.current = streamLog(
      job.id,
      (line) => {
        append(line);
        // Remotion in dạng "Rendered 120/300" → thanh tiến độ
        const m = /(\d+)\s*\/\s*(\d+)/.exec(line);
        if (job.kind.startsWith("render") && m && Number(m[2]) > 0) setProgress(Math.min(100, (Number(m[1]) / Number(m[2])) * 100));
      },
      (status) => {
        stopStream.current = null;
        setBusy("");
        setJobId(null);
        setProgress(status === "ok" ? 100 : 0);
        append(`${JOB_LABEL[job.kind] ?? job.kind}: ${status}.`);
        void refreshProjects();
        // tts lỗi giữa chừng vẫn có thể đã lưu một phần → luôn đọc lại
        if ((job.kind === "build" && status === "ok") || job.kind === "tts" || job.kind === "ocr") void reloadTimeline(job.project, 2000);
      },
    );
  }, [append, refreshProjects, reloadTimeline]);

  useEffect(() => {
    void (async () => {
      const list = await refreshProjects();
      try {
        setAssets(await listAssets());
      } catch (e) {
        append((e as Error).message);
      }
      if (list && list.length > 0) {
        // #/video?project=… (mở từ Chi tiết bài) → chọn đúng project đó nếu có
        setProject(list.some((p) => p.name === initialProject) ? initialProject : list[0].name);
        setLog(["Sẵn sàng."]);
      }
    })();
    return () => stopStream.current?.();
  }, [refreshProjects, append]);

  useEffect(() => {
    if (!project) return;
    void reloadTimeline(project);
    // Project đang có job chạy dở (vd. tải lại trang) → nghe tiếp log
    const running = projects.find((p) => p.name === project)?.job;
    if (running && running.status === "running") follow(running);
    // Chỉ chạy khi đổi project
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  // Thả file ảnh lệch khỏi vùng thả: chặn trình duyệt mở ảnh (sẽ rời trang, mất bản nháp chưa lưu)
  useEffect(() => {
    const stop = (e: DragEvent) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  // Menu "Bản đã render": bấm ra ngoài thì đóng
  useEffect(() => {
    const close = (e: MouseEvent) => {
      const menu = rendersMenu.current;
      if (menu?.open && !menu.contains(e.target as Node)) menu.open = false;
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log, logOpen]);

  // --- Sửa bản nháp ---

  const onSegment = useCallback((seg: Segment) => {
    setDraft((d) => (d ? { ...d, segments: d.segments.map((s) => (s.id === seg.id ? seg : s)) } : d));
  }, []);

  const onChange = useCallback((patch: Partial<Timeline>) => {
    setDraft((d) => {
      if (!d) return d;
      const next = { ...d, ...patch };
      if ("intro" in patch) next.intro = restoreBumper(saved?.intro, patch.intro);
      if ("outro" in patch) next.outro = restoreBumper(saved?.outro, patch.outro);
      return next;
    });
  }, [saved]);

  const onLook = (p: Partial<Style>) => onChange({ style: { ...look, ...p } });

  // --- Hành động ---

  /** Lưu phần đã sửa (+ mẫu nếu tick). Trả false nếu lỗi. */
  const save = async (): Promise<boolean> => {
    if (!project || !saved || !draft) return false;
    setSaving(true);
    try {
      if (dirty) {
        const res = await saveTimeline(project, changes);
        let tl = res.timeline;
        // "Giữ thanh tên" đổi → dựng lại đoạn chat để tính lại chỗ cắt đầu ảnh (crop_top)
        if (changes.style !== undefined && (draft.style?.chat_head ?? true) !== (saved.style?.chat_head ?? true)) {
          for (const c of chats) tl = (await putChat(project, c.id, {})).timeline;
        }
        setSaved(tl);
        setDraft(tl);
        append(`Đã lưu: ${Object.keys(changes).join(", ")}.${res.stale.length ? ` Cần tạo giọng: ${res.stale.join(", ")}.` : ""}`);
      }
      if (saveDefault) {
        const sp = (b?: Bumper | null) => (b ? { text: b.text, speech: cleanSpeech(b.text, b.speech), voice: b.voice, display: b.display, enabled: b.enabled !== false } : null);
        await saveTemplate({
          bg: draft.bg.endsWith(".gitkeep") ? null : draft.bg,
          music: draft.music ?? null,
          gap: draft.gap,
          style: draft.style ?? null,
          intro: sp(draft.intro),
          outro: sp(draft.outro),
        });
        append("Đã lưu làm mẫu mặc định cho video mới.");
      }
      if (!dirty && !saveDefault) append("Không có thay đổi để lưu.");
      return true;
    } catch (e) {
      append(`Lỗi lưu: ${(e as Error).message}`);
      return false;
    } finally {
      setSaving(false);
    }
  };

  /** Tạo giọng: seg cụ thể (fresh nếu không có gì đổi) hoặc mọi phần đang cần. Lưu trước nếu có sửa. */
  const runTts = async (seg?: string) => {
    if (!project) return;
    if (dirty && !(await save())) return;
    try {
      const fresh = seg !== undefined && !stale.includes(seg);
      const job = await startTts(project, seg ? { seg, fresh } : {});
      append(`Tạo giọng${seg ? ` ${seg}` : ""}: job ${job.id} bắt đầu.`);
      follow(job);
    } catch (e) {
      append(`Lỗi tạo giọng: ${(e as Error).message}`);
    }
  };

  // --- Ảnh chat: lưu bản nháp trước (server dựng lại timeline), rồi gọi API ---

  const chatJob = async (what: string, run: () => Promise<JobInfo>) => {
    if (!project) return;
    if (dirty && !(await save())) return;
    try {
      const job = await run();
      append(`${what}: job ${job.id} bắt đầu.`);
      follow(job);
    } catch (e) {
      append(`Lỗi ${what.toLowerCase()}: ${(e as Error).message}`);
    }
  };

  const chatActions: ChatActions = {
    upload: (file, after) => void chatJob(`Đọc ảnh chat ${file.name}`, () => uploadChat(project, file, after)),
    fromImage: (file, after) => void chatJob(`Đọc từng tin nhắn ${file.split("/").pop()}`, () => chatFromImage(project, file, after)),
    redo: (id) => void chatJob(`OCR lại ${id}`, () => redoChat(project, id)),
    replace: (id, file) => void chatJob(`Đổi ảnh ${id}`, () => replaceChatImage(project, id, file)),
    put: (id: string, body: ChatPut) => void (async () => {
      if (!project || (dirty && !(await save()))) return;
      setSaving(true);
      try {
        const res = await putChat(project, id, body);
        setChats(res.chats.chats);
        setSaved(res.timeline);
        setDraft(res.timeline);
        res.warnings.forEach(append);
        if (res.stale.length) append(`Cần tạo giọng: ${res.stale.length} phần.`);
      } catch (e) {
        append(`Lỗi sửa ảnh chat: ${(e as Error).message}`);
      } finally {
        setSaving(false);
      }
    })(),
    remove: (id) => void (async () => {
      if (!project || (dirty && !(await save()))) return;
      setSaving(true);
      try {
        const res = await deleteChat(project, id);
        append(`Đã chuyển ảnh ${id} vào thùng rác (${res.trashed}).`);
        await reloadTimeline(project);
        void refreshProjects();
      } catch (e) {
        append(`Lỗi xoá ảnh chat: ${(e as Error).message}`);
      } finally {
        setSaving(false);
      }
    })(),
  };
  const chatOnly = !!info && !info.has_input && !info.post_id;

  /** Ảnh từ máy cho khối ảnh: tải vào projects/<p>/images/ (khối chỉ vào timeline khi Lưu) */
  const uploadImage = async (file: File) => {
    try {
      const im = await uploadProjectImage(project, file);
      append(`Đã tải ảnh ${file.name} (${im.width}×${im.height}).`);
      return im;
    } catch (e) {
      append(`Lỗi tải ảnh: ${(e as Error).message}`);
      return null;
    }
  };

  /** "Xếp lại theo Chi tiết bài": bỏ thứ tự xếp tay + khối tự viết / ảnh, build lại */
  const onResetLayout = async () => {
    if (!project) return;
    const lost = draft?.segments.filter((s) => s.kind === "text" || s.kind === "image").length ?? 0;
    const ok = window.confirm(
      `Xếp lại ${project} theo Chi tiết bài?\n\nThứ tự tự xếp, khung gom tay${lost ? ` và ${lost} khối lời tự viết / ảnh` : ""} sẽ bị bỏ` +
        `${dirty ? ", phần sửa chưa lưu cũng mất" : ""}. Video được build lại (cần tạo giọng lại phần mới).`,
    );
    if (!ok) return;
    try {
      const job = await resetLayout(project);
      append(`Xếp lại theo Chi tiết bài: job ${job.id} bắt đầu.`);
      follow(job);
    } catch (e) {
      append(`Lỗi xếp lại: ${(e as Error).message}`);
    }
  };

  const listen = (partId: string) => {
    if (!draft) return;
    const i = timelineParts(draft).findIndex((p) => p.id === partId);
    if (i < 0) {
      append(`${partId}: chưa có giọng để nghe.`);
      return;
    }
    const start = partStarts(draft)[i] ?? 0;
    fold("player", false); // đang thu gọn thì mở ra để vừa nghe vừa xem
    playerRef.current?.seekTo(Math.round(start * (draft.fps || 30)));
    playerRef.current?.play();
  };

  const doAction = async (action: "build" | "render" | "render_preview") => {
    if (!project) return;
    if (action === "build" && dirty) {
      append("Lưu thay đổi trước khi build…");
      if (!(await save())) return;
    }
    if (action !== "build" && (dirty || stale.length > 0)) {
      append(`Lưu ý: render dùng timeline đã lưu${stale.length ? ` (còn ${stale.length} phần chưa tạo giọng)` : ""}${dirty ? ", thay đổi chưa lưu không có trong video" : ""}.`);
    }
    try {
      const job =
        action === "build"
          ? await startBuild(project, { manual: true, gap: draft?.gap })
          : await startRender(project, { preview: action === "render_preview", anonymize: anon });
      append(`${JOB_LABEL[job.kind] ?? job.kind}: job ${job.id} bắt đầu.`);
      follow(job);
    } catch (e) {
      append(`Lỗi ${action}: ${(e as Error).message}`);
    }
  };

  const cancel = async () => {
    if (jobId === null) return;
    try {
      await cancelJob(jobId);
      append("Đang huỷ…");
    } catch (e) {
      append(`Lỗi huỷ: ${(e as Error).message}`);
    }
  };

  const switchProject = (name: string) => {
    if (dirty && !window.confirm("Có thay đổi chưa lưu — bỏ và chuyển project?")) return;
    setProject(name);
  };

  return (
    <div className="screen video" style={gridVars}>
      <div className="crumb">
        <button type="button" className="link" onClick={() => go("#/library")}>← Kho bài</button>
        <span aria-hidden="true">/</span>
        <label className="sr-only" htmlFor="proj">Project</label>
        <select id="proj" className="project-select" value={project} disabled={locked} onChange={(e) => switchProject(e.target.value)}>
          {projects.length === 0 && <option value="">(chưa có project)</option>}
          {projects.map((p) => (<option key={p.name} value={p.name}>{p.name}</option>))}
        </select>
        <span className="muted">
          {postAuthor ? `@${postAuthor}` : chatOnly ? "chỉ ảnh chat" : "@—"} · {draft?.segments.filter((s) => s.kind === "comment").length ?? 0} comment
          {chats.length > 0 ? ` · ${chats.length} ảnh chat` : ""} · ~{fmt(total)}
        </span>
        <div className="grow" />
        {dirty && <span className="status"><span className="dot" style={{ background: "#d97706" }} />Có thay đổi chưa lưu</span>}
        {stale.length > 0 && (
          <button type="button" className={silent ? "primary" : "pill outline"} disabled={locked} title={stale.join(", ")} onClick={() => runTts()}>
            Tạo giọng ({stale.length} phần)
          </button>
        )}
        <button type="button" className="pill" disabled={locked || !info?.has_timeline || (!dirty && !saveDefault)} onClick={() => void save()}>Lưu timeline</button>
        <button type="button" className="pill outline" disabled={locked || !project || chatOnly} onClick={() => doAction("build")}
          title={chatOnly ? "Project chỉ có ảnh chat — dùng “Tạo giọng”" : undefined}>Build (tạo giọng)</button>
        <button type="button" className={silent ? "pill outline" : "primary"} disabled={locked || !info?.has_timeline || silent} onClick={() => doAction("render")}
          title={silent ? "Còn đoạn chưa tạo giọng" : undefined}>Render mp4</button>
        <details className="menu" ref={rendersMenu}>
          <summary className="pill">Bản đã render ({info?.renders?.length ?? 0})</summary>
          <div className="menu-pop card">
            <ul className="renders">
              {(info?.renders ?? []).length === 0 && <li className="muted">Chưa có</li>}
              {(info?.renders ?? []).map((r) => (
                <li key={r.file} title={r.path}>
                  <span className="grow">{r.file} · {(r.size / 1048576).toFixed(1)} MB</span>
                  <span className="muted small">{new Date(r.mtime * 1000).toLocaleString()}</span>
                </li>
              ))}
            </ul>
            <button type="button" className="pill" disabled={locked || !info?.has_timeline || silent} onClick={() => doAction("render_preview")}>Render thử 10 giây</button>
          </div>
        </details>
        <button type="button" className={`pill ${busy ? "outline" : ""}`} aria-expanded={logOpen} onClick={() => setLogOpen((o) => !o)}>
          {busy ? `${JOB_LABEL[busy] ?? busy}${busy.startsWith("render") ? ` ${Math.round(progress)}%` : "…"}` : "Log"}
        </button>
      </div>

      <section className={`card bin ${binOpen ? "open" : ""} ${folded.bin ? "folded" : ""}`} aria-labelledby="bin">
        <Rail label="Kho meme & SFX" onOpen={() => fold("bin", false)} />
        <MediaBin assets={assets} busy={locked || !info?.has_timeline} onClose={() => setBinOpen(false)} onFold={() => fold("bin", true)} onChatFile={(f) => chatActions.upload(f, "end")} />
      </section>

      <section className={`card phone-wrap ${folded.player ? "folded" : ""}`} aria-label="Xem trước">
        <Rail label="Xem trước" onOpen={() => fold("player", false)} />
        <button type="button" className="icon fold fold-corner" aria-label="Thu gọn Xem trước" title="Thu gọn Xem trước"
          onClick={() => { playerRef.current?.pause(); fold("player", true); }}>◂</button>
        <button type="button" className="pill sm bin-toggle" aria-expanded={binOpen} onClick={() => setBinOpen((o) => !o)}>Kho meme &amp; SFX</button>
        <div className="player-stage">
          <PreviewPlayer ref={playerRef} project={project} timeline={draft} anonymize={anon} />
        </div>
        <div className="player-meta muted small">
          <span>1080×1920 · 30fps · {fmt(total)}</span>
          {dirty && <span>· đang xem bản chưa lưu</span>}
        </div>
      </section>

      <section className={`card config ${folded.config ? "folded" : ""}`} aria-label="Tuỳ chỉnh">
        <Rail label="Tuỳ chỉnh" onOpen={() => fold("config", false)} />
        <div className="tabs" role="tablist" aria-label="Nhóm tuỳ chỉnh">
          {TABS.map((t) => (
            <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} className={`chip ${tab === t.value ? "on" : ""}`} onClick={() => setTab(t.value)}>
              {t.label}
            </button>
          ))}
          <button type="button" className="icon fold" aria-label="Thu gọn Tuỳ chỉnh" title="Thu gọn Tuỳ chỉnh" onClick={() => fold("config", true)}>▸</button>
        </div>
        <div className="config-body">
          {!draft && <p className="pad muted">Chưa có timeline — bấm Build để tạo giọng.</p>}
          {draft && tab === "seg" && (
            <SegmentsTab draft={draft} saved={saved} chats={chats} stale={stale} busy={locked} postId={info?.post_id ?? null}
              onSegment={onSegment} onDraft={setDraft} onListen={listen}
              onRegenerate={(id) => void runTts(id || undefined)} onUpload={uploadImage} onResetLayout={chatOnly ? null : () => void onResetLayout()}
              onError={append} chat={chatActions} />
          )}
          {draft && tab === "look" && <LookTab look={look} onLook={onLook} anonymize={anon} onAnonymize={setAnon} />}
          {draft && tab === "audio" && <AudioTab draft={draft} assets={assets} onChange={onChange} />}
          {draft && tab === "intro" && (
            <IntroTab draft={draft} stale={stale} busy={locked} onChange={onChange} onListen={listen} saveDefault={saveDefault} onSaveDefault={setSaveDefault} onError={append} />
          )}
        </div>
      </section>

      <div className={`tl-slot ${folded.timeline && !logOpen ? "folded" : ""}`}>
        <Rail label="Timeline" flat onOpen={() => fold("timeline", false)} />
        {draft ? <TimelineTracks draft={draft} busy={locked} onSegment={onSegment} log={append} onFold={() => fold("timeline", true)} /> : <section className="card timeline" />}

        {logOpen && (
          <section className="card job-dock" aria-labelledby="dock">
            <div className="card-head">
              <h2 id="dock">{busy ? JOB_LABEL[busy] ?? busy : "Log"}</h2>
              <span className="muted tabular">{busy ? (busy.startsWith("render") ? `${Math.round(progress)}%` : "đang chạy") : ""}</span>
              <div className="grow" />
              <button type="button" className="danger-outline sm" disabled={jobId === null} onClick={cancel}>Huỷ job</button>
              <button type="button" className="pill sm" onClick={() => setLogOpen(false)}>Thu gọn</button>
            </div>
            <div className="progress" role="progressbar" aria-label="Tiến độ" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${progress}%` }} />
            </div>
            <ol className="log" ref={logRef}>
              {log.map((l, i) => (<li key={i} className={i === log.length - 1 ? "current" : ""}>{l}</li>))}
            </ol>
          </section>
        )}
      </div>
    </div>
  );
};
