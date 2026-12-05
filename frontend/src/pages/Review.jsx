import { useEffect, useRef, useState } from "react";
import { Icon, PlatformLogo } from "../components/icons.jsx";
import { Button, EmptyState, Modal, PageHeader, StatusChip } from "../components/ui.jsx";
import { PLATFORMS, STATUS_LABELS, connectUrl, formatDateTime, relativeTime } from "../lib/api.js";

const FILTERS = [
  ["all", "All"],
  ["review", "Needs review"],
  ["approved", "Approved"],
  ["scheduled", "Scheduled"],
  ["published", "Published"],
  ["failed", "Needs attention"],
];

export default function Review({ app }) {
  const { posts, counts, reviewFilter, setReviewFilter, actions, navigate } = app;
  const visible = posts.filter((post) => reviewFilter === "all" || post.status === reviewFilter);
  const approved = posts.filter((post) => post.status === "approved");

  return (
    <>
      <PageHeader
        eyebrow="Review queue"
        title={<>Every clip, <em>your call</em></>}
        subtitle="Watch, tweak the captions, then approve. Nothing posts until you say so."
        actions={
          <>
            <Button variant="ghost" icon="check" disabled={!counts.review} onClick={actions.approveAll}>Approve all{counts.review ? ` (${counts.review})` : ""}</Button>
            <Button variant="primary" icon="zap" disabled={!approved.length} onClick={() => actions.autoSchedule(approved)}>
              Auto-schedule approved{approved.length ? ` (${approved.length})` : ""}
            </Button>
          </>
        }
      />

      <div className="tabs" role="tablist">
        {FILTERS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={reviewFilter === key} className={`tab ${reviewFilter === key ? "active" : ""}`} onClick={() => setReviewFilter(key)}>
            {label}
            <span className="tab-count">{counts[key] ?? 0}</span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="inbox"
            title={posts.length ? `Nothing in “${FILTERS.find(([key]) => key === reviewFilter)?.[1]}”` : "Your review queue is clear"}
            text={posts.length ? "Pick another tab, or edit a new video." : "Edited clips land here so you can check them before anything is published."}
            action={<Button variant="primary" icon="upload" onClick={() => navigate("studio")}>Edit a video</Button>}
          />
        </div>
      ) : (
        <div className="review-list">
          {visible.map((post) => <ReviewCard key={post.id} post={post} app={app} />)}
        </div>
      )}
    </>
  );
}

