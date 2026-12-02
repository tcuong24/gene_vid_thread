import React, { useState } from "react";
import { addAccount, checkAccount, loginAccount, removeAccount, setAccountEnabled } from "../../api/accounts";
import type { Account, AccountStatus } from "../../api/types";
import { useJob } from "../../hooks/useJob";
import { ErrorBox, StatusDot, Switch, Tone, fmtAgo } from "../../ui";

const STATUS: Record<AccountStatus, { label: string; tone: Tone }> = {
  ok: { label: "Còn hạn", tone: "ok" },
  new: { label: "Chưa đăng nhập", tone: "off" },
  expired: { label: "Session hết hạn", tone: "bad" },
  blocked: { label: "Bị chặn tạm", tone: "warn" },
};

export const AccountsPanel: React.FC<{
  accounts: Account[] | null;
  error: string;
  reload: () => Promise<void>;
}> = ({ accounts, error, reload }) => {
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(""); // handle đang kiểm tra / xoá
  const [notice, setNotice] = useState("");
  // Log đăng nhập (job mở Chrome trên máy chạy server)
  const login = useJob(() => void reload());

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    setNotice("");
    try {
      await fn();
      if (ok) setNotice(ok);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy("");
      await reload();
    }
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const h = handle.trim();
    if (!h) return;
    void act("+", async () => {
      const a = await addAccount(h);
      setHandle("");
      setNotice(`Đã thêm @${a.handle} — bấm Đăng nhập.`);
    });
  };

  const startLogin = (a: Account) =>
    void act(a.handle, async () => {
      login.follow(await loginAccount(a.handle));
    });

  return (
    <section className="card">
      <div className="card-head">
        <h2>Tài khoản cào</h2>
        <span className="muted small">{accounts ? `${accounts.length} tài khoản` : ""}</span>
      </div>
      {error && <ErrorBox message={error} onRetry={() => void reload()} />}
      <ul className="list">
        {accounts?.map((a) => {
          const st = STATUS[a.status];
          const running = a.job?.status === "running" || busy === a.handle;
          return (
            <li key={a.id} className="row-acc">
              <Switch on={a.enabled} label={`Dùng @${a.handle} khi xoay vòng`}
                onChange={(on) => void act(a.handle, () => setAccountEnabled(a.handle, on))} />
              <div className="col">
                <span className="strong">@{a.handle}</span>
                <span className="sub" title={a.last_error ?? undefined}>
                  <StatusDot tone={st.tone}>{st.label}</StatusDot>
                  {a.last_used_at && <span className="nowrap">· dùng {fmtAgo(a.last_used_at)}</span>}
                </span>
              </div>
              <div className="btn-row">
                {a.status === "ok" ? (
                  <button type="button" className="pill sm" disabled={running}
                    onClick={() => void act(a.handle, () => checkAccount(a.handle), `Đã kiểm tra @${a.handle}.`)}>
                    {busy === a.handle ? "Đang kiểm tra…" : "Kiểm tra"}
                  </button>
                ) : (
                  <button type="button" className="pill sm outline" disabled={running} onClick={() => startLogin(a)}>
                    {a.job?.kind === "login" && a.job.status === "running" ? "Đang chờ đăng nhập…" : "Đăng nhập"}
                  </button>
                )}
                <button type="button" className="icon" aria-label={`Xoá @${a.handle}`} title="Xoá tài khoản + session" disabled={running}
                  onClick={() => {
                    if (window.confirm(`Xoá @${a.handle} và file session của nó?`)) {
                      void act(a.handle, () => removeAccount(a.handle), `Đã xoá @${a.handle}.`);
                    }
                  }}>
                  ×
                </button>
              </div>
            </li>
          );
        })}
        {accounts?.length === 0 && <li className="row-acc muted">Chưa có tài khoản — thêm username bên dưới.</li>}
      </ul>
      <form className="row-add" onSubmit={add}>
        <label htmlFor="acc-new" className="sr-only">Username Threads</label>
        <input id="acc-new" placeholder="username Threads" value={handle}
          onChange={(e) => setHandle(e.target.value)} autoComplete="off" />
        <button type="submit" className="pill" disabled={!handle.trim() || busy === "+"}>+ Thêm</button>
      </form>
      {(login.lines.length > 0 || notice) && (
        <div className="pad-x">
          {notice && <p className="muted small" role="status">{notice}</p>}
          {login.lines.length > 0 && (
            <ol className="log" aria-label="Log đăng nhập">
              {login.lines.slice(-4).map((l, i) => (<li key={i}>{l}</li>))}
            </ol>
          )}
        </div>
      )}
      <p className="hint">
        Chỉ cần username, không cần mật khẩu. Đăng nhập mở Chrome trên máy chạy server — tự gõ mật khẩu trong cửa sổ đó, app chỉ lưu cookie phiên vào data/sessions/.
      </p>
    </section>
  );
};
