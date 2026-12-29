"use client";

import { secretNameProblem, secretValueProblem } from "@/lib/keyvault";
import type { AwsStatus, LearningStats } from "@/lib/types";
import { CLOUD_PROVIDERS, cloudProvider } from "@/lib/clouds";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  ArrowUpRight,
  Check,
  Lock,
  LogOut,
  MessageSquare,
  Bell,
  BrainCircuit,
  Cloud,
  GitBranch,
  KeyRound,
  Mail,
  Pencil,
  Plug,
  Plus,
  Radio,
  Ruler,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  User,
  Users,
  Workflow,
  Activity,
  BarChart3,
  FileText,
  Container,
  type LucideIcon,
} from "lucide-react";
import { Card, EmptyState, INK, MOTION, MUTED, Monogram, Pill, type PillTone } from "@/components/ui/page-kit";
import { useMe } from "@/lib/me-context";
import { toast } from "sonner";
import type { LlmSettings } from "@/lib/types";
import { SproutsBars } from "@/components/sprouts/bars";
import { api } from "@/lib/core";

type Connector = { id: string; name: string; type: string; status: string; lastTest?: string; note?: string };
type Operator = { id: string; email: string; name: string; username?: string; role: string; passwordSet: boolean; created_at?: string };
type MailRow = { id: string; to_email: string; subject: string; status: string; created_at?: string };

const TABS: { id: string; label: string; hint: string; icon: LucideIcon; admin?: boolean }[] = [
  { id: "account", label: "Profile", hint: "Your name and role", icon: User },
  { id: "password", label: "Change password", hint: "Sign-in password", icon: KeyRound },
  { id: "users", label: "Users", hint: "Operators and roles", icon: Users, admin: true },
  { id: "integration", label: "Integrations", hint: "Jenkins, Grafana, Azure…", icon: Plug, admin: true },
  { id: "keyvault", label: "Key Vault", hint: "Create secrets", icon: Lock, admin: true },
  { id: "standards", label: "Standards", hint: "Release defaults", icon: Ruler, admin: true },
  { id: "control", label: "AI model", hint: "Which model answers", icon: BrainCircuit, admin: true },
  { id: "notification", label: "Notifications", hint: "Mail and in-app", icon: Bell },
  { id: "email", label: "Email", hint: "Outgoing mail queue", icon: Mail, admin: true },
  { id: "learning", label: "Learning", hint: "Answer accuracy over time", icon: BarChart3, admin: true },
];

/** One settings section: icon, title and helper text on the left, the main action on the right. */
function Panel({ icon: Icon, title, description, actions, children }: { icon: LucideIcon; title: string; description?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--ink)] pb-3">
        <div className="min-w-0">
          <h2 className={`display flex items-center gap-2 text-[1.5rem] leading-tight font-[440] ${INK}`}>
            <Icon className="h-4 w-4 text-[var(--quiet)]" strokeWidth={1.5} />
            {title}
          </h2>
          {description ? <p className={`mt-1 max-w-xl text-[13.5px] leading-6 ${MUTED}`}>{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="py-5">{children}</div> : null}
    </section>
  );
}

const GRADIENT_BUTTON = "rounded-[3px] bg-[var(--ink)] text-[var(--paper)] hover:bg-[color-mix(in_srgb,var(--ink)_86%,var(--signal))]";

