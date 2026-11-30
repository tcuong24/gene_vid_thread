import React, { useState } from "react";
import { EVENTS, EventKey } from "../mock";
import { Field, Switch } from "../ui";

type Channel = "tg" | "dc";

export const Settings: React.FC = () => {
  const [on, setOn] = useState<Record<Channel, boolean>>({ tg: true, dc: false });
  const [ev, setEv] = useState<Record<EventKey, { tg: boolean; dc: boolean }>>(
    () => Object.fromEntries(EVENTS.map((e) => [e.key, { tg: e.tg, dc: e.dc }])) as Record<EventKey, { tg: boolean; dc: boolean }>,
  );
  const [hot, setHot] = useState(5000);
  const [combine, setCombine] = useState(true);
  const [notice, setNotice] = useState("");

  const setEvent = (key: EventKey, ch: Channel, v: boolean) =>
    setEv((prev) => ({ ...prev, [key]: { ...prev[key], [ch]: v } }));

  const test = (name: string) => setNotice(`Đã gửi tin thử tới ${name} — chưa nối backend, không gửi thật.`);

  return (
    <div className="screen settings">
      <div className="page-head">
        <h1>Thông báo</h1>
      </div>
      <p className="muted">Gửi tin qua bot khi job cào xong, gặp lỗi hoặc tài khoản cần đăng nhập lại — xem được trên điện thoại.</p>

      <div className="channels">
        <section className="card pad">
          <div className="card-head">
            <h2>Telegram</h2>
            <span className="status"><span className="dot" style={{ background: on.tg ? "#16a34a" : "#a3a3a3" }} />{on.tg ? "Đang bật" : "Đang tắt"}</span>
            <div className="grow" />
            <Switch on={on.tg} label="Bật Telegram" onChange={(v) => setOn((o) => ({ ...o, tg: v }))} />
          </div>
          <Field label="Bot token" id="tg1"><input id="tg1" type="password" placeholder="Lấy từ @BotFather" /></Field>
          <Field label="Chat ID" id="tg2"><input id="tg2" placeholder="ID cuộc trò chuyện / nhóm" /></Field>
          <p className="hint">Token lưu cục bộ trong data/, không commit.</p>
          <button type="button" className="pill" onClick={() => test("Telegram")}>Gửi tin thử</button>
        </section>

        <section className="card pad">
          <div className="card-head">
            <h2>Discord</h2>
            <span className="status"><span className="dot" style={{ background: on.dc ? "#16a34a" : "#a3a3a3" }} />{on.dc ? "Đang bật" : "Đang tắt"}</span>
            <div className="grow" />
            <Switch on={on.dc} label="Bật Discord" onChange={(v) => setOn((o) => ({ ...o, dc: v }))} />
          </div>
          <Field label="Webhook URL" id="dc1"><input id="dc1" type="password" placeholder="https://discord.com/api/webhooks/…" /></Field>
          <Field label="Tên hiển thị" id="dc2"><input id="dc2" placeholder="Threads Bot" /></Field>
          <p className="hint">Tạo webhook trong Cài đặt kênh › Tích hợp.</p>
          <button type="button" className="pill" onClick={() => test("Discord")}>Gửi tin thử</button>
        </section>
      </div>

      <section className="card">
        <h2 className="card-title">Báo khi nào</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Sự kiện</th><th className="center">Telegram</th><th className="center">Discord</th></tr>
            </thead>
            <tbody>
              {EVENTS.map((e) => (
                <tr key={e.key}>
                  <td><div className="strong">{e.name}</div><div className="muted small">{e.example}</div></td>
                  <td className="center">
                    <input type="checkbox" aria-label={`${e.name} qua Telegram`} checked={ev[e.key].tg} onChange={(x) => setEvent(e.key, "tg", x.target.checked)} />
                  </td>
                  <td className="center">
                    <input type="checkbox" aria-label={`${e.name} qua Discord`} checked={ev[e.key].dc} onChange={(x) => setEvent(e.key, "dc", x.target.checked)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="bulk">
          <Field label="Ngưỡng “bài hot” (like)" id="hot">
            <input id="hot" type="number" min={0} value={hot} onChange={(e) => setHot(Number(e.target.value))} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={combine} onChange={(e) => setCombine(e.target.checked)} />
            <span>Gộp thành 1 tin mỗi lượt chạy</span>
          </label>
          <div className="grow" />
          <span className="muted">{notice}</span>
          <button type="button" className="primary" onClick={() => setNotice("Đã lưu cài đặt trên trình duyệt — chưa nối backend.")}>Lưu cài đặt</button>
        </div>
      </section>

      <section className="card pad">
        <h2 className="card-title">Xem trước tin nhắn</h2>
        <div className="bubble">
          {`✅ Job “Feed sáng” xong — @tk_1
3 bài mới vào kho · 0 lỗi · [thời gian chạy]
• @tac_gia_1 — [n] like, [n] comment
• @tac_gia_2 — [n] like, [n] comment
Bài hot (≥ ${hot.toLocaleString("vi-VN")} like): [n]
Mở kho bài: [link app]`}
        </div>
      </section>
    </div>
  );
};
