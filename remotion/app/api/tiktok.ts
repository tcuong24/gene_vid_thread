// Tải video TikTok theo link (pipeline/tiktok). Đăng nhập + tải là job trên server, log qua SSE (useJob).
import { api } from "./client";
import type { JobInfo } from "./types";

export type TikTokLayer = "cdn" | "page" | "ytdlp";
export type TikTokRowStatus = "waiting" | "downloading" | "done" | "failed";

export type TikTokStatus = { connected: boolean; username: string; job: JobInfo | null };

export type TikTokRow = {
  url: string;
  id: string;
  author: string;
  caption: string;
  layer: TikTokLayer | null;
  status: TikTokRowStatus;
  percent: number;
  file: string; // path relative từ gốc dự án, vd. assets/bg/tiktok/<id>.mp4
  error: string;
  audio: string; // mp3 đã tách (path relative), rỗng nếu không tách / lỗi
  audio_error: string;
};

export type TikTokRun = { rows: TikTokRow[]; finished: boolean; updated_at: number };

export type TikTokDownloadInput = {
  urls: string[];
  dest: string; // thư mục trong assets/
  audio: "" | "music" | "sfx"; // rỗng = không tách âm thanh
  headless: boolean;
};

export const getTikTokStatus = (): Promise<TikTokStatus> => api<TikTokStatus>("/tiktok/status");

/** Job TikTok đang chạy (đăng nhập hoặc tải) hoặc null — để theo dõi tiếp sau khi tải lại trang */
export const activeTikTok = (): Promise<JobInfo | null> => api<JobInfo | null>("/tiktok/active");

export const loginTikTok = (): Promise<JobInfo> => api<JobInfo>("/tiktok/login", { method: "POST" });

export const logoutTikTok = (): Promise<TikTokStatus> => api<TikTokStatus>("/tiktok/logout", { method: "POST" });

export const downloadTikTok = (body: TikTokDownloadInput): Promise<JobInfo> =>
  api<JobInfo>("/tiktok/download", { method: "POST", body });

export const getTikTokRun = (): Promise<TikTokRun> => api<TikTokRun>("/tiktok/run");

export type FolderInfo = { path: string; name: string; depth: number; files: number; protected: boolean };

export type FolderEdit =
  | { action: "create"; path: string }
  | { action: "rename"; path: string; name: string }
  | { action: "delete"; path: string };

/** Thư mục trong assets/ (cây phẳng theo thứ tự, `depth` = số cấp dưới assets/) */
export const listTikTokFolders = (): Promise<{ folders: FolderInfo[] }> => api<{ folders: FolderInfo[] }>("/tiktok/folders");

/** Thêm / đổi tên / xoá thư mục (đổi tên, xoá chỉ khi rỗng). Trả path mới + danh sách cập nhật */
export const editTikTokFolder = (body: FolderEdit): Promise<{ path: string; folders: FolderInfo[] }> =>
  api<{ path: string; folders: FolderInfo[] }>("/tiktok/folders", { method: "POST", body });
