import { useEffect, useMemo, useRef, useState } from "react";

const API = "/api";
const PLATFORMS = {
  youtube: { name: "YouTube Shorts", icon: "▶", className: "youtube" },
  linkedin: { name: "LinkedIn", icon: "in", className: "linkedin" },
  x: { name: "X", icon: "𝕏", className: "x" },
};
const NAV = [
  ["overview", "Overview", "▦"],
  ["create", "Create content", "＋"],
  ["review", "Approval queue", "☷"],
  ["calendar", "Schedule", "▣"],
  ["reports", "Reports", "▥"],
  ["channels", "Social accounts", "▤"],
];

async function api(path, options = {}) {
  const response = await fetch(`${API}${path}`, options);
  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) throw new Error(body?.detail || `Request failed (${response.status}).`);
  return body;
}

function Glyph({ name, className = "" }) {
  const paths = {
    video: <><rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3M8 9l5 3-5 3z"/></>,
    upload: <><path d="M12 16V4m0 0L7 9m5-5 5 5M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/></>,
    bell: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,
    check: <><path d="m5 12 4 4L19 6"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    trend: <><path d="m3 17 6-6 4 3 8-9M15 5h6v6"/></>,
    close: <><path d="m6 6 12 12M18 6 6 18"/></>,
  };
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true">{paths[name] || <path d="M12 5v14M5 12h14"/>}</svg>;
}

