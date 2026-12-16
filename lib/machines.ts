import { execFile, spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { Client } from "ssh2";

const exec = promisify(execFile);

export type Machine = {
  id: string;
  pem: string;
  product: string;
  env: string;
  role: string;
  tags: string[];
  host_hints: string[];
  user?: string;
  host?: string;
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

function flat(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** The VM named by the question. A consumer defaults to the test app VM. */
export function selectMachine(prompt: string): Machine {
  const text = (prompt || "").toLowerCase();
  const machines = loadMachines();
  const compact = flat(text);
  for (const machine of machines) {
    if (text.includes(machine.id)) return machine;
    // "sprouts prod app server" matches the hint sprouts-prod-app-server.
    for (const hint of machine.host_hints || []) {
      const token = hint.toLowerCase();
      if (text.includes(token)) return machine;
      if (token.length > 6 && compact.includes(flat(token))) return machine;
    }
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

type TailscalePeer = { HostName?: string; DNSName?: string; TailscaleIPs?: string[] };

/** The Tailscale address. The .ts.net name needs MagicDNS, which this machine is not resolving. */
function tailscaleAddress(peer: TailscalePeer) {
  const addresses = peer.TailscaleIPs || [];
  const ipv4 = addresses.find((item) => /^\d{1,3}(\.\d{1,3}){3}$/.test(item));
  if (ipv4) return ipv4;
  const other = addresses.find((item) => item.includes(":"));
  if (other) return other;
  return (peer.DNSName || "").replace(/\.$/, "") || peer.HostName || "";
}

/** The Windows elastic-node password. Read from the backend env and never logged. */
function windowsPassword() {
  const fromProcess = (process.env.WINDOWS_SSH_PASSWORD || "").trim();
  if (fromProcess) return fromProcess;
  try {
    const path = resolve(process.cwd(), "../Devops-Agent-Backend/.env");
    const text = readFileSync(path, "utf8");
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("WINDOWS_SSH_PASSWORD=")) continue;
      let value = trimmed.slice("WINDOWS_SSH_PASSWORD=".length).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      return value;
    }
  } catch {
    return "";
  }
  return "";
}

/** Start Tailscale when this Mac is logged out of the tailnet. Empty means it is up. */
export async function ensureTailscale() {
  try {
    const { stdout } = await exec("tailscale", ["status", "--json"], { timeout: 5000 });
    const data = JSON.parse(stdout) as { BackendState?: string };
    if (data.BackendState === "Running") return "";
  } catch {
    // Status failed. Try to bring the tailnet up below.
  }
  try {
    await exec("tailscale", ["up", "--timeout=20s"], { timeout: 25000 });
    return "";
  } catch {
    return "Tailscale is not running on this Mac, so the sign-in did not start.";
  }
}

/** Live Tailscale address for a DGX or Windows node. Empty when that peer is offline. */
export async function fleetTailscaleHost(machine: Machine) {
  try {
    const { stdout } = await exec("tailscale", ["status", "--json"], { timeout: 5000 });
    const data = JSON.parse(stdout) as { Peer?: Record<string, TailscalePeer & { Online?: boolean }> };
    const hints = (machine.host_hints || []).map((hint) => hint.toLowerCase());
    const peer = Object.values(data.Peer || {}).find((item) => {
      if (machine.host && (item.TailscaleIPs || []).includes(machine.host)) return true;
      const blob = `${item.HostName || ""} ${item.DNSName || ""}`.toLowerCase();
      return hints.some((hint) => hint.length > 4 && blob.includes(hint));
    });
    if (!peer || peer.Online === false) return "";
    return tailscaleAddress(peer) || machine.host || "";
  } catch {
    return machine.host || "";
  }
}

/** Password sign-in for the Windows nodes. The password is not written into the result. */
function sshWithPassword(host: string, user: string, password: string, command: string) {
  return new Promise<string>((resolve, reject) => {
    const conn = new Client();
    const timer = setTimeout(() => {
      conn.end();
      reject(new Error("SSH timed out"));
    }, 20000);
    let out = "";
    conn
      .on("keyboard-interactive", (_name, _instructions, _lang, prompts, finish) => {
        finish(prompts.map(() => password));
      })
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
            resolve(out.trim());
          });
        });
      })
      .on("error", (err: Error) => {
        clearTimeout(timer);
        reject(err);
      })
      .connect({
        host,
        port: 22,
        username: user,
        password,
        tryKeyboard: true,
        readyTimeout: 18000,
        hostVerifier: () => true,
      });
  });
}

/** Tailscale address for this machine. Empty when Tailscale is not signed in. */
async function tailscaleHost(hints: string[]) {
  if (!hints.length) return "";
  try {
    const { stdout } = await exec("tailscale", ["status", "--json"], { timeout: 4000 });
    const data = JSON.parse(stdout) as { Self?: TailscalePeer; Peer?: Record<string, TailscalePeer> };
    const peers = [data.Self, ...Object.values(data.Peer || {})].filter(Boolean) as TailscalePeer[];
    // Longer hints win, so sprouts-prod-app-server is not replaced by a shorter name.
    const ordered = [...hints].map((hint) => hint.toLowerCase()).sort((a, b) => b.length - a.length);
    for (const hint of ordered) {
      for (const peer of peers) {
        const blob = `${peer.HostName || ""} ${peer.DNSName || ""}`.toLowerCase();
        if (!blob.includes(hint)) continue;
        return tailscaleAddress(peer);
      }
    }
  } catch {
    return "";
  }
  return "";
}

