"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Paperclip } from "lucide-react";
import { CopyAction } from "@/components/chat/copy-action";
import { Markdown } from "@/components/chat/markdown";
import { reportFor } from "@/components/chat/run-report";
import { ServiceReport } from "@/components/chat/service-report";
import { SproutsBars } from "@/components/sprouts/bars";
import { AssistantMark } from "@/components/ui/page-kit";
import { answerMarkdown, chatMarkdown, hasReport, questionText, repeatsReport, replyText, shownAnswer, type TextMessage, type TextRun } from "@/lib/chat-text";
import { api } from "@/lib/core";
import { stepTitle } from "@/lib/labels";
import { parseRunningServices } from "@/lib/report-text";

type Shared = { title: string; shared_by: string; shared_at: string; chat_id?: string; messages: (TextMessage & { id: string })[]; runs: TextRun[] };

/** A chat that someone shared. The same words and reports as in the chat, without anything that can be pressed there. */
export default function SharedChatPage() {
  const { token } = useParams<{ token: string }>();
  const [chat, setChat] = useState<Shared | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let stop = false;
    void api(`shared/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as Shared) : null;
        if (stop) return;
        if (body) setChat(body);
        else setProblem(res.status === 404 ? "This chat is not shared any more, or the link is not complete." : "This chat could not be loaded. Try again in a moment.");
      })
      .catch(() => {
        if (!stop) setProblem("This chat could not be loaded. Try again in a moment.");
      });
    return () => {
      stop = true;
    };
  }, [token]);

  if (problem) return <div className="p-8 text-sm text-[var(--quiet)]">{problem}</div>;
  if (!chat) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <SproutsBars />
      </div>
    );
  }

  const runs = Object.fromEntries(chat.runs.map((run) => [run.run_id, run]));
  const when = chat.shared_at ? new Date(chat.shared_at).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <div className="paper min-h-0 flex-1 overflow-auto px-6 py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="border-b border-[var(--ink)] pb-4">
          <p className="smallcaps">Shared chat</p>
          <h1 className="display mt-1 text-2xl">{chat.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--quiet)]">
            <span>{[chat.shared_by ? `Shared by ${chat.shared_by}` : "", when].filter(Boolean).join(" · ")}. For reading only.</span>
            <CopyAction text={() => chatMarkdown(chat.title, chat.messages, runs)} label="Copy chat" title="Copy the whole chat" />
            {chat.chat_id ? <Link href={`/chats/${chat.chat_id}`} className="ink-link text-[var(--ink)]">Open the chat</Link> : null}
          </div>
        </header>
        {chat.messages.map((message) => {
          if (message.role === "user") {
            const file = String(message.payload?.file_name || "");
            return (
              <div key={message.id} className="flex justify-end">
                <div className="flex max-w-[80%] flex-col items-end gap-2">
                  {file ? <span className="inline-flex items-center gap-2 text-xs text-[var(--quiet)]"><Paperclip className="h-3.5 w-3.5" /> {file}</span> : null}
                  <div className="display border-r-2 border-[var(--ink)] pr-4 text-right text-[1.15rem] leading-7">{questionText(message.content)}</div>
                </div>
              </div>
            );
          }
          const run = runs[String(message.payload?.run_id || "")];
          const text = replyText(message, run);
          const listed = run?.workflow === "ssh" && text ? parseRunningServices(text) : null;
          const words = shownAnswer(text, String(run?.state || message.payload?.state || "")).text;
          const steps = run?.plan?.steps || [];
          // A plan that has not finished has no report. Its steps say what it is about.
          const planOnly = Boolean(run && steps.length && !hasReport(run) && run.workflow !== "reply" && run.workflow !== "ssh");
          return (
            <div key={message.id} className="flex gap-3">
              <div className="pt-1">
                <AssistantMark size="sm" />
              </div>
              <div className="min-w-0 flex-1 space-y-4">
                {listed ? (
                  <ServiceReport where={listed.where} noun={listed.noun} names={listed.names} command={steps.map((step) => step.command).filter(Boolean).join("\n")} />
                ) : words && !repeatsReport(words, run) ? (
                  <article className="border-t border-[var(--ink)] pt-4">
                    <Markdown text={words} />
                  </article>
                ) : null}
                {planOnly ? (
                  <ol className="list-decimal space-y-1 pl-5 text-sm">
                    {steps.map((step, index) => <li key={index}>{stepTitle(step)}</li>)}
                  </ol>
                ) : null}
                {run && !listed ? reportFor(run) : null}
                {text || run?.report ? <CopyAction text={() => answerMarkdown(message, run)} title="Copy this answer" /> : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