function App() {
  const [view, setView] = useState("overview");
  const [posts, setPosts] = useState([]);
  const [config, setConfig] = useState(null);
  const [backendOnline, setBackendOnline] = useState(false);
  const [loadMessage, setLoadMessage] = useState("");
  const [file, setFile] = useState(null);
  const [fileId, setFileId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [selectedPlatforms, setSelectedPlatforms] = useState(["youtube", "linkedin", "x"]);
  const [accounts, setAccounts] = useState({});
  const [filter, setFilter] = useState("all");
  const [toast, setToast] = useState("");
  const [schedulePost, setSchedulePost] = useState(null);
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("10:00");
  const [connectPlatform, setConnectPlatform] = useState("");
  const [mobileMenu, setMobileMenu] = useState(false);
  const fileRef = useRef(null);
  const toastTimer = useRef(null);

  const pendingCount = useMemo(() => posts.filter((post) => post.status === "review").length, [posts]);
  const clipCount = posts.length;
  const videoCount = new Set(posts.map((post) => post.source_id)).size;
  const publishedCount = posts.filter((post) => post.status === "published").length;

  useEffect(() => {
    let alive = true;
    Promise.all([api("/health"), api("/config"), api("/posts"), api("/social/accounts")])
      .then(([health, settings, savedPosts, socialAccounts]) => {
        if (!alive) return;
        setBackendOnline(health.status === "ok");
        setConfig(settings);
        setPosts(savedPosts);
        setAccounts(socialAccounts);
      })
      .catch((error) => {
        if (!alive) return;
        setBackendOnline(false);
        setLoadMessage(error.message || "FastAPI is not running yet.");
      });
    return () => { alive = false; };
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    if (connected) {
      api("/social/accounts").then(setAccounts).catch(() => {});
      notify(`${PLATFORMS[connected]?.name || "Account"} connected.`);
      window.history.replaceState({}, "", window.location.pathname);
    }
    if (params.get("connect") === "cancelled") {
      notify("Account connection was cancelled.");
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  function notify(message) {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3100);
  }

  function navigate(next) {
    setView(next);
    setMobileMenu(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function refreshPosts() {
    const savedPosts = await api("/posts");
    setPosts(savedPosts);
  }

  async function chooseFile(nextFile) {
    if (!nextFile) return;
    const supportedExtension = /\.(mp4|mov|webm|m4v)$/i.test(nextFile.name);
    if (!nextFile.type.startsWith("video/") && !supportedExtension) {
      notify("Please choose a video file (MP4, MOV, WEBM or M4V).");
      return;
    }
    setFile(nextFile);
    setFileId("");
    setUploading(true);
    try {
      const data = new FormData();
      data.append("video", nextFile);
      const uploaded = await api("/upload", { method: "POST", body: data });
      setFileId(uploaded.file_id);
      notify("Video uploaded to your local FastAPI server.");
    } catch (error) {
      setFile(null);
      notify(error.message || "Upload failed. Is the FastAPI server running?");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function generate() {
    if (!fileId) {
      notify("Upload a video first.");
      return;
    }
    if (!selectedPlatforms.length) {
      notify("Choose at least one platform.");
      return;
    }
    setGenerating(true);
    try {
      const data = await api("/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_id: fileId, prompt, platforms: selectedPlatforms, clip_count: 6 }),
      });
      await refreshPosts();
      setFile(null);
      setFileId("");
      setPrompt("");
      const warningText = data.warnings?.length ? ` Not applied: ${data.warnings.join(", ")}` : "";
      notify(data.mode === "claude-video-edit" ? `${data.posts.length} clips ready for review.${warningText}` : "Clip generation finished.");
      navigate("review");
    } catch (error) {
      notify(error.message || "Could not create drafts.");
    } finally {
      setGenerating(false);
    }
  }

  async function updatePost(id, patch) {
    try {
      const updated = await api(`/posts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      setPosts((current) => current.map((post) => post.id === id ? updated : post));
      return updated;
    } catch (error) {
      notify(error.message || "Could not update this draft.");
      return null;
    }
  }

  async function approve(id) {
    const updated = await updatePost(id, { status: "approved" });
    if (updated) notify("Approved. Set a publish time when you're ready.");
  }

  async function approveAll() {
    const waiting = posts.filter((post) => post.status === "review");
    for (const post of waiting) await updatePost(post.id, { status: "approved" });
    notify(waiting.length ? `${waiting.length} drafts approved.` : "No drafts are waiting for approval.");
  }

  async function discard(id) {
    try {
      await api(`/posts/${id}`, { method: "DELETE" });
      setPosts((current) => current.filter((post) => post.id !== id));
      notify("Draft discarded.");
    } catch (error) {
      notify(error.message || "Could not discard draft.");
    }
  }

  function openSchedule(post) {
    if (post.status !== "approved") {
      notify("Approve this draft before scheduling it.");
      return;
    }
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    setScheduleDate(`${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`);
    setScheduleTime("10:00");
    setSchedulePost(post);
  }

  async function saveSchedule() {
    if (!schedulePost || !scheduleDate || !scheduleTime) return;
    const scheduledAt = new Date(`${scheduleDate}T${scheduleTime}`).toISOString();
    if (new Date(scheduledAt) <= new Date()) {
      notify("Choose a future date and time.");
      return;
    }
    const saved = await updatePost(schedulePost.id, { status: "scheduled", scheduled_at: scheduledAt });
    if (saved) {
      setSchedulePost(null);
      notify("Scheduled. YouTube will publish at that time; X and LinkedIn use the running backend.");
    }
  }

  async function disconnectAccount(provider) {
    try {
      await api(`/social/${provider}`, { method: "DELETE" });
      setAccounts(await api("/social/accounts"));
      setConnectPlatform("");
      notify(`${PLATFORMS[provider]?.name} disconnected.`);
    } catch (error) {
      notify(error.message || "Could not disconnect this account.");
    }
  }

  function togglePlatform(platform) {
    setSelectedPlatforms((current) => current.includes(platform) ? current.filter((item) => item !== platform) : [...current, platform]);
  }

  async function updateCopy(post, platform, text) {
    const nextCopy = { ...post.copy, [platform]: text };
    await updatePost(post.id, { copy: nextCopy });
  }

  const pageNames = { overview: "Overview", create: "Create content", review: "Approval queue", calendar: "Schedule", reports: "Reports", channels: "Social accounts" };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? "mobile-open" : ""}`}>
        <a className="brand" href="#overview" onClick={(event) => { event.preventDefault(); navigate("overview"); }}><span className="brand-mark">▶</span><span className="brand-name">clipflow<span>.</span></span></a>
        <div className="workspace-switcher"><div className="workspace-avatar">M</div><div className="workspace-copy"><strong>My workspace</strong><small>Local workspace</small></div><span className="chevron">⌄</span></div>
        <div className="side-label">WORKSPACE</div>
        <nav className="nav-group" aria-label="Main navigation">
          {NAV.slice(0, 5).map(([key, label, icon]) => <button key={key} className={`nav-link ${view === key ? "active" : ""}`} onClick={() => navigate(key)}><span className="nav-icon">{icon}</span>{label}{key === "review" && pendingCount > 0 && <span className="nav-count">{pendingCount}</span>}{key === "create" && <span className="nav-badge">New</span>}</button>)}
        </nav>
        <div className="side-label side-label-spaced">PUBLISHING</div>
        <nav className="nav-group" aria-label="Publishing navigation">
          <button className={`nav-link ${view === "channels" ? "active" : ""}`} onClick={() => navigate("channels")}><span className="nav-icon">▤</span>Social accounts<span className="connection-dot"></span></button>
        </nav>
        <div className="sidebar-bottom"><div className="help-card"><div className="help-icon">✦</div><strong>Your next great clip<br/>is one prompt away.</strong><button className="help-link" onClick={() => navigate("create")}>Create a video <span>→</span></button></div><div className="profile-button"><span className="profile-avatar">MT</span><span className="profile-copy"><strong>Manish Talwar</strong><small>Personal workspace</small></span><span className="more-icon">•••</span></div></div>
      </aside>

      <main className="main-content">
        <header className="topbar"><button className="mobile-menu-button" onClick={() => setMobileMenu((value) => !value)} aria-label="Open menu">☰</button><div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><strong>{pageNames[view]}</strong></div><div className="top-actions"><span className={`demo-pill ${config?.mode === "claude-video-edit" ? "claude-pill" : ""}`}><span></span>{config?.mode === "claude-video-edit" ? "CLAUDE EDIT ON" : "LOCAL DEMO"}</span><button className="icon-button" onClick={() => notify("You're all caught up.")} aria-label="Notifications"><Glyph name="bell"/><i/></button><button className="top-avatar" aria-label="Account">M</button></div></header>

        {!backendOnline && <div className="backend-banner"><span>!</span><div><strong>FastAPI backend is offline.</strong> Start the backend using the setup steps in README. {loadMessage && <small>{loadMessage}</small>}</div></div>}

        <div className="page-view active-view">
        {view === "overview" && <>
          <div className="page-heading"><div><div className="eyebrow">{new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" }).format(new Date()).toUpperCase()}</div><h1>Good morning, Manish <span className="wave">✋</span></h1><p className="heading-subtitle">Turn one video into a week of great content.</p></div><button className="button button-primary" onClick={() => navigate("create")}><span className="button-plus">＋</span> Create new content</button></div>
          <Stats videos={videoCount} clips={clipCount} pending={pendingCount} published={publishedCount}/>
          <div className="dashboard-grid"><CreatePanel {...{ file, fileId, uploading, generating, prompt, setPrompt, selectedPlatforms, togglePlatform, chooseFile, generate, fileRef, notify, config }} /><section className="panel activity-panel"><div className="panel-heading"><div><span className="section-kicker">YOUR CONTENT</span><h2>Recent activity</h2></div><button className="text-button" onClick={() => navigate("review")}>View all <span>→</span></button></div><Activity posts={posts} onCreate={() => navigate("create")}/></section></div>
          <ApprovalQueue posts={posts} onApprove={approve} onOpen={() => navigate("review")} onSchedule={openSchedule}/>
          <footer className="page-footer"><span>Made for creators who have more to say.</span><span><i className={`footer-dot ${backendOnline ? "" : "offline"}`}></i>{backendOnline ? "FastAPI connected" : "Waiting for backend"}</span></footer>
        </>}

        {view === "create" && <><div className="page-heading"><div><div className="eyebrow">CONTENT STUDIO</div><h1>Create content</h1><p className="heading-subtitle">Upload a video and tell AI what you want to make.</p></div></div><div className="studio-layout"><CreatePanel {...{ file, fileId, uploading, generating, prompt, setPrompt, selectedPlatforms, togglePlatform, chooseFile, generate, fileRef, notify, config }} expanded/><aside className="studio-aside panel"><span className="section-kicker">HOW IT WORKS</span><h2>One video.<br/>Many moments.</h2><HowStep number="01" title="Upload a video" text="Choose a recording from your computer."/><HowStep number="02" title="Give it direction" text="Tell AI your audience, tone and what to find."/><HowStep number="03" title="Review and publish" text="Approve drafts before scheduling them."/><div className="aside-note"><span>✦</span> Every post waits for your approval. Connect your accounts to schedule a real upload.</div></aside></div></>}

        {view === "review" && <><div className="page-heading"><div><div className="eyebrow">YOUR WORKFLOW</div><h1>Approval queue</h1><p className="heading-subtitle">Review every post before it gets scheduled.</p></div><button className="button button-soft" disabled={!pendingCount} onClick={approveAll}>Approve all</button></div><div className="filter-row">{[["all","All content"],["review","Needs review"],["approved","Approved"],["scheduled","Scheduled"]].map(([key,label])=><button key={key} className={`filter-pill ${filter===key?"active":""}`} onClick={()=>setFilter(key)}>{label} <span>{key==="all"?posts.length:posts.filter(post=>post.status===key).length}</span></button>)}</div><div className="review-cards">{posts.filter(post=>filter==="all"||post.status===filter).length===0?<Empty title={posts.length?"Nothing in this filter":"Your approval queue is clear"} text={posts.length?"Choose another filter or create new content.":"Upload a video and drafts will appear here for review."} action={() => navigate("create")} actionText="Create content"/>:posts.filter(post=>filter==="all"||post.status===filter).map(post=><ReviewCard key={post.id} post={post} onApprove={approve} onDiscard={discard} onSchedule={openSchedule} onUpdateCopy={updateCopy}/>)}</div></>}

        {view === "calendar" && <><div className="page-heading"><div><div className="eyebrow">PUBLISHING PLAN</div><h1>Schedule</h1><p className="heading-subtitle">Posts approved and waiting for their publish time.</p></div><button className="button button-soft" onClick={()=>navigate("review")}>Review queue →</button></div><ScheduleList posts={posts} onUnschedule={(post)=>updatePost(post.id,{status:"approved",scheduled_at:null})}/></>}

        {view === "reports" && <Reports posts={posts} notify={notify}/>}

        {view === "channels" && <Channels accounts={accounts} onConnect={setConnectPlatform}/>}
        </div>
      </main>

      {toast && <div className="toast" role="status">{toast}</div>}
      {schedulePost && <div className="modal-backdrop" role="presentation" onMouseDown={(event)=>event.target===event.currentTarget&&setSchedulePost(null)}><div className="modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={()=>setSchedulePost(null)} aria-label="Close"><Glyph name="close"/></button><span className="section-kicker">ALMOST THERE</span><h2>Schedule your post</h2><p>Choose when this approved post should go out.</p><label className="modal-label" htmlFor="scheduleDate">DATE</label><input id="scheduleDate" type="date" value={scheduleDate} onChange={event=>setScheduleDate(event.target.value)}/><label className="modal-label" htmlFor="scheduleTime">TIME</label><input id="scheduleTime" type="time" value={scheduleTime} onChange={event=>setScheduleTime(event.target.value)}/><div className="modal-actions"><button className="button button-soft" onClick={()=>setSchedulePost(null)}>Cancel</button><button className="button button-primary" onClick={saveSchedule}>Save schedule →</button></div></div></div>}
      {connectPlatform && <ConnectModal platform={connectPlatform} account={accounts[connectPlatform]} onClose={()=>setConnectPlatform("")} onDisconnect={()=>disconnectAccount(connectPlatform)}/>}
    </div>
  );
}

function Stats({ videos, clips, pending, published }) {
  return <div className="stats-grid"><Stat label="VIDEOS PROCESSED" value={videos} icon="video" tone="purple" foot="Saved by the API"/><Stat label="CLIP DRAFTS" value={clips} icon="▣" tone="mint" foot={`${pending} pending review`}/><Stat label="PUBLISHED POSTS" value={published} icon="check" tone="blue" foot="Scheduled and published status"/><Stat label="TOTAL REACH" value="—" icon="trend" tone="peach" foot="After analytics are connected"/></div>;
}

function Stat({ label, value, icon, tone, foot }) {
  return <article className="stat-card"><div className="stat-top"><span className="stat-label">{label}</span><span className={`stat-icon ${tone}`}>{["video","check","trend"].includes(icon)?<Glyph name={icon}/>:icon}</span></div><div className="stat-value">{value}</div><div className="stat-foot"><span className="stat-muted">{foot}</span></div></article>;
}

function CreatePanel(props) {
  const { file, fileId, uploading, generating, prompt, setPrompt, selectedPlatforms, togglePlatform, chooseFile, generate, fileRef, expanded, config } = props;
  const [dragging, setDragging] = useState(false);
  return <section className={`panel create-panel ${expanded?"expanded-create":""}`}>
    <div className="panel-heading"><div><span className="section-kicker">{expanded?"STEP 1 · YOUR VIDEO":"LET'S MAKE SOMETHING"}</span><h2>{expanded?"Upload a video":"Start with a video"}</h2></div><span className="step-chip"><span>1</span> of 3</span></div>
    <label className={`upload-zone ${dragging?"dragging":""}`} onDragOver={event=>{event.preventDefault();setDragging(true)}} onDragLeave={()=>setDragging(false)} onDrop={event=>{event.preventDefault();setDragging(false);chooseFile(event.dataTransfer.files?.[0])}}>
      <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/webm,video/x-m4v" hidden onChange={event=>chooseFile(event.target.files?.[0])}/>
      <span className="upload-icon"><Glyph name="upload"/></span>
      <strong>{uploading?"Uploading video…":file?"Video uploaded": "Drop your video here"}</strong>
      <span>{file?file.name:"or "}<em>{!file&&"browse files"}</em>{!file&&" from your computer"}</span>
      <small>MP4, MOV, WEBM or M4V · up to 2 GB · saved on this computer</small>
      {file&&fileId&&<span className="upload-success">✓ Ready for draft generation</span>}
    </label>
    <button className="drive-import-button" onClick={()=>props.notify("Google Drive OAuth is not configured yet. Local video upload works now.")}><span className="drive-icon">G</span> or choose a video from <strong>Google Drive</strong></button>
    <div className="prompt-block"><label htmlFor={expanded?"prompt-expanded":"prompt-main"}>TELL AI HOW TO EDIT <span className="optional-tag">OPTIONAL</span></label><textarea id={expanded?"prompt-expanded":"prompt-main"} rows={expanded?5:3} maxLength={500} value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder="e.g. Make 2 square clips about the funniest moments. Use yellow subtitles near the top and keep the full frame visible."/><div className="prompt-bottom"><span><span className="tiny-sparkle">✦</span> Prompt can change clips, format, background and subtitles</span><span>{prompt.length} / 500</span></div></div>
    <div className="create-footer"><div className="platform-selection"><span>CREATE FOR</span>{Object.entries(PLATFORMS).map(([key,platform])=><button type="button" key={key} className={`mini-platform ${selectedPlatforms.includes(key)?"selected":""}`} title={platform.name} onClick={()=>togglePlatform(key)}><span className={`platform-symbol ${platform.className}`}>{platform.icon}</span></button>)}</div><button className="button button-dark" disabled={!fileId||uploading||generating||!selectedPlatforms.length} onClick={generate}><span className="sparkles-button">{generating?"◌":"✦"}</span>{generating?"Editing video…":"Edit video"}<span className="button-arrow">→</span></button></div>
    <div className="mode-note"><span>✦</span>{!config?"Connecting to the video editor…":!config.claude_configured?"Add an Anthropic API key in backend/.env to use Claude for prompt-based edits.":!config.local_transcription_available||!config.video_rendering_available?"Install the backend requirements and FFmpeg to enable transcription and clip rendering.":"Claude reads your prompt and sample frames. Whisper finds spoken words; FFmpeg renders supported edits."}</div>
  </section>;
}

function PlatformIcons({ platforms = [] }) {
  return <span className="platform-icons">{platforms.map(key=><span key={key} className={`platform-symbol ${PLATFORMS[key]?.className||""}`} title={PLATFORMS[key]?.name}>{PLATFORMS[key]?.icon||"•"}</span>)}</span>;
}

function Activity({ posts, onCreate }) {
  if (!posts.length) return <div className="empty-state"><div className="empty-art"><i>▶</i><i>✦</i><i>▤</i></div><strong>Your content will show up here</strong><p>Upload a video and start building your first drafts.</p><button className="text-button empty-cta" onClick={onCreate}>Create your first clips →</button></div>;
  return <div className="activity-list">{posts.slice(0,4).map(post=><div className="activity-item" key={post.id}><div className="queue-thumb"><span>▶</span></div><div><strong>{post.title}</strong><small>{post.source} · {post.duration}</small></div><Status status={post.status}/></div>)}</div>;
}

function ApprovalQueue({ posts, onApprove, onOpen, onSchedule }) {
  const pending = posts.filter(post=>post.status==="review").slice(0,3);
  return <section className="panel queue-panel"><div className="panel-heading"><div><span className="section-kicker">UP NEXT</span><h2>Approval queue <span className="heading-count">{posts.filter(post=>post.status==="review").length}</span></h2></div><button className="text-button" onClick={onOpen}>Open queue →</button></div>{pending.length?pending.map(post=><div className="queue-row" key={post.id}><div className="queue-thumb"><span>▶</span></div><div className="queue-info"><strong>{post.title}</strong><small><PlatformIcons platforms={post.platforms}/> {post.source} · {post.duration}</small></div><Status status={post.status}/><button className="tiny-button approve" onClick={()=>onApprove(post.id)}>Approve</button></div>):<div className="queue-empty"><span className="queue-empty-icon">☷</span><div><strong>Nothing waiting for approval</strong><p>New drafts will appear here after generation.</p></div><span className="queue-illustration">✦</span></div>}</section>;
}

function ReviewCard({ post, onApprove, onDiscard, onSchedule, onUpdateCopy }) {
  return <article className="review-card"><div className="review-visual">{post.clip_url?<video className="review-video" controls preload="metadata" src={post.clip_url}/> : <><span className="review-play">▶</span><span className="review-length">NO CLIP</span></>}</div><div className="review-content"><div className="review-title-line"><h2>{post.title}</h2><Status status={post.status}/></div><div className="review-meta">From {post.source} · {post.duration} · <PlatformIcons platforms={post.platforms}/></div>{post.reason&&<p className="clip-reason">{post.reason}</p>}<div className="review-copy-grid">{post.platforms.map(platform=><label className="copy-card" key={platform}><span className="copy-card-heading"><i className={`platform-symbol ${PLATFORMS[platform]?.className}`}>{PLATFORMS[platform]?.icon}</i>{PLATFORMS[platform]?.name}</span><textarea defaultValue={post.copy?.[platform]||""} onBlur={event=>event.target.value!==post.copy?.[platform]&&onUpdateCopy(post,platform,event.target.value)} aria-label={`${PLATFORMS[platform]?.name} post text`}/></label>)}</div><div className="review-actions"><div className="review-action-left"><button className="tiny-button danger" onClick={()=>onDiscard(post.id)}>Discard</button></div><div className="review-action-right">{post.status==="review"&&<button className="tiny-button approve" onClick={()=>onApprove(post.id)}>✓ Approve</button>}{post.status==="approved"&&<button className="tiny-button schedule" onClick={()=>onSchedule(post)}>◷ Schedule</button>}{post.status==="scheduled"&&<span className="status-chip scheduled">◷ {formatDate(post.scheduled_at)}</span>}</div></div></div></article>;
}

function ScheduleList({ posts, onUnschedule }) {
  const items = posts.filter(post=>post.status==="scheduled").sort((a,b)=>new Date(a.scheduled_at)-new Date(b.scheduled_at));
  if (!items.length) return <div className="schedule-list panel"><Empty title="No posts scheduled yet" text="Approve a draft and choose when it should publish."/></div>;
  return <div className="schedule-list panel">{items.map(post=><div className="scheduled-row" key={post.id}><div className="scheduled-date">{formatDate(post.scheduled_at)}<small>{formatTime(post.scheduled_at)}</small></div><div className="queue-thumb"><span>▶</span></div><div><strong>{post.title}</strong><div className="schedule-platforms">{post.platforms.map(key=><span key={key}>{PLATFORMS[key]?.name}</span>)}</div></div><button className="tiny-button" onClick={()=>onUnschedule(post)}>Unschedule</button></div>)}</div>;
}

function Channels({ accounts, onConnect }) {
  const items = [
    ["youtube","YouTube","Schedule Shorts and measure views and watch time."],
    ["linkedin","LinkedIn","Share video posts with your professional network."],
    ["x","X","Post clips with platform-ready copy and hashtags."],
  ];
  return <><div className="page-heading"><div><div className="eyebrow">CONNECTED ACCOUNTS</div><h1>Social accounts</h1><p className="heading-subtitle">Connect channels to publish approved clips automatically.</p></div></div><div className="channel-grid">{items.map(([key,title,desc])=>{const account=accounts?.[key]||{};return <article className="channel-card" key={key}><div className="channel-top"><span className={`channel-brand ${key}`}>{PLATFORMS[key].icon}</span><span className="channel-status">{account.connected?`Connected${account.display_name?` · ${account.display_name}`:""}`:"Not connected"}</span></div><h2>{title}</h2><p>{account.note||desc}</p><button className="button button-outline" onClick={()=>onConnect(key)}>{account.connected?"Manage account →":"Connect account →"}</button></article>})}</div><div className="security-note"><span>⌑</span><div><strong>Private sign-in</strong><p>Tokens are encrypted and saved on this computer. Each platform must allow the developer app and requested permissions.</p></div><span className="secure-lock">⌑ Encrypted tokens</span></div></>;
}

function ConnectModal({ platform, account, onClose, onDisconnect }) {
  const name = PLATFORMS[platform]?.name || platform;
  const redirect = `http://localhost:8000/api/social/${platform}/callback`;
  const setup = {
    youtube: "Create Google OAuth web credentials and enable YouTube Data API.",
    x: "Create an X OAuth 2.0 web app with read/write and media permissions. X charges for creating posts.",
    linkedin: "Create a LinkedIn app and request the Community Management posting permission; LinkedIn reviews access.",
  }[platform];
  return <div className="modal-backdrop" role="presentation" onMouseDown={event=>event.target===event.currentTarget&&onClose()}><div className="modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={onClose} aria-label="Close"><Glyph name="close"/></button><span className="section-kicker">ACCOUNT CONNECTION</span><h2>{account?.connected?`${name} connected`:`Connect ${name}`}</h2><p>{account?.connected?`This app is connected to ${account.display_name||`your ${name} account`}.`:setup}</p><div className="connection-requirements"><strong>Developer app callback URL</strong><code>{redirect}</code><p>Add this exact address to the platform app. Put its client ID and secret in <code>backend/.env</code>, then restart FastAPI.</p>{platform==="x"&&<p>Each X post creation currently costs money. X publishing stays off until you deliberately enable it in the local .env.</p>}{platform==="linkedin"&&<p>LinkedIn may require business verification and app review before posting permission is granted.</p>}</div><div className="modal-actions">{account?.connected?<button className="button button-soft" onClick={onDisconnect}>Disconnect</button>:<button className="button button-primary" disabled={!account?.configured} onClick={()=>window.location.assign(`/api/social/${platform}/connect`)}>{account?.configured?`Continue to ${name} →`:"Add developer app details first"}</button>}<button className="button button-soft" onClick={onClose}>Close</button></div></div></div>;
}

function Reports({ posts, notify }) {
  const published = posts.filter(post=>post.status==="published").length;
  return <><div className="page-heading"><div><div className="eyebrow">THE NUMBERS</div><h1>Weekly report</h1><p className="heading-subtitle">See how your content is performing across platforms.</p></div><button className="button button-soft" onClick={()=>notify("Analytics APIs are not connected yet.")}>Download report ↓</button></div><div className="report-callout"><span className="report-callout-icon">✦</span><div><strong>Your first report is on its way</strong><p>Connect social accounts and publish posts to collect weekly performance data.</p></div><span className="report-callout-tag">EVERY MONDAY</span></div><div className="stats-grid report-stats"><Stat label="TOTAL VIEWS" value="—" icon="trend" tone="purple" foot="Analytics not connected"/><Stat label="ENGAGEMENT" value="—" icon="check" tone="mint" foot="Likes, comments and shares"/><Stat label="PUBLISHED POSTS" value={published} icon="video" tone="blue" foot="Across platforms"/></div><div className="report-grid"><section className="panel chart-panel"><div className="panel-heading"><div><span className="section-kicker">PERFORMANCE</span><h2>Views over time</h2></div><span className="period-selector">Last 7 days⌄</span></div><div className="chart-placeholder"><div className="chart-y-labels"><span>4k</span><span>3k</span><span>2k</span><span>1k</span><span>0</span></div><svg viewBox="0 0 680 210" preserveAspectRatio="none" aria-label="Example chart"><defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#7964f6" stopOpacity=".18"/><stop offset="100%" stopColor="#7964f6" stopOpacity="0"/></linearGradient></defs><path d="M0 172 C42 156 55 162 94 137 S155 154 190 115 S245 133 285 93 S345 121 385 75 S450 93 490 51 S555 68 594 31 S642 54 680 12 V210 H0Z" fill="url(#fill)"/><path d="M0 172 C42 156 55 162 94 137 S155 154 190 115 S245 133 285 93 S345 121 385 75 S450 93 490 51 S555 68 594 31 S642 54 680 12" fill="none" stroke="#7964f6" strokeWidth="3" strokeDasharray="7 8"/></svg><div className="chart-empty-overlay"><span>Example only · no analytics data</span></div><div className="chart-x-labels"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div></div></section><section className="panel platform-panel"><div className="panel-heading"><div><span className="section-kicker">BY PLATFORM</span><h2>Where viewers are</h2></div></div><div className="platform-report-empty"><span>◌</span><strong>Connect your accounts</strong><p>Platform insights will show here when analytics are configured.</p></div></section></div></>;
}

function Status({ status }) {
  const label = { review: "Needs review", approved: "Approved", scheduled: "Scheduled", published: "Published", failed: "Needs attention" }[status] || status;
  return <span className={`status-chip ${status}`}>{label}</span>;
}

function HowStep({ number, title, text }) {
  return <div className="how-step"><span>{number}</span><div><strong>{title}</strong><p>{text}</p></div></div>;
}

function Empty({ title, text, action, actionText }) {
  return <div className="large-empty"><div className="empty-art large"><i>▶</i><i>✦</i><i>▤</i></div><h2>{title}</h2><p>{text}</p>{action&&<button className="button button-primary" onClick={action}>{actionText} →</button>}</div>;
}

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString([], { month: "short", day: "numeric", weekday: "short" });
}

function formatTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export default App;
