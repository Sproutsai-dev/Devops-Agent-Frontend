"use client";

import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AttachedFile, storedFile } from "@/components/chat/attached-file";
import { Composer } from "@/components/chat/composer";
import { MonitoringCard, ProcessingCard, type MonitorView } from "@/components/chat/processing";
import { Recents } from "@/components/chat/recents";
import { AssistantCard } from "@/components/chat/assistant-card";
import { SproutsBars } from "@/components/sprouts/bars";
import { InvestigationTrace } from "@/components/chat/investigation-trace";
import { TeamPanel, type TeamWork } from "@/components/chat/team-panel";
import { ServiceReport } from "@/components/chat/service-report";
import { StepBlocks } from "@/components/chat/step-blocks";
import { TurnPanel } from "@/components/chat/live-panel";
import { RichReportCard, parseRichReport } from "@/components/chat/rich-report";
import { Markdown } from "@/components/chat/markdown";
import { AssistantMark, suggestedPrompts } from "@/components/ui/page-kit";
import { mayShowIdeas } from "@/lib/where-next";
import { useLiveSuggestions } from "@/lib/use-suggestions";
import { api } from "@/lib/core";
import { sendTurn, useActiveTurn } from "@/lib/turn-client";
import { investigationWriteup, parseRunningServices, plainSignInReport, writeupFromStored, type Writeup } from "@/lib/report-text";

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
    steps: { id: number; tool: string; tier: string; job?: string; status?: string; summary?: string; command?: string; diagnosis?: unknown; args?: Record<string, string> }[];
  };
  /** A production release: its two-minute monitoring. */
  release?: MonitorView;
  /** A fix, goal or investigation: what the agent team did so far. */
  remediation?: TeamWork;
};

function reportFor(run: Run) {
  if (run.state === "awaiting_approval" || run.state === "running" || run.state === "aborting" || run.state === "awaiting_review") return null;
  if (run.workflow === "reply" || run.workflow === "ssh" || !run.report) return null;
  // A monitored release, and a failed Jenkins build, have a finished report. It is shown as written.
  if (run.release?.phase === "done" || (run.state === "failed" && run.plan?.steps.some((step) => step.diagnosis))) {
    return (
      <article className="border-t border-[var(--ink)] pt-4 text-sm">
        <p className="smallcaps mb-2">{run.release ? "Release report" : "Deploy report"}</p>
        <Markdown text={run.report} />
      </article>
    );
  }
  const question = run.prompt.split("\nAttached file:")[0];
  // A cost review or inventory step gets its own card. Any other step stays in the plain report.
  const steps = (run.plan?.steps || []).filter((step) => step.status && step.status !== "skipped");
  const rich = steps.map((step) => (step.status === "succeeded" ? parseRichReport(step.summary) : null));
  const plain = steps.filter((_, index) => !rich[index]);
  const cards = rich.filter((item): item is NonNullable<typeof item> => Boolean(item));
  // This card belongs to this run only. A later question has its own run.
  const fromRun = !cards.length
    ? run.plan?.steps?.length
      ? investigationWriteup({
          service: run.services?.[0] || "the service",
          prompt: question,
          steps: run.plan.steps.map((step) => ({ tool: step.tool, status: step.status, summary: step.summary, args: step.args })),
        })
      : writeupFromStored(run.report, run.services?.[0] || "the service", run.prompt)
    : plain.length
      ? investigationWriteup({
          service: run.services?.[0] || "the service",
          prompt: question,
          steps: plain.map((step) => ({ tool: step.tool, status: step.status, summary: step.summary, args: step.args })),
        })
      : null;
  return (
    <>
      {cards.map((report, index) => (
        <RichReportCard key={`${run.run_id}-${index}`} report={report} question={question} />
      ))}
      {fromRun || !cards.length ? <ReportCard writeup={fromRun} fallback={run.report} changed={Boolean(run.plan?.steps.some((step) => step.tier !== "T0"))} /> : null}
    </>
  );
}