/** Address, key, and the SSH user for this machine. */
export async function openMachine(machineId: string, prompt = "") {
  const machine = loadMachines().find((item) => item.id === machineId) || selectMachine(prompt || machineId);
  const user = machine.user || envValue("VM_SSH_USER") || envValue("VM_TEST_USER") || "azureuser";
  const pem = machine.pem ? readMachinePem(machine.pem) : "";
  const hostKey = "VM_HOST_" + machine.id.toUpperCase().replace(/-/g, "_");
  // An address saved on the machine wins. Otherwise use Tailscale.
  let host = machine.host || envValue(hostKey);
  if (!host && machine.id === "sprouts-test-db") host = envValue("VM_TEST_HOST");
  if (!host) host = await tailscaleHost(machine.host_hints || []);
  if (machine.pem && !pem) {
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
      summary: `No Tailscale address is set for ${machine.id}, so the console could not sign in as ${user}.`,
      machine,
      user,
      host: "",
      pem,
    };
  }
  return { ok: true as const, summary: "", machine, user, host, pem };
}

export type FleetHost = { id: string; label: string; user: string; address: string; online: boolean };

/** Tailscale address for each catalog machine. SSH is not opened here. */
export async function machineDirectory(): Promise<FleetHost[]> {
  const machines = loadMachines();
  let peers: TailscalePeer[] = [];
  let selfOffline = false;
  try {
    const { stdout } = await exec("tailscale", ["status", "--json"], { timeout: 4000 });
    const data = JSON.parse(stdout) as { BackendState?: string; Self?: TailscalePeer; Peer?: Record<string, TailscalePeer> };
    selfOffline = data.BackendState === "Stopped";
    peers = [data.Self, ...Object.values(data.Peer || {})].filter(Boolean) as TailscalePeer[];
  } catch {
    peers = [];
  }
  return machines.map((machine) => {
    const user = machine.user || "azureuser";
    const hints = (machine.host_hints || []).map((hint) => hint.toLowerCase());
    const peer = peers.find((item) => {
      const blob = `${item.HostName || ""} ${item.DNSName || ""}`.toLowerCase();
      if (machine.host && (item.TailscaleIPs || []).includes(machine.host)) return true;
      return hints.some((hint) => hint.length > 4 && blob.includes(hint));
    });
    const address = machine.host || (peer ? tailscaleAddress(peer) : "");
    const online = !selfOffline && Boolean(peer && (peer as TailscalePeer & { Online?: boolean }).Online !== false && address);
    return { id: machine.id, label: machine.id, user, address, online };
  });
}

/** Run ssh and stop as soon as Tailscale asks for a browser check. The check link is not kept. */
function sshCommand(args: string[], timeoutMs: number) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn("ssh", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const fail = (message: string, killed = false) => {
      if (settled) return;
      settled = true;
      const err = new Error(message) as Error & { stderr: string; stdout: string; killed: boolean };
      err.stderr = stderr.replace(/https:\/\/login\.tailscale\.com\/\S+/g, "");
      err.stdout = stdout;
      err.killed = killed;
      reject(err);
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      fail("SSH timed out", true);
    }, timeoutMs);
    child.stdout.on("data", (buf: Buffer) => {
      stdout += buf.toString("utf8");
    });
    child.stderr.on("data", (buf: Buffer) => {
      stderr += buf.toString("utf8");
      if (/tailscale ssh requires|to authenticate, visit/i.test(stderr)) {
        clearTimeout(timer);
        child.kill("SIGTERM");
        fail("Tailscale SSH requires an additional check");
      }
    });
    child.on("error", (err: Error) => {
      clearTimeout(timer);
      fail(err.message);
    });
    child.on("close", (code: number | null) => {
      clearTimeout(timer);
      if (settled) return;
      if (code === 0) {
        settled = true;
        resolve({ stdout, stderr });
        return;
      }
      fail(`SSH exited ${code ?? "unknown"}`);
    });
  });
}

const SSH_COMMANDS = new Set([
  "",
  "docker ps --format '{{.Names}}\\t{{.Status}}'",
  "docker ps -a --format '{{.Names}}\\t{{.Status}}'",
  "df -h",
  "free -m && cat /proc/loadavg",
  "uptime",
]);

/** True only for the read-only commands a sign-in request is allowed to run. */
export function isAllowedSshCommand(command: string) {
  return SSH_COMMANDS.has(command);
}

