// Project / asset / timeline / build / render. timeline.json + input.json đọc thẳng từ public/ (đã sync-public).
import type { MemeRef, MusicRef, SfxRef, Style, Timeline } from "../../src/types";
import { api, getJson } from "./client";
import type { AssetLists, JobInfo, ProjectDetail, ProjectInfo, ProjectTrashItem, ThreadInput } from "./types";

export const listProjects = (): Promise<ProjectInfo[]> => api<ProjectInfo[]>("/projects");

// --- Màn Project: quản lý thư mục projects/<tên> ---

const pp = (project: string) => `/projects/${encodeURIComponent(project)}`;

export const getProject = (project: string): Promise<ProjectDetail> => api<ProjectDetail>(pp(project));

export const renameProject = (project: string, name: string): Promise<ProjectInfo> =>
  api<ProjectInfo>(`${pp(project)}/rename`, { method: "POST", body: { name } });

export const duplicateProject = (project: string, name: string): Promise<ProjectInfo> =>
  api<ProjectInfo>(`${pp(project)}/duplicate`, { method: "POST", body: { name } });

/** Chuyển vào thùng rác (data/trash_projects) — khôi phục bằng restoreProject(id) */
export const deleteProject = (project: string): Promise<ProjectTrashItem> =>
  api<ProjectTrashItem>(pp(project), { method: "DELETE" });

export const listProjectTrash = (): Promise<{ items: ProjectTrashItem[] }> =>
  api<{ items: ProjectTrashItem[] }>("/project-trash");

export const restoreProject = (id: string): Promise<ProjectInfo> =>
  api<ProjectInfo>("/project-trash/restore", { method: "POST", body: { id } });

export const openProjectFolder = (project: string, sub?: "render"): Promise<{ ok: boolean }> =>
  api<{ ok: boolean }>(`${pp(project)}/open`, { method: "POST", body: sub ? { sub } : {} });

/** URL phát mp4 đã render (server hỗ trợ Range để tua); `v` = mtime để khỏi dính cache bản cũ */
export const renderUrl = (project: string, file: string, v?: number): string =>
  `/api${pp(project)}/renders/${encodeURIComponent(file)}${v ? `?v=${v}` : ""}`;

export const listAssets = (): Promise<AssetLists> => api<AssetLists>("/assets");

/** Lời + giọng người dùng nhập (override segment, intro, outro). `text` = chữ trên video; `speech` = lời đọc riêng (null → đọc `text`) */
export type SpeechText = { text: string; speech?: string | null; voice: string; display?: "big" | "voice" | "logo"; enabled?: boolean };

/** Body PUT timeline — chỉ khoá có mặt mới bị đổi; server không đụng audio/duration/words */
export type TimelineSettings = {
  bg?: string;
  music?: MusicRef | null;
  gap?: number;
  style?: Style | null;
  media?: Record<string, { memes: MemeRef[]; sfx: SfxRef | null }>;
  overrides?: Record<string, SpeechText | null>;
  intro?: SpeechText | null;
  outro?: SpeechText | null;
  /** Thứ tự đoạn mới (tab Đoạn & giọng); đoạn không nhắc tới = xoá. Server áp trước các khoá khác */
  layout?: LayoutEntry[];
};

/** Một dòng của `layout` (khớp pipeline/layout.py): giữ đoạn cũ / khối mới / comment khác của bài / nhân đôi */
export type LayoutEntry =
  | { id: string; frame?: string | null }
  | { new: "text"; text: string; voice: string }
  | { new: "image"; file: string; text: string; voice: string }
  | { new: "comment"; comment_id: number }
  | { copy: string };

/** stale = id cần "Tạo giọng" (seg_xx có lời/giọng sửa, intro/outro chưa có audio) */
export type SavedTimeline = { timeline: Timeline; stale: string[] };

export const saveTimeline = (project: string, settings: TimelineSettings): Promise<SavedTimeline> =>
  api<SavedTimeline>(`/projects/${encodeURIComponent(project)}/timeline`, { method: "PUT", body: settings });

/** Bỏ thứ tự xếp tay (khối tự viết / ảnh, khung gom tay) rồi build lại theo Chi tiết bài → job `build` */
export const resetLayout = (project: string): Promise<JobInfo> =>
  api<JobInfo>(`/projects/${encodeURIComponent(project)}/timeline/reset-layout`, { method: "POST" });

/** Job `tts`: không có seg → mọi phần stale; seg + fresh → tạo lại giọng (bỏ cache) */
export const startTts = (project: string, opts: { seg?: string; fresh?: boolean } = {}): Promise<JobInfo> =>
  api<JobInfo>(`/projects/${encodeURIComponent(project)}/tts`, { method: "POST", body: opts });

export type BuildParams = {
  manual: boolean;
  url?: string;
  max_comments?: number;
  post_voice?: string;
  comment_voice?: string;
  gap?: number;
};

export const startBuild = (project: string, params: BuildParams): Promise<JobInfo> =>
  api<JobInfo>(`/projects/${encodeURIComponent(project)}/build`, { method: "POST", body: params });

export const startRender = (project: string, opts: { preview?: boolean; anonymize?: boolean } = {}): Promise<JobInfo> =>
  api<JobInfo>(`/projects/${encodeURIComponent(project)}/render`, { method: "POST", body: opts });

export const loadTimeline = (project: string, waitMs = 0): Promise<Timeline | null> =>
  getJson<Timeline>(`/projects/${project}/timeline.json`, waitMs);

export const loadInput = (project: string): Promise<ThreadInput | null> =>
  getJson<ThreadInput>(`/projects/${project}/input.json`);

// --- Mẫu cấu hình cho video mới (data/video_template.json; build.py áp khi project chưa có timeline) ---

export type VideoTemplate = {
  bg: string | null;
  music: MusicRef | null;
  gap: number | null;
  style: Style | null;
  intro: SpeechText | null;
  outro: SpeechText | null;
};

export const getTemplate = (): Promise<VideoTemplate | null> => api<VideoTemplate | null>("/template");

export const saveTemplate = (t: Partial<VideoTemplate>): Promise<VideoTemplate> =>
  api<VideoTemplate>("/template", { method: "PUT", body: t });
