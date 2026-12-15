/**
 * Azure Key Vault lookup matching gpt-gateway get_cred_from_voult.
 * Staging uses sprouts-test-1. Secret values are never logged or returned to the browser.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const cache = globalThis as unknown as { kvToken?: { value: string; exp: number }; kvMemory?: Record<string, string> };
cache.kvMemory ??= {};

type KeyFile = { tenant: string; appId: string; password: string };

/** Service principal from keyfile.json. The password stays in that file and is never logged. */
function readKeyfile(): KeyFile | null {
  const files = [process.env.AZURE_KEYFILE_PATH, resolve(process.cwd(), "keyfile.json"), resolve(process.cwd(), "../Devops-Agent-Backend/keyfile.json")].filter(
    (file): file is string => Boolean(file),
  );
  for (const file of files) {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<KeyFile>;
      if (parsed.tenant && parsed.appId && parsed.password) {
        return { tenant: parsed.tenant, appId: parsed.appId, password: parsed.password };
      }
    } catch {
      // The next path is tried. A missing keyfile falls back to the environment.
    }
  }
  return null;
}

/** Staging and production keep separate vaults. The environment picks which one is read. */
export function currentEnv() {
  const env = (process.env.OPS_ENV || "staging").toLowerCase();
  return env.startsWith("prod") ? "prod" : "staging";
}

export function vaultUrl() {
  const host = currentEnv() === "prod" ? "sprouts-production-1" : "sprouts-test-1";
  return `https://${host}.vault.azure.net`;
}

function secretNames(name: string) {
  const hyphen = name.replaceAll("_", "-");
  const aliases: Record<string, string[]> = {
    MONGODB: currentEnv() === "prod" ? ["nlp-prod-SW-MONGODB", "nlp-prod-MONGODB"] : ["sw-staging-MONGODB", "nlp-staging-SW-MONGODB", "nlp-staging-MONGODB"],
    GITHUB_TOKEN: ["nlp-GITHUB-TOKEN"],
    VM_PEM: currentEnv() === "prod" ? ["sw-BETA-VM-PEM"] : ["sw-TEST-VM-PEM"],
    SMTP_HOST: ["ses-smtp-host", "SES-SMTP-HOST"],
    SMTP_USER: ["SES-SMTP-USER-NAME", "sw-SES-SMTP-USER-NAME", "ses-smtp-user", "SES-SMTP-USER"],
    SMTP_PASSWORD: ["SES-SMTP-PASSWORD", "sw-SES-SMTP-PASSWORD", "ses-smtp-password"],
    SMTP_FROM: ["SES-FROM", "sw-SES-FROM", "ses-from", "smtp-from"],
  };
  const prefixed = currentEnv() === "prod"
    ? [`nlp-prod-${hyphen}`, `nlp-prod-SW-${hyphen}`, `sw-prod-${hyphen}`]
    : [`sw-staging-${hyphen}`, `nlp-staging-${hyphen}`, `sw-${hyphen}`];
  return [...new Set([...(aliases[name] || []), ...prefixed, hyphen, name])];
}

async function vaultToken(): Promise<string | null> {
  const file = readKeyfile();
  const tenant = file?.tenant || process.env.AZURE_TENANT_ID;
  const clientId = file?.appId || process.env.AZURE_CLIENT_ID;
  const clientSecret = file?.password || process.env.AZURE_CLIENT_SECRET;
  if (!tenant || !clientId || !clientSecret) return null;
  if (cache.kvToken && cache.kvToken.exp > Date.now() + 60_000) return cache.kvToken.value;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
    scope: "https://vault.azure.net/.default",
  });
  const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { access_token: string; expires_in: number };
  cache.kvToken = { value: data.access_token, exp: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

/** Read one secret from Key Vault. The environment is not consulted, and the value is never logged. */
async function readVault(name: string): Promise<string | null> {
  const token = await vaultToken();
  const vault = vaultUrl();
  if (!token || !vault) return null;
  // Staging names are sw-staging-<KEY>, then the shared sw-<KEY>, then the exact name.
  for (const secretName of secretNames(name)) {
    const res = await fetch(`${vault}/secrets/${encodeURIComponent(secretName)}?api-version=7.4`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) continue;
    const data = (await res.json()) as { value?: string };
    if (data.value) return data.value;
  }
  return null;
}

/** Resolve a secret from Key Vault, then process.env. Never log the value. */
export async function getSecret(name: string): Promise<string | null> {
  if (!name) return null;
  return (await readVault(name)) || cache.kvMemory?.[name] || process.env[name] || process.env[name.replaceAll("-", "_").toUpperCase()] || null;
}

/** A Key Vault value only. Used for Amazon SES so a local SMTP password cannot be the source. */
export async function getVaultSecret(name: string): Promise<string | null> {
  if (!name) return null;
  return readVault(name);
}

/** One exact Key Vault name. Aliases and the environment are not read. The value is never logged. */
export async function getExactVaultSecret(name: string): Promise<string | null> {
  const token = await vaultToken();
  const vault = vaultUrl();
  if (!name || !token || !vault) return null;
  const res = await fetch(`${vault}/secrets/${encodeURIComponent(name)}?api-version=7.4`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { value?: string };
  return data.value || null;
}

/** Store a secret in Key Vault. The value is never logged. */
export async function putSecret(name: string, value: string) {
  cache.kvMemory ??= {};
  cache.kvMemory[name] = value;
  const token = await vaultToken();
  const vault = vaultUrl();
  if (!token || !vault) return "memory";
  const res = await fetch(`${vault}/secrets/${encodeURIComponent(name)}?api-version=7.4`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ value }),
  });
  return res.ok ? "keyvault" : "memory";
}

/** True when a secret is in memory or the environment. The value is never returned. */
export function secretPresent(name: string) {
  return Boolean(localSecret(name));
}

/** A secret this console saved, or one set in its environment. Key Vault aliases are not included. */
export function localSecret(name: string) {
  return cache.kvMemory?.[name]?.trim() || process.env[name]?.trim() || "";
}

export async function azureArmToken(): Promise<string | null> {
  // A Microsoft sign-in token is one way in. The service principal is the other.
  const oauth = await getSecret("AZURE_OAUTH_TOKEN");
  if (oauth) return oauth;
  const file = readKeyfile();
  const tenant = file?.tenant || process.env.AZURE_TENANT_ID;
  const clientId = file?.appId || process.env.AZURE_CLIENT_ID;
  const clientSecret = file?.password || process.env.AZURE_CLIENT_SECRET;
  if (!tenant || !clientId || !clientSecret) return null;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
    scope: "https://management.azure.com/.default",
  });
  const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

export function vaultConfigured() {
  return Boolean(readKeyfile() || (process.env.AZURE_CLIENT_ID && process.env.AZURE_TENANT_ID && process.env.AZURE_CLIENT_SECRET));
}

export function cfHeaders(): Record<string, string> {
  const id = process.env.CF_ACCESS_CLIENT_ID;
  const secret = process.env.CF_ACCESS_CLIENT_SECRET;
  if (!id || !secret) return {};
  return { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret };
}

export function basicAuth(user: string, password: string) {
  return "Basic " + Buffer.from(`${user}:${password}`).toString("base64");
}
