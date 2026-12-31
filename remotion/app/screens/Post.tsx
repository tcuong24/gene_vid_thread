import React, { useCallback, useEffect, useMemo, useState } from "react";
import { listCategories } from "../api/categories";
import { createManualPost, getPost, parseManualComments, setPartExcluded, setPicks, startPostVideo, updatePost } from "../api/posts";
import { listProjects } from "../api/projects";
import { createScrapeJob, listScrapeJobs, runScrapeJob, toInput, updateScrapeJob } from "../api/scrapeJobs";
import type { Decision, Pick, PostComment, PostDetail, PostMedia, PostPart } from "../api/types";
import { ImageModal } from "../components/ImageModal";
import { NEW_JOB, STATUS_LABEL } from "../config";
import { useApi } from "../hooks/useApi";
import { useJob } from "../hooks/useJob";
import { ErrorBox, Seg, StatusDot, fmtNum, fmtTime } from "../ui";

type View = "ok" | "error";
type Filter = "all" | Decision;

const DECISION_LABEL: Record<Decision, string> = { selected: "Chọn", kept: "Giữ", rejected: "Loại" };
// Khớp REASON_VI trong pipeline/analyze.py
const REASON_LABEL: Record<string, string> = {
  duplicate: "trùng",
  empty_after_clean: "rỗng sau khi làm sạch",
  too_short: "quá ngắn",
  too_long: "quá dài",
  low_likes: "ít like",
  only_emoji: "chỉ emoji",
  only_link_or_mention: "chỉ link / tag",
  over_max_comments: "vượt số comment tối đa",
  over_duration_budget: "vượt thời lượng",
  manual_exclude: "bạn loại",
  not_picked: "bạn không chọn",
};

type PickState = Record<number, { pick: Pick | null; rank: number | null }>;
const PICK_OPTIONS: { value: "auto" | Pick; label: string }[] = [
  { value: "auto", label: "Tự động" },
  { value: "include", label: "Chọn" },
  { value: "exclude", label: "Loại" },
];
const MENU_LABEL: Record<"auto" | Pick, string> = { auto: "Để tự động", include: "Chọn vào video", exclude: "Loại khỏi video" };