function statusTone(status?: string): PillTone {
  const value = (status || "").toLowerCase();
  if (/live|connected|ok|online|ready|configured/.test(value)) return "ok";
  if (/offline|error|fail|down/.test(value)) return "bad";
  if (/partial|degraded|pending|unknown/.test(value)) return "warn";
  return "muted";
}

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

  const current = tabs.find((t) => t.id === tab) || tabs[0];

  return (
    <div className="paper h-full overflow-auto">
      <div className="mx-auto w-full max-w-6xl px-6 pt-10 pb-16 lg:px-10">
        <header className="mb-10 border-b border-[var(--ink)] pb-5">
          <p className="smallcaps">Housekeeping</p>
          <h1 className={`display mt-2 text-[2.6rem] leading-[1.02] font-[420] ${INK}`}>Settings</h1>
          <p className={`mt-3 text-[15px] ${MUTED}`}>Manage your account, the people on this console and the sources it reads.</p>
        </header>
        <div className="grid items-start gap-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <nav aria-label="Settings sections" className="lg:sticky lg:top-6">
            {[
              { label: "Account", ids: ["account", "password", "notification"] },
              { label: "Workspace", ids: ["users", "integration", "keyvault", "standards", "control", "email", "learning"] },
            ].map((group) => {
              const items = tabs.filter((t) => group.ids.includes(t.id));
              if (!items.length) return null;
              return (
                <div key={group.label} className="mb-6">
                  <p className="smallcaps mb-1 border-b border-[var(--rule)] pb-1">{group.label}</p>
                  {items.map((t) => {
                    const active = tab === t.id;
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => router.replace(`/settings?tab=${t.id}`)}
                        className={`${MOTION} relative flex h-8 w-full items-center gap-2.5 text-left text-[14.5px] ${
                          active ? "font-semibold text-[var(--ink)] underline decoration-1 underline-offset-[5px]" : "text-[var(--quiet)] hover:text-[var(--ink)]"
                        }`}
                      >
                                                <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--quiet)]" strokeWidth={1.5} />
                        <span className="flex-1 truncate">{t.label}</span>
                        {t.admin ? <ShieldCheck className="h-3 w-3 shrink-0 text-[var(--quiet)]/60" strokeWidth={1.5} aria-label="Admin only" /> : null}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>
          <main className="min-w-0 space-y-6" aria-label={current?.label}>
            {tab === "account" && <AccountPanel />}
            {tab === "password" && <PasswordPanel />}
            {tab === "users" && <UsersPanel />}
            {tab === "notification" && <NotificationPrefs />}
            {tab === "integration" && <IntegrationPanel />}
            {tab === "keyvault" && <KeyVaultPanel />}
            {tab === "standards" && <StandardsPanel />}
            {tab === "control" && <ControlPanel kill={Boolean(me?.kill_switch)} live={Boolean(me?.live_writes)} refresh={refresh} />}
            {tab === "email" && <EmailPanel />}
            {tab === "learning" && <LearningPanel />}
          </main>
        </div>
      </div>
    </div>
  );
}


function AccountPanel() {
  const { me } = useMe();
  const router = useRouter();
  const name = me?.user.name || "Operator";
  const email = me?.user.email || "";
  const role = me?.user.role || "member";
  const admin = role === "admin";
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "OP";
  const [stats, setStats] = useState<{ chats?: number; runs?: number; succeeded?: number }>({});
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    // Counts come from the console's own lists. A list that does not answer leaves its tile out.
    let gone = false;
    void Promise.all([
      api("chats").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      api("runs").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([chats, runs]) => {
      if (gone) return;
      const mine = Array.isArray(runs?.runs) ? (runs.runs as { requested_by?: string; state?: string }[]).filter((run) => !me?.user.id || run.requested_by === me.user.id) : null;
      setStats({
        chats: Array.isArray(chats?.chats) ? chats.chats.length : undefined,
        runs: mine ? mine.length : undefined,
        succeeded: mine ? mine.filter((run) => run.state === "succeeded").length : undefined,
      });
    });
    return () => {
      gone = true;
    };
  }, [me?.user.id]);

  const tiles = [
    { icon: MessageSquare, label: "Chats", value: stats.chats },
    { icon: Workflow, label: "Your runs", value: stats.runs },
    { icon: Check, label: "Succeeded", value: stats.succeeded },
    ...(admin && me?.pending_approvals != null ? [{ icon: ShieldCheck, label: "Awaiting approval", value: me.pending_approvals }] : []),
  ].filter((tile) => tile.value != null);

  return (
    <>
      {/* Identity */}
      <Card className="p-6">
        <div className="flex flex-wrap items-center gap-5">
          <span className="rounded-full border border-[var(--ink)] p-[3px]">
            <span className="display flex h-16 w-16 items-center justify-center rounded-full border border-[var(--ink)] text-2xl">{initials}</span>
          </span>
          <div className="min-w-0 flex-1">
            <p className={`display truncate text-[1.75rem] leading-tight ${INK}`}>{name}</p>
            <p className={`truncate text-sm ${MUTED}`}>{email}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Pill tone={admin ? "violet" : "muted"}>
                <ShieldCheck className="h-3 w-3" /> {admin ? "Admin" : "Member"}
              </Pill>
              <Pill tone="muted">SproutsAI</Pill>
            </div>
          </div>
          {admin ? (
            <Button variant="outline" size="sm" className="rounded-lg bg-[color-mix(in_srgb,var(--paper)_55%,white)] dark:bg-transparent" onClick={() => router.replace("/settings?tab=users")}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit in Users
            </Button>
          ) : null}
        </div>
      </Card>

      {tiles.length ? (
        <div className={`grid gap-y-5 border-y border-[var(--rule)] py-5 sm:grid-cols-2 sm:divide-x sm:divide-[var(--rule)] [&>*]:sm:pl-5 [&>*:first-child]:sm:pl-0 ${tiles.length >= 4 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
          {tiles.map((tile) => (
            <div key={tile.label}>
              <p className="smallcaps">{tile.label}</p>
              <p className={`figure mt-1 text-[2.2rem] leading-none ${INK}`}>{tile.value}</p>
            </div>
          ))}
        </div>
      ) : null}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_19rem]">
        {/* Account information */}
        <Panel icon={User} title="Account information" description="These come from the operator directory. An admin changes them under Users.">
          <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            {[
              { label: "Name", value: name },
              { label: "Company", value: "SproutsAI" },
              { label: "Email", value: email },
              { label: "Role", value: admin ? "Admin" : "Member" },
            ].map((row) => (
              <div key={row.label}>
                <dt className="text-xs font-medium text-[var(--quiet)] dark:text-[var(--quiet)]">{row.label}</dt>
                <dd className={`mt-1.5 flex items-center gap-2 text-sm ${INK}`}>
                  <span className="truncate">{row.value || "—"}</span>
                  <Lock className="h-3 w-3 shrink-0 text-[#CBD5E1]" aria-label="Managed by an admin" />
                </dd>
              </div>
            ))}
          </dl>
          <p className={`mt-5 flex items-center gap-1.5 text-xs ${MUTED}`}>
            <Lock className="h-3 w-3" /> Managed by an admin
          </p>
        </Panel>

        {/* Session */}
        <Card className="p-5">
          <h3 className={`text-sm font-semibold ${INK}`}>Session</h3>
          <div className="mt-3 flex items-center gap-2.5">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full rounded-full bg-[#22C55E] opacity-50 motion-safe:animate-ping" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#22C55E]" />
            </span>
            <p className={`min-w-0 truncate text-sm ${INK}`}>Signed in as {email || name}</p>
          </div>
          <p className={`mt-1 pl-5 text-xs ${MUTED}`}>This browser. The session ends when you sign out.</p>
          <div className="mt-4 space-y-2">
            <Button variant="outline" size="sm" className="w-full justify-start rounded-lg bg-[color-mix(in_srgb,var(--paper)_55%,white)] dark:bg-transparent" onClick={() => router.replace("/settings?tab=password")}>
              <KeyRound className="mr-2 h-3.5 w-3.5" /> Change password
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={signingOut}
              className="w-full justify-start rounded-lg bg-[color-mix(in_srgb,var(--paper)_55%,white)] text-[var(--bad)] dark:bg-transparent hover:bg-red-50 hover:text-[var(--bad)] dark:hover:bg-red-500/10"
              onClick={() => {
                setSigningOut(true);
                void api("logout", { method: "POST" }).finally(() => {
                  window.localStorage.removeItem("ops-login");
                  // A full reload clears the signed-in shell state.
                  window.location.replace("/");
                });
              }}
            >
              <LogOut className="mr-2 h-3.5 w-3.5" /> {signingOut ? "Signing out…" : "Sign out"}
            </Button>
          </div>
        </Card>
      </div>
    </>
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
  const strength = password.length === 0 ? 0 : password.length < 8 ? 1 : password.length < 12 ? 2 : 3;
  return (
    <Panel
      icon={KeyRound}
      title="Change password"
      description="This replaces the password for the account you signed in with. It is stored as a hash."
      actions={
        <Button className={GRADIENT_BUTTON} disabled={password.length < 8} onClick={() => void save()}>
          Save password
        </Button>
      }
    >
      <label className={`block max-w-md text-xs font-medium ${MUTED}`}>
        New password
        <Input className="mt-1.5 h-10 rounded-[3px]" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" />
      </label>
      <div className="mt-3 flex max-w-md items-center gap-2" aria-hidden>
        {[1, 2, 3].map((step) => (
          <span
            key={step}
            className={`h-1.5 flex-1 rounded-full ${strength >= step ? (strength === 1 ? "bg-[#F59E0B]" : strength === 2 ? "bg-[var(--ink)]" : "bg-[#22C55E]") : "bg-[#E5E7EB] dark:bg-white/10"}`}
          />
        ))}
        <span className={`w-16 text-right text-[11px] ${MUTED}`}>{["", "too short", "good", "strong"][strength]}</span>
      </div>
    </Panel>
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
      <Panel
        icon={Users}
        title="Users"
        description="Every account is listed here. An admin can change the name, username, email, password, and role."
        actions={
          <Button className={GRADIENT_BUTTON} onClick={() => setCreating(true)}>
            <Plus className="mr-1 h-4 w-4" /> Create user
          </Button>
        }
      >
        {rows.length === 0 ? (
          <EmptyState icon={Users} title="No users yet" body="Create the first operator account to share approvals." />
        ) : (
          <div className="-mx-6 -my-5 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--rule)] text-left text-xs font-medium text-[var(--quiet)] dark:border-white/5 dark:text-[var(--quiet)]">
                  <th className="px-6 py-2.5 font-medium">User</th>
                  <th className="px-3 py-2.5 font-medium">Username</th>
                  <th className="px-3 py-2.5 font-medium">Role</th>
                  <th className="px-3 py-2.5 font-medium">Password</th>
                  <th className="px-3 py-2.5 font-medium">Joined</th>
                  <th className="px-6 py-2.5" aria-label="Actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F7] dark:divide-white/5">
                {rows.map((r) => (
                  <tr key={r.id} className={`${MOTION} hover:bg-[#FAFAFC] dark:hover:bg-white/[0.02]`}>
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-3">
                        <Monogram name={r.name || r.email} size="sm" />
                        <div className="min-w-0">
                          <p className={`truncate font-medium ${INK}`}>{r.name}</p>
                          <p className={`truncate text-xs ${MUTED}`}>{r.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className={`px-3 py-3 ${MUTED}`}>{r.username || "—"}</td>
                    <td className="px-3 py-3">
                      <Pill tone={r.role === "admin" ? "violet" : "muted"}>{r.role}</Pill>
                    </td>
                    <td className="px-3 py-3">{r.passwordSet ? <span className={MUTED}>Set</span> : <Pill tone="warn">Not set</Pill>}</td>
                    <td className={`px-3 py-3 tabular-nums ${MUTED}`}>{r.created_at ? r.created_at.slice(0, 10) : "—"}</td>
                    <td className="px-6 py-3 text-right whitespace-nowrap">
                      <button type="button" className="rounded-lg p-2 text-[var(--quiet)] hover:bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] hover:text-[var(--signal)] dark:hover:bg-white/5" aria-label={`Edit ${r.name}`} onClick={() => setEditing({ ...r })}>
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button type="button" className="rounded-lg p-2 text-[var(--quiet)] hover:bg-red-50 hover:text-[var(--bad)] dark:hover:bg-red-500/10" aria-label={`Delete ${r.name}`} onClick={() => void remove(r.id)}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Dialog open={creating} onOpenChange={(o) => { if (!o) closeCreate(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create user</DialogTitle>
            <DialogDescription>Name, username, email, role, and a password of at least 8 characters.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <label className="grid gap-1 text-xs text-[var(--quiet)]">
              Name
              <Input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-[var(--quiet)]">
              Username
              <Input aria-label="Username" value={username} onChange={(e) => setUsername(e.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-[var(--quiet)]">
              Email
              <Input aria-label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-[var(--quiet)]">
              Role
              <select className="rounded-lg border border-[var(--rule)] px-3 py-2 text-sm text-[var(--ink)]" value={role} onChange={(e) => setRole(e.target.value as "admin" | "member")}>
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs text-[var(--quiet)]">
              Password
              <Input aria-label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeCreate}>
              Cancel
            </Button>
            <Button className="bg-[var(--ink)]" onClick={() => void create()} disabled={!name || !username || !email || password.length < 8}>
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
                className="rounded-lg border border-[var(--rule)] px-3 py-2 text-sm"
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
            <Button className="bg-[var(--ink)]" onClick={() => void saveEdit()}>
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
    <Panel icon={Bell} title="Notifications" description="Approval mail and the in-app note go to admin accounts only. A service going down, and the other alerts, go to every operator.">
      <div className="grid gap-3 md:grid-cols-2">
        {[
          { icon: Mail, title: "Email", body: "Approvals, service-down alerts and run reports.", action: "Unmute all email" },
          { icon: Bell, title: "In app", body: "The bell in the left rail and the Approvals page.", action: "Unmute all in app" },
        ].map((row) => (
          <div key={row.title} className="flex items-start gap-3 rounded-[3px] border border-[var(--rule)] bg-[#FAFAFC] p-4 dark:border-white/5 dark:bg-white/[0.02]">
            <row.icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--signal)]" />
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-medium ${INK}`}>{row.title}</p>
              <p className={`mt-0.5 text-xs ${MUTED}`}>{row.body}</p>
              <Button variant="outline" size="sm" className="mt-3 rounded-lg">
                {row.action}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </Panel>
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
    <div className="space-y-4">
      <Panel
        icon={Plug}
        title="Integrations"
        description="The connected URL is shown here. Tokens stay in App Secrets / Key Vault. The header counts a source when its URL or token is set, or when Test connection gets an answer. VM host and Amaara are not in that count."
        actions={
          <Button className={GRADIENT_BUTTON} onClick={() => void save()}>
            Save URLs
          </Button>
        }
      />
      <div className="grid gap-4 xl:grid-cols-2">
      {fields.map((f) => {
        const st = status[f.statusKey] || {};
        const connector = connectors.find((c) => c.id === f.connector);
        const href = /^https?:\/\//i.test(urls[f.key]) ? urls[f.key] : "";
        const Icon = SOURCE_ICON[f.statusKey] || Plug;
        return (
          <Card key={f.key} lift className="flex flex-col p-5">
            <div className="mb-3 flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] text-[var(--signal)] dark:bg-[var(--ink)]/15 dark:text-[#C4B5FD]">
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className={`text-sm font-semibold ${INK}`}>{f.label}</h2>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {connector ? (
                    <Pill tone={statusTone(connector.status)} dot>
                      {connector.status}
                    </Pill>
                  ) : null}
                  {st.urlSet ? <Pill tone="info">{f.key === "acrName" ? "Name set" : "URL set"}</Pill> : <Pill tone="muted">Not set</Pill>}
                  {st.tokenSet ? <Pill tone="ok">Token set</Pill> : null}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Input
                className="h-10 flex-1 rounded-[3px]"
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
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border border-[var(--rule)] text-[var(--signal)] hover:bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] dark:border-white/10 dark:hover:bg-white/5"
                >
                  <ArrowUpRight className="h-4 w-4" />
                </a>
              )}
            </div>
            {f.key === "acrName" && (
              <p className={`mt-2 text-xs ${MUTED}`}>Registry names from the Azure subscription. Test connection checks that Azure sign-in.</p>
            )}
            {f.connector && (
              <div className="mt-auto flex items-center justify-between gap-2 pt-3">
                <span className={`text-[11px] ${MUTED}`}>{connector?.lastTest ? `Last test ${connector.lastTest.slice(0, 16).replace("T", " ")}` : "Not tested yet"}</span>
                <Button size="sm" variant="outline" className="rounded-lg bg-[color-mix(in_srgb,var(--paper)_55%,white)] dark:bg-transparent" onClick={() => void probe(f.connector!)}>
                  <Radio className="mr-1 h-3.5 w-3.5" /> Test connection
                </Button>
              </div>
            )}
          </Card>
        );
      })}
      </div>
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
      <h3 className={`pt-2 text-xs font-semibold uppercase tracking-wide ${MUTED}`}>Cloud providers</h3>
      <AwsSource />
      {CLOUD_PROVIDERS.filter((p) => !p.available).map((p) => (
        <PlannedCloud key={p.id} name={p.name} setup={p.setup} />
      ))}
      {[
        { id: "edge", label: "Sub-agent", note: "One sub-agent runs on each VM and calls this console. Amaara is not part of this source count. There is no inbound connection." },
      ].map((extra) => {
        const connector = connectors.find((c) => c.id === extra.id);
        return (
          <Card key={extra.id} className="flex items-start gap-3 p-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] bg-[#EFF6FF] text-[#2563EB] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD]">
              <Workflow className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className={`text-sm font-semibold ${INK}`}>{extra.label}</h2>
                {connector ? (
                  <Pill tone={statusTone(connector.status)} dot>
                    {connector.status}
                  </Pill>
                ) : null}
              </div>
              <p className={`mt-1 text-xs leading-5 ${MUTED}`}>{extra.note}</p>
            </div>
            <Button size="sm" variant="outline" className="shrink-0 rounded-lg bg-[color-mix(in_srgb,var(--paper)_55%,white)] dark:bg-transparent" onClick={() => void probe(extra.id)}>
              <Radio className="mr-1 h-3.5 w-3.5" /> Test connection
            </Button>
          </Card>
        );
      })}
    </div>
  );
}

const SOURCE_ICON: Record<string, LucideIcon> = {
  jenkins: Workflow,
  grafana: BarChart3,
  grafana_logs: FileText,
  prometheus: Activity,
  azure: Container,
};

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
    <Card className="p-5">
      <div className="mb-2 flex items-start gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] ${title === "GitHub" ? "bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] text-[var(--ink)] dark:bg-white/10 dark:text-white" : "bg-[#EFF6FF] text-[#2563EB] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD]"}`}>
          {title === "GitHub" ? <GitBranch className="h-5 w-5" /> : <Cloud className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className={`text-sm font-semibold ${INK}`}>{title}</h2>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {subscriptionMask ? <Pill tone="ok">Subscription set</Pill> : null}
            {tokenSet ? <Pill tone="ok">Token set</Pill> : <Pill tone="muted">No token</Pill>}
            {oauthReady ? <Pill tone="info">Sign-in ready</Pill> : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <a href={oauthHref} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${GRADIENT_BUTTON}`}>
            {oauthLabel}
          </a>
          <Button size="sm" variant="outline" className="rounded-lg bg-[color-mix(in_srgb,var(--paper)_55%,white)] dark:bg-transparent" onClick={onTest}>
            <Radio className="mr-1 h-3.5 w-3.5" /> Test connection
          </Button>
        </div>
      </div>
      <p className={`text-xs leading-5 ${MUTED}`}>{note}</p>
      {!oauthReady && <p className={`mt-2 text-xs ${MUTED}`}>Add the client id and secret in .env before the sign-in button can start.</p>}
      {subscriptionMask && (
        <label className={`mt-3 block text-xs font-medium ${MUTED}`}>
          Subscription
          <Input className="mt-1" readOnly value={subscriptionMask} aria-label={`${title} subscription`} />
        </label>
      )}
      <label className={`mt-3 block text-xs font-medium ${MUTED}`}>
        {tokenLabel}
        <div className="mt-1.5 flex gap-2">
        <Input
          className="h-9 flex-1 rounded-lg"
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
        <Button size="sm" variant="outline" className="h-9 rounded-lg" disabled={!token.trim() || token === tokenMask} onClick={() => void save()}>
          Save token
        </Button>
        </div>
      </label>
    </Card>
  );
}

function AwsSource() {
  const [state, setState] = useState<AwsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  async function test() {
    setBusy(true);
    // Test connection: one harmless read per service, global services once and regional ones in every enabled region.
    const res = await api("settings/aws?scan=1").catch(() => null);
    const data = res && res.ok ? await res.json().catch(() => null) : null;
    setState(data || { connected: false, error: "The console could not ask the backend." });
    setBusy(false);
  }
  useEffect(() => {
    let live = true;
    api("settings/aws")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (live) setState(data || { connected: false, error: "The console could not ask the backend." });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return (
    <Card className="flex items-start gap-3 p-5">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] text-[var(--signal)]">
        <Container className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className={`text-sm font-semibold ${INK}`}>AWS</h2>
          {state ? (
            <Pill tone={state.connected ? "ok" : "muted"} dot>
              {state.connected ? "connected" : "not connected"}
            </Pill>
          ) : null}
        </div>
        <p className={`mt-1 text-xs leading-5 ${MUTED}`}>
          {state?.connected
            ? `Signed in as ${state.identity || "the configured identity"} in account ${state.account || ""}, ${state.region || "all enabled regions"} (${state.source || ""}). Reads run at once; every change waits for an admin's approval.`
            : `${state?.error || "Checking…"}. ${cloudProvider("aws")?.setup || ""} Keys are never typed here.`}
        </p>
        {state?.root ? <p className="mt-2 text-xs font-semibold text-[var(--bad)]">These are root account keys. Use an IAM user with the read-only policy instead.</p> : null}
        {state?.matrix?.length ? <AwsMatrix state={state} /> : busy ? <p className={`mt-2 text-xs ${MUTED}`}>Trying one read per service in every enabled region…</p> : null}
      </div>
      <Button size="sm" variant="outline" className="shrink-0 rounded-lg" disabled={busy} onClick={() => void test()}>
        <Radio className="mr-1 h-3.5 w-3.5" /> Test connection
      </Button>
    </Card>
  );
}

function PlannedCloud({ name, setup }: { name: string; setup: string }) {
  return (
    <Card className="flex items-start gap-3 p-5">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] text-[var(--quiet)]">
        <Container className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className={`text-sm font-semibold ${INK}`}>{name}</h2>
          <Pill tone="muted" dot>
            not connected
          </Pill>
        </div>
        <p className={`mt-1 text-xs leading-5 ${MUTED}`}>{setup}</p>
      </div>
    </Card>
  );
}

function AwsMatrix({ state }: { state: AwsStatus }) {
  const tone = (access: string) => (access === "allowed" ? "text-[var(--ok)]" : access === "denied" || access === "partly denied" ? "text-[var(--bad)]" : MUTED);
  const allowed = (state.matrix || []).filter((row) => row.access === "allowed").length;
  return (
    <div className="mt-3">
      <p className={`text-xs ${MUTED}`}>
        {allowed} of {state.matrix?.length} reads allowed, {state.regions?.length || 0} regions scanned in {state.scan_seconds ?? "?"}s.
        {state.region_error ? ` ${state.region_error}.` : ""}
        {state.cost?.status === "ok" ? ` Last ${state.cost.days} days: ${state.cost.total} ${state.cost.unit}.` : state.cost ? " Cost Explorer: not allowed." : ""}
      </p>
      <table className="mt-2 w-full text-left text-xs">
        <thead>
          <tr className={MUTED}>
            <th className="py-1 pr-3 font-medium">Read</th>
            <th className="py-1 pr-3 font-medium">Access</th>
            <th className="py-1 font-medium">Found</th>
          </tr>
        </thead>
        <tbody>
          {(state.matrix || []).map((row) => (
            <tr key={row.call} className="border-t border-[var(--rule)]">
              <td className={`py-1 pr-3 font-mono ${INK}`}>{row.call}</td>
              <td className={`py-1 pr-3 ${tone(row.access)}`}>{row.access}</td>
              <td className={`py-1 ${MUTED}`}>
                {row.count ? `${row.count} (${Object.entries(row.where).map(([region, n]) => `${region} ${n}`).join(", ")})` : row.access === "allowed" ? "none" : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type CorrectedTurn = { id: string; question: string; intent?: string; targets?: Record<string, string>; tools?: string[]; notes?: string[]; last_signal_at?: string; score?: number };

/** How often answers were right, day by day, and the answers people corrected. Everything here comes from ratings,
 * corrections in the chat, choice cards, reviews and how runs ended. The agent reads the same data for its next plan. */
function LearningPanel() {
  const [stats, setStats] = useState<LearningStats | null>(null);
  const [turns, setTurns] = useState<CorrectedTurn[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([api("learning/stats?days=14"), api("learning/attention?limit=20")])
      .then(async ([a, b]) => {
        const sa = await a.json().catch(() => ({}));
        const sb = await b.json().catch(() => ({}));
        if (!a.ok) throw new Error(sa.detail || "The learning data could not be read.");
        setStats(sa as LearningStats);
        setTurns(b.ok ? ((sb.turns || []) as CorrectedTurn[]) : []);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? "not enough ratings yet" : `${v}%`);
  return (
    <Panel
      icon={BarChart3}
      title="Learning from past chats"
      description="Each answer is judged by what happened next: a Yes or No on the answer, a correction in the chat, a choice, a review, or how the run ended. Similar questions are planned with what went well and avoid what people corrected. Ratings never approve or run anything."
    >
      {error ? <p className={`text-sm ${MUTED}`}>{error}</p> : null}
      {!stats && !error ? <p className={`text-sm ${MUTED}`}>Loading…</p> : null}
      {stats ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <div><p className="smallcaps">Last 7 days</p><p className={`display text-2xl ${INK}`}>{pct(stats.accuracy_last_7_days)}</p></div>
            <div><p className="smallcaps">The 7 days before</p><p className={`display text-2xl ${INK}`}>{pct(stats.accuracy_previous_7_days)}</p></div>
            <div><p className="smallcaps">Questions in 14 days</p><p className={`display text-2xl ${INK}`}>{stats.questions}</p><p className={`text-xs ${MUTED}`}>{stats.good} judged right, {stats.bad} judged wrong</p></div>
          </div>
          {stats.daily.length ? (
            <table className="w-full text-left text-[13px]">
              <thead className={MUTED}>
                <tr><th className="py-1 font-medium">Day</th><th className="font-medium">Questions</th><th className="font-medium">Right</th><th className="font-medium">Wrong</th><th className="font-medium">Asked back</th><th className="font-medium">Accuracy</th></tr>
              </thead>
              <tbody>
                {stats.daily.map((d) => (
                  <tr key={d.day} className="border-t border-[var(--rule)]">
                    <td className="py-1">{d.day}</td><td>{d.questions}</td><td>{d.good}</td><td>{d.bad}</td><td>{d.asked_back}</td><td>{d.accuracy === null ? "–" : `${d.accuracy}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className={`text-sm ${MUTED}`}>No questions in the last 14 days.</p>
          )}
          <div>
            <p className="smallcaps mb-2 border-b border-[var(--rule)] pb-1">Answers people corrected</p>
            {turns.length ? (
              <ul className="space-y-3 text-[13px]">
                {turns.map((t) => (
                  <li key={t.id}>
                    <p className={INK}>{t.question}</p>
                    <p className={`text-xs ${MUTED}`}>
                      {t.intent || "answer"}
                      {t.targets && Object.keys(t.targets).length ? ` · ${Object.entries(t.targets).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}
                      {t.tools?.length ? ` · ${t.tools.join(", ")}` : ""}
                    </p>
                    {(t.notes || []).map((n) => (
                      <p key={n} className="text-xs text-[var(--bad)]">{n}</p>
                    ))}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={`text-sm ${MUTED}`}>Nothing was corrected yet.</p>
            )}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

function StandardsPanel() {
  const [patchBranch, setPatchBranch] = useState("");
  const [extras, setExtras] = useState<{ name: string; value: string }[]>([]);
  const [policy, setPolicy] = useState("latest");
  const [secondAdmin, setSecondAdmin] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Load the saved branch. An empty field means no patch branch has been set.
    api("settings/standards")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { standards?: { patchBranch?: string; extras?: { name: string; value: string }[]; imagePolicy?: string; secondAdminForProd?: boolean } } | null) => {
        setPatchBranch(data?.standards?.patchBranch || "");
        setExtras(data?.standards?.extras || []);
        setPolicy(data?.standards?.imagePolicy === "gold_at_approval" ? "latest" : data?.standards?.imagePolicy || "latest");
        setSecondAdmin(Boolean(data?.standards?.secondAdminForProd));
        setReady(true);
      })
      .catch(() => setReady(true));
  }, []);
  async function save() {
    const res = await api("settings/standards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ patchBranch, extras, imagePolicy: policy, secondAdminForProd: secondAdmin }),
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
    <Panel
      icon={Ruler}
      title="Standard values"
      description="Releases read these values when they are planned. Nothing is deployed from this page."
      actions={
        <Button className={GRADIENT_BUTTON} type="button" onClick={() => void save()}>
          Save
        </Button>
      }
    >
      <label className={`block max-w-md text-xs font-medium ${MUTED}`}>
        Patch release branch
        <Input className="mt-1.5 h-10 w-full rounded-[3px] border border-[var(--rule)] bg-transparent px-2 font-mono text-sm shadow-none focus-visible:border-[var(--ink,currentColor)]" value={patchBranch} placeholder="release/1.2.3" onChange={(e) => setPatchBranch(e.target.value)} />
      </label>
      <label className={`mt-5 block max-w-md text-xs font-medium ${MUTED}`}>
        Image a single-service full release promotes to GOLD
        <select
          className="mt-1.5 h-10 w-full rounded-[3px] border border-[var(--rule)] bg-transparent px-2 text-sm"
          value={policy}
          onChange={(e) => setPolicy(e.target.value)}
        >
          <option value="latest">The image tagged latest (default)</option>
          <option value="newest">Newest tagged image pushed for the service</option>
          <option value="named">Only a tag named in the request</option>
        </select>
        <span className="mt-1 block text-[11px]">
          The release tags that image&apos;s digest GOLD (the previous GOLD is ignored), pushes it, sets TAG=GOLD in the service&apos;s prod pipelines and
          deploys them. A tag named in the request (for example 0.01.29.01) always wins.
        </span>
      </label>
      <label className={`mt-4 flex max-w-md items-center gap-2 text-xs font-medium ${MUTED}`}>
        <input type="checkbox" checked={secondAdmin} onChange={(e) => setSecondAdmin(e.target.checked)} />
        A production change needs a second admin (when more than one admin exists)
      </label>
      {extras.length ? <p className={`mt-5 mb-2 text-[11px] font-semibold uppercase tracking-wider ${MUTED}`}>Other values</p> : null}
      <p className={`mt-4 max-w-md text-[11px] ${MUTED}`}>
        Added values are read on every plan. A value whose name matches a Jenkins parameter (for example ENV or NAMESPACE) is passed to every build of a
        job that has that parameter, and the planner sees every value.
      </p>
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
        <Button size="sm" variant="outline" className="rounded-lg" type="button" onClick={() => setExtras([...extras, { name: "", value: "" }])}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Add a value
        </Button>
      </div>
    </Panel>
  );
}

/** Creates a Key Vault secret. The value is sent once, is never read back, and leaves this page when it is saved. */
function KeyVaultPanel() {
  const [vault, setVault] = useState("");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api("keyvault/secrets")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setVault(d?.vault || ""))
      .catch(() => undefined);
  }, []);

  const secretName = name.trim();
  const nameProblem = secretName ? secretNameProblem(secretName) : "";
  const valueProblem = value ? secretValueProblem(value) : "";
  const ready = Boolean(secretName && value) && !nameProblem && !valueProblem && !busy;

  async function save(replace: boolean) {
    setBusy(true);
    setResult(null);
    try {
      const res = await api("keyvault/secrets", { method: "POST", body: JSON.stringify({ name: secretName, value, replace }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setReplacing(false);
        setName("");
        setValue("");
        setShown(false);
        setResult({ ok: true, text: `${data.name} is ${data.replaced ? "replaced" : "saved"} in ${data.vault}.` });
      } else if (data.exists && !replace) {
        setReplacing(true);
      } else {
        setReplacing(false);
        setResult({ ok: false, text: data.detail || "The secret was not saved." });
      }
    } catch {
      setReplacing(false);
      setResult({ ok: false, text: "The console did not answer. Check the vault in Azure before you try again." });
    } finally {
      setBusy(false);
    }
  }

  async function readFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 25 * 1024) {
      setResult({ ok: false, text: "The file is larger than 25 KB, the most Key Vault accepts." });
      return;
    }
    setResult(null);
    setValue(await file.text());
  }

  return (
    <Panel
      icon={Lock}
      title="Key Vault"
      description={
        <>
          Create a secret in Azure Key Vault{vault ? <> <span className="font-mono">{vault}</span></> : null}. The value cannot be read back here.
        </>
      }
    >
      <form
        className="grid max-w-xl gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void save(false);
        }}
      >
        <div className="grid gap-1.5">
          <label htmlFor="secret-name" className={`text-xs font-medium ${MUTED}`}>
            Name
          </label>
          <Input
            id="secret-name"
            className="h-10 rounded-[3px] font-mono"
            value={name}
            maxLength={127}
            autoComplete="off"
            spellCheck={false}
            placeholder="partner-api-key"
            aria-invalid={Boolean(nameProblem)}
            aria-describedby="secret-name-help"
            onChange={(e) => setName(e.target.value)}
          />
          <p id="secret-name-help" className={`text-xs ${nameProblem ? "text-destructive" : MUTED}`}>
            {nameProblem || "Letters, digits and hyphens."}
          </p>
        </div>
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="secret-value" className={`text-xs font-medium ${MUTED}`}>
              Value
            </label>
            <div className="flex items-center gap-3 text-xs text-[var(--signal)]">
              <button type="button" aria-pressed={shown} className="hover:underline" onClick={() => setShown(!shown)}>
                {shown ? "Hide value" : "Show value"}
              </button>
              <label className="cursor-pointer focus-within:underline hover:underline">
                Use a file
                <input
                  type="file"
                  className="sr-only"
                  onChange={(e) => {
                    void readFile(e.target.files?.[0]);
                    // The same file can be chosen again.
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          </div>
          <Textarea
            id="secret-value"
            className={`max-h-72 min-h-24 rounded-[3px] font-mono ${shown || !value ? "" : "[-webkit-text-security:disc]"}`}
            value={value}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-invalid={Boolean(valueProblem)}
            aria-describedby="secret-value-help"
            onChange={(e) => setValue(e.target.value)}
          />
          <p id="secret-value-help" className={`text-xs ${valueProblem ? "text-destructive" : MUTED}`}>
            {valueProblem || "Saved exactly as entered, including line breaks. Up to 25 KB."}
          </p>
        </div>
        <div>
          <Button type="submit" className={GRADIENT_BUTTON} disabled={!ready}>
            {busy ? "Saving…" : "Save secret"}
          </Button>
        </div>
        <p role="status" className={`text-sm break-words ${result?.ok === false ? "text-destructive" : INK}`}>
          {result?.text}
        </p>
      </form>
      <Dialog open={replacing} onOpenChange={(open) => !busy && setReplacing(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Replace {secretName}?</DialogTitle>
            <DialogDescription>
              This name already exists{vault ? ` in ${vault}` : ""}. Everything that reads it gets the new value. Key Vault keeps the old value as an earlier version.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setReplacing(false)}>
              Cancel
            </Button>
            <Button className={GRADIENT_BUTTON} disabled={busy} onClick={() => void save(true)}>
              {busy ? "Replacing…" : "Replace secret"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function ControlPanel({ refresh }: { kill: boolean; live: boolean; refresh: () => Promise<void> }) {
  const [llm, setLlm] = useState<LlmSettings | null>(null);
  const [active, setActive] = useState<{ provider: string; model: string; where: string; fallback: string } | null>(null);
  useEffect(() => {
    api("settings/llm")
      .then((r) => r.json())
      .then((d) => {
        setLlm(d.llm);
        setActive(d.active || null);
      });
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
    <>
      <Card className="relative overflow-hidden p-6">
        <p className={`text-[11px] font-semibold uppercase tracking-wider text-[var(--signal)]`}>Answering now</p>
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <span className="flex h-12 w-12 items-center justify-center rounded-[3px] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] text-[var(--signal)] dark:bg-[var(--ink)]/15 dark:text-[#C4B5FD]">
            <BrainCircuit className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <p className={`truncate font-mono text-lg font-semibold ${INK}`}>{active?.model || "…"}</p>
            <p className={`text-sm ${MUTED}`}>
              {active?.provider || "Reading the model"}
              {active?.where ? ` · ${active.where}` : ""}
              {active?.fallback ? ` · falls back to ${active.fallback}` : ""}
            </p>
          </div>
        </div>
      </Card>
      <Panel
        icon={SettingsIcon}
        title="LLM mode"
        description="Hosted mode uses URL + model only. No token is sent. Writes are always live after confirmation."
        actions={
          <Button
            variant="outline"
            className="rounded-lg bg-[color-mix(in_srgb,var(--paper)_55%,white)] dark:bg-transparent"
            onClick={async () => {
              const res = await api("settings/llm/test", { method: "POST" });
              const data = await res.json();
              if (!res.ok) toast.error(data.detail || "Failed");
              else toast.success(data.preview);
            }}
          >
            <Radio className="mr-1 h-3.5 w-3.5" /> Test hosted call
          </Button>
        }
      >
        <div className="grid gap-3 md:grid-cols-2">
          {[
            { mode: "hosted" as const, title: "Hosted", body: "The configured model endpoint. No key leaves this console." },
            { mode: "api_key" as const, title: "Direct API key", body: "Calls the provider with a key from App Secrets." },
          ].map((option) => {
            const on = llm?.mode === option.mode;
            return (
              <button
                key={option.mode}
                type="button"
                onClick={() => void saveMode(option.mode)}
                className={`${MOTION} rounded-[3px] border p-4 text-left ${
                  on
                    ? "border-[var(--signal)] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)]  dark:bg-[var(--ink)]/10"
                    : "border-[var(--rule)] hover:border-[var(--rule)] dark:border-white/10"
                }`}
              >
                <span className="flex items-center justify-between">
                  <span className={`text-sm font-semibold ${INK}`}>{option.title}</span>
                  <span className={`h-4 w-4 rounded-full border-2 ${on ? "border-[var(--signal)] bg-[var(--ink)] " : "border-[#D1D5DB]"}`} />
                </span>
                <span className={`mt-1 block text-xs ${MUTED}`}>{option.body}</span>
              </button>
            );
          })}
        </div>
      </Panel>
    </>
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
    <Panel
      icon={Mail}
      title="Email queue"
      description="Mail goes out through Amazon SES. The user and password come from Key Vault. Approval mail goes only to admin addresses. Service-down mail goes to every operator. Each approval mail includes the plan."
    >
      {rows.length === 0 ? (
        <EmptyState icon={Mail} title="No mail yet" body="Approval requests and alerts will be listed here as they are sent." />
      ) : (
        <div className="-mx-6 -my-5 divide-y divide-[#F1F3F7] dark:divide-white/5">
          {rows.map((r) => (
            <div key={r.id} className="flex items-center gap-3 px-6 py-3">
              <Mail className="h-4 w-4 shrink-0 text-[var(--signal)]" />
              <div className="min-w-0 flex-1">
                <p className={`truncate text-sm font-medium ${INK}`}>{r.subject}</p>
                <p className={`truncate text-xs ${MUTED}`}>
                  {r.to_email}
                  {r.created_at ? ` · ${r.created_at.slice(0, 16).replace("T", " ")}` : ""}
                </p>
              </div>
              <Pill tone={/sent|deliver/i.test(r.status) ? "ok" : /fail|error|bounce/i.test(r.status) ? "bad" : "warn"} dot>
                {r.status}
              </Pill>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
