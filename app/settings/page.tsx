"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowUpRight, Pencil, Trash2 } from "lucide-react";
import { useMe } from "@/lib/me-context";
import { toast } from "sonner";
import type { LlmSettings } from "@/lib/llm/hosted";
import { SproutsBars } from "@/components/sprouts/bars";
import { api } from "@/lib/core";

type Connector = { id: string; name: string; type: string; status: string; lastTest?: string; note?: string };
type Operator = { id: string; email: string; name: string; username?: string; role: string; passwordSet: boolean; created_at?: string };
type MailRow = { id: string; to_email: string; subject: string; status: string; created_at?: string };

const TABS = [
  { id: "account", label: "Profile" },
  { id: "password", label: "Change password" },
  { id: "users", label: "Users", admin: true },
  { id: "integration", label: "Integrations", admin: true },
  { id: "standards", label: "Standards", admin: true },
  { id: "control", label: "AI model", admin: true },
  { id: "notification", label: "Notifications" },
  { id: "email", label: "Email", admin: true },
];

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <SproutsBars />
        </div>
      }
    >
      <SettingsBody />
    </Suspense>
  );
}

function SettingsBody() {
  const { me, refresh } = useMe();
  const search = useSearchParams();
  const router = useRouter();
  const role = me?.user.role ?? "member";
  const tabs = TABS.filter((t) => !t.admin || role === "admin");
  const tab = tabs.some((t) => t.id === search.get("tab")) ? search.get("tab")! : "account";

  return (
    <div className="h-full overflow-auto bg-[#F7F8FB] dark:bg-transparent">
      {/* Center the settings block so both sides keep the same gap. */}
      <div className="mx-auto flex w-full max-w-5xl gap-10 px-8 py-10">
        <aside className="w-44 shrink-0">
          <h1 className="text-[22px] font-semibold tracking-tight">Settings</h1>
          <p className="mb-6 mt-1 text-sm text-[#6B7280] dark:text-[#A7ADB8]">Only the tabs you need.</p>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => router.replace(`/settings?tab=${t.id}`)}
              className={`mb-1 w-full rounded-lg px-3 py-2 text-left text-sm ${
                tab === t.id
                  ? "bg-[#EDE9FE] text-[#1F2430] dark:bg-[#6D5EF6] dark:text-white"
                  : "text-[#1F2430] hover:bg-white dark:text-[#E8EAF2] dark:hover:bg-white/10"
              }`}
            >
              {t.label}
            </button>
          ))}
        </aside>
        <div className="min-w-0 flex-1">
          {tab === "account" && <AccountPanel />}
          {tab === "password" && <PasswordPanel />}
          {tab === "users" && <UsersPanel />}
          {tab === "notification" && <NotificationPrefs />}
          {tab === "integration" && <IntegrationPanel />}
          {tab === "standards" && <StandardsPanel />}
          {tab === "control" && <ControlPanel kill={Boolean(me?.kill_switch)} live={Boolean(me?.live_writes)} refresh={refresh} />}
          {tab === "email" && <EmailPanel />}
        </div>
      </div>
    </div>
  );
}

function AccountPanel() {
  const { me } = useMe();
  return (
    <section className="rounded-2xl border border-[#E3E7EE] bg-white text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7] p-5">
      <h1 className="text-sm font-semibold">Account information</h1>
      <p className="mb-4 text-xs text-[#6B7280]">Update your basic information. Role comes from the operator directory.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name" value={me?.user.name || ""} />
        <Field label="Company" value="SproutsAI" />
        <Field label="Email" value={me?.user.email || ""} />
        <Field label="Role" value={me?.user.role || ""} />
      </div>
    </section>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <label className="text-xs text-[#6B7280]">
      {label}
      <Input className="mt-1" value={value} readOnly />
    </label>
  );
}

function PasswordPanel() {
  const [password, setPassword] = useState("");
  async function save() {
    const res = await api("operators/password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.detail || "Could not update password");
      return;
    }
    setPassword("");
    toast.success("Password updated for this directory account.");
  }
  return (
    <section className="max-w-md rounded-2xl border border-[#E3E7EE] bg-white text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7] p-5">
      <h1 className="text-sm font-semibold">Change password</h1>
      <p className="mb-3 text-xs text-[#6B7280]">This replaces the password for the account you signed in with. It is stored as a hash.</p>
      <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" />
      <Button className="mt-3 bg-[#6D5EF6]" disabled={password.length < 8} onClick={() => void save()}>
        Save password
      </Button>
    </section>
  );
}