function ReportCard({ writeup, fallback, changed = false }: { writeup: Writeup | null; fallback: string | null; changed?: boolean }) {
  if (!writeup) {
    return (
      <article className="border-t border-[var(--ink)] pt-4 text-sm">
        <p className="smallcaps mb-2">Investigation report</p>
        <Markdown text={fallback || ""} />
      </article>
    );
  }
  return (
    <article className="border-t border-[var(--ink)] pt-4 text-[14.5px] text-[var(--ink)]">
      <p className="smallcaps mb-2">{changed ? "Change report" : "Investigation report"}</p>
      <p className="mb-4 leading-6">{writeup.lead}</p>
      <ol className="space-y-4">
        {writeup.steps.map((step, index) => (
          <li key={`${index}-${step.title}`} className="leading-6">
            <p className="font-medium">
              {index + 1}. {step.title}
            </p>
            <StepBlocks blocks={step.blocks} />
          </li>
        ))}
      </ol>
      <p className="display mt-4 border-t border-[var(--rule)] pt-3 text-[1.05rem] leading-7 italic">{writeup.conclusion}</p>
    </article>
  );
}

/** The terminal of a run that is over: the same record as while it ran, read when it is opened. */
function FinishedTrace({ run }: { run: Run }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs text-[var(--quiet)]">Show the terminal of this run</summary>
      {open ? (
        <div className="mt-2">
          <InvestigationTrace run={run} />
        </div>
      ) : null}
    </details>
  );
}

const WORKING = new Set(["running", "aborting"]);
const RAN = new Set(["succeeded", "failed", "aborted", "abort_failed"]);

