// Job cào + lượt chạy. "Chạy ngay" = job kind=scrape (một lượt cào một lúc, 409 nếu bận).
import { api, qs } from "./client";
import type { JobInfo, JobRun, ScrapeJob, ScrapeJobInput } from "./types";

export const listScrapeJobs = (): Promise<ScrapeJob[]> => api<ScrapeJob[]>("/scrape-jobs");

export const createScrapeJob = (body: ScrapeJobInput): Promise<ScrapeJob> =>
  api<ScrapeJob>("/scrape-jobs", { method: "POST", body });

export const updateScrapeJob = (id: number, body: ScrapeJobInput): Promise<ScrapeJob> =>
  api<ScrapeJob>(`/scrape-jobs/${id}`, { method: "PUT", body });

export const deleteScrapeJob = (id: number): Promise<ScrapeJob> =>
  api<ScrapeJob>(`/scrape-jobs/${id}`, { method: "DELETE" });

export const runScrapeJob = (id: number): Promise<JobInfo> =>
  api<JobInfo>(`/scrape-jobs/${id}/run`, { method: "POST" });

/** Lượt cào đang chạy (mở lại log sau khi tải lại trang) */
export const activeScrape = (): Promise<JobInfo | null> => api<JobInfo | null>("/scrape-jobs/active");

export const listJobRuns = (params: { job_id?: number; limit?: number } = {}): Promise<JobRun[]> =>
  api<JobRun[]>(`/job-runs${qs(params)}`);

/** Bỏ các trường chỉ-đọc để gửi lại khi sửa */
export function toInput(j: ScrapeJob): ScrapeJobInput {
  const { id: _id, created_at: _c, updated_at: _u, last_run: _l, ...rest } = j;
  return rest;
}
