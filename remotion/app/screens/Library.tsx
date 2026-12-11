import React, { useEffect, useState } from "react";
import { listCategories } from "../api/categories";
import { listPosts, PostQuery, updatePost } from "../api/posts";
import { createScrapeJob, listScrapeJobs, runScrapeJob, toInput, updateScrapeJob } from "../api/scrapeJobs";
import type { PostItem } from "../api/types";
import { NEW_JOB, STATUS_LABEL } from "../config";
import { useApi } from "../hooks/useApi";
import { ErrorBox, Field, Pager, Seg, StatusDot, fmtNum, fmtTime } from "../ui";

type View = "table" | "card";
const PAGE_SIZE = 12;
const RESCRAPE_JOB = "Cào lại từ Kho bài";

const DEFAULT_FILTERS: Required<Pick<PostQuery, "q" | "status" | "min_likes" | "period" | "sort" | "category">> = {
  q: "",
  status: "all",
  min_likes: 0,
  period: "7d",
  sort: "newest",
  category: "all",
};

const StatusLink: React.FC<{ post: PostItem; go: (hash: string) => void }> = ({ post, go }) => {
  const st = STATUS_LABEL[post.status];
  return (
    <button type="button" className="link-plain" onClick={() => go(`#/post/${post.id}`)}>
      <StatusDot tone={st.tone}>{st.label}</StatusDot>
    </button>
  );
};

