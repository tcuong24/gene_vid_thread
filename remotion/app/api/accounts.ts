// Tài khoản Threads dùng để cào. Đăng nhập = job mở Chrome trên máy chạy server (log qua SSE).
import { api } from "./client";
import type { Account, JobInfo } from "./types";

const h = (handle: string) => encodeURIComponent(handle);

export const listAccounts = (): Promise<Account[]> => api<Account[]>("/accounts");

export const addAccount = (handle: string): Promise<Account> =>
  api<Account>("/accounts", { method: "POST", body: { handle } });

export const setAccountEnabled = (handle: string, enabled: boolean): Promise<Account> =>
  api<Account>(`/accounts/${h(handle)}`, { method: "PUT", body: { enabled } });

export const removeAccount = (handle: string): Promise<Account> =>
  api<Account>(`/accounts/${h(handle)}`, { method: "DELETE" });

export const loginAccount = (handle: string): Promise<JobInfo> =>
  api<JobInfo>(`/accounts/${h(handle)}/login`, { method: "POST" });

/** Đồng bộ ~5–10s (Chrome ẩn) */
export const checkAccount = (handle: string): Promise<Account> =>
  api<Account>(`/accounts/${h(handle)}/check`, { method: "POST" });
