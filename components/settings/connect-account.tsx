"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Boxes, Cloud, Container, GitBranch, Radio, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, INK, MUTED, Pill } from "@/components/ui/page-kit";
import { azureAppUrl, connectionPill, connectStep, PROVIDERS, type AwsRole, type Connection, type ProviderId } from "@/lib/connections";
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
  localStorage.setItem(LEFT, id);
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the backend answers this, not a page
  window.location.assign(`/api/v1/oauth/${id}/start`);
}

/** One card for GitHub, Azure, AWS and Google Cloud: sign in, test and disconnect. The app's ID and secret stay on the server. */
export function ConnectAccount({ item, elsewhere, testing, onTest, onChange, children }: { item: Connection; elsewhere: boolean; testing?: boolean; onTest: () => void; onChange: () => void; children?: ReactNode }) {
  const provider = PROVIDERS[item.id];
  const Icon = ICON[item.id];
  const pill = connectionPill(item, elsewhere);
  const on = item.state !== "none";
  const step = connectStep(item, elsewhere);
  const label = on && !item.pasted ? "Sign in again" : provider.signIn;
  // Microsoft does not send anybody back when the address is missing on its app, so the card remembers that they left.
  const [left, setLeft] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setLeft(localStorage.getItem(LEFT) === item.id));
  }, [item.id]);
  const stuck = left && item.id === "azure" && !on && !item.problem;
  const [leaving, setLeaving] = useState(false);
  const [aws, setAws] = useState<{ url: string; code: string; interval: number } | null>(null);
  const [roles, setRoles] = useState<AwsRole[]>([]);
  const [busy, setBusy] = useState(false);

  async function connect() {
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
            <Button size="sm" className={PRIMARY} disabled={busy || step === "off"} onClick={() => void connect()}>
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
      {step === "off" ? (
        <div className={`mt-2 text-xs leading-5 ${INK}`}>
          <p role="alert">{item.missing || `${item.name} sign-in is not set up on the server yet.`}</p>
          {item.callback_url ? <p className={MUTED}>Redirect URI of the app: <span className="font-mono break-all">{item.callback_url}</span></p> : null}
        </div>
      ) : null}
      {stuck ? (
        <div role="alert" className={`mt-2 space-y-1 text-xs leading-5 ${INK}`}>
          <p>Did Microsoft show AADSTS500113? Then no redirect URI is saved on the app that this console signs in with. Another app with the address does not help. It must be this one:</p>
          <p>
            <span className={MUTED}>Application (client) ID</span> <span className="font-mono break-all select-all">{item.client_id}</span>
          </p>
          <p>
            <span className={MUTED}>Redirect URI, type Web</span> <span className="font-mono break-all select-all">{item.callback_url}</span>
          </p>
          <a href={azureAppUrl(item.client_id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-4">
            Open this app&apos;s Authentication page <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>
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
          <select className={`mt-1.5 block h-9 w-full rounded-[3px] border border-field bg-transparent px-2 text-sm ${INK}`} value={pick} onChange={(e) => setPick(Number(e.target.value))}>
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
