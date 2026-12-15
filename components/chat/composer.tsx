"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Paperclip, Link2, ArrowUp } from "lucide-react";
import { SproutsBars } from "@/components/sprouts/bars";

export function Composer({
  projectId,
  chatId,
  onDone,
}: {
  projectId?: string;
  chatId?: string;
  onDone?: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  // New chats get a project; existing chats append a turn and keep the investigation report.
  async function send(value: string) {
    const prompt = value.trim();
    if (!prompt) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/v1/chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: prompt, project_id: projectId, chat_id: chatId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Could not start this chat.");
        return;
      }
      setText("");
      onDone?.();
      if (data.chat?.id) router.push(`/chats/${data.chat.id}`);
    } catch {
      setError("Could not reach the operations API.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="rounded-2xl border border-[#E3E7EE] bg-white px-4 py-3 shadow-sm">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask about a release or an incident, for example: Why is sptsbackend slow since 3 pm?"
          className="min-h-20 w-full resize-none text-sm outline-none"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        <div className="mt-2 flex items-center justify-between text-xs text-[#6B7280]">
          <div className="flex gap-3">
            <span className="inline-flex items-center gap-1">
              <Paperclip className="h-3.5 w-3.5" /> Attach file
            </span>
            <span className="inline-flex items-center gap-1">
              <Link2 className="h-3.5 w-3.5" /> Add a link
            </span>
          </div>
          <button
            type="button"
            disabled={busy || !text.trim()}
            onClick={() => void send(text)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#6D5EF6] text-white disabled:opacity-40"
            aria-label="Send"
          >
            {busy ? <SproutsBars className="scale-75" /> : <ArrowUp className="h-4 w-4" />}
          </button>
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-[#E5484D]">{error}</p>}
    </div>
  );
}
