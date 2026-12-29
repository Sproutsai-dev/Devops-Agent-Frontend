/**
 * Every call the pages make. They use same-origin /api/v1, so the session cookie stays on this app;
 * app/api/v1/[...path]/route.ts passes the call to the backend with the JWT from that cookie.
 */
function browserApi(path, init = {}) {
  const headers = {
    ...(init.body ? { "content-type": "application/json" } : {}),
    ...(init.headers || {}),
  };
  return fetch(`/api/v1/${String(path).replace(/^\//, "")}`, { cache: "no-store", ...init, headers });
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
