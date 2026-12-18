const consolePrefix = new URL(".", window.location.href).pathname.replace(/\/$/, "");
const API_BASE = (window.EFFECT_API_BASE ?? consolePrefix) + "/v1";

// The key is kept in sessionStorage so a browser refresh stays connected, but
// it clears when the tab closes (never persisted to disk via localStorage).
const KEY_STORAGE = "effect-console-key";
let apiKey = sessionStorage.getItem(KEY_STORAGE) || "";
export const setApiKey = (key) => {
  apiKey = key || "";
  if (apiKey) sessionStorage.setItem(KEY_STORAGE, apiKey);
  else sessionStorage.removeItem(KEY_STORAGE);
};
export const clearApiKey = () => { apiKey = ""; sessionStorage.removeItem(KEY_STORAGE); };
export const hasApiKey = () => Boolean(apiKey);

export async function api(path, { method = "GET", body, auth = true } = {}) {
  const response = await fetch(API_BASE + path, {
    method,
    headers: {
      ...(auth ? { Authorization: "Bearer " + apiKey } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const error = new Error((data && data.error && data.error.message) || response.status + " " + response.statusText);
    // Lets caller group failures by kind instead of by message text
    error.code = (data && data.error && data.error.code) || "http_error";
    // Kept so you can read a partial result off a failed call
    // e.g. how many jobs /jobs/bulk managed to create before it stopped
    error.data = data;
    throw error;
  }
  return data;
}

// status "cancelled" downloads the tasks that ended without a submission
export async function fetchResultsCsv(jobId, status = "completed") {
  const response = await fetch(`${API_BASE}/jobs/${jobId}/results?format=csv&status=${status}`, {
    headers: { Authorization: "Bearer " + apiKey },
  });

  if (!response.ok) {
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    throw new Error((data && data.error && data.error.message) || response.status + " " + response.statusText);
  }
  return response.blob();
}
