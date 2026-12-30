"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Share2, X } from "lucide-react";
import { CopyAction } from "@/components/chat/copy-action";
import { api } from "@/lib/core";

export type Shared = { token: string; upto: string } | null;

/** The Share button of a chat, and its dialog: make the link, copy it, bring it up to date, or stop it. */
export function ShareChat({ chatId, share, lastMessageId, onChange }: { chatId: string; share: Shared; lastMessageId: string; onChange: (share: Shared) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function save(method: "POST" | "DELETE") {
    setBusy(true);
    setError("");
    const res = await api(`chats/${encodeURIComponent(chatId)}/share`, { method }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { share?: { token: string; upto: string }; detail?: string } | undefined;
    setBusy(false);
    if (!res?.ok || (method === "POST" && !body?.share)) {
      setError(body?.detail && body.detail !== "not found" ? body.detail : "That did not work. Try again in a moment.");
      return;
    }
    onChange(method === "POST" ? body?.share || null : null);
  }

  const link = share && typeof window !== "undefined" ? `${window.location.origin}/shared/${share.token}` : "";
  const behind = Boolean(share && lastMessageId && share.upto !== lastMessageId);
  const button = "inline-flex h-8 items-center justify-center rounded-[3px] px-3 text-sm font-medium disabled:opacity-50";

  return (
    <>
      <button type="button" onClick={() => { setError(""); setOpen(true); }} className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[var(--quiet)] hover:text-[var(--ink)]">
        <Share2 className="h-3.5 w-3.5" strokeWidth={1.6} /> {share ? "Shared" : "Share"}
      </button>
      {open
        ? createPortal(
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" role="presentation" onClick={() => setOpen(false)}>
              <div role="dialog" aria-modal="true" aria-labelledby="share-title" className="w-full max-w-md rounded-[3px] bg-[color-mix(in_srgb,var(--paper)_55%,white)] text-sm text-[var(--ink)] ring-1 ring-[var(--rule)]" onClick={(event) => event.stopPropagation()}>
                <div className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <h2 id="share-title" className="display text-xl">Share this chat</h2>
                    <button type="button" aria-label="Close" autoFocus onClick={() => setOpen(false)} className="p-1 text-[var(--quiet)] hover:text-[var(--ink)]">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="mt-1 leading-6 text-[var(--quiet)]">
                    Anyone who can sign in to this console can read the chat with the link, including its logs and reports. Messages sent later are not included.
                  </p>
                  {share ? (
                    <div className="mt-4 flex items-center gap-3 rounded-[3px] border border-field px-3 py-2">
                      <input readOnly value={link} aria-label="Link to this chat" onFocus={(event) => event.currentTarget.select()} className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none" />
                      <CopyAction text={() => link} label="Copy link" title="Copy the link" />
                    </div>
                  ) : null}
                  {behind ? <p className="mt-2 text-xs text-[var(--warn)]">The link does not show the newest messages.</p> : null}
                  {error ? <p role="alert" className="mt-2 text-xs text-[var(--bad)]">{error}</p> : null}
                </div>
                <div className="flex justify-end gap-2 border-t border-[var(--rule)] px-4 py-3">
                  {share ? (
                    <button type="button" disabled={busy} onClick={() => void save("DELETE")} className={`${button} text-[var(--bad)]`}>Stop sharing</button>
                  ) : null}
                  {!share || behind ? (
                    <button type="button" disabled={busy} onClick={() => void save("POST")} className={`${button} bg-[var(--ink)] text-[var(--paper)]`}>{share ? "Update link" : "Create link"}</button>
                  ) : null}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
