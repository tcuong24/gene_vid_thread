import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  activeTikTok,
  downloadTikTok,
  getTikTokRun,
  getTikTokStatus,
  loginTikTok,
  logoutTikTok,
} from "../api/tiktok";
import type { TikTokLayer, TikTokRow, TikTokRowStatus } from "../api/tiktok";
import { FolderModal } from "../components/FolderModal";
import { useJob } from "../hooks/useJob";
import { ErrorBox, Field, StatusDot, Switch, Tone } from "../ui";

/**
 * Màn "Tải TikTok": đăng nhập Chrome rồi tải video theo link vào assets/.
 * Backend: pipeline/tiktok (job + log SSE); kết quả từng link đọc từ GET /api/tiktok/run.
 */

type AudioKind = "" | "music" | "sfx";

const LAYER_LABEL: Record<TikTokLayer, string> = {
  cdn: "Lớp 1 · link MP4 trong trang",
  page: "Lớp 2 · <video> trong trang",
  ytdlp: "Lớp 3 · yt-dlp",
};

const STATUS: Record<TikTokRowStatus, { label: string; tone: Tone }> = {
  waiting: { label: "Chờ tải", tone: "off" },
  downloading: { label: "Đang tải", tone: "run" },
  done: { label: "Hoàn thành", tone: "ok" },
  failed: { label: "Lỗi", tone: "bad" },
};

const DEFAULT_DIR = "assets/bg/tiktok";

const TIKTOK_LINK = /^https?:\/\/((www|m|vm|vt)\.)?tiktok\.com\/\S+$/i;
const POLL_MS = 1000;

