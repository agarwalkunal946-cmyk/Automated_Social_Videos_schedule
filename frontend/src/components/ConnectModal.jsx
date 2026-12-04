import { Modal, Button } from "./ui.jsx";
import { Icon, PlatformLogo } from "./icons.jsx";
import { PLATFORMS } from "../lib/api.js";

export const SETUP = {
  youtube: {
    env: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    console: "https://console.cloud.google.com/",
    consoleName: "Google Cloud Console",
    steps: [
      "Create a project and enable YouTube Data API v3.",
      "OAuth consent screen: External, add your channel's Google account as a test user.",
      "Create an OAuth client of type Web application and add the callback URL below.",
      "After it works, click Publish app so the sign-in doesn't expire every 7 days.",
    ],
  },
  linkedin: {
    env: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
    console: "https://www.linkedin.com/developers/apps",
    consoleName: "LinkedIn Developer Portal",
    steps: [
      "Create an app. LinkedIn asks for a LinkedIn Page: pick yours or create a free one, then verify the app.",
      "Products tab: add “Sign In with LinkedIn using OpenID Connect” and “Share on LinkedIn” (free, instant).",
      "Auth tab: add the callback URL below, then copy the Client ID and Primary Client Secret.",
    ],
  },
  instagram: {
    env: ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET"],
    console: "https://developers.facebook.com/apps/",
    consoleName: "Meta for Developers",
    steps: [
      "Switch Instagram to a Creator or Business account and link it to a Facebook Page.",
      "Create a Business app at Meta for Developers and add Instagram with “API setup with Facebook login”.",
      "Add the callback URL below as a valid OAuth redirect URI. Keep the app in Development mode for your own account.",
      "Copy the App ID and App secret (App settings → Basic) into backend/.env.",
    ],
  },
  x: {
    env: ["X_CLIENT_ID", "X_CLIENT_SECRET"],
    console: "https://console.x.com/",
    consoleName: "X Developer Console",
    steps: [
      "Create an app, open User authentication settings and choose Read and write, Web App.",
      "Add the callback URL below exactly (X needs 127.0.0.1, not localhost).",
      "Copy the OAuth 2.0 Client ID and Secret. Posting is paid: add credits, then set X_PAID_POSTING_ENABLED=true.",
    ],
  },
};

export default function ConnectModal({ platform, account, onClose, onDisconnect, notify }) {
  const info = PLATFORMS[platform];
  const setup = SETUP[platform];
  const callback = account?.callback_url || `http://${platform === "x" ? "127.0.0.1" : "localhost"}:8000/api/social/${platform}/callback`;
  const connected = account?.connected;
  const enabled = account?.enabled ?? ["youtube", "linkedin"].includes(platform);
  const configured = enabled && account?.configured;

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      notify("Copied to clipboard.", "success");
    } catch {
      notify("Could not copy. Select the text and copy it manually.", "error");
    }
  }

  return (
    <Modal
      eyebrow="Account connection"
      title={connected ? `${info.name} is connected` : `Connect ${info.name}`}
      onClose={onClose}
      footer={
        connected ? (
          <>
            <Button variant="danger-ghost" icon="x" onClick={onDisconnect}>Disconnect</Button>
            <Button variant="primary" onClick={onClose}>Done</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>Close</Button>
            <Button
              variant="primary"
              iconRight="arrowRight"
              disabled={!configured}
              onClick={() => window.location.assign(`/api/social/${platform}/connect`)}
            >
              {!enabled ? "Coming soon" : configured ? `Sign in with ${info.name}` : "Add app keys first"}
            </Button>
          </>
        )
      }
    >
      <div className="connect-hero">
        <PlatformLogo platform={platform} size={52} />
        <div>
          {connected ? (
            <>
              <strong>{account.display_name || `Your ${info.name} account`}</strong>
              <span>{account.can_publish ? "Ready to publish scheduled clips." : account.note}</span>
            </>
          ) : configured ? (
            <>
              <strong>App keys found</strong>
              <span>You'll be sent to {info.name} to approve access, then brought back here.</span>
            </>
          ) : (
            <>
              <strong>One-time developer setup</strong>
              <span>{info.name} needs your own developer app before this website can sign in.</span>
            </>
          )}
        </div>
      </div>

      {!connected && (
        <>
          <ol className="setup-steps">
            {setup.steps.map((step, index) => <li key={step}><span>{index + 1}</span>{step}</li>)}
          </ol>
          <div className="copy-field">
            <span>Callback URL</span>
            <code>{callback}</code>
            <button className="icon-btn" onClick={() => copy(callback)} aria-label="Copy callback URL"><Icon name="copy" size={15} /></button>
          </div>
          <div className="copy-field">
            <span>backend/.env</span>
            <code>{setup.env.map((name) => `${name}=…`).join("\n")}</code>
            <button className="icon-btn" onClick={() => copy(setup.env.map((name) => `${name}=`).join("\n"))} aria-label="Copy variable names"><Icon name="copy" size={15} /></button>
          </div>
          <p className="muted small">
            Restart FastAPI after editing <code>.env</code>. Keys stay on this computer; never paste them into chat or GitHub.{" "}
            <a href={setup.console} target="_blank" rel="noreferrer">Open {setup.consoleName} <Icon name="external" size={12} /></a>
          </p>
        </>
      )}
    </Modal>
  );
}
