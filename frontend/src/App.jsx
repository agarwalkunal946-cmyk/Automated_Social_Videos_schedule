import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api, patchPost, uploadVideo, newJobId, nextSlots, loadSetting, saveSetting, login, AUTH_EVENT,
  DEFAULT_SLOTS, PLATFORMS, platformEnabled, platformReady, formatDateTime,
} from "./lib/api.js";
import { Icon, BrandMark } from "./components/icons.jsx";
import { Toasts } from "./components/ui.jsx";
import ScheduleModal from "./components/ScheduleModal.jsx";
import ConnectModal from "./components/ConnectModal.jsx";
import Home from "./pages/Home.jsx";
import Studio from "./pages/Studio.jsx";
import Review from "./pages/Review.jsx";
import CalendarPage from "./pages/Calendar.jsx";
import Accounts from "./pages/Accounts.jsx";
import Reports from "./pages/Reports.jsx";

const NAV = [
  { key: "home", label: "Home", icon: "home" },
  { key: "studio", label: "Studio", icon: "wand" },
  { key: "review", label: "Review queue", icon: "inbox" },
  { key: "calendar", label: "Calendar", icon: "calendar" },
  { key: "accounts", label: "Accounts", icon: "link" },
  { key: "reports", label: "Reports", icon: "chart" },
];
const VIEWS = NAV.map((item) => item.key);
const EMPTY_JOB = { file: null, previewUrl: "", fileId: "", uploadPct: 0, uploading: false, generating: false, jobId: "", progress: null, startedAt: 0 };
const DEFAULT_STUDIO = { prompt: "", platforms: ["youtube", "linkedin"], clipCount: 3, format: "auto", framing: "auto", captions: "auto", captionPosition: "bottom" };

