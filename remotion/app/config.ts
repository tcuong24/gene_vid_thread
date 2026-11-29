/** Cấu hình form — khớp tham số CLI của pipeline/build.py */
export type BuildConfig = {
  project: string;
  url: string;
  manual: boolean;
  maxComments: number;
  state: string;
  postVoice: string;
  commentVoice: string;
  gap: number;
  /** Các trường dưới chỉ áp vào timeline (preview), build.py chưa có tham số */
  bg: string;
  music: string;
  musicVolume: number;
};

export const DEFAULTS = {
  maxComments: 6,
  state: "data/threads_state.json",
  postVoice: "vi-VN-HoaiMyNeural",
  commentVoice: "vi-VN-NamMinhNeural",
  gap: 0.4,
  musicVolume: 0.4,
} as const;

export const VOICES = ["vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"];

export function initialConfig(project: string): BuildConfig {
  return {
    project,
    url: "",
    manual: true,
    maxComments: DEFAULTS.maxComments,
    state: DEFAULTS.state,
    postVoice: DEFAULTS.postVoice,
    commentVoice: DEFAULTS.commentVoice,
    gap: DEFAULTS.gap,
    bg: "",
    music: "",
    musicVolume: DEFAULTS.musicVolume,
  };
}

/** Ghép lệnh CLI tương ứng — chỉ thêm tham số khác mặc định */
export function buildCommand(c: BuildConfig): string {
  const url = c.manual ? "manual://local" : c.url.trim() || "<url>";
  const parts = ["python pipeline/build.py", JSON.stringify(url), c.project || "<project>"];
  if (c.manual) parts.push("--manual");
  if (c.maxComments !== DEFAULTS.maxComments) parts.push(`--max-comments ${c.maxComments}`);
  if (c.state.trim() && c.state !== DEFAULTS.state) parts.push(`--state ${JSON.stringify(c.state)}`);
  if (c.postVoice !== DEFAULTS.postVoice) parts.push(`--post-voice ${c.postVoice}`);
  if (c.commentVoice !== DEFAULTS.commentVoice) parts.push(`--comment-voice ${c.commentVoice}`);
  if (c.gap !== DEFAULTS.gap) parts.push(`--gap ${c.gap}`);
  return parts.join(" ");
}

export function renderCommand(project: string): string {
  return `npx remotion render src/index.ts ThreadsVideo ../projects/${project}/render/out.mp4`;
}
