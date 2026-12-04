import { useMemo, useState } from "react";
import { Modal, Button, ClipThumb } from "./ui.jsx";
import { Icon, PlatformLogo } from "./icons.jsx";
import {
  PLATFORMS, TIMEZONE, nextSlots, platformEnabled, platformReady, formatDateTime, toInputDate, toInputTime, relativeTime,
} from "../lib/api.js";

export default function ScheduleModal({ post, posts, accounts, slotSettings, onClose, onSchedule, onConnect }) {
  const suggestions = useMemo(() => {
    const [slot] = nextSlots(1, posts, slotSettings);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);
    const soon = new Date(Date.now() + 2 * 3_600_000);
    soon.setMinutes(Math.ceil(soon.getMinutes() / 15) * 15, 0, 0);
    return [
      slot && { key: "slot", label: "Next open slot", date: slot, icon: "zap" },
      { key: "tomorrow", label: "Tomorrow morning", date: tomorrow, icon: "sun" },
      { key: "soon", label: "In about 2 hours", date: soon, icon: "clock" },
    ].filter(Boolean);
  }, [posts, slotSettings]);

  const initial = suggestions[0].date;
  const [date, setDate] = useState(toInputDate(initial));
  const [time, setTime] = useState(toInputTime(initial));
  const [saving, setSaving] = useState(false);

  const chosen = new Date(`${date}T${time}`);
  const valid = !Number.isNaN(chosen.getTime()) && chosen.getTime() > Date.now() + 60_000;
  const live = (post.platforms || []).filter((key) => platformEnabled(accounts, key));
  const skipped = (post.platforms || []).filter((key) => !platformEnabled(accounts, key));
  const missing = live.filter((key) => !platformReady(accounts, key));
  const hasYouTube = live.includes("youtube");
  const hasLocal = live.some((key) => key !== "youtube");

  async function submit() {
    if (!valid || missing.length || !live.length) return;
    setSaving(true);
    await onSchedule(chosen);
    setSaving(false);
  }

  return (
    <Modal
      eyebrow="Schedule"
      title="When should this go live?"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon="send" loading={saving} disabled={!valid || missing.length > 0 || !live.length} onClick={submit}>
            {saving && hasYouTube ? "Uploading to YouTube…" : "Schedule post"}
          </Button>
        </>
      }
    >
      <div className="sched-clip">
        <ClipThumb src={post.clip_url} aspect={post.edit_settings?.aspect_ratio} className="sched-thumb" hoverPlay={false} />
        <div>
          <strong>{post.title}</strong>
          <span>{post.duration} · from {post.source}</span>
          <div className="sched-platforms">
            {live.map((key) => (
              <span key={key} className={`sched-platform ${platformReady(accounts, key) ? "ready" : "missing"}`}>
                <PlatformLogo platform={key} size={18} />
                {PLATFORMS[key]?.name}
                {platformReady(accounts, key) ? <Icon name="check" size={13} /> : <button onClick={() => onConnect(key)}>Connect</button>}
              </span>
            ))}
            {skipped.map((key) => (
              <span key={key} className="sched-platform skipped" title="Coming soon: skipped for now">
                <PlatformLogo platform={key} size={18} />
                {PLATFORMS[key]?.name}
                <small>Soon</small>
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="quick-picks">
        {suggestions.map((item) => {
          const active = toInputDate(item.date) === date && toInputTime(item.date) === time;
          return (
            <button key={item.key} className={`quick-pick ${active ? "active" : ""}`} onClick={() => { setDate(toInputDate(item.date)); setTime(toInputTime(item.date)); }}>
              <Icon name={item.icon} size={16} />
              <span><strong>{item.label}</strong><small>{formatDateTime(item.date)}</small></span>
            </button>
          );
        })}
      </div>

      <div className="field-row">
        <label className="field">
          <span>Date</span>
          <input type="date" value={date} min={toInputDate(new Date())} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label className="field">
          <span>Time</span>
          <input type="time" value={time} onChange={(event) => setTime(event.target.value)} />
        </label>
      </div>
      <div className={`sched-summary ${valid ? "" : "bad"}`}>
        <Icon name={valid ? "calendar" : "alert"} size={15} />
        {valid ? <>Goes live <strong>{formatDateTime(chosen)}</strong> ({relativeTime(chosen)}) · {TIMEZONE}</> : "Pick a time in the future."}
      </div>

      {!live.length && (
        <div className="note note-warn">
          <Icon name="info" size={16} />
          <span>This clip only targets {skipped.map((key) => PLATFORMS[key]?.name).join(" and ")}, which are coming soon. Edit the video again for YouTube or LinkedIn.</span>
        </div>
      )}
      {skipped.length > 0 && live.length > 0 && (
        <p className="muted small">{skipped.map((key) => PLATFORMS[key]?.name).join(" and ")} {skipped.length > 1 ? "are" : "is"} coming soon, so this clip posts to {live.map((key) => PLATFORMS[key]?.name).join(" and ")} only.</p>
      )}
      {missing.length > 0 && (
        <div className="note note-warn">
          <Icon name="link" size={16} />
          <span>Connect {missing.map((key) => PLATFORMS[key]?.name).join(", ")} to schedule this clip{missing.includes("x") && accounts?.x?.connected ? " (X paid posting is off in backend/.env)" : ""}.</span>
        </div>
      )}
      <ul className="sched-notes">
        {hasYouTube && <li><PlatformLogo platform="youtube" size={16} />YouTube gets a private upload right now and releases it at this time, even if your computer is off.</li>}
        {hasLocal && <li><Icon name="server" size={15} />{live.filter((key) => key !== "youtube").map((key) => PLATFORMS[key]?.name).join(" and ")} {live.filter((key) => key !== "youtube").length > 1 ? "are" : "is"} posted by your running backend, so keep this computer awake at that time.</li>}
      </ul>
    </Modal>
  );
}
