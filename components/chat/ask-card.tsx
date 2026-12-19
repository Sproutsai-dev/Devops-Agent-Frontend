"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/core";

export type ContextAsk = { question: string; suggestions?: string[] };

/** Send more context into the same chat. The backend reads a short reply as detail for the open question. */
export async function sendMoreContext(chatId: string, text: string) {
  const res = await api("chats", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: text, chat_id: chatId }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    toast.error(body.detail || "That could not be sent.");
    return false;
  }
  return true;
}

/** Free text that adds detail to the open question. Shared by the context card and "None of these" on a choice. */
export function MoreContextBox({ chatId, onSent, placeholder, autoFocus = false }: { chatId: string; onSent: () => void; placeholder?: string; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  async function send() {
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    const ok = await sendMoreContext(chatId, value);
    setBusy(false);
    if (ok) {
      setText("");
      onSent();
    }
  }
  return (
    <form
      className="mt-3 flex items-end gap-2 border-b border-[var(--ink)] pb-1"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <textarea
        rows={1}
        autoFocus={autoFocus}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void send();
          }
        }}
        placeholder={placeholder || "Add the detail: a service, server, environment, time or error"}
        aria-label="More context"
        className="min-h-[2rem] flex-1 resize-none bg-transparent py-1 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--quiet)]"
      />
      <button type="submit" disabled={!text.trim() || busy} className="shrink-0 pb-1 text-sm font-semibold text-[var(--signal)] disabled:opacity-40">
        {busy ? "Sending…" : "Send"}
      </button>
    </form>
  );
}

/**
 * Nothing matched, or the question was too vague to answer well. Instead of closing, the agent asks one
 * specific question. A suggestion or typed detail continues the same question with that context.
 */
export function AskCard({ chatId, ask, onAnswered, open = true }: { chatId: string; ask: ContextAsk; onAnswered: () => void; open?: boolean }) {
  const [busy, setBusy] = useState("");
  const [typing, setTyping] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const suggestions = (ask.suggestions || []).filter(Boolean).slice(0, 4);

  async function pick(name: string) {
    setBusy(name);
    const ok = await sendMoreContext(chatId, name);
    setBusy("");
    if (ok) onAnswered();
  }

  return (
    <div ref={box} className="mt-3 border-y border-[var(--ink)] py-4">
      <p className="text-xs font-medium tracking-wide text-[var(--signal)] uppercase">Needs more context</p>
      <p className="mt-1 text-sm font-semibold text-[var(--ink)]">{ask.question}</p>
      {!open ? (
        <p className="mt-1 text-xs text-[var(--quiet)]">Answered below.</p>
      ) : (
        <>
          {suggestions.length ? (
            <div className="mt-3 space-y-2">
              {suggestions.map((name) => (
                <button
                  key={name}
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void pick(name)}
                  className="flex w-full items-center justify-between gap-3 border-b border-[var(--rule)] py-2.5 text-left hover:text-[var(--signal)] disabled:opacity-60"
                >
                  <span className="font-mono text-[13px] text-[var(--ink)]">{name}</span>
                  <span className="text-[11px] text-[var(--quiet)]">{busy === name ? "…" : "Use this"}</span>
                </button>
              ))}
            </div>
          ) : null}
          {suggestions.length && !typing ? (
            <button type="button" onClick={() => setTyping(true)} className="mt-3 text-xs text-[var(--quiet)] hover:underline">
              None of these, tell me more
            </button>
          ) : (
            <MoreContextBox chatId={chatId} onSent={onAnswered} autoFocus={typing} />
          )}
        </>
      )}
    </div>
  );
}
