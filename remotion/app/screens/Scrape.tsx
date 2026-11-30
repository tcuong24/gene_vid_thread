import React, { useState } from "react";
import { ACCOUNTS, Job, RUNS, SOURCE_HELP, SOURCE_LABEL, SourceKind, TONE_COLOR, CATEGORIES, INITIAL_JOBS, Tone } from "../mock";
import { Dot, Field, Seg, Switch } from "../ui";

const DAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const SOURCES: SourceKind[] = ["feed", "users", "search", "urls"];
const LIST_HINT: Record<SourceKind, [string, string]> = {
  feed: ["", ""],
  users: ["Danh sách @username (mỗi dòng một)", "@tai_khoan_1\n@tai_khoan_2"],
  search: ["Từ khoá (mỗi dòng một)", "tâm sự\ncrush"],
  urls: ["URL bài (mỗi dòng một)", "https://www.threads.net/@user/post/XXXX"],
};

const scheduleText = (j: Job): string => {
  switch (j.schedule) {
    case "manual":
      return "Chỉ chạy tay";
    case "interval":
      return `Mỗi ${j.intervalHours} giờ`;
    case "daily":
      return `Hằng ngày ${j.time}`;
    case "weekly":
      return `Hằng tuần ${j.time}`;
  }
};

export const Scrape: React.FC = () => {
  const [jobs, setJobs] = useState<Job[]>(INITIAL_JOBS);
  const [selectedId, setSelectedId] = useState<number>(INITIAL_JOBS[0].id);
  const [draft, setDraft] = useState<Job>(INITIAL_JOBS[0]);
  const [notice, setNotice] = useState("");
  const [running, setRunning] = useState(true);

  const select = (j: Job) => {
    setSelectedId(j.id);
    setDraft(j);
    setNotice("");
  };

  const patch = (p: Partial<Job>) => setDraft((d) => ({ ...d, ...p }));

  const save = () => {
    setJobs((list) => list.map((j) => (j.id === draft.id ? draft : j)));
    setNotice(`Đã lưu job “${draft.name}”.`);
  };

  const runNow = () => {
    setJobs((list) =>
      list.map((j) => (j.id === draft.id ? { ...draft, lastStatus: "Đang chạy", lastTone: "run" as Tone } : j)),
    );
    setNotice(`Đã đưa “${draft.name}” vào hàng đợi. Backend chưa nối — chưa thực sự cào.`);
  };

  const toggleJob = (id: number, on: boolean) => {
    setJobs((list) => list.map((j) => (j.id === id ? { ...j, enabled: on, lastStatus: on ? "Đã bật" : "Đang tắt", lastTone: on ? "ok" : "off" } : j)));
    if (id === draft.id) patch({ enabled: on });
  };

  const addJob = () => {
    const id = Math.max(0, ...jobs.map((j) => j.id)) + 1;
    const fresh: Job = { ...draft, id, name: "Job mới", enabled: false, lastStatus: "Chưa chạy", lastTone: "off" };
    setJobs((list) => [...list, fresh]);
    select(fresh);
  };

  const deleteJob = () => {
    if (jobs.length <= 1) return;
    const rest = jobs.filter((j) => j.id !== draft.id);
    setJobs(rest);
    select(rest[0]);
  };

  const [hLabel, hPh] = LIST_HINT[draft.source];
  const hasList = draft.source !== "feed";
  const dirty = JSON.stringify(jobs.find((j) => j.id === draft.id)) !== JSON.stringify(draft);

  return (
    <div className="screen scrape">
      <aside className="col-side">
        <section className="card">
          <div className="card-head">
            <h2>Tài khoản cào</h2>
            <span className="muted">{ACCOUNTS.length} tài khoản</span>
            <div className="grow" />
            <button type="button" className="pill">+ Thêm</button>
          </div>
          <ul className="list">
            {ACCOUNTS.map((a) => (
              <li key={a.handle} className="row-acc">
                <div className="avatar" aria-hidden="true">{a.handle.slice(-1)}</div>
                <div className="col">
                  <span className="strong">@{a.handle}</span>
                  <span className="sub"><Dot tone={a.ok ? "ok" : "bad"} />{a.ok ? "Còn hạn" : "Session hết hạn"}</span>
                </div>
                {!a.ok && <button type="button" className="pill">Đăng nhập</button>}
              </li>
            ))}
          </ul>
          <p className="hint">Mỗi tài khoản lưu session riêng trong data/sessions/. Đăng nhập mở Chrome có giao diện để bạn tự đăng nhập.</p>
        </section>

        <section className="card pad">
          <div className="card-head">
            <h2>Đang chạy</h2>
            <div className="grow" />
            <span className="muted">Feed sáng · 3 / 10 bài</span>
          </div>
          <div className="progress" role="progressbar" aria-label="Tiến độ lượt chạy" aria-valuenow={30} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: "30%" }} />
          </div>
          <ol className="log">
            <li>Dùng @tk_1 (xoay vòng)</li>
            <li>Mở Chrome (ẩn), vào Feed</li>
            <li>Bài 1: đạt lọc → vào kho, 6 comment</li>
            <li>Bài 2: đã có trong kho → bỏ qua</li>
            <li className="current">Bài 3: đang cuộn tải comment…</li>
          </ol>
          <button type="button" className="danger-outline" disabled={!running} onClick={() => setRunning(false)}>
            {running ? "Dừng lượt chạy" : "Đã dừng"}
          </button>
        </section>
      </aside>

      <section className="col-main">
        <section className="card">
          <div className="card-head">
            <h2>Job cào</h2>
            <div className="grow" />
            <button type="button" className="primary sm" onClick={addJob}>+ Job mới</button>
          </div>
          <ul className="list">
            {jobs.map((j) => (
              <li key={j.id} className={`row-job ${j.id === selectedId ? "sel" : ""}`}>
                <Switch on={j.enabled} label={`Bật ${j.name}`} onChange={(on) => toggleJob(j.id, on)} />
                <button type="button" className="row-job-body" aria-pressed={j.id === selectedId} onClick={() => select(j)}>
                  <span className="col grow">
                    <span className="strong">{j.name}</span>
                    <span className="sub">{SOURCE_LABEL[j.source]} · ≥{j.minLikes} like</span>
                  </span>
                  <span className="cell">{scheduleText(j)}</span>
                  <span className="cell">{j.account === "rotate" ? "Xoay vòng" : `@${j.account}`}</span>
                  <span className="cell"><Dot tone={j.enabled ? j.lastTone : "off"} />{j.enabled ? j.lastStatus : "Đang tắt"}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <form className="card" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div className="card-head wrap">
            <h2>Sửa job: {draft.name}</h2>
            <div className="form-grid">
              <Field label="Tên job" id="jn">
                <input id="jn" value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
              </Field>
              <Field label="Tài khoản dùng" id="ja">
                <select id="ja" value={draft.account} onChange={(e) => patch({ account: e.target.value })}>
                  <option value="rotate">Xoay vòng tất cả tài khoản còn hạn</option>
                  {ACCOUNTS.map((a) => (
                    <option key={a.handle} value={a.handle}>@{a.handle}</option>
                  ))}
                </select>
              </Field>
              <label className="check wide">
                <input type="checkbox" checked={draft.fallback} onChange={(e) => patch({ fallback: e.target.checked })} />
                <span>Tài khoản bị chặn / hết hạn → tự chuyển sang tài khoản khác</span>
              </label>
            </div>
          </div>

          <fieldset>
            <legend>Nguồn bài</legend>
            <Seg
              label="Nguồn bài"
              value={draft.source}
              options={SOURCES.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))}
              onChange={(v) => patch({ source: v })}
            />
            {hasList && (
              <Field label={hLabel} id="srclist" wide>
                <textarea id="srclist" rows={3} placeholder={hPh} value={draft.sourceList} onChange={(e) => patch({ sourceList: e.target.value })} />
              </Field>
            )}
            <p className="hint">{SOURCE_HELP[draft.source]}</p>
          </fieldset>

          <fieldset>
            <legend>Lọc bài &amp; comment</legend>
            <div className="form-grid four">
              <Field label="Bài tối đa / lượt" id="f1">
                <input id="f1" type="number" min={1} value={draft.maxPosts} onChange={(e) => patch({ maxPosts: Number(e.target.value) })} />
              </Field>
              <Field label="Like bài tối thiểu" id="f2">
                <input id="f2" type="number" min={0} value={draft.minLikes} onChange={(e) => patch({ minLikes: Number(e.target.value) })} />
              </Field>
              <Field label="Comment tối thiểu" id="f3">
                <input id="f3" type="number" min={0} value={draft.minComments} onChange={(e) => patch({ minComments: Number(e.target.value) })} />
              </Field>
              <Field label="Danh mục gán sẵn" id="f4">
                <select id="f4" value={draft.defaultCategory} onChange={(e) => patch({ defaultCategory: e.target.value })}>
                  {CATEGORIES.map((c) => (
                    <option key={c.slug} value={c.slug}>{c.name}</option>
                  ))}
                </select>
              </Field>
            </div>
            <label className="check">
              <input type="checkbox" checked={draft.skipExisting} onChange={(e) => patch({ skipExisting: e.target.checked })} />
              <span>Bỏ qua bài đã có trong kho (cào lại chỉ cập nhật like/comment)</span>
            </label>
          </fieldset>

          <fieldset>
            <legend>Trình duyệt</legend>
            <div className="row-inline">
              <button type="button" role="switch" aria-checked={draft.headless} className="switch-text" onClick={() => patch({ headless: !draft.headless })}>
                <span className={`track ${draft.headless ? "on" : ""}`} aria-hidden="true"><span className="knob" /></span>
                <span className="strong">Chạy ẩn Chrome (headless)</span>
              </button>
              <span className="muted">{draft.headless ? "Không mở cửa sổ — hợp với chạy theo lịch." : "Hiện cửa sổ Chrome để theo dõi / gỡ lỗi."}</span>
            </div>
            <div className="form-grid three">
              <Field label="Nghỉ giữa thao tác (giây)" id="b1">
                <input id="b1" value={draft.delay} onChange={(e) => patch({ delay: e.target.value })} />
              </Field>
              <Field label="Số lần cuộn comment" id="b2">
                <input id="b2" type="number" min={0} value={draft.scrollCount} onChange={(e) => patch({ scrollCount: Number(e.target.value) })} />
              </Field>
              <Field label="Timeout mỗi bài (giây)" id="b3">
                <input id="b3" type="number" min={10} value={draft.timeoutSec} onChange={(e) => patch({ timeoutSec: Number(e.target.value) })} />
              </Field>
            </div>
          </fieldset>

          <fieldset>
            <legend>Lịch chạy</legend>
            <div className="form-grid three">
              <Field label="Lặp lại" id="s1">
                <select id="s1" value={draft.schedule} onChange={(e) => patch({ schedule: e.target.value as Job["schedule"] })}>
                  <option value="manual">Chỉ chạy tay</option>
                  <option value="interval">Mỗi N giờ</option>
                  <option value="daily">Hằng ngày, giờ cố định</option>
                  <option value="weekly">Hằng tuần</option>
                </select>
              </Field>
              {draft.schedule === "interval" ? (
                <Field label="Số giờ" id="s2">
                  <input id="s2" type="number" min={1} value={draft.intervalHours} onChange={(e) => patch({ intervalHours: Number(e.target.value) })} />
                </Field>
              ) : (
                <Field label="Giờ chạy" id="s2">
                  <input id="s2" type="time" value={draft.time} disabled={draft.schedule === "manual"} onChange={(e) => patch({ time: e.target.value })} />
                </Field>
              )}
            </div>
            {(draft.schedule === "weekly" || draft.schedule === "daily") && (
              <div className="days" role="group" aria-label="Ngày trong tuần">
                {DAYS.map((d, i) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={draft.days[i]}
                    className={draft.days[i] ? "on" : ""}
                    onClick={() => {
                      const next = draft.days.slice();
                      next[i] = !next[i];
                      patch({ days: next });
                    }}
                  >
                    {d}
                  </button>
                ))}
              </div>
            )}
            <p className="hint">Hai job trùng giờ sẽ xếp hàng chạy lần lượt, không chạy song song.</p>
          </fieldset>

          <div className="form-foot">
            <button type="button" className="danger-text" onClick={deleteJob} disabled={jobs.length <= 1}>Xoá job</button>
            <span className="muted">{notice}</span>
            <div className="grow" />
            <button type="submit" className="pill" disabled={!dirty}>Lưu</button>
            <button type="button" className="primary" onClick={runNow}>Chạy ngay</button>
          </div>
        </form>

        <section className="card">
          <h2 className="card-title">Lịch sử lượt chạy</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Bắt đầu</th><th>Job</th><th>Tài khoản</th><th className="num">Bài mới</th><th className="num">Lỗi</th><th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {RUNS.map((r, i) => (
                  <tr key={i}>
                    <td>{r.at}</td>
                    <td>{r.job}</td>
                    <td>{r.account}</td>
                    <td className="num">{r.newPosts}</td>
                    <td className="num">{r.errors}</td>
                    <td><span className="status"><span className="dot" style={{ background: TONE_COLOR[r.tone] }} />{r.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </section>
    </div>
  );
};
