// Cho script kiểm tra (node --experimental-strip-types --import ./scripts/ts-resolve.mjs …) nạp src/*.ts có import
// không đuôi như "./types" (cách viết của Remotion/Vite): thử thêm ".ts" khi không tìm thấy.
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) {
    if (spec.startsWith(".") && !/\\.[cm]?[jt]sx?$/.test(spec)) return next(spec + ".ts", ctx);
    throw e;
  }
}`));
