import React, { useState } from "react";
import { Img, staticFile } from "remotion";
import { isMissingPath, warnMissing } from "./MissingAsset";

/** Avatar tròn của thẻ bài / comment. Thiếu ảnh, ảnh hỏng hoặc đang ẩn tên → hình người mặc định của Threads. */
export const CardAvatar: React.FC<{
  file?: string | null;
  size: number;
  bg: string;
  fg: string;
  /** ẩn tên tác giả thì không được lộ mặt */
  anonymize?: boolean;
}> = ({ file, size, bg, fg, anonymize }) => {
  const [broken, setBroken] = useState<string | null>(null); // nhớ theo file: đổi avatar thì thử lại
  const src = !anonymize && file && !isMissingPath(file) && broken !== file ? file : null;
  return (
    <div
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: "50%",
        background: bg,
        overflow: "hidden",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
    >
      {src ? (
        <Img
          src={staticFile(src)}
          onError={() => {
            warnMissing("avatar", src);
            setBroken(src);
          }}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ) : (
        <svg width={size * 0.82} height={size * 0.82} viewBox="0 0 24 24" fill={fg}>
          <circle cx="12" cy="8.5" r="4.6" />
          <path d="M2.5 24c0-5.6 4.3-9.4 9.5-9.4s9.5 3.8 9.5 9.4z" />
        </svg>
      )}
    </div>
  );
};
