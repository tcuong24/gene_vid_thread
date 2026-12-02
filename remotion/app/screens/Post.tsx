import React, { useEffect, useMemo, useState } from "react";
import { listCategories } from "../api/categories";
import { createManualPost, getPost, parseManualComments, startPostVideo, updatePost } from "../api/posts";
import { listProjects } from "../api/projects";
import { createScrapeJob, listScrapeJobs, runScrapeJob, toInput, updateScrapeJob } from "../api/scrapeJobs";
import type { Decision, PostDetail } from "../api/types";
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
};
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
  const build = useJob((status) => {
    if (status === "ok") go(`#/video?project=${encodeURIComponent(project)}`);
    else void post.reload();
  });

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

  const comments = p?.comments_list ?? [];
  const analyzed = p?.analysis_id != null;
  const shown = filter === "all" ? comments : comments.filter((c) => c.decision === filter);
  const selected = comments.filter((c) => c.decision === "selected").sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const selectedSec = Math.round(selected.reduce((a, c) => a + (c.est_duration ?? 0), 0));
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
        <div className="split">
          <article className="card post-card">
            <div className="post-author">
              <div className="avatar big" aria-hidden="true">{p.author.charAt(0).toUpperCase()}</div>
              <div className="col">
                <span className="strong">@{p.author}</span>
                <span className="sub">
                  Đăng {fmtTime(p.posted_at)} · cào {fmtTime(p.scraped_at)}
                  {lastScrape?.account ? ` bằng @${lastScrape.account}` : lastScrape?.engine === "manual" ? " (nhập tay)" : ""}
                </span>
              </div>
            </div>
            <p className="post-text">{p.text}</p>
            <dl className="stats">
              <div><dt>Like</dt><dd>{fmtNum(p.likes)}</dd></div>
              <div><dt>Comment Threads báo</dt><dd>{p.reply_count ?? "?"}</dd></div>
              <div><dt>Comment cào được</dt><dd>{comments.length}</dd></div>
              <div><dt>Ước tính video</dt><dd>{analyzed ? `~${selectedSec}s + bài` : "chưa lọc"}</dd></div>
            </dl>
            <div className="field">
              <label htmlFor="cat">Danh mục</label>
              <select id="cat" value={p.category ?? ""} onChange={(e) => void changeCategory(e.target.value)}>
                <option value="">Chưa gán</option>
                {cats.data?.map((c) => (<option key={c.slug} value={c.slug}>{c.name}</option>))}
              </select>
            </div>
            {p.projects.length > 0 && (
              <div className="col">
                <span className="field-label">Project đã tạo từ bài này</span>
                {p.projects.map((x) => (
                  <a key={x.name} href={`#/video?project=${encodeURIComponent(x.name)}`} className="strong">{x.name} →</a>
                ))}
              </div>
            )}
            {p.url && (<a className="strong small" href={p.url} target="_blank" rel="noreferrer">Mở bài trên Threads ↗</a>)}
          </article>

          <section className="card grow-card" aria-labelledby="cmts">
            <div className="card-head wrap">
              <h2 id="cmts">Comment</h2>
              {analyzed && (
                <div className="chips" role="tablist" aria-label="Lọc comment">
                  {(["all", "selected", "kept", "rejected"] as Filter[]).map((f) => (
                    <button key={f} type="button" role="tab" aria-selected={filter === f} className={`chip ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>
                      {f === "all" ? "Tất cả" : DECISION_LABEL[f]} {count(f)}
                    </button>
                  ))}
                </div>
              )}
              <div className="grow" />
              <span className="muted small">
                {analyzed ? "Quyết định do bộ lọc tự động (đổi tay: chưa hỗ trợ)" : "Chưa lọc — bấm “Tạo video” để lọc theo thời lượng"}
              </span>
            </div>
            <div className="table-wrap">
              <table className="comments">
                <thead>
                  <tr><th>#</th><th>Tác giả</th><th>Nội dung</th><th className="num">Like</th><th className="num">Ước tính</th><th>Quyết định</th></tr>
                </thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.id}>
                      <td className="muted">{c.rank ?? "–"}</td>
                      <td className="strong nowrap">@{c.author}</td>
                      <td className="pre-wrap">{c.text}</td>
                      <td className="num">{fmtNum(c.likes)}</td>
                      <td className="num nowrap">{c.est_duration ? `~${Math.round(c.est_duration)}s` : "–"}</td>
                      <td>
                        {c.decision ? (
                          <span className={`decision ${c.decision}`}>{DECISION_LABEL[c.decision]}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                        {c.reason && <div className="muted small">Tự động: {REASON_LABEL[c.reason] ?? c.reason}</div>}
                      </td>
                    </tr>
                  ))}
                  {shown.length === 0 && (<tr><td colSpan={6} className="empty">Không có comment.</td></tr>)}
                </tbody>
              </table>
            </div>
            <div className="form-foot">
              <label htmlFor="proj" className="field-label">Tên project</label>
              <input id="proj" className="w-proj" value={project} pattern="[A-Za-z0-9_\-]{1,64}" title="Chữ, số, _ và -"
                onChange={(e) => setProject(e.target.value)} disabled={build.running} />
              <div className="grow" />
              <span className="muted small">
                {analyzed ? `${selected.length} comment được chọn · ~${selectedSec}s giọng đọc comment` : `${comments.length} comment sẽ được lọc khi tạo video`}
              </span>
              <button type="button" className="primary" disabled={!project.trim() || build.running} onClick={() => void makeVideo()}>
                {build.running ? "Đang tạo video…" : "Tạo video từ bài này"}
              </button>
            </div>
            {(build.lines.length > 0 || notice) && (
              <div className="pad-x">
                {notice && <p className="muted small" role="status">{notice}</p>}
                {build.lines.length > 0 && (
                  <ol className="log" aria-live="polite">
                    {build.lines.slice(-8).map((l, i) => (<li key={i}>{l}</li>))}
                  </ol>
                )}
                {build.status === "failed" && <p className="muted small">Build lỗi — xem log (TTS hay bị chặn tạm, thử lại sau ít phút).</p>}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
