import React, { useEffect, useMemo, useState } from "react";
import { listAccounts } from "../../api/accounts";
import { listCategories } from "../../api/categories";
import {
  activeScrape,
  createScrapeJob,
  deleteScrapeJob,
  listJobRuns,
  listScrapeJobs,
  runScrapeJob,
  toInput,
  updateScrapeJob,
} from "../../api/scrapeJobs";
import type { ScrapeJob, ScrapeJobInput } from "../../api/types";
import { NEW_JOB } from "../../config";
import { useApi } from "../../hooks/useApi";
import { useJob } from "../../hooks/useJob";
import { ErrorBox } from "../../ui";
import { AccountsPanel } from "./AccountsPanel";
import { JobEditor } from "./JobEditor";
import { JobList, RunHistory } from "./JobList";
import { RunPanel } from "./RunPanel";

/** Màn "Tự động cào": tài khoản, job cào, chạy ngay + log, lịch sử. Dữ liệu thật qua /api. */
export const Scrape: React.FC = () => {
  const accounts = useApi(listAccounts, []);
  const jobs = useApi(listScrapeJobs, []);
  const runs = useApi(() => listJobRuns({ limit: 20 }), []);
  const cats = useApi(listCategories, []);

  const [selectedId, setSelectedId] = useState<number | null>(null); // null + isNew = job mới chưa lưu
  const [isNew, setIsNew] = useState(false);
  const [draft, setDraft] = useState<ScrapeJobInput>(NEW_JOB);
  const [baseline, setBaseline] = useState(JSON.stringify(NEW_JOB));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  const run = useJob(() => {
    void jobs.reload();
    void runs.reload();
    void accounts.reload(); // tài khoản có thể bị đánh dấu hết hạn trong lượt cào
  });

  const select = (j: ScrapeJob) => {
    const input = toInput(j);
    setSelectedId(j.id);
    setIsNew(false);
    setDraft(input);
    setBaseline(JSON.stringify(input));
    setNotice("");
  };

  const startNew = () => {
    setSelectedId(null);
    setIsNew(true);
    setDraft(NEW_JOB);
    setBaseline(JSON.stringify(NEW_JOB));
    setNotice("");
  };

  // Lần đầu có danh sách job: chọn job đầu tiên (hoặc mở form job mới nếu chưa có)
  useEffect(() => {
    if (!jobs.data || selectedId !== null || isNew) return;
    if (jobs.data.length) select(jobs.data[0]);
    else startNew();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs.data]);

  // Mở lại trang khi đang có lượt cào → theo dõi tiếp log
  useEffect(() => {
    activeScrape().then((j) => j && run.follow(j), () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dirty = JSON.stringify(draft) !== baseline;

  const save = async (): Promise<ScrapeJob | null> => {
    setSaving(true);
    setNotice("");
    try {
      const saved = isNew ? await createScrapeJob(draft) : await updateScrapeJob(selectedId!, draft);
      await jobs.reload();
      select(saved);
      setNotice(isNew ? `Đã tạo job “${saved.name}”.` : "Đã lưu.");
      return saved;
    } catch (e) {
      setNotice((e as Error).message);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    const target = dirty || isNew ? await save() : jobs.data?.find((j) => j.id === selectedId) ?? null;
    if (!target) return;
    try {
      run.follow(await runScrapeJob(target.id));
      setNotice(`Đang cào “${target.name}”…`);
      void jobs.reload();
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const remove = async () => {
    if (selectedId === null || !window.confirm(`Xoá job “${draft.name}”? Lịch sử lượt chạy vẫn giữ.`)) return;
    try {
      await deleteScrapeJob(selectedId);
      const rest = (jobs.data ?? []).filter((j) => j.id !== selectedId);
      await jobs.reload();
      if (rest.length) select(rest[0]);
      else startNew();
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const toggle = async (j: ScrapeJob, on: boolean) => {
    try {
      const saved = await updateScrapeJob(j.id, { ...toInput(j), enabled: on });
      jobs.setData((list) => list?.map((x) => (x.id === saved.id ? saved : x)) ?? null);
      if (j.id === selectedId) {
        setDraft((d) => ({ ...d, enabled: on }));
        setBaseline((b) => JSON.stringify({ ...JSON.parse(b), enabled: on }));
      }
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const runJob = useMemo(
    () => jobs.data?.find((j) => j.id === run.job?.scrape_job_id) ?? null,
    [jobs.data, run.job],
  );

  return (
    <div className="screen scrape">
      <aside className="col-side">
        <AccountsPanel accounts={accounts.data} error={accounts.error} reload={accounts.reload} />
        {run.job && <RunPanel run={run} jobName={runJob?.name ?? `job ${run.job.scrape_job_id}`} maxPosts={runJob?.max_posts ?? 0} />}
      </aside>

      <section className="col-main">
        {jobs.error && <ErrorBox message={jobs.error} onRetry={() => void jobs.reload()} />}
        {jobs.data && (
          <JobList jobs={jobs.data} selectedId={selectedId} onSelect={select} onToggle={(j, on) => void toggle(j, on)} onNew={startNew} />
        )}
        {(selectedId !== null || isNew) && (
          <JobEditor
            draft={draft}
            isNew={isNew}
            dirty={dirty}
            saving={saving}
            running={run.running}
            notice={notice}
            accounts={accounts.data ?? []}
            categories={cats.data ?? []}
            onPatch={(p) => setDraft((d) => ({ ...d, ...p }))}
            onSave={() => void save()}
            onDelete={() => void remove()}
            onRun={() => void runNow()}
          />
        )}
        <RunHistory runs={runs.data} />
      </section>
    </div>
  );
};
