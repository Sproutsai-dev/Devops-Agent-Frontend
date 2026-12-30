/** The four accounts that are connected by signing in. What a card shows is worked out here, so it can be tested. */
export type ProviderId = "github" | "azure" | "aws" | "gcp";

export type AwsRole = { account: string; name: string; role: string };

export type Connection = {
  id: ProviderId;
  name: string;
  /** The server has the values that the sign-in needs. They are never sent here. */
  ready: boolean;
  /** Which values the server lacks, in words. Empty when it is ready. */
  missing: string;
  state: "connected" | "ended" | "none";
  pasted: boolean;
  account: string;
  /** Subscriptions or projects the account sees. */
  sees: string[];
  warning: string;
  problem: string;
  /** Why the sign-in is lost at the next restart. Empty when it is in Key Vault. */
  unsaved: string;
  since: number;
  /** Azure only: the app that Microsoft signs people in to, for the link to its settings. */
  client_id?: string;
  callback_url?: string;
};

export const PROVIDER_ORDER: ProviderId[] = ["github", "azure", "aws", "gcp"];

export const PROVIDERS: Record<ProviderId, { signIn: string; /** What the sign-in is used for once it works. */ use: string }> = {
  github: { signIn: "Connect with GitHub", use: "Used to read repositories, commits and branches." },
  azure: { signIn: "Connect with Microsoft", use: "Used to read the subscription, next to the service principal. Changes in Azure still run as the service principal." },
  aws: { signIn: "Connect with AWS", use: "Used for everything the agent does in AWS, with the role you pick. A read-only role means changes are refused." },
  gcp: { signIn: "Connect with Google", use: "Read-only. The console lists the projects the account sees; the agent does not answer questions about Google Cloud yet." },
};

export const azureAppUrl = (clientId = "") =>
  clientId
    ? `https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Authentication/appId/${encodeURIComponent(clientId)}`
    : "https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade";

/**
 * What the connect button does: go to the provider, or stay off while the server lacks the values. AWS that already works
 * with saved keys gets no button, because a sign-in there only works with IAM Identity Center.
 */
export function connectStep(item: Connection, elsewhere: boolean): "go" | "off" | "none" {
  if (item.ready) return "go";
  return item.id === "aws" && elsewhere ? "none" : "off";
}

/** The text after a browser comes back from a provider. The reason itself is on the card, not in the address. */
export function resultMessage(id: string | null, result: string | null): { ok: boolean; text: string } | null {
  const provider = PROVIDER_ORDER.find((item) => item === id);
  if (!provider || !result) return null;
  const name = { github: "GitHub", azure: "Azure", aws: "AWS", gcp: "Google Cloud" }[provider];
  if (result === "connected") return { ok: true, text: `${name} is connected.` };
  if (result === "not-set-up") return { ok: false, text: `${name} sign-in is not set up yet. What is missing is on the ${name} card.` };
  if (result === "admin-only") return { ok: false, text: "Only an admin can connect an account." };
  if (result === "signed-out") return { ok: false, text: `Your console session ended. Sign in, then connect ${name} again.` };
  return { ok: false, text: `${name} was not connected. The reason is on its card.` };
}

export function connectionPill(item: Connection, elsewhere: boolean): { tone: "ok" | "bad" | "muted"; text: string } {
  if (item.state === "connected") return { tone: "ok", text: item.pasted ? "Connected with a token" : "Signed in" };
  if (item.state === "ended") return { tone: "bad", text: "Sign in again" };
  return elsewhere ? { tone: "ok", text: "Connected with saved keys" } : { tone: "muted", text: "Not connected" };
}
