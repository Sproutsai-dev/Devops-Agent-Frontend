/** The four accounts that are connected by signing in. What a card shows is worked out here, so it can be tested. */
export type ProviderId = "github" | "azure" | "aws" | "gcp";

export type AwsRole = { account: string; name: string; role: string };

export type Connection = {
  id: ProviderId;
  name: string;
  /** The app (or, for AWS, the access portal) that the sign-in needs is known to the backend. */
  ready: boolean;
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
  app: { client_id?: string; source?: string; tenant?: string; start_url?: string; region?: string };
  callback_url?: string;
};

export const PROVIDER_ORDER: ProviderId[] = ["github", "azure", "aws", "gcp"];

type Provider = {
  signIn: string;
  /** What the sign-in is used for once it works. */
  use: string;
  setupTitle: string;
  setupUrl: (app: Connection["app"]) => string;
  setupLink: string;
  steps: string[];
};

export const PROVIDERS: Record<ProviderId, Provider> = {
  github: {
    signIn: "Connect with GitHub",
    use: "Used to read repositories, commits and branches.",
    setupTitle: "GitHub OAuth app",
    setupUrl: () => "https://github.com/settings/developers",
    setupLink: "Open GitHub developer settings",
    steps: [
      "Create an OAuth app. Create it in the organization that owns the repositories (its Settings, Developer settings), so its repositories are allowed at once.",
      "Use this page's address as the homepage, and the callback address below.",
      "Generate a client secret, then paste the client ID and the secret here.",
    ],
  },
  azure: {
    signIn: "Connect with Microsoft",
    use: "Used to read the subscription, next to the service principal. Changes in Azure still run as the service principal.",
    setupTitle: "Microsoft app registration",
    setupUrl: (app) =>
      app.client_id
        ? `https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Authentication/appId/${encodeURIComponent(app.client_id)}`
        : "https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
    setupLink: "Open the app in Azure",
    steps: [
      "In the app registration, open Authentication and add a redirect URI of the type Web with the address below.",
      "Under API permissions, the app needs Azure Service Management, user_impersonation (delegated).",
      "The client ID and secret are needed here only to use another app than the one in the environment.",
    ],
  },
  aws: {
    signIn: "Connect with AWS",
    use: "Used for everything the agent does in AWS, with the role you pick. A read-only role means changes are refused.",
    setupTitle: "AWS access portal",
    setupUrl: () => "https://console.aws.amazon.com/singlesignon/home",
    setupLink: "Open IAM Identity Center",
    steps: [
      "AWS signs people in to other tools through IAM Identity Center only. Turn it on in the AWS account if it is off.",
      "Give your user a permission set (role) on the account.",
      "Copy the AWS access portal URL and the region from the Identity Center dashboard.",
    ],
  },
  gcp: {
    signIn: "Connect with Google",
    use: "Read-only. The console lists the projects the account sees; the agent does not answer questions about Google Cloud yet.",
    setupTitle: "Google OAuth client",
    setupUrl: () => "https://console.cloud.google.com/auth/clients",
    setupLink: "Open Google Auth Platform",
    steps: [
      "Set the audience to Internal. With External in testing, Google ends every sign-in after 7 days.",
      "Turn on the Cloud Resource Manager API in the same project.",
      "Create an OAuth client of the type Web application with the redirect URI below, then paste its client ID and secret here.",
    ],
  },
};

/** The text after a browser comes back from a provider. The reason itself is on the card, not in the address. */
export function resultMessage(id: string | null, result: string | null): { ok: boolean; text: string } | null {
  const provider = PROVIDER_ORDER.find((item) => item === id);
  if (!provider || !result) return null;
  const name = { github: "GitHub", azure: "Azure", aws: "AWS", gcp: "Google Cloud" }[provider];
  if (result === "connected") return { ok: true, text: `${name} is connected.` };
  if (result === "not-set-up") return { ok: false, text: `${name} sign-in is not set up yet. The steps are on the ${name} card.` };
  if (result === "admin-only") return { ok: false, text: "Only an admin can connect an account." };
  if (result === "signed-out") return { ok: false, text: `Your console session ended. Sign in, then connect ${name} again.` };
  return { ok: false, text: `${name} was not connected. The reason is on its card.` };
}

export function connectionPill(item: Connection, elsewhere: boolean): { tone: "ok" | "bad" | "muted"; text: string } {
  if (item.state === "connected") return { tone: "ok", text: item.pasted ? "Connected with a token" : "Signed in" };
  if (item.state === "ended") return { tone: "bad", text: "Sign in again" };
  return elsewhere ? { tone: "ok", text: "Connected with saved keys" } : { tone: "muted", text: "Not connected" };
}
