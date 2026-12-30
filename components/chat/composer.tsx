"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Paperclip, ArrowUp, X } from "lucide-react";
import { toast } from "sonner";
import { TurnPanel } from "@/components/chat/live-panel";
import { StopButton } from "@/components/chat/stop-button";
import { api } from "@/lib/core";
import { stopTarget, type StoppableRun } from "@/lib/stop-target";
import { sendTurn, useActiveTurn } from "@/lib/turn-client";
import { useLiveSuggestions } from "@/lib/use-suggestions";

const MAX_FILE_BYTES = 1_000_000;
const FILE_FORMATS = "PDF, CSV, JSON, Markdown, YAML, XML, logs, and plain text. Up to 1 MB.";

/** Text the planner can read. Binary uploads are refused instead of being guessed. */
function readableText(raw: string) {
  const sample = raw.slice(0, 4000);
  if (!sample.trim()) return false;
  let bad = 0;
  for (const ch of sample) {
    const code = ch.charCodeAt(0);
    if (code === 9 || code === 10 || code === 13) continue;
    if (code < 32) bad += 1;
  }
  return bad / sample.length < 0.02;
}

export function Composer({
  projectId,
  chatId,
  onDone,
  onSending,
  onStop,
  suggestions,
  turnId,
  run,
  waiting,
}: {
  projectId?: string;
  chatId?: string;
  onDone?: () => void;
  onSending?: (text: string) => void;
  onStop?: () => void;
  /** Prompts shown as chips above the box. A click sends it. */
  suggestions?: { title: string; prompt: string }[];
  /** The question this chat is planning, also one that was sent before this page was opened. */
  turnId?: string;
  /** The latest run of this chat. While it works, the round button stops it. */
  run?: StoppableRun | null;
  /** A question was sent and its answer is not on the page yet. */
  waiting?: boolean;
}) {
  const [text, setText] = useState("");
  const example = useLiveSuggestions().find((item) => item.kind === "slow")?.prompt || "";
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState("");
  const router = useRouter();
  const turn = useActiveTurn();
  const target = stopTarget({ turnId: turnId || (busy ? turn?.id : ""), run, sending: busy || waiting });
  const picker = useRef<HTMLInputElement>(null);

  async function chooseFile(list: FileList | null) {
    const picked = list?.[0];
    if (!picked) return;
    // A log, JSON, CSV, or note. Larger files and binaries stay off the prompt.
    if (picked.size > MAX_FILE_BYTES) {
      setFile(null);
      toast.error("That file is larger than 1 MB.");
      return;
    }
    const pdf = picked.type === "application/pdf" || /\.pdf$/i.test(picked.name);
    if (pdf) {
      // The browser cannot read a PDF as text. The server extracts the words.
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("unreadable"));
        reader.readAsDataURL(picked);
      }).catch(() => "");
      const data = dataUrl.split(",")[1] || "";
      if (!data) {
        setFile(null);
        toast.error("That PDF could not be read.");
        return;
      }
      const res = await api("files/text", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: picked.name, data }),
      });
      const body = (await res.json().catch(() => ({}))) as { text?: string; detail?: string };
      if (!res.ok || !body.text?.trim()) {
        setFile(null);
        toast.error(body.detail || "That PDF has no readable text.");
        return;
      }
      setFile({ name: picked.name, text: body.text.slice(0, 12000) });
      toast.success(`Attached ${picked.name}`);
      return;
    }
    const raw = await picked.text();
    if (!readableText(raw)) {
      setFile(null);
      toast.error("Attach a PDF, CSV, JSON, Markdown, YAML, log, or plain text file.");
      return;
    }
    setFile({ name: picked.name, text: raw.slice(0, 12000) });
    toast.success(`Attached ${picked.name}`);
  }

  // New chats get a project; existing chats append a turn and keep the investigation report.
  async function send(value: string) {
    const prompt = value.trim();
    const kept = file;
    if (!prompt && !kept) return;
    const shown = prompt || `Explain ${kept?.name || "the file"}.`;
    // The sentence leaves the box immediately and shows in the thread.
    setText("");
    setFile(null);
    setSent(shown);
    if (picker.current) picker.current.value = "";
    setBusy(true);
    onSending?.(shown);
    try {
      const res = await sendTurn(
        "chats",
        {
          content: prompt || `Explain ${kept?.name || "the file"}.`,
          project_id: projectId,
          chat_id: chatId,
          attachment: kept ? { name: kept.name, text: kept.text } : undefined,
        },
        { chatId, text: shown },
      );
      const data = await res.json();
      if (!res.ok) {
        setText(prompt);
        setFile(kept);
        setSent("");
        onStop?.();
        toast.error(data.detail || "Could not start this chat.");
        return;
      }
      const waiting = data.run?.state === "awaiting_approval";
      const held = data.run?.plan?.steps?.find((step: { tool?: string; args?: { message?: string } }) => step.tool === "plan.hold");
      const staging = data.run?.workflow === "staging" || data.run?.workflow === "candidate_platform";
      if (data.run?.state === "failed" || held) toast.error(held?.args?.message || "That request did not run.");
      else if (waiting) toast.success("Plan is waiting for approval.");
      else if (staging) toast.success("Staging deploy started.");
      onDone?.();
      if (data.chat?.id) router.push(`/chats/${data.chat.id}`);
    } catch {
      setText(prompt);
      setFile(kept);
      setSent("");
      onStop?.();
      toast.error("Could not reach the operations API.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl">
      {busy && !onSending && sent ? (
        <div className="mb-3 space-y-3">
          <div className="flex justify-end">
            <div className="display max-w-[80%] border-r-2 border-[var(--ink)] pr-4 text-right text-lg">{sent}</div>
          </div>
          {turn ? <TurnPanel key={turn.id} turnId={turn.id} /> : null}
        </div>
      ) : null}
      {suggestions?.length && !busy ? (
        <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1">
          {suggestions.map((item) => (
            <button
              key={item.title}
              type="button"
              title={item.prompt}
              onClick={() => void send(item.prompt)}
              className="ink-link text-[13px] text-[var(--quiet)] hover:text-[var(--ink)]"
            >
              {item.title}
            </button>
          ))}
        </div>
      ) : null}
      <div className="rounded-[3px] border border-field bg-[color-mix(in_srgb,var(--paper)_60%,white)] px-1 py-3 transition-colors duration-200 focus-within:border-[var(--ink)] focus-within:bg-[color-mix(in_srgb,var(--paper)_30%,white)] dark:bg-transparent">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`Ask about a release or an incident${example ? `, for example: ${example}` : ""}`}
          className="display min-h-12 w-full resize-none bg-transparent px-2 text-[1.2rem] leading-8 outline-none placeholder:text-[var(--quiet)] placeholder:italic"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        {file && (
          <div className="mb-2 ml-2 inline-flex items-center gap-2 border-b border-[var(--rule)] text-xs text-[var(--ink)]">
            <Paperclip className="h-3.5 w-3.5" />
            <span className="max-w-56 truncate">{file.name}</span>
            <button type="button" aria-label="Remove file" onClick={() => setFile(null)} className="text-[var(--quiet)]">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div className="mt-2 flex items-center justify-between px-2 text-xs text-[var(--quiet)]">
          <div>
            <input
              ref={picker}
              type="file"
              accept=".pdf,.txt,.log,.json,.csv,.yml,.yaml,.md,.xml,.conf,application/pdf,text/plain"
              className="hidden"
              onChange={(event) => void chooseFile(event.target.files)}
            />
            <button
              type="button"
              title={FILE_FORMATS}
              className="ink-link inline-flex items-center gap-1.5 font-medium hover:text-[var(--ink)]"
              onClick={() => picker.current?.click()}
            >
              <Paperclip className="h-3.5 w-3.5" /> Attach file
            </button>
          </div>
          {target ? (
            <StopButton target={target} onStopped={onDone} />
          ) : (
            <button
              type="button"
              disabled={!text.trim() && !file}
              onClick={() => void send(text)}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--ink)] text-[var(--paper)] transition-transform duration-200 hover:-translate-y-px active:translate-y-0 disabled:opacity-30 motion-reduce:transition-none"
              aria-label="Send"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      <p className="mt-2 px-1 text-[11.5px] text-[var(--quiet)]">{FILE_FORMATS} Enter to send, Shift+Enter for a new line.</p>
    </div>
  );
}
