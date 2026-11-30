import React, { useMemo, useState } from "react";
import { CATEGORIES, LIB_POSTS, LIB_STATUS_LABEL, LibPost, TONE_COLOR, categoryName } from "../mock";
import { Field } from "../ui";

type Sort = "newest" | "likes" | "comments";
const PERIODS = ["Hôm nay", "7 ngày qua", "30 ngày qua", "Tất cả"];

export const Library: React.FC<{ go: (hash: string) => void }> = ({ go }) => {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | LibPost["status"]>("all");
  const [minLikes, setMinLikes] = useState(0);
  const [period, setPeriod] = useState("7 ngày qua");
  const [sort, setSort] = useState<Sort>("newest");
  const [cat, setCat] = useState("all");
  const [picked, setPicked] = useState<number[]>([]);
  const [hidden, setHidden] = useState<number[]>([]);
  const [notice, setNotice] = useState("");

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = LIB_POSTS.filter((p) => !hidden.includes(p.id))
      .filter((p) => (term ? `${p.author} ${p.text}`.toLowerCase().includes(term) : true))
      .filter((p) => (status === "all" ? true : p.status === status))
      .filter((p) => p.likes >= minLikes)
      .filter((p) => cat === "all" || p.category === cat);
    // Lọc theo "period" chưa làm: dữ liệu mẫu không có ngày số, sẽ làm khi có backend.
    if (sort === "likes") list.sort((a, b) => b.likes - a.likes);
    if (sort === "comments") list.sort((a, b) => b.comments - a.comments);
    return list;
  }, [q, status, minLikes, period, sort, cat, hidden]);

  const counts = (slug: string) => LIB_POSTS.filter((p) => !hidden.includes(p.id) && (slug === "all" || p.category === slug)).length;
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const allOn = rows.length > 0 && rows.every((r) => picked.includes(r.id));

  const bulk = (label: string) => {
    if (picked.length === 0) return setNotice("Chưa chọn bài nào.");
    if (label === "hide") {
      setHidden((h) => [...h, ...picked]);
      setNotice(`Đã ẩn ${picked.length} bài khỏi kho (chưa xoá dữ liệu).`);
      setPicked([]);
      return;
    }
    setNotice(`${label} cho ${picked.length} bài — chưa nối backend.`);
  };

  return (
    <div className="screen library">
      <div className="page-head">
        <h1>Kho bài</h1>
        <span className="muted">{rows.length} bài đang hiện</span>
      </div>

      <div className="filters">
        <Field label="Tìm trong bài / tác giả" id="q" wide>
          <input id="q" type="search" placeholder="Từ khoá, @username…" value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
        <Field label="Trạng thái" id="st">
          <select id="st" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="all">Tất cả</option>
            <option value="fresh">Chưa làm video</option>
            <option value="project">Đã có project</option>
            <option value="error">Cào lỗi</option>
          </select>
        </Field>
        <Field label="Like tối thiểu" id="ml">
          <input id="ml" type="number" min={0} value={minLikes} onChange={(e) => setMinLikes(Number(e.target.value))} />
        </Field>
        <Field label="Thời gian cào" id="tm">
          <select id="tm" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {PERIODS.map((p) => (<option key={p}>{p}</option>))}
          </select>
        </Field>
        <Field label="Sắp xếp" id="so">
          <select id="so" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="newest">Mới cào trước</option>
            <option value="likes">Nhiều like nhất</option>
            <option value="comments">Nhiều comment nhất</option>
          </select>
        </Field>
      </div>

      <div className="chips" role="group" aria-label="Danh mục">
        {[{ slug: "all", name: "Tất cả" }, ...CATEGORIES].map((c) => (
          <button key={c.slug} type="button" aria-pressed={cat === c.slug} className={`chip ${cat === c.slug ? "on" : ""}`} onClick={() => setCat(c.slug)}>
            {c.name} {counts(c.slug)}
          </button>
        ))}
      </div>

      <section className="card">
        <div className="table-wrap">
          <table className="library-table">
            <thead>
              <tr>
                <th className="check-col">
                  <input type="checkbox" aria-label="Chọn tất cả" checked={allOn} onChange={(e) => setPicked(e.target.checked ? rows.map((r) => r.id) : [])} />
                </th>
                <th>Bài</th><th>Danh mục</th><th className="num">Like</th><th className="num">Comment</th><th>Cào lúc</th><th>Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = LIB_STATUS_LABEL[r.status];
                return (
                  <tr key={r.id}>
                    <td className="check-col">
                      <input type="checkbox" aria-label={`Chọn bài của ${r.author}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                    </td>
                    <td className="post-cell">
                      <button type="button" className="link-cell" onClick={() => go("#/post")}>
                        <span className="strong">{r.author}</span>
                        <span className="muted clamp">{r.text}</span>
                      </button>
                    </td>
                    <td><span className="tag">{categoryName(r.category)}</span></td>
                    <td className="num">{r.likes.toLocaleString("vi-VN")}</td>
                    <td className="num">{r.comments}</td>
                    <td className="nowrap muted">{r.scrapedAt}</td>
                    <td className="nowrap"><span className="status"><span className="dot" style={{ background: TONE_COLOR[st.tone] }} />{st.label}</span></td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={7} className="empty">Không có bài nào khớp bộ lọc.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="bulk">
          <span className="muted">Đã chọn {picked.length} bài</span>
          <button type="button" className="pill" onClick={() => bulk("Gán danh mục")}>Gán danh mục</button>
          <button type="button" className="pill" onClick={() => bulk("Cào lại")}>Cào lại</button>
          <button type="button" className="pill danger" onClick={() => bulk("hide")}>Ẩn khỏi kho</button>
          <span className="muted">{notice}</span>
          <div className="grow" />
          <span className="muted">Trang 1 / 1</span>
        </div>
      </section>
    </div>
  );
};