function viewFromHash() {
  const key = window.location.hash.replace(/^#\/?/, "");
  return VIEWS.includes(key) ? key : "home";
}

/** Turns the Studio's quick options into plain instructions appended to the prompt. */
function buildPrompt(studio) {
  const lines = [studio.prompt.trim()];
  lines.push(`Make ${studio.clipCount} clip${studio.clipCount > 1 ? "s" : ""} if the video has enough distinct strong moments.`);
  if (studio.format === "9:16") lines.push("Use a 9:16 vertical canvas.");
  if (studio.format === "1:1") lines.push("Use a 1:1 square canvas.");
  if (studio.format === "16:9") lines.push("Use a 16:9 horizontal canvas.");
  if (studio.framing === "blurred") lines.push("Keep the full frame visible on a blurred background.");
  if (studio.framing === "crop") lines.push("Crop the video to fill the whole canvas.");
  if (studio.framing === "fit") lines.push("Fit the full frame with plain black bars.");
  if (studio.captions === "off") lines.push("Do not add subtitles.");
  if (studio.captions === "white" || studio.captions === "yellow") {
    lines.push(`Add ${studio.captions} subtitles positioned at the ${studio.captionPosition}.`);
  }
  return lines.filter(Boolean).join("\n").slice(0, 2000);
}

export default function App() {
  const [view, setView] = useState(viewFromHash);
  const [posts, setPosts] = useState([]);
  const [config, setConfig] = useState(null);
  const [accounts, setAccounts] = useState({});
  const [online, setOnline] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [toasts, setToasts] = useState([]);
  const [theme, setTheme] = useState(() => loadSetting("ui", { theme: "dark" }).theme);
  const [slotSettings, setSlotSettingsState] = useState(() => loadSetting("slots", DEFAULT_SLOTS));
  const [job, setJob] = useState(EMPTY_JOB);
  const [studio, setStudio] = useState(DEFAULT_STUDIO);
  const [scheduleTarget, setScheduleTarget] = useState(null);
  const [connectTarget, setConnectTarget] = useState("");
  const [busy, setBusy] = useState("");
  const [reviewFilter, setReviewFilter] = useState("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const uploadToken = useRef(0);

  useEffect(() => {
    const onAuth = () => setNeedsPassword(true);
    window.addEventListener(AUTH_EVENT, onAuth);
    return () => window.removeEventListener(AUTH_EVENT, onAuth);
  }, []);

  /* ---------- basics ---------- */

  const notify = useCallback((message, type = "info") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((current) => [...current.slice(-3), { id, message, type }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), type === "error" ? 7000 : 4200);
  }, []);

  const navigate = useCallback((next, options = {}) => {
    if (options.filter) setReviewFilter(options.filter);
    window.location.hash = `/${next}`;
    setView(next);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveSetting("ui", { theme });
  }, [theme]);

  const setSlotSettings = useCallback((next) => {
    setSlotSettingsState(next);
    saveSetting("slots", next);
  }, []);

  /* ---------- data ---------- */

  const loadAll = useCallback(async () => {
    try {
      const [health, settings, savedPosts, socialAccounts] = await Promise.all([
        api("/health"), api("/config"), api("/posts"), api("/social/accounts"),
      ]);
      setOnline(health.status === "ok");
      setConfig(settings);
      setPosts(savedPosts);
      setAccounts(socialAccounts);
      setLoadError("");
    } catch (error) {
      if (error.status === 401) {
        setOnline(true);
        setNeedsPassword(true);
        return;
      }
      setOnline(false);
      setLoadError(error.message || "FastAPI is not running yet.");
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  // Reconnect automatically while offline; refresh while posts wait for the publish worker.
  const hasScheduled = posts.some((post) => post.status === "scheduled");
  useEffect(() => {
    if (online === false) {
      const timer = setInterval(loadAll, 6000);
      return () => clearInterval(timer);
    }
    if (online && hasScheduled) {
      const timer = setInterval(() => api("/posts").then(setPosts).catch(() => {}), 20000);
      return () => clearInterval(timer);
    }
    return undefined;
  }, [online, hasScheduled, loadAll]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    if (connected) {
      api("/social/accounts").then(setAccounts).catch(() => {});
      notify(`${PLATFORMS[connected]?.name || "Account"} connected. Clips can now publish there.`, "success");
      window.history.replaceState({}, "", `${window.location.pathname}#/accounts`);
      setView("accounts");
    } else if (params.get("connect") === "cancelled") {
      notify("Account connection was cancelled.", "info");
      window.history.replaceState({}, "", `${window.location.pathname}#/accounts`);
      setView("accounts");
    }
  }, [notify]);

  const upsert = useCallback((post) => {
    setPosts((current) => current.map((item) => (item.id === post.id ? post : item)));
  }, []);

  /* ---------- studio: upload + edit ---------- */

  async function chooseFile(file) {
    if (!file) return;
    if (!/\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
      notify("Please choose an MP4, MOV, WEBM or M4V video.", "error");
      return;
    }
    if (job.previewUrl) URL.revokeObjectURL(job.previewUrl);
    // Replacing a video that was never edited removes the old copy from this computer.
    if (job.fileId && !job.generating) api(`/uploads/${job.fileId}`, { method: "DELETE" }).catch(() => {});
    const token = ++uploadToken.current;
    const previewUrl = URL.createObjectURL(file);
    setJob({ ...EMPTY_JOB, file, previewUrl, uploading: true });
    try {
      const uploaded = await uploadVideo(file, (pct) => {
        if (uploadToken.current === token) setJob((current) => ({ ...current, uploadPct: pct }));
      });
      if (uploadToken.current !== token) return;
      setJob((current) => ({ ...current, fileId: uploaded.file_id, uploading: false, uploadPct: 1 }));
      notify("Video uploaded. Now tell the AI how to edit it.", "success");
    } catch (error) {
      if (uploadToken.current !== token) return;
      URL.revokeObjectURL(previewUrl);
      setJob(EMPTY_JOB);
      notify(error.message, "error");
    }
  }

  function clearFile({ keepServer = false } = {}) {
    // Removing a video before editing also deletes the uploaded copy from this computer.
    if (!keepServer && job.fileId && !job.generating) api(`/uploads/${job.fileId}`, { method: "DELETE" }).catch(() => {});
    uploadToken.current += 1;
    if (job.previewUrl) URL.revokeObjectURL(job.previewUrl);
    setJob(EMPTY_JOB);
  }

  async function generate() {
    if (!job.fileId || job.generating) return;
    const platforms = studio.platforms.filter((key) => platformEnabled(accounts, key));
    if (!platforms.length) {
      notify("Choose at least one platform.", "error");
      return;
    }
    const jobId = newJobId();
    setJob((current) => ({ ...current, generating: true, jobId, progress: { stage: "starting" }, startedAt: Date.now() }));
    const controller = new AbortController();
    let poll;
    // A hosting proxy can drop the long edit request even though the edit finishes, so the
    // progress check can also finish the job: on "done" it loads the new clips itself.
    const viaProgress = new Promise((resolve, reject) => {
      let started = false;
      poll = setInterval(async () => {
        try {
          const progress = await api(`/progress/${jobId}`);
          setJob((current) => (current.jobId === jobId && current.generating ? { ...current, progress } : current));
          if (progress.stage !== "waiting") started = true;
          if (progress.stage === "done" && Array.isArray(progress.post_ids)) {
            const ids = new Set(progress.post_ids);
            const all = await api("/posts");
            resolve({ posts: all.filter((post) => ids.has(post.id)), warnings: progress.warnings || [] });
          } else if (progress.stage === "error") {
            reject(new Error(progress.detail || "Editing failed."));
          } else if (started && progress.stage === "waiting") {
            reject(new Error("The server restarted while editing (it may have run out of memory). Try a shorter video."));
          }
        } catch { /* keep the last known step */ }
      }, 1500);
    });
    const viaRequest = api("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        file_id: job.fileId,
        prompt: buildPrompt(studio),
        platforms,
        clip_count: studio.clipCount,
        job_id: jobId,
      }),
    }).catch((error) => {
      // A dropped connection or proxy timeout: keep waiting for the progress check instead.
      if (error instanceof TypeError || [502, 503, 504].includes(error.status)) return new Promise(() => {});
      throw error;
    });
    try {
      const data = await Promise.race([viaRequest, viaProgress]);
      clearInterval(poll);
      controller.abort();
      const created = data.posts || [];
      setPosts((current) => [...created, ...current]);
      if (job.previewUrl) URL.revokeObjectURL(job.previewUrl);
      setJob(EMPTY_JOB);
      notify(`${created.length} clip${created.length === 1 ? "" : "s"} edited and ready.`, "success");
      if (data.warnings?.length) notify(`Not applied: ${data.warnings.join(" · ")}`, "info");
      if (slotSettings.autoSchedule && created.length) {
        const scheduled = await autoSchedule(created, posts);
        navigate(scheduled ? "calendar" : "review", { filter: "all" });
      } else {
        navigate("review", { filter: "review" });
      }
    } catch (error) {
      clearInterval(poll);
      controller.abort();
      setJob((current) => ({ ...current, generating: false, progress: { stage: "error", detail: error.message } }));
      notify(error.message, "error");
    }
  }

  /* ---------- review + scheduling ---------- */

  async function approve(post) {
    try {
      upsert(await patchPost(post.id, { status: "approved" }));
      notify("Approved. Schedule it or drop it into the next free slot.", "success");
    } catch (error) {
      notify(error.message, "error");
    }
  }

  async function approveAll() {
    const waiting = posts.filter((post) => post.status === "review");
    let done = 0;
    for (const [index, post] of waiting.entries()) {
      setBusy(`Approving ${index + 1} of ${waiting.length}…`);
      try { upsert(await patchPost(post.id, { status: "approved" })); done += 1; } catch (error) { notify(error.message, "error"); }
    }
    setBusy("");
    if (done) notify(`${done} clip${done === 1 ? "" : "s"} approved.`, "success");
  }

  async function discard(post, { everywhere = false } = {}) {
    try {
      const result = await api(`/posts/${post.id}${everywhere ? "?everywhere=true" : ""}`, { method: "DELETE" });
      setPosts((current) => current.filter((item) => item.id !== post.id));
      const where = (result?.removed_from || []).map((key) => PLATFORMS[key]?.name).join(" and ");
      notify(where ? `Deleted from ${where} and the app.` : "Clip deleted.", "success");
      if (result?.manual?.length) {
        notify(`Delete it from ${result.manual.map((key) => PLATFORMS[key]?.name).join(" and ")} yourself: that app doesn't allow deleting posts.`, "info");
      }
      return true;
    } catch (error) {
      notify(error.message, "error");
      return false;
    }
  }

  async function deleteUpload(fileId) {
    try {
      await api(`/uploads/${fileId}`, { method: "DELETE" });
      if (job.fileId === fileId) clearFile({ keepServer: true });
      notify("Video deleted from this computer. Clips made from it are kept.", "success");
      return true;
    } catch (error) {
      notify(error.message, "error");
      return false;
    }
  }

  async function saveCopy(post, platform, text) {
    try {
      upsert(await patchPost(post.id, { copy: { ...post.copy, [platform]: text } }));
      notify(`${PLATFORMS[platform]?.name} caption saved.`, "success");
    } catch (error) {
      notify(error.message, "error");
    }
  }

  async function unschedule(post) {
    try {
      upsert(await patchPost(post.id, { status: "approved", scheduled_at: null }));
      notify("Moved back to approved.", "info");
    } catch (error) {
      notify(error.message, "error");
    }
  }

  /** Switched-on platforms of a clip that still need a connected account (X and Instagram are skipped). */
  function missingAccounts(platforms) {
    return [...new Set(platforms)].filter((key) => platformEnabled(accounts, key) && !platformReady(accounts, key));
  }

  function hasLivePlatform(post) {
    return (post.platforms || []).some((key) => platformEnabled(accounts, key));
  }

  /** Schedules one post at a time (YouTube uploads during the request), approving first if needed. */
  async function scheduleAt(post, date, { quiet = false } = {}) {
    let current = post;
    if (current.status === "review" || current.status === "failed") {
      current = await patchPost(current.id, { status: "approved" });
      upsert(current);
    }
    const saved = await patchPost(current.id, { status: "scheduled", scheduled_at: date.toISOString() });
    upsert(saved);
    if (!quiet) notify(`Scheduled for ${formatDateTime(saved.scheduled_at)}.`, "success");
    return saved;
  }

  async function autoSchedule(targets, knownPosts = posts) {
    if (!targets.length) {
      notify("Nothing to schedule yet.", "info");
      return 0;
    }
    if (targets.some((post) => !hasLivePlatform(post))) {
      notify("Some clips only target X or Instagram, which are coming soon. Edit them again for YouTube or LinkedIn.", "error");
      return 0;
    }
    const missing = missingAccounts(targets.flatMap((post) => post.platforms || []));
    if (missing.length) {
      notify(`Connect ${missing.map((key) => PLATFORMS[key]?.name).join(", ")} first. Clips are waiting in the review queue.`, "error");
      return 0;
    }
    const slots = nextSlots(targets.length, knownPosts, slotSettings);
    if (slots.length < targets.length) {
      notify("Add publishing times in Calendar → Publishing slots first.", "error");
      return 0;
    }
    let done = 0;
    let firstError = "";
    for (const [index, post] of targets.entries()) {
      setBusy(`Scheduling ${index + 1} of ${targets.length}…`);
      try {
        await scheduleAt(post, slots[index], { quiet: true });
        done += 1;
      } catch (error) {
        firstError ||= error.message;
      }
    }
    setBusy("");
    if (done) notify(`${done} clip${done === 1 ? "" : "s"} auto-scheduled, starting ${formatDateTime(slots[0])}.`, "success");
    if (firstError) notify(firstError, "error");
    return done;
  }

  async function quickSlot(post) {
    if (!hasLivePlatform(post)) {
      notify("This clip only targets X or Instagram, which are coming soon.", "error");
      return;
    }
    const missing = missingAccounts(post.platforms || []);
    if (missing.length) {
      notify(`Connect ${missing.map((key) => PLATFORMS[key]?.name).join(", ")} before scheduling.`, "error");
      return;
    }
    const [slot] = nextSlots(1, posts, slotSettings);
    if (!slot) {
      notify("Add publishing times in Calendar → Publishing slots first.", "error");
      return;
    }
    setBusy("Scheduling…");
    try { await scheduleAt(post, slot); } catch (error) { notify(error.message, "error"); }
    setBusy("");
  }

  async function disconnect(provider) {
    try {
      await api(`/social/${provider}`, { method: "DELETE" });
      setAccounts(await api("/social/accounts"));
      setConnectTarget("");
      notify(`${PLATFORMS[provider]?.name} disconnected.`, "info");
    } catch (error) {
      notify(error.message, "error");
    }
  }

  /* ---------- derived ---------- */

  const counts = useMemo(() => {
    const by = (status) => posts.filter((post) => post.status === status).length;
    return {
      all: posts.length,
      review: by("review"),
      approved: by("approved"),
      scheduled: by("scheduled"),
      published: by("published"),
      failed: by("failed"),
      videos: new Set(posts.map((post) => post.source_id)).size,
    };
  }, [posts]);

  const app = {
    posts, config, accounts, online, counts, slotSettings, setSlotSettings, job, studio, setStudio,
    reviewFilter, setReviewFilter, busy, navigate, notify,
    actions: {
      chooseFile, clearFile, deleteUpload, generate, approve, approveAll, discard, saveCopy, unschedule, quickSlot,
      autoSchedule, openSchedule: setScheduleTarget, openConnect: setConnectTarget,
    },
  };

  const current = NAV.find((item) => item.key === view) || NAV[0];
  const systemChecks = [
    { label: "Backend", ok: online === true, pending: online === null },
    { label: config?.ai?.provider === "ollama" ? "Local AI" : "AI editor", ok: Boolean(config?.ai_ready), pending: !config },
    { label: "Whisper", ok: Boolean(config?.local_transcription_available), pending: !config },
    { label: "FFmpeg", ok: Boolean(config?.video_rendering_available), pending: !config },
  ];
  const connectedCount = Object.values(accounts).filter((account) => account?.connected).length;

  if (needsPassword) {
    return <PasswordGate onUnlocked={() => { setNeedsPassword(false); loadAll(); }} />;
  }

  return (
    <div className="shell">
      <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
        <a className="brand" href="#/home" onClick={(event) => { event.preventDefault(); navigate("home"); }}>
          <BrandMark />
          <span className="brand-word">clipflow</span>
        </a>

        <button className="sidebar-cta" onClick={() => navigate("studio")}>
          <Icon name="plus" size={16} />
          New video
          <kbd>N</kbd>
        </button>

        <nav className="nav" aria-label="Main">
          {NAV.map((item) => (
            <button key={item.key} className={`nav-item ${view === item.key ? "active" : ""}`} onClick={() => navigate(item.key)}>
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
              {item.key === "review" && counts.review > 0 && <span className="nav-count">{counts.review}</span>}
              {item.key === "calendar" && counts.scheduled > 0 && <span className="nav-count subtle">{counts.scheduled}</span>}
              {item.key === "accounts" && <span className={`nav-dot ${connectedCount ? "on" : ""}`} />}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          {job.generating ? (
            <button className="live-card" onClick={() => navigate("studio")}>
              <span className="live-pulse" />
              <div>
                <strong>Editing your video</strong>
                <small>{job.progress?.detail || "Starting…"}</small>
              </div>
            </button>
          ) : (
            <div className="system-card">
              <div className="system-title">System</div>
              {systemChecks.map((check) => (
                <div className="system-row" key={check.label}>
                  <span className={`sys-dot ${check.pending ? "pending" : check.ok ? "ok" : "bad"}`} />
                  {check.label}
                  <span className="sys-state">{check.pending ? "…" : check.ok ? "Ready" : "Setup"}</span>
                </div>
              ))}
            </div>
          )}
          <div className="profile">
            <span className="avatar">MT</span>
            <div><strong>Manish Talwar</strong><small>Local workspace</small></div>
            <button className="icon-btn" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Toggle theme" title="Toggle theme">
              <Icon name={theme === "dark" ? "sun" : "moon"} size={17} />
            </button>
          </div>
        </div>
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}

      <main className="main">
        <div className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Icon name="menu" /></button>
          <div className="crumbs"><span>Workspace</span><Icon name="chevronRight" size={14} /><strong>{current.label}</strong></div>
          <div className="topbar-right">
            {busy && <span className="busy-pill"><span className="spinner" />{busy}</span>}
            <span className={`mode-pill ${config?.ai?.provider === "ollama" ? "on" : ""}`} title="Free AI, runs on this computer">
              <span />{config?.ai?.label || "Connecting…"}
            </span>
          </div>
        </div>
        {busy && <div className="top-progress" />}

        {online === false && (
          <div className="banner banner-error">
            <Icon name="server" size={18} />
            <div>
              <strong>The FastAPI backend is offline.</strong> Start it with <code>uvicorn app.main:app --port 8000</code> in the backend folder. Reconnecting automatically…
              {loadError && <small>{loadError}</small>}
            </div>
            <button className="btn btn-ghost btn-sm" onClick={loadAll}>Retry</button>
          </div>
        )}

        <div className="page" key={view}>
          {view === "home" && <Home app={app} />}
          {view === "studio" && <Studio app={app} />}
          {view === "review" && <Review app={app} />}
          {view === "calendar" && <CalendarPage app={app} />}
          {view === "accounts" && <Accounts app={app} />}
          {view === "reports" && <Reports app={app} />}
        </div>
      </main>

      <Toasts toasts={toasts} onDismiss={(id) => setToasts((list) => list.filter((toast) => toast.id !== id))} />

      {scheduleTarget && (
        <ScheduleModal
          post={scheduleTarget}
          posts={posts}
          accounts={accounts}
          slotSettings={slotSettings}
          onClose={() => setScheduleTarget(null)}
          onConnect={(key) => { setScheduleTarget(null); navigate("accounts"); setConnectTarget(key); }}
          onSchedule={async (date) => {
            try {
              setBusy("Scheduling…");
              await scheduleAt(scheduleTarget, date);
              setScheduleTarget(null);
            } catch (error) {
              notify(error.message, "error");
            } finally {
              setBusy("");
            }
          }}
        />
      )}
      {connectTarget && (
        <ConnectModal
          platform={connectTarget}
          account={accounts[connectTarget]}
          onClose={() => setConnectTarget("")}
          onDisconnect={() => disconnect(connectTarget)}
          notify={notify}
        />
      )}
      <ShortcutN onNew={() => navigate("studio")} />
    </div>
  );
}

/** Shown when the hosted backend has APP_PASSWORD set and this browser isn't signed in yet. */
function PasswordGate({ onUnlocked }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (!password.trim()) return;
    setChecking(true);
    setError("");
    try {
      await login(password);
      onUnlocked();
    } catch (failure) {
      setError(failure.status === 401 ? "Wrong password. Try again." : failure.message || "Could not reach the backend.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="gate">
      <form className="gate-card card" onSubmit={submit}>
        <BrandMark />
        <h1>Clipflow</h1>
        <p>This workspace is private. Enter the password to continue.</p>
        <label className="field">
          <span>Password</span>
          <input type="password" autoFocus autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        {error && <div className="gate-error">{error}</div>}
        <button className="btn btn-primary" type="submit" disabled={checking || !password.trim()}>
          {checking ? "Checking…" : "Unlock"}
        </button>
      </form>
    </div>
  );
}

function ShortcutN({ onNew }) {
  useEffect(() => {
    const onKey = (event) => {
      const tag = event.target?.tagName;
      if (event.key.toLowerCase() === "n" && !event.metaKey && !event.ctrlKey && !event.altKey && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        onNew();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNew]);
  return null;
}
