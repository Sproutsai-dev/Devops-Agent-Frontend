import { getSecret } from "../secrets/vault";

export type LlmMode = "hosted" | "api_key";

export type LlmSettings = {
  mode: LlmMode;
  /** Optional Key Vault names when env is empty. Hosted mode never sends a token. */
  hostedBaseUrlSecret: string;
  hostedModelSecret: string;
  apiBaseUrl: string;
  apiKeySet: boolean;
};

export function defaultLlmSettings(): LlmSettings {
  return {
    mode: "hosted",
    hostedBaseUrlSecret: "hosted-llm-base-url",
    hostedModelSecret: "hosted-llm-model",
    apiBaseUrl: "",
    apiKeySet: false,
  };
}

function chatUrl(base: string) {
  const trimmed = base.replace(/\/$/, "");
  return trimmed.endsWith("/chat/completions") ? trimmed : `${trimmed}/chat/completions`;
}

/**
 * Hosted LLM: URL + model only. Env wins (LLM_HOSTED_BASE_URL / LLM_HOSTED_MODEL).
 * No Authorization header is sent. Direct API key mode is the only path that uses a key.
 */
export async function resolveLlm(settings: LlmSettings): Promise<{ url: string; token: string; model: string } | { error: string }> {
  if (settings.mode === "hosted") {
    const url =
      process.env.LLM_HOSTED_BASE_URL ||
      process.env.LLM_HOSTED_CHAT_URL ||
      (await getSecret(settings.hostedBaseUrlSecret)) ||
      "";
    const model = process.env.LLM_HOSTED_MODEL || (await getSecret(settings.hostedModelSecret)) || "hosted";
    if (!url) {
      return { error: "Hosted LLM is on, but LLM_HOSTED_BASE_URL is not set (and Key Vault has no hosted-llm-base-url)." };
    }
    return { url: chatUrl(url), token: "", model };
  }
  const key = await getSecret("llm-primary");
  const url = settings.apiBaseUrl || process.env.OPENAI_COMPATIBLE_BASE_URL || "https://api.openai.com/v1";
  if (!key) return { error: "Direct API key mode is on, but no key is stored (llm-primary)." };
  return { url: chatUrl(url), token: key, model: process.env.LLM_HOSTED_MODEL || "hosted" };
}

export async function llmComplete(settings: LlmSettings, prompt: string): Promise<{ content: string } | { error: string }> {
  const resolved = await resolveLlm(settings);
  if ("error" in resolved) return resolved;
  const headers: Record<string, string> = { "content-type": "application/json" };
  // Hosted gateway has no token. Direct mode attaches the stored vendor key.
  if (resolved.token) headers.authorization = `Bearer ${resolved.token}`;
  const res = await fetch(resolved.url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: resolved.model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0,
    }),
  });
  if (!res.ok) return { error: `Hosted LLM returned ${res.status}` };
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const content = data.choices?.[0]?.message?.content || "";
  return { content };
}
