import { execFile } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

export type Machine = {
  id: string;
  pem: string;
  product: string;
  env: string;
  role: string;
  tags: string[];
  host_hints: string[];
};

/** The five tagged machines. A missing file leaves the list empty. */
export function loadMachines(): Machine[] {
  const path = resolve(process.cwd(), "../Devops-Agent-Backend/config/machines.json");
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as { machines?: Machine[] };
    return data.machines || [];
  } catch {
    return [];
  }
}

function hasWord(text: string, word: string) {
  return new RegExp(`\\b${word}\\b`).test(text);
}

/** The VM named by the question. A consumer defaults to the test app VM. */
export function selectMachine(prompt: string): Machine {
  const text = (prompt || "").toLowerCase();
  const machines = loadMachines();
  for (const machine of machines) {
    if (text.includes(machine.id)) return machine;
  }
  const product = text.includes("metantz") ? "metantz" : "sprouts";
  let env = "test";
  if (/\b(prod|production)\b/.test(text)) env = "prod";
  else if (!/\b(test|staging)\b/.test(text)) {
    const configured = (process.env.OPS_ENV || "staging").toLowerCase();
    env = configured.startsWith("prod") ? "prod" : "test";
  }
  const role = /\b(database|mongo|postgres|redis)\b/.test(text) || hasWord(text, "db") ? "db" : "app";
  let best = machines[0];
  let bestScore = -1;
  for (const machine of machines) {
    let score = 0;
    if (machine.product === product) score += 5;
    if (machine.env === env) score += 4;
    if (machine.role === role) score += 4;
    if (score > bestScore) {
      best = machine;
      bestScore = score;
    }
  }
  return (
    best || {
      id: "sprouts-test-app",
      pem: "sprouts_test_app_key.pem",
      product: "sprouts",
      env: "test",
      role: "app",
      tags: ["test", "app"],
      host_hints: ["sprouts-test-app"],
    }
  );
}

function credsDir() {
  return process.env.VM_PEM_DIR?.trim() || resolve(process.cwd(), "../creds");
}

/** PEM text for one catalogue file. The text is for SSH only and is not logged. */
export function readMachinePem(fileName: string) {
  const name = fileName.split("/").pop() || "";
  if (!name.endsWith(".pem")) return "";
  try {
    const files = readdirSync(credsDir());
    if (!files.includes(name)) return "";
    return readFileSync(resolve(credsDir(), name), "utf8");
  } catch {
    return "";
  }
}

function envValue(name: string) {
  return (process.env[name] || "").trim();
}

/** Tailscale name for this machine. Empty when Tailscale is not signed in. */
async function tailscaleHost(hints: string[]) {
  if (!hints.length) return "";
  try {
    const { stdout } = await exec("tailscale", ["status", "--json"], { timeout: 4000 });
    const data = JSON.parse(stdout) as { Self?: { HostName?: string; DNSName?: string }; Peer?: Record<string, { HostName?: string; DNSName?: string }> };
    const peers = [data.Self, ...Object.values(data.Peer || {})].filter(Boolean) as { HostName?: string; DNSName?: string }[];
    const ordered = [...hints].map((hint) => hint.toLowerCase()).sort((a, b) => b.length - a.length);
    for (const hint of ordered) {
      for (const peer of peers) {
        const blob = `${peer.HostName || ""} ${peer.DNSName || ""}`.toLowerCase();
        if (!blob.includes(hint)) continue;
        return (peer.DNSName || "").replace(/\.$/, "") || peer.HostName || "";
      }
    }
  } catch {
    return "";
  }
  return "";
}

/** Address, key, and the one SSH user. Every VM signs in as azureuser. */
export async function openMachine(machineId: string, prompt = "") {
  const machine = loadMachines().find((item) => item.id === machineId) || selectMachine(prompt || machineId);
  const user = envValue("VM_SSH_USER") || envValue("VM_TEST_USER") || "azureuser";
  const pem = readMachinePem(machine.pem);
  const hostKey = "VM_HOST_" + machine.id.toUpperCase().replace(/-/g, "_");
  let host = envValue(hostKey);
  if (!host && machine.id === "sprouts-test-db") host = envValue("VM_TEST_HOST");
  if (!host) host = await tailscaleHost(machine.host_hints || []);
  if (!pem) {
    return {
      ok: false as const,
      summary: `The key file ${machine.pem} is not in the creds folder, so ${machine.id} was not opened.`,
      machine,
      user,
      host: "",
      pem: "",
    };
  }
  if (!host) {
    return {
      ok: false as const,
      summary: `The key file ${machine.pem} is in the creds folder and the SSH user is ${user}. No address is set for ${machine.id}, so the console could not sign in.`,
      machine,
      user,
      host: "",
      pem,
    };
  }
  return { ok: true as const, summary: "", machine, user, host, pem };
}
