import { useCallback, useEffect, useRef, useState } from "react";
import { cancelJob, streamLog } from "../api/client";
import type { JobInfo, JobStatus } from "../api/types";

const MAX_LINES = 500;

export type JobState = {
  job: JobInfo | null;
  lines: string[];
  status: JobStatus | null; // null = chưa có job
  running: boolean;
  /** Bắt đầu theo dõi job vừa tạo (hoặc job đang chạy lấy từ API khi mở lại trang) */
  follow: (job: JobInfo, opts?: { keepLines?: boolean }) => void;
  cancel: () => Promise<void>;
  append: (line: string) => void;
  clear: () => void;
};

/** Theo dõi một job trên server: log SSE + trạng thái cuối. `onDone` gọi một lần khi job kết thúc. */
export function useJob(onDone?: (status: JobStatus, job: JobInfo) => void): JobState {
  const [job, setJob] = useState<JobInfo | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const append = useCallback((line: string) => setLines((l) => [...l, line].slice(-MAX_LINES)), []);

  const follow = useCallback(
    (j: JobInfo, opts?: { keepLines?: boolean }) => {
      stopRef.current?.();
      setJob(j);
      setStatus("running");
      if (!opts?.keepLines) setLines([]);
      // SSE gửi lại toàn bộ log từ đầu → không cần giữ dòng cũ của chính job này
      stopRef.current = streamLog(j.id, append, (st) => {
        stopRef.current = null;
        setStatus(st);
        doneRef.current?.(st, j);
      });
    },
    [append],
  );

  const cancel = useCallback(async () => {
    if (job && status === "running") await cancelJob(job.id);
  }, [job, status]);

  const clear = useCallback(() => setLines([]), []);

  useEffect(() => () => stopRef.current?.(), []);

  return { job, lines, status, running: status === "running", follow, cancel, append, clear };
}
