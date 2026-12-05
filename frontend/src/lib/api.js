// Empty locally (Vite proxies /api to FastAPI). On hosting, set VITE_API_URL to the backend's address.
const BACKEND = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");
export const API = `${BACKEND}/api`;

/* ---------- password lock (only when the backend sets APP_PASSWORD) ---------- */

const TOKEN_KEY = "clipflow.session";
export const AUTH_EVENT = "clipflow:auth-required";

export function authToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* private mode: stays signed in for this tab only */ }
}

function withAuth(headers = {}) {
  const token = authToken();
  return token ? { ...headers, Authorization: `Bearer ${token}` } : headers;
}

/** Full backend URL for addresses the browser opens itself (video tags, downloads, sign-in pages). */
export function backendUrl(path) {
  if (typeof path !== "string" || !path.startsWith("/api/")) return path;
  const token = authToken();
  return `${BACKEND}${path}${token ? `${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}` : ""}`;
}

export function connectUrl(platform) {
  return backendUrl(`/api/social/${platform}/connect`);
}

const MEDIA_KEYS = new Set(["clip_url", "media_url"]);

/** The backend returns media paths like /api/clips/<id>; point them at the backend with the session token. */
function resolveMedia(value) {
  if (Array.isArray(value)) return value.map(resolveMedia);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, MEDIA_KEYS.has(key) ? backendUrl(item) : resolveMedia(item)]));
}

export async function login(password) {
  const body = await api("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  setAuthToken(body?.token || "");
  return body;
}

export const PLATFORMS = {
  youtube: { name: "YouTube", long: "YouTube Shorts", limit: 5000 },
  linkedin: { name: "LinkedIn", long: "LinkedIn", limit: 3000 },
  instagram: { name: "Instagram", long: "Instagram Reels", limit: 2200 },
  x: { name: "X", long: "X (Twitter)", limit: 280 },
};
// Switched on until the backend says otherwise (ENABLED_PLATFORMS in backend/.env).
const DEFAULT_ENABLED = ["youtube", "linkedin"];
export const PLATFORM_KEYS = Object.keys(PLATFORMS);

export const STATUS_LABELS = {
  review: "Needs review",
  approved: "Approved",
  scheduled: "Scheduled",
  published: "Published",
  failed: "Needs attention",
  queued: "Queued",
};

export async function api(path, options = {}) {
  const response = await fetch(`${API}${path}`, { ...options, headers: withAuth(options.headers) });
  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) {
    const detail = Array.isArray(body?.detail) ? body.detail.map((item) => item.msg).join(", ") : body?.detail;
    const error = new Error(detail || `Request failed (${response.status}).`);
    error.status = response.status;
    if (response.status === 401 && path !== "/auth/login") {
      setAuthToken("");
      window.dispatchEvent(new Event(AUTH_EVENT));
    }
    throw error;
  }
  return resolveMedia(body);
}

export function patchPost(id, patch) {
  return api(`/posts/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

/** Upload with a real progress bar (fetch cannot report upload progress). */
export function uploadVideo(file, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const data = new FormData();
    data.append("video", file);
    request.open("POST", `${API}/upload`);
    const token = authToken();
    if (token) request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      let body = null;
      try { body = JSON.parse(request.responseText); } catch { /* not JSON */ }
      if (request.status >= 200 && request.status < 300 && body) resolve(resolveMedia(body));
      else if (request.status === 401) {
        setAuthToken("");
        window.dispatchEvent(new Event(AUTH_EVENT));
        reject(new Error("Password required. Sign in again."));
      } else reject(new Error(body?.detail || `Upload failed (${request.status}).`));
    };
    request.onerror = () => reject(new Error("Upload failed. Is the FastAPI backend running?"));
    request.send(data);
  });
}

export function newJobId() {
  return (crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
}

/* ---------- formatting ---------- */

export function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

export function formatTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatDateTime(value) {
  if (!value) return "";
  return `${formatDate(value)} · ${formatTime(value)}`;
}

export function formatBytes(bytes) {
  if (!bytes) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export function relativeTime(value) {
  if (!value) return "";
  const diff = new Date(value).getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat([], { numeric: "auto" });
  if (abs < 60_000) return diff >= 0 ? "in a moment" : "just now";
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  return rtf.format(Math.round(diff / 86_400_000), "day");
}

export function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function dateKey(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function toInputDate(date) {
  return dateKey(date);
}

export function toInputTime(date) {
  const d = new Date(date);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/* ---------- local settings ---------- */

export const DEFAULT_SLOTS = { times: ["10:00", "18:00"], days: [0, 1, 2, 3, 4, 5, 6], autoSchedule: false };

export function loadSetting(key, fallback) {
  try {
    const raw = localStorage.getItem(`clipflow.${key}`);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export function saveSetting(key, value) {
  try { localStorage.setItem(`clipflow.${key}`, JSON.stringify(value)); } catch { /* storage off */ }
}

/* ---------- auto-schedule slots ---------- */

const minuteKey = (value) => Math.floor(new Date(value).getTime() / 60_000);

/**
 * Next free publishing slots from the user's weekly times, skipping slots already
 * used by scheduled posts. Leaves a 20-minute buffer so YouTube accepts the time.
 */
export function nextSlots(count, posts, settings, from = new Date()) {
  const used = new Set(
    posts.filter((post) => post.status === "scheduled" && post.scheduled_at).map((post) => minuteKey(post.scheduled_at)),
  );
  const times = [...(settings.times || [])].sort();
  const days = settings.days || [];
  const earliest = from.getTime() + 20 * 60_000;
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);
  const result = [];
  if (!times.length || !days.length) return result;
  for (let offset = 0; offset < 120 && result.length < count; offset += 1) {
    const day = new Date(start);
    day.setDate(start.getDate() + offset);
    if (!days.includes(day.getDay())) continue;
    for (const time of times) {
      const [hours, minutes] = time.split(":").map(Number);
      const slot = new Date(day);
      slot.setHours(hours, minutes, 0, 0);
      if (slot.getTime() < earliest || used.has(minuteKey(slot))) continue;
      used.add(minuteKey(slot));
      result.push(slot);
      if (result.length >= count) break;
    }
  }
  return result;
}

export function platformEnabled(accounts, key) {
  return accounts?.[key]?.enabled ?? DEFAULT_ENABLED.includes(key);
}

export function platformReady(accounts, key) {
  return Boolean(platformEnabled(accounts, key) && accounts?.[key]?.connected && accounts?.[key]?.can_publish);
}