export const TikTok: React.FC = () => {
  const [connected, setConnected] = useState(false);
  const [username, setUsername] = useState("");
  const [apiError, setApiError] = useState("");
  const [notice, setNotice] = useState("");

  const [linkText, setLinkText] = useState("");
  const [folder, setFolder] = useState(DEFAULT_DIR);
  const [pickingFolder, setPickingFolder] = useState(false);
  const [audio, setAudio] = useState<AudioKind>("");
  const [headless, setHeadless] = useState(true);

  const [rows, setRows] = useState<TikTokRow[]>([]);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await getTikTokStatus();
      setConnected(s.connected);
      setUsername(s.username);
      setApiError("");
    } catch (e) {
      setApiError((e as Error).message);
    }
  }, []);

  const refreshRun = useCallback(async () => {
    try {
      setRows((await getTikTokRun()).rows);
    } catch {
      // lỗi mạng tạm thời: giữ bảng cũ, lần hỏi sau cập nhật lại
    }
  }, []);

  const run = useJob(() => {
    void refreshStatus(); // đăng nhập xong → có tên tài khoản; tải xong → session có thể được gia hạn
    void refreshRun();
  });
  const running = run.running;
  const kind = run.job?.kind;
  const downloading = running && kind === "tiktok";
  const loggingIn = running && kind === "tiktok_login";

  // Mở trang: trạng thái đăng nhập, kết quả lượt gần nhất, và theo dõi tiếp job đang chạy (nếu có)
  useEffect(() => {
    void refreshStatus();
    void refreshRun();
    activeTikTok().then((j) => j && run.follow(j), () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Đang tải → hỏi tiến độ từng link mỗi giây; đang đăng nhập → hỏi trạng thái mỗi 2 giây
  useEffect(() => {
    if (!downloading) return undefined;
    const t = setInterval(() => void refreshRun(), POLL_MS);
    return () => clearInterval(t);
  }, [downloading, refreshRun]);
  useEffect(() => {
    if (!loggingIn) return undefined;
    const t = setInterval(() => void refreshStatus(), 2000);
    return () => clearInterval(t);
  }, [loggingIn, refreshStatus]);

  // Tách link: mỗi dòng / khoảng trắng / dấu phẩy một link; link trùng chỉ giữ một
  const { valid, invalid } = useMemo(() => {
    const all = [...new Set(linkText.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
    return { valid: all.filter((l) => TIKTOK_LINK.test(l)), invalid: all.filter((l) => !TIKTOK_LINK.test(l)) };
  }, [linkText]);

  const folderOk = /^assets\/[^:]+$/.test(folder) && !folder.split("/").includes("..");
  const done = rows.filter((r) => r.status === "done").length;
  const failed = rows.filter((r) => r.status === "failed").length;
  const finished = done + failed;
  const pct = rows.length ? Math.round((finished / rows.length) * 100) : 0;

  const blocker = apiError
    ? "API chưa chạy"
    : !connected
      ? "Cần đăng nhập TikTok trước"
      : valid.length === 0
        ? "Chưa có link TikTok hợp lệ"
        : !folderOk
          ? "Thư mục lưu phải nằm trong assets/"
          : "";

  const login = async () => {
    setNotice("");
    try {
      run.follow(await loginTikTok());
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const logout = async () => {
    setNotice("");
    try {
      const s = await logoutTikTok();
      setConnected(s.connected);
      setUsername(s.username);
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const start = async () => {
    setNotice("");
    try {
      run.follow(await downloadTikTok({ urls: valid, dest: folder, audio, headless }));
      await refreshRun(); // server đã ghi sẵn bảng "Chờ tải"
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  const showRun = rows.length > 0 || run.lines.length > 0;

  return (
    <div className="screen scrape tiktok">
      <aside className="col-side">
        <section className="card pad">
          <div className="card-head bare">
            <h2>Tài khoản TikTok</h2>
            <div className="grow" />
            <StatusDot tone={connected ? "ok" : "off"}>{connected ? "Đã đăng nhập" : "Chưa đăng nhập"}</StatusDot>
          </div>
          {apiError && <ErrorBox message={apiError} onRetry={() => void refreshStatus()} />}
          <p className="muted small">
            TikTok chặn khách (CAPTCHA, link tải 403), nên cần Chrome đã đăng nhập. Nên dùng tài khoản phụ.
          </p>
          {connected ? (
            <>
              <div className="row-acc tt-acc">
                <span className="avatar">{(username || "T").slice(0, 1).toUpperCase()}</span>
                <div className="col">
                  <span className="strong">{username ? `@${username}` : "Đã đăng nhập"}</span>
                  <span className="sub">Phiên lưu trong data/, không commit</span>
                </div>
              </div>
              <button type="button" className="danger-outline" disabled={running} onClick={() => void logout()}
                title={running ? "Dừng việc đang chạy trước khi đăng xuất" : undefined}>
                Đăng xuất TikTok
              </button>
            </>
          ) : (
            <>
              <button type="button" className="primary block" disabled={running || Boolean(apiError)} onClick={() => void login()}>
                {loggingIn ? "Đang chờ đăng nhập…" : "Mở Chrome để đăng nhập TikTok"}
              </button>
              {loggingIn && (
                <p className="muted small">Đăng nhập trong cửa sổ Chrome vừa mở (tối đa 5 phút). Xong cửa sổ tự đóng.</p>
              )}
            </>
          )}
        </section>

        {showRun && (
          <section className="card pad">
            <div className="card-head bare">
              <h2>{downloading ? "Đang tải" : loggingIn ? "Đăng nhập" : "Lượt gần nhất"}</h2>
              <div className="grow" />
              {rows.length > 0 && <span className="muted small">{done}/{rows.length} xong{failed ? ` · ${failed} lỗi` : ""}</span>}
            </div>
            {rows.length > 0 && (
              <div className="progress" role="progressbar" aria-label="Tiến độ tải" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div style={{ width: `${downloading ? Math.max(pct, 4) : pct}%` }} />
              </div>
            )}
            <ol className="log" aria-live="polite">
              {run.lines.slice(-8).map((l, i, arr) => (
                <li key={i} className={running && i === arr.length - 1 ? "current" : ""}>{l}</li>
              ))}
              {run.lines.length === 0 && <li className="muted">Chưa có log (lượt tải trước khi mở trang này).</li>}
            </ol>
            <button type="button" className="danger-outline" disabled={!running} onClick={() => void run.cancel()}>
              {running ? "Dừng" : run.status === "cancelled" ? "Đã dừng" : run.status === "failed" ? "Đã kết thúc (có lỗi)" : run.status === "ok" ? "Đã xong" : "Không có lượt đang chạy"}
            </button>
          </section>
        )}
      </aside>

      <section className="col-main">
        <form className="card" onSubmit={(e) => { e.preventDefault(); if (!blocker && !running) void start(); }}>
          <div className="card-head wrap">
            <h2>Tải video từ link TikTok</h2>
            <span className="muted small">Video tải về dùng làm nền / clip chèn cho video Threads.</span>
          </div>

          <fieldset>
            <legend>Link video</legend>
            <Field label="Dán link (mỗi dòng một link)" id="tt-ln" wide>
              <textarea id="tt-ln" rows={5} disabled={running}
                placeholder={"https://www.tiktok.com/@user/video/7400000000000000000\nhttps://vt.tiktok.com/ZSxxxxxx/"}
                value={linkText} onChange={(e) => setLinkText(e.target.value)} />
            </Field>
            <p className="muted small">
              {valid.length > 0 || invalid.length > 0
                ? `${valid.length} link hợp lệ${invalid.length ? ` · ${invalid.length} link sai (không phải tiktok.com) sẽ bị bỏ` : ""}.`
                : "Nhận cả link rút gọn vm.tiktok.com / vt.tiktok.com. Link trùng chỉ tải một lần. Tối đa 100 link một lượt."}
            </p>
            {invalid.length > 0 && (
              <ul className="tt-invalid">
                {invalid.slice(0, 3).map((l) => (<li key={l} className="small">{l}</li>))}
                {invalid.length > 3 && <li className="small">… và {invalid.length - 3} link nữa</li>}
              </ul>
            )}
          </fieldset>

          <fieldset>
            <legend>Nơi lưu</legend>
            <Field label="Lưu vào thư mục" id="tt-f">
              <div className="folder-pick">
                <input id="tt-f" value={folder} readOnly disabled={running} title="Nhấn để chọn / thêm / sửa thư mục"
                  onClick={() => !running && setPickingFolder(true)} />
                <button type="button" className="pill" disabled={running} onClick={() => setPickingFolder(true)}>Chọn / quản lý…</button>
              </div>
            </Field>
            <label className="check">
              <input type="checkbox" checked={audio !== ""} disabled={running} onChange={(e) => setAudio(e.target.checked ? "music" : "")} />
              <span>Tách âm thanh ra file .mp3 (cần ffmpeg)</span>
            </label>
            {audio !== "" && (
              <Field label="Lưu âm thanh vào" id="tt-a">
                <select id="tt-a" value={audio} disabled={running} onChange={(e) => setAudio(e.target.value as AudioKind)}>
                  <option value="music">assets/music/tiktok — nhạc nền</option>
                  <option value="sfx">assets/sfx/tiktok — hiệu ứng (SFX)</option>
                </select>
              </Field>
            )}
            <div className="row-inline">
              <Switch on={headless} label="Chạy ẩn Chrome" onChange={(v) => !running && setHeadless(v)} />
              <span className="strong">Chạy ẩn Chrome (headless)</span>
              <span className="muted">{headless ? "Không mở cửa sổ." : "Hiện cửa sổ để theo dõi / gỡ lỗi."}</span>
            </div>
            <p className="muted small">Tải xong tự chạy sync-public để Remotion thấy file mới. Video cùng ID sẽ được ghi đè.</p>
          </fieldset>

          {pickingFolder && (
            <FolderModal current={folder} onClose={() => setPickingFolder(false)}
              onPick={(p) => { setFolder(p); setPickingFolder(false); }} />
          )}

          <div className="form-foot">
            <span className="muted small" role="status">{notice || blocker}</span>
            <div className="grow" />
            <button type="submit" className="primary tall" disabled={Boolean(blocker) || running}>
              {downloading ? "Đang tải…" : valid.length > 1 ? `Tải ${valid.length} video` : "Bắt đầu tải"}
            </button>
          </div>
        </form>

        <section className="card">
          <div className="card-head wrap">
            <h2>Kết quả</h2>
            {rows.length > 0 && <span className="tag">Đã tải {done} / {rows.length}</span>}
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>Video</th>
                  <th>Caption</th>
                  <th>Cách tải</th>
                  <th>File</th>
                  <th>Âm thanh</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.url}>
                    <td className="num muted">{i + 1}</td>
                    <td>
                      <div className="strong">{r.author ? `@${r.author}` : "—"}</div>
                      <a className="muted small tabular" href={r.url} target="_blank" rel="noreferrer">{r.id || r.url.replace(/^https?:\/\/(www\.)?/, "")}</a>
                    </td>
                    <td>{r.caption ? <span className="clamp">{r.caption}</span> : <span className="muted">—</span>}</td>
                    <td className="nowrap">{r.layer ? <span className="tag">{LAYER_LABEL[r.layer]}</span> : <span className="muted">—</span>}</td>
                    <td className="small">{r.file ? <><code>{r.file}</code> <a href={`#/assets?folder=${encodeURIComponent(r.file.split("/").slice(0, -1).join("/"))}&select=${encodeURIComponent(r.file)}`}>Mở trong Tài nguyên</a></> : <span className="muted">—</span>}</td>
                    <td className="small">
                      {r.audio ? <><code>{r.audio}</code> <a href={`#/assets?folder=${encodeURIComponent(r.audio.split("/").slice(0, -1).join("/"))}&select=${encodeURIComponent(r.audio)}`}>Mở</a></> : r.audio_error ? <span className="tt-err">{r.audio_error}</span> : <span className="muted">—</span>}
                    </td>
                    <td className="nowrap" title={r.error || undefined}>
                      <StatusDot tone={STATUS[r.status].tone}>
                        {STATUS[r.status].label}{r.status === "downloading" ? ` ${r.percent}%` : ""}
                      </StatusDot>
                      {r.status === "failed" && r.error && <div className="muted small tt-err">{r.error}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="empty">Chưa tải video nào. Đăng nhập, dán link rồi bấm “Bắt đầu tải”.</p>}
          </div>
        </section>
      </section>
    </div>
  );
};
