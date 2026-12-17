"use client";

import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AttachedFile, storedFile } from "@/components/chat/attached-file";
import { Composer } from "@/components/chat/composer";
import { ProcessingCard } from "@/components/chat/processing";
import { Recents } from "@/components/chat/recents";
import { AssistantCard } from "@/components/chat/assistant-card";
import { SproutsBars } from "@/components/sprouts/bars";
import { InvestigationTrace } from "@/components/chat/investigation-trace";
import { ServiceReport } from "@/components/chat/service-report";
import { ApiFindingView } from "@/components/chat/api-finding";
import { investigationWriteup, parseApiFinding, parseRunningServices, plainSignInReport, stripReportMarkup, writeupFromStored, type Writeup } from "@/lib/report-text";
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

function reportFor(run: Run) {
  if (run.state === "awaiting_approval" || run.state === "running") return null;
  if (run.workflow === "reply" || run.workflow === "ssh" || !run.report) return null;
  // This card belongs to this run only. A later question has its own run.
  const fromRun = run.plan?.steps?.length
    ? investigationWriteup({
        service: run.services?.[0] || "the service",
        prompt: run.prompt.split("\nAttached file:")[0],
        steps: run.plan.steps.map((step) => ({ tool: step.tool, status: step.status, summary: step.summary })),
      })
    : writeupFromStored(run.report, run.services?.[0] || "the service", run.prompt);
  const pdf = (run.plan?.steps || []).map((step) => (step.summary || "").match(/PDF report: \/api\/v1\/(reports\/[a-zA-Z0-9_.-]+\.pdf)/)?.[1]).find(Boolean);
  return (
    <>
      {pdf ? <PdfDownload path={pdf} /> : null}
      <ReportCard writeup={fromRun} fallback={run.report} />
    </>
  );
}

