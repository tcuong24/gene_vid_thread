// Gọi API local `python -m pipeline.server` (Vite proxy "/api" → 127.0.0.1:8765) + nghe log job qua SSE.
import type { JobInfo, JobStatus } from "./types";

const SERVER_HINT = "Không kết nối được API — chạy `node run.js` (hoặc `python -m pipeline.server`) rồi thử lại.";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(SERVER_HINT);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Vite trả 500/502 dạng text khi proxy không tới được server
    throw new ApiError(res.ok ? "API trả dữ liệu không phải JSON" : SERVER_HINT, res.status);
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error;
    throw new ApiError(msg ?? `${res.status} ${res.statusText}`, res.status);
  }
  return data as T;
}

/** Tạo query string, bỏ giá trị rỗng / undefined */
export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export const getJob = (id: number): Promise<JobInfo> => api<JobInfo>(`/jobs/${id}`);

export const cancelJob = (id: number): Promise<JobInfo> => api<JobInfo>(`/jobs/${id}/cancel`, { method: "POST" });

/** Nghe log qua SSE. Trả hàm huỷ đăng ký (không huỷ job). */
export function streamLog(
  id: number,
  onLine: (line: string) => void,
  onDone: (status: JobStatus, code: number | null) => void,
): () => void {
  const es = new EventSource(`/api/jobs/${id}/log`);
  let finished = false;
  es.onmessage = (e) => onLine(JSON.parse(e.data) as string);
  es.addEventListener("done", (e) => {
    finished = true;
    es.close();
    const d = JSON.parse((e as MessageEvent).data) as { status: JobStatus; code: number | null };
    onDone(d.status, d.code);
  });
  es.onerror = () => {
    if (finished) return;
    es.close();
    onLine("Mất kết nối log (server dừng?).");
    onDone("failed", null);
  };
  return () => {
    finished = true;
    es.close();
  };
}

/** Đọc file JSON tĩnh trong public/ (timeline.json, input.json); không có → null.
 *  waitMs: file vừa được tạo thì Vite nhận ra trễ một chút (trong lúc đó trả index.html) → thử lại tới hết waitMs. */
export async function getJson<T>(path: string, waitMs = 0): Promise<T | null> {
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (res.ok) return (await res.json()) as T;
    } catch {
      // không phải JSON (index.html) / lỗi mạng → coi như chưa có
    }
    if (Date.now() >= until) return null;
    await new Promise((r) => setTimeout(r, 150));
  }
}
