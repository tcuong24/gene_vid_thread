// Ảnh chat: tạo project trống, tải ảnh (job `ocr`), sửa bong bóng, OCR lại, đổi ảnh, xoá (xem pipeline/server/routes/chats.py).
import type { Timeline } from "../../src/types";
import { ApiError, api } from "./client";
import type { ChatsFile, JobInfo, ProjectInfo } from "./types";

const pp = (project: string) => `/projects/${encodeURIComponent(project)}`;

export const createProject = (name: string): Promise<ProjectInfo> =>
  api<ProjectInfo>("/projects", { method: "POST", body: { name } });

export const getChats = (project: string): Promise<ChatsFile> => api<ChatsFile>(`${pp(project)}/chats`);

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** Đuôi ảnh theo MIME / tên file; không phải png/jpg/webp → null */
export function imageExt(file: File): string | null {
  const byName = /\.(png|jpe?g|webp)$/i.exec(file.name)?.[1]?.toLowerCase();
  return EXT[file.type] ?? (byName ? (byName === "jpeg" ? "jpg" : byName) : null);
}

/** Gửi bytes ảnh thô (không multipart) — server đọc Content-Length */
async function sendImage(url: string, file: File): Promise<JobInfo & { chat_id?: string }> {
  const ext = imageExt(file);
  if (!ext) throw new ApiError("Chỉ nhận ảnh png, jpg, webp");
  let res: Response;
  try {
    res = await fetch(`/api${url}${url.includes("?") ? "&" : "?"}ext=${ext}`, { method: "POST", body: file });
  } catch {
    throw new ApiError("Không kết nối được API — chạy `node run.js` rồi thử lại.");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(`${res.status} ${res.statusText}`, res.status);
  }
  if (!res.ok) throw new ApiError((data as { error?: string } | null)?.error ?? `${res.status}`, res.status);
  return data as JobInfo & { chat_id?: string };
}

/** Thêm ảnh chat → job `ocr`; after = "start" | "end" | "seg_NN" | "text_NN" | "img_NN" | "chat<k>" (chèn sau đó) */
export const uploadChat = (project: string, file: File, after = "end") =>
  sendImage(`${pp(project)}/chats?after=${encodeURIComponent(after)}`, file);

/** "Đọc từng tin nhắn" cho ảnh đã có trong project (`projects/<p>/images/...`) → job `ocr` */
export const chatFromImage = (project: string, file: string, after = "end"): Promise<JobInfo & { chat_id?: string }> =>
  api<JobInfo & { chat_id?: string }>(
    `${pp(project)}/chats?after=${encodeURIComponent(after)}&from=${encodeURIComponent(file)}`, { method: "POST" });

/** Ảnh từ máy cho khối ảnh → `projects/<p>/images/up_<n>.<ext>`; khối chỉ vào timeline khi lưu `layout` */
export const uploadProjectImage = async (project: string, file: File) =>
  (await sendImage(`${pp(project)}/images`, file)) as unknown as { file: string; width: number; height: number };

/** Đổi ảnh cùng id (ảnh cũ vào thùng rác) rồi OCR lại, giữ id tin */
export const replaceChatImage = (project: string, chatId: string, file: File) =>
  sendImage(`${pp(project)}/chats/${encodeURIComponent(chatId)}/image`, file);

export type ChatPut = {
  after?: string;
  voice_left?: string | null;
  voice_right?: string | null;
  bubbles?: { n: number; side?: "L" | "R"; skip?: boolean; merge_up?: boolean }[];
};
export type ChatPutResult = { chats: ChatsFile; timeline: Timeline; stale: string[]; warnings: string[] };

/** Sửa ảnh (body rỗng = chỉ dựng lại đoạn chat, vd. sau khi đổi "Giữ thanh tên") */
export const putChat = (project: string, chatId: string, body: ChatPut): Promise<ChatPutResult> =>
  api<ChatPutResult>(`${pp(project)}/chats/${encodeURIComponent(chatId)}`, { method: "PUT", body });

export const redoChat = (project: string, chatId: string): Promise<JobInfo> =>
  api<JobInfo>(`${pp(project)}/chats/${encodeURIComponent(chatId)}/ocr`, { method: "POST" });

export const deleteChat = (project: string, chatId: string): Promise<{ trashed: string; warning: string | null }> =>
  api<{ trashed: string; warning: string | null }>(`${pp(project)}/chats/${encodeURIComponent(chatId)}`, { method: "DELETE" });
