import React from "react";
import { AssetLists, ThreadInput } from "../api";
import { BuildConfig, VOICES } from "../config";

type Props = {
  config: BuildConfig;
  update: (patch: Partial<BuildConfig>) => void;
  assets: AssetLists;
  input: ThreadInput | null;
};

const fileName = (p: string) => p.split("/").pop() ?? p;

const Chips: React.FC<{ title: string; items: string[] }> = ({ title, items }) => (
  <div>
    <h4>
      {title} <span className="count">({items.length})</span>
    </h4>
    <ul className="chips">
      {items.length === 0 ? (
        <li className="empty">Chưa có file</li>
      ) : (
        items.map((f) => (
          <li key={f} title={f}>
            {fileName(f)}
          </li>
        ))
      )}
    </ul>
  </div>
);

export const ConfigForm: React.FC<Props> = ({ config, update, assets, input }) => {
  // Giữ giá trị hiện tại trong select dù không có trong danh sách asset
  const bgOptions = config.bg && !assets.bg.includes(config.bg) ? [config.bg, ...assets.bg] : assets.bg;
  const musicOptions =
    config.music && !assets.music.includes(config.music) ? [config.music, ...assets.music] : assets.music;

  return (
    <section className="config">
      <fieldset className="card">
        <legend>1. Nguồn bài viết</legend>
        <div className="field">
          <label htmlFor="url">URL Threads</label>
          <input
            id="url"
            type="url"
            placeholder="https://www.threads.net/@user/post/XXXX"
            value={config.url}
            disabled={config.manual}
            onChange={(e) => update({ url: e.target.value })}
          />
        </div>
        <div className="row">
          <label className="check">
            <input
              type="checkbox"
              checked={config.manual}
              onChange={(e) => update({ manual: e.target.checked })}
            />
            Dùng <code>input.json</code> có sẵn (--manual)
          </label>
        </div>
        <div className="row two">
          <div className="field">
            <label htmlFor="max-comments">Số comment tối đa</label>
            <input
              id="max-comments"
              type="number"
              min={0}
              max={50}
              value={config.maxComments}
              onChange={(e) => update({ maxComments: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label htmlFor="state">File session</label>
            <input
              id="state"
              type="text"
              value={config.state}
              onChange={(e) => update({ state: e.target.value })}
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="card">
        <legend>2. Giọng đọc</legend>
        <div className="row two">
          <div className="field">
            <label htmlFor="post-voice">Giọng post</label>
            <select
              id="post-voice"
              value={config.postVoice}
              onChange={(e) => update({ postVoice: e.target.value })}
            >
              {VOICES.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="comment-voice">Giọng comment</label>
            <select
              id="comment-voice"
              value={config.commentVoice}
              onChange={(e) => update({ commentVoice: e.target.value })}
            >
              {VOICES.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="gap">Khoảng nghỉ giữa đoạn: {config.gap.toFixed(1)}s</label>
          <input
            id="gap"
            type="range"
            min={0}
            max={2}
            step={0.1}
            value={config.gap}
            onChange={(e) => update({ gap: Number(e.target.value) })}
          />
        </div>
      </fieldset>

      <fieldset className="card">
        <legend>3. Asset</legend>
        <div className="row two">
          <div className="field">
            <label htmlFor="bg">Video nền</label>
            <select id="bg" value={config.bg} onChange={(e) => update({ bg: e.target.value })}>
              <option value="">(không dùng)</option>
              {bgOptions.map((f) => (
                <option key={f} value={f}>
                  {fileName(f)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="music">Nhạc nền</label>
            <select id="music" value={config.music} onChange={(e) => update({ music: e.target.value })}>
              <option value="">(không dùng)</option>
              {musicOptions.map((f) => (
                <option key={f} value={f}>
                  {fileName(f)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="music-volume">Âm lượng nhạc: {config.musicVolume.toFixed(2)}</label>
          <input
            id="music-volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={config.musicVolume}
            disabled={!config.music}
            onChange={(e) => update({ musicVolume: Number(e.target.value) })}
          />
        </div>
        <div className="asset-lists">
          <Chips title="Meme" items={assets.meme} />
          <Chips title="SFX" items={assets.sfx} />
        </div>
      </fieldset>

      <fieldset className="card">
        <legend>4. Nội dung (input.json)</legend>
        {input ? (
          <div className="content-preview">
            <Bubble kind="post" item={input.post} />
            {input.comments.map((c, i) => (
              <Bubble key={i} kind="comment" item={c} />
            ))}
          </div>
        ) : (
          <p className="muted">Chưa có input.json cho project này.</p>
        )}
      </fieldset>
    </section>
  );
};

const Bubble: React.FC<{ kind: "post" | "comment"; item: ThreadInput["post"] }> = ({ kind, item }) => (
  <div className={`bubble ${kind}`}>
    <div className="meta">
      <span>@{item.author}</span>
      <span>♥ {item.likes ?? 0}</span>
    </div>
    <p>{item.text}</p>
  </div>
);
