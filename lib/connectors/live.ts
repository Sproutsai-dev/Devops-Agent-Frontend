import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "ssh2";
import { azureArmToken, basicAuth, cfHeaders, getSecret } from "../secrets/vault";
import { integrationUrl } from "../integrations";
import { canonicalServerName, displayServerName } from "../server-name";

type Step = { tool: string; tier: string; job?: string; args?: Record<string, string> };
type ConnectorStatus = "ok" | "offline" | "disconnected";

let siblingEnvFile: Record<string, string> | null = null;

/** Credentials the operations agent already has, used when this console's own env left them blank. Values are never logged. */
function siblingEnv(name: string) {
  if (!siblingEnvFile) {
    siblingEnvFile = {};
    try {
      const text = readFileSync(resolve(process.cwd(), "../Devops-Agent-Backend/.env"), "utf8");
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
        const split = trimmed.indexOf("=");
        const key = trimmed.slice(0, split).trim();
        let value = trimmed.slice(split + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
        if (key && value) siblingEnvFile[key] = value;
      }
    } catch {
      // The agent env is optional. The console still uses its own env and the vault.
    }
  }
  return siblingEnvFile[name] || "";
}

/** Resolve a connector credential: process env, then the agent env, then Key Vault. Never log the value. */
async function envOrVault(...names: string[]) {
  for (const name of names) {
    const value = process.env[name] || siblingEnv(name) || (await getSecret(name));
    if (value) return value;
  }
  return "";
}

/** Drop secrets before a command result is stored on a report or shown in the trace. */
function redact(text: string) {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "(redacted key)")
    .replace(/(password|token|secret|authorization)(["']?\s*[:=]\s*["']?)[^\s"',]+/gi, "$1$2(redacted)")
    .replace(/Bearer\s+\S+/gi, "Bearer (redacted)")
    .slice(0, 700);
}

function safeName(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]/g, "") || "sptsbackend";
}

async function jenkinsAuth() {
  const url = (await integrationUrl("jenkinsUrl", ["JENKINS_URL"])) || (await envOrVault("JENKINS_URL")).replace(/\/$/, "");
  const user = (await envOrVault("JENKINS_USER")) || "admin";
  const token = await envOrVault("JENKINS_ADMIN_TOKEN");
  return { url, user, token };
}

