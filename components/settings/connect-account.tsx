"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Boxes, Cloud, Copy, Container, GitBranch, Radio, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, INK, MUTED, Pill } from "@/components/ui/page-kit";
import { connectionPill, connectStep, PROVIDERS, type AwsRole, type Connection, type ProviderId } from "@/lib/connections";
import { api } from "@/lib/core";

const ICON: Record<ProviderId, LucideIcon> = { github: GitBranch, azure: Cloud, aws: Container, gcp: Boxes };
const LEFT = "connect-left";
const PRIMARY = "rounded-lg bg-[var(--ink)] text-[var(--paper)] hover:bg-[color-mix(in_srgb,var(--ink)_86%,var(--signal))]";

async function post(path: string, body: unknown = {}) {
  const res = await api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const data = ((await res?.json().catch(() => null)) || {}) as Record<string, unknown>;
  return { ok: Boolean(res?.ok), data, detail: typeof data.detail === "string" ? data.detail : "The backend did not answer. Try again in a moment." };
}

/** A real address, not a page of this app: the backend sends the browser on to the provider, which sends it back here. */
function leave(id: ProviderId) {
  sessionStorage.setItem(LEFT, id);
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the backend answers this, not a page
  window.location.assign(`/api/v1/oauth/${id}/start`);
}

/** One card for GitHub, Azure, AWS and Google Cloud: sign in, test, disconnect, and the one-time setup. */
export function ConnectAccount({ item, elsewhere, testing, onTest, onChange, children }: { item: Connection; elsewhere: boolean; testing?: boolean; onTest: () => void; onChange: () => void; children?: ReactNode }) {
  const provider = PROVIDERS[item.id];
  const Icon = ICON[item.id];
  const pill = connectionPill(item, elsewhere);
  const on = item.state !== "none";
  const step = connectStep(item, elsewhere);
  const label = on && !item.pasted ? "Sign in again" : provider.signIn;
  const [setup, setSetup] = useState(false);
  // Microsoft does not send anybody back when the address is missing on its app, so the card remembers that they left.
  const [left, setLeft] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setLeft(sessionStorage.getItem(LEFT) === item.id));
  }, [item.id]);
  const stuck = left && item.id === "azure" && !on && !item.problem;
  const [leaving, setLeaving] = useState(false);
  const [aws, setAws] = useState<{ url: string; code: string; interval: number } | null>(null);
  const [roles, setRoles] = useState<AwsRole[]>([]);
  const [busy, setBusy] = useState(false);

  async function connect() {
    if (step !== "go") return setSetup(true);
    if (item.id !== "aws") return leave(item.id);
    setBusy(true);
    const { ok, data, detail } = await post("connections/aws/start");
    setBusy(false);
    setRoles([]);
    if (!ok) toast.error(detail);
    else setAws(data as { url: string; code: string; interval: number });
    onChange();
  }

  async function disconnect() {
    const { ok, detail } = await post(`connections/${item.id}/disconnect`);
    setLeaving(false);
    if (!ok) toast.error(detail);
    else toast.success(`${item.name} is disconnected.`);
    onChange();
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] text-[var(--signal)]">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h2 className={`text-sm font-semibold ${INK}`}>{item.name}</h2>
          <div className="mt-1">
            <Pill tone={pill.tone} dot>
              {pill.text}
            </Pill>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {step === "none" ? null : (
            <Button size="sm" className={PRIMARY} disabled={busy} onClick={() => void connect()}>
              {label}
            </Button>
          )}
          <Button size="sm" variant="outline" className="rounded-lg" disabled={testing} onClick={onTest}>
            <Radio className="mr-1 h-3.5 w-3.5" /> Test connection
          </Button>
          {on ? (
            <Button size="sm" variant="outline" className="rounded-lg" onClick={() => setLeaving(true)}>
              Disconnect
            </Button>
          ) : null}
        </div>
      </div>

      {on ? (
        <p className={`mt-3 text-sm ${INK}`}>
          {item.account || "Signed in"}
          {item.sees.length ? <span className={MUTED}> · sees {item.sees.slice(0, 5).join(", ")}{item.sees.length > 5 ? ` and ${item.sees.length - 5} more` : ""}</span> : null}
        </p>
      ) : null}
      <p className={`mt-2 text-xs leading-5 ${MUTED}`}>{provider.use}</p>
      {step === "none" ? <p className={`mt-2 text-xs leading-5 ${INK}`}>AWS works with the saved keys. There is nothing to connect.</p> : null}
      {stuck ? (
        <p role="alert" className={`mt-2 text-xs leading-5 ${INK}`}>
          Did Microsoft show AADSTS500113? Then this console&apos;s address is missing on the app in Azure. The address and the steps are under Change the sign-in app.
        </p>
      ) : null}
      {[item.problem, item.warning].filter(Boolean).map((text) => (
        <p key={text} role="alert" className="mt-2 text-xs leading-5 text-[var(--bad)]">
          {text}
        </p>
      ))}
      {item.unsaved ? (
        <p role="alert" className="mt-2 text-xs leading-5 text-[var(--bad)]">
          This is not in Key Vault, so it is lost when the backend restarts. Key Vault answered: {item.unsaved}.
        </p>
      ) : null}

      {aws ? (
        <AwsSignIn
          key={aws.code}
          begun={aws}
          roles={roles}
          onRoles={setRoles}
          onDone={(message) => {
            setAws(null);
            setRoles([]);
            if (message) toast.error(message);
            else toast.success("AWS is connected.");
            onChange();
          }}
        />
      ) : null}
      {children}

      <button type="button" aria-expanded={setup} className={`mt-3 text-xs underline underline-offset-4 ${MUTED}`} onClick={() => setSetup(!setup)}>
        {setup ? "Hide setup" : item.ready ? "Change the sign-in app" : step === "none" ? "Sign in with AWS instead" : "Set up sign-in (once)"}
      </button>
      {setup ? <Setup item={item} onChange={onChange} /> : null}
      <ConfirmDialog
        open={leaving}
        onCancel={() => setLeaving(false)}
        title={`Disconnect ${item.name}?`}
        description={elsewhere ? "The console goes back to the keys saved in the backend." : `The console cannot read ${item.name} until somebody signs in again.`}
        confirmLabel="Disconnect"
        onConfirm={() => void disconnect()}
      />
    </Card>
  );
}