function ReviewCard({ post, app }) {
  const { actions } = app;
  const platforms = post.platforms || [];
  const [tab, setTab] = useState(platforms[0]);
  const [drafts, setDrafts] = useState(() => ({ ...post.copy }));
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const confirmTimer = useRef(null);
  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  const settings = post.edit_settings || {};
  const aspect = settings.aspect_ratio || "9:16";
  const text = drafts[tab] ?? "";
  const limit = PLATFORMS[tab]?.limit || 5000;
  const dirty = text !== (post.copy?.[tab] ?? "");
  const results = post.platform_results || {};
  const hasResults = Object.keys(results).length > 0;

  // Copies that already exist on YouTube/LinkedIn (uploaded, scheduled or published).
  const remote = Object.entries(results).filter(([, result]) => result.external_id && ["scheduled", "published"].includes(result.status));

  function askDiscard() {
    if (remote.length) {
      setShowDelete(true);
      return;
    }
    if (confirmDiscard) {
      actions.discard(post);
      return;
    }
    setConfirmDiscard(true);
    confirmTimer.current = setTimeout(() => setConfirmDiscard(false), 3500);
  }

  return (
    <article className={`review-card status-${post.status}`}>
      {showDelete && <DeleteModal post={post} remote={remote} accounts={app.accounts} onClose={() => setShowDelete(false)} onDelete={(everywhere) => actions.discard(post, { everywhere })} />}
      <div className={`review-media ar-${aspect.replace(":", "-")}`}>
        {post.clip_url ? <video src={post.clip_url} controls playsInline preload="metadata" /> : <span className="muted">No clip file</span>}
      </div>

      <div className="review-body">
        <div className="review-top">
          <div>
            <h3>{post.title}</h3>
            <div className="review-meta">
              <span><Icon name="clock" size={13} /> {post.duration}</span>
              <span><Icon name="scissors" size={13} /> {post.start?.slice(0, 8)} – {post.end?.slice(0, 8)}</span>
              <span><Icon name="grid" size={13} /> {aspect}</span>
              <span><Icon name="captions" size={13} /> {settings.subtitles === false ? "No captions" : `${settings.subtitle_color || "white"} captions`}</span>
              <span className="review-source" title={post.source}><Icon name="film" size={13} /> {post.source}</span>
            </div>
          </div>
          <StatusChip status={post.status} />
        </div>

        {post.hook && (
          <blockquote className="hook"><Icon name="quote" size={16} /><span>{post.hook}</span></blockquote>
        )}
        {post.reason && <p className="reason"><strong>Why this moment:</strong> {post.reason}</p>}

        <div className="copy-editor">
          <div className="copy-tabs">
            {platforms.map((key) => (
              <button key={key} className={`copy-tab ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>
                <PlatformLogo platform={key} size={18} />
                {PLATFORMS[key]?.name}
                {(drafts[key] ?? "") !== (post.copy?.[key] ?? "") && <i className="dirty-dot" title="Unsaved" />}
              </button>
            ))}
          </div>
          <textarea
            value={text}
            onChange={(event) => setDrafts((current) => ({ ...current, [tab]: event.target.value }))}
            aria-label={`${PLATFORMS[tab]?.name} caption`}
            placeholder="Write a caption for this platform…"
            rows={4}
          />
          <div className="copy-foot">
            <span className={text.length > limit ? "over" : ""}>{text.length} / {limit}</span>
            {dirty && (
              <span className="copy-actions">
                <button className="link-btn" onClick={() => setDrafts((current) => ({ ...current, [tab]: post.copy?.[tab] ?? "" }))}>Reset</button>
                <Button size="sm" variant="soft" icon="check" onClick={() => actions.saveCopy(post, tab, text)}>Save caption</Button>
              </span>
            )}
          </div>
        </div>

        {hasResults && (
          <div className="results">
            {Object.entries(results).map(([key, result]) => (
              <div key={key} className={`result result-${result.status}`}>
                <PlatformLogo platform={key} size={18} />
                <strong>{PLATFORMS[key]?.name}</strong>
                <span className="result-status">{result.status === "scheduled" && key === "youtube" ? "Release scheduled on YouTube" : STATUS_LABELS[result.status] || result.status}</span>
                {result.error && <span className="result-error">{result.error}</span>}
                {result.url && <a href={result.url} target="_blank" rel="noreferrer">Open <Icon name="external" size={12} /></a>}
              </div>
            ))}
          </div>
        )}

        <div className="review-actions">
          <div className="left">
            <Button size="sm" variant={confirmDiscard ? "danger" : "danger-ghost"} icon="trash" onClick={askDiscard}>{confirmDiscard ? "Click again to delete" : "Delete"}</Button>
            {post.clip_url && <a className="btn btn-ghost btn-sm" href={post.clip_url} download={`${post.title || "clip"}.mp4`}><Icon name="download" size={15} /><span>Download</span></a>}
          </div>
          <div className="right">
            {post.status === "review" && (
              <>
                <Button size="sm" variant="ghost" icon="calendar" onClick={() => actions.openSchedule(post)}>Schedule…</Button>
                <Button size="sm" variant="primary" icon="check" onClick={() => actions.approve(post)}>Approve</Button>
              </>
            )}
            {post.status === "approved" && (
              <>
                <Button size="sm" variant="ghost" icon="calendar" onClick={() => actions.openSchedule(post)}>Pick time…</Button>
                <Button size="sm" variant="primary" icon="zap" onClick={() => actions.quickSlot(post)}>Next free slot</Button>
              </>
            )}
            {post.status === "scheduled" && (
              <>
                <span className="when"><Icon name="calendar" size={14} /> {formatDateTime(post.scheduled_at)} · {relativeTime(post.scheduled_at)}</span>
                <Button size="sm" variant="ghost" onClick={() => actions.unschedule(post)}>Unschedule</Button>
              </>
            )}
            {post.status === "published" && <span className="when ok"><Icon name="checkCircle" size={14} /> Published {post.published_at ? relativeTime(post.published_at) : ""}</span>}
            {post.status === "failed" && <Button size="sm" variant="primary" icon="refresh" onClick={() => actions.openSchedule(post)}>Retry with new time</Button>}
          </div>
        </div>
      </div>
    </article>
  );
}

function DeleteModal({ post, remote, accounts, onClose, onDelete }) {
  const [busy, setBusy] = useState("");
  const youtubeBlocked = remote.some(([key]) => key === "youtube") && !accounts?.youtube?.can_delete;
  const instagramManual = remote.some(([key]) => key === "instagram");
  const goesLiveLater = post.status === "scheduled" && post.scheduled_at && new Date(post.scheduled_at) > new Date();

  async function run(everywhere) {
    setBusy(everywhere ? "everywhere" : "app");
    const ok = await onDelete(everywhere);
    setBusy("");
    if (ok) onClose();
  }

  return (
    <Modal
      eyebrow="Delete clip"
      title="Where should it be deleted?"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="ghost" loading={busy === "app"} disabled={Boolean(busy)} onClick={() => run(false)}>App only</Button>
          <Button variant="danger" icon="trash" loading={busy === "everywhere"} disabled={Boolean(busy) || youtubeBlocked} onClick={() => run(true)}>Delete everywhere</Button>
        </>
      }
    >
      <p className="muted">“{post.title}” is already on:</p>
      <div className="delete-where">
        {remote.map(([key, result]) => (
          <div key={key} className="delete-row">
            <PlatformLogo platform={key} size={26} />
            <div>
              <strong>{PLATFORMS[key]?.name}</strong>
              <span>{result.status === "scheduled" && post.scheduled_at ? `Scheduled for ${formatDateTime(post.scheduled_at)}` : "Published"}</span>
            </div>
            {result.url && <a href={result.url} target="_blank" rel="noreferrer">Open <Icon name="external" size={12} /></a>}
          </div>
        ))}
      </div>
      <ul className="sched-notes">
        <li><Icon name="trash" size={15} /><span><strong>Delete everywhere</strong> removes it from {remote.map(([key]) => PLATFORMS[key]?.name).join(" and ")} and from this app.</span></li>
        {instagramManual && <li><PlatformLogo platform="instagram" size={15} /><span>Instagram doesn't let apps delete posts, so delete it in the Instagram app yourself.</span></li>}
        <li><Icon name="info" size={15} /><span><strong>App only</strong> keeps it on {remote.map(([key]) => PLATFORMS[key]?.name).join(" and ")}{goesLiveLater ? " and it will still go live at its scheduled time" : ""}.</span></li>
      </ul>
      {youtubeBlocked && (
        <div className="note note-warn">
          <Icon name="link" size={16} />
          <span>
            Deleting from YouTube needs one extra permission. Reconnect YouTube once, then come back.{" "}
            <button className="link-btn" onClick={() => window.location.assign(connectUrl("youtube"))}>Reconnect YouTube <Icon name="arrowRight" size={12} /></button>
          </span>
        </div>
      )}
    </Modal>
  );
}