/** The cost review's PDF. Fetched with the console session, then saved under its own file name. */
function PdfDownload({ path }: { path: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  return (
    <div className="mb-2 flex items-center gap-3">
      <button
        type="button"
        disabled={busy}
        className="rounded-lg bg-[#6D5EF6] px-3 py-1.5 text-sm text-white disabled:opacity-50"
        onClick={async () => {
          setBusy(true);
          setFailed("");
          try {
            const res = await api(path);
            if (!res.ok) throw new Error(res.status === 404 ? "The PDF is no longer on the console." : `Download failed (${res.status}).`);
            const url = URL.createObjectURL(await res.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = path.split("/").pop() || "report.pdf";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
          } catch (err) {
            setFailed(err instanceof Error ? err.message : "Download failed.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Preparing PDF…" : "Download PDF report"}
      </button>
      {failed ? <span className="text-xs text-[#B42318]">{failed}</span> : null}
    </div>
  );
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
        {writeup.steps.map((step, index) => {
          const finding = parseApiFinding(step.detail);
          return (
            <li key={`${index}-${step.title}`} className="leading-6">
              <p className="font-medium">
                {index + 1}. {step.title}
              </p>
              {finding ? (
                <ApiFindingView finding={finding} />
              ) : (
                <p className="mt-1 whitespace-pre-wrap leading-6 text-[#4B5563]">{stripReportMarkup(step.detail)}</p>
              )}
            </li>
          );
        })}
      </ol>
      <p className="mt-4 border-t border-[#E3E7EE] pt-3 leading-6 text-[#374151]">{writeup.conclusion}</p>
    </article>
  );
}

export default function ChatPage() {
  const params = useParams<{ id: string }>();
  const [chat, setChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [run, setRun] = useState<Run | null>(null);
  const [loading, setLoading] = useState(true);
  const [hidden, setHidden] = useState<"missing" | "forbidden" | null>(null);
  const [liveHealth, setLiveHealth] = useState<{ name: string; status: string } | null>(null);
  const [watch, setWatch] = useState(0);
  const [pending, setPending] = useState("");
  const [pendingFrom, setPendingFrom] = useState(0);
  const thread = useRef<HTMLDivElement>(null);

  async function load(onlyLatest = false) {
    const one = await api(`chats/${params.id}`);
    if (!one.ok) {
      const body = (await one.json().catch(() => ({}))) as { detail?: string };
      setChat(null);
      setHidden(one.status === 403 || body.detail === "forbidden" ? "forbidden" : "missing");
      setLoading(false);
      return false;
    }
    const data = await one.json();
    const msgs = (data.messages || []) as Msg[];
    setChat(data.chat);
    setMessages(msgs);
    // Each turn keeps its own run. While one is working, only that run is read again.
    const ids = [...new Set(msgs.map((item) => String(item.payload?.run_id || "")).filter(Boolean))];
    if (data.chat?.run_id && !ids.includes(data.chat.run_id)) ids.push(data.chat.run_id);
    const wanted = onlyLatest && data.chat?.run_id ? [data.chat.run_id] : ids;
    const next: Record<string, Run> = {};
    await Promise.all(wanted.map(async (id) => {
      const res = await api(`runs/${id}`);
      if (res.ok) next[id] = ((await res.json()) as { run: Run }).run;
    }));
    setRuns((current) => ({ ...current, ...next }));
    const latest = data.chat?.run_id ? next[data.chat.run_id] || null : null;
    if (latest) setRun(latest);
    setHidden(null);
    setLoading(false);
    return latest?.state === "running" || latest?.state === "awaiting_approval";
  }

  useEffect(() => {
    const service = run?.services?.[0];
    let stop = false;
    // Drop the previous question's health line before reading this one.
    queueMicrotask(() => {
      if (!stop) setLiveHealth(null);
    });
    if (!service || run?.workflow !== "investigate") return;
    // The status on screen is the health endpoint for this question, not an earlier service.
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

  // Count only messages that arrived after Send. An older copy of the same sentence does not hide this one.
  const asked = pending.trim();
  const arrived = Math.max(0, messages.length - pendingFrom);
  const pendingLive = Boolean(asked) && arrived < 2;

  useEffect(() => {
    if (pending && !pendingLive) queueMicrotask(() => setPending(""));
  }, [pending, pendingLive]);

  useEffect(() => {
    if (!pendingLive || !thread.current) return;
    thread.current.scrollTop = thread.current.scrollHeight;
  }, [pendingLive]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    // Poll only while a run is still working. A finished chat stays quiet.
    async function start() {
      const active = await load(false);
      if (cancelled || !active) return;
      timer = setInterval(async () => {
        const still = await load(true);
        if (!still && timer) {
          clearInterval(timer);
          timer = undefined;
        }
      }, 1500);
    }
    void start();
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id, watch]);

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
            <div ref={thread} className="flex-1 overflow-auto px-4 py-6">
              <div className="mx-auto max-w-2xl space-y-4">
                {messages.map((m) => {
                  const own = runs[String(m.payload?.run_id || "")];
                  const ssh = own?.workflow === "ssh" || m.payload?.workflow === "ssh";
                  const commandText = own?.plan?.steps?.map((step) => step.command).filter(Boolean).join("\n") || "";
                  const containerList = commandText.split("\n").some((line) => /^docker ps\b/.test(line.trim())) && !/\binspect\b/.test(commandText);
                  // An inspect script mentions docker ps. That is not an empty container list.
                  const text = ssh && own?.report
                    ? !containerList && /^No (services|containers) are running on /.test(own.report)
                      ? "The command finished. The full output is in the terminal."
                      : plainSignInReport(own.report)
                    : m.content;
                  // An empty sign-in bubble stays hidden. The terminal below still shows once the run exists.
                  if (m.role !== "user" && ssh && !text && !own) return null;
                  if (m.role === "user") {
                    const file = storedFile(m.payload);
                    // Older questions folded the file name into the sentence. The file card carries that name now.
                    const question = m.content.replace(/\n\nAttached: [\s\S]+$/, "").trim();
                    return (
                      <div key={m.id} className="flex justify-end">
                        <div className="flex max-w-[80%] flex-col items-end gap-2">
                          {file ? <AttachedFile file={file} /> : null}
                          {question ? <div className="rounded-2xl bg-[#6D5EF6] px-4 py-2 text-sm text-white">{question}</div> : null}
                        </div>
                      </div>
                    );
                  }
                  const listed = ssh && text ? parseRunningServices(text) : null;
                  const command = own?.plan?.steps?.map((step) => step.command).filter(Boolean).join("\n") || "";
                  return (
                    <div key={m.id} className="space-y-4">
                      {listed ? (
                        <ServiceReport where={listed.where} noun={listed.noun} names={listed.names} command={command} />
                      ) : text ? (
                        <AssistantCard
                          content={text}
                          payload={m.payload}
                          chatId={chat.id}
                          run={own || null}
                          onApproved={() => setWatch((value) => value + 1)}
                        />
                      ) : null}
                      {own && ssh ? <InvestigationTrace run={own} /> : null}
                      {own && !listed && !ssh ? reportFor(own) : null}
                    </div>
                  );
                })}
                {pendingLive && arrived < 1 && (
                  <div className="flex justify-end">
                    <div className="max-w-[80%] rounded-2xl bg-[#6D5EF6] px-4 py-2 text-sm text-white">{asked}</div>
                  </div>
                )}
                {pendingLive && <ProcessingCard />}
                {liveHealth && (
                  <p className="rounded-xl border border-[#E3E7EE] bg-white px-4 py-3 text-sm">
                    Health endpoint just now: <span className="font-medium">{liveHealth.name}</span> is {liveHealth.status}.
                  </p>
                )}
                {run?.state === "running" && run.workflow !== "reply" && run.workflow !== "ssh" && <InvestigationTrace run={run} />}
              </div>
            </div>
            <div className="border-t border-[#E3E7EE] bg-[#F7F8FB] px-4 py-3">
              <Composer
                chatId={chat.id}
                projectId={chat.project_id}
                onSending={(text) => {
                  setPendingFrom(messages.length);
                  setPending(text);
                }}
                onStop={() => setPending("")}
                onDone={() => setWatch((value) => value + 1)}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
