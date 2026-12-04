import { Icon, PlatformLogo, PlatformStack } from "../components/icons.jsx";
import { Button, ClipThumb, EmptyState, StatusChip } from "../components/ui.jsx";
import { PLATFORMS, PLATFORM_KEYS, formatDate, formatTime, greeting, nextSlots, platformEnabled, relativeTime } from "../lib/api.js";

export default function Home({ app }) {
  const { posts, counts, navigate, accounts, slotSettings } = app;
  const upcoming = posts
    .filter((post) => post.status === "scheduled" && post.scheduled_at)
    .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))
    .slice(0, 5);
  const recent = posts.slice(0, 6);
  const [nextSlot] = nextSlots(1, posts, slotSettings);
  const today = new Intl.DateTimeFormat([], { weekday: "long", month: "long", day: "numeric" }).format(new Date());

  const pipeline = [
    { key: "videos", label: "Videos edited", value: counts.videos, icon: "film", go: () => navigate("studio") },
    { key: "review", label: "Need review", value: counts.review, icon: "inbox", go: () => navigate("review", { filter: "review" }), hot: counts.review > 0 },
    { key: "approved", label: "Approved", value: counts.approved, icon: "checkCircle", go: () => navigate("review", { filter: "approved" }) },
    { key: "scheduled", label: "Scheduled", value: counts.scheduled, icon: "calendar", go: () => navigate("calendar") },
    { key: "published", label: "Published", value: counts.published, icon: "send", go: () => navigate("reports") },
  ];

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">{today}</div>
          <h1 className="hero-title">
            {greeting()}, Manish.
            <em> One video, a week of posts.</em>
          </h1>
          <p className="hero-text">
            Drop a recording and describe the edit. Clipflow finds the best moments, cuts and captions them,
            then schedules each clip to YouTube, LinkedIn and X.
          </p>
          <div className="hero-actions">
            <Button variant="primary" size="lg" icon="upload" onClick={() => navigate("studio")}>Upload a video</Button>
            <Button variant="ghost" size="lg" iconRight="arrowRight" onClick={() => navigate("review", { filter: counts.review ? "review" : "all" })}>
              {counts.review ? `Review ${counts.review} clip${counts.review === 1 ? "" : "s"}` : "Open review queue"}
            </Button>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          {recent.length >= 1 ? (
            <div className="phone-fan">
              {recent.slice(0, 3).map((post, index) => (
                <div className={`phone phone-${index}`} key={post.id}>
                  <ClipThumb src={post.clip_url} aspect="9:16" hoverPlay={false} />
                </div>
              ))}
            </div>
          ) : (
            <div className="phone-fan placeholder">
              {["youtube", "linkedin", "x"].map((key, index) => (
                <div className={`phone phone-${index}`} key={key}>
                  <div className="phone-art">
                    <PlatformLogo platform={key} size={40} />
                    <span className="phone-line" />
                    <span className="phone-line short" />
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="hero-glow" />
        </div>
      </section>

      <section className="pipeline" aria-label="Content pipeline">
        {pipeline.map((step, index) => (
          <button key={step.key} className={`pipe-step ${step.hot ? "hot" : ""}`} onClick={step.go}>
            <span className="pipe-icon"><Icon name={step.icon} size={17} /></span>
            <span className="pipe-value">{step.value}</span>
            <span className="pipe-label">{step.label}</span>
            {index < pipeline.length - 1 && <span className="pipe-arrow"><Icon name="chevronRight" size={14} /></span>}
          </button>
        ))}
      </section>

      <div className="home-grid">
        <section className="card">
          <div className="card-head">
            <div><div className="eyebrow">Latest</div><h2>Recent clips</h2></div>
            {posts.length > 0 && <button className="link-btn" onClick={() => navigate("review", { filter: "all" })}>View all <Icon name="arrowRight" size={14} /></button>}
          </div>
          {recent.length ? (
            <div className="clip-grid">
              {recent.map((post) => (
                <button key={post.id} className="clip-tile" onClick={() => navigate("review", { filter: post.status === "review" ? "review" : "all" })}>
                  <ClipThumb src={post.clip_url} aspect="9:16" />
                  <div className="clip-tile-meta">
                    <strong>{post.title}</strong>
                    <span><PlatformStack platforms={post.platforms} size={16} /> {post.duration}</span>
                  </div>
                  <StatusChip status={post.status} />
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon="sparkles"
              title="Your clips will appear here"
              text="Upload a talk, podcast or vlog. The AI picks the strongest moments and edits them into short clips."
              action={<Button variant="primary" icon="upload" onClick={() => navigate("studio")}>Make your first clips</Button>}
            />
          )}
        </section>

        <div className="stack">
          <section className="card">
            <div className="card-head">
              <div><div className="eyebrow">Up next</div><h2>Publishing</h2></div>
              <button className="link-btn" onClick={() => navigate("calendar")}>Calendar <Icon name="arrowRight" size={14} /></button>
            </div>
            {upcoming.length ? (
              <ol className="timeline">
                {upcoming.map((post) => (
                  <li key={post.id}>
                    <div className="tl-when"><strong>{formatTime(post.scheduled_at)}</strong><span>{formatDate(post.scheduled_at)}</span></div>
                    <div className="tl-body">
                      <strong>{post.title}</strong>
                      <span><PlatformStack platforms={post.platforms} size={15} /> {relativeTime(post.scheduled_at)}</span>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="mini-empty">
                <Icon name="calendar" size={20} />
                <div>
                  <strong>Nothing scheduled yet</strong>
                  <span>{nextSlot ? `Next open slot: ${formatDate(nextSlot)}, ${formatTime(nextSlot)}` : "Set publishing times in Calendar."}</span>
                </div>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <div><div className="eyebrow">Channels</div><h2>Connected accounts</h2></div>
              <button className="link-btn" onClick={() => navigate("accounts")}>Manage <Icon name="arrowRight" size={14} /></button>
            </div>
            <div className="channel-list">
              {PLATFORM_KEYS.map((key) => {
                const account = accounts?.[key] || {};
                const enabled = platformEnabled(accounts, key);
                return (
                  <button key={key} className={`channel-row ${enabled ? "" : "soon"}`} disabled={!enabled} onClick={() => enabled && app.actions.openConnect(key)}>
                    <PlatformLogo platform={key} size={32} />
                    <div>
                      <strong>{PLATFORMS[key].name}</strong>
                      <span>{!enabled ? "Coming soon" : account.connected ? account.display_name || "Connected" : account.configured ? "Ready to connect" : "Needs app keys"}</span>
                    </div>
                    <span className={`conn-badge ${!enabled ? "soon" : account.connected ? (account.can_publish ? "on" : "warn") : ""}`}>
                      {!enabled ? "Soon" : account.connected ? (account.can_publish ? "Live" : "Limited") : "Connect"}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
