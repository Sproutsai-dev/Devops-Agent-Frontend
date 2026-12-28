/**
 * Every call this console makes to the operations API.
 * Browser code uses same-origin /api/v1 so the session cookie stays on this app.
 * Server code that needs Mongo, Key Vault, or SES calls the FastAPI process directly.
 * Secret values are never returned to the browser.
 */
import { saveDurably, saveError } from "./durable-save.js";

function browserApi(path, init = {}) {
  const headers = {
    ...(init.body ? { "content-type": "application/json" } : {}),
    ...(init.headers || {}),
  };
  return fetch(`/api/v1/${String(path).replace(/^\//, "")}`, { cache: "no-store", ...init, headers });
}

function backendApi(path, init = {}) {
  const base = (process.env.OPS_AGENT_API_URL || "http://127.0.0.1:8847").replace(/\/$/, "");
  const headers = {
    "content-type": "application/json",
    "x-ops-role": "admin",
    "x-ops-user": "console",
    "x-ops-email": "console@sproutsai.dev",
    "x-ops-name": "Console",
    ...(process.env.OPS_INTERNAL_TOKEN ? { "x-ops-token": process.env.OPS_INTERNAL_TOKEN } : {}),
    ...(init.headers || {}),
  };
  return fetch(`${base}/api/v1/${String(path).replace(/^\//, "")}`, { ...init, headers });
}

/**
 * Server-side call made on behalf of a signed-in person. The backend uses this id and role
 * for decisions, choices and approvals, so a member is never presented as an admin.
 */
export function backendAs(principal, path, init = {}) {
  return backendApi(path, {
    ...init,
    headers: {
      "x-ops-role": principal && principal.role === "admin" ? "admin" : "member",
      "x-ops-user": (principal && principal.userId) || "anonymous",
      "x-ops-email": (principal && principal.email) || "",
      "x-ops-name": (principal && principal.name) || "",
      ...(init.headers || {}),
    },
  });
}

/** Browser transport. Pages and components call this instead of fetch. */
export function api(path, init) {
  return browserApi(path, init);
}

export function getMe() {
  return api("me");
}

export function login(body) {
  return api("login", { method: "POST", body: JSON.stringify(body) });
}

export function logout() {
  return api("logout", { method: "POST" });
}

export function getRuns() {
  return api("runs");
}

export function getRun(id) {
  return api(`runs/${id}`);
}

export function getRunEvents(id, after) {
  return api(`runs/${id}/events?after=${after}`);
}

export function startConversation(body) {
  return api("conversations", { method: "POST", body: JSON.stringify(body) });
}

export function getConnectors() {
  return api("connectors");
}

export function testConnector(id) {
  return api(`connectors/${id}/test`, { method: "POST" });
}

export function getOperators() {
  return api("operators");
}

export function saveOperator(body) {
  return api("operators", { method: "POST", body: JSON.stringify(body) });
}

export function updateOperator(id, body) {
  return api(`operators/${id}`, { method: "POST", body: JSON.stringify(body) });
}

export function deleteOperator(id) {
  return api(`operators/${id}`, { method: "DELETE" });
}

export function changePassword(body) {
  return api("operators/password", { method: "POST", body: JSON.stringify(body) });
}

export function getIntegrations() {
  return api("integrations");
}

export function saveIntegrations(body) {
  return api("integrations", { method: "POST", body: JSON.stringify(body) });
}

export function getLlmSettings() {
  return api("settings/llm");
}

export function saveLlmSettings(body) {
  return api("settings/llm", { method: "POST", body: JSON.stringify(body) });
}

export function testLlm() {
  return api("settings/llm/test", { method: "POST" });
}

export function getEmails() {
  return api("emails");
}

export function markNotificationRead(id) {
  return api(`notifications/${id}/read`, { method: "POST" });
}

export function getNotifications() {
  return api("notifications");
}

export function getProjects() {
  return api("projects");
}

