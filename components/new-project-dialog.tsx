"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/core";

/** Asks for the name of a new project and creates it. It stays open with the reason when that fails. */
export function NewProjectDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function close() {
    if (busy) return;
    setName("");
    setError("");
    onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (!next || busy) return;
    setBusy(true);
    setError("");
    const res = await api("projects", { method: "POST", body: JSON.stringify({ name: next }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => ({}))) as { detail?: string } | undefined;
      setError(body?.detail || "The project was not created. Try again in a moment.");
      return;
    }
    toast.success(`Created ${next}`);
    setName("");
    onClose();
    onCreated();
  }

  const button = "inline-flex h-9 items-center justify-center rounded-[3px] px-4 text-sm font-medium disabled:opacity-40";
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent className="gap-0 rounded-[3px] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-0 text-[var(--ink)] ring-[var(--rule)] sm:max-w-md">
        <form onSubmit={(event) => void submit(event)}>
          <div className="p-5">
            <DialogTitle className="display text-2xl leading-tight">New project</DialogTitle>
            <DialogDescription className="mt-1 leading-6 text-[var(--quiet)]">
              A release stream or an investigation. Its chats and reports stay together.
            </DialogDescription>
            <label className="mt-5 block">
              <span className="smallcaps">Project name</span>
              <input
                autoFocus
                value={name}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={Boolean(error)}
                className="display mt-1.5 w-full rounded-[3px] border border-field bg-transparent px-3 py-1.5 text-xl outline-none focus:border-[var(--ink)]"
              />
            </label>
            {error ? <p role="alert" className="mt-2 text-xs text-[var(--bad)]">{error}</p> : null}
          </div>
          <div className="flex justify-end gap-2 border-t border-[var(--rule)] px-5 py-3">
            <button type="button" disabled={busy} onClick={close} className={`${button} border border-[var(--rule)]`}>Cancel</button>
            <button type="submit" disabled={busy || !name.trim()} className={`${button} bg-[var(--ink)] text-[var(--paper)]`}>{busy ? "Creating…" : "Create project"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
