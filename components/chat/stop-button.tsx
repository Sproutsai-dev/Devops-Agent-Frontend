"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { api } from "@/lib/core";
import type { StopTarget } from "@/lib/stop-target";

/** A question that was sent this moment may not be known to the backend yet, so a 404 is tried again for a short while. */
async function stopTurn(id: string) {
  for (let left = 5; ; left -= 1) {
    const res = await api(`live/${encodeURIComponent(id)}/stop`, { method: "POST" });
    if (res.status !== 404 || left <= 1) return res;
    await new Promise((done) => setTimeout(done, 500));
  }
}

/** Takes the place of the send arrow while the agent works: a ring that turns, and a square that stops the work. */
export function StopButton({ target, onStopped }: { target: StopTarget; onStopped?: () => void }) {
  const [stopping, setStopping] = useState("");
  const [asking, setAsking] = useState("");
  const id = target.kind === "wait" ? "" : target.id;
  const waiting = !id || stopping === id;

  async function stop() {
    if (target.kind === "wait") return;
    setAsking("");
    setStopping(target.id);
    try {
      const res = target.kind === "turn" ? await stopTurn(target.id) : await api(`runs/${encodeURIComponent(target.id)}/abort`, { method: "POST", body: "{}" });
      if (res.ok) {
        onStopped?.();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { detail?: string };
      toast.error(body.detail || "It could not be stopped.");
    } catch {
      toast.error("Could not reach the operations API.");
    }
    setStopping("");
  }

  const label = waiting ? "Working" : "Stop";
  return (
    <>
      <button
        type="button"
        disabled={waiting}
        aria-label={label}
        title={label}
        onClick={(event) => {
          // The second half of a double click on Send must not stop what it just sent.
          if (event.detail > 1) return;
          if (target.kind === "run" && target.asks) setAsking(target.id);
          else void stop();
        }}
        className="relative flex h-9 w-9 items-center justify-center rounded-full bg-[var(--ink)] text-[var(--paper)] disabled:cursor-default"
      >
        <span aria-hidden="true" className="absolute -inset-1 animate-spin rounded-full border-2 border-[var(--rule)] border-t-[var(--ink)] motion-reduce:animate-none" />
        <span aria-hidden="true" className={`h-3 w-3 rounded-[2px] bg-current ${waiting ? "opacity-40" : ""}`} />
      </button>
      <ConfirmDialog
        open={Boolean(asking) && asking === id}
        title="Stop this run?"
        description="No further step will run. A step that is running is finished first (a Jenkins build is asked to stop). Then the changes that can be undone are undone."
        cancelLabel="Keep going"
        confirmLabel="Stop and undo"
        onCancel={() => setAsking("")}
        onConfirm={() => void stop()}
      />
    </>
  );
}
