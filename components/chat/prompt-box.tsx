"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import type { PromptTemplate } from "@/lib/engine/runtime";

export function PromptBox({
  prompts,
  onRan,
}: {
  prompts: PromptTemplate[];
  onRan?: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  async function run(prompt: string) {
    const value = prompt.trim();
    if (!value) {
      setError("Type an instruction first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/v1/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: value }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "The agent refused this prompt.");
        return;
      }
      setText("");
      onRan?.();
      if (data.run?.run_id) router.push(`/releases/${data.run.run_id}`);
    } catch {
      setError("Could not start a run.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="rounded-2xl border border-[#E3E7EE] bg-white p-3 shadow-sm">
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
          <p className="text-xs text-[#6B7280]">Enter runs the prompt. Shift+Enter adds a new line.</p>
          <Button className="bg-[#6D5EF6]" disabled={busy} onClick={() => void run(text)}>
            {busy ? "Running…" : "Run"}
          </Button>
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-[#E5484D]">{error}</p>}
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {prompts.filter((p) => p.enabled).map((s) => (
          <button
            key={s.id}
            type="button"
            disabled={busy}
            onClick={() => void run(s.prompt)}
            className="rounded-full border border-[#D9DEE7] bg-white px-3 py-1 text-sm hover:bg-[#F3F0FF] disabled:opacity-50"
          >
            {s.title}
          </button>
        ))}
      </div>
    </div>
  );
}
