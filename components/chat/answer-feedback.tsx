"use client";

import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/core";
import { useMe } from "@/lib/me-context";

type Vote = { rating: "up" | "down"; note: string; at: string };

/**
 * Was this answer right? A thumbs up or down (with a note on what was wrong) is stored on the decision behind the
 * answer. The next similar question, from anyone on the team, is planned with it: what went well is reused and what
 * people corrected is avoided. Ratings never approve or run anything.
 */
export function AnswerFeedback({ runId, feedback }: { runId: string; feedback?: Record<string, Vote> }) {
  const { me } = useMe();
  const mine = me?.user?.id ? feedback?.[me.user.id] : undefined;
  const [vote, setVote] = useState<"up" | "down" | "">(mine?.rating || "");
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(rating: "up" | "down", text = "") {
    setBusy(true);
    const res = await api(`runs/${encodeURIComponent(runId)}/feedback`, { method: "POST", body: JSON.stringify({ rating, note: text }) }).catch(() => null);
    setBusy(false);
    if (!res || !res.ok) {
      const body = res ? await res.json().catch(() => ({})) : {};
      toast.error(body.detail || "The rating could not be saved.");
      return;
    }
    setVote(rating);
    setAsking(false);
    setNote("");
    toast.success(rating === "up" ? "Thanks. Similar questions will be answered the same way." : "Thanks. Similar questions will avoid this.");
  }

  return (
    <div className="mt-3 text-xs text-[var(--quiet)]">
      <div className="flex items-center gap-3">
        <span>Was this right?</span>
        <button
          type="button"
          aria-label="Yes, this answer was right"
          aria-pressed={vote === "up"}
          disabled={busy}
          className={`ink-link ${vote === "up" ? "font-semibold text-[var(--ok)]" : ""}`}
          onClick={() => void send("up")}
        >
          Yes
        </button>
        <button
          type="button"
          aria-label="No, this answer was wrong"
          aria-pressed={vote === "down"}
          disabled={busy}
          className={`ink-link ${vote === "down" ? "font-semibold text-[var(--bad)]" : ""}`}
          onClick={() => setAsking((open) => !open)}
        >
          No
        </button>
      </div>
      {asking ? (
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send("down", note);
          }}
        >
          <label className="text-[var(--quiet)]" htmlFor={`fb-${runId}`}>
            What was wrong, or what did you expect? (optional, it helps the next answer)
          </label>
          <textarea
            id={`fb-${runId}`}
            value={note}
            maxLength={2000}
            rows={2}
            onChange={(event) => setNote(event.target.value)}
            className="w-full rounded-[3px] border border-field bg-transparent p-2 text-sm text-[var(--ink)]"
            placeholder="For example: it read the wrong service, use gtm-backend on sprouts-prod"
          />
          <div className="flex gap-3">
            <button type="submit" disabled={busy} className="ink-link font-medium text-[var(--ink)]">
              Send
            </button>
            <button type="button" className="ink-link" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
