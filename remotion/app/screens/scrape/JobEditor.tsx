import React from "react";
import type { Account, Category, ScrapeJobInput, Source } from "../../api/types";
import { DAYS, SOURCE_HELP, SOURCE_LABEL, SOURCE_LIST_HINT } from "../../config";
import { Field, Seg } from "../../ui";

const SOURCES: Source[] = ["feed", "users", "search", "urls"];

export const JobEditor: React.FC<{
  draft: ScrapeJobInput;
  isNew: boolean;
  dirty: boolean;
  saving: boolean;
  running: boolean; // đang có lượt cào (bất kỳ job nào)
  notice: string;
  accounts: Account[];
  categories: Category[];
  onPatch: (p: Partial<ScrapeJobInput>) => void;
  onSave: () => void;
  onDelete: () => void;
  onRun: () => void;
}> = ({ draft, isNew, dirty, saving, running, notice, accounts, categories, onPatch, onSave, onDelete, onRun }) => {
  const [listLabel, listPh] = SOURCE_LIST_HINT[draft.source];
  const sched = draft.schedule;
  const patchSched = (p: Partial<ScrapeJobInput["schedule"]>) => onPatch({ schedule: { ...sched, ...p } });
  const num = (v: string) => (v === "" ? 0 : Number(v));
  const usable = accounts.filter((a) => a.enabled && a.status === "ok").length;

  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <div className="card-head wrap">
        <h2>{isNew ? "Job mới" : `Sửa job: ${draft.name}`}</h2>
        <div className="form-grid">
          <Field label="Tên job *" id="jn">
            <input id="jn" required maxLength={80} value={draft.name} onChange={(e) => onPatch({ name: e.target.value })} />
          </Field>
          <Field label="Tài khoản dùng" id="ja">
            <select id="ja" value={draft.account ?? ""} onChange={(e) => onPatch({ account: e.target.value || null })}>
              <option value="">Xoay vòng tất cả tài khoản còn hạn ({usable})</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.handle}>@{a.handle}{a.status !== "ok" ? " (chưa dùng được)" : ""}</option>
              ))}
            </select>
          </Field>
          <label className="check wide">
            <input type="checkbox" checked={draft.fallback} onChange={(e) => onPatch({ fallback: e.target.checked })} />
            <span>Tài khoản bị chặn / hết hạn → tự chuyển sang tài khoản khác</span>
          </label>
        </div>
      </div>

      <fieldset>
        <legend>Nguồn bài</legend>
        <Seg label="Nguồn bài" value={draft.source} onChange={(v) => onPatch({ source: v })}
          options={SOURCES.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))} />
        {draft.source !== "feed" && (
          <Field label={listLabel} id="srclist" wide>
            <textarea id="srclist" rows={3} placeholder={listPh} value={draft.source_list}
              onChange={(e) => onPatch({ source_list: e.target.value })} />
          </Field>
        )}
        <p className="hint">{SOURCE_HELP[draft.source]}</p>
      </fieldset>

      <fieldset>
        <legend>Lọc bài &amp; comment</legend>
        <div className="form-grid four">
          <Field label="Bài mới tối đa / lượt" id="f1">
            <input id="f1" type="number" min={1} max={200} value={draft.max_posts} onChange={(e) => onPatch({ max_posts: num(e.target.value) })} />
          </Field>
          {/* Dán link = lấy đúng bài đó, runner không xét like / comment */}
          {draft.source !== "urls" && (
            <>
              <Field label="Like bài tối thiểu" id="f2">
                <input id="f2" type="number" min={0} value={draft.min_likes} onChange={(e) => onPatch({ min_likes: num(e.target.value) })} />
              </Field>
              <Field label="Comment tối thiểu" id="f3">
                <input id="f3" type="number" min={0} value={draft.min_comments} onChange={(e) => onPatch({ min_comments: num(e.target.value) })} />
              </Field>
            </>
          )}
          <Field label="Danh mục gán sẵn" id="f4">
            <select id="f4" value={draft.category ?? ""} onChange={(e) => onPatch({ category: e.target.value || null })}>
              <option value="">Chưa gán (gán tay ở Kho bài)</option>
              {categories.map((c) => (<option key={c.slug} value={c.slug}>{c.name}</option>))}
            </select>
          </Field>
        </div>
        <label className="check">
          <input type="checkbox" checked={draft.skip_existing} onChange={(e) => onPatch({ skip_existing: e.target.checked })} />
          <span>Bỏ qua bài đã có trong kho (không cào lại)</span>
        </label>
      </fieldset>

      <fieldset>
        <legend>Trình duyệt</legend>
        <div className="row-inline">
          <button type="button" role="switch" aria-checked={draft.headless} className="switch-text" onClick={() => onPatch({ headless: !draft.headless })}>
            <span className={`track ${draft.headless ? "on" : ""}`} aria-hidden="true"><span className="knob" /></span>
            <span className="strong">Chạy ẩn Chrome (headless)</span>
          </button>
          <span className="muted">{draft.headless ? "Không mở cửa sổ." : "Hiện cửa sổ Chrome để theo dõi / gỡ lỗi."}</span>
        </div>
        <div className="form-grid four">
          <Field label="Nghỉ tối thiểu (giây)" id="b0">
            <input id="b0" type="number" min={0} max={120} step={0.5} value={draft.delay_min_s} onChange={(e) => onPatch({ delay_min_s: num(e.target.value) })} />
          </Field>
          <Field label="Nghỉ tối đa (giây)" id="b1">
            <input id="b1" type="number" min={0} max={300} step={0.5} value={draft.delay_max_s} onChange={(e) => onPatch({ delay_max_s: num(e.target.value) })} />
          </Field>
          <Field label="Số lần cuộn / trang (~10 comment mỗi lần)" id="b2">
            <input id="b2" type="number" min={0} max={100} value={draft.scroll_count} onChange={(e) => onPatch({ scroll_count: num(e.target.value) })} />
          </Field>
          <Field label="Timeout / trang (giây)" id="b3">
            <input id="b3" type="number" min={10} max={600} value={draft.timeout_s} onChange={(e) => onPatch({ timeout_s: num(e.target.value) })} />
          </Field>
        </div>
      </fieldset>

      <fieldset>
        <legend>Lịch chạy</legend>
        <div className="form-grid three">
          <Field label="Lặp lại" id="s1">
            <select id="s1" value={sched.mode} onChange={(e) => patchSched({ mode: e.target.value as typeof sched.mode })}>
              <option value="manual">Chỉ chạy tay</option>
              <option value="interval">Mỗi N giờ</option>
              <option value="daily">Hằng ngày, giờ cố định</option>
              <option value="weekly">Hằng tuần</option>
            </select>
          </Field>
          {sched.mode === "interval" ? (
            <Field label="Số giờ" id="s2">
              <input id="s2" type="number" min={1} max={168} value={sched.interval_hours} onChange={(e) => patchSched({ interval_hours: num(e.target.value) })} />
            </Field>
          ) : (
            <Field label="Giờ chạy (24h, giờ VN)" id="s2">
              <input id="s2" type="time" value={sched.time} disabled={sched.mode === "manual"} onChange={(e) => patchSched({ time: e.target.value })} />
            </Field>
          )}
          <Field label="Lệch ngẫu nhiên (phút)" id="s3">
            <input id="s3" type="number" min={0} max={120} value={sched.jitter_min} disabled={sched.mode === "manual"} onChange={(e) => patchSched({ jitter_min: num(e.target.value) })} />
          </Field>
        </div>
        {(sched.mode === "weekly" || sched.mode === "daily") && (
          <div className="days" role="group" aria-label="Ngày trong tuần">
            {DAYS.map((d, i) => (
              <button key={d} type="button" aria-pressed={sched.days[i]} className={sched.days[i] ? "on" : ""}
                onClick={() => patchSched({ days: sched.days.map((v, k) => (k === i ? !v : v)) })}>
                {d}
              </button>
            ))}
          </div>
        )}
        <p className="muted small">Lịch hiện chỉ được lưu — app chưa tự chạy theo giờ (xem docs/DECISIONS.md). Dùng “Chạy ngay”.</p>
      </fieldset>

      <div className="form-foot">
        {!isNew && (<button type="button" className="danger-text" onClick={onDelete} disabled={saving}>Xoá job</button>)}
        <span className="muted small" role="status">{notice}</span>
        <div className="grow" />
        <button type="submit" className="pill tall" disabled={saving || (!dirty && !isNew)}>
          {saving ? "Đang lưu…" : isNew ? "Tạo job" : "Lưu"}
        </button>
        <button type="button" className="primary" disabled={saving || running || usable === 0} onClick={onRun}
          title={usable === 0 ? "Chưa có tài khoản nào đăng nhập được" : running ? "Đang có lượt cào khác" : undefined}>
          {running ? "Đang cào…" : dirty || isNew ? "Lưu & chạy ngay" : "Chạy ngay"}
        </button>
      </div>
    </form>
  );
};
