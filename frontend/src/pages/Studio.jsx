import { useEffect, useRef, useState } from "react";
import { Icon, PlatformLogo } from "../components/icons.jsx";
import { Button, PageHeader, ProgressBar, Segmented, Toggle } from "../components/ui.jsx";
import { PLATFORMS, PLATFORM_KEYS, api, formatBytes, formatDate, formatTime, nextSlots, platformEnabled, platformReady } from "../lib/api.js";

const RECIPES = [
  { label: "Viral hooks", icon: "zap", text: "Find the moments with the strongest hooks: surprising statements, bold opinions or emotional peaks. Start each clip right on the hook." },
  { label: "Podcast highlights", icon: "mic", text: "Pick the most insightful, self-contained answers. Each clip should make sense without any extra context." },
  { label: "Key takeaways", icon: "layers", text: "Find practical tips and clear takeaways someone can use right away. Skip intros, greetings and filler." },
  { label: "Funny moments", icon: "sparkles", text: "Find the funniest, most entertaining moments with a clear setup and payoff." },
];

const STAGES = [
  { key: "upload", label: "Video uploaded", icon: "upload" },
  { key: "transcribing", label: "Transcribing speech", icon: "mic", hint: "Whisper runs on this computer" },
  { key: "analyzing", label: "Finding moments", icon: "eye", hint: "Scoring every sentence in the transcript" },
  { key: "planning", label: "Planning the edit", icon: "brain", hint: "Free local AI picks clips and writes captions" },
  { key: "rendering", label: "Rendering clips", icon: "scissors", hint: "FFmpeg cuts, reframes and subtitles" },
];
const STAGE_INDEX = { starting: 1, transcribing: 1, analyzing: 2, planning: 3, rendering: 4, done: 5 };

