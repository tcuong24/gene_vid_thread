// Bài trong kho (Kho bài / Chi tiết bài).
import { api, qs } from "./client";
import type { JobInfo, Pick, PostDetail, PostList, PostStatus } from "./types";

export type PostQuery = {
  q?: string;
  status?: "all" | PostStatus;
  min_likes?: number;
  period?: "all" | "today" | "7d" | "30d";
  sort?: "newest" | "likes" | "comments";
  category?: string; // "all" | "none" | slug
  page?: number;
  page_size?: number;
  hidden?: boolean;
};

export const listPosts = (q: PostQuery): Promise<PostList> =>
  api<PostList>(`/posts${qs({ ...q, hidden: q.hidden ? 1 : undefined })}`);

export const getPost = (id: number): Promise<PostDetail> => api<PostDetail>(`/posts/${id}`);

/** category: slug | "none" (bỏ phân loại); hidden: ẩn khỏi kho */
export const updatePost = (id: number, patch: { category?: string | null; hidden?: boolean }): Promise<PostDetail> =>
  api<PostDetail>(`/posts/${id}`, { method: "PUT", body: patch });

/** Chọn / loại comment bằng tay (comment không gửi giữ nguyên); build sau dùng lựa chọn này */
export const setPicks = (
  id: number,
  body: { picks: { id: number; pick: Pick | null; rank?: number | null }[]; fill?: boolean },
): Promise<PostDetail> => api<PostDetail>(`/posts/${id}/picks`, { method: "PUT", body });

/** Loại / lấy lại một phần tự nối của chuỗi bài; build lại mới áp dụng */
export const setPartExcluded = (id: number, idx: number, excluded: boolean): Promise<{ ok: true }> =>
  api<{ ok: true }>(`/posts/${id}/parts/${idx}`, { method: "PUT", body: { excluded } });

export type ManualPostInput = {
  author: string;
  text: string;
  likes: number;
  url?: string;
  comments: { author: string; text: string; likes: number }[];
};

export const createManualPost = (body: ManualPostInput): Promise<PostDetail> =>
  api<PostDetail>("/posts/manual", { method: "POST", body });

/** "Tạo video từ bài này": build.py --post <id> vào project → job build (log SSE) */
/** `draft`: chỉ lọc comment + dựng khung timeline, chưa tạo giọng (tạo ở màn Cấu hình video) */
export const startPostVideo = (id: number, project: string, opts: { draft?: boolean } = {}): Promise<JobInfo> =>
  api<JobInfo>(`/posts/${id}/video`, { method: "POST", body: { project, ...opts } });

/** "@a | 120 | nội dung" mỗi dòng → comment; dòng sai định dạng → lỗi kèm số dòng */
export function parseManualComments(raw: string): ManualPostInput["comments"] {
  return raw
    .split(/\r?\n/)
    .map((line, i) => ({ line: line.trim(), i }))
    .filter(({ line }) => line)
    .map(({ line, i }) => {
      const parts = line.split("|").map((p) => p.trim());
      const likes = Number(parts[1]);
      if (parts.length < 3 || !parts[0] || !Number.isFinite(likes) || !parts.slice(2).join("|")) {
        throw new Error(`Dòng ${i + 1} sai định dạng: "@tác_giả | like | nội dung"`);
      }
      return { author: parts[0].replace(/^@/, ""), likes: Math.max(0, Math.round(likes)), text: parts.slice(2).join("|") };
    });
}
