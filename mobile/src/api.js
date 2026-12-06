import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";

// Same backend as the website. Set in app.json → expo.extra.apiUrl.
export const BACKEND = String(Constants.expoConfig?.extra?.apiUrl || "https://clipflow-api-6a12.onrender.com").replace(/\/+$/, "");

export const PLATFORMS = {
  youtube: { name: "YouTube", color: "#ff4e45" },
  linkedin: { name: "LinkedIn", color: "#3d8bfd" },
  instagram: { name: "Instagram", color: "#e1306c" },
  x: { name: "X", color: "#d6d6dc" },
};

export const STATUS_LABELS = {
  review: "Needs review",
  approved: "Approved",
  scheduled: "Scheduled",
  published: "Published",
  failed: "Needs attention",
};

const TOKEN_KEY = "clipflow_session";
let token = "";
let onAuthLost = () => {};

export function setAuthLostHandler(handler) {
  onAuthLost = handler;
}

export async function loadToken() {
  token = (await SecureStore.getItemAsync(TOKEN_KEY)) || "";
  return token;
}

export async function saveToken(value) {
  token = value || "";
  if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

/** Full URL for addresses the phone opens itself (video player, sign-in page). */
export function mediaUrl(path) {
  if (typeof path !== "string" || !path.startsWith("/api/")) return path;
  const query = token ? `${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}` : "";
  return `${BACKEND}${path}${query}`;
}

export function connectUrl(platform) {
  return mediaUrl(`/api/social/${platform}/connect`);
}

function authHeaders(extra = {}) {
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

async function lostAuth(path) {
  if (path === "/auth/login") return;
  await saveToken("");
  onAuthLost();
}

/** JSON call to the backend. The free server can take a minute to wake up, so timeouts are generous. */
export async function api(path, { method = "GET", body, timeout = 120000, signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  signal?.addEventListener("abort", () => controller.abort());
  try {
    const response = await fetch(`${BACKEND}/api${path}`, {
      method,
      headers: authHeaders(body ? { "Content-Type": "application/json" } : {}),
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!response.ok) {
      const detail = Array.isArray(data?.detail) ? data.detail.map((item) => item.msg).join(", ") : data?.detail;
      const error = new Error(detail || (response.status === 502 ? "The server restarted while working. Try again." : `Request failed (${response.status}).`));
      error.status = response.status;
      if (response.status === 401) await lostAuth(path);
      throw error;
    }
    return data;
  } catch (error) {
    if (error.name === "AbortError") throw new Error("The server took too long to answer. Try again.");
    if (error.message === "Network request failed") {
      const network = new Error("Can't reach the server. Check your internet connection.");
      network.network = true;
      throw network;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function login(password) {
  const data = await api("/auth/login", { method: "POST", body: { password } });
  await saveToken(data?.token || "");
  return data;
}

function withVideoExtension(name, mimeType) {
  const base = name || "video";
  if (/\.(mp4|mov|webm|m4v)$/i.test(base)) return base;
  if (/quicktime/i.test(mimeType || "")) return `${base}.mov`;
  if (/webm/i.test(mimeType || "")) return `${base}.webm`;
  return `${base}.mp4`;
}

/** Upload with progress (fetch can't report upload progress on React Native). */
export function uploadVideo(asset, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `${BACKEND}/api/upload`);
    if (token) request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      let data = null;
      try { data = JSON.parse(request.responseText); } catch { /* not JSON */ }
      if (request.status >= 200 && request.status < 300 && data) resolve(data);
      else if (request.status === 401) {
        lostAuth("/upload");
        reject(new Error("Password required. Sign in again."));
      } else reject(new Error(data?.detail || `Upload failed (${request.status}).`));
    };
    request.onerror = () => reject(new Error("Upload failed. Check your internet connection."));
    const form = new FormData();
    form.append("video", {
      uri: asset.uri,
      name: withVideoExtension(asset.name, asset.mimeType),
      type: asset.mimeType || "video/mp4",
    });
    request.send(form);
  });
}

export function newJobId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return `${date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} · ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}
