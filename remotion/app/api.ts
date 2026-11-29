// Lớp dữ liệu cho app cấu hình.
// - timeline.json / input.json: đọc thật từ public/ (đã sync bằng scripts/sync-public.js)
// - Danh sách project / asset, chạy build: đang MOCK — bước sau thay bằng API server Python.
import { Timeline } from "../src/types";

export type PostInput = { author: string; text: string; likes?: number };
export type ThreadInput = { source_url: string; post: PostInput; comments: PostInput[] };

export type AssetLists = {
  bg: string[];
  music: string[];
  meme: string[];
  sfx: string[];
};

const MOCK_PROJECTS = ["video_001"];
const MOCK_ASSETS: AssetLists = {
  bg: ["assets/bg/dark_loop.mp4"],
  music: [],
  meme: [],
  sfx: ["assets/sfx/pop.mp3"],
};

export async function listProjects(): Promise<string[]> {
  return MOCK_PROJECTS;
}

export async function listAssets(): Promise<AssetLists> {
  return MOCK_ASSETS;
}

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(path);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function loadTimeline(project: string): Promise<Timeline | null> {
  return getJson<Timeline>(`/projects/${project}/timeline.json`);
}

export function loadInput(project: string): Promise<ThreadInput | null> {
  return getJson<ThreadInput>(`/projects/${project}/input.json`);
}

export type Action = "build" | "render";

/** Chưa nối backend — chỉ trả thông báo */
export async function runAction(action: Action, project: string): Promise<string> {
  return `"${action}" cho ${project} chưa nối backend.`;
}
