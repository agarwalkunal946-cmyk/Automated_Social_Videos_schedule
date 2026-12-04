import { Icon, PlatformLogo } from "../components/icons.jsx";
import { Button, PageHeader } from "../components/ui.jsx";
import { PLATFORMS, PLATFORM_KEYS, platformEnabled } from "../lib/api.js";

const DETAILS = {
  youtube: {
    tagline: "Shorts and videos",
    points: ["Uploads as private with a release time", "Publishes on time even if your computer is off", "Free with YouTube Data API quota"],
  },
  linkedin: {
    tagline: "Video posts on your profile",
    points: ["Posts natively to your profile feed", "Free and self-serve (Share on LinkedIn)", "Reconnect about every 60 days"],
  },
  instagram: {
    tagline: "Reels on your professional account",
    points: ["Posts clips as Reels", "Needs a Creator or Business account linked to a Facebook Page", "Free Meta API · reconnect about every 60 days"],
  },
  x: {
    tagline: "Video posts with captions",
    points: ["Up to 280-character captions", "Paid API: about $0.015 per post ($0.20 with a link)", "Off until you enable it in backend/.env"],
  },
};

export default function Accounts({ app }) {
  const { accounts, actions } = app;
  return (
    <>
      <PageHeader
        eyebrow="Accounts"
        title={<>Connect once, <em>publish everywhere</em></>}
        subtitle="Sign in to each platform so approved clips can be scheduled and posted automatically."
      />

      <div className="account-grid">
        {PLATFORM_KEYS.map((key) => {
          const account = accounts?.[key] || {};
          const state = !platformEnabled(accounts, key) ? "soon" : account.connected ? (account.can_publish ? "live" : "limited") : account.configured ? "ready" : "setup";
          const label = { live: "Connected", limited: "Connected · limited", ready: "Ready to connect", setup: "Needs app keys", soon: "Coming soon" }[state];
          return (
            <article key={key} className={`account-card account-${key} state-${state}`}>
              <div className="account-glow" />
              <div className="account-top">
                <PlatformLogo platform={key} size={48} />
                <span className={`conn-badge ${state === "live" ? "on" : state === "limited" ? "warn" : ""}`}>{label}</span>
              </div>
              <h3>{PLATFORMS[key].name}</h3>
              <p className="account-tagline">{account.connected && account.display_name ? account.display_name : DETAILS[key].tagline}</p>
              <ul className="account-points">
                {DETAILS[key].points.map((point) => <li key={point}><Icon name="check" size={13} stroke={2.4} />{point}</li>)}
              </ul>
              {account.note && state !== "live" && <p className="account-note"><Icon name="info" size={14} />{account.note}</p>}
              {state === "soon" ? (
                <Button variant="ghost" icon="lock" disabled className="account-btn">Coming soon</Button>
              ) : (
                <Button
                  variant={state === "live" || state === "limited" ? "ghost" : "primary"}
                  iconRight={state === "live" || state === "limited" ? undefined : "arrowRight"}
                  onClick={() => actions.openConnect(key)}
                  className="account-btn"
                >
                  {state === "live" || state === "limited" ? "Manage" : state === "ready" ? `Connect ${PLATFORMS[key].name}` : "Set up"}
                </Button>
              )}
            </article>
          );
        })}
      </div>

      <div className="info-grid">
        <section className="card info-card">
          <span className="info-icon"><Icon name="lock" size={18} /></span>
          <div>
            <h3>Private by design</h3>
            <p>Sign-in tokens are encrypted and saved only on this computer under <code>backend/data/</code>. Your full video never leaves your machine except when it's uploaded to the platform you chose.</p>
          </div>
        </section>
        <section className="card info-card">
          <span className="info-icon"><Icon name="server" size={18} /></span>
          <div>
            <h3>How posting works</h3>
            <p>YouTube gets the upload immediately and releases it at your time. LinkedIn is posted by the FastAPI worker at the scheduled minute, so keep this computer awake and the backend running.</p>
          </div>
        </section>
      </div>
    </>
  );
}