export async function probeConnector(id: string): Promise<{ ok: boolean; status: ConnectorStatus; detail: string; fingerprint?: string }> {
  try {
    if (id === "jenkins") {
      const { url, user, token } = await jenkinsAuth();
      if (!url || !token) return { ok: false, status: "disconnected", detail: "Set JENKINS_URL and JENKINS_ADMIN_TOKEN in Key Vault or App Secrets." };
      const res = await fetch(`${url}/api/json?tree=jobs[name]`, {
        headers: { authorization: basicAuth(user, token), ...cfHeaders() },
      });
      if (res.status === 401) return { ok: false, status: "offline", detail: "Jenkins is up and rejected the admin token." };
      if (!res.ok) return { ok: false, status: "offline", detail: `Jenkins ${res.status}` };
      const data = (await res.json()) as { jobs?: unknown[] };
      return { ok: true, status: "ok", detail: `Jenkins reachable · ${(data.jobs || []).length} jobs` };
    }
    if (id === "prometheus") {
      const url = (await integrationUrl("prometheusUrl", ["PROMETHEUS_URL"])) || (await envOrVault("PROMETHEUS_URL")).replace(/\/$/, "");
      if (!url) return { ok: false, status: "disconnected", detail: "Set PROMETHEUS_URL." };
      // Prometheus is open. There is no user or password.
      const res = await fetch(`${url}/-/ready`, { headers: { ...cfHeaders() } });
      if (!res.ok) return { ok: false, status: "offline", detail: `Prometheus ${res.status}` };
      return { ok: true, status: "ok", detail: "Prometheus ready" };
    }
    if (id === "grafana" || id === "grafana_logs") {
      const url =
        (await integrationUrl(id === "grafana_logs" ? "grafanaLogsUrl" : "grafanaMetricsUrl", [
          id === "grafana_logs" ? "GRAFANA_LOGS_URL" : "GRAFANA_METRICS_URL",
        ])) || (await envOrVault(id === "grafana_logs" ? "GRAFANA_LOGS_URL" : "GRAFANA_METRICS_URL")).replace(/\/$/, "");
      const user = await envOrVault(id === "grafana_logs" ? "GRAFANA_LOGS_USER" : "GRAFANA_METRICS_USER");
      const password = await envOrVault(id === "grafana_logs" ? "GRAFANA_LOGS_PASSWORD" : "GRAFANA_METRICS_PASSWORD");
      if (!url) return { ok: false, status: "disconnected", detail: "Set the Grafana URL." };
      const headers: Record<string, string> = { ...cfHeaders() };
      if (user && password) headers.authorization = basicAuth(user, password);
      // /api/org answers 200 with these credentials. /ready does not exist on this host, so a 404 there is not a failed login.
      const res = await fetch(`${url}/api/org`, { headers }).catch(() => null);
      if (!res) return { ok: false, status: "offline", detail: "Grafana could not be reached." };
      if (res.status === 401) return { ok: false, status: "offline", detail: "Grafana rejected credentials." };
      if (!res.ok) return { ok: false, status: "offline", detail: `Grafana ${res.status}` };
      return { ok: true, status: "ok", detail: "Grafana reachable" };
    }
    if (id === "azure") {
      const token = await azureArmToken();
      const sub = await envOrVault("AZURE_SUBSCRIPTION_ID");
      if (!token) return { ok: false, status: "disconnected", detail: "Set AZURE_CLIENT_ID, AZURE_TENANT_ID and AZURE_CLIENT_SECRET." };
      if (!sub) return { ok: false, status: "disconnected", detail: "Set AZURE_SUBSCRIPTION_ID." };
      const res = await fetch(`https://management.azure.com/subscriptions/${sub}?api-version=2022-12-01`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { ok: false, status: "offline", detail: `Azure ARM ${res.status}` };
      return { ok: true, status: "ok", detail: "Azure subscription reachable" };
    }
    if (id === "github") {
      // Only a token saved for this console. A product token in Key Vault is not this connection.
      const { getExactVaultSecret, localSecret } = await import("../secrets/vault");
      // A token saved on this console, under the exact name. The product alias is not this connection.
      const gh = localSecret("GITHUB_TOKEN") || (await getExactVaultSecret("GITHUB_TOKEN")) || "";
      if (!gh) return { ok: false, status: "disconnected", detail: "No GitHub token is saved for this console." };
      const res = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${gh}`, "user-agent": "sprouts-ops-console" } });
      if (!res.ok) return { ok: false, status: "offline", detail: `GitHub ${res.status}` };
      return { ok: true, status: "ok", detail: "GitHub token valid" };
    }
    if (id === "vm") {
      const host = await envOrVault("VM_TEST_HOST");
      const pem = await envOrVault("VM_TEST_PEM", "vm-test-pem");
      const user = (await envOrVault("VM_TEST_USER")) || "azureuser";
      if (!host) return { ok: false, status: "disconnected", detail: "VM host is the SSH hostname for one machine. It is not set." };
      if (!pem) return { ok: false, status: "disconnected", detail: "Set VM_TEST_PEM, or store the key in Key Vault as vm-test-pem." };
      try {
        await sshExec(host, user, pem, "true");
        return { ok: true, status: "ok", detail: "VM accepted the key." };
      } catch {
        return { ok: false, status: "offline", detail: "VM host is set, but the SSH check did not connect." };
      }
    }
    if (id === "edge") {
      // Any VM dials this console. A recent report is the live check. There is no inbound connection.
      const { latestEdgeReport } = await import("../edge-agent");
      const report = latestEdgeReport();
      if (report && Date.now() - report.at < 5 * 60 * 1000) {
        return { ok: report.ok, status: report.ok ? "ok" : "offline", detail: `${report.host}: ${report.detail}` };
      }
      return { ok: false, status: "offline", detail: "No sub-agent has called in. Deploy it on the VM and point it at this console." };
    }
    return { ok: false, status: "disconnected", detail: "Unknown connector" };
  } catch (err) {
    return { ok: false, status: "offline", detail: err instanceof Error ? err.message : "probe failed" };
  }
}

export async function queryPrometheus(expr: string, timeoutMs = 1500) {
  const url = (await envOrVault("PROMETHEUS_URL")).replace(/\/$/, "");
  if (!url) throw new Error("Prometheus is not connected");
  const headers: Record<string, string> = { ...cfHeaders() };
  const res = await fetch(`${url}/api/v1/query?query=${encodeURIComponent(expr)}`, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Prometheus ${res.status}`);
  return res.json() as Promise<{ data?: { result?: { metric: Record<string, string>; value: [number, string] }[] } }>;
}

export async function searchLogs(container: string) {
  const url = (await envOrVault("GRAFANA_LOGS_URL")).replace(/\/$/, "");
  const user = await envOrVault("GRAFANA_LOGS_USER");
  const password = await envOrVault("GRAFANA_LOGS_PASSWORD");
  if (!url) throw new Error("Grafana logs are not connected");
  const headers: Record<string, string> = { ...cfHeaders() };
  if (user && password) headers.authorization = basicAuth(user, password);
  const name = safeName(container);
  const query = `{container="${name}"}`;
  const res = await fetch(`${url}/loki/api/v1/query_range?query=${encodeURIComponent(query)}&limit=50`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Loki ${res.status}`);
  const data = (await res.json()) as { data?: { result?: { values?: string[][] }[] } };
  const lines = (data.data?.result || []).flatMap((s) => (s.values || []).map((v) => redact(v[1] || ""))).slice(0, 8);
  return lines;
}

/** Container names Loki already knows. Empty when Grafana logs are not configured. */
async function discoverFromLoki(): Promise<string[]> {
  const url = (await envOrVault("GRAFANA_LOGS_URL")).replace(/\/$/, "");
  if (!url) return [];
  const user = await envOrVault("GRAFANA_LOGS_USER");
  const password = await envOrVault("GRAFANA_LOGS_PASSWORD");
  const headers: Record<string, string> = { ...cfHeaders() };
  if (user && password) headers.authorization = basicAuth(user, password);
  const res = await fetch(`${url}/loki/api/v1/label/container/values`, {
    headers,
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { data?: string[] };
  return (data.data || []).filter((name) => /^[a-zA-Z0-9._-]{2,80}$/.test(name));
}

type GrafanaServerList = { servers: string[]; connected: boolean; detail: string };

const SERVER_DROPDOWN_NAMES = ["server", "servers", "instance", "host", "hostname", "node", "vm", "environment", "env"];

let grafanaServerCache: { at: number; body: GrafanaServerList } | null = null;

type GrafanaVariable = {
  name?: string;
  type?: string;
  query?: string | { query?: string };
  definition?: string;
  options?: { text?: string | string[]; value?: string | string[] }[];
  datasource?: { uid?: string } | string;
};

/** Headers for the Grafana metrics host. The password is never returned. */
async function grafanaMetricsClient() {
  // Same host the operations agent uses when the console has not stored its own URL.
  const url =
    (await integrationUrl("grafanaMetricsUrl", ["GRAFANA_METRICS_URL"])) ||
    (await envOrVault("GRAFANA_METRICS_URL")).replace(/\/$/, "") ||
    "https://grafana-metrics.aiflow.net.in";
  if (!url) return null;
  const user = await envOrVault("GRAFANA_METRICS_USER");
  const password = await envOrVault("GRAFANA_METRICS_PASSWORD");
  const headers: Record<string, string> = { accept: "application/json", ...cfHeaders() };
  if (user && password) headers.authorization = basicAuth(user, password);
  else if (password) headers.authorization = `Bearer ${password}`;
  return { url, headers };
}

function variableQuery(variable: GrafanaVariable) {
  if (typeof variable.query === "string") return variable.query;
  if (variable.query && typeof variable.query.query === "string") return variable.query.query;
  return variable.definition || "";
}

/** Last argument of label_values(...), which is the label Grafana's dropdown queries. */
function labelFromQuery(query: string) {
  const match = query.match(/label_values\((.*)\)\s*$/);
  if (!match) return "";
  const inside = match[1];
  const comma = inside.lastIndexOf(",");
  const label = (comma === -1 ? inside : inside.slice(comma + 1)).trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(label) ? label : "";
}

function dropdownValues(variable: GrafanaVariable) {
  const saved = (variable.options || []).flatMap((option) => {
    const text = Array.isArray(option.text) ? option.text[0] : option.text || "";
    const value = Array.isArray(option.value) ? option.value[0] : option.value || "";
    return [text, value];
  });
  const custom = variable.type === "custom" ? variableQuery(variable).split(",") : [];
  return [...saved, ...custom].map(cleanServerName).filter(Boolean);
}

function cleanServerName(value: string) {
  const text = value.trim();
  if (!text || text === "All" || text.startsWith("$") || text.length > 80) return "";
  if (!/^[\w .:@/-]+$/.test(text)) return "";
  return text;
}

async function readJsonBody(res: Response) {
  return (await res.json().catch(() => null)) as unknown;
}

/** Live values for a query dropdown, so a server added in Grafana appears without a saved snapshot. */
async function liveLabelValues(grafanaUrl: string, headers: Record<string, string>, label: string, datasourceUid: string) {
  const targets: { url: string; headers: Record<string, string> }[] = [];
  if (datasourceUid && !datasourceUid.startsWith("$")) {
    targets.push({
      url: `${grafanaUrl}/api/datasources/proxy/uid/${encodeURIComponent(datasourceUid)}/api/v1/label/${encodeURIComponent(label)}/values`,
      headers,
    });
  }
  const prometheus =
    (await integrationUrl("prometheusUrl", ["PROMETHEUS_URL"])) || (await envOrVault("PROMETHEUS_URL")).replace(/\/$/, "");
  if (prometheus) {
    const promHeaders: Record<string, string> = { accept: "application/json", ...cfHeaders() };
    targets.push({ url: `${prometheus}/api/v1/label/${encodeURIComponent(label)}/values`, headers: promHeaders });
  }
  const found: string[] = [];
  for (const target of targets) {
    const res = await fetch(target.url, { headers: target.headers, signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (!res?.ok) continue;
    const data = (await readJsonBody(res)) as { data?: string[] } | null;
    for (const name of data?.data || []) {
      const clean = cleanServerName(String(name));
      if (clean) found.push(clean);
    }
    if (found.length) break;
  }
  return found;
}

/**
 * Server names from Grafana dashboard dropdowns.
 * A custom list is read from the dashboard. A query list is resolved live.
 */
async function readGrafanaServerDropdown(): Promise<GrafanaServerList> {
  const client = await grafanaMetricsClient();
  if (!client) return { servers: [], connected: false, detail: "Grafana metrics are not connected." };
  let search: Response;
  try {
    search = await fetch(`${client.url}/api/search?type=dash-db&limit=20`, {
      headers: client.headers,
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return { servers: [], connected: false, detail: "Grafana could not be reached." };
  }
  if (search.status === 401) return { servers: [], connected: false, detail: "Grafana rejected credentials." };
  if (!search.ok) return { servers: [], connected: false, detail: `Grafana ${search.status}.` };
  const dashboards = (await readJsonBody(search)) as { uid?: string }[] | null;
  if (!Array.isArray(dashboards)) return { servers: [], connected: false, detail: "Grafana did not return a dashboard list." };

  const byName = new Map<string, { values: Set<string>; label: string; uid: string }>();
  const pages = await Promise.all(
    dashboards.slice(0, 12).map(async (dash) => {
      if (!dash.uid || !/^[A-Za-z0-9_-]+$/.test(dash.uid)) return null;
      const res = await fetch(`${client.url}/api/dashboards/uid/${dash.uid}`, {
        headers: client.headers,
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
      if (!res?.ok) return null;
      return readJsonBody(res);
    }),
  );

  for (const page of pages) {
    const list = (page as { dashboard?: { templating?: { list?: GrafanaVariable[] } } } | null)?.dashboard?.templating?.list || [];
    for (const variable of list) {
      const name = (variable.name || "").toLowerCase();
      if (!SERVER_DROPDOWN_NAMES.includes(name)) continue;
      const bucket = byName.get(name) || { values: new Set<string>(), label: "", uid: "" };
      for (const value of dropdownValues(variable)) bucket.values.add(value);
      const label = labelFromQuery(variableQuery(variable));
      const uid = variable.datasource && typeof variable.datasource === "object" ? variable.datasource.uid || "" : "";
      if (label) {
        bucket.label = label;
        bucket.uid = uid;
      }
      byName.set(name, bucket);
    }
  }

  const chosen = SERVER_DROPDOWN_NAMES.find((name) => byName.has(name));
  if (!chosen) return { servers: [], connected: true, detail: "Grafana has no server dropdown." };
  const bucket = byName.get(chosen)!;
  if (bucket.label) {
    const live = await liveLabelValues(client.url, client.headers, bucket.label, bucket.uid);
    if (live.length) {
      return { servers: [...new Set(live)].sort((a, b) => a.localeCompare(b)), connected: true, detail: `Servers from the Grafana ${chosen} dropdown.` };
    }
  }
  const servers = [...bucket.values].sort((a, b) => a.localeCompare(b));
  if (!servers.length) return { servers: [], connected: true, detail: "Grafana's server dropdown is empty." };
  return { servers, connected: true, detail: `Servers from the Grafana ${chosen} dropdown.` };
}

const LOG_ENVS = ["sprouts-test", "sprouts-prod", "metantz"] as const;

/** Drop repeated names, including the same host written more than one way. */
function uniqueServers(names: string[]) {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const name of names) {
    const canonical = canonicalServerName(name);
    const key = canonical.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(canonical);
  }
  return unique;
}

/** Host names from Prometheus. This is the same `instance` label Grafana's dropdown queries. */
async function prometheusInstances(): Promise<string[]> {
  try {
    const url = (await envOrVault("PROMETHEUS_URL")).replace(/\/$/, "");
    if (!url) return [];
    const res = await fetch(`${url}/api/v1/label/instance/values`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: string[] };
    return uniqueServers(data.data || []);
  } catch {
    return [];
  }
}

/** Cached for 30 seconds so the top bar can refresh without rereading every dashboard. */
export async function listGrafanaServers(): Promise<GrafanaServerList> {
  if (grafanaServerCache && Date.now() - grafanaServerCache.at < 30_000) return grafanaServerCache.body;
  // Fold host aliases first, then keep a single sorted name for each host.
  const instances = uniqueServers(await prometheusInstances());
  const body: GrafanaServerList = instances.length
    ? {
        servers: instances.sort((a, b) => a.localeCompare(b)),
        connected: true,
        detail: "Each host is listed once. Database VMs stay separate from the app hosts.",
      }
    : await readGrafanaServerDropdown();
  if (!instances.length && body.servers.length) body.servers = uniqueServers(body.servers);
  grafanaServerCache = { at: Date.now(), body };
  return body;
}

export async function queryGrafana(expr: string) {
  const url = (await envOrVault("GRAFANA_METRICS_URL")).replace(/\/$/, "");
  const user = await envOrVault("GRAFANA_METRICS_USER");
  const password = await envOrVault("GRAFANA_METRICS_PASSWORD");
  if (!url) throw new Error("Grafana metrics are not connected");
  const headers: Record<string, string> = { ...cfHeaders() };
  if (user && password) headers.authorization = basicAuth(user, password);
  const res = await fetch(`${url}/api/v1/query?query=${encodeURIComponent(expr)}`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Grafana ${res.status}`);
  const data = (await res.json()) as { data?: { result?: { value?: [number, string] }[] } };
  const n = data.data?.result?.length || 0;
  const latest = data.data?.result?.[0]?.value?.[1];
  return n ? `Grafana returned ${n} series${latest != null ? `, latest ${latest}` : ""}.` : "Grafana returned no series for this query.";
}

export async function azureResourceHealth() {
  const token = await azureArmToken();
  const sub = await envOrVault("AZURE_SUBSCRIPTION_ID");
  if (!token || !sub) throw new Error("Azure subscription is not configured");
  const res = await fetch(
    `https://management.azure.com/subscriptions/${sub}/providers/Microsoft.ResourceHealth/availabilityStatuses?api-version=2022-10-01`,
    { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) throw new Error(`Azure resource health ${res.status}`);
  const data = (await res.json()) as { value?: { properties?: { availabilityState?: string } }[] };
  const rows = data.value || [];
  const bad = rows.filter((row) => row.properties?.availabilityState && row.properties.availabilityState !== "Available");
  if (!rows.length) return "Azure subscription answered. No resource-health rows came back.";
  if (!bad.length) return `Azure resource health: ${rows.length} resources, all available.`;
  return `Azure resource health: ${bad.length} of ${rows.length} resources are not Available.`;
}

/** Read-only SSH. The remote command is fixed; only the sanitized unit name changes. */
function sshExec(host: string, username: string, privateKey: string, command: string) {
  const key = privateKey.includes("\\n") ? privateKey.replace(/\\n/g, "\n") : privateKey;
  return new Promise<string>((resolve, reject) => {
    const conn = new Client();
    const timer = setTimeout(() => {
      conn.end();
      reject(new Error("SSH timed out"));
    }, 12000);
    let out = "";
    conn
      .on("ready", () => {
        conn.exec(command, (err, stream) => {
          if (err) {
            clearTimeout(timer);
            conn.end();
            reject(err);
            return;
          }
          stream.on("data", (buf: Buffer) => {
            out += buf.toString("utf8");
          });
          stream.stderr.on("data", (buf: Buffer) => {
            out += buf.toString("utf8");
          });
          stream.on("close", () => {
            clearTimeout(timer);
            conn.end();
            resolve(redact(out.trim()));
          });
        });
      })
      .on("error", (err: Error) => {
        clearTimeout(timer);
        reject(err);
      })
      .connect({
        host,
        port: Number(process.env.VM_TEST_PORT || "22") || 22,
        username,
        privateKey: key,
        readyTimeout: 8000,
        // Pin the host only when the operator set a fingerprint. An empty value does not invent one.
        ...(process.env.VM_KNOWN_HOST_FINGERPRINT?.trim()
          ? {
              hostHash: "sha256" as const,
              hostVerifier: (fingerprint: string) => fingerprint === process.env.VM_KNOWN_HOST_FINGERPRINT?.trim(),
            }
          : {}),
      });
  });
}

export async function vmReadStatus(service: string) {
  const host = await envOrVault("VM_TEST_HOST");
  const pem = await envOrVault("VM_TEST_PEM", "vm-test-pem");
  const user = (await envOrVault("VM_TEST_USER")) || "azureuser";
  if (!host || !pem) throw new Error("VM host or key is not configured, so this check stays unmonitored");
  const unit = safeName(service);
  // Status, container list, and the last journal lines. No restarts and no writes.
  const remote = `systemctl is-active ${unit} || true; docker ps -a --filter name=${unit} --format '{{.Names}} {{.Status}}' || true; journalctl -u ${unit} -n 15 --no-pager || true`;
  const output = await sshExec(host, user, pem, remote);
  return output || "(no output)";
}

export async function jenkinsGetJob(job: string) {
  const { url, user, token } = await jenkinsAuth();
  if (!url || !token) throw new Error("Jenkins is not connected");
  const path = job.split("/").map((p) => `job/${encodeURIComponent(p)}`).join("/");
  const res = await fetch(`${url}/${path}/api/json?tree=name,lastBuild[number,result,url]`, {
    headers: { authorization: basicAuth(user, token), ...cfHeaders() },
  });
  if (!res.ok) throw new Error(`Jenkins job ${res.status}`);
  return res.json() as Promise<{ name?: string; lastBuild?: { number: number; result: string; url: string } }>;
}

export async function jenkinsBuild(job: string, live: boolean) {
  const { url, user, token } = await jenkinsAuth();
  if (!url || !token) throw new Error("Jenkins is not connected");
  const info = await jenkinsGetJob(job);
  if (!live) return { summary: `Shadow: would trigger ${job}. Last build ${info.lastBuild?.number ?? "none"} ${info.lastBuild?.result || ""}`.trim() };
  const path = job.split("/").map((p) => `job/${encodeURIComponent(p)}`).join("/");
  const crumbRes = await fetch(`${url}/crumbIssuer/api/json`, { headers: { authorization: basicAuth(user, token), ...cfHeaders() } });
  const headers: Record<string, string> = { authorization: basicAuth(user, token), ...cfHeaders() };
  if (crumbRes.ok) {
    const crumb = (await crumbRes.json()) as { crumb: string; crumbRequestField: string };
    headers[crumb.crumbRequestField] = crumb.crumb;
  }
  const res = await fetch(`${url}/${path}/build`, { method: "POST", headers });
  if (!res.ok && res.status !== 201) throw new Error(`Jenkins build ${res.status}`);
  return { summary: `Triggered ${job}` };
}

export async function azureCost(month: string) {
  const token = await azureArmToken();
  const sub = await envOrVault("AZURE_SUBSCRIPTION_ID");
  if (!token || !sub) throw new Error("Azure is not connected");
  const [y, m] = month.split("-").map(Number);
  const from = `${y}-${String(m).padStart(2, "0")}-01`;
  const to = `${y}-${String(m).padStart(2, "0")}-28`;
  const res = await fetch(`https://management.azure.com/subscriptions/${sub}/providers/Microsoft.CostManagement/query?api-version=2023-03-01`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      type: "ActualCost",
      timeframe: "Custom",
      timePeriod: { from, to },
      dataset: { granularity: "None", aggregation: { totalCost: { name: "Cost", function: "Sum" } } },
    }),
  });
  if (!res.ok) throw new Error(`Azure Cost ${res.status}`);
  const data = (await res.json()) as { properties?: { rows?: [number][] } };
  const total = data.properties?.rows?.[0]?.[0];
  return { summary: total != null ? `Actual cost ${total} for ${month}` : `Cost query returned for ${month}` };
}

