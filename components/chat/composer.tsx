"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Paperclip, ArrowUp, X } from "lucide-react";
import { toast } from "sonner";
import { ProcessingCard } from "@/components/chat/processing";
import { SproutsBars } from "@/components/sprouts/bars";
import { api } from "@/lib/core";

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
}: {
  projectId?: string;
  chatId?: string;
  onDone?: () => void;
  onSending?: (text: string) => void;
  onStop?: () => void;
}) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState("");
  const router = useRouter();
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
      const res = await api("chats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          content: prompt || `Explain ${kept?.name || "the file"}.`,
          project_id: projectId,
          chat_id: chatId,
          attachment: kept ? { name: kept.name, text: kept.text } : undefined,
        }),
      });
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
    <div className="mx-auto w-full max-w-2xl">
      {busy && !onSending && sent ? (
        <div className="mb-3 space-y-3">
          <div className="flex justify-end">
            <div className="max-w-[80%] rounded-2xl bg-[#6D5EF6] px-4 py-2 text-sm text-white">{sent}</div>
          </div>
          <ProcessingCard />
        </div>
      ) : null}
      <div className="rounded-2xl border border-[#E4E0D6] bg-white px-4 py-3 shadow-[0_8px_30px_rgba(31,36,48,0.06)]">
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
        {file && (
          <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-[#F3F0FF] px-3 py-1 text-xs text-[#6D5EF6]">
            <Paperclip className="h-3.5 w-3.5" />
            <span className="max-w-56 truncate">{file.name}</span>
            <button type="button" aria-label="Remove file" onClick={() => setFile(null)} className="text-[#6B7280]">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div className="mt-2 flex items-center justify-between text-xs text-[#6B7280]">
          <div>
            <input
              ref={picker}
              type="file"
              accept=".pdf,.txt,.log,.json,.csv,.yml,.yaml,.md,.xml,.conf,application/pdf,text/plain"
              className="hidden"
              onChange={(event) => void chooseFile(event.target.files)}
            />
            <button type="button" title={FILE_FORMATS} className="inline-flex items-center gap-1 hover:text-[#6D5EF6]" onClick={() => picker.current?.click()}>
              <Paperclip className="h-3.5 w-3.5" /> Attach file
            </button>
          </div>
          <button
            type="button"
            disabled={busy || (!text.trim() && !file)}
            onClick={() => void send(text)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#6D5EF6] text-white disabled:opacity-40"
            aria-label="Send"
          >
            {busy ? <SproutsBars className="scale-75" /> : <ArrowUp className="h-4 w-4" />}
          </button>
        </div>
      </div>
      <p className="mt-2 px-1 text-xs text-[#6B7280]">{FILE_FORMATS}</p>
    </div>
  );
}
