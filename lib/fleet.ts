import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { formatEdgeEvidence, latestEdgeReport, listEdgeHosts, queueEdgeJob } from "./edge-agent";

const exec = promisify(execFile);

export type Machine = { name: string; os: string; online: boolean; dns: string; self: boolean };

type TailscalePeer = { HostName?: string; DNSName?: string; OS?: string; Online?: boolean };

/** Machines on the tailnet. The address used to call a sub-agent stays off the page. */
export async function listMachines(): Promise<{ ok: boolean; detail: string; machines: Machine[] }> {
  try {
    const { stdout } = await exec("tailscale", ["status", "--json"], { timeout: 8000 });
    const data = JSON.parse(stdout) as { Self?: TailscalePeer; Peer?: Record<string, TailscalePeer> };
    const self = data.Self;
    const machines: Machine[] = [];
    if (self?.HostName) {
      machines.push({ name: self.HostName, os: self.OS || "", online: true, dns: (self.DNSName || "").replace(/\.$/, ""), self: true });
    }
    for (const peer of Object.values(data.Peer || {})) {
      if (!peer.HostName) continue;
      machines.push({
        name: peer.HostName,
        os: peer.OS || "",
        online: Boolean(peer.Online),
        dns: (peer.DNSName || "").replace(/\.$/, ""),
        self: false,
      });
    }
    machines.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
    return { ok: true, detail: `${machines.filter((item) => item.online && !item.self).length} machines online.`, machines };
  } catch {
    return { ok: false, detail: "Tailscale is installed but not signed in on this Mac.", machines: [] };
  }
}

export function pemFolder() {
  // The workspace creds folder, unless VM_PEM_DIR points somewhere else.
  const dir = process.env.VM_PEM_DIR?.trim() || resolve(process.cwd(), "../creds");
  if (!dir) return { dir: "", files: [] as string[] };
  try {
    const files = readdirSync(dir).filter((name) => name.endsWith(".pem"));
    return { dir, files };
  } catch {
    return { dir, files: [] as string[] };
  }
}

const ACTIONS = new Set(["ping", "hostname", "docker_ps", "service_status", "health_report", "investigate", "command"]);

/** One ping, so Check reports a live round trip when Tailscale can reach the machine. */
async function tailscalePing(name: string) {
  try {
    const { stdout } = await exec("tailscale", ["ping", "--c", "1", "--timeout", "3s", name], { timeout: 6000 });
    const line = stdout.split("\n").map((item) => item.trim()).find(Boolean) || "";
    const timing = line.match(/in ([\d.]+ ?ms)/i);
    return timing ? `Reachable on Tailscale in ${timing[1].replace(" ", "")}.` : "Reachable on Tailscale.";
  } catch {
    return "";
  }
}

/** A check or a command for one VM. The sub-agent runs it on the machine, because the console cannot connect in. */
export async function instructMachine(name: string, action: string, unit = "") {
  if (!ACTIONS.has(action)) {
    return { ok: false, detail: "That instruction is not one the sub-agent runs." };
  }
  // A command is the shell text. An investigation carries the question. Other actions use the unit name.
  const extra = action === "command" ? { command: unit } : action === "investigate" ? { question: unit } : undefined;
  queueEdgeJob(name, action, action === "command" ? "" : unit, extra);
  const report = latestEdgeReport(name);
  if (report && Date.now() - report.at < 5 * 60 * 1000) {
    const output = [report.output, report.metrics?.container_stats, report.metrics?.memory, report.metrics?.cpu].filter(Boolean).join("\n");
    return { ok: report.ok, detail: `${report.host}: ${report.detail}`, output };
  }

  const fleet = await listMachines();
  const machine = fleet.machines.find((item) => item.name.toLowerCase() === name.toLowerCase() && !item.self);
  if (machine?.online) {
    const ping = await tailscalePing(machine.name);
    return { ok: true, detail: ping || "Online on Tailscale. The sub-agent has not called in yet." };
  }
  if (machine && !machine.online) return { ok: false, detail: "That machine is offline on Tailscale." };
  return { ok: false, detail: "That machine has not called in. Install the sub-agent and point it at this console." };
}

/** Ask every sub-agent that has called in, then attach the latest VM readings to the answer. */
export async function subAgentEvidence(prompt: string, service: string) {
  const hosts = listEdgeHosts();
  if (!hosts.length) return formatEdgeEvidence([], false);
  const queuedAt = Date.now();
  for (const host of hosts) {
    queueEdgeJob(host, "investigate", service, { question: prompt });
  }
  const deadline = Date.now() + 8000;
  let fresh: NonNullable<ReturnType<typeof latestEdgeReport>>[] = [];
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    fresh = hosts.map((host) => latestEdgeReport(host)).filter((item): item is NonNullable<typeof item> => Boolean(item && item.at >= queuedAt));
    if (fresh.length) break;
  }
  const reports = fresh.length ? fresh : hosts.map((host) => latestEdgeReport(host)).filter((item): item is NonNullable<typeof item> => Boolean(item));
  return formatEdgeEvidence(reports, fresh.length === 0);
}
