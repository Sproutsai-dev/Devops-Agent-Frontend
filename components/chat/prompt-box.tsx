"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import type { PromptTemplate } from "@/lib/engine/runtime";
import { toast } from "sonner";
import { TurnPanel } from "@/components/chat/live-panel";
import { sendTurn, useActiveTurn } from "@/lib/turn-client";

export function PromptBox({
  prompts,
  onRan,
}: {
  prompts: PromptTemplate[];
  onRan?: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const turn = useActiveTurn();

  async function run(prompt: string) {
    const value = prompt.trim();
    if (!value) {
      toast.error("Type an instruction first.");
      return;
    }
    setBusy(true);
    try {
      const res = await sendTurn("conversations", { content: value }, { text: value });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.detail || "The agent refused this prompt.");
        return;
      }
      toast.success(data.run?.state === "awaiting_approval" ? "Plan is waiting for approval." : "Started the check.");
      setText("");
      onRan?.();
      if (data.run?.run_id) router.push(`/releases/${data.run.run_id}`);
    } catch {
      toast.error("Could not start a run.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="rounded-[3px] border border-[var(--rule)] bg-[color-mix(in_srgb,var(--paper)_55%,white)] p-3 ">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask anything or give an instruction…  Enter to run, Shift+Enter for a new line"
          className="min-h-24 border-0 shadow-none focus-visible:ring-0"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void run(text);
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-[var(--quiet)]">Enter runs the prompt. Shift+Enter adds a new line.</p>
          <Button className="bg-[var(--ink)]" disabled={busy} onClick={() => void run(text)}>
            {busy ? "Running…" : "Run"}
          </Button>
        </div>
      </div>
      {busy && turn ? (
        <div className="mt-4">
          <TurnPanel key={turn.id} turnId={turn.id} />
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {prompts.filter((p) => p.enabled).map((s) => (
          <button
            key={s.id}
            type="button"
            disabled={busy}
            onClick={() => void run(s.prompt)}
            className="rounded-full border border-[#D9DEE7] bg-[color-mix(in_srgb,var(--paper)_55%,white)] px-3 py-1 text-sm hover:bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] disabled:opacity-50"
          >
            {s.title}
          </button>
        ))}
      </div>
    </div>
  );
}
