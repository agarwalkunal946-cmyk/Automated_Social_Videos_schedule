import { useMemo, useState } from "react";
import { Icon, PlatformLogo } from "../components/icons.jsx";
import { EmptyState, PageHeader, Stat } from "../components/ui.jsx";
import { PLATFORMS, PLATFORM_KEYS, STATUS_LABELS, dateKey, formatDateTime } from "../lib/api.js";

const DAYS = 14;

export default function Reports({ app }) {
  const { posts, counts } = app;
  const [hover, setHover] = useState(null);

  const series = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const buckets = Array.from({ length: DAYS }, (_, index) => {
      const d = new Date(today);
      d.setDate(today.getDate() - (DAYS - 1 - index));
      return { key: dateKey(d), date: d, value: 0 };
    });
    const lookup = Object.fromEntries(buckets.map((bucket) => [bucket.key, bucket]));
    for (const post of posts) {
      if (!post.created_at) continue;
      const bucket = lookup[dateKey(post.created_at)];
      if (bucket) bucket.value += 1;
    }
    return buckets;
  }, [posts]);

  const max = Math.max(1, ...series.map((item) => item.value));
  const niceMax = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
  const total14 = series.reduce((sum, item) => sum + item.value, 0);

  const perPlatform = PLATFORM_KEYS.map((key) => {
    let published = 0;
    let pending = 0;
    let failed = 0;
    for (const post of posts) {
      const status = post.platform_results?.[key]?.status;
      if (status === "published" || (status === "scheduled" && post.status === "published")) published += 1;
      else if (status === "scheduled" || status === "queued") pending += 1;
      else if (status === "failed") failed += 1;
    }
    return { key, published, pending, failed };
  });

  const log = posts
    .filter((post) => post.platform_results && Object.keys(post.platform_results).length)
    .sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at))
    .slice(0, 8);

  return (
    <>
      <PageHeader
        eyebrow="Reports"
        title={<>How your <em>content engine</em> is running</>}
        subtitle="Clip output and publishing status from this workspace."
      />

      <div className="stats">
        <Stat label="Clips created" value={counts.all} hint={`${counts.videos} source video${counts.videos === 1 ? "" : "s"}`} icon="film" tone="accent" />
        <Stat label="Scheduled" value={counts.scheduled} hint="Waiting for their time" icon="calendar" tone="info" />
        <Stat label="Published" value={counts.published} hint="Across all platforms" icon="send" tone="good" />
        <Stat label="Need attention" value={counts.failed} hint={counts.failed ? "Open the review queue" : "All clear"} icon="alert" tone={counts.failed ? "bad" : "neutral"} />
      </div>

      <div className="reports-grid">
        <section className="card chart-card">
          <div className="card-head">
            <div><div className="eyebrow">Output</div><h2>Clips created per day</h2></div>
            <span className="muted small">Last {DAYS} days · {total14} total</span>
          </div>
          <div className="bar-chart" onMouseLeave={() => setHover(null)}>
            <div className="bar-grid" aria-hidden="true">
              {[1, 0.5, 0].map((fraction) => (
                <div key={fraction} className="grid-line" style={{ bottom: `${fraction * 100}%` }}>
                  <span>{Math.round(niceMax * fraction)}</span>
                </div>
              ))}
            </div>
            <div className="bars">
              {series.map((item, index) => (
                <div
                  key={item.key}
                  className={`bar-col ${hover === index ? "hover" : ""}`}
                  onMouseEnter={() => setHover(index)}
                  aria-label={`${item.date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}: ${item.value} clips`}
                >
                  <div className="bar" style={{ height: item.value ? `${(item.value / niceMax) * 100}%` : 0 }} />
                  {hover === index && (
                    <div className="bar-tip" style={index > DAYS - 4 ? { right: 0 } : index < 3 ? { left: 0 } : undefined}>
                      <span>{item.date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</span>
                      <strong>{item.value} clip{item.value === 1 ? "" : "s"}</strong>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {total14 === 0 && <div className="chart-empty"><span>No clips in the last {DAYS} days yet</span></div>}
            <div className="bar-labels" aria-hidden="true">
              {series.map((item, index) => (
                <span key={item.key}>{index % 2 === (DAYS - 1) % 2 ? item.date.toLocaleDateString([], { day: "numeric", month: "short" }) : ""}</span>
              ))}
            </div>
          </div>
          <table className="sr-only">
            <caption>Clips created per day</caption>
            <thead><tr><th>Date</th><th>Clips</th></tr></thead>
            <tbody>{series.map((item) => <tr key={item.key}><td>{item.key}</td><td>{item.value}</td></tr>)}</tbody>
          </table>
        </section>

        <section className="card">
          <div className="card-head"><div><div className="eyebrow">By platform</div><h2>Publishing status</h2></div></div>
          <div className="platform-stats">
            {perPlatform.map((item) => (
              <div key={item.key} className="platform-stat">
                <PlatformLogo platform={item.key} size={34} />
                <div className="ps-name"><strong>{PLATFORMS[item.key].name}</strong><span>{item.pending} pending · {item.failed} failed</span></div>
                <div className="ps-value">{item.published}<small>published</small></div>
              </div>
            ))}
          </div>
          <div className="note note-info">
            <Icon name="info" size={16} />
            <span>Views, likes and watch time need each platform's analytics permission. They're not connected yet, so this page only tracks what Clipflow published.</span>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-head"><div><div className="eyebrow">Activity</div><h2>Publishing log</h2></div></div>
        {log.length ? (
          <div className="log">
            {log.map((post) => (
              <div key={post.id} className="log-row">
                <div className="log-title"><strong>{post.title}</strong><span>{formatDateTime(post.scheduled_at || post.updated_at)}</span></div>
                <div className="log-results">
                  {Object.entries(post.platform_results).map(([key, result]) => (
                    <span key={key} className={`log-pill result-${result.status}`} title={result.error || ""}>
                      <PlatformLogo platform={key} size={16} />
                      {STATUS_LABELS[result.status] || result.status}
                      {result.url && <a href={result.url} target="_blank" rel="noreferrer" aria-label="Open post"><Icon name="external" size={12} /></a>}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon="send" title="No publishing activity yet" text="Once clips are scheduled, each platform's result shows up here with links to the live posts." />
        )}
      </section>
    </>
  );
}
