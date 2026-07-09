// Base URL of the API. Empty in dev (Vite proxies /api -> :4000); in production
// set VITE_API_URL to the deployed server origin, e.g. https://gitdrive.onrender.com
const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

// Thin wrapper over the Express API. Always sends the session cookie.
async function req(path, opts = {}) {
  const res = await fetch(`${API_BASE}/api${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || `Request failed (${res.status})`);
  return data;
}

export const api = {
  me: () => req("/auth/me"),
  login: (username, password) =>
    req("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => req("/auth/logout", { method: "POST" }),

  repos: () => req("/github/repos"),

  contents: (repo, path = "") =>
    req(`/github/repos/${repo}/contents?path=${encodeURIComponent(path)}`),

  upload: (repo, { path, contentBase64, sha }) =>
    req(`/github/repos/${repo}/contents`, {
      method: "PUT",
      body: JSON.stringify({ path, contentBase64, sha }),
    }),

  createFolder: (repo, path) =>
    req(`/github/repos/${repo}/folders`, {
      method: "POST",
      body: JSON.stringify({ path }),
    }),

  move: (repo, items, dest) =>
    req(`/github/repos/${repo}/move`, {
      method: "POST",
      body: JSON.stringify({ items, dest }),
    }),

  remove: (repo, items) =>
    req(`/github/repos/${repo}/delete`, {
      method: "POST",
      body: JSON.stringify({ items }),
    }),

  downloadUrl: (repo, path, name) =>
    `${API_BASE}/api/github/repos/${repo}/download?path=${encodeURIComponent(
      path
    )}&name=${encodeURIComponent(name)}`,
};
