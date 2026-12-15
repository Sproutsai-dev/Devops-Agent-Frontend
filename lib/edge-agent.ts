import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatIst } from "./time";

/** Reads plus the instructions the main agent can hand to a VM it cannot reach. */
const ACTIONS = new Set(["ping", "hostname", "docker_ps", "service_status", "health_report", "investigate", "command"]);

type EdgeJob = { id: string; action: string; unit: string; command: string; question: string };
type EdgeCommand = { command: string; ok: boolean; output: string };
type EdgeMetrics = { cpu?: string; memory?: string; disk?: string; load?: string; containers?: string; container_stats?: string; services?: string };
type EdgeReport = { host: string; ok: boolean; detail: string; output: string; metrics: EdgeMetrics; commands: EdgeCommand[]; at: number };
type EdgeBox = { jobs: Record<string, EdgeJob>; reports: Record<string, EdgeReport> };

const gate = globalThis as unknown as { __edge?: EdgeBox };

function hostKey(host: string) {
  return host.trim().toLowerCase();
}

function box() {
  // One slot per host, so a poll from one VM cannot take another VM's instruction.
  if (!gate.__edge?.jobs || !gate.__edge?.reports) gate.__edge = { jobs: {}, reports: {} };
  return gate.__edge;
}

function clip(value: unknown, max: number) {
  return String(value || "").trim().slice(0, max);
}

/** The shared bearer token. The value is never logged. */
export function agentToken() {
  if (process.env.NODE_AGENT_TOKEN?.trim()) return process.env.NODE_AGENT_TOKEN.trim();
  try {
    return readFileSync(resolve(process.cwd(), "../Devops-Sub-Agent/token"), "utf8").trim();
  } catch {
    try {
      return readFileSync(resolve(process.cwd(), "../ops-node-agent/token"), "utf8").trim();
    } catch {
      return "";
    }
  }
}

function authorized(request: Request) {
  const expected = agentToken();
  const given = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!expected || !given || expected.length !== given.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}

/** The newest report, or the report from one host when a name is given. */
export function latestEdgeReport(host?: string) {
  const reports = box().reports;
  if (host) return reports[hostKey(host)] || null;
  const all = Object.values(reports);
  if (!all.length) return null;
  return all.reduce((newest, item) => (item.at > newest.at ? item : newest));
}

export function listEdgeHosts() {
  return Object.values(box().reports).map((item) => item.host);
}

/** Leave one instruction for the next time this host calls in. */
export function queueEdgeJob(host: string, action: string, unit = "", extra?: { command?: string; question?: string }) {
  const name = hostKey(host);
  if (!name || !ACTIONS.has(action)) return false;
  box().jobs[name] = {
    id: `edge-${Date.now()}`,
    action,
    unit: unit.slice(0, 80),
    command: (extra?.command || "").slice(0, 2000),
    question: (extra?.question || "").slice(0, 500),
  };
  return true;
}

function metricsFrom(body: { metrics?: EdgeMetrics }) {
  const metrics = body.metrics || {};
  return {
    cpu: clip(metrics.cpu, 500),
    memory: clip(metrics.memory, 800),
    disk: clip(metrics.disk, 1200),
    load: clip(metrics.load, 300),
    containers: clip(metrics.containers, 2000),
    container_stats: clip(metrics.container_stats, 2500),
    services: clip(metrics.services, 800),
  };
}

/** Any deployed sub-agent dials these two paths. There is no browser session on that call. */
export async function handleEdge(request: Request, joined: string) {
  if (!authorized(request)) return Response.json({ detail: "Refused." }, { status: 401, headers: { "cache-control": "private, no-store" } });
  const body = (await request.json().catch(() => ({}))) as {
    host?: string;
    ok?: boolean;
    detail?: string;
    output?: string;
    metrics?: EdgeMetrics;
    commands?: EdgeCommand[];
  };
  const host = clip(body.host, 80);
  if (!host) return Response.json({ detail: "A host name is required." }, { status: 400, headers: { "cache-control": "private, no-store" } });
  if (joined === "edge/poll") {
    const job = box().jobs[hostKey(host)] || null;
    delete box().jobs[hostKey(host)];
    return Response.json({ ok: true, job }, { headers: { "cache-control": "private, no-store" } });
  }
  const commands = Array.isArray(body.commands)
    ? body.commands.slice(0, 8).map((item) => ({ command: clip(item?.command, 300), ok: item?.ok !== false, output: clip(item?.output, 2000) }))
    : [];
  box().reports[hostKey(host)] = {
    host,
    ok: body.ok !== false,
    detail: clip(body.detail || "The sub-agent reported in.", 300),
    output: clip(body.output, 4000),
    metrics: metricsFrom(body),
    commands,
    at: Date.now(),
  };
  return Response.json({ ok: true }, { headers: { "cache-control": "private, no-store" } });
}

function metricLines(report: EdgeReport) {
  const metrics = report.metrics || {};
  const lines = [
    metrics.load ? `Load: ${metrics.load}` : "",
    metrics.cpu ? `CPU: ${metrics.cpu}` : "",
    metrics.memory ? `Memory:\n${metrics.memory}` : "",
    metrics.disk ? `Disk:\n${metrics.disk}` : "",
    metrics.containers ? `Containers:\n${metrics.containers}` : "",
    metrics.container_stats ? `Container usage:\n${metrics.container_stats}` : "",
    metrics.services ? `Running services:\n${metrics.services}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

/** Plain-language block for a chat answer. The numbers come only from a sub-agent report. */
export function formatEdgeEvidence(reports: EdgeReport[], waiting: boolean) {
  if (!reports.length) {
    return [
      "Sub-agent",
      "No sub-agent has called in. CPU, memory, disk, and container readings are available only after Devops-Sub-Agent is running on the VM and can reach this console.",
    ].join("\n");
  }
  const blocks = reports.map((report) => {
    const when = formatIst(report.at);
    const commands = (report.commands || []).length
      ? (report.commands || []).map((item) => `$ ${item.command}\n${item.output}`).join("\n\n")
      : "";
    return [`${report.host}${when ? ` at ${when}` : ""}`, report.detail, metricLines(report), commands].filter(Boolean).join("\n");
  });
  const tail = waiting ? "The question was sent to the sub-agent. Command output from that pass arrives on its next call." : "";
  return ["Sub-agent", "The console cannot open a connection to the VM. These readings were collected on the machine.", ...blocks, tail]
    .filter(Boolean)
    .join("\n\n");
}
