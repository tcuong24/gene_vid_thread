// Quản lý asset (pipeline/server/routes/assetlib.py): danh sách, tải lên, chuyển thư mục, đổi tên, xoá vào thùng rác.
import { api, ApiError } from "./client";
import type { FolderInfo } from "./tiktok";

export type AssetKind = "bg" | "meme" | "music" | "sfx";

export type LibraryAsset = {
  path: string; // vd. assets/bg/tiktok/<id>.mp4
  kind: AssetKind;
  size: number; // byte
  dur: number | null; // giây (null = không đọc được / ảnh)
  used: string[]; // tên dự án đang dùng (timeline.json)
  added: string; // yyyy-mm-dd (ngày sửa file)
};

export type Library = { items: LibraryAsset[]; folders: FolderInfo[] };

export type BatchError = { path: string; error: string };

export const listLibrary = (): Promise<Library> => api<Library>("/asset-library");

export const moveAssets = (paths: string[], toDir: string) =>
  api<{ moved: { from: string; to: string }[]; errors: BatchError[]; sync_error: string }>("/asset-library/move", {
    method: "POST",
    body: { paths, to_dir: toDir },
  });

export const renameAsset = (path: string, name: string) =>
  api<{ path: string; sync_error: string }>("/asset-library/rename", { method: "POST", body: { path, name } });

export const deleteAssets = (paths: string[]) =>
  api<{ deleted: string[]; errors: BatchError[]; trash: string; trash_ids: string[]; sync_error: string }>("/asset-library/delete", {
    method: "POST",
    body: { paths },
  });

/** Tải một file lên `path` (assets/<loại>/<thư mục>/<tên>); body là bytes thô của file. `onProgress` nhận 0–100 */
export function uploadAsset(
  path: string,
  file: File,
  onProgress?: (pct: number) => void,
): Promise<{ path: string; size: number; sync_error: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/asset-library/upload?path=${encodeURIComponent(path)}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.min(99, Math.round((e.loaded * 100) / e.total)));
    xhr.onerror = () => reject(new ApiError("Không kết nối được API — kiểm tra `python -m pipeline.server`."));
    xhr.onload = () => {
      let data: { error?: string; path?: string; size?: number; sync_error?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data) {
        onProgress?.(100);
        resolve(data as { path: string; size: number; sync_error: string });
      } else {
        reject(new ApiError(data?.error ?? `${xhr.status} ${xhr.statusText}`, xhr.status));
      }
    };
    xhr.send(file);
  });
}

export type TrashItem = { id: string; path: string; kind: AssetKind; size: number; deleted: string; exists: boolean };

export const listTrash = (): Promise<{ items: TrashItem[] }> => api<{ items: TrashItem[] }>("/asset-library/trash");

export const restoreTrash = (ids: string[]) =>
  api<{ restored: string[]; errors: BatchError[]; sync_error: string }>("/asset-library/trash/restore", { method: "POST", body: { ids } });

/** Xoá hẳn khỏi thùng rác — không khôi phục được */
export const purgeTrash = (ids: string[]) =>
  api<{ purged: string[]; errors: BatchError[] }>("/asset-library/trash/purge", { method: "POST", body: { ids } });

export type DuplicateItem = { path: string; kind: AssetKind; used: string[]; added: string };
export type DuplicateGroup = { size: number; items: DuplicateItem[] };

/** Nhóm asset trùng nội dung (cùng sha256); `reclaimable` = dung lượng giải phóng nếu giữ một bản mỗi nhóm */
export const listDuplicates = (): Promise<{ groups: DuplicateGroup[]; reclaimable: number }> =>
  api<{ groups: DuplicateGroup[]; reclaimable: number }>("/asset-library/duplicates");