export default function ChatPage() {
  const params = useParams<{ id: string }>();
  const liveSuggestions = useLiveSuggestions();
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
  const active = useActiveTurn();
  // A question still being worked on when this page was opened, for example after a reload.
  const [resumed, setResumed] = useState("");
  const turnId = active?.chatId === params.id ? active.id : resumed;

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
    return latest?.state === "running" || latest?.state === "awaiting_approval" || latest?.state === "aborting";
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
    let stop = false;
    void api(`live?chat=${encodeURIComponent(params.id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { turn?: { id: string } | null } | null) => {
        if (!stop) setResumed(data?.turn?.id || "");
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [params.id]);

  // The live view opens below the plan. Bring it into sight once, then leave the scrolling to the person.
  const workingId = run && WORKING.has(run.state) ? run.run_id : "";
  useEffect(() => {
    if ((turnId || workingId) && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [turnId, workingId]);

  useEffect(() => {
    let late: ReturnType<typeof setTimeout> | undefined;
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
          // The closing sentence is saved just after the run ends.
          if (!cancelled) late = setTimeout(() => void load(true), 1200);
        }
      }, 1500);
    }
    void start();
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      clearTimeout(late);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id, watch]);

  // A greeting gets ideas instead of a lonely bubble. A question never does: ideas under it read like its answer options.
  const ideas = suggestedPrompts(liveSuggestions);
  const shortChat =
    ideas.length > 0 &&
    !Object.values(runs).some((item) => item.plan?.steps?.length || item.state.startsWith("awaiting")) &&
    mayShowIdeas(messages.filter((item) => item.role === "user").map((item) => item.content || ""), Boolean(turnId || workingId || pendingLive));
  const [sendingHint, setSendingHint] = useState(false);
  async function askHere(prompt: string) {
    if (!chat) return;
    setSendingHint(true);
    setPendingFrom(messages.length);
    setPending(prompt);
    try {
      await sendTurn("chats", { content: prompt, chat_id: chat.id, project_id: chat.project_id }, { chatId: chat.id, text: prompt });
    } finally {
      setSendingHint(false);
      setWatch((value) => value + 1);
    }
  }

  return (
    <div className="paper flex h-full min-h-0">
      <Recents activeId={params.id} />
      <div className="flex min-w-0 flex-1 flex-col">
        {loading && (
          <div className="flex flex-1 items-center justify-center">
            <SproutsBars />
          </div>
        )}
        {!loading && !chat && (
          <div className="p-8 text-sm text-[var(--quiet)]">
            {hidden === "forbidden" ? "This chat belongs to another operator." : "This chat is no longer here."}
          </div>
        )}
        {chat && (
          <>
            <div ref={thread} className="paper flex-1 overflow-auto px-6 py-10">
              <div className="mx-auto max-w-3xl space-y-6">
                {messages.map((m) => {
                  const lastAssistantId = [...messages].reverse().find((item) => item.role !== "user")?.id;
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
                          {question ? (
                            <div className="display border-r-2 border-[var(--ink)] pr-4 text-right text-[1.15rem] leading-7 text-[var(--ink)]">
                              {question}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  }
                  const listed = ssh && text ? parseRunningServices(text) : null;
                  const command = own?.plan?.steps?.map((step) => step.command).filter(Boolean).join("\n") || "";
                  return (
                    <div key={m.id} className="flex gap-3">
                      <div className="pt-1">
                        <AssistantMark size="sm" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-4">
                      {listed ? (
                        <ServiceReport where={listed.where} noun={listed.noun} names={listed.names} command={command} />
                      ) : text ? (
                        <AssistantCard
                          latest={m.id === lastAssistantId}
                          content={text}
                          payload={m.payload}
                          chatId={chat.id}
                          run={own || null}
                          onApproved={() => setWatch((value) => value + 1)}
                        />
                      ) : null}
                      {own?.remediation?.team?.length ? <TeamPanel work={own.remediation} /> : null}
                      {own && ssh ? <InvestigationTrace run={own} /> : null}
                      {own && !listed && !ssh ? reportFor(own) : null}
                      {own && !ssh && own.workflow !== "reply" && own.plan?.steps.length && RAN.has(own.state) ? <FinishedTrace run={own} /> : null}
                      </div>
                    </div>
                  );
                })}
                {!pendingLive && shortChat ? (
                  <div className="border-t-[3px] border-double border-[var(--ink)] pt-4">
                    <p className="smallcaps">Where to next</p>
                    <h2 className="display mt-1 text-xl italic">Pick up one of these, or ask anything below.</h2>
                    <ol className="mt-3">
                      {ideas.map((item, index) => (
                        <li key={item.title} className="border-b border-[var(--rule)]">
                          <button
                            type="button"
                            disabled={sendingHint}
                            onClick={() => void askHere(item.prompt)}
                            className="group grid w-full grid-cols-[1.75rem_minmax(0,1fr)_auto] items-baseline gap-3 py-3 text-left disabled:opacity-60"
                          >
                            <span className="figure text-lg text-[var(--quiet)]">{index + 1}</span>
                            <span className="min-w-0">
                              <span className="block text-[15px] font-semibold group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">{item.title}</span>
                              <span className="mt-0.5 line-clamp-2 block text-[13px] leading-5 text-[var(--quiet)]">{item.prompt}</span>
                            </span>
                            <span className="text-[var(--quiet)] transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none">→</span>
                          </button>
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : null}
                {pendingLive && arrived < 1 && (
                  <div className="flex justify-end">
                    <div className="display max-w-[80%] border-r-2 border-[var(--ink)] pr-4 text-right text-[1.15rem] leading-7 text-[var(--ink)]">{asked}</div>
                  </div>
                )}
                {turnId ? (
                  <TurnPanel
                    key={turnId}
                    turnId={turnId}
                    onEnd={() => {
                      if (!resumed) return;
                      setResumed("");
                      setWatch((value) => value + 1);
                    }}
                  />
                ) : pendingLive ? (
                  <ProcessingCard />
                ) : null}
                {liveHealth && (
                  <p className="border-l-2 border-[var(--ink)] pl-4 text-sm">
                    Health endpoint just now: <span className="font-medium">{liveHealth.name}</span> is {liveHealth.status}.
                  </p>
                )}
                {run?.release && (run.state === "running" || run.state === "aborting") && (["monitoring", "rolling_back"].includes(run.release.phase) || (run.release.phase === "deploying" && Boolean(run.release.live?.length))) && <MonitoringCard release={run.release} />}
                {run && workingId && run.workflow !== "reply" && run.workflow !== "ssh" && <InvestigationTrace key={run.run_id} run={run} />}
              </div>
            </div>
            <div className="paper px-4 pt-2 pb-4">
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