export const Library: React.FC<{ go: (hash: string) => void }> = ({ go }) => {
  const [f, setF] = useState(DEFAULT_FILTERS);
  const [qInput, setQInput] = useState("");
  const [view, setView] = useState<View>("table");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<number[]>([]);
  const [bulkCat, setBulkCat] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // Gõ xong 300ms mới tìm
  useEffect(() => {
    const t = window.setTimeout(() => setF((p) => (p.q === qInput ? p : { ...p, q: qInput })), 300);
    return () => window.clearTimeout(t);
  }, [qInput]);

  const set = <K extends keyof typeof DEFAULT_FILTERS>(key: K, value: (typeof DEFAULT_FILTERS)[K]) => {
    setF((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const posts = useApi(() => listPosts({ ...f, page, page_size: PAGE_SIZE }), [f, page]);
  const cats = useApi(listCategories, []);
  const list = posts.data;
  const counts = list?.category_counts ?? {};
  const rows = list?.items ?? [];

  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const allOn = rows.length > 0 && rows.every((r) => picked.includes(r.id));

  const resetAll = () => {
    setF(DEFAULT_FILTERS);
    setQInput("");
    setPage(1);
  };

  const each = async (label: string, fn: (id: number) => Promise<unknown>) => {
    if (!picked.length) return setNotice("Chưa chọn bài nào.");
    setBusy(true);
    try {
      for (const id of picked) await fn(id);
      setNotice(`${label}: ${picked.length} bài.`);
      await posts.reload();
      void cats.reload();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const hide = () =>
    each("Đã ẩn khỏi kho (không xoá dữ liệu)", (id) => updatePost(id, { hidden: true })).then(() => setPicked([]));

  const assignCategory = () => {
    if (!bulkCat) return setNotice("Chọn danh mục để gán.");
    void each(`Đã gán “${bulkCat === "none" ? "Chưa gán" : cats.data?.find((c) => c.slug === bulkCat)?.name}”`, (id) =>
      updatePost(id, { category: bulkCat }),
    );
  };

  const makeVideo = () => {
    if (picked.length !== 1) return setNotice("Chọn đúng 1 bài để tạo video (mỗi video là một project).");
    go(`#/post/${picked[0]}`);
  };

  // Cào lại = job nguồn URL dùng chung, không bỏ qua bài đã có → cập nhật like/comment
  const rescrape = async () => {
    const urls = rows.filter((r) => picked.includes(r.id) && r.url).map((r) => r.url!);
    if (!urls.length) return setNotice("Bài đã chọn (trên trang này) không có URL Threads để cào lại.");
    setBusy(true);
    try {
      const body = { ...NEW_JOB, name: RESCRAPE_JOB, source: "urls" as const, source_list: urls.join("\n"),
        skip_existing: false, max_posts: urls.length };
      const existing = (await listScrapeJobs()).find((j) => j.name === RESCRAPE_JOB);
      const job = existing ? await updateScrapeJob(existing.id, { ...toInput(existing), ...body }) : await createScrapeJob(body);
      await runScrapeJob(job.id);
      go("#/auto");
    } catch (e) {
      setNotice((e as Error).message);
      setBusy(false);
    }
  };

  const catName = (slug: string | null) => (slug ? cats.data?.find((c) => c.slug === slug)?.name ?? slug : "Chưa gán");
  const chips = [
    { slug: "all", name: "Tất cả" },
    { slug: "none", name: "Chưa gán" },
    ...(cats.data ?? []).map((c) => ({ slug: c.slug, name: c.name })),
  ];

  const bulkBar = (
    <div className={`bulk ${view === "card" ? "boxed" : ""}`}>
      <span className="muted small">Đã chọn {picked.length} bài</span>
      <button type="button" className="primary sm" disabled={busy} onClick={makeVideo}>Tạo video ({picked.length})</button>
      {view === "table" && (
        <>
          <label htmlFor="bulk-cat" className="sr-only">Danh mục để gán</label>
          <select id="bulk-cat" className="select-sm" value={bulkCat} onChange={(e) => setBulkCat(e.target.value)}>
            <option value="">Danh mục…</option>
            <option value="none">Chưa gán</option>
            {cats.data?.map((c) => (<option key={c.slug} value={c.slug}>{c.name}</option>))}
          </select>
          <button type="button" className="pill" disabled={busy} onClick={assignCategory}>Gán danh mục</button>
          <button type="button" className="pill" disabled={busy} onClick={() => void rescrape()}>Cào lại</button>
          <button type="button" className="pill danger" disabled={busy} onClick={() => void hide()}>Ẩn khỏi kho</button>
        </>
      )}
      <span className="muted small" role="status">{notice}</span>
      <div className="grow" />
      {list && list.pages > 1 && <Pager page={list.page} pages={list.pages} onPage={setPage} />}
    </div>
  );

  return (
    <div className={`screen library ${view === "card" ? "view-card" : "view-table"}`}>
      <form className="filters" onSubmit={(e) => e.preventDefault()} onReset={resetAll}>
        <h1>Kho bài</h1>
        <span className="muted">{list ? `${list.total} bài` : "…"}</span>
        <Seg<View> label="Kiểu hiển thị" className="small-seg" value={view} onChange={setView}
          options={[{ value: "table", label: "Bảng" }, { value: "card", label: "Card" }]} />
        <div className="grow" />
        <Field label="Tìm trong bài / tác giả" id="q">
          <input id="q" type="search" placeholder="Từ khoá, @username…" value={qInput} onChange={(e) => setQInput(e.target.value)} />
        </Field>
        <Field label="Trạng thái" id="st">
          <select id="st" value={f.status} onChange={(e) => set("status", e.target.value as typeof f.status)}>
            <option value="all">Tất cả</option>
            <option value="fresh">Chưa làm video</option>
            <option value="project">Đã có project</option>
            <option value="error">Cào lỗi</option>
          </select>
        </Field>
        <Field label="Like tối thiểu" id="ml">
          <input id="ml" type="number" min={0} className="w-num" value={f.min_likes} onChange={(e) => set("min_likes", Number(e.target.value) || 0)} />
        </Field>
        <Field label="Thời gian cào" id="tm">
          <select id="tm" value={f.period} onChange={(e) => set("period", e.target.value as typeof f.period)}>
            <option value="today">Hôm nay</option>
            <option value="7d">7 ngày qua</option>
            <option value="30d">30 ngày qua</option>
            <option value="all">Tất cả</option>
          </select>
        </Field>
        <Field label="Sắp xếp" id="so">
          <select id="so" value={f.sort} onChange={(e) => set("sort", e.target.value as typeof f.sort)}>
            <option value="newest">Mới cào trước</option>
            <option value="likes">Nhiều like nhất</option>
            <option value="comments">Nhiều comment nhất</option>
          </select>
        </Field>
        <button type="reset" className="pill tall">Đặt lại lọc</button>
      </form>

      <div className="chips" role="group" aria-label="Danh mục">
        {chips.map((c) => (
          <button key={c.slug} type="button" aria-pressed={f.category === c.slug} className={`chip ${f.category === c.slug ? "on" : ""}`}
            onClick={() => set("category", c.slug)}>
            {c.name} {counts[c.slug] ?? 0}
          </button>
        ))}
      </div>

      {posts.error && <ErrorBox message={posts.error} onRetry={() => void posts.reload()} />}

      {view === "table" ? (
        <section className="card" aria-label="Danh sách bài" aria-busy={posts.loading}>
          <div className="table-wrap">
            <table className="library-table">
              <thead>
                <tr>
                  <th className="check-col">
                    <input type="checkbox" aria-label="Chọn tất cả trên trang" checked={allOn}
                      onChange={(e) => {
                        const ids = rows.map((r) => r.id);
                        setPicked((p) => (e.target.checked ? [...new Set([...p, ...ids])] : p.filter((x) => !ids.includes(x))));
                      }} />
                  </th>
                  <th>Bài</th><th>Danh mục</th><th className="num">Like</th><th className="num">Comment</th><th>Cào lúc</th><th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={r.status === "error" ? "row-error" : ""}>
                    <td className="check-col">
                      <input type="checkbox" aria-label={`Chọn bài của @${r.author}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                    </td>
                    <td className="post-cell">
                      <button type="button" className="link-cell" onClick={() => go(`#/post/${r.id}`)}>
                        <span className="strong">
                          @{r.author}
                          {r.parts_count > 0 && <span className="tag sm" title="Bài nối thành chuỗi (tác giả tự trả lời)">{r.parts_count + 1} phần</span>}
                          {r.media_count > 0 && <span className="tag sm" title="Ảnh đã tải của bài">🖼 {r.media_count}</span>}
                        </span>
                        <span className="soft clamp">{r.text}</span>
                      </button>
                    </td>
                    <td><span className="tag">{catName(r.category)}</span></td>
                    <td className="num">{fmtNum(r.likes)}</td>
                    <td className="num" title={`Đã cào ${r.comments} · Threads báo ${r.reply_count ?? "?"}`}>
                      {r.comments}{r.reply_count !== null && r.reply_count !== r.comments ? <span className="muted">/{r.reply_count}</span> : null}
                    </td>
                    <td className="nowrap soft">{fmtTime(r.scraped_at)}</td>
                    <td className="nowrap"><StatusLink post={r} go={go} /></td>
                  </tr>
                ))}
                {list && rows.length === 0 && (
                  <tr><td colSpan={7} className="empty">Không có bài nào khớp bộ lọc — đổi bộ lọc hoặc chạy một job ở “Tự động cào”.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {bulkBar}
        </section>
      ) : (
        <>
          <div className="lib-cards" aria-busy={posts.loading}>
            {rows.map((r) => (
              <article key={r.id} className={`card lib-card ${r.status === "error" ? "card-error" : ""}`}>
                <div className="post-author">
                  <div className="avatar big" aria-hidden="true">{r.avatar ? <img src={r.avatar} alt="" loading="lazy" /> : r.author.charAt(0).toUpperCase()}</div>
                  <div className="col grow">
                    <span className="strong">@{r.author}</span>
                    <span className="muted small">Đăng {fmtTime(r.posted_at)} · cào {fmtTime(r.scraped_at)}</span>
                  </div>
                  <input type="checkbox" className="box" aria-label={`Chọn bài của @${r.author}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                </div>
                <p className="hook">Hook: {r.hook || "—"}</p>
                {r.text.length > r.hook.length + 2 && (
                  <details>
                    <summary className="soft">Xem cả bài</summary>
                    <p className="soft full-text">{r.text}</p>
                  </details>
                )}
                <div className="row-inline small">
                  <span className="tag">{catName(r.category)}</span>
                  <StatusLink post={r} go={go} />
                </div>
                <dl className="stats three">
                  <div><dt>Like</dt><dd>{fmtNum(r.likes)}</dd></div>
                  <div><dt>Comment</dt><dd>{r.comments}{r.reply_count !== null ? `/${r.reply_count}` : ""}</dd></div>
                  <div><dt>Đọc ~</dt><dd>{r.read_sec}s</dd></div>
                </dl>
                <div className="btn-row">
                  <button type="button" className="primary grow" onClick={() => go(`#/post/${r.id}`)}>Tạo video</button>
                  <button type="button" className="pill tall" onClick={() => go(`#/post/${r.id}`)}>Chi tiết</button>
                </div>
              </article>
            ))}
          </div>
          {list && rows.length === 0 && <p className="empty">Không có bài nào khớp bộ lọc.</p>}
          {bulkBar}
        </>
      )}
    </div>
  );
};
