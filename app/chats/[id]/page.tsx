"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Composer } from "@/components/chat/composer";
import { Recents } from "@/components/chat/recents";
import { AssistantCard } from "@/components/chat/assistant-card";
import { SproutsBars } from "@/components/sprouts/bars";
import { InvestigationTrace } from "@/components/chat/investigation-trace";
import { investigationWriteup, writeupFromStored, type Writeup } from "@/lib/report-text";
import { api } from "@/lib/core";

type Chat = { id: string; title: string; project_id: string; report: string | null; run_id: string | null; owner_id: string };
type Msg = { id: string; role: "user" | "assistant"; content: string; payload: Record<string, unknown> | null };
type Run = {
  run_id: string;
  workflow: string;
  state: string;
  prompt: string;
  gate?: string;
  report?: string;
  services?: string[];
  plan?: {
    hash: string;
    max_tier: string;
    typed_target?: string;
    steps: { id: number; tool: string; tier: string; job?: string; status?: string; summary?: string; command?: string }[];
  };
};

function reportView(chat: Chat, run: Run | null) {
  if (run?.state === "awaiting_approval" || run?.state === "running") return null;
  const fromRun = run?.plan?.steps?.length
    ? investigationWriteup({
        service: run.services?.[0] || "the service",
        prompt: run.prompt || chat.title,
        steps: run.plan.steps.map((step) => ({ tool: step.tool, status: step.status, summary: step.summary })),
      })
    : null;
  const writeup = fromRun || (chat.report ? writeupFromStored(chat.report, "the service", chat.title) : null);
  if (!writeup && !chat.report) return null;
  return <ReportCard writeup={writeup} fallback={chat.report} />;
}

function ReportCard({ writeup, fallback }: { writeup: Writeup | null; fallback: string | null }) {
  if (!writeup) {
    return (
      <article className="rounded-2xl border border-[#E3E7EE] bg-white p-4 text-sm whitespace-pre-wrap">
        <p className="mb-2 text-xs font-medium text-[#6D5EF6]">Investigation report</p>
        {fallback}
      </article>
    );
  }
  return (
    <article className="rounded-2xl border border-[#E3E7EE] bg-white p-5 text-sm text-[#1F2937]">
      <p className="mb-2 text-xs font-medium text-[#6D5EF6]">Investigation report</p>
      <p className="mb-4 leading-6">{writeup.lead}</p>
      <ol className="space-y-4">
        {writeup.steps.map((step, index) => (
          <li key={step.title} className="leading-6">
            <p className="font-medium">
              {index + 1}. {step.title}
            </p>
            <p className="mt-1 text-[#4B5563]">{step.detail}</p>
          </li>
        ))}
      </ol>
      <p className="mt-4 border-t border-[#E3E7EE] pt-3 leading-6 text-[#374151]">{writeup.conclusion}</p>
    </article>
  );
}

export default function ChatPage() {
  const params = useParams<{ id: string }>();
  const [chat, setChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [loading, setLoading] = useState(true);
  const [hidden, setHidden] = useState<"missing" | "forbidden" | null>(null);
  const [liveHealth, setLiveHealth] = useState<{ name: string; status: string } | null>(null);

  async function load() {
    const one = await api(`chats/${params.id}`);
    if (!one.ok) {
      const body = (await one.json().catch(() => ({}))) as { detail?: string };
      setChat(null);
      setHidden(one.status === 403 || body.detail === "forbidden" ? "forbidden" : "missing");
      setLoading(false);
      return;
    }
    const data = await one.json();
    setChat(data.chat);
    setMessages(data.messages || []);
    if (data.chat?.run_id) {
      const r = await api(`runs/${data.chat.run_id}`);
      if (r.ok) setRun((await r.json()).run);
    }
    setHidden(null);
    setLoading(false);
  }

  useEffect(() => {
    const service = run?.services?.[0];
    if (!service || run?.workflow !== "investigate") return;
    let stop = false;
    // The status on screen is the health endpoint right now, not a report saved in MongoDB.
    void api("health/services")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { services?: { name: string; status: string }[] } | null) => {
        if (stop || !data) return;
        const tile = (data.services || []).find((item) => item.name === service);
        if (tile) setLiveHealth({ name: tile.name, status: tile.status });
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [run?.run_id, run?.workflow, run?.services, run?.state]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 1200);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  return (
    <div className="flex h-full min-h-0">
      <Recents activeId={params.id} />
      <div className="flex min-w-0 flex-1 flex-col">
        {loading && (
          <div className="flex flex-1 items-center justify-center">
            <SproutsBars />
          </div>
        )}
        {!loading && !chat && (
          <div className="p-8 text-sm text-[#6B7280]">
            {hidden === "forbidden" ? "This chat belongs to another operator." : "This chat is no longer here."}
          </div>
        )}
        {chat && (
          <>
            <div className="flex-1 overflow-auto px-4 py-6">
              <div className="mx-auto max-w-2xl space-y-4">
                {messages.map((m) =>
                  m.role === "user" ? (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[80%] rounded-2xl bg-[#6D5EF6] px-4 py-2 text-sm text-white">{m.content}</div>
                    </div>
                  ) : (
                    <AssistantCard
                      key={m.id}
                      content={m.content}
                      payload={m.payload}
                      chatId={chat.id}
                      run={run}
                      onApproved={() => void load()}
                    />
                  ),
                )}
                {liveHealth && (
                  <p className="rounded-xl border border-[#E3E7EE] bg-white px-4 py-3 text-sm">
                    Health endpoint just now: <span className="font-medium">{liveHealth.name}</span> is {liveHealth.status}.
                  </p>
                )}
                {(run?.workflow === "investigate" || run?.state === "running") && <InvestigationTrace run={run} />}
                {reportView(chat, run)}
              </div>
            </div>
            <div className="border-t border-[#E3E7EE] bg-[#F7F8FB] px-4 py-3">
              <Composer chatId={chat.id} projectId={chat.project_id} onDone={() => void load()} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
