// Danh mục bài (gán tay, không LLM).
import { api } from "./client";
import type { Category } from "./types";

export const listCategories = (): Promise<Category[]> => api<Category[]>("/categories");

export const createCategory = (slug: string, name: string): Promise<Category> =>
  api<Category>("/categories", { method: "POST", body: { slug, name } });

/** "Tâm sự" → "tam-su" (bỏ dấu tiếng Việt) */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}