/** The code to compare on AWS's page, then the account and role to work with. */
function AwsSignIn({ begun, roles, onRoles, onDone }: { begun: { url: string; code: string; interval: number }; roles: AwsRole[]; onRoles: (roles: AwsRole[]) => void; onDone: (problem?: string) => void }) {
  const [pick, setPick] = useState(0);
  const [busy, setBusy] = useState(false);
  const choosing = roles.length > 0;
  const done = useRef(onDone);
  const found = useRef(onRoles);
  useEffect(() => {
    done.current = onDone;
    found.current = onRoles;
  });
  useEffect(() => {
    if (choosing) return;
    let wait = Math.max(begun.interval, 5) * 1000;
    let timer = 0;
    let over = false;
    const ask = async () => {
      const { ok, data, detail } = await post("connections/aws/poll");
      if (over) return;
      if (!ok) return done.current(detail);
      if (data.state === "connected") return done.current();
      if (data.state === "choose") return found.current(data.roles as AwsRole[]);
      if (data.slower) wait += 5000;
      timer = window.setTimeout(() => void ask(), wait);
    };
    timer = window.setTimeout(() => void ask(), wait);
    return () => {
      over = true;
      window.clearTimeout(timer);
    };
  }, [begun, choosing]);

  if (choosing) {
    return (
      <div className="mt-3 border-t border-[var(--rule)] pt-3">
        <label className={`block text-xs font-medium ${MUTED}`}>
          Account and role
          <select className={`mt-1.5 block h-9 w-full rounded-[3px] border border-[var(--rule)] bg-transparent px-2 text-sm ${INK}`} value={pick} onChange={(e) => setPick(Number(e.target.value))}>
            {roles.map((row, i) => (
              <option key={`${row.account}/${row.role}`} value={i}>
                {row.name || "Account"} (••••{row.account.slice(-4)}), {row.role}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="sm"
          className={`mt-3 ${PRIMARY}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const { ok, detail } = await post("connections/aws/role", { account: roles[pick].account, role: roles[pick].role });
            setBusy(false);
            if (ok) onDone();
            else toast.error(detail);
          }}
        >
          Use this role
        </Button>
      </div>
    );
  }
  return (
    <div className="mt-3 border-t border-[var(--rule)] pt-3">
      <p className={`text-sm ${INK}`}>
        Open AWS, check that it shows <strong className="font-mono tracking-wider">{begun.code}</strong>, and allow access. This page notices on its own.
      </p>
      <a href={begun.url} target="_blank" rel="noreferrer" className={`mt-3 inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium ${PRIMARY}`}>
        Open AWS <ArrowUpRight className="h-3.5 w-3.5" />
      </a>
    </div>
  );
}

function Setup({ item, onChange }: { item: Connection; onChange: () => void }) {
  const provider = PROVIDERS[item.id];
  const [form, setForm] = useState<Record<string, string>>(item.id === "aws" ? { start_url: item.app.start_url || "", region: item.app.region || "" } : { client_id: "", client_secret: "", ...(item.id === "azure" ? { tenant: "" } : {}) });
  const [token, setToken] = useState("");
  const labels: Record<string, string> = { client_id: "Client ID", client_secret: "Client secret", tenant: "Tenant ID (empty: the one in the environment)", start_url: "AWS access portal URL", region: "Region of IAM Identity Center" };
  const hints: Record<string, string> = { client_id: item.app.client_id || "", start_url: "https://d-1234567890.awsapps.com/start", region: "us-east-1", tenant: item.app.tenant || "" };
  async function send(path: string, body: unknown, done: string) {
    const { ok, detail } = await post(`connections/${item.id}/${path}`, body);
    if (!ok) return toast.error(detail);
    if (path === "app" && item.id !== "aws") return leave(item.id);
    setForm((now) => ({ ...now, ...("client_secret" in now ? { client_secret: "" } : {}) }));
    setToken("");
    toast.success(done);
    onChange();
  }
  return (
    <div className="mt-3 border-t border-[var(--rule)] pt-3">
      <h3 className={`text-sm font-medium ${INK}`}>{provider.setupTitle}</h3>
      <ol className={`mt-2 list-decimal space-y-1 pl-5 text-xs leading-5 ${MUTED}`}>
        {provider.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <a href={provider.setupUrl(item.app)} target="_blank" rel="noreferrer" className={`mt-2 inline-flex items-center gap-1 text-xs underline underline-offset-4 ${INK}`}>
        {provider.setupLink} <ArrowUpRight className="h-3 w-3" />
      </a>
      {item.callback_url ? (
        <label className={`mt-3 block text-xs font-medium ${MUTED}`}>
          Redirect URI
          <span className="mt-1.5 flex gap-2">
            <Input readOnly className="h-9 flex-1 font-mono text-xs" value={item.callback_url} onFocus={(e) => e.target.select()} />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 rounded-lg"
              onClick={() => navigator.clipboard.writeText(item.callback_url!).then(() => toast.success("Copied."), () => toast.error("Select the address and copy it."))}
            >
              <Copy className="mr-1 h-3.5 w-3.5" /> Copy
            </Button>
          </span>
        </label>
      ) : null}
      <form
        className="mt-3 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send("app", form, "Saved. You can connect now.");
        }}
      >
        {Object.keys(form).map((name) => (
          <label key={name} className={`block text-xs font-medium ${MUTED}`}>
            {labels[name]}
            <Input className="mt-1.5 h-9" type={name === "client_secret" ? "password" : "text"} autoComplete="off" value={form[name]} placeholder={hints[name]} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
          </label>
        ))}
        <div className="self-end">
          <Button type="submit" size="sm" variant="outline" className="h-9 rounded-lg" disabled={item.id === "aws" ? !form.start_url || !form.region : !form.client_id || !form.client_secret}>
            {item.id === "aws" ? "Save setup" : "Save and connect"}
          </Button>
        </div>
      </form>
      {item.id === "github" ? (
        <details className={`mt-4 text-xs ${MUTED}`}>
          <summary className="cursor-pointer">Use a token instead of signing in</summary>
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send("paste", { token }, "GitHub is connected with the token.");
          }}
        >
          <label className={`block text-xs font-medium ${MUTED}`}>
            Token
            <span className="mt-1.5 flex gap-2">
              <Input className="h-9 flex-1" type="password" autoComplete="off" value={token} placeholder="Personal access token with the repo scope" onChange={(e) => setToken(e.target.value)} />
              <Button type="submit" size="sm" variant="outline" className="h-9 rounded-lg" disabled={!token.trim()}>
                Save token
              </Button>
            </span>
          </label>
        </form>
        </details>
      ) : null}
    </div>
  );
}
