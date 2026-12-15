import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { docsGet, docsUpsert } from "./mongo";
import { registryNames } from "./azure/inventory";
import { getExactVaultSecret, secretPresent } from "./secrets/vault";

let siblingEnvFile: Record<string, string> | null = null;

/** A URL from the operations agent env when this console did not store its own. Never returns a password. */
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
        if (key && value && /URL|HOST/i.test(key)) siblingEnvFile[key] = value;
      }
    } catch {
      // The agent env is optional.
    }
  }
  return siblingEnvFile[name] || "";
}

function connectedUrl(stored: string | undefined, envNames: string[]) {
  if (stored?.trim()) return stored.trim();
  for (const name of envNames) {
    const value = process.env[name]?.trim() || siblingEnv(name);
    if (value) return value;
  }
  return "";
}

export type IntegrationConfig = {
  id: string;
  jenkinsUrl?: string;
  prometheusUrl?: string;
  grafanaMetricsUrl?: string;
  grafanaLogsUrl?: string;
  githubUrl?: string;
  vmHost?: string;
  acrName?: string;
};

const KEYS = [
  "jenkinsUrl",
  "prometheusUrl",
  "grafanaMetricsUrl",
  "grafanaLogsUrl",
  "githubUrl",
  "vmHost",
  "acrName",
] as const;

export async function getIntegrations(): Promise<IntegrationConfig> {
  return (await docsGet<IntegrationConfig>("integrations", "default")) || { id: "default" };
}

/** Stored URL, or the URL already set in the environment. Passwords are not included. */
export async function visibleIntegrations(): Promise<IntegrationConfig> {
  const stored = await getIntegrations();
  return {
    ...stored,
    jenkinsUrl: connectedUrl(stored.jenkinsUrl, ["JENKINS_URL"]),
    prometheusUrl: connectedUrl(stored.prometheusUrl, ["PROMETHEUS_URL"]),
    grafanaMetricsUrl: connectedUrl(stored.grafanaMetricsUrl, ["GRAFANA_METRICS_URL"]),
    grafanaLogsUrl: connectedUrl(stored.grafanaLogsUrl, ["GRAFANA_LOGS_URL"]),
    vmHost: connectedUrl(stored.vmHost, ["VM_TEST_HOST"]),
    acrName: stored.acrName?.trim() || (await registryNames()).join(", "),
  };
}

export async function saveIntegrations(patch: Partial<IntegrationConfig>) {
  const current = await getIntegrations();
  const next: IntegrationConfig = { ...current, ...patch, id: "default" };
  await docsUpsert("integrations", "default", next);
  return next;
}

/** URL from the database, then env. Tokens stay in env / Key Vault and are never returned. */
export async function integrationUrl(kind: (typeof KEYS)[number], envNames: string[]) {
  const stored = await getIntegrations();
  const fromDb = stored[kind]?.trim();
  if (fromDb) return fromDb.replace(/\/$/, "");
  for (const name of envNames) {
    const v = process.env[name]?.trim();
    if (v) return v.replace(/\/$/, "");
  }
  return "";
}

export function secretSet(envNames: string[]) {
  return envNames.some((n) => Boolean(process.env[n]?.trim()));
}

export async function integrationStatus() {
  const stored = await getIntegrations();
  return {
    jenkins: { url: stored.jenkinsUrl || "", urlSet: Boolean(connectedUrl(stored.jenkinsUrl, ["JENKINS_URL"])), tokenSet: secretSet(["JENKINS_ADMIN_TOKEN"]) },
    prometheus: { url: stored.prometheusUrl || "", urlSet: Boolean(connectedUrl(stored.prometheusUrl, ["PROMETHEUS_URL"])), tokenSet: false },
    grafana: { url: stored.grafanaMetricsUrl || "", urlSet: Boolean(connectedUrl(stored.grafanaMetricsUrl, ["GRAFANA_METRICS_URL"])), tokenSet: secretSet(["GRAFANA_METRICS_PASSWORD"]) },
    grafana_logs: { url: stored.grafanaLogsUrl || "", urlSet: Boolean(connectedUrl(stored.grafanaLogsUrl, ["GRAFANA_LOGS_URL"])), tokenSet: secretSet(["GRAFANA_LOGS_PASSWORD"]) },
    github: {
      url: stored.githubUrl || "https://api.github.com",
      urlSet: Boolean(stored.githubUrl || secretPresent("GITHUB_TOKEN")),
      tokenSet: secretPresent("GITHUB_TOKEN") || Boolean(await getExactVaultSecret("GITHUB_TOKEN")),
      oauthReady: secretSet(["GITHUB_CLIENT_ID"]) && secretSet(["GITHUB_CLIENT_SECRET"]),
    },
    vm: { url: stored.vmHost || "", urlSet: Boolean(stored.vmHost || process.env.VM_TEST_HOST), tokenSet: secretSet(["VM_TEST_PEM", "VM_TEST_HOST"]) },
    azure: {
      url: stored.acrName || "",
      urlSet: Boolean(stored.acrName?.trim() || (await registryNames()).length),
      tokenSet: secretPresent("AZURE_CLIENT_SECRET") || secretPresent("AZURE_OAUTH_TOKEN"),
      oauthReady: secretSet(["AZURE_TENANT_ID"]) && secretSet(["AZURE_CLIENT_ID"]) && secretSet(["AZURE_CLIENT_SECRET"]),
    },
  };
}
