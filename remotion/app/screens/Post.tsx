import React, { useMemo, useState } from "react";
import { CATEGORIES, COMMENTS, Decision, POST } from "../mock";
import { Seg } from "../ui";

type View = "ok" | "error";
type Filter = "all" | Decision;

const DECISION_LABEL: Record<Decision, string> = { selected: "Chọn", kept: "Giữ", rejected: "Loại" };

export const Post: React.FC<{ go: (hash: string) => void }> = ({ go }) => {
  const [view, setView] = useState<View>("ok");
  const [filter, setFilter] = useState<Filter>("all");
  const [dec, setDec] = useState<Record<number, Decision>>(
    () => Object.fromEntries(COMMENTS.map((c) => [c.id, c.auto])) as Record<number, Decision>,
  );
  const [category, setCategory] = useState(POST.category);
  const [manual, setManual] = useState({ author: POST.author, likes: "", url: "https://www.threads.net/@tac_gia_mau/post/XXXX", text: "", comments: "" });
  const [notice, setNotice] = useState("");

  const rows = useMemo(() => {
    let rank = 0;
    return COMMENTS.map((c) => {
      const d = dec[c.id];
      if (d === "selected") rank += 1;
      return { ...c, decision: d, rank: d === "selected" ? String(rank) : "–" };
    });
  }, [dec]);

  const shown = filter === "all" ? rows : rows.filter((r) => r.decision === filter);
  const selected = rows.filter((r) => r.decision === "selected");
  const totalSec = selected.reduce((a, r) => a + r.seconds, 0);

  const count = (f: Filter) => (f === "all" ? rows.length : rows.filter((r) => r.decision === f).length);

  return (
    <div className="screen post">
      <div className="crumb">
        <button type="button" className="link" onClick={() => go("#/library")}>← Kho bài</button>
        <span aria-hidden="true">/</span>
        <span className="strong">@{POST.author} · {POST.code}</span>
        <div className="grow" />
        <Seg<View>
          label="Xem trạng thái"
          value={view}
          onChange={setView}
          options={[
            { value: "ok", label: "Cào thành công" },
            { value: "error", label: "Cào lỗi" },
          ]}
        />
      </div>

      {view === "error" ? (
        <section className="card">
          <div className="error-head">
            <span className="err-icon" aria-hidden="true">!</span>
            <div className="col grow">
              <h2>Không cào được bài này</h2>
              <p className="muted">
                Threads hiện trang đăng nhập (login wall) — session có thể đã hết hạn. Payload đã lưu ở{" "}
                <code>projects/video_002/debug_payload.json</code>.
              </p>
            </div>
            <div className="btn-row">
              <button type="button" className="pill">Đăng nhập lại</button>
              <button type="button" className="pill">Thử cào lại</button>
            </div>
          </div>
          <form
            className="manual"
            onSubmit={(e) => {
              e.preventDefault();
              setNotice("Đã lưu bài nhập tay (trên trình duyệt — chưa nối backend).");
            }}
          >
            <h3>Hoặc nhập tay</h3>
            <div className="form-grid three">
              <div className="field"><label htmlFor="m1">Tác giả</label><input id="m1" value={manual.author} onChange={(e) => setManual({ ...manual, author: e.target.value })} /></div>
              <div className="field"><label htmlFor="m2">Like</label><input id="m2" type="number" min={0} placeholder="0" value={manual.likes} onChange={(e) => setManual({ ...manual, likes: e.target.value })} /></div>
              <div className="field"><label htmlFor="m3">URL</label><input id="m3" type="url" value={manual.url} onChange={(e) => setManual({ ...manual, url: e.target.value })} /></div>
            </div>
            <div className="field wide"><label htmlFor="m4">Nội dung bài</label><textarea id="m4" rows={3} placeholder="Dán nội dung bài viết…" value={manual.text} onChange={(e) => setManual({ ...manual, text: e.target.value })} /></div>
            <div className="field wide"><label htmlFor="m5">Comment — mỗi dòng: @tác_giả | like | nội dung</label><textarea id="m5" rows={5} className="mono" placeholder="@nguoi_a | 120 | nội dung comment…" value={manual.comments} onChange={(e) => setManual({ ...manual, comments: e.target.value })} /></div>
            <div className="form-foot">
              <span className="muted">{notice}</span>
              <div className="grow" />
              <button type="submit" className="primary">Lưu bài nhập tay</button>
            </div>
          </form>
        </section>
      ) : (
        <div className="split">
          <article className="card post-card">
            <div className="post-author">
              <div className="avatar big" aria-hidden="true">T</div>
              <div className="col">
                <span className="strong">@{POST.author}</span>
                <span className="sub">Cào {POST.scrapedAt} · lượt chạy theo lịch</span>
              </div>
            </div>
            <p className="post-text">{POST.text}</p>
            <dl className="stats">
              <div><dt>Like</dt><dd>{POST.likes.toLocaleString("vi-VN")}</dd></div>
              <div><dt>Comment Threads báo</dt><dd>{POST.threadsReplies}</dd></div>
              <div><dt>Comment cào được</dt><dd>{rows.length}</dd></div>
              <div><dt>Ước tính video</dt><dd>~{totalSec}s</dd></div>
            </dl>
            <div className="field">
              <label htmlFor="cat">Danh mục</label>
              <select id="cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => (<option key={c.slug} value={c.slug}>{c.name}</option>))}
              </select>
            </div>
            <a className="link strong" href={`https://www.threads.net/@${POST.author}/post/${POST.code}`} target="_blank" rel="noreferrer">Mở bài trên Threads ↗</a>
            <button type="button" className="primary block" onClick={() => go("#/video")}>Tạo video từ bài này</button>
          </article>

          <section className="card grow-card" aria-labelledby="cmts">
            <div className="card-head wrap">
              <h2 id="cmts">Comment</h2>
              <div className="chips" role="tablist" aria-label="Lọc comment">
                {(["all", "selected", "kept", "rejected"] as Filter[]).map((f) => (
                  <button key={f} type="button" role="tab" aria-selected={filter === f} className={`chip ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>
                    {f === "all" ? "Tất cả" : DECISION_LABEL[f]} {count(f)}
                  </button>
                ))}
              </div>
              <div className="grow" />
              <span className="muted">Bấm Chọn / Giữ / Loại để đổi tay</span>
            </div>
            <div className="table-wrap">
              <table className="comments">
                <thead>
                  <tr><th>#</th><th>Tác giả</th><th>Nội dung</th><th className="num">Like</th><th className="num">Ước tính</th><th>Quyết định</th></tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.id}>
                      <td className="muted">{r.rank}</td>
                      <td className="strong nowrap">{r.author}</td>
                      <td>{r.text}</td>
                      <td className="num">{r.likes}</td>
                      <td className="num nowrap">{r.seconds ? `~${r.seconds}s` : "–"}</td>
                      <td>
                        <Seg<Decision>
                          label="Quyết định"
                          className="mini"
                          value={r.decision}
                          onChange={(v) => setDec((d) => ({ ...d, [r.id]: v }))}
                          options={(["selected", "kept", "rejected"] as Decision[]).map((v) => ({ value: v, label: DECISION_LABEL[v] }))}
                        />
                        {r.reason && <div className="muted small">{r.reason}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