function UsersPanel() {
  const [rows, setRows] = useState<Operator[]>([]);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "member">("member");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Operator | null>(null);
  const [editPassword, setEditPassword] = useState("");

  async function load() {
    const res = await api("operators");
    if (res.ok) setRows((await res.json()).operators || []);
  }
  useEffect(() => {
    // Loaded after the first paint; the state updates come from the response, not from the effect body.
    queueMicrotask(() => void load());
  }, []);

  function closeCreate() {
    setCreating(false);
    setName("");
    setUsername("");
    setEmail("");
    setRole("member");
    setPassword("");
  }

  async function create() {
    const res = await api("operators", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, username, email, role, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.detail || "Could not save user");
      return;
    }
    toast.success(data.pending ? "Sent to admin for approval" : "User saved");
    closeCreate();
    await load();
  }

  async function saveEdit() {
    if (!editing) return;
    const res = await api(`operators/${editing.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: editing.name,
        username: editing.username,
        email: editing.email,
        role: editing.role,
        password: editPassword || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.detail || "Could not update user");
      return;
    }
    setEditing(null);
    setEditPassword("");
    await load();
  }

  async function remove(id: string) {
    const res = await api(`operators/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json();
      toast.error(data.detail || "Could not delete");
      return;
    }
    await load();
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-sm font-semibold">Users</h1>
          <p className="text-xs text-[#6B7280]">Every account is listed here. An admin can change the name, username, email, password, and role.</p>
        </div>
        <Button className="bg-[#6D5EF6]" onClick={() => setCreating(true)}>
          Create user
        </Button>
      </div>
      <div className="overflow-hidden rounded-2xl border border-[#E3E7EE] bg-white text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7]">
        {rows.map((r) => (
          <div key={r.id} className="flex items-start gap-3 border-b border-[#F3F4F6] px-4 py-3 last:border-0">
            {/* Name, role, and sign-in fields stay on one row so edit is always in view. */}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.name}</span>
                <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 text-xs">{r.role}</span>
                <span className="text-xs text-[#6B7280]">{r.passwordSet ? "Password set" : "No password"}</span>
              </div>
              <div className="mt-1 text-xs text-[#6B7280]">
                {r.username || "No username"} · {r.email}
                {r.created_at ? ` · joined ${r.created_at.slice(0, 10)}` : ""}
              </div>
            </div>
            <button type="button" className="rounded-lg p-1 text-[#6D5EF6] hover:bg-[#F3F0FF]" aria-label={`Edit ${r.name}`} onClick={() => setEditing({ ...r })}>
              <Pencil className="h-4 w-4" />
            </button>
            <button type="button" className="rounded-lg p-1 text-[#E5484D] hover:bg-red-50" aria-label={`Delete ${r.name}`} onClick={() => void remove(r.id)}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <Dialog open={creating} onOpenChange={(o) => { if (!o) closeCreate(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create user</DialogTitle>
            <DialogDescription>Name, username, email, role, and a password of at least 8 characters.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <label className="grid gap-1 text-xs text-[#6B7280]">
              Name
              <Input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-[#6B7280]">
              Username
              <Input aria-label="Username" value={username} onChange={(e) => setUsername(e.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-[#6B7280]">
              Email
              <Input aria-label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-[#6B7280]">
              Role
              <select className="rounded-lg border border-[#E3E7EE] px-3 py-2 text-sm text-[#1F2430]" value={role} onChange={(e) => setRole(e.target.value as "admin" | "member")}>
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs text-[#6B7280]">
              Password
              <Input aria-label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeCreate}>
              Cancel
            </Button>
            <Button className="bg-[#6D5EF6]" onClick={() => void create()} disabled={!name || !username || !email || password.length < 8}>
              Create user
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(editing)}
        onOpenChange={(o) => {
          if (!o) {
            setEditing(null);
            setEditPassword("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update user</DialogTitle>
            <DialogDescription>Name, username, email, role, and a new password when you want one.</DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="grid gap-2">
              <Input aria-label="Name" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              <Input aria-label="Username" value={editing.username || ""} onChange={(e) => setEditing({ ...editing, username: e.target.value })} />
              <Input aria-label="Email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
              <select
                className="rounded-lg border border-[#E3E7EE] px-3 py-2 text-sm"
                value={editing.role}
                onChange={(e) => setEditing({ ...editing, role: e.target.value })}
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>
              <Input
                type="password"
                placeholder="New password (leave blank to keep)"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button className="bg-[#6D5EF6]" onClick={() => void saveEdit()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NotificationPrefs() {
  return (
    <section className="rounded-2xl border border-[#E3E7EE] bg-white text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7] p-5">
      <h1 className="text-sm font-semibold">Notifications</h1>
      <p className="mb-3 text-xs text-[#6B7280]">Approval mail and the in-app note go to admin accounts only. A service going down, and the other alerts, go to every operator.</p>
      <div className="flex gap-2">
        <Button variant="outline">Unmute all email</Button>
        <Button variant="outline">Unmute all in app</Button>
      </div>
    </section>
  );
}

function IntegrationPanel() {
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [urls, setUrls] = useState({ jenkinsUrl: "", prometheusUrl: "", grafanaMetricsUrl: "", grafanaLogsUrl: "", acrName: "" });
  const [status, setStatus] = useState<Record<string, { urlSet?: boolean; tokenSet?: boolean; oauthReady?: boolean; tokenMask?: string; tokenLabel?: string; subscriptionMask?: string; subscriptionSet?: boolean }>>({});
  async function load() {
    const [c, i] = await Promise.all([api("connectors"), api("integrations")]);
    if (c.ok) setConnectors((await c.json()).connectors || []);
    if (i.ok) {
      const data = await i.json();
      setUrls({
        jenkinsUrl: data.integrations?.jenkinsUrl || "",
        prometheusUrl: data.integrations?.prometheusUrl || "",
        grafanaMetricsUrl: data.integrations?.grafanaMetricsUrl || "",
        grafanaLogsUrl: data.integrations?.grafanaLogsUrl || "",
        acrName: data.integrations?.acrName || "",
      });
      setStatus(data.status || {});
    }
  }
  useEffect(() => {
    // Loaded after the first paint; the state updates come from the response, not from the effect body.
    queueMicrotask(() => void load());
  }, []);
  async function save() {
    const res = await api("integrations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(urls),
    });
    if (!res.ok) toast.error("Could not save URLs");
    else toast.success("URLs saved to the database.");
    await load();
  }
  async function probe(id: string) {
    const res = await api(`connectors/${id}/test`, { method: "POST" });
    const data = await res.json();
    if (!res.ok || !data.ok) toast.error(data.detail || "Not reachable");
    else toast.success(data.detail || "Live");
    await load();
  }
  const fields: { key: keyof typeof urls; label: string; connector?: string; statusKey: string }[] = [
    { key: "jenkinsUrl", label: "Jenkins URL", connector: "jenkins", statusKey: "jenkins" },
    { key: "grafanaMetricsUrl", label: "Grafana metrics URL", connector: "grafana", statusKey: "grafana" },
    { key: "grafanaLogsUrl", label: "Grafana logs URL", connector: "grafana_logs", statusKey: "grafana_logs" },
    { key: "prometheusUrl", label: "Prometheus URL", connector: "prometheus", statusKey: "prometheus" },
    { key: "acrName", label: "ACR name", connector: "azure", statusKey: "azure" },
  ];
  return (
    <div className="space-y-3">
      <p className="text-xs text-[#6B7280]">The connected URL is shown here. Tokens stay in App Secrets / Key Vault.</p>
      <p className="text-xs text-[#6B7280]">The arrow opens that URL. The header counts a source when its URL or token is set, or when Test live gets an answer. VM host and Amaara are not in that count.</p>
      {fields.map((f) => {
        const st = status[f.statusKey] || {};
        const connector = connectors.find((c) => c.id === f.connector);
        const href = /^https?:\/\//i.test(urls[f.key]) ? urls[f.key] : "";
        return (
          <article key={f.key} className="rounded-2xl border border-[#E3E7EE] bg-white text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7] p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">{f.label}</h2>
              <div className="flex gap-2">
                {st.urlSet && <Badge variant="outline">{f.key === "acrName" ? "Name set" : "URL set"}</Badge>}
                {st.tokenSet && <Badge className="bg-[#ECFDF3] text-[#15803D]">Token set</Badge>}
                {connector && <Badge variant="outline">{connector.status}</Badge>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Input
                className="flex-1"
                value={urls[f.key]}
                onChange={(e) => setUrls({ ...urls, [f.key]: e.target.value })}
                placeholder={f.key === "acrName" ? "registry name" : "https://…"}
              />
              {href && (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ${f.label}`}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E3E7EE] text-[#6D5EF6]"
                >
                  <ArrowUpRight className="h-4 w-4" />
                </a>
              )}
            </div>
            {f.key === "acrName" && (
              <p className="mt-2 text-xs text-[#6B7280]">Registry names from the Azure subscription. Test live checks that Azure sign-in.</p>
            )}
            {f.connector && (
              <Button size="sm" variant="outline" className="mt-2" onClick={() => void probe(f.connector!)}>
                Test live
              </Button>
            )}
          </article>
        );
      })}
      <ConnectSource
        title="GitHub"
        oauthHref="/api/v1/oauth/github/start"
        oauthLabel="Connect with GitHub"
        secretPath="/api/v1/secrets/github"
        oauthReady={Boolean(status.github?.oauthReady)}
        tokenSet={Boolean(status.github?.tokenSet)}
        tokenMask={status.github?.tokenMask || ""}
        note={
          status.github?.tokenSet
            ? "A GitHub token is saved. It is shown masked. Paste a new token only to replace it."
            : "No GitHub token is saved yet. Create one under GitHub Settings, Developer settings, Personal access tokens. A classic token needs the repo scope. Paste it here. A token from another product is not used."
        }
        onSaved={() => void load()}
        onTest={() => void probe("github")}
      />
      <ConnectSource
        title="Azure"
        oauthHref="/api/v1/oauth/azure/start"
        oauthLabel="Connect with Microsoft"
        secretPath="/api/v1/secrets/azure"
        oauthReady={Boolean(status.azure?.oauthReady)}
        tokenSet={Boolean(status.azure?.tokenSet)}
        tokenMask={status.azure?.tokenMask || ""}
        tokenLabel={status.azure?.tokenLabel || "Token"}
        subscriptionMask={status.azure?.subscriptionMask || ""}
        note={
          status.azure?.subscriptionSet || status.azure?.tokenSet
            ? "The subscription and service principal already in the environment are shown masked. Test live checks that Azure accepts that sign-in. The field stays masked until you paste a replacement."
            : "Sign in with Microsoft, or paste an Azure token. The service principal in the environment is the other way in."
        }
        onSaved={() => void load()}
        onTest={() => void probe("azure")}
      />
      {[
        { id: "edge", label: "Sub-agent", note: "One sub-agent runs on each VM and calls this console. Amaara is not part of this source count. There is no inbound connection." },
      ].map((extra) => {
        const connector = connectors.find((c) => c.id === extra.id);
        return (
          <article key={extra.id} className="rounded-2xl border border-[#E3E7EE] bg-white text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7] p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">{extra.label}</h2>
              {connector && <Badge variant="outline">{connector.status}</Badge>}
            </div>
            <p className="text-xs text-[#6B7280]">{extra.note}</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={() => void probe(extra.id)}>
              Test live
            </Button>
          </article>
        );
      })}
      <Button className="bg-[#6D5EF6]" onClick={() => void save()}>
        Save URLs
      </Button>
    </div>
  );
}

function ConnectSource({
  title,
  note,
  oauthHref,
  oauthLabel,
  secretPath,
  oauthReady,
  tokenSet,
  tokenMask = "",
  tokenLabel = "Token",
  subscriptionMask = "",
  onSaved,
  onTest,
}: {
  title: string;
  note: string;
  oauthHref: string;
  oauthLabel: string;
  secretPath: string;
  oauthReady: boolean;
  tokenSet: boolean;
  tokenMask?: string;
  tokenLabel?: string;
  subscriptionMask?: string;
  onSaved: () => void;
  onTest: () => void;
}) {
  const [token, setToken] = useState("");
  const [replacing, setReplacing] = useState(false);
  // The mask is only a display. Saving it would store bullets in place of the real secret.
  const shownToken = !replacing && tokenMask && !token ? tokenMask : token;
  async function save() {
    if (!token.trim() || token === tokenMask) return;
    const res = await fetch(secretPath, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!res.ok) toast.error("Could not save the token");
    else {
      setToken("");
      setReplacing(false);
      toast.success("Token saved. It is shown masked.");
      onSaved();
    }
  }
  return (
    <article className="rounded-2xl border border-[#E3E7EE] bg-white p-4 text-[#1F2430]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <div className="flex gap-2">
          {subscriptionMask && <Badge className="bg-[#ECFDF3] text-[#15803D]">Subscription set</Badge>}
          {tokenSet && <Badge className="bg-[#ECFDF3] text-[#15803D]">Token set</Badge>}
        </div>
      </div>
      <p className="text-xs text-[#6B7280]">{note}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <a href={oauthHref} className="rounded-lg bg-[#6D5EF6] px-3 py-1.5 text-sm text-white">
          {oauthLabel}
        </a>
        <Button size="sm" variant="outline" onClick={onTest}>
          Test live
        </Button>
      </div>
      {!oauthReady && <p className="mt-2 text-xs text-[#6B7280]">Add the client id and secret in .env before the sign-in button can start.</p>}
      {subscriptionMask && (
        <label className="mt-3 block text-xs text-[#6B7280]">
          Subscription
          <Input className="mt-1" readOnly value={subscriptionMask} aria-label={`${title} subscription`} />
        </label>
      )}
      <label className="mt-3 block text-xs text-[#6B7280]">
        {tokenLabel}
        <div className="mt-1 flex flex-wrap gap-2">
        <Input
          type={shownToken === tokenMask && tokenMask ? "text" : "password"}
          value={shownToken}
          autoComplete="off"
          placeholder="Paste a token"
          aria-label={`${title} ${tokenLabel}`}
          onFocus={() => {
            // Clear the mask only while replacing. Blur restores it if nothing new was typed.
            if (tokenMask && !replacing) setReplacing(true);
          }}
          onBlur={() => {
            if (!token.trim()) setReplacing(false);
          }}
          onChange={(e) => {
            const next = e.target.value;
            // A keystroke on the mask must not keep the bullets as part of the new secret.
            if (!replacing && tokenMask && next.includes("•")) {
              setReplacing(true);
              setToken("");
              return;
            }
            setReplacing(true);
            setToken(next);
          }}
        />
        <Button size="sm" variant="outline" disabled={!token.trim() || token === tokenMask} onClick={() => void save()}>
          Save token
        </Button>
        </div>
      </label>
    </article>
  );
}

function StandardsPanel() {
  const [patchBranch, setPatchBranch] = useState("");
  const [extras, setExtras] = useState<{ name: string; value: string }[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Load the saved branch. An empty field means no patch branch has been set.
    api("settings/standards")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { standards?: { patchBranch?: string; extras?: { name: string; value: string }[] } } | null) => {
        setPatchBranch(data?.standards?.patchBranch || "");
        setExtras(data?.standards?.extras || []);
        setReady(true);
      })
      .catch(() => setReady(true));
  }, []);
  async function save() {
    const res = await api("settings/standards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ patchBranch, extras }),
    });
    const data = (await res.json().catch(() => ({}))) as { detail?: string; standards?: { patchBranch: string; extras: { name: string; value: string }[] } };
    if (!res.ok) {
      toast.error(data.detail || "Could not save the standard values");
      return;
    }
    setPatchBranch(data.standards?.patchBranch || "");
    setExtras(data.standards?.extras || []);
    toast.success("Saved. Patch releases use this branch.");
  }
  if (!ready) return <SproutsBars />;
  return (
    <section className="rounded-2xl border border-[#E3E7EE] bg-white p-5 text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7]">
      <h1 className="text-sm font-semibold">Standard values</h1>
      <p className="mb-4 text-xs text-[#6B7280]">Patch releases use the branch saved here. Nothing is deployed from this page.</p>
      <label className="text-xs text-[#6B7280]">
        Patch release branch
        <Input className="mt-1" value={patchBranch} placeholder="release/1.2.3" onChange={(e) => setPatchBranch(e.target.value)} />
      </label>
      <div className="mt-4 space-y-2">
        {extras.map((row, index) => (
          <div key={index} className="flex gap-2">
            <Input
              value={row.name}
              placeholder="Name"
              aria-label="Standard value name"
              onChange={(e) => setExtras(extras.map((item, i) => (i === index ? { ...item, name: e.target.value } : item)))}
            />
            <Input
              value={row.value}
              placeholder="Value"
              aria-label="Standard value"
              onChange={(e) => setExtras(extras.map((item, i) => (i === index ? { ...item, value: e.target.value } : item)))}
            />
            <Button size="sm" variant="outline" type="button" onClick={() => setExtras(extras.filter((_, i) => i !== index))}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <Button size="sm" variant="outline" type="button" onClick={() => setExtras([...extras, { name: "", value: "" }])}>
          Add a value
        </Button>
        <Button className="bg-[#6D5EF6]" type="button" onClick={() => void save()}>
          Save
        </Button>
      </div>
    </section>
  );
}

function ControlPanel({ refresh }: { kill: boolean; live: boolean; refresh: () => Promise<void> }) {
  const [llm, setLlm] = useState<LlmSettings | null>(null);
  useEffect(() => {
    api("settings/llm")
      .then((r) => r.json())
      .then((d) => setLlm(d.llm));
    void refresh();
  }, [refresh]);
  async function saveMode(mode: "hosted" | "api_key") {
    const res = await api("settings/llm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode }),
    });
    const data = await res.json();
    setLlm(data.llm);
    toast.success(mode === "hosted" ? "Hosted LLM is on." : "Direct API key mode is on.");
  }
  return (
    <section className="rounded-2xl border border-[#E3E7EE] bg-white text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7] p-5">
      <h2 className="text-sm font-semibold">LLM</h2>
      <p className="mb-3 text-xs text-[#6B7280]">Hosted mode uses URL + model only. No token is sent. Writes are always live after confirmation.</p>
      <div className="flex gap-2">
        <Button variant={llm?.mode === "hosted" ? "default" : "outline"} className={llm?.mode === "hosted" ? "bg-[#6D5EF6]" : ""} onClick={() => void saveMode("hosted")}>
          Hosted
        </Button>
        <Button variant={llm?.mode === "api_key" ? "default" : "outline"} className={llm?.mode === "api_key" ? "bg-[#6D5EF6]" : ""} onClick={() => void saveMode("api_key")}>
          Direct API key
        </Button>
        <Button
          variant="outline"
          onClick={async () => {
            const res = await api("settings/llm/test", { method: "POST" });
            const data = await res.json();
            if (!res.ok) toast.error(data.detail || "Failed");
            else toast.success(data.preview);
          }}
        >
          Test hosted call
        </Button>
      </div>
    </section>
  );
}

function EmailPanel() {
  const [rows, setRows] = useState<MailRow[]>([]);
  useEffect(() => {
    api("emails")
      .then((r) => r.json())
      .then((d) => setRows(d.emails || []));
  }, []);
  return (
    <div>
      <h1 className="mb-1 text-sm font-semibold">Email queue</h1>
      <p className="mb-4 text-xs text-[#6B7280]">
        Mail goes out through Amazon SES. The user and password come from Key Vault. Approval
        mail goes only to admin addresses. Service-down mail goes to every operator. Each approval mail includes the plan.
      </p>
      {rows.map((r) => (
        <article key={r.id} className="mb-2 rounded-xl border border-[#E3E7EE] bg-white p-3 text-sm text-[#1F2430] dark:border-white/10 dark:bg-[#1C2230] dark:text-[#F4F5F7]">
          <div className="font-medium">{r.subject}</div>
          <div className="text-xs text-[#6B7280]">
            {r.to_email} · {r.status}
          </div>
        </article>
      ))}
      {rows.length === 0 && <p className="text-sm text-[#6B7280]">No mail yet.</p>}
    </div>
  );
}