export function createProject(body) {
  return api("projects", { method: "POST", body: JSON.stringify(body) });
}

export function renameProject(id, body) {
  return api(`projects/${id}`, { method: "PATCH", body: JSON.stringify(body) });
}

export function deleteProject(id) {
  return api(`projects/${id}`, { method: "DELETE" });
}

export function getChats(query = "") {
  return api(query ? `chats?${query}` : "chats");
}

export function getChat(id) {
  return api(`chats/${id}`);
}

export function startChat(body) {
  return api("chats", { method: "POST", body: JSON.stringify(body) });
}

export function deleteChat(id) {
  return api(`chats/${id}`, { method: "DELETE" });
}

export function getHealthServices() {
  return api("health/services");
}

export function getAzureResources() {
  return api("azure/resources");
}

export function getFleet() {
  return api("fleet");
}

export function runFleetTask(body) {
  return api("fleet/task", { method: "POST", body: JSON.stringify(body) });
}

export function downloadReport(runId) {
  return api(`reports/${runId}/download`);
}

export function getEmailApproval(token) {
  return api(`approvals/email/${token}`);
}

export function decideEmailApproval(token, body) {
  return api(`approvals/email/${token}`, { method: "POST", body: JSON.stringify(body) });
}

export function getDocuments() {
  return api("documents");
}

export function getDocument(folder, name) {
  return api(`documents/${folder}/${name}`);
}

export function getPrompts() {
  return api("prompts");
}

export function savePrompt(body) {
  return api("prompts", { method: "POST", body: JSON.stringify(body) });
}

export function setPromptEnabled(id, enabled) {
  return api(`prompts/${id}/enabled`, { method: "POST", body: JSON.stringify({ enabled }) });
}

/** Mongo document write. A stopped backend must not fail the chat that triggered it: the write is tried again until it lands. */
export function storeUpsert(collection, id, doc) {
  const body = JSON.stringify({ doc });
  return saveDurably(`store:${collection}:${id}`, async () => {
    const res = await backendApi(`store/${collection}/${encodeURIComponent(id)}`, { method: "PUT", body });
    if (!res.ok) throw saveError(res.status);
  });
}

export async function storeGet(collection, id) {
  const res = await backendApi(`store/${collection}/${encodeURIComponent(id)}`).catch(() => null);
  if (!res || !res.ok) return null;
  const data = await res.json();
  return data.doc || null;
}

export async function storeList(collection) {
  const res = await backendApi(`store/${collection}`).catch(() => null);
  if (!res || !res.ok) return [];
  const data = await res.json();
  return data.docs || [];
}

/** Every document, or null when the database did not answer. An empty list then really means that nothing is stored. */
export async function storeListOrNull(collection) {
  const res = await backendApi(`store/${collection}`).catch(() => null);
  if (!res || !res.ok) return null;
  const data = await res.json();
  return data.docs || [];
}

export function storeRemove(collection, id) {
  // The same key as a write, so a waiting write cannot bring a deleted document back.
  return saveDurably(`store:${collection}:${id}`, async () => {
    const res = await backendApi(`store/${collection}/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) throw saveError(res.status);
  });
}

/** True when Key Vault has this logical key. The value is not returned. */
export async function secretPresent(name) {
  const res = await backendApi(`internal/secrets/present?name=${encodeURIComponent(name)}`).catch(() => null);
  if (!res || !res.ok) return false;
  const data = await res.json();
  return Boolean(data.present);
}

/** Store a secret on the backend. The value is not logged here. */
export async function putSecret(name, value) {
  const res = await backendApi("internal/secrets", {
    method: "POST",
    body: JSON.stringify({ name, value }),
  });
  return res.ok;
}

/** Ask the backend to send mail. SMTP credentials never enter this process. */
export async function sendMail(to, subject, text) {
  const res = await backendApi("internal/mail", {
    method: "POST",
    body: JSON.stringify({ to, subject, text }),
  });
  if (!res.ok) throw new Error("Amazon SES is not configured");
}