/** Giờ ngắn kiểu Threads: "5 phút", "3 giờ", "6 ngày", "2 tuần" */
const fmtShort = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const sec = (Date.now() - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(sec)) return "";
  if (sec < 60) return "vừa xong";
  if (sec < 3600) return `${Math.floor(sec / 60)} phút`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)} giờ`;
  if (sec < 7 * 86_400) return `${Math.floor(sec / 86_400)} ngày`;
  if (sec < 365 * 86_400) return `${Math.floor(sec / (7 * 86_400))} tuần`;
  return fmtTime(iso);
};

/** Avatar đã tải lúc cào; chưa có (bài cào trước khi có avatar) hoặc ảnh hỏng → hình người mặc định của Threads */
const Avatar: React.FC<{ url?: string | null }> = ({ url }) => {
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className="th-avatar" aria-hidden="true">
      {url && broken !== url ? (
        <img src={url} alt="" loading="lazy" onError={() => setBroken(url)} />
      ) : (
        <svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="4.6" /><path d="M2.5 24c0-5.6 4.3-9.4 9.5-9.4s9.5 3.8 9.5 9.4z" /></svg>
      )}
    </span>
  );
};

const ICON = {
  heart: "M12 20.5s-7.5-4.6-9.3-9.3C1.4 7.6 3.7 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.3 0 5.6 3.1 4.3 6.7-1.8 4.7-9.3 9.3-9.3 9.3z",
  comment: "M20.7 16.6A9 9 0 1 0 17 20.3l3.8 1-1.1-4.7z",
  repost: "M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4",
  share: "M21 3 10 14M21 3l-7 18-4-7-7-4 18-7z",
};
const Ico: React.FC<{ d: string }> = ({ d }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
);

/** Hàng icon kiểu Threads (trang trí, không bấm được) + số like + thời lượng ước tính */
const Actions: React.FC<{ likes: number | null; extra?: string }> = ({ likes, extra }) => (
  <div className="th-actions-row">
    <span><Ico d={ICON.heart} />{likes ? fmtNum(likes) : null}</span>
    <span><Ico d={ICON.comment} /></span>
    <span><Ico d={ICON.repost} /></span>
    <span><Ico d={ICON.share} /></span>
    {extra && <span className="th-dur" title="Thời lượng giọng đọc ước tính">{extra}</span>}
  </div>
);

/** Ảnh của bài / phần (đã tải lúc cào): thu nhỏ, chỉ xem; bấm thì mở ảnh lớn trong modal */
const MediaStrip: React.FC<{ media: PostMedia[] }> = ({ media }) => {
  const [open, setOpen] = useState<number | null>(null);
  const close = useCallback(() => setOpen(null), []);
  if (media.length === 0) return null;
  return (
    <>
      <div className="th-media">
        {media.map((m, i) => (
          <button key={m.url} type="button" aria-label={`Xem ảnh ${i + 1} / ${media.length}`} title={`${m.width}×${m.height}`} onClick={() => setOpen(i)}>
            <img src={m.url} alt="" loading="lazy" style={{ aspectRatio: `${m.width || 1} / ${m.height || 1}` }} />
          </button>
        ))}
      </div>
      {open !== null && <ImageModal images={media} index={open} onIndex={setOpen} onClose={close} />}
    </>
  );
};

const pickStateOf = (p: PostDetail): PickState =>
  Object.fromEntries(p.comments_list.map((c) => [c.id, { pick: c.pick, rank: c.pick_rank }]));
const RESCRAPE_JOB = "Cào lại từ Kho bài";

/** Gợi ý tên project kế tiếp: video_001, video_002… */
const nextProjectName = (names: string[]): string => {
  const nums = names.map((n) => /^video_(\d+)$/.exec(n)?.[1]).filter(Boolean).map(Number);
  return `video_${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, "0")}`;
};

const ManualForm: React.FC<{ post: PostDetail; onSaved: () => void }> = ({ post, onSaved }) => {
  const [m, setM] = useState({ author: post.author, likes: String(post.likes || ""), url: post.url ?? "", text: post.text, comments: "" });
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice("");
    try {
      const comments = parseManualComments(m.comments);
      setSaving(true);
      await createManualPost({ author: m.author, text: m.text, likes: Number(m.likes) || 0, url: m.url || undefined, comments });
      setNotice(`Đã lưu bài + ${comments.length} comment.`);
      onSaved();
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="manual" onSubmit={submit}>
      <h3>Hoặc nhập tay</h3>
      <div className="form-grid three">
        <div className="field"><label htmlFor="m1">Tác giả</label><input id="m1" required value={m.author} onChange={(e) => setM({ ...m, author: e.target.value })} /></div>
        <div className="field"><label htmlFor="m2">Like</label><input id="m2" type="number" min={0} placeholder="0" value={m.likes} onChange={(e) => setM({ ...m, likes: e.target.value })} /></div>
        <div className="field"><label htmlFor="m3">URL</label><input id="m3" type="url" value={m.url} onChange={(e) => setM({ ...m, url: e.target.value })} /></div>
      </div>
      <div className="field wide"><label htmlFor="m4">Nội dung bài</label><textarea id="m4" rows={3} required placeholder="Dán nội dung bài viết…" value={m.text} onChange={(e) => setM({ ...m, text: e.target.value })} /></div>
      <div className="field wide"><label htmlFor="m5">Comment — mỗi dòng: @tác_giả | like | nội dung</label><textarea id="m5" rows={5} className="mono" placeholder="@nguoi_a | 120 | nội dung comment…" value={m.comments} onChange={(e) => setM({ ...m, comments: e.target.value })} /></div>
      <div className="form-foot">
        <span className="muted small" role="status">{notice}</span>
        <div className="grow" />
        <button type="submit" className="primary" disabled={saving}>{saving ? "Đang lưu…" : "Lưu bài nhập tay"}</button>
      </div>
    </form>
  );
};

export const Post: React.FC<{ postId: number; go: (hash: string) => void }> = ({ postId, go }) => {
  const post = useApi(() => getPost(postId), [postId]);
  const cats = useApi(listCategories, []);
  const projects = useApi(listProjects, []);
  const p = post.data;

  const [view, setView] = useState<View>("ok");
  const [filter, setFilter] = useState<Filter>("all");
  const [project, setProject] = useState("");
  const [notice, setNotice] = useState("");
  const [picks, setPickState] = useState<PickState>({});
  const [fill, setFill] = useState(false);
  const [savingPicks, setSavingPicks] = useState(false);
  const build = useJob((status) => {
    if (status === "ok") go(`#/video?project=${encodeURIComponent(project)}`);
    else void post.reload();
  });

  // Lựa chọn tay đang lưu ở server → bản nháp trên màn
  useEffect(() => {
    if (!p) return;
    setPickState(pickStateOf(p));
    setFill(p.manual_fill);
  }, [p]);

  // Bài cào lỗi → mở sẵn phần nhập tay
  useEffect(() => {
    if (p) setView(p.status === "error" ? "error" : "ok");
  }, [p?.id, p?.status]);

  // Tên project: bài đã có project → dùng lại; chưa có → gợi ý video_NNN kế tiếp
  useEffect(() => {
    if (!p || project) return;
    if (p.projects.length) setProject(p.projects[0].name);
    else if (projects.data) setProject(nextProjectName(projects.data.map((x) => x.name)));
  }, [p, projects.data, project]);

  const [busyPart, setBusyPart] = useState<number | null>(null);
  // "Không phải phần của bài" / "Hoàn tác": lưu ngay, build lại mới áp dụng
  const togglePart = async (part: PostPart) => {
    if (!p) return;
    setBusyPart(part.idx);
    try {
      await setPartExcluded(p.id, part.idx, !part.excluded);
      await post.reload();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusyPart(null);
    }
  };

  const comments = p?.comments_list ?? [];
  const analyzed = p?.analysis_id != null;
  const shown = filter === "all" ? comments : comments.filter((c) => c.decision === filter);
  const selected = comments.filter((c) => c.decision === "selected").sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const selectedSec = Math.round(selected.reduce((a, c) => a + (c.est_duration ?? 0), 0));
  const nested = comments.filter((c) => c.parent_id != null);
  const parentOf = useMemo(() => new Map(comments.map((c) => [c.id, c.parent_id ?? null])), [p]);
  /** Các comment phía trên trong nhánh, gần nhất trước (comment gốc ở cuối) */
  const ancestors = (id: number): number[] => {
    const up: number[] = [];
    for (let x = parentOf.get(id) ?? null; x !== null && !up.includes(x); x = parentOf.get(x) ?? null) up.push(x);
    return up;
  };
  const rootOf = (id: number) => ancestors(id).pop() ?? id;
  // Comment bạn chọn, theo thứ tự trong video: comment gốc rồi các trả lời của nó (khớp analyze trong pipeline/analyze.py)
  const isIn = (id: number) => picks[id]?.pick === "include";
  const picked = comments.filter((c) => isIn(c.id));
  const heads = picked
    .filter((c) => rootOf(c.id) === c.id || !isIn(rootOf(c.id)))
    .sort((a, b) => (picks[a.id]?.rank ?? 1e9) - (picks[b.id]?.rank ?? 1e9));
  const branchOf = (head: PostComment) => [head, ...picked.filter((c) => c.id !== head.id && rootOf(c.id) === head.id)];
  const included = heads.flatMap(branchOf);
  const includedSec = Math.round(included.reduce((a, c) => a + (c.est_duration ?? 0), 0));
  const nExcluded = comments.filter((c) => picks[c.id]?.pick === "exclude").length;
  const picksDirty =
    !!p &&
    (fill !== p.manual_fill ||
      comments.some((c) => (picks[c.id]?.pick ?? null) !== c.pick || (c.pick === "include" && picks[c.id]?.rank !== c.pick_rank)));

  /** Chọn một trả lời lồng → chọn luôn các comment phía trên (đứng một mình khó hiểu); bỏ một comment → bỏ các trả lời đã chọn dưới nó */
  const choose = (id: number, v: "auto" | Pick) =>
    setPickState((cur) => {
      const next = { ...cur };
      if (v === "include") {
        let rank = Math.max(0, ...Object.values(cur).filter((x) => x.pick === "include").map((x) => x.rank ?? 0));
        for (const x of [...ancestors(id).reverse(), id]) if (next[x]?.pick !== "include") next[x] = { pick: "include", rank: ++rank };
        return next;
      }
      next[id] = { pick: v === "auto" ? null : v, rank: null };
      for (const c of nested) if (next[c.id]?.pick === "include" && ancestors(c.id).includes(id)) next[c.id] = { pick: null, rank: null };
      return next;
    });

  /** Đổi chỗ comment chọn tay (cả nhánh trả lời của nó) với comment đứng trước (-1) / sau (+1) trong video */
  const move = (id: number, dir: -1 | 1) => {
    const i = heads.findIndex((c) => c.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= heads.length) return;
    const order = [...heads];
    [order[i], order[j]] = [order[j], order[i]];
    setPickState((cur) => {
      const next = { ...cur };
      order.flatMap(branchOf).forEach((c, k) => (next[c.id] = { pick: "include", rank: k + 1 }));
      return next;
    });
  };

  /** Ghi lựa chọn tay (thứ tự đánh lại 1..n). Trả false nếu lỗi. */
  const savePicks = async (): Promise<boolean> => {
    if (!p || !picksDirty) return true;
    setSavingPicks(true);
    try {
      const rank = new Map(included.map((c, k) => [c.id, k + 1]));
      const body = comments.map((c) => ({ id: c.id, pick: picks[c.id]?.pick ?? null, rank: rank.get(c.id) ?? null }));
      const saved = await setPicks(postId, { picks: body, fill });
      post.setData(() => saved);
      setNotice("Đã lưu lựa chọn comment — build lại video để áp dụng.");
      return true;
    } catch (e) {
      setNotice((e as Error).message);
      void post.reload();
      return false;
    } finally {
      setSavingPicks(false);
    }
  };

  const count = (f: Filter) => (f === "all" ? comments.length : comments.filter((c) => c.decision === f).length);
  const lastFail = useMemo(() => p?.scrapes.find((s) => s.status === "failed") ?? null, [p]);
  const lastScrape = p?.scrapes[0] ?? null;

  const changeCategory = async (slug: string) => {
    try {
      const saved = await updatePost(postId, { category: slug || "none" });
      post.setData(() => saved);
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const makeVideo = async () => {
    setNotice("");
    if (!(await savePicks())) return;
    const name = project.trim();
    // Project đã dựng rồi → mở trang cấu hình ngay, không đụng timeline đang có
    if (projects.data?.some((x) => x.name === name && x.has_timeline)) {
      go(`#/video?project=${encodeURIComponent(name)}`);
      return;
    }
    try {
      build.follow(await startPostVideo(postId, name, { draft: true }));
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  /** Project đã có: lưu lựa chọn rồi build lại (lọc lại + tạo giọng), xong mở màn Cấu hình */
  const rebuild = async () => {
    setNotice("");
    if (!(await savePicks())) return;
    try {
      build.follow(await startPostVideo(postId, project.trim()));
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const rescrape = async () => {
    if (!p?.url) return setNotice("Bài không có URL Threads để cào lại.");
    try {
      const body = { ...NEW_JOB, name: RESCRAPE_JOB, source: "urls" as const, source_list: p.url, skip_existing: false, max_posts: 1 };
      const existing = (await listScrapeJobs()).find((j) => j.name === RESCRAPE_JOB);
      const job = existing ? await updateScrapeJob(existing.id, { ...toInput(existing), ...body }) : await createScrapeJob(body);
      await runScrapeJob(job.id);
      go("#/auto");
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const existing = !!projects.data?.some((x) => x.name === project.trim() && x.has_timeline);

  if (post.error) return <ErrorBox message={post.error} onRetry={() => void post.reload()} />;
  if (!p) return <p className="empty">Đang tải bài…</p>;
  const st = STATUS_LABEL[p.status];

  return (
    <div className="screen post">
      <div className="crumb">
        <button type="button" className="link" onClick={() => go("#/library")}>← Kho bài</button>
        <span aria-hidden="true">/</span>
        <span className="strong">@{p.author} · {p.shortcode ?? `#${p.id}`}</span>
        <StatusDot tone={st.tone}>{st.label}</StatusDot>
        <div className="grow" />
        <Seg<View> label="Xem" value={view} onChange={setView}
          options={[{ value: "ok", label: "Bài + comment" }, { value: "error", label: "Cào lỗi / nhập tay" }]} />
      </div>

      {view === "error" ? (
        <section className="card">
          <div className="error-head">
            <span className="err-icon" aria-hidden="true">!</span>
            <div className="col grow">
              <h2>{lastFail ? "Lần cào gần nhất bị lỗi" : "Sửa / nhập tay nội dung bài"}</h2>
              <p className="muted">
                {lastFail ? (
                  <>
                    {lastFail.error ?? "Không rõ lỗi"}
                    {lastFail.debug_dump_rel && (<> — payload lưu ở <code>{lastFail.debug_dump_rel}</code></>)}.
                  </>
                ) : (
                  "Lưu sẽ ghi đè nội dung bài và thêm comment mới (comment đã có giữ nguyên)."
                )}
              </p>
            </div>
            <div className="btn-row">
              <button type="button" className="pill" onClick={() => go("#/auto")}>Đăng nhập lại</button>
              <button type="button" className="pill" onClick={() => void rescrape()} disabled={!p.url}>Thử cào lại</button>
            </div>
          </div>
          <ManualForm post={p} onSaved={() => void post.reload().then(() => setView("ok"))} />
          {notice && <p className="hint" role="status">{notice}</p>}
        </section>
      ) : (
        <div className="th-layout">
          <section className="th-main card" aria-label="Bài và comment">
            <article className={`th-item th-root ${p.parts.length ? "th-linked" : ""}`}>
              <Avatar url={p.avatar} />
              <div className="th-body">
                <div className="th-head">
                  <span className="th-name">{p.author}</span>
                  <span className="th-time" title={`Đăng ${fmtTime(p.posted_at)}`}>{fmtShort(p.posted_at ?? p.scraped_at)}</span>
                </div>
                <p className="th-text">{p.text}</p>
                <MediaStrip media={p.media} />
                <Actions likes={p.likes} />
                <div className="th-meta">
                  {p.reply_count ?? "?"} thread trả lời · cào được {comments.length}{nested.length ? ` (gồm ${nested.length} trả lời lồng)` : ""}
                  {lastScrape?.account ? ` bằng @${lastScrape.account}` : lastScrape?.engine === "manual" ? " (nhập tay)" : ""}
                </div>
              </div>
            </article>

            {p.parts.length > 0 && (
              <div className="th-parts" aria-label="Phần tự nối của bài">
                {p.parts.map((part, i) => (
                  <article
                    key={part.idx}
                    className={`th-item th-part ${part.excluded ? "excluded" : ""} ${i < p.parts.length - 1 ? "th-linked" : ""}`}
                  >
                    <Avatar url={p.avatar} />
                    <div className="th-body">
                      <div className="th-head">
                        <span className="th-name">{p.author}</span>
                        <span className="th-time">phần {part.idx}/{p.parts.length + 1}</span>
                      </div>
                      <p className="th-text">{part.text || <em className="muted">(chỉ có ảnh — ảnh gộp vào phần trước)</em>}</p>
                      <MediaStrip media={part.media} />
                      <Actions likes={part.likes} />
                      <div className="th-part-foot">
                        {part.excluded && <span className="muted">Đã loại — build lại để áp dụng</span>}
                        <button type="button" className="pill" disabled={busyPart === part.idx} onClick={() => void togglePart(part)}>
                          {part.excluded ? "Hoàn tác" : "Không phải phần của bài"}
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}

            <div className="th-bar">
              <h2 className="th-bar-title">Trả lời</h2>
              {analyzed && (
                <div className="chips" role="tablist" aria-label="Lọc theo lần lọc gần nhất">
                  {(["all", "selected", "kept", "rejected"] as Filter[]).map((f) => (
                    <button key={f} type="button" role="tab" aria-selected={filter === f} className={`chip ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>
                      {f === "all" ? "Tất cả" : DECISION_LABEL[f]} {count(f)}
                    </button>
                  ))}
                </div>
              )}
              <div className="grow" />
              <span className="th-hint">Bấm vào comment để chọn vào video</span>
            </div>

            <ol className="th-list">
              {shown.map((c, i) => {
                const isNested = c.parent_id != null;
                const sameBranch = (o?: PostComment) => !!o && rootOf(o.id) === rootOf(c.id);
                // đường nối chỉ vẽ khi comment phía trên / dưới cùng nhánh đang hiện (bộ lọc có thể giấu bớt)
                const branchCls = `${isNested ? "th-nested" : ""} ${isNested && sameBranch(shown[i - 1]) ? "th-joined" : ""} ${sameBranch(shown[i + 1]) ? "th-open" : ""}`;
                const headAt = heads.findIndex((x) => x.id === c.id);
                const mine = picks[c.id]?.pick ?? null;
                const pos = included.findIndex((x) => x.id === c.id);
                const toggle = () => choose(c.id, mine === "include" ? "auto" : "include");
                return (
                  <li key={c.id} className={`th-item th-reply ${branchCls} ${mine ?? ""}`} onClick={toggle}
                    onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggle(); } }}
                    tabIndex={0} aria-pressed={mine === "include"} aria-label={`${isNested ? "Trả lời lồng" : "Comment"} của @${c.author}${mine === "include" ? `, đã chọn thứ ${pos + 1}` : mine === "exclude" ? ", đã loại" : ""}`}>
                    <Avatar url={c.avatar} />
                    <div className="th-body">
                      <div className="th-head">
                        <span className="th-name">{c.author}</span>
                        {c.author === p.author && <span className="th-badge">Tác giả</span>}
                        <span className="th-time">{fmtShort(c.first_seen_at)}</span>
                        {pos >= 0 && <span className="th-rank">#{pos + 1}</span>}
                        <div className="grow" />
                        {headAt >= 0 && (
                          <span className="th-order" onClick={(e) => e.stopPropagation()}>
                            <button type="button" aria-label="Lên trước" disabled={headAt === 0} onClick={() => move(c.id, -1)}>↑</button>
                            <button type="button" aria-label="Xuống sau" disabled={headAt === heads.length - 1} onClick={() => move(c.id, 1)}>↓</button>
                          </span>
                        )}
                        <details className="th-menu" onClick={(e) => e.stopPropagation()}>
                          <summary aria-label={`Tuỳ chọn comment của @${c.author}`}>···</summary>
                          <div className="th-menu-pop">
                            {/* bộ lọc không tự lấy trả lời lồng nên không cần "Loại" */}
                            {PICK_OPTIONS.filter((o) => !isNested || o.value !== "exclude").map((o) => (
                              <button key={o.value} type="button" className={(mine ?? "auto") === o.value ? "on" : ""}
                                onClick={(e) => { choose(c.id, o.value); (e.currentTarget.closest("details") as HTMLDetailsElement).open = false; }}>
                                {isNested && o.value === "auto" ? "Không chọn" : MENU_LABEL[o.value]}
                              </button>
                            ))}
                          </div>
                        </details>
                      </div>
                      <p className="th-text">{c.text}</p>
                      <Actions likes={c.likes} extra={c.est_duration ? `~${Math.round(c.est_duration)}s` : undefined} />
                      {c.decision && (
                        <div className="th-meta">
                          Lọc tự động: {DECISION_LABEL[c.decision]}{c.decision === "selected" && c.rank ? ` #${c.rank}` : ""}
                          {c.reason ? ` · ${REASON_LABEL[c.reason] ?? c.reason}` : ""}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
              {shown.length === 0 && <li className="th-empty">Không có comment.</li>}
            </ol>
          </section>

          <aside className="th-side">
            <section className="card th-panel th-actions" aria-label="Tạo video">
              <h2>Tạo video</h2>
              <p className="th-sum">
                {included.length
                  ? <>Bạn chọn <b>{included.length}</b> comment · ~{includedSec}s{nExcluded ? ` · loại ${nExcluded}` : ""}</>
                  : analyzed ? <>Bộ lọc chọn <b>{selected.length}</b> comment · ~{selectedSec}s</> : <>{comments.length - nested.length} comment sẽ được lọc khi tạo video</>}
              </p>
              <label className="th-check" title="Khi có comment bạn chọn: để bộ lọc tự thêm comment khác cho đủ thời lượng">
                <input type="checkbox" checked={fill} disabled={!included.length} onChange={(e) => setFill(e.target.checked)} />
                Tự thêm comment khác cho đủ thời lượng
              </label>
              <div className="field">
                <label htmlFor="proj">Tên project</label>
                <input id="proj" value={project} pattern="[A-Za-z0-9_\-]{1,64}" title="Chữ, số, _ và -"
                  onChange={(e) => setProject(e.target.value)} disabled={build.running} />
              </div>
              {projects.data?.find((x) => x.name === project.trim())?.arranged && (
                <p className="th-note">
                  <b>{project.trim()}</b> đã được xếp tay ở tab Đoạn &amp; giọng: build lại giữ thứ tự đó — comment bạn chọn thêm
                  vào cuối video, comment bỏ chọn bị bỏ khỏi video (mất meme/SFX của nó).
                </p>
              )}
              {picksDirty && (
                <button type="button" className="pill" disabled={savingPicks || build.running} onClick={() => void savePicks()}>
                  {savingPicks ? "Đang lưu…" : "Lưu lựa chọn"}
                </button>
              )}
              {existing && (
                <button type="button" className="pill outline" disabled={build.running || savingPicks} onClick={() => void rebuild()}
                  title="Lọc lại theo lựa chọn rồi tạo giọng (meme/SFX đi theo đúng comment)">
                  Build lại {project.trim()}
                </button>
              )}
              <button type="button" className="primary" disabled={!project.trim() || build.running} onClick={() => void makeVideo()}>
                {build.running ? "Đang chuẩn bị…" : existing ? `Mở ${project.trim()} →` : "Tạo video từ bài này →"}
              </button>
              {notice && <p className="th-note" role="status">{notice}</p>}
              {build.lines.length > 0 && (
                <ol className="log" aria-live="polite">
                  {build.lines.slice(-8).map((l, i) => (<li key={i}>{l}</li>))}
                </ol>
              )}
              {build.status === "failed" && <p className="th-note">Không dựng được khung video — xem log ở trên rồi thử lại.</p>}
            </section>

            <section className="card th-panel th-info" aria-label="Thông tin bài">
              <h2>Thông tin bài</h2>
              <dl className="th-stats">
                <div><dt>Like</dt><dd>{fmtNum(p.likes)}</dd></div>
                <div><dt>Threads báo</dt><dd>{p.reply_count ?? "?"} trả lời</dd></div>
                <div><dt>Cào được</dt><dd>{comments.length} comment</dd></div>
                <div><dt>Ước tính video</dt><dd>{analyzed ? `~${selectedSec}s + bài` : "chưa lọc"}</dd></div>
              </dl>
              <div className="th-dates">Đăng {fmtTime(p.posted_at)} · cào {fmtTime(p.scraped_at)}</div>
              <div className="field">
                <label htmlFor="cat">Danh mục</label>
                <select id="cat" value={p.category ?? ""} onChange={(e) => void changeCategory(e.target.value)}>
                  <option value="">Chưa gán</option>
                  {cats.data?.map((c) => (<option key={c.slug} value={c.slug}>{c.name}</option>))}
                </select>
              </div>
              {p.projects.length > 0 && (
                <div className="th-projects">
                  <span>Project từ bài này</span>
                  {p.projects.map((x) => (
                    <a key={x.name} href={`#/video?project=${encodeURIComponent(x.name)}`}>{x.name} →</a>
                  ))}
                </div>
              )}
              {p.url && (<a className="th-link" href={p.url} target="_blank" rel="noreferrer">Mở bài trên Threads ↗</a>)}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
};