function useElapsed(active, startedAt) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  if (!active || !startedAt) return "0:00";
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function Studio({ app }) {
  const { job, studio, setStudio, config, accounts, posts, slotSettings, setSlotSettings, actions, navigate, online } = app;
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);
  const elapsed = useElapsed(job.generating, job.startedAt);
  const set = (patch) => setStudio((current) => ({ ...current, ...patch }));

  const togglePlatform = (key) =>
    set({ platforms: studio.platforms.includes(key) ? studio.platforms.filter((item) => item !== key) : [...studio.platforms, key] });

  const livePlatforms = studio.platforms.filter((key) => platformEnabled(accounts, key));
  const missing = livePlatforms.filter((key) => !platformReady(accounts, key));
  const previewSlots = nextSlots(Math.min(studio.clipCount, 3), posts, slotSettings);

  const blockers = [
    online === false && "Start the FastAPI backend.",
    config && !config.video_rendering_available && "Install FFmpeg (with ffprobe).",
    config && !config.local_transcription_available && "Install backend requirements (faster-whisper).",
    !job.file && "Upload a video.",
    job.uploading && "Wait for the upload to finish.",
    !livePlatforms.length && "Choose YouTube or LinkedIn.",
  ].filter(Boolean);

  const stageIndex = job.generating ? STAGE_INDEX[job.progress?.stage] ?? 1 : 0;
  const renderShare = job.progress?.stage === "rendering" && job.progress.total ? job.progress.current / job.progress.total : 0;
  const overall = job.generating ? Math.min(0.97, (stageIndex - 1 + renderShare) / 4 * 0.9 + 0.08) : 0;

  return (
    <>
      <PageHeader
        eyebrow="Studio"
        title={<>Turn one video into <em>scroll-stopping clips</em></>}
        subtitle="Upload, describe the edit in plain words, and the AI cuts, reframes and captions it for you."
      />

      <div className="studio">
        <div className="studio-main">
          {/* STEP 1 */}
          <section className="card step">
            <div className="step-head">
              <span className="step-num">1</span>
              <div><h2>Source video</h2><p>MP4, MOV, WEBM or M4V, up to 2 GB. Stays on this computer.</p></div>
            </div>

            {job.file ? (
              <div className="source">
                <video className="source-video" src={job.previewUrl} controls muted playsInline preload="metadata" />
                <div className="source-info">
                  <div className="source-name"><Icon name="film" size={16} /><strong title={job.file.name}>{job.file.name}</strong></div>
                  <span className="muted small">{formatBytes(job.file.size)}</span>
                  {job.uploading ? (
                    <div className="upload-state">
                      <ProgressBar value={job.uploadPct} />
                      <span className="small">Uploading… {Math.round(job.uploadPct * 100)}%</span>
                    </div>
                  ) : (
                    <span className="ok-line"><Icon name="checkCircle" size={16} /> Uploaded and ready to edit</span>
                  )}
                  {!job.generating && (
                    <div className="source-actions">
                      <Button size="sm" variant="ghost" icon="refresh" onClick={() => fileRef.current?.click()}>Replace</Button>
                      <Button size="sm" variant="ghost" icon="trash" onClick={() => actions.clearFile()}>Remove</Button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div
                role="button"
                tabIndex={0}
                aria-label="Choose a video to upload"
                className={`dropzone ${dragging ? "dragging" : ""}`}
                onClick={() => fileRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    fileRef.current?.click();
                  }
                }}
                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => { event.preventDefault(); setDragging(false); actions.chooseFile(event.dataTransfer.files?.[0]); }}
              >
                <span className="drop-icon"><Icon name="upload" size={26} /></span>
                <strong>Drop your video here</strong>
                <span>or <u>browse your computer</u></span>
                <small>Talks, podcasts, interviews, tutorials and vlogs work best: clear speech helps the AI find moments.</small>
              </div>
            )}
            <input
              ref={fileRef}
              type="file"
              hidden
              accept="video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v"
              onChange={(event) => { actions.chooseFile(event.target.files?.[0]); event.target.value = ""; }}
            />
          </section>

          {/* STEP 2 */}
          <section className="card step">
            <div className="step-head">
              <span className="step-num">2</span>
              <div><h2>Describe the edit</h2><p>Write it like you'd brief a human editor. Pick a recipe to start.</p></div>
            </div>
            <div className="recipes">
              {RECIPES.map((recipe) => (
                <button key={recipe.label} className={`recipe ${studio.prompt === recipe.text ? "active" : ""}`} onClick={() => set({ prompt: recipe.text })}>
                  <Icon name={recipe.icon} size={15} />{recipe.label}
                </button>
              ))}
            </div>
            <div className="prompt-box">
              <textarea
                rows={4}
                maxLength={1200}
                value={studio.prompt}
                onChange={(event) => set({ prompt: event.target.value })}
                placeholder="e.g. Find the 3 most motivating moments for young founders. Start right on the hook and keep each clip under 40 seconds."
              />
              <div className="prompt-foot">
                <span><Icon name="sparkles" size={13} /> Leave empty and the AI picks the strongest moments.</span>
                <span>{studio.prompt.length} / 1200</span>
              </div>
            </div>

            <div className="options">
              <div className="option">
                <span className="option-label">Clips</span>
                <Segmented size="sm" value={studio.clipCount} onChange={(value) => set({ clipCount: value })} options={[1, 2, 3, 4, 5, 6].map((n) => [n, String(n)])} />
              </div>
              <div className="option">
                <span className="option-label">Format</span>
                <Segmented
                  size="sm"
                  value={studio.format}
                  onChange={(value) => set({ format: value })}
                  options={[
                    ["auto", "Auto"],
                    ["9:16", <span className="ar" key="v"><i className="ar-916" />9:16</span>],
                    ["1:1", <span className="ar" key="s"><i className="ar-11" />1:1</span>],
                    ["16:9", <span className="ar" key="h"><i className="ar-169" />16:9</span>],
                  ]}
                />
              </div>
              <div className="option">
                <span className="option-label">Framing</span>
                <Segmented size="sm" value={studio.framing} onChange={(value) => set({ framing: value })} options={[["auto", "Auto"], ["blurred", "Blur fill"], ["crop", "Crop"], ["fit", "Fit"]]} />
              </div>
              <div className="option">
                <span className="option-label">Captions</span>
                <div className="swatches">
                  {[["auto", "Auto"], ["white", "White"], ["yellow", "Yellow"], ["off", "Off"]].map(([key, label]) => (
                    <button key={key} className={`swatch ${studio.captions === key ? "active" : ""}`} onClick={() => set({ captions: key })}>
                      <i className={`sw sw-${key}`}>{key === "off" ? <Icon name="x" size={11} /> : key === "auto" ? <Icon name="sparkles" size={11} /> : "Aa"}</i>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {(studio.captions === "white" || studio.captions === "yellow") && (
                <div className="option">
                  <span className="option-label">Position</span>
                  <Segmented size="sm" value={studio.captionPosition} onChange={(value) => set({ captionPosition: value })} options={[["top", "Top"], ["center", "Center"], ["bottom", "Bottom"]]} />
                </div>
              )}
            </div>
          </section>

          {/* STEP 3 */}
          <section className="card step">
            <div className="step-head">
              <span className="step-num">3</span>
              <div><h2>Publish to</h2><p>The AI writes a caption tailored to each platform.</p></div>
            </div>
            <div className="platform-picks">
              {PLATFORM_KEYS.map((key) => {
                const enabled = platformEnabled(accounts, key);
                const selected = enabled && studio.platforms.includes(key);
                const account = accounts?.[key] || {};
                return (
                  <button
                    key={key}
                    className={`platform-pick ${selected ? "selected" : ""} ${enabled ? "" : "soon"}`}
                    onClick={() => enabled && togglePlatform(key)}
                    aria-pressed={selected}
                    disabled={!enabled}
                    title={enabled ? undefined : "Coming soon"}
                  >
                    <PlatformLogo platform={key} size={34} />
                    <div>
                      <strong>{PLATFORMS[key].long}</strong>
                      {enabled ? (
                        <span className={account.connected ? "ok" : ""}>{account.connected ? `● ${account.display_name || "Connected"}` : "Not connected"}</span>
                      ) : (
                        <span>Coming soon</span>
                      )}
                    </div>
                    {enabled ? <span className="pick-check"><Icon name="check" size={13} stroke={2.5} /></span> : <span className="soon-badge">Soon</span>}
                  </button>
                );
              })}
            </div>

            <div className={`auto-row ${slotSettings.autoSchedule ? "on" : ""}`}>
              <Toggle checked={slotSettings.autoSchedule} onChange={(value) => setSlotSettings({ ...slotSettings, autoSchedule: value })} label="Auto-schedule after editing" />
              <div className="auto-copy">
                <strong>Auto-schedule after editing</strong>
                {slotSettings.autoSchedule ? (
                  missing.length ? (
                    <span className="warn-text">Connect {missing.map((key) => PLATFORMS[key].name).join(", ")} first, or clips will wait in review.</span>
                  ) : previewSlots.length ? (
                    <span>Clips skip review and go into your next slots: {previewSlots.map((slot) => `${formatDate(slot)} ${formatTime(slot)}`).join(" · ")}</span>
                  ) : (
                    <span className="warn-text">No publishing times set yet.</span>
                  )
                ) : (
                  <span>Off: you'll approve each clip in the review queue first.</span>
                )}
              </div>
              <button className="link-btn" onClick={() => navigate("calendar")}>Slots <Icon name="arrowRight" size={13} /></button>
            </div>
          </section>

          <div className="generate-bar">
            <div className="generate-info">
              {blockers.length && !job.generating ? (
                <span className="muted"><Icon name="info" size={15} /> {blockers[0]}</span>
              ) : (
                <span className="muted">
                  <Icon name="sparkles" size={15} /> {studio.clipCount} clip{studio.clipCount > 1 ? "s" : ""} for {livePlatforms.map((key) => PLATFORMS[key].name).join(", ")}
                </span>
              )}
            </div>
            <Button variant="primary" size="lg" icon="wand" loading={job.generating} disabled={blockers.length > 0 || job.generating} onClick={actions.generate}>
              {job.generating ? "Editing…" : "Edit video with AI"}
            </Button>
          </div>
        </div>

        <aside className="studio-side">
          {job.generating || job.progress?.stage === "error" ? (
            <section className="card render-card">
              <div className="card-head">
                <div>
                  <div className="eyebrow">{job.progress?.stage === "error" ? "Stopped" : "Live"}</div>
                  <h2>{job.progress?.stage === "error" ? "Edit didn't finish" : "Editing your video"}</h2>
                </div>
                {job.generating && <span className="elapsed">{elapsed}</span>}
              </div>
              {job.generating && <ProgressBar value={overall} />}
              <ol className="stages">
                {STAGES.map((stage, index) => {
                  const state = job.progress?.stage === "error" ? (index === 0 ? "done" : "todo") : index < stageIndex ? "done" : index === stageIndex ? "active" : "todo";
                  return (
                    <li key={stage.key} className={`stage ${state}`}>
                      <span className="stage-icon">{state === "done" ? <Icon name="check" size={14} stroke={2.5} /> : state === "active" ? <span className="spinner" /> : <Icon name={stage.icon} size={14} />}</span>
                      <div>
                        <strong>{stage.label}</strong>
                        <span>{state === "active" ? job.progress?.detail || stage.hint : stage.hint || ""}</span>
                      </div>
                    </li>
                  );
                })}
              </ol>
              {job.progress?.stage === "error" ? (
                <div className="note note-error"><Icon name="alert" size={16} /><span>{job.progress.detail}</span></div>
              ) : (
                <p className="muted small">The first run downloads the Whisper speech model, so it takes longer. You can leave this page; editing keeps going.</p>
              )}
            </section>
          ) : (
            <section className="card how-card">
              <div className="eyebrow">How it works</div>
              <h2>From raw footage to <em>published</em></h2>
              <ol className="how">
                <li><span><Icon name="mic" size={16} /></span><div><strong>Listens</strong><p>Whisper transcribes speech with timestamps on your computer.</p></div></li>
                <li><span><Icon name="brain" size={16} /></span><div><strong>Plans</strong><p>A free AI on your computer reads the transcript and your brief, then picks moments. No API key, no cost.</p></div></li>
                <li><span><Icon name="scissors" size={16} /></span><div><strong>Edits</strong><p>FFmpeg cuts, reframes and burns in subtitles.</p></div></li>
                <li><span><Icon name="calendar" size={16} /></span><div><strong>Publishes</strong><p>Approve, or auto-schedule into your weekly slots.</p></div></li>
              </ol>
            </section>
          )}

          <section className="card checks-card">
            <div className="eyebrow">Readiness</div>
            <ul className="checks">
              <Check ok={online !== false} label="Backend running" fix="Start uvicorn in backend/" />
              <Check
                ok={config?.ai?.provider === "ollama"}
                optional
                label={config?.ai?.provider === "ollama" ? `Local AI · ${config.ai.model}` : "Local AI (Ollama)"}
                fix={config?.ai?.ollama_available ? `Run: ollama pull ${config?.ai?.model}. Built-in editor works meanwhile.` : "Not running, so the built-in editor is used. Start Ollama for smarter picks."}
              />
              <Check ok={config?.local_transcription_available} label="Whisper transcription" fix="pip install -r requirements.txt" />
              <Check ok={config?.video_rendering_available} label="FFmpeg rendering" fix="brew install ffmpeg" />
              <Check ok={Object.values(accounts || {}).some((account) => account?.connected)} label="A social account" fix="Connect one in Accounts" optional />
            </ul>
          </section>

          <Uploads refreshKey={`${job.fileId}-${job.generating}-${posts.length}`} busy={job.generating} onDelete={actions.deleteUpload} />
        </aside>
      </div>
    </>
  );
}

function Check({ ok, label, fix, optional }) {
  return (
    <li className={ok ? "ok" : optional ? "opt" : "bad"}>
      <span className="check-dot">{ok ? <Icon name="check" size={12} stroke={2.6} /> : <Icon name={optional ? "info" : "x"} size={12} stroke={2.4} />}</span>
      <div><strong>{label}</strong>{!ok && <span>{fix}</span>}</div>
    </li>
  );
}

/** Source videos saved on this computer, each with a delete button (two clicks to confirm). */
function Uploads({ refreshKey, busy, onDelete }) {
  const [uploads, setUploads] = useState(null);
  const [confirming, setConfirming] = useState("");
  const [deleting, setDeleting] = useState("");

  const load = () => api("/uploads").then(setUploads).catch(() => setUploads([]));
  useEffect(() => { load(); }, [refreshKey]);
  useEffect(() => {
    if (!confirming) return undefined;
    const timer = setTimeout(() => setConfirming(""), 3500);
    return () => clearTimeout(timer);
  }, [confirming]);

  async function remove(fileId) {
    if (confirming !== fileId) {
      setConfirming(fileId);
      return;
    }
    setDeleting(fileId);
    await onDelete(fileId);
    setDeleting("");
    setConfirming("");
    load();
  }

  if (!uploads?.length) return null;
  const total = uploads.reduce((sum, item) => sum + item.size_bytes, 0);
  return (
    <section className="card uploads-card">
      <div className="card-head">
        <div><div className="eyebrow">On this computer</div><h2>Your uploads</h2></div>
        <span className="muted small">{formatBytes(total)}</span>
      </div>
      <ul className="uploads">
        {uploads.map((item) => (
          <li key={item.file_id}>
            <span className="upload-icon"><Icon name="film" size={15} /></span>
            <div className="upload-meta">
              <strong title={item.filename}>{item.filename}</strong>
              <span>{formatBytes(item.size_bytes)} · {formatDate(item.uploaded_at)} · {item.clips} clip{item.clips === 1 ? "" : "s"}</span>
            </div>
            <button
              className={`upload-delete ${confirming === item.file_id ? "confirm" : ""}`}
              onClick={() => remove(item.file_id)}
              disabled={busy || deleting === item.file_id}
              aria-label={`Delete ${item.filename}`}
              title={busy ? "Wait for the current edit to finish" : "Delete this video from your computer"}
            >
              {deleting === item.file_id ? <span className="spinner" /> : <Icon name="trash" size={14} />}
              {confirming === item.file_id && <span>Delete?</span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="muted tiny">Deleting a video frees space. Clips you already made from it stay in the review queue.</p>
    </section>
  );
}