/** Open a session. An empty command confirms the login and runs nothing else. */
function sshSession(host: string, user: string, pem: string, password: string, command: string) {
  return new Promise<string>((resolve, reject) => {
    const conn = new Client();
    const timer = setTimeout(() => {
      conn.end();
      reject(new Error("SSH timed out"));
    }, 20000);
    let out = "";
    const done = (value: string) => {
      clearTimeout(timer);
      conn.end();
      resolve(value);
    };
    conn
      .on("keyboard-interactive", (_name, _instructions, _lang, prompts, finish) => {
        finish(prompts.map(() => password));
      })
      .on("ready", () => {
        if (!command) {
          done("connected");
          return;
        }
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
          stream.on("close", () => done(out.trim()));
        });
      })
      .on("error", (err: Error) => {
        clearTimeout(timer);
        reject(err);
      })
      .connect({
        host,
        port: 22,
        username: user,
        password: password || undefined,
        privateKey: pem || undefined,
        tryKeyboard: Boolean(password),
        readyTimeout: 18000,
        hostVerifier: () => true,
      });
  });
}

/** Sign in. The remote command is empty unless the request asked for one. */
export async function signIn(machineId: string, prompt = "", preferredHost = "", command = "", preferredUser = "") {
  const opened = await openMachine(machineId, prompt);
  const where = opened.machine.id;
  const host = preferredHost || opened.host;
  // The Azure admin account, or the account named on this server's own deploy, wins over the default.
  const user = preferredUser || opened.user;
  opened.user = user;
  if (!opened.pem && opened.machine.pem) return { ok: false as const, summary: opened.summary, machine: opened.machine, user: opened.user, host };
  if (!host) return { ok: false as const, summary: opened.ok ? `No address was found for ${where}.` : opened.summary, machine: opened.machine, user: opened.user, host: "" };
  if (command && !SSH_COMMANDS.has(command)) {
    return { ok: false as const, summary: `The command is outside the request, so ${where} was not changed.`, machine: opened.machine, user: opened.user, host };
  }
  // A saved key, or a Windows password, confirms the session without a diagnostic command.
  if (opened.pem || (opened.machine.role === "windows" && !opened.pem)) {
    const password = opened.machine.role === "windows" && !opened.pem ? windowsPassword() : "";
    if (opened.machine.role === "windows" && !opened.pem && !password) {
      return { ok: false as const, summary: `Reached the Tailscale address for ${where}, but the Windows sign-in password is not set.`, machine: opened.machine, user: opened.user, host };
    }
    try {
      const stdout = await sshSession(host, opened.user, opened.pem, password, command);
      const shown = password ? stdout.split(password).join("").trim() : stdout.trim();
      const summary = command
        ? `Signed in to ${where} as ${opened.user}. Command output: ${shown.slice(0, 1500) || "(empty)"}`
        : `Signed in to ${where} as ${opened.user}.`;
      return { ok: true as const, summary, machine: opened.machine, user: opened.user, host };
    } catch (err) {
      const raw = err instanceof Error ? err.message : "SSH failed";
      const text = password ? raw.split(password).join("") : raw;
      const detail = /authentication methods failed|permission denied|all configured authentication/i.test(text)
        ? `Reached ${where} at ${host}, but the sign-in was rejected for ${opened.user}.`
        : /timed out|operation timed out/i.test(text)
          ? `SSH to ${where} at ${host} did not finish.`
          : `Could not sign in to ${where} as ${opened.user}.`;
      return { ok: false as const, summary: detail, machine: opened.machine, user: opened.user, host };
    }
  }
  const args = [
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=12",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", "UserKnownHostsFile=/dev/null",
  ];
  if (opened.pem && opened.machine.pem) {
    args.push("-i", resolve(credsDir(), opened.machine.pem), "-o", "IdentitiesOnly=yes");
  }
  args.push(`${opened.user}@${host}`, command || "exit");
  try {
    const { stdout } = await sshCommand(args, 18000);
    const hostname = stdout.trim().split("\n").filter(Boolean).pop() || opened.host;
    return {
      ok: true as const,
      summary: `Signed in to ${where} as ${opened.user}. The hostname is ${hostname}.`,
      machine: opened.machine,
      user: opened.user,
      host,
    };
  } catch (err) {
    const extra = err as { stderr?: string | Buffer; stdout?: string | Buffer; killed?: boolean };
    const chunk = (value?: string | Buffer) => !value ? "" : typeof value === "string" ? value : value.toString("utf8");
    // Drop the one-time check link. It dies when this SSH process ends.
    const text = `${err instanceof Error ? err.message : "SSH failed"}\n${chunk(extra.stderr)}\n${chunk(extra.stdout)}`.replace(/https:\/\/login\.tailscale\.com\/\S+/g, "");
    const detail = /permission denied/i.test(text)
      ? opened.pem
        ? `Reached ${where} at ${host}, but ${opened.user} rejected the key on this Mac.`
        : `Reached ${where} at ${host} over Tailscale, but ${opened.user} did not accept this Mac.`
      : /tailscale ssh requires|to authenticate, visit/i.test(text)
        ? `Tailscale is connected, but Tailscale SSH on ${where} is waiting for a browser check on this Mac.`
        : /timed out|operation timed out/i.test(text) || extra.killed
          ? `SSH to ${where} at ${host} did not finish.`
          : `Could not sign in to ${where} as ${opened.user}.`;
    return { ok: false as const, summary: detail, machine: opened.machine, user: opened.user, host };
  }
}