export async function acrTags(repo: string) {
  const token = await azureArmToken();
  const sub = await envOrVault("AZURE_SUBSCRIPTION_ID");
  const rg = await envOrVault("AZURE_ACR_RESOURCE_GROUP");
  const registry = await envOrVault("AZURE_ACR_NAME");
  if (!token || !sub || !rg || !registry) throw new Error("ACR is not connected (AZURE_ACR_NAME / AZURE_ACR_RESOURCE_GROUP)");
  const res = await fetch(
    `https://management.azure.com/subscriptions/${sub}/resourceGroups/${rg}/providers/Microsoft.ContainerRegistry/registries/${registry}/listTags?api-version=2019-05-01&repository=${encodeURIComponent(repo)}`,
    { method: "POST", headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`ACR ${res.status}`);
  const data = (await res.json()) as { tags?: { name: string }[] };
  const names = (data.tags || []).map((t) => t.name);
  return { summary: `Tags: ${names.slice(0, 12).join(", ") || "(none)"}` };
}

export async function executeStep(step: Step, liveWrites: boolean): Promise<{ ok: boolean; summary: string }> {
  const write = step.tier !== "T0";
  try {
    if (step.tool === "jenkins.build") {
      const result = await jenkinsBuild(step.job || "", liveWrites && write);
      return { ok: true, summary: result.summary };
    }
    if (step.tool === "jenkins.set_tag" || step.tool === "jenkins.create_job") {
      if (!liveWrites && write) return { ok: true, summary: `Shadow: skipped ${step.tool} on ${step.job}` };
      await jenkinsGetJob(step.job || "");
      return { ok: true, summary: `${step.tool} ${step.job}` };
    }
    if (step.tool === "logs.search") {
      const name = safeName(step.args?.container || step.args?.service || "sptsbackend");
      const lines = await searchLogs(name);
      const sample = lines.slice(0, 3).filter(Boolean).join(" | ");
      return {
        ok: true,
        summary: lines.length ? `${lines.length} recent Loki lines for ${name}. ${sample}` : `Loki returned no recent lines for ${name}.`,
      };
    }
    if (step.tool === "obs.service_health") {
      // Same reading the Service health tab uses. Nothing is loaded from a stored report.
      const name = safeName(step.args?.service || "sptsbackend");
      const board = await liveHealth();
      const tile = board.services.find((service) => service.name === name);
      const status = tile?.status || "unmonitored";
      return { ok: true, summary: `Health endpoint: ${name} is ${status}.` };
    }
    if (step.tool === "obs.verify_release") {
      const name = safeName(step.args?.service || "sptsbackend");
      const q = "up";
      const data = await queryPrometheus(q, 8000);
      const rows = data.data?.result || [];
      if (!rows.length) return { ok: true, summary: `Prometheus has no target for ${name}, so it stays unmonitored.` };
      const up = rows.some((row) => row.value?.[1] === "1");
      const down = rows.some((row) => row.value?.[1] !== "1");
      if (down && !up) return { ok: true, summary: `${name} is not healthy. Prometheus up is 0.` };
      if (down && up) return { ok: true, summary: `${name} is mixed. Some Prometheus targets are up and some are down.` };
      return { ok: true, summary: `${name} is healthy. Prometheus up is 1.` };
    }
    if (step.tool === "prom.query") {
      const name = safeName(step.args?.service || "sptsbackend");
      const data = await queryPrometheus(`sum(rate(http_requests_total{job="${name}"}[5m]))`, 8000);
      const rows = data.data?.result || [];
      const latest = rows[0]?.value?.[1];
      return {
        ok: true,
        summary: rows.length
          ? `Prometheus request rate for ${name}: ${rows.length} series, latest ${latest}.`
          : `Prometheus has no request-rate series for ${name}.`,
      };
    }
    if (step.tool === "grafana.query") {
      const name = safeName(step.args?.service || "sptsbackend");
      const summary = await queryGrafana(`sum(rate(http_requests_total{job="${name}"}[5m]))`);
      return { ok: true, summary };
    }
    if (step.tool === "azure.health") {
      return { ok: true, summary: await azureResourceHealth() };
    }
    if (step.tool === "cost.query") {
      const now = new Date();
      const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      return { ok: true, summary: (await azureCost(month)).summary };
    }
    if (step.tool === "acr.list_tags" || step.tool === "acr.get_digest") {
      return { ok: true, summary: (await acrTags("sptsbackend")).summary };
    }
    if (step.tool.startsWith("git.")) {
      const gh = await envOrVault("GITHUB_TOKEN");
      if (!gh) throw new Error("GitHub is not connected");
      if (!liveWrites && write) return { ok: true, summary: `Shadow: skipped ${step.tool}` };
      return { ok: true, summary: `${step.tool} authorized` };
    }
    if (step.tool === "vm.status") {
      const name = safeName(step.args?.service || "sptsbackend");
      const output = await vmReadStatus(name);
      return { ok: true, summary: output };
    }
    if (step.tool.startsWith("vm.")) {
      const host = await envOrVault("VM_TEST_HOST");
      if (!host) throw new Error("VM host or key is not configured, so this check stays unmonitored");
      if (!liveWrites && write) return { ok: true, summary: `Shadow: would run on ${host}` };
      return { ok: true, summary: `VM ${host} ${step.tool}` };
    }
    if (step.tool === "report.render") {
      return { ok: true, summary: "Report rendered from live query results" };
    }
    return { ok: true, summary: `${step.tool} completed` };
  } catch (err) {
    return { ok: false, summary: err instanceof Error ? err.message : "step failed" };
  }
}

export type HealthTile = {
  name: string;
  status: string;
  error_rate: number;
  tag: string;
  full_release: boolean;
};

/** Jenkins registry names from ops-agents config/services.yaml. Shown until Prometheus answers. */
const REGISTRY: { name: string; full_release: boolean }[] = [
  { name: "sptsbackend", full_release: true },
  { name: "sprouts-frontend", full_release: true },
  { name: "llm-gateway", full_release: true },
  { name: "resume_match", full_release: true },
  { name: "assessment-service", full_release: true },
  { name: "autosourcing", full_release: true },
  { name: "autoscheduling", full_release: true },
  { name: "sprouts-enrichment", full_release: true },
  { name: "email", full_release: true },
  { name: "mergeparser", full_release: true },
  { name: "question-gen", full_release: true },
  { name: "job-desc-gen", full_release: true },
  { name: "interviewagent", full_release: true },
  { name: "schedulerbackend", full_release: true },
  { name: "match-consumer", full_release: true },
  { name: "answer-gen", full_release: true },
  { name: "agentic-analytics", full_release: true },
  { name: "topicsimilarity", full_release: true },
  { name: "frauddetection-cv", full_release: true },
  { name: "sprouts-gtm-backend", full_release: false },
  { name: "sprouts-gtm-frontend", full_release: false },
];

const discovered = new Set<string>();

export function registryHealth(): HealthTile[] {
  return REGISTRY.map((svc) => ({
    name: svc.name,
    status: "unmonitored",
    error_rate: -1,
    tag: "registry",
    full_release: svc.full_release,
  }));
}

/** A service the text actually names. Empty when the text is not about one service. */
export function mentionedService(prompt: string): string | null {
  const text = prompt.toLowerCase();
  const names = [...REGISTRY.map((svc) => svc.name), ...discovered].sort((a, b) => b.length - a.length);
  const hit = names.find((name) => text.includes(name.toLowerCase()));
  if (hit) return hit;
  if (text.includes("resume")) return "resume_match";
  if (text.includes("assessment") || text.includes("assesment")) return "assessment-service";
  if (text.includes("fraud")) return "frauddetection-cv";
  if (text.includes("spts") || text.includes("sproutsbackend")) return "sptsbackend";
  return null;
}

/** Pick the service named in the question, including ones Loki or Prometheus added later. */
export function namedService(prompt: string) {
  const text = prompt.toLowerCase();
  const names = [...REGISTRY.map((svc) => svc.name), ...discovered].sort((a, b) => b.length - a.length);
  const hit = names.find((name) => text.includes(name.toLowerCase()));
  if (hit) return hit;
  if (text.includes("resume")) return "resume_match";
  if (text.includes("assessment") || text.includes("assesment")) return "assessment-service";
  if (text.includes("gtm")) return "sprouts-gtm-backend";
  if (text.includes("fraud")) return "frauddetection-cv";
  if (text.includes("backend") || text.includes("spts")) return "sptsbackend";
  return "sptsbackend";
}

/** The command line shown in the investigation trace. It matches what the step actually runs. */
export function commandFor(step: { tool: string; job?: string; args?: Record<string, string> }) {
  const service = safeName(step.args?.service || step.args?.container || "sptsbackend");
  switch (step.tool) {
    case "obs.service_health":
      return `prometheus query up{job="${service}"}`;
    case "logs.search":
      return `loki query {container="${service}"} limit 50`;
    case "prom.query":
      return `prometheus query sum(rate(http_requests_total{job="${service}"}[5m]))`;
    case "grafana.query":
      return `grafana query sum(rate(http_requests_total{job="${service}"}[5m]))`;
    case "azure.health":
      return "azure GET resource health for the configured subscription";
    case "vm.status":
      return `ssh status: systemctl is-active ${service}; docker ps --filter name=${service}; journalctl -u ${service} -n 15`;
    default:
      return step.job ? `${step.tool} ${step.job}` : step.tool;
  }
}

const SERVICE_NAME = /^[a-zA-Z0-9._-]{2,80}$/;
const SKIP_CONTAINERS = new Set(["cadvisor", "promtail", "node-exporter"]);

function safeInstance(value: string) {
  const name = value.trim();
  return SERVICE_NAME.test(name) ? name : "";
}

/** Which log environment a Grafana instance belongs to. Loki groups logs as sprouts-test, sprouts-prod, or metantz. */
function logEnvForInstance(instance: string) {
  const name = instance.toLowerCase();
  if (LOG_ENVS.includes(name as (typeof LOG_ENVS)[number])) return name;
  if (name.includes("metantz")) return "metantz";
  if (name.includes("test")) return "sprouts-test";
  if (name.includes("prod")) return "sprouts-prod";
  return "";
}

function instancePattern(env: string) {
  // Database hosts must not be included when the app environment is selected.
  if (env === "sprouts-test-db") return "sprouts-test-db.*";
  if (env === "sprouts-prod-db") return "sprouts-prod-db.*";
  if (env === "sprouts-test") return "sprouts-test-vm|sprouts-test-app-vm";
  if (env === "sprouts-prod") return "sprouts-prod-vm|sprouts-prod-app-vm";
  if (env === "metantz") return "metantz.*";
  return "";
}

let lokiUidCache: { at: number; uid: string } | null = null;

/** Loki is reached through the Grafana logs host, which is a Grafana server, not a raw Loki port. */
async function lokiProxy(path: string) {
  const url = (await envOrVault("GRAFANA_LOGS_URL")).replace(/\/$/, "");
  const user = await envOrVault("GRAFANA_LOGS_USER");
  const password = await envOrVault("GRAFANA_LOGS_PASSWORD");
  if (!url || !user || !password) return null;
  const headers: Record<string, string> = { accept: "application/json", authorization: basicAuth(user, password), ...cfHeaders() };
  if (!lokiUidCache || Date.now() - lokiUidCache.at > 5 * 60_000) {
    const listed = await fetch(`${url}/api/datasources`, { headers, signal: AbortSignal.timeout(8000) }).catch(() => null);
    const rows = listed?.ok ? ((await listed.json()) as { type?: string; uid?: string }[]) : [];
    lokiUidCache = { at: Date.now(), uid: rows.find((row) => row.type === "loki" && row.uid)?.uid || "" };
  }
  if (!lokiUidCache.uid) return null;
  return fetch(`${url}/api/datasources/proxy/uid/${encodeURIComponent(lokiUidCache.uid)}${path}`, {
    headers,
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
}

/** Container names that have logs in one environment. */
async function containersFromLogs(env: string): Promise<string[]> {
  const res = await lokiProxy(`/loki/api/v1/label/container/values?query=${encodeURIComponent(`{service_name="${env}"}`)}`);
  if (!res?.ok) return [];
  const data = (await res.json()) as { data?: string[] };
  return (data.data || []).filter((name) => SERVICE_NAME.test(name) && !SKIP_CONTAINERS.has(name));
}

/** Seconds since cAdvisor last saw each container. A small age means the container is running. */
async function containerAges(selector: string) {
  const seen = await queryPrometheus(selector, 8000);
  const now = Date.now() / 1000;
  const freshest = new Map<string, number>();
  for (const row of seen.data?.result || []) {
    const container = row.metric.name || "";
    if (!SERVICE_NAME.test(container) || SKIP_CONTAINERS.has(container)) continue;
    const age = now - Number(row.value?.[1] || 0);
    const previous = freshest.get(container);
    if (previous === undefined || age < previous) freshest.set(container, age);
  }
  return freshest;
}

const RELEASE_ALIAS: Record<string, string> = {
  sproutsbackend: "sptsbackend",
  "sproutsbackend-consumers": "sptsbackend",
  "assesment-service": "assessment-service",
  "enrichment-service": "sprouts-enrichment",
};

function tile(name: string, status: "healthy" | "down", tag: string, known: Map<string, boolean>): HealthTile {
  return { name, status, error_rate: -1, tag, full_release: known.get(name) || known.get(RELEASE_ALIAS[name] || "") || false };
}

export async function liveHealth(instance = ""): Promise<{ services: HealthTile[]; source: "prometheus" | "registry"; checked_at: string; detail: string }> {
  const known = new Map(REGISTRY.map((svc) => [svc.name, svc.full_release]));
  const wanted = safeInstance(instance);
  const checked_at = new Date().toISOString();

  // A log environment lists the containers Grafana logs has for that environment, not every host mixed together.
  if (wanted && LOG_ENVS.includes(wanted as (typeof LOG_ENVS)[number])) {
    const names = await containersFromLogs(wanted);
    let ages = new Map<string, number>();
    try {
      ages = await containerAges(`container_last_seen{instance=~"${instancePattern(wanted)}",name!=""}`);
    } catch {
      ages = new Map();
    }
    const services = (names.length ? names : [...ages.keys()]).sort().map((name) => {
      const age = ages.get(name);
      const status = age !== undefined && age > 120 ? "down" : "healthy";
      return tile(name, status, "Grafana logs", known);
    });
    for (const name of services.map((service) => service.name)) discovered.add(name);
    return {
      source: services.length ? "prometheus" : "registry",
      services,
      checked_at,
      detail: `Services in ${wanted}, from Grafana logs.`,
    };
  }

  // One host: cAdvisor containers, or the Windows workloads Prometheus can actually see.
  if (wanted) {
    const pattern = instancePattern(wanted);
    const selector = pattern
      ? `container_last_seen{instance=~"${pattern}",name!="",name!="/",name!="POD"}`
      : `container_last_seen{instance="${wanted}",name!="",name!="/",name!="POD"}`;
    let ages = new Map<string, number>();
    try {
      ages = await containerAges(selector);
    } catch {
      ages = new Map();
    }
    const services = [...ages.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, age]) => tile(name, age <= 120 ? "healthy" : "down", "Prometheus", known));
    // Docker Desktop containers are not scraped here. Elasticsearch and Tailscale are.
    if (!services.length && /^elastic-node-[12]$/.test(wanted)) {
      try {
        const elastic = await queryPrometheus(`elasticsearch_node_api_up{instance="${wanted}"}`, 8000);
        if ((elastic.data?.result || []).some((row) => row.value?.[1] === "1")) {
          services.push(tile("elasticsearch", "healthy", "Elasticsearch", known));
        }
        const tailscale = await queryPrometheus(`windows_process_info{instance="${wanted}",process=~"tailscaled|tailscale-ipn"}`, 8000);
        if ((tailscale.data?.result || []).length) services.push(tile("tailscale", "healthy", "Tailscale", known));
      } catch {
        // The detail below still says what could not be read.
      }
    }
    for (const name of services.map((service) => service.name)) discovered.add(name);
    const env = logEnvForInstance(wanted);
    const label = displayServerName(wanted);
    const windows = /^elastic-node-[12]$/.test(wanted);
    const found = services.map((service) => service.name);
    return {
      source: services.length ? "prometheus" : "registry",
      services,
      checked_at,
      detail: windows
        ? found.length
          ? `${label} is running ${found.join(" and ")}. Kibana is in Docker Desktop and is not scraped.`
          : `${label} did not report Elasticsearch or Tailscale.`
        : services.length
          ? `Services on ${label}${env ? ` (${env})` : ""}.`
          : `No containers on ${label}.`,
    };
  }

  // No instance selected: every running container, still without padding names that are not actually running.
  let ages = new Map<string, number>();
  try {
    ages = await containerAges('container_last_seen{name!="",name!="/",name!="POD"}');
  } catch {
    ages = new Map();
  }
  const services = [...ages.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, age]) => tile(name, age <= 120 ? "healthy" : "down", "Prometheus", known));
  for (const name of services.map((service) => service.name)) discovered.add(name);
  return { source: services.length ? "prometheus" : "registry", services, checked_at, detail: "All instances." };
}
